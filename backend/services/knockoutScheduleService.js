const crypto=require('node:crypto');
const workflow=require('../utils/playerWorkflow');
const {businessError,id}=require('../utils/playerRules');
const {fieldOrder}=require('../utils/competitionRules');
const {parseJson}=require('../utils/reportHistory');
const {planRound,reservedOrders}=require('../utils/knockoutSchedule');
const editions=require('./editionService');
const rankings=require('./editionRankingService');
const schedules=require('./scheduleService');
const conflict=message=>businessError(message,409);

async function load(c,editionId,body,user,write){
  const [[e]]=await c.execute('SELECT published_version FROM competition_editions WHERE id=?'+(write?' FOR UPDATE':''),[editionId]);
  if(!e?.published_version)throw conflict('请先发布赛制和签表');
  const [[v]]=await c.execute('SELECT configuration FROM edition_versions WHERE edition_id=? AND version_no=?',[editionId,e.published_version]);
  const snapshot=parseJson(v.configuration);
  const term=snapshot.terms.find(t=>t.id===id(body.competition_id));
  if(!term)throw conflict('该学期赛事尚未加入已发布赛制');
  const [[state]]=await c.execute('SELECT s.is_active,c.competition_status FROM season_competitions c JOIN seasons s ON s.id=c.season_id WHERE c.id=?'+(write?' FOR SHARE':''),[term.id]);
  const editable=!!state.is_active && state.competition_status!=='ended';
  if(write&&!editable)throw conflict('仅可为启用赛季中尚未结赛的赛事排赛');
  if(write){
    // Serialize score corrections, manual edits and generation until the new snapshot commits.
    const [ids]=await c.execute(`SELECT m.id FROM edition_terms t JOIN season_competitions c ON c.id=t.competition_id
      JOIN match_schedules m ON m.season_id=c.season_id AND m.match_type=c.league_type WHERE t.edition_id=? ORDER BY m.id FOR UPDATE OF m`,[editionId]);
    if(ids.length)await c.query('SELECT id FROM match_reports WHERE schedule_id IN (?) ORDER BY id FOR UPDATE',[ids.map(r=>r.id)]);
  }
  const view=await editions.details(c,editionId,write);
  const games=await rankings.scoreRows(c,editionId);
  const byId=new Map(games.map(g=>[g.id,g]));
  const matches=view.matches.map(m=>{
    const g=byId.get(m.id);
    return {...m,score:g?.published||g?.manual,source:g?.published?'正式赛果':g?.manual?'手工确认':'待赛果',
      ruling:g?.ruling,postponement_status:g?.postponement_status};
  });
  const {standings}=await rankings.scores(c,editionId,snapshot,games);
  const context={snapshot,term,teams:view.teams,matches,standings};
  const rows=planRound({...context,stageKey:body.stage_key,choices:body.first_home||{}});
  const downstream=[];
  if(!write){
    const index=snapshot.format.stages.findIndex(s=>s.id===body.stage_key);
    for(const stage of snapshot.format.stages.slice(index+1).filter(s=>s.ties.length&&snapshot.matches.some(m=>m.stage_key===s.id))){
      for(const row of planRound({...context,stageKey:stage.id})){
        if(row.match_id&&row.state==='review')downstream.push({stage:stage.name,field_order:row.field_order,reason:row.reason});
      }
    }
  }
  const token=crypto.createHmac('sha256',process.env.JWT_SECRET).update(JSON.stringify([
    editionId,term.id,user.id,e.published_version,view.revision,body.stage_key,rows,
    rows.filter(r=>r.match_id).map(r=>matches.find(m=>m.id===r.match_id)?.schedule_revision)
  ])).digest('hex');
  return {snapshot,view,term,rows,downstream,editable,token,version:e.published_version};
}
async function preview(editionId,body,user){
  return workflow.transaction(async c=>{
    const {rows,downstream,editable,token,version}=await load(c,id(editionId),body,user,false);
    return {rows,downstream,editable,token,version};
  });
}
async function generate(editionId,body,user){
  editionId=id(editionId);
  if(!Array.isArray(body.items)||!body.items.length||body.items.length>500||body.items.some(i=>typeof i?.key!=='string')||new Set(body.items.map(i=>i.key)).size!==body.items.length)
    throw businessError('请选择本轮要新增或关联的场次，每个回合只选一次');
  try{return await workflow.transaction(async c=>{
    const {term,snapshot,view,rows,version,token}=await load(c,editionId,body,user,true);
    const selected=body.items.map(item=>({item,row:rows.find(r=>r.key===item.key)}));
    if(selected.every(({row})=>row?.state==='existing'))return {created:0,linked:0,version};
    if(body.token!==token)throw conflict('赛果、签表或已有赛程发生变化，请重新预览');
    const stage=snapshot.format.stages.find(s=>s.id===body.stage_key);
    const reserved=reservedOrders(snapshot);
    let created=0,linked=0;
    for(const {item,row} of selected){
      if(row?.state==='existing')continue;
      if(!row||!['link','create'].includes(row.state))throw conflict('存在未决席位或需复核的对阵，请重新预览');
      let m=view.matches.find(m=>m.id===row.match_id);
      if(row.state==='create'){
        const order=fieldOrder(item.field_order);
        if(!order)throw businessError('请填写有效的场序');
        if(reserved.get(order.toUpperCase())?.some(key=>key!==row.key))throw conflict('该场序已预留给其他对阵或回合，请更换');
        if(!item.match_time&&item.match_end_time)throw businessError('填写结束时间前请先填写开球时间');
        const made=await schedules.createScheduleInTransaction(c,{
          field_order:item.field_order,match_type:term.league_type,team_a_id:row.team_a_id,team_b_id:row.team_b_id,
          match_date:item.match_date,match_time:item.match_time,match_end_time:item.match_end_time,
          venue:item.venue,venue_detail:item.venue_detail,futsal:item.futsal,supervisor_required:item.supervisor_required,
          fourth_required:item.fourth_required
        },{seasonId:term.season_id,allowUnknownTime:true,allowUnknownVenue:true});
        m={id:made.id,schedule_revision:made.schedule_revision,team_a_id:made.team_a_id,team_b_id:made.team_b_id,
          home:made.team_a_name_snapshot,away:made.team_b_name_snapshot,field_order:made.field_order};
        view.matches.push(m);created++;
      }else linked++;
      const tag={schedule_id:m.id,schedule_revision:m.schedule_revision,stage_key:stage.id,tie_key:row.tie,leg:row.leg};
      // Preserve unrelated drafts. If this exact slot was removed, resolve that conflict in the editor first.
      editions.validateTag(tag,view);
      if(!(m.stage_key===stage.id && m.tie_key===row.tie && m.leg===row.leg)){
        await c.execute('DELETE FROM edition_fixture_tags WHERE schedule_id=? AND edition_id=?',[m.id,editionId]);
        await c.execute('INSERT INTO edition_fixture_tags(schedule_id,edition_id,stage_key,stage_name,tie_key,leg) VALUES (?,?,?,?,?,?)',
          [m.id,editionId,stage.id,stage.name,row.tie,row.leg]);
      }
      const prior=snapshot.matches.find(match=>match.id===m.id);
      if(prior){
        if(prior.stage_key!==stage.id||prior.tie_key)throw conflict('该场次已关联其他公开阶段，请复核');
        snapshot.matches=snapshot.matches.filter(match=>match.id!==m.id);
      }
      snapshot.matches.push({id:m.id,field_order:m.field_order,stage_key:stage.id,group_key:null,tie_key:row.tie,leg:row.leg,
        home:m.home,away:m.away,team_a_id:m.team_a_id,team_b_id:m.team_b_id});
    }
    await c.execute('INSERT INTO edition_versions(edition_id,version_no,configuration,reason,actor_admin_id,created_at) VALUES (?,?,?,?,?,?)',
      [editionId,version+1,JSON.stringify(snapshot),stage.name+'排赛：新增 '+created+' 场，关联 '+linked+' 场',user.id,workflow.chinaSql()]);
    await c.execute('UPDATE competition_editions SET published_version=?,revision=revision+1 WHERE id=?',[version+1,editionId]);
    return {created,linked,version:version+1};
  },{readCommitted:true});}catch(err){
    if(['ER_DUP_ENTRY','ER_LOCK_DEADLOCK','ER_LOCK_WAIT_TIMEOUT'].includes(err.code))throw conflict('场序或对阵正在变动，请重新预览');
    throw err;
  }
}
module.exports={preview,generate};
