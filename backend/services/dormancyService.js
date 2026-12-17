const pool=require('../db');
const w=require('../utils/playerWorkflow');
const {table,log}=require('./accountIdentityService');
const {businessError}=require('../utils/playerRules');
const {safeLog}=require('../utils/safeLog');
const currentRoster=`(SELECT b.id FROM team_roster_batches b WHERE b.team_id=t.id AND (b.effective_from IS NULL OR b.effective_from<=DATE(UTC_TIMESTAMP()+INTERVAL 8 HOUR)) ORDER BY b.effective_from DESC,b.version_no DESC LIMIT 1)`;
async function protectedReasons(c,role,ids) {
  const reasons=[];
  const check=async(sql,params,label)=>{const [rows]=await c.query(sql+' LIMIT 1',params);if(rows.length)reasons.push(label)};
  if(role==='referee'){
    await check("SELECT 1 FROM referee_season_registrations r JOIN seasons s ON s.id=r.season_id WHERE s.is_active=1 AND r.status IN ('approved','pending') AND r.referee_id IN (?)",[ids],'本季裁判注册');
    await check(`SELECT 1 FROM match_official_assignments a JOIN match_schedules m ON m.id=a.schedule_id
      LEFT JOIN match_reports r ON r.schedule_id=m.id LEFT JOIN match_publications p ON p.report_id=r.id WHERE a.referee_id IN (?) AND m.postponement_status<>'pending' AND
      ((m.match_date>=DATE(UTC_TIMESTAMP()+INTERVAL 8 HOUR) AND m.completion_confirmed_at IS NULL AND p.report_id IS NULL) OR
       (a.role='main' AND COALESCE(r.main_report_status,'draft')<>'submitted') OR
       (a.role='supervisor' AND m.supervisor_required=1 AND COALESCE(r.supervisor_review_status,'draft')<>'submitted'))`,[ids],'待执法或待交报告');
    await check("SELECT 1 FROM referee_match_signups r JOIN match_schedules m ON m.id=r.schedule_id WHERE r.referee_id IN (?) AND r.status='active' AND m.match_date>=DATE(UTC_TIMESTAMP()+INTERVAL 8 HOUR)",[ids],'有效裁判报名');
  }else{
    await check("SELECT 1 FROM player_season_registrations r JOIN seasons s ON s.id=r.season_id WHERE s.is_active=1 AND r.inherited_from_id IS NULL AND r.status IN ('approved','pending') AND r.player_id IN (?)",[ids],'本人本季学籍注册');
    await check(`SELECT 1 FROM team t LEFT JOIN season_competitions c ON c.season_id=t.season_id AND c.league_type=t.league_type
      WHERE t.registration_revoked=0 AND COALESCE(c.competition_status,'unverified')<>'ended' AND
      (t.captain_player_id IN (?) OR t.manager_player_id IN (?) OR EXISTS(SELECT 1 FROM team_player p WHERE p.team_id=t.id AND p.player_account_id IN (?) AND
      (p.roster_batch_id=${currentRoster} OR (p.roster_batch_id IS NULL AND ${currentRoster} IS NULL))))`,[ids,ids,ids],'在赛或待核赛事的有效队员、队长或负责人');
    await check(`SELECT 1 FROM team_applications a LEFT JOIN team_application_members m ON m.application_id=a.id AND m.is_removed=0
      WHERE a.status IN ('pending','draft','returned','auto_failed') AND (a.manager_player_id IN (?) OR m.player_id IN (?))`,[ids,ids],'待处理球队报名');
  }
  return reasons;
}
async function assess(c,role,p,policy,clock,ids,activity){
  const last=activity?.last_login || (activity?.created_proof || p.created_at>=policy.installed_at?p.created_at:null);
  const reasons=!p.is_active||!last||last>=clock.cutoff?[]:await protectedReasons(c,role,ids);
  const state=p.dormant_at?'dormant':!p.is_active?'disabled':!last?'unknown':last>=clock.cutoff?'active':reasons.length?'protected':
    !p.inactivity_warned_at?'candidate':p.inactivity_warned_at<=clock.grace?'due':'warned';
  return {role,id:p.id,student_id:p.student_id,name:p.name,state,last_login:activity?.last_login||null,reasons,warned_at:p.inactivity_warned_at};
}
const policySql='SELECT * FROM account_lifecycle_policy WHERE id=1';
async function inventory(c,policy,run){
  const items=[];
  const [[clock]]=await w.sql(c,'SELECT NOW(3)-INTERVAL 6 MONTH cutoff,NOW(3)-INTERVAL ? DAY grace',[policy.grace_days]);
  for(const role of ['player','referee']){
    const [people]=await w.sql(c,`SELECT a.id,a.student_id,a.is_active,a.name,a.created_at,a.dormant_at,a.inactivity_warned_at FROM ${table(role)} a
      WHERE NOT EXISTS(SELECT 1 FROM account_identity_links l WHERE l.role=? AND l.history_id=a.id) ORDER BY a.id`+(run?' FOR UPDATE':''),[role]);
    const [links]=await c.execute('SELECT primary_id,history_id FROM account_identity_links WHERE role=?',[role]);
    const members=new Map();
    for(const link of links){
      if(!members.has(link.primary_id))members.set(link.primary_id,[]);
      members.get(link.primary_id).push(link.history_id);
    }
    const [proof]=await w.sql(c,`SELECT COALESCE(l.primary_id,e.target_id) person,
      MAX(IF(e.event_type='login_success',e.created_at,NULL)) last_login,MAX(e.event_type='account_created') created_proof
      FROM security_events e LEFT JOIN account_identity_links l ON l.role=e.target_role AND l.history_id=e.target_id
      WHERE e.target_role=? AND e.target_id IS NOT NULL AND e.event_type IN ('login_success','account_created') GROUP BY person`,[role]);
    const activity=new Map(proof.map(row=>[row.person,row]));
    for(const p of people){
      const row=await assess(c,role,p,policy,clock,[p.id,...(members.get(p.id)||[])],activity.get(p.id));
      if(run){
        if(row.state==='candidate'){
          await c.execute('UPDATE '+table(role)+' SET inactivity_warned_at=NOW(3) WHERE id=?',[p.id]);
          await log(c,role,p.id,'warn',{grace_days:policy.grace_days});
          if(role==='player')await c.execute(`INSERT INTO player_notifications(player_id,event_key,kind,message,created_at) VALUES (?,?,'inactivity_warning',?,?)
            ON DUPLICATE KEY UPDATE id=id`,[p.id,'dormancy:'+p.id+':'+w.chinaSql().slice(0,10),'账号长期未登录。请在 '+policy.grace_days+' 天内登录确认仍在使用。',w.chinaSql()]);
        }else if(row.state==='due'){
          await c.execute('UPDATE '+table(role)+' SET dormant_at=NOW(3),is_active=0,token_version=token_version+1 WHERE id=?',[p.id]);
          await log(c,role,p.id,'sleep');
        }else if(p.inactivity_warned_at&&['active','protected'].includes(row.state)){
          await c.execute('UPDATE '+table(role)+' SET inactivity_warned_at=NULL WHERE id=?',[p.id]);
        }
      }
      if(!['disabled','active'].includes(row.state))items.push(row);
    }
  }
  return items;
}
async function preview(){return w.transaction(async c=>{const [[policy]]=await w.sql(c,policySql);return {policy,items:await inventory(c,policy,false)}})}
async function monthly(){
  return w.transaction(async c=>{
    const [[policy]]=await w.sql(c,policySql+' FOR UPDATE');const month=w.chinaSql().slice(0,7);
    if(policy.last_run_month===month)return false;
    await inventory(c,policy,true);
    await c.execute('UPDATE account_lifecycle_policy SET last_run_month=? WHERE id=1',[month]);
    return true;
  },{readCommitted:true});
}
async function grace(days){
  if(!Number.isInteger(days)||days<1||days>365)throw businessError('提醒宽限须为 1 至 365 天');
  await pool.execute('UPDATE account_lifecycle_policy SET grace_days=? WHERE id=1',[days]);
}
function start(){
  let running=false;
  const tick=async()=>{if(running)return;running=true;try{await monthly()}catch(e){safeLog('account_dormancy_scan_failed',e)}finally{running=false}};
  const timer=setInterval(tick,3600000);timer.unref();void tick();return timer;
}
module.exports={preview,monthly,grace,start};
