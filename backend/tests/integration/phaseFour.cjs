const assert=require('node:assert/strict');
const bcrypt=require('bcryptjs');
module.exports=async({t,pool,state,request,expectStatus})=>{
  const admin=(await request('/api/admin/login',{body:state.admin})).data.data.token;
  const password='Four!Local2026';
  async function call(path,body,expected=200,token=admin,method,headers){
    const r=await request('/api'+path,{token,body,method,headers});
    expectStatus(r,expected,path);return r.data.data;
  }
  const makeSeason=(code,start,extra={})=>call('/season',{season_code:'P4-'+code,season_name:'验收'+code,start_date:start+'-01-01',end_date:start+'-12-31',is_active:false,...extra},201);
  const playerLogin=id=>call('/player/login',{student_id:id,password});
  async function register(student_id){
    const r=await call('/player/register',{student_id,name:'验收球员',college:'土木工程学院',gender:'female',password,password_confirm:password},201);
    return {...r,student_id};
  }
  const reg=async(p,s,status,date)=> (await pool.execute("INSERT INTO player_season_registrations (player_id,season_id,status,revision,profile_snapshot,submitted_at,reviewed_at) VALUES (?,?,?,1,JSON_OBJECT(),?,?)",[p.id,s.id,status,date,date]))[0].insertId;
  const rows=async(sql,args)=>(await pool.execute(sql,args))[0];
  let autumn,interim,spring,original,known,blocked,newbie,current;
  await t.test('勾选来源、跳过空档、正式撤销阻止沿用、验收赛季及已经发出的资格',async()=>{
    autumn=await makeSeason('秋',2040);interim=await makeSeason('中',2041);
    known=await register('P4-KNOWN');blocked=await register('P4-BLOCK');newbie=await register('P4-NEW');
    original=await reg(known,autumn,'approved','2040-02-01');
    await reg(blocked,autumn,'approved','2040-02-01');await reg(blocked,interim,'revoked','2041-02-01');
    const check=await makeSeason('演练',2042,{is_acceptance:true});
    await reg(known,check,'revoked','2042-01-20');
    spring=await makeSeason('春',2043,{is_active:true,player_review_policy:'inherit',review_source_seasons:[autumn.id]});
    const results=await rows('SELECT * FROM player_season_registrations WHERE season_id=?',[spring.id]);
    assert.equal(results.length,1);assert.equal(results[0].inherited_from_id,original);assert.equal(results[0].player_id,known.id);
    current=results[0];
    await call('/season/'+autumn.id+'/acceptance',{is_acceptance:true},200,admin,'PUT');
    assert.equal((await rows('SELECT status FROM player_season_registrations WHERE id=?',[current.id]))[0].status,'approved');
    await call('/season/'+autumn.id+'/acceptance',{is_acceptance:false},200,admin,'PUT');
  });
  const auth='/account-lifecycle',link=(p,old)=>call(auth+'/requests',{old_student_id:old},200,p.token);
  const review=(id,expected=200)=>call(auth+'/admin/links/'+id,{action:'approve',reason:'线下核验本人及两份记录'},expected);
  await t.test('关联后用新号报名，保留原资格、旧身份待办、会话失效与同季资格撤销',async()=>{
    const fresh=await playerLogin(newbie.student_id),old=await playerLogin(known.student_id);
    const application=await link(fresh,known.student_id);await review(application.id);
    await call(auth+'/me',undefined,401,old.token);
    await call('/player/login',{student_id:known.student_id,password},401);
    const primary=await playerLogin(newbie.student_id),info=await call(auth+'/me',undefined,200,primary.token);
    assert.equal(info.identities.length,2);assert.equal(info.current_id,newbie.id);
    const [copy]=await rows('SELECT * FROM player_season_registrations WHERE season_id=? AND player_id=?',[spring.id,newbie.id]);
    assert.equal(copy.inherited_from_id,original);assert.equal(copy.inherited_via_id,current.id);
    await require('../../services/playerRegistrationService').assertEligible(pool,newbie.id,spring.id);
    const [competition]=await pool.execute("INSERT INTO season_competitions(season_id,league_type,is_enabled,registration_opens_at,registration_closes_at) VALUES (?,'承接学籍报名',1,NOW()-INTERVAL 2 DAY,NOW()+INTERVAL 2 DAY)",[spring.id]);
    const draft=await call('/player/team-applications',{season_id:spring.id,competition_id:competition.insertId,team_name:'新号报名样例'},201,primary.token,'POST',{'Idempotency-Key':require('node:crypto').randomUUID()});
    const lookup='/player/team-applications/'+draft.application.id+'/players?student_id=';
    assert.equal((await call(lookup+newbie.student_id,undefined,200,primary.token)).id,newbie.id);
    await call(lookup+blocked.student_id,undefined,409,primary.token);
    const historical=await call(auth+'/switch',{id:known.id},200,primary.token);
    assert.equal((await call('/player/me',undefined,200,historical.token)).id,known.id);
    await call(auth+'/student-id',{student_id:'P4-FAIL',current_password:password},403,historical.token);
    assert.equal((await call(auth+'/switch',{id:newbie.id},200,historical.token)).id,newbie.id);
    await call('/player-admin/season-registrations/'+current.id+'/revoke',{reason:'撤销同一本季资格'},200,admin,'POST',{'If-Match':String(current.revision)});
    await assert.rejects(require('../../services/playerRegistrationService').assertEligible(pool,newbie.id,spring.id),{code:'PLAYER_NOT_ELIGIBLE'});
  });
  await t.test('不可改写的同季历史阻止关联，保留两个登录号；裁判改号和旧令牌失效',async()=>{
    const a=await register('P4-H1'),b=await register('P4-H2');await reg(a,autumn,'approved','2040-03-01');await reg(b,autumn,'approved','2040-04-01');
    const req=await link(await playerLogin(b.student_id),a.student_id);await review(req.id,409);
    await playerLogin(a.student_id);await playerLogin(b.student_id);
    await pool.execute("INSERT INTO referee(student_id,name,password_hash,must_change_password,is_active) VALUES ('P4-REF','验收裁判',?,0,1)",[await bcrypt.hash(password,4)]);
    const login=await call('/referee/login',{student_id:'P4-REF',password});
    await call(auth+'/student-id',{student_id:'P4-REF-NEW',current_password:password},200,login.token);
    await call(auth+'/me',undefined,401,login.token);
    await call('/referee/login',{student_id:'P4-REF-NEW',password});
  });
  await t.test('旧裁判的已通过注册承接到新号，新号报名和选派，历史身份保留原岗位',async()=>{
    const hash=await bcrypt.hash(password,4);
    for(const number of ['P4-RO','P4-RN'])await pool.execute("INSERT INTO referee(student_id,name,password_hash,must_change_password,is_active) VALUES (?,'承接裁判',?,0,1)",[number,hash]);
    const old=await call('/referee/login',{student_id:'P4-RO',password}),fresh=await call('/referee/login',{student_id:'P4-RN',password});
    const reg=await call('/season-registration/current/submit',{name:'承接裁判',college:'土木工程学院',height_cm:175,weight_kg:68,grade:'一级',match_types:['足协杯']},201,old.token);
    await call('/season-registration/admin/'+reg.id+'/approve',{reason:'核验其当季裁判注册'});
    const name='执法承接样例';
    await pool.execute("INSERT INTO season_competitions(season_id,league_type,rules_text) VALUES (?,?,'样例')",[spring.id,name]);
    const teams=[];for(const label of ['裁判验收甲','裁判验收乙'])teams.push((await pool.execute('INSERT INTO team(season_id,team_name,league_type) VALUES (?,?,?)',[spring.id,label,name]))[0].insertId);
    const day=n=>new Date(Date.now()+(n*24+8)*3600000).toISOString().slice(0,10);
    const base={match_type:name,team_a_id:teams[0],team_b_id:teams[1],match_date:day(2),match_time:'14:00',venue:'樱花人草'};
    const assigned=await call('/schedule',{...base,field_order:'R1',main_referee_id:old.id});
    const req=await link(fresh,'P4-RO');await review(req.id);
    const primary=await call('/referee/login',{student_id:'P4-RN',password});
    const list=await call('/season-registration/admin/eligible?season_id='+spring.id);assert.ok(list.items.some(r=>r.referee_id===primary.id));assert.ok(!list.items.some(r=>r.referee_id===old.id));
    const [carried]=await rows('SELECT * FROM referee_season_registrations WHERE referee_id=? AND season_id=?',[primary.id,spring.id]);
    assert.equal(carried.status,'approved');assert.equal(carried.carried_from_id,reg.id);
    const historic=await call(auth+'/switch',{id:old.id},200,primary.token);await call('/report/schedule/'+assigned.id,undefined,200,historic.token);
    const next=await call('/schedule',{...base,match_date:day(3),field_order:'R2'});const details=await call('/schedule/'+next.id);
    await call('/match-signups/'+next.id,{action:'save',intentions:['main'],revision:0,schedule_revision:details.schedule_revision},200,primary.token,'PUT');
    await call('/schedule/'+next.id+'/assign-referees',{main_referee_id:primary.id,schedule_revision:details.schedule_revision},200,admin,'PUT');
    const now=await call('/schedule/'+next.id);assert.equal(now.main_referee_id,primary.id);
    await call('/season-registration/admin/'+carried.id+'/return',{reason:'已确认两身份的本季资格退回'});
    assert.equal((await rows('SELECT status FROM referee_season_registrations WHERE id=?',[reg.id]))[0].status,'returned');
  });
  await t.test('月度提醒、宽限复核、本人凭原密码恢复，以及管理员停用保护',async()=>{
    const account=await register('P4-SLEEP');
    await pool.execute("INSERT INTO security_events(event_type,actor_role,target_role,target_id,created_at) VALUES ('login_success','player','player',?,NOW()-INTERVAL 7 MONTH)",[account.id]);
    const retained=await register('P4-KEEP');
    await pool.execute("INSERT INTO security_events(event_type,actor_role,target_role,target_id,created_at) VALUES ('login_success','player','player',?,NOW()-INTERVAL 8 MONTH)",[retained.id]);
    const [legacy]=await pool.execute("INSERT INTO season_competitions(season_id,league_type,rules_text) VALUES (?,'待核赛事','名单有效')",[autumn.id]);
    await pool.execute("INSERT INTO team(season_id,league_type,team_name,manager_player_id) VALUES (?,'待核赛事','待核队',?)",[autumn.id,retained.id]);
    const dormancy=require('../../services/dormancyService');
    await dormancy.monthly();assert.equal(await dormancy.monthly(),false);
    assert.equal((await call(auth+'/admin/inactivity')).items.find(a=>a.id===account.id&&a.role==='player').state,'warned');
    assert.equal((await call(auth+'/admin/inactivity')).items.find(a=>a.id===retained.id&&a.role==='player').state,'protected');
    await call('/competitions/'+legacy.insertId+'/status',{previous:'unverified',status:'ended',basis:'负责人结赛确认'},200,admin,'PUT');
    assert.equal((await call(auth+'/admin/inactivity')).items.find(a=>a.id===retained.id&&a.role==='player').state,'candidate');
    await pool.execute('UPDATE player_accounts SET inactivity_warned_at=NOW()-INTERVAL 31 DAY WHERE id=?',[account.id]);await pool.query('UPDATE account_lifecycle_policy SET last_run_month=NULL WHERE id=1');
    await dormancy.monthly();assert.equal((await rows('SELECT is_active FROM player_accounts WHERE id=?',[account.id]))[0].is_active,0);
    await call('/player/login',{student_id:account.student_id,password:'Wrong!Example2026'},401);
    assert.equal((await rows('SELECT is_active FROM player_accounts WHERE id=?',[account.id]))[0].is_active,0);
    await playerLogin(account.student_id);
    await pool.execute('UPDATE player_accounts SET is_active=0,dormant_at=NULL WHERE id=?',[account.id]);
    const result=await request('/api/player/login',{body:{student_id:account.student_id,password}});assert.ok([401,403].includes(result.status));
  });
  await t.test('跨期同队对应、已有场次标记、场序占用、待定草稿与公开快照隔离',async()=>{
    const name='样例联赛';
    async function comp(s){return (await pool.execute('INSERT INTO season_competitions(season_id,league_type,yellow_threshold,yellow_suspension,red_threshold,red_suspension) VALUES (?,?,3,1,1,1)',[s.id,name]))[0].insertId;}
    const first=await comp(autumn),second=await comp(spring);
    async function team(s,label){return (await pool.execute('INSERT INTO team(season_id,league_type,team_name) VALUES (?,?,?)',[s.id,name,label]))[0].insertId;}
    const home=await team(autumn,'秋甲'),away=await team(autumn,'秋乙'),nextHome=await team(spring,'春甲');
    const fixture=(await pool.execute("INSERT INTO match_schedules(season_id,match_type,team_a_id,team_b_id,team_a_name_snapshot,team_b_name_snapshot,field_order,match_date) VALUES (?,?,?,?,'秋甲','秋乙','P1','2040-05-01')",[autumn.id,name,home,away]))[0].insertId;
    let e=await call('/competitions/editions',{title:'验收跨学期联赛',competition_id:first,template:'friendship'});
    const change=async(action,body)=>e=await call('/competitions/editions/'+e.id+'/'+action,{revision:e.revision,...body});
    const published=()=>call('/public/competitions/'+second+'/format',undefined,200,null);
    await change('extend',{competition_id:second});await change('team',{team_id:nextHome,identity_team_id:home});
    const m=e.matches.find(m=>m.id===fixture);
    await change('tags',{matches:[{schedule_id:fixture,schedule_revision:m.schedule_revision,stage_key:'league',group_key:'A'}]});
    await call('/competitions/editions/'+e.id+'/publish',{revision:e.revision,reason:'规则未齐'},409);
    assert.equal(await published(),null);
    const spec=e.draft;spec.pending=[];const stage=spec.stages[0];stage.reapply=true;stage.groups[0].size=2;stage.groups[0].teams=[home,away];
    await change('draft',{configuration:spec});await change('publish',{reason:'两队名单和排序已核实'});
    assert.equal((await published()).matches[0].field_order,'P1');
    assert.equal((await call('/public/competitions?season_id='+spring.id,undefined,200,null)).competitions.find(c=>c.id===second).has_published_format,1);
    e.draft.stages[0].name='草稿尚未公开';await change('draft',{configuration:e.draft});assert.equal((await published()).format.stages[0].name,'循环赛');
    await assert.rejects(require('../../services/scheduleService').ensureFieldOrderAvailable(pool,spring.id,name,'P1'),/场序/);
    await pool.execute('UPDATE team SET manager_player_id=? WHERE id=?',[newbie.id,nextHome]);
    const previous={key:home+':p'+known.id,player_name:'验收球员',team_id:home,player_id:known.id};
    const unresolved={key:home+':r99999',team_id:home,player_name:'同名待核'};
    const replay=await require('../../services/editionDiscipline').collect(pool,{id:second,season_id:spring.id,league_type:name},async(_c,id)=>id===first?[{operation:'report',payload:{cards:[previous,unresolved]}}]:[]);
    assert.equal(replay.events[0].payload.cards[0].key,nextHome+':p'+newbie.id);assert.equal(replay.warnings.length,1);
    for(const entry of [previous,unresolved])await pool.execute("INSERT INTO competition_discipline_events(competition_id,operation,actor_admin_id,reason,payload,created_at) VALUES (?,'edit',(SELECT MIN(id) FROM admin),'样例纪律',?,NOW())",[first,JSON.stringify({...entry,mode:'设置',values:{yellow:1,remaining:2},kickoff:'2040-05-01 08:00'})]);
    const springDiscipline=await call('/competitions/'+second+'/discipline');
    const penalty=springDiscipline.groups.find(t=>t.id===nextHome).players.find(p=>p.player_id===newbie.id);
    assert.equal(penalty.remaining,2);assert.equal(penalty.yellow,1);assert.ok(springDiscipline.warnings.some(w=>w.key===unresolved.key));
    const source=await call('/competitions/editions',{title:'下一届',source_edition_id:e.id,competition_id:(await comp(interim))});
    assert.deepEqual(source.draft.stages[0].groups[0].teams,[]);assert.equal(source.draft.stages[0].name,'循环赛');assert.equal(source.published_version,null);
    await call('/competitions/'+second+'/status',{previous:'unverified',status:'ended',basis:'负责人确认'},200,admin,'PUT');
  });
  await t.test('撤销报名从候选和新版名单移除，保留原场次、纪律、旧版签表和有效的跨期对应',async()=>{
    const league='撤销报名验收';
    async function addCompetition(season){
      return (await pool.execute('INSERT INTO season_competitions(season_id,league_type,yellow_threshold,yellow_suspension,red_threshold,red_suspension) VALUES (?,?,3,1,1,1)',[season.id,league]))[0].insertId;
    }
    async function addTeam(season,label,revoked=0){
      return (await pool.execute('INSERT INTO team(season_id,league_type,team_name,registration_revoked) VALUES (?,?,?,?)',[season.id,league,label,revoked]))[0].insertId;
    }
    const first=await addCompetition(autumn),second=await addCompetition(spring);
    const unused=await addTeam(autumn,'已撤销未排赛',1),home=await addTeam(autumn,'秋主队'),away=await addTeam(autumn,'秋客队'),reserve=await addTeam(autumn,'有效未排赛');
    const continued=await addTeam(spring,'春季主队');
    await pool.execute("INSERT INTO match_schedules(season_id,match_type,team_a_id,team_b_id,team_a_name_snapshot,team_b_name_snapshot,field_order,match_date) VALUES (?,?,?,?,'秋主队','秋客队','R1','2040-05-01')",[autumn.id,league,home,away]);
    await pool.execute("INSERT INTO match_schedules(season_id,match_type,team_a_id,team_b_id,team_a_name_snapshot,team_b_name_snapshot,field_order,match_date) VALUES (?,?,?,?,'秋客队','秋主队','F1','2040-05-10')",[autumn.id,league,away,home]);
    let e=await call('/competitions/editions',{competition_id:first,title:league,template:'friendship'});
    const endpoint='/competitions/editions/'+e.id;
    async function change(action,body){e=await call(endpoint+'/'+action,{revision:e.revision,...body});}
    assert.deepEqual(e.teams.map(t=>t.id).sort(),[home,away,reserve].sort());
    assert.equal((await rows('SELECT team_id FROM edition_team_links WHERE team_id=?',[unused])).length,0);
    await change('extend',{competition_id:second});await change('team',{team_id:continued,identity_team_id:home});
    await call(endpoint+'/team',{revision:e.revision,team_id:unused},400);
    const spec=e.draft;spec.pending=[];spec.stages[0].reapply=true;
    const group=spec.stages[0].groups[0];group.size=2;group.teams=[home,unused];
    await call(endpoint+'/draft',{revision:e.revision,configuration:spec},400);
    group.teams=[home,away];
    spec.stages.push(require('../../utils/editionFormat').stage('final','决赛','knockout',{ties:[{id:'F1',home:'A.1',away:'A.2'}],drawResults:[{tie:'F1',home,away}]}));
    await change('draft',{configuration:spec});
    const match=e.matches.find(m=>m.field_order==='R1'),final=e.matches.find(m=>m.field_order==='F1');
    await change('tags',{matches:[{schedule_id:match.id,schedule_revision:match.schedule_revision,stage_key:'league',group_key:'A'},
      {schedule_id:final.id,schedule_revision:final.schedule_revision,stage_key:'final',tie_key:'F1',leg:1}]});
    await change('publish',{reason:'核对第一版'});
    const publicView=()=>call('/public/competitions/'+first+'/format',undefined,200,null);
    assert.ok(!(await publicView()).teams.some(t=>t.id===unused));
    await pool.execute('UPDATE team SET registration_revoked=1 WHERE id=?',[home]);
    await change('publish',{reason:'春季同队仍有效，核对原决赛'});
    assert.equal((await publicView()).matches.find(m=>m.id===final.id).tie_key,'F1');
    await pool.execute('UPDATE team SET registration_revoked=1 WHERE id=?',[away]);
    e=await call(endpoint);
    assert.ok(!e.teams.some(t=>t.id===home||t.id===away));
    assert.equal(e.identities.find(t=>t.identity_team_id===home).id,continued);
    assert.ok(e.issues.some(issue=>issue.includes('抽签结果')));assert.ok(e.changes.some(issue=>issue.includes('参赛队')));
    await call(endpoint+'/publish',{revision:e.revision,reason:'旧签表待核'},409);
    assert.deepEqual((await publicView()).format.stages[0].groups[0].teams,[home,away]);
    e.draft.stages[0].groups[0].teams=[home,reserve];e.draft.stages[1].drawResults=[];
    await change('draft',{configuration:e.draft});await change('publish',{reason:'撤销后重新核对名单'});
    const updated=await publicView();
    assert.deepEqual(updated.teams.map(t=>t.id).sort(),[reserve,continued].sort());
    const historicalMatch=updated.matches.find(m=>m.id===match.id);
    assert.equal(historicalMatch.away,'秋客队');assert.equal(historicalMatch.group_key,'A');
    const entry={key:away+':p'+known.id,team_id:away,player_id:known.id,player_name:'历史球员',mode:'设为',values:{yellow:1},kickoff:'2040-05-01 08:00'};
    await pool.execute("INSERT INTO competition_discipline_events(competition_id,operation,actor_admin_id,reason,payload,created_at) VALUES (?,'edit',(SELECT MIN(id) FROM admin),'历史纪律',?,NOW())",[first,JSON.stringify(entry)]);
    const discipline=await call('/competitions/'+first+'/discipline');
    assert.ok(!discipline.groups.some(t=>t.id===unused));
    assert.equal(discipline.groups.find(t=>t.id===away).players[0].current_member,false);
    await pool.execute('UPDATE team SET registration_revoked=0 WHERE id=?',[unused]);
    await change('team',{team_id:unused,identity_team_id:unused});
    assert.ok(e.identities.some(t=>t.identity_team_id===unused));
  });
};
