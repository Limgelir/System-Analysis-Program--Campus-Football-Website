const assert = require('node:assert/strict');

module.exports = async ({t,pool,admin,base,season,refs,date,call,detail,request,expectStatus}) => {
  const created=[];
  const main=refs[5], supervisor=refs[6];
  const create=async (order,options={}) => {
    const m=await call('/api/schedule',{...base,field_order:order,match_date:date(-3),fourth_required:false,
      main_referee_id:main.id,supervisor_required:true,supervisor_id:supervisor.id,...options},'POST');
    created.push(m.id);return m;
  };
  const draw={forfeit_side:'none',home_score:0,away_score:0};
  const update=(matches,action='confirm',token=admin,status=200,reason) => call('/api/schedule/completions',
    {matches:matches.map(({id,schedule_revision,score=draw})=>({id,schedule_revision,score})),action,reason},'POST',token,status);
  const workbench=async()=> (await call('/api/schedule/workbench?season_id='+season.id)).summary;
  const counts=s=>['completion_missing','completion_main','completion_supervisor'].map(k=>Number(s[k]));
  const list=filter=>call('/api/schedule?season_id='+season.id+'&page_size=100&completion_status='+filter);
  const cleanup=async()=>{for(const id of created.splice(0)) await call('/api/schedule/'+id,undefined,'DELETE');};

  await t.test('独立主裁催交清单与 Excel 一致，按排期和当前主裁报告状态催交',async()=>{
    const path='/api/schedule/missing-main-reports', query='?season_id='+season.id;
    const items=async()=> (await call(path+query)).items;
    try {
      const a=await create('MD1'), b=await create('MD2');
      const [ref]=await pool.execute("INSERT INTO external_referees(name,created_by_admin_id) SELECT '催交验收外裁',MIN(id) FROM admin");
      const ext=await create('MD3',{main_referee_id:'external:'+ref.insertId});
      const empty=await create('MD4',{main_referee_id:null});
      const future=await create('MD5',{match_date:date(1)});
      const pending=await create('MD6');
      await call('/api/schedule/'+pending.id+'/postponements',{mode:'pending',schedule_revision:pending.schedule_revision},'POST');
      const today=await create('MD7',{match_date:date(0),match_time:'00:00'});
      const todayNoTime=await create('MD8',{match_date:date(0)});
      await pool.execute('UPDATE match_schedules SET match_time=NULL WHERE id IN (?,?)',[b.id,todayNoTime.id]);
      await update([b]);
      assert.equal((await detail(a.id)).completion.state,'verify');
      const rows=await items(), status=async id=>(await items()).find(m=>m.id===id)?.report_status;
      assert.equal(rows.find(m=>m.id===ext.id).main_referee,'催交验收外裁');
      assert.equal(rows.find(m=>m.id===a.id).status_label,'从未提交');
      assert.equal(rows.find(m=>m.id===b.id).status_label,'从未提交');
      assert.ok(!rows.some(m=>[empty.id,future.id,pending.id,today.id,todayNoTime.id].includes(m.id)));
      assert.equal(Number((await workbench()).overdue_main),rows.length);

      const report='/api/report/schedule/'+a.id, manage='/api/report/admin/schedule/'+a.id;
      await call(report+'/main',draw,'POST',main.token);
      assert.equal(await status(a.id),'draft');
      await call(report+'/main/submit',{},'POST',main.token);
      assert.equal(await status(a.id),undefined);
      await call(manage+'/sections/main/return',{reason:'请核对'},'POST');
      assert.equal(await status(a.id),'returned');
      await call(report+'/main',draw,'POST',main.token);
      assert.equal(await status(a.id),'revising');
      const revised=await items(), result=await request(path+'/export'+query,{token:admin,binary:true});
      expectStatus(result,200,'下载 XLSX');
      assert.match(result.headers.get('content-type'),/spreadsheetml/);
      const xlsx=require('xlsx'), book=xlsx.read(result.data);
      const table=xlsx.utils.sheet_to_json(book.Sheets[book.SheetNames[0]],{header:1,defval:null});
      assert.deepEqual(table[0],['比赛日期','时间','场序','比赛类型','主队','客队','主裁判姓名','报告状态']);
      assert.deepEqual(table.slice(1),revised.map(m=>[m.match_date,m.time_label,m.field_order,m.match_type,m.team_a,m.team_b,m.main_referee,m.status_label]));
      await call(report+'/main/submit',{},'POST',main.token);
      assert.equal(await status(a.id),undefined);
      await call(path+'?season_id=bad',undefined,'GET',admin,400);
      await call(path,undefined,'GET',main.token,403);
      await call(path+'/export',undefined,'GET',main.token,403);
      const other=(await call(path)).seasons.find(s=>s.id!==season.id);
      assert.ok(other);
      assert.ok(!(await call(path+'?season_id='+other.id)).items.some(m=>created.includes(m.id)));
    } finally {await cleanup();}
  });

  await t.test('按完赛凭据和岗位统计；延期不计，外裁代填、退回、重交实时更新',async()=>{
    const baseline=counts(await workbench());
    const differences=async()=>counts(await workbench()).map((n,i)=>n-baseline[i]);
    try {
      const missing=await create('CF1',{assistant1_id:refs[7].id,assistant2_id:refs[8].id});
      const delayed=await create('CF2');
      await call('/api/schedule/'+delayed.id+'/postponements',{mode:'pending',schedule_revision:delayed.schedule_revision},'POST');
      const [external]=await pool.execute("INSERT INTO external_referees(name,created_by_admin_id) SELECT '缺报验收外裁',MIN(id) FROM admin");
      const done=await create('CF3',{main_referee_id:'external:'+external.insertId,supervisor_required:false,supervisor_id:null});
      await call('/api/report/admin/schedule/'+done.id+'/main/submit',{},'POST');
      assert.equal((await detail(done.id)).completion.state,'confirmed');
      assert.equal((await detail(done.id)).completion.supervisor,null);
      await update([missing],'confirm',supervisor.token,403);
      await update([missing],'confirm',main.token);
      assert.deepEqual(await differences(),[1,1,1]);
      assert.ok((await list('missing')).some(m=>m.id===missing.id));
      assert.ok(!(await list('missing')).some(m=>[done.id,delayed.id].includes(m.id)));
      const report='/api/report/schedule/'+missing.id, manage='/api/report/admin/schedule/'+missing.id;
      await call(report+'/supervisor',{reviews:['main','assistant1','assistant2'].map(target_role=>({target_role,score:8}))},'POST',supervisor.token);
      assert.equal((await detail(missing.id)).completion.supervisor,'draft');
      await call(report+'/supervisor/submit',{},'POST',supervisor.token);
      await update([await detail(missing.id)],'undo',admin,200,'重复登记，已有监督提交记录');
      assert.equal((await detail(missing.id)).completion.source,'report');
      assert.deepEqual(await differences(),[1,1,0]);
      await call(manage+'/sections/supervisor/return',{reason:'补充说明'},'POST');
      assert.equal((await detail(missing.id)).completion.supervisor,'returned');
      assert.deepEqual(await differences(),[1,1,1]);
      await call(report+'/main/submit',{},'POST',main.token);
      await call(report+'/supervisor/submit',{},'POST',supervisor.token);
      assert.deepEqual(await differences(),[0,0,0]);
      assert.equal((await detail(missing.id)).completion.source,'result');
    } finally {await cleanup();}
  });
  await t.test('批量确认整批提交、误点撤销留痕、并发、角色权限及原延期锁定',async()=>{
    try {
      const a=await create('CF4'), b=await create('CF5'), future=await create('CF6',{match_date:date(5)});
      await update([a,b],'confirm',main.token,403);
      await update([a,future],'confirm',admin,409);
      assert.equal((await detail(a.id)).completion.state,'verify');
      await update([a,b]);
      const current=await detail(a.id), path='/api/schedule/'+a.id;
      await update([a],'undo',admin,409,'过期页面');
      await call(path,{...base,field_order:'CF4',match_date:date(-4)},'PUT',admin,409);
      await call(path+'/postponements',{mode:'pending',schedule_revision:current.schedule_revision},'POST',admin,409);
      await call(path+'/assign-referees',{main_referee_id:refs[9].id},'PUT');
      const reassigned=await detail(a.id);
      await update([reassigned],'undo',main.token,403,'误点');
      await update([reassigned],'undo',admin,400,' ');
      await update([reassigned],'undo',admin,200,'赛后核实比赛实际延期');
      const history=await call(path+'/completion-history');
      assert.deepEqual(history.map(e=>e.confirmed),[0,1]);
      assert.equal(history[0].reason,'赛后核实比赛实际延期');
      await call(path+'/completion-history',undefined,'GET',main.token,403);
      const undone=await detail(a.id);
      await update([undone],'confirm',main.token,403);
      await call(path+'/postponements',{mode:'pending',schedule_revision:undone.schedule_revision},'POST');
      await call('/api/report/schedule/'+b.id+'/main',{home_score:0,away_score:0},'POST',main.token);
      await update([await detail(b.id)],'undo',admin,200,'需重新核实');
      const draft=await detail(b.id);
      assert.equal(draft.completion.state,'verify');assert.equal(draft.completion.main,'draft');
      await call('/api/schedule/'+b.id+'/postponements',{mode:'pending',schedule_revision:draft.schedule_revision},'POST',admin,409);
      const body={action:'confirm',matches:[{id:b.id,schedule_revision:draft.schedule_revision,score:draw}]};
      const outcomes=await Promise.all([1,2].map(()=>request('/api/schedule/completions',{method:'POST',body,token:admin})));
      assert.deepEqual(outcomes.map(r=>r.status).sort(),[200,409]);
      await call('/api/report/schedule/'+future.id+'/main',{forfeit_side:'away',home_score:3,away_score:0},'POST',main.token);
      assert.equal((await detail(future.id)).completion.state,'upcoming');
      await call('/api/report/schedule/'+future.id+'/main/submit',{},'POST',main.token);
      assert.equal((await detail(future.id)).completion.state,'confirmed');
    } finally {await cleanup();}
  });
  await t.test('逐场比分公开、平局点球和弃权、报告草稿及发布优先级',async()=>{
    try {
      const a=await create('CF11'), b=await create('CF12');
      const shootout={...draw,home_score:1,away_score:1,home_penalty_score:5,away_penalty_score:4};
      const penaltyFree={...draw,home_penalty_score:0,away_penalty_score:0};
      const raw=matches=>call('/api/schedule/completions',{action:'confirm',matches},'POST',admin,400);
      for (const score of [undefined,{}, {...draw,home_score:''},{...draw,away_score:31},
        {...shootout,away_penalty_score:5},{...draw,home_penalty_score:2},
        {...shootout,forfeit_side:'home'},{...draw,forfeit_side:'unknown'}]) {
        await raw([{id:a.id,schedule_revision:a.schedule_revision,score:draw},{id:b.id,schedule_revision:b.schedule_revision,score}]);
      }
      assert.equal((await detail(a.id)).completion.state,'verify');
      const reportPath='/api/report/schedule/'+a.id, reportB='/api/report/schedule/'+b.id;
      await call(reportB+'/main',draw,'POST',main.token);
      const award={home_score:3,away_score:0,forfeit_side:'away'};
      await update([{...a,score:shootout},{...b,score:award}]);
      const game=async(id,token=null)=> (await call(token?'/api/player/team-results/'+base.team_a_id:'/api/public/teams/'+base.team_a_id,undefined,'GET',token)).matches.find(m=>m.id===id);
      const [player]=await pool.execute("INSERT INTO player_accounts(student_id,name,college,password_hash) VALUES ('CF-PLAYER','比分验收球员','土木工程学院','unused')");
      const playerToken=require('jsonwebtoken').sign({id:player.insertId,role:'player',tokenVersion:0},process.env.JWT_SECRET);
      const publicMatch=await game(a.id);
      assert.deepEqual(publicMatch.result,{...shootout,goals:[]});
      assert.deepEqual((await game(a.id,playerToken)).result,publicMatch.result);
      assert.equal((await game(b.id)).result.forfeit_side,'away');
      const first=await call(reportPath,undefined,'GET',main.token);
      assert.deepEqual(first.manual_score_prefill,shootout);
      assert.equal(first.report.home_score,0);
      assert.equal(first.schedule.completion.main,'unsubmitted');
      assert.equal((await call(reportB,undefined,'GET',main.token)).manual_score_prefill,null);
      await update([await detail(b.id)],'undo',admin,200,'更正判定比分');
      assert.equal((await game(b.id)).result,null);
      await update([{...await detail(b.id),score:{...draw,forfeit_side:'both'}}]);
      assert.deepEqual((await game(b.id)).result,{...penaltyFree,forfeit_side:'both',goals:[]});
      await call(reportPath+'/main',award,'POST',main.token);
      assert.equal((await game(a.id)).status,'confirmed');
      assert.deepEqual((await game(a.id)).result,publicMatch.result);
      const submitted=await call(reportPath+'/main/submit',{},'POST',main.token);
      assert.equal(submitted.manual_score_differs,true);
      assert.equal(submitted.schedule.completion.supervisor,'unsubmitted');
      assert.equal((await game(a.id)).status,'published');
      assert.deepEqual((await game(a.id)).result,{...penaltyFree,...award,goals:[]});
      await update([await detail(a.id)],'undo',admin,200,'按已发布判定核实');
      assert.equal((await game(a.id)).result.forfeit_side,'away');
      assert.deepEqual((await call('/api/schedule/'+a.id+'/completion-history')).map(e=>e.score),[shootout,shootout]);
    } finally {await cleanup();}
  });
  await t.test('北京时间按结束、开球和次日零点待核；历史图片不当作提交',async()=>{
    const c=await pool.getConnection(), schedules=require('../../services/scheduleService');
    try {
      const a=await create('CF7',{match_date:'2027-01-01',match_time:'18:00-19:00'});
      const b=await create('CF8',{match_date:'2027-01-01',match_time:'18:00'});
      const old=await create('CF9',{match_date:'2027-01-01'});
      await pool.execute('UPDATE match_schedules SET match_time=NULL WHERE id=?',[old.id]);
      await pool.execute("UPDATE match_reports SET fourth_official_image_path='historic-image.jpg' WHERE schedule_id=?",[old.id]);
      const missingMain=require('../../services/missingMainReports');
      for (const [instant,expected] of [
        ['2027-01-01T09:59:59Z',['upcoming','upcoming','upcoming']],
        ['2027-01-01T10:00:00Z',['upcoming','verify','upcoming']],
        ['2027-01-01T11:00:00Z',['verify','verify','upcoming']],
        ['2027-01-01T16:00:00Z',['verify','verify','verify']]
      ]) {
        await c.query('SET timestamp=?',[Date.parse(instant)/1000]);
        const states=[];for (const m of [a,b,old]) states.push((await schedules.queryScheduleDetail(c,m.id)).completion);
        assert.deepEqual(states.map(s=>s.state),expected);
        assert.equal(states[2].main,'draft');
        const [due]=await c.execute(`SELECT s.id FROM match_schedules s LEFT JOIN match_reports mr ON mr.schedule_id=s.id
          ${missingMain.assignmentJoin} WHERE s.id IN (?,?,?) AND ${missingMain.overdue} ORDER BY s.id`,[a.id,b.id,old.id]);
        const overdueIds=instant.endsWith('16:00:00Z')?[a.id,b.id,old.id]:instant.endsWith('11:00:00Z')?[a.id]:[];
        assert.deepEqual(due.map(m=>m.id),overdueIds);
      }
      expectStatus(await request('/api/schedule?completion_status=unknown',{token:admin}),400,'校验完赛筛选');
    } finally {await c.query('SET timestamp=DEFAULT');c.release();await cleanup();}
  });
  await t.test('历史赛季只有正式提交历史仍可追溯，空草稿与选传图片不产生完赛依据',async()=>{
    try {
      const m=await create('CF10');
      await pool.execute(`INSERT INTO report_section_history(report_id,section,revision,version_no,operation,source_type,after_snapshot)
        VALUES (?,'supervisor',1,1,'submit','legacy',JSON_OBJECT())`,[m.report_id]);
      await pool.execute('UPDATE seasons SET is_active=0 WHERE id=?',[season.id]);
      const historical=(await list('missing')).find(row=>row.id===m.id);
      assert.equal(historical.completion.source,'report');
      const reminders=()=>call('/api/schedule/missing-main-reports?season_id='+season.id);
      assert.equal((await reminders()).items.find(row=>row.id===m.id).report_status,'unsubmitted');
      await pool.execute("UPDATE report_section_history SET section='main' WHERE report_id=? AND operation='submit'",[m.report_id]);
      assert.equal((await reminders()).items.find(row=>row.id===m.id).report_status,'revising');
      assert.match(historical.completion.recorded_date,/^\d{4}-\d\d-\d\d$/);
      assert.equal(historical.completion.main,'unsubmitted');
      assert.equal((await list('verify')).some(row=>row.id===m.id),false);
      await pool.execute("DELETE FROM report_section_history WHERE report_id=? AND operation='submit'",[m.report_id]);
      await pool.execute(`INSERT INTO report_section_states(report_id,section,original_submission)
        VALUES (?,'supervisor',JSON_OBJECT('submitted_at','2026-11-01 09:15:00'))
        ON DUPLICATE KEY UPDATE original_submission=VALUES(original_submission)`,[m.report_id]);
      assert.equal((await detail(m.id)).completion.recorded_date,'2026-11-01');
      await call('/api/schedule/'+m.id+'/postponements',{mode:'pending',schedule_revision:m.schedule_revision},'POST',admin,409);
    } finally {await pool.execute('UPDATE seasons SET is_active=1 WHERE id=?',[season.id]);await cleanup();}
  });
};
