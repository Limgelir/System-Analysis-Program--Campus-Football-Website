const assert = require('node:assert/strict');

module.exports = async ({t,pool,admin,base,refs,date,call,save,record,detail,request,expectStatus}) => {
  await t.test('延期与补排保留原场次，释放全部岗位与报名；冲突需逐次确认，报告锁定', async () => {
    const referee = refs[5];
    const initial = await call('/api/schedule',{...base,field_order:'PP1',match_time:'10:30'},'POST');
    const collision = await call('/api/schedule',{...base,field_order:'PP2',match_date:date(3),match_time:'13:00-15:00'},'POST');
    const path = '/api/schedule/'+initial.id;
    const assign = (id, ref) => call('/api/schedule/'+id+'/assign-referees',{main_referee_id:ref.id},'PUT');
    const update = (body,expected=200) => call(path+'/postponements',body,'POST',admin,expected);
    const events = () => call(path+'/postponements');
    await save(referee,initial.id);
    const assigned = await assign(initial.id,referee);
    await assign(collision.id,referee);
    const target = {mode:'rescheduled',match_date:date(3),match_time:'14:00-16:00',schedule_revision:assigned.schedule_revision};
    const warning = await update(target,409);
    assert.ok(warning.conflicts.some(x=>x.message.includes('球队、场地') && x.message.includes('PP2')));
    assert.ok(warning.conflicts.some(x=>x.referee_id===referee.id && x.message.includes('PP2')));
    assert.equal((await detail(initial.id)).signup_count,1);
    assert.equal((await events()).length,0);
    const delayed = await update({mode:'pending',schedule_revision:assigned.schedule_revision});
    assert.equal(delayed.id,initial.id); assert.equal(delayed.field_order,'PP1');
    assert.deepEqual([delayed.match_date,delayed.match_time,delayed.match_end_time],[null,null,null]);
    assert.equal(delayed.postponement_status,'pending');
    assert.equal(delayed.signup_count,0); assert.equal(delayed.main_referee_id,null); assert.deepEqual(delayed.officials,[]);
    const own = await request('/api/schedule/my-assignments',{token:referee.token});
    expectStatus(own,200,'原选派延期提示');
    assert.ok(!own.data.data.some(s=>s.id===initial.id));
    assert.ok(own.data.meta.postponed_assignments.some(s=>s.id===initial.id && s.match_date===null));
    const [event] = await events();
    assert.equal(event.invalidated_signups,1); assert.equal(event.before_schedule.match_date,base.match_date);
    assert.equal(event.previous_officials[0].referee_id,referee.id);
    const signup = await record(referee,initial.id);
    assert.equal(signup.signup_status,'postponed'); assert.equal(signup.can_apply,false);
    await save(referee,initial.id,['main'],400);
    await call(path+'/assign-referees',{main_referee_id:referee.id},'PUT',admin,409);
    await call(path,{...base,field_order:'PP1'},'PUT',admin,409);
    await call('/api/schedule',{...base,field_order:'PP1'},'POST',admin,400);
    await call('/api/report/admin/schedule/'+initial.id+'/main',{home_score:0,away_score:0},'POST',admin,409);
    const pending = await call('/api/schedule?postponement_status=pending');
    assert.ok(pending.some(s=>s.id===initial.id));
    assert.ok(!(await call('/api/schedule?report_status=main_pending')).some(s=>s.id===initial.id));
    const publicGames = await call('/api/public/teams/'+base.team_a_id,undefined,'GET',null);
    assert.equal(publicGames.matches.find(m=>m.id===initial.id).postponement_status,'pending');
    const edited = await call(path,{...base,field_order:'PP1',match_date:null,match_time:null,venue:'铁笼'},'PUT');
    assert.equal(edited.postponement_status,'pending'); assert.equal(edited.match_date,null);
    await call(path,{...base,field_order:'PP1',match_date:null,match_time:null,main_referee_id:referee.id},'PUT',admin,409);
    const reproposed = {...target,schedule_revision:edited.schedule_revision,confirm_conflicts:warning.confirmation};
    const newWarning = await update(reproposed,409);
    assert.notEqual(newWarning.confirmation,warning.confirmation);
    const booked = await update({...reproposed,confirm_conflicts:newWarning.confirmation});
    assert.equal(booked.postponement_status,'rescheduled'); assert.equal(booked.signup_count,0);
    assert.equal(booked.match_time,'14:00'); assert.equal(booked.match_end_time,'16:00');
    await update(reproposed,409);
    assert.equal((await save(referee,initial.id)).signup_status,'active');
    const log = await call('/api/match-signups/admin/'+initial.id+'/'+signup.signup_id+'/history');
    assert.deepEqual(log.map(h=>h.operation),['reapply','postpone','signup']);
    const reassigned = await assign(initial.id,referee);
    const past = await update({mode:'rescheduled',match_date:date(-2),match_time:'09:00',schedule_revision:reassigned.schedule_revision});
    assert.equal(past.match_date,date(-2)); assert.equal(past.signup_count,0); assert.deepEqual(past.officials,[]);
    await save(referee,initial.id,['main'],400);
    await pool.execute('UPDATE match_reports SET main_report_started_at=NOW() WHERE schedule_id=?',[initial.id]);
    await update({mode:'pending',schedule_revision:past.schedule_revision},409);
    assert.equal((await events()).length,3);
    await pool.execute('UPDATE match_reports SET main_report_started_at=NULL WHERE schedule_id=?',[initial.id]);
    await pool.execute('INSERT INTO match_publications(report_id,version_no,result_snapshot,published_at) VALUES (?,1,JSON_OBJECT(),NOW())',[past.report_id]);
    await update({mode:'pending',schedule_revision:past.schedule_revision},409);
    assert.equal((await events()).length,3);
    await call(path+'/postponements',undefined,'GET',referee.token,403);
    await call(path,undefined,'DELETE'); await call('/api/schedule/'+collision.id,undefined,'DELETE');
  });
  await t.test('五人制含外部裁判全部清席，超出报名窗口等待重报，失败可重试', async () => {
    const future = await call('/api/schedule',{...base,field_order:'PP3',futsal:true,supervisor_required:true},'POST');
    const path='/api/schedule/'+future.id;
    const [external] = await pool.execute("INSERT INTO external_referees(name,created_by_admin_id) SELECT '延期验收外裁',MIN(id) FROM admin");
    const assigned = await call(path+'/assign-referees',{main_referee_id:refs[5].id,second_referee_id:refs[6].id,
      timekeeper_id:'external:'+external.insertId,supervisor_id:refs[7].id},'PUT');
    await save(refs[5],future.id);
    const body = {mode:'rescheduled',schedule_revision:assigned.schedule_revision,match_date:date(10),match_time:'20:00'};
    await pool.query("CREATE TRIGGER postponement_test_fail BEFORE INSERT ON schedule_postponements FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='isolated test failure'");
    try { await call(path+'/postponements',body,'POST',admin,500); }
    finally { await pool.query('DROP TRIGGER postponement_test_fail'); }
    const before = await detail(future.id);
    assert.equal(before.schedule_revision,assigned.schedule_revision);
    assert.equal(before.signup_count,1); assert.equal(before.officials.length,4);
    const responses = await Promise.all([1,2].map(()=>request(path+'/postponements',{method:'POST',token:admin,body})));
    assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
    const [event] = await call(path+'/postponements');
    assert.equal(event.previous_officials.length,4);
    assert.equal(event.previous_officials.find(a=>a.role==='timekeeper').name_snapshot,'延期验收外裁');
    const after = await detail(future.id);
    assert.equal(after.officials.length,0); assert.equal(after.signup_count,0);
    assert.deepEqual([after.main_referee_id,after.second_referee_id,after.timekeeper_id,after.supervisor_id],[null,null,null,null]);
    const old = await record(refs[5],future.id);
    assert.equal(old.signup_status,'postponed'); assert.equal(old.can_apply,false);
    await call(path,undefined,'DELETE');
  });
  await t.test('补排保留已指定名单，未指定名单随实际比赛日期生效', async () => {
    const [[team]] = await pool.execute('SELECT season_id FROM team WHERE id=?',[base.team_a_id]);
    const sides = [];
    for (const name of ['延期名单甲','延期名单乙']) {
      const [created] = await pool.execute('INSERT INTO team(season_id,league_type,team_name) VALUES (?,?,?)',[team.season_id,base.match_type,name]);
      const side={id:created.insertId,batches:[]};
      for (const [index,offset] of [-14,-1].entries()) {
        const [batch] = await pool.execute('INSERT INTO team_roster_batches(team_id,season_id,version_no,effective_from) VALUES (?,?,?,?)',[side.id,team.season_id,index+1,date(offset)]);
        await pool.execute("INSERT INTO team_player(roster_batch_id,team_id,jersey_number,player_name) VALUES (?,?,'9',?)",[batch.insertId,side.id,name+index]);
        side.batches.push(batch.insertId);
      }
      sides.push(side);
    }
    const game=await call('/api/schedule',{...base,field_order:'PP4',match_date:date(-5),team_a_id:sides[0].id,team_b_id:sides[1].id},'POST');
    const path='/api/schedule/'+game.id, rosters='/api/report/admin/schedule/'+game.id+'/rosters';
    const initial=await call(rosters);
    await call(rosters,{team_id:sides[0].id,roster_batch_id:sides[0].batches[0],reason:'保留真实名单',review_token:initial.review_token},'PUT');
    const pending=await call(path+'/postponements',{mode:'pending',schedule_revision:game.schedule_revision},'POST');
    const pendingRosters=await call(rosters);
    assert.deepEqual(pendingRosters.items.map(x=>x.roster_batch_id),[sides[0].batches[0],null]);
    assert.ok(pendingRosters.items.every(s=>!s.can_edit));
    await call(path+'/postponements',{mode:'rescheduled',schedule_revision:pending.schedule_revision,match_date:date(1),match_time:'22:40'},'POST');
    assert.deepEqual((await call(rosters)).items.map(s=>s.roster_batch_id),[sides[0].batches[0],sides[1].batches[1]]);
    await call(path,undefined,'DELETE');
  });
};
