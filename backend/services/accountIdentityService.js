const pool=require('../db');
const bcrypt=require('bcryptjs');
const jwt=require('jsonwebtoken');
const w=require('../utils/playerWorkflow');
const rules=require('../utils/playerRules');
function table(role){
  if(role==='referee')return 'referee';
  if(role==='player')return 'player_accounts';
  throw rules.businessError('请选择裁判或球员账号');
}
async function log(c,role,id,operation,detail={}){
  await c.execute('INSERT INTO account_lifecycle_events(role,account_id,operation,detail,created_at) VALUES (?,?,?,?,?)',[role,id,operation,JSON.stringify(detail),w.chinaSql()]);
}
async function root(c,role,id){
  const [[link]]=await c.execute('SELECT primary_id FROM account_identity_links WHERE role=? AND history_id=?',[role,id]);
  return link?.primary_id||id;
}
async function assertActor(c,actor){
  const [[row]]=await c.execute('SELECT * FROM '+table(actor.role)+' WHERE id=? FOR UPDATE',[actor.id]);
  if(!row?.is_active||row.token_version!==actor.tokenVersion||row.must_change_password||actor.primaryId||await root(c,actor.role,actor.id)!==actor.id)throw rules.businessError('请使用当前主身份重新登录后操作',403);
  return row;
}
async function rename(actor,body){
  if(actor.primaryId)throw rules.businessError('请切换回主身份修改登录学号',403);
  if(actor.role==='player'){
    const service=require('./playerService');
    const profile=await service.getProfile(actor.id);
    return service.changeStudentId(actor.id,body,profile.revision,actor);
  }
  const next=rules.studentId(body.student_id);
  if(typeof body.current_password!=='string'||Buffer.byteLength(body.current_password)>256)throw rules.businessError('请输入当前密码');
  try{return await w.transaction(async c=>{
    const row=await assertActor(c,actor);
    if(!(await bcrypt.compare(body.current_password,row.password_hash)))throw rules.businessError('当前密码不正确');
    if(row.student_id===next)throw rules.businessError('新旧学号相同');
    await c.execute('UPDATE referee SET student_id=?,token_version=token_version+1 WHERE id=?',[next,row.id]);
    await log(c,actor.role,row.id,'student_id_changed',{previous:row.student_id,current:next});
    return {reauthenticate:true};
  });}catch(e){if(e.code==='ER_DUP_ENTRY')throw rules.businessError('新学号已注册，请用新账号提交关联申请',409);throw e;}
}
async function request(actor,body){
  const student=rules.studentId(body.old_student_id);
  return w.transaction(async c=>{
    const p=await assertActor(c,actor);
    const [[old]]=await c.execute('SELECT id FROM '+table(actor.role)+' WHERE student_id=?',[student]);
    if(old?.id===p.id)throw rules.businessError('旧学号与当前身份相同');
    const [[pending]]=await c.execute("SELECT id,old_student_id FROM account_identity_requests WHERE role=? AND primary_id=? AND status='pending' FOR UPDATE",[actor.role,p.id]);
    if(pending){if(pending.old_student_id===student)return {id:pending.id};throw rules.businessError('已有另一条待核申请',409);}
    const [r]=await c.execute('INSERT INTO account_identity_requests(role,primary_id,old_student_id,history_id,created_at) VALUES (?,?,?,?,?)',[actor.role,p.id,student,old?.id||null,w.chinaSql()]);
    return {id:r.insertId};
  });
}
async function identities(actor){
  const primaryId=actor.primaryId||actor.id;
  const [rows]=await pool.execute(`SELECT a.id,a.name,a.student_id FROM ${table(actor.role)} a WHERE a.id=? OR a.id IN
    (SELECT history_id FROM account_identity_links WHERE role=? AND primary_id=?) ORDER BY a.id`,[primaryId,actor.role,primaryId]);
  const [requests]=await pool.execute('SELECT id,old_student_id,status,reason FROM account_identity_requests WHERE role=? AND primary_id=? ORDER BY id DESC LIMIT 10',[actor.role,primaryId]);
  const [notices]=await pool.execute("SELECT operation,created_at,detail FROM account_lifecycle_events WHERE role=? AND account_id=? AND operation IN ('warn','sleep','wake') ORDER BY id DESC LIMIT 10",[actor.role,primaryId]);
  return {primary_id:primaryId,current_id:actor.id,identities:rows,requests,notices};
}
async function overlaps(c,r){
  const role=r.role,ids=[r.primary_id,...(await c.execute('SELECT history_id FROM account_identity_links WHERE role=? AND primary_id=?',[role,r.primary_id]))[0].map(a=>a.history_id)];
  const blocked=[];
  if(!r.history_id)return ['旧学号未对应可核验的账号'];
  const [accounts]=await c.query('SELECT id,student_id,is_active,dormant_at,must_change_password FROM '+table(role)+' WHERE id IN (?)',[[r.primary_id,r.history_id]]);
  if(accounts.length!==2||accounts.some(a=>a.must_change_password||(!a.is_active&&!a.dormant_at))||!accounts.some(a=>a.id===r.history_id&&a.student_id===r.old_student_id))blocked.push('账号不存在、已停用、尚待更换临时密码或学号已变更');
  if(ids.includes(r.history_id)||await root(c,role,r.history_id)!==r.history_id||await root(c,role,r.primary_id)!==r.primary_id||
    (await c.execute('SELECT 1 FROM account_identity_links WHERE role=? AND primary_id=? LIMIT 1',[role,r.history_id]))[0].length)blocked.push('身份已有其他关联，请核对');
  const reg=role==='player'?'player_season_registrations':'referee_season_registrations',field=role==='player'?'player_id':'referee_id';
  const [registrations]=await c.query(`SELECT DISTINCT s.season_name FROM ${reg} a JOIN ${reg} b ON a.season_id=b.season_id JOIN seasons s ON s.id=a.season_id LEFT JOIN player_season_settings st ON st.season_id=s.id
    WHERE a.${field} IN (?) AND b.${field}=? AND (s.is_active=0 OR st.ended_at IS NOT NULL OR (a.status IN ('approved','pending') AND b.status IN ('approved','pending')))`,[ids,r.history_id]);
  for(const row of registrations)blocked.push('同一赛季两份'+(role==='player'?'学籍':'裁判注册')+'：'+row.season_name);
  if(role==='referee'){
    const [matches]=await c.query(`WITH assigned AS (
      SELECT schedule_id,referee_id FROM match_official_assignments WHERE referee_id IS NOT NULL
      UNION SELECT h.schedule_id,p.referee_id FROM schedule_postponements h JOIN JSON_TABLE(h.previous_officials,'$[*]' COLUMNS(referee_id INT PATH '$.referee_id' NULL ON EMPTY)) p WHERE p.referee_id IS NOT NULL
      UNION SELECT mr.schedule_id,e.actor_referee_id FROM report_actor_events e JOIN match_reports mr ON mr.id=e.report_id WHERE e.actor_referee_id IS NOT NULL
      UNION SELECT mr.schedule_id,j.referee_id FROM report_section_history h JOIN match_reports mr ON mr.id=h.report_id
        JOIN JSON_TABLE(h.after_snapshot,'$.officials[*]' COLUMNS(referee_id INT PATH '$.referee_id')) j WHERE j.referee_id IS NOT NULL
    ) SELECT DISTINCT m.field_order,m.match_type FROM assigned a JOIN assigned b ON b.schedule_id=a.schedule_id JOIN match_schedules m ON m.id=a.schedule_id
       WHERE a.referee_id IN (?) AND b.referee_id=?`,[ids,r.history_id]);
    matches.forEach(m=>blocked.push('同场执法：'+m.match_type+' '+m.field_order));
    const [signups]=await c.query(`SELECT DISTINCT m.field_order,m.match_type FROM referee_match_signups a JOIN referee_match_signups b ON a.schedule_id=b.schedule_id
      JOIN match_schedules m ON m.id=a.schedule_id JOIN seasons s ON s.id=m.season_id WHERE a.referee_id IN (?) AND b.referee_id=? AND (s.is_active=0 OR (a.status='active' AND b.status='active'))`,[ids,r.history_id]);
    signups.forEach(m=>blocked.push('同场重复报名：'+m.match_type+' '+m.field_order));
  }else{
    const [teams]=await c.query(`WITH roster AS (SELECT t.season_id,t.league_type,t.team_name,t.id,p.player_account_id person FROM team t JOIN team_player p ON p.team_id=t.id
       UNION SELECT season_id,league_type,team_name,id,manager_player_id FROM team UNION SELECT season_id,league_type,team_name,id,captain_player_id FROM team)
       , applications AS (SELECT a.season_id,c.league_type,a.team_name,a.team_id id,a.manager_player_id person FROM team_applications a JOIN season_competitions c ON c.id=a.competition_id WHERE a.status IN ('pending','draft','returned','auto_failed')
        UNION SELECT a.season_id,c.league_type,a.team_name,a.team_id,m.player_id FROM team_applications a JOIN season_competitions c ON c.id=a.competition_id JOIN team_application_members m ON m.application_id=a.id AND m.is_removed=0 WHERE a.status IN ('pending','draft','returned','auto_failed')),
       entries AS (SELECT * FROM roster UNION SELECT * FROM applications)
      SELECT DISTINCT a.team_name first_team,b.team_name second_team FROM entries a JOIN entries b ON b.season_id=a.season_id AND b.league_type=a.league_type
      WHERE a.person IN (?) AND b.person=?`,[ids,r.history_id]);
    teams.forEach(t=>blocked.push('同一赛事名单：'+t.first_team+' / '+t.second_team));
  }
  return [...new Set(blocked)];
}
async function list(){
  const [rows]=await pool.execute("SELECT * FROM account_identity_requests ORDER BY (status='pending') DESC,id DESC LIMIT 200");
  for(const r of rows){
    const [accounts]=await pool.execute('SELECT id,name,student_id FROM '+table(r.role)+' WHERE id IN (?,?)',[r.primary_id,r.history_id]);
    r.accounts=accounts;r.conflicts=r.status==='pending'?await overlaps(pool,r):[];
  }
  return rows;
}
async function review(requestId,body,user){
  const reason=rules.requiredText(body.reason,'核验依据或退回原因',500);
  if(!['approve','reject'].includes(body.action))throw rules.businessError('请选择核验结论');
  return w.transaction(async c=>{
    const [[r]]=await c.execute('SELECT * FROM account_identity_requests WHERE id=? FOR UPDATE',[rules.id(requestId)]);
    if(!r||r.status!=='pending')throw rules.businessError('申请已经处理或不存在',409);
    if(body.action==='approve'){
      await c.query('SELECT id FROM '+table(r.role)+' WHERE id IN (?) ORDER BY id FOR UPDATE',[[r.primary_id,r.history_id].filter(Boolean)]);
      const conflicts=await overlaps(c,r);if(conflicts.length)throw rules.businessError(conflicts.join('；'),409);
      await c.execute('INSERT INTO account_identity_links(role,history_id,primary_id,verified_by,verified_at,reason) VALUES (?,?,?,?,?,?)',[r.role,r.history_id,r.primary_id,user.id,w.chinaSql(),reason]);
      if(r.role==='player')await require('./academicInheritance').carryCurrent(c,r.primary_id,r.history_id,user.id);
      else await require('./seasonRegistrationService').carryCurrent(c,r.primary_id,r.history_id,user.id);
      await c.execute('UPDATE '+table(r.role)+' SET token_version=token_version+1 WHERE id IN (?,?)',[r.primary_id,r.history_id]);
      await c.execute('UPDATE '+table(r.role)+' SET is_active=1,dormant_at=NULL,inactivity_warned_at=NULL WHERE id=? AND dormant_at IS NOT NULL',[r.history_id]);
    }
    await c.execute('UPDATE account_identity_requests SET status=?,reviewed_by=?,reviewed_at=?,reason=? WHERE id=?',[body.action==='approve'?'approved':'rejected',user.id,w.chinaSql(),reason,r.id]);
    return {id:r.id};
  });
}
async function switchIdentity(actor,targetId){
  const primaryId=actor.primaryId||actor.id,target=rules.id(targetId);
  return w.transaction(async c=>{
    const [[p]]=await c.execute('SELECT id,is_active,must_change_password,token_version FROM '+table(actor.role)+' WHERE id=? FOR SHARE',[primaryId]);
    if(!p?.is_active||p.must_change_password||p.token_version!==(actor.primaryVersion??actor.tokenVersion)||
       (target!==primaryId && await root(c,actor.role,target)!==primaryId))throw rules.businessError('身份不可切换',403);
    const [[a]]=await c.execute('SELECT id,name,student_id,must_change_password,token_version,is_active FROM '+table(actor.role)+' WHERE id=? FOR SHARE',[target]);
    if(!a?.is_active||a.must_change_password)throw rules.businessError('目标身份须由管理员核对状态',409);
    const token=jwt.sign({id:a.id,role:actor.role,tokenVersion:a.token_version,exp:actor.exp,...(target===primaryId?{}:{primaryId,primaryVersion:p.token_version})},
      process.env.JWT_SECRET,{algorithm:'HS256'});
    await log(c,actor.role,primaryId,'switch',{to:target});
    return {id:a.id,name:a.name,student_id:a.student_id,token};
  });
}
module.exports={table,root,log,rename,request,review,list,switchIdentity,identities};
