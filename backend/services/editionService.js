const pool=require('../db');
const {isDeepStrictEqual}=require('node:util');
const w=require('../utils/playerWorkflow');
const {id,requiredText,businessError}=require('../utils/playerRules');
const {template,templates}=require('../utils/editionFormat');
const {validate}=require('../utils/editionValidation');
const {parseJson}=require('../utils/reportHistory');
const {ADDED_COMPETITION_SQL}=require('./competitionService');
const {RULE_FIELDS}=require('../utils/competitionRules');
const conflict=message=>businessError(message,409);
const termsSql=`FROM edition_terms term JOIN season_competitions c ON c.id=term.competition_id JOIN seasons s ON s.id=term.season_id`;
async function options(c=pool){
  const [terms]=await c.execute(`SELECT c.id,c.league_type,c.season_id,c.competition_status,c.status_basis,s.season_name,s.start_date,term.edition_id FROM season_competitions c JOIN seasons s ON s.id=c.season_id
    LEFT JOIN edition_terms term ON term.competition_id=c.id WHERE ${ADDED_COMPETITION_SQL} ORDER BY s.start_date DESC,c.id`);
  const [editions]=await c.execute('SELECT id,title,revision,published_version FROM competition_editions ORDER BY id DESC');
  return {terms,editions,templates};
}
async function edition(c,editionId,locked=false){
  const [[row]]=await c.execute('SELECT * FROM competition_editions WHERE id=?'+(locked?' FOR UPDATE':''),[id(editionId)]);
  if(!row)throw businessError('赛事届次不存在',404);
  return {...row,draft:parseJson(row.draft)};
}
async function details(c,editionId,lockTeams=false){
  const e=await edition(c,editionId);
  const [terms]=await c.execute('SELECT c.id,c.league_type,s.id season_id,s.season_name '+termsSql+' WHERE term.edition_id=? ORDER BY s.start_date',[e.id]);
  const [teams]=await c.execute(`SELECT t.id,t.season_id,t.team_name,l.identity_team_id,t.registration_revoked ${termsSql}
    JOIN team t ON t.season_id=c.season_id AND t.league_type=c.league_type LEFT JOIN edition_team_links l ON l.team_id=t.id
    WHERE term.edition_id=? AND t.registration_revoked=0 ORDER BY s.start_date,t.team_name,t.id`+(lockTeams?' FOR SHARE OF t':''),[e.id]);
  // A later term can still represent the same team after its original registration was revoked.
  const representatives=new Map();
  for(const team of teams){
    const anchor=team.identity_team_id;
    if(anchor && (!representatives.has(anchor)||team.id===anchor))representatives.set(anchor,team);
  }
  const [matches]=await w.sql(c,`SELECT m.id,m.season_id,m.field_order,m.match_date,m.match_time,m.venue,m.venue_detail,m.team_a_id,m.team_b_id,m.team_a_name_snapshot home,m.team_b_name_snapshot away,
    f.stage_key,f.group_key,f.tie_key,f.leg,m.schedule_revision,home_link.identity_team_id home_identity,away_link.identity_team_id away_identity
    ${termsSql} JOIN match_schedules m ON m.season_id=c.season_id AND m.match_type=c.league_type
    LEFT JOIN edition_team_links home_link ON home_link.edition_id=term.edition_id AND home_link.team_id=m.team_a_id
    LEFT JOIN edition_team_links away_link ON away_link.edition_id=term.edition_id AND away_link.team_id=m.team_b_id
    LEFT JOIN edition_fixture_tags f ON f.schedule_id=m.id AND f.edition_id=term.edition_id WHERE term.edition_id=? ORDER BY s.start_date,m.field_order_sort,m.id`,[e.id]);
  const [versions]=await c.execute('SELECT version_no,reason,created_at FROM edition_versions WHERE edition_id=? ORDER BY version_no DESC',[e.id]);
  const changes=[],publishedRounds=[];
  if(e.published_version){
    const [[prior]]=await c.execute('SELECT configuration FROM edition_versions WHERE edition_id=? AND version_no=?',[e.id,e.published_version]);
    const previous=parseJson(prior.configuration),byId=new Map(previous.format.stages.map(s=>[s.id,s]));
    for(const s of previous.format.stages)if(['playoff','knockout'].includes(s.kind))publishedRounds.push({id:s.id,name:s.name});
    for(const stage of e.draft.stages){
      const last=byId.get(stage.id);byId.delete(stage.id);
      if(!last || !isDeepStrictEqual(stage,last))changes.push(stage.name+'的规则、分组或签表涉及 '+matches.filter(m=>m.stage_key===stage.id).length+' 场已标记比赛');
    }
    for(const removed of byId.values())changes.push('移除阶段 '+removed.name);
    const earlier=new Map(previous.matches.map(m=>[m.id,m]));
    for(const m of matches.filter(m=>m.stage_key)){
      const old=earlier.get(m.id);earlier.delete(m.id);
      if(!old||['field_order','stage_key','group_key','tie_key','leg','home','away'].some(k=>m[k]!==old[k]))changes.push('场次 '+m.field_order+' 的关联或对阵有变动');
    }
    for(const removed of earlier.values())changes.push('移除场次关联 '+removed.field_order);
    if(!isDeepStrictEqual(previous.format.numbering,e.draft.numbering))changes.push('整届场序设置有变动');
    if(previous.format.scorerTiebreak!==e.draft.scorerTiebreak)changes.push('整届射手榜同分规则有变动');
    if(!isDeepStrictEqual(previous.format.discipline,e.draft.discipline))changes.push('阶段黄牌结转边界有变动');
    if(terms.length!==previous.terms.length)changes.push('联办学期有变动');
    const linked=teams.filter(t=>t.identity_team_id);
    if(linked.length!==previous.teams.length||linked.some(t=>!previous.teams.some(old=>old.id===t.id&&old.identity_team_id===t.identity_team_id&&old.team_name===t.team_name)))changes.push('本届参赛队对应关系有变动');
  }
  return {...e,terms,teams,identities:[...representatives.values()],matches,versions,changes,publishedRounds,issues:validate(e.draft,[...representatives.keys()])};
}
async function lockCompetition(c,competitionId){
  const [[row]]=await c.execute(`SELECT c.* FROM season_competitions c WHERE c.id=? AND ${ADDED_COMPETITION_SQL} FOR UPDATE`,[id(competitionId)]);
  if(!row)throw businessError('请先在赛季管理中添加该学期的赛事');
  return row;
}
async function attach(c,e,term,initial){
  const [existing]=await c.execute('SELECT competition_id FROM edition_terms WHERE competition_id=? OR (edition_id=? AND season_id=?)',[term.id,e,term.season_id]);
  if(existing.length)throw conflict('该赛事已经关联届次，或本届已经有该学期的赛事');
  const [[duplicate]]=await c.execute(`SELECT m.field_order FROM match_schedules m JOIN match_schedules old ON old.field_order=m.field_order
    JOIN season_competitions c ON c.season_id=old.season_id AND c.league_type=old.match_type JOIN edition_terms t ON t.competition_id=c.id
    WHERE m.season_id=? AND m.match_type=? AND t.edition_id=? LIMIT 1`,[term.season_id,term.league_type,e]);
  if(duplicate)throw conflict('跨学期场序重复，请先核对 '+duplicate.field_order);
  if(!initial){
    const [[first]]=await c.execute('SELECT c.* '+termsSql+' WHERE term.edition_id=? ORDER BY s.start_date LIMIT 1',[e]);
    if(RULE_FIELDS.some(k=>first[k]==null||first[k]!==term[k]))throw conflict('请先在赛季管理统一两个学期的红黄牌停赛阈值和场数');
  }
  await c.execute('INSERT INTO edition_terms(competition_id,edition_id,season_id) VALUES (?,?,?)',[term.id,e,term.season_id]);
  if(initial)await c.execute(`INSERT INTO edition_team_links(team_id,edition_id,season_id,identity_team_id)
    SELECT id,?,season_id,id FROM team WHERE season_id=? AND league_type=? AND registration_revoked=0`,[e,term.season_id,term.league_type]);
}
async function create(body){
  return w.transaction(async c=>{
    const term=await lockCompetition(c,body.competition_id);
    let spec;
    if(body.source_edition_id){
      const [[source]]=await c.execute('SELECT v.configuration FROM edition_versions v JOIN competition_editions e ON e.id=v.edition_id AND e.published_version=v.version_no WHERE e.id=?',[id(body.source_edition_id)]);
      if(!source)throw businessError('请选用已发布的往届赛制');
      spec=parseJson(source.configuration).format;
      for(const stage of spec.stages){for(const group of stage.groups)group.teams=[];stage.drawResults=[];if(stage.groupDraw)stage.groupDraw.basis='';
        const blankOldTeam=slot=>slot.startsWith('team.')?'':slot;
        for(const pool of stage.drawPools)pool.slots=pool.slots.map(blankOldTeam);
        for(const tie of stage.ties){tie.home=blankOldTeam(tie.home);tie.away=blankOldTeam(tie.away);}}
      spec.pending=['请确认本届采用的规则和参赛队'];
    }else spec=template(body.template||'blank');
    const [e]=await c.execute('INSERT INTO competition_editions(title,draft) VALUES (?,?)',[requiredText(body.title,'届次名称',100),JSON.stringify(spec)]);
    await attach(c,e.insertId,term,true);return details(c,e.insertId);
  },{readCommitted:true});
}
function validateTag(tag,view){
  const match=view.matches.find(m=>m.id===tag.schedule_id);
  if(!match||match.schedule_revision!==tag.schedule_revision)throw conflict('场次已修改，请刷新后核对');
  const stage=view.draft.stages.find(s=>s.id===tag.stage_key);
  if(!stage)throw businessError('请选择本届赛制里已有的阶段');
  const group=stage.groups.find(g=>g.id===tag.group_key);
  if(tag.group_key && !group)throw businessError('组别不属于所选阶段');
  if(group?.teams.length){
    const sameGroup=match.stage_key===stage.id&&match.group_key===group.id;
    for(const teamId of [match.team_a_id,match.team_b_id]){
      const current=view.teams.find(t=>t.id===teamId);
      if(!current&&sameGroup)continue; // Keep the original match tag when a participant withdraws.
      if(!current||!group.teams.includes(current.identity_team_id))throw conflict('对阵球队不属于所选小组，先核对球队对应和分组');
    }
  }
  if(tag.tie_key&&!stage.ties.some(t=>t.id===tag.tie_key))throw businessError('对阵不属于该阶段');
  const pairing=stage.drawResults.find(p=>p.tie===tag.tie_key);
  if(pairing){
    const sameTie=match.stage_key===stage.id&&match.tie_key===tag.tie_key;
    const actual=sameTie?[match.home_identity,match.away_identity]:[match.team_a_id,match.team_b_id].map(id=>view.teams.find(t=>t.id===id)?.identity_team_id);
    if(!actual.includes(pairing.home)||!actual.includes(pairing.away))throw conflict('本场对阵和已确认签表的两队不一致');
  }
  if(tag.tie_key&&(!Number.isInteger(tag.leg)||tag.leg<1||tag.leg>stage.legs))throw businessError('回合数无效');
}
async function change(editionId,action,body,user){
  try{return await w.transaction(async c=>{
    const e=await edition(c,editionId,true);w.expectRevision(e.revision,body.revision);
    const view=await details(c,e.id,true);
    if(action==='extend'){
      await attach(c,e.id,await lockCompetition(c,body.competition_id),false);
    }else if(action==='team'){
      const team=view.teams.find(t=>t.id===id(body.team_id));
      const anchor=body.identity_team_id?id(body.identity_team_id):team?.id;
      if(!team||anchor!==team.id&&!view.identities.some(t=>t.identity_team_id===anchor))throw businessError('请选择报名有效的本届球队或登记为新球队');
      if(team.identity_team_id && team.identity_team_id!==anchor && (view.teams.some(t=>t.id!==team.id&&t.identity_team_id===team.id) || view.draft.stages.some(s=>s.groups.some(g=>g.teams.includes(team.identity_team_id))) || e.published_version))throw conflict('该对应已被后续球队、分组或正式赛制使用，请先核对');
      await c.execute('DELETE FROM edition_team_links WHERE team_id=?',[team.id]);
      await c.execute('INSERT INTO edition_team_links(team_id,edition_id,season_id,identity_team_id) VALUES (?,?,?,?)',[team.id,e.id,team.season_id,anchor]);
    }else if(action==='draft'){
      validate(body.configuration,view.identities.map(t=>t.identity_team_id),{rejectUnavailable:true});
      for(const m of view.matches.filter(m=>m.stage_key))validateTag({...m,schedule_id:m.id},{...view,draft:body.configuration});
      for(const stage of body.configuration.stages)await c.execute('UPDATE edition_fixture_tags SET stage_name=? WHERE edition_id=? AND stage_key=?',[stage.name,e.id,stage.id]);
      await c.execute('UPDATE competition_editions SET draft=? WHERE id=?',[JSON.stringify(body.configuration),e.id]);
    }else if(action==='tags'){
      if(!Array.isArray(body.matches)||!body.matches.length||body.matches.length>500)throw businessError('请选择 1 至 500 场比赛');
      const seen=new Set();
      for(const item of [...body.matches].sort((a,b)=>a.schedule_id-b.schedule_id)){
        if(seen.has(item.schedule_id))throw businessError('重复场次');seen.add(item.schedule_id);
        const [[locked]]=await c.execute('SELECT schedule_revision FROM match_schedules WHERE id=? FOR UPDATE',[id(item.schedule_id)]);
        if(!locked||locked.schedule_revision!==item.schedule_revision)throw conflict('场次已修改，请刷新');
        if(!view.matches.some(m=>m.id===item.schedule_id))throw businessError('场次不属于本届');
        await c.execute('DELETE FROM edition_fixture_tags WHERE schedule_id=? AND edition_id=?',[item.schedule_id,e.id]);
        if(!item.stage_key)continue;
        validateTag(item,view);
        await c.execute('INSERT INTO edition_fixture_tags(schedule_id,edition_id,stage_key,stage_name,group_key,tie_key,leg) VALUES (?,?,?,?,?,?,?)',
          [item.schedule_id,e.id,item.stage_key,view.draft.stages.find(stage=>stage.id===item.stage_key).name,item.group_key||null,item.tie_key||null,item.tie_key?item.leg:null]);
      }
    }else if(action==='publish'){
      if(view.issues.length)throw conflict('尚不能发布：'+view.issues.slice(0,5).join('、'));
      for(const m of view.matches.filter(m=>m.stage_key))validateTag({...m,schedule_id:m.id},view);
      const version=(e.published_version||0)+1;
      // Freeze the display independently of subsequent draft or roster changes.
      const snapshot={title:e.title,format:e.draft,terms:view.terms,teams:view.teams.filter(t=>t.identity_team_id).map(t=>({id:t.id,identity_team_id:t.identity_team_id,team_name:t.team_name,season_id:t.season_id})),
        matches:view.matches.filter(m=>m.stage_key).map(({id,field_order,stage_key,group_key,tie_key,leg,home,away,team_a_id,team_b_id})=>({id,field_order,stage_key,group_key,tie_key,leg,home,away,team_a_id,team_b_id}))};
      await c.execute('INSERT INTO edition_versions VALUES (?,?,?,?,?,?)',[e.id,version,JSON.stringify(snapshot),requiredText(body.reason,'发布依据及变更范围',500),user.id,w.chinaSql()]);
      await c.execute('UPDATE competition_editions SET published_version=? WHERE id=?',[version,e.id]);
    }else throw businessError('未知操作');
    await c.execute('UPDATE competition_editions SET revision=revision+1 WHERE id=?',[e.id]);
    return details(c,e.id);
  },{readCommitted:true});}catch(err){if(err.code==='ER_DUP_ENTRY')throw conflict('球队、场序或回合已占用，请刷新核对');throw err;}
}
async function published(competitionId){
  const [[row]]=await pool.execute(`SELECT v.configuration,v.version_no FROM edition_terms t JOIN competition_editions e ON e.id=t.edition_id
    JOIN edition_versions v ON v.edition_id=e.id AND v.version_no=e.published_version WHERE t.competition_id=?`,[id(competitionId)]);
  if(!row)return null;
  const snapshot=parseJson(row.configuration);
  return snapshot.terms.some(t=>t.id===Number(competitionId))?{...snapshot,version:row.version_no}:null;
}
async function markStatus(competitionId,body){
  if(!['unverified','ongoing','ended'].includes(body.status))throw businessError('赛事状态无效');
  return w.transaction(async c=>{
    const comp=await lockCompetition(c,competitionId);
    if(comp.competition_status!==body.previous)throw conflict('赛事状态已变化，请重新核对');
    await c.execute('UPDATE season_competitions SET competition_status=?,status_basis=? WHERE id=?',[body.status,requiredText(body.basis,'确认依据',500),comp.id]);
    return {status:body.status};
  });
}
async function checkFixtureEdit(c,existing,incoming){
  if(existing.team_a_id===incoming.team_a_id && existing.team_b_id===incoming.team_b_id && (!incoming.match_type||existing.match_type===incoming.match_type))return;
  const [tags]=await c.execute('SELECT 1 FROM edition_fixture_tags WHERE schedule_id=?',[existing.id]);
  if(tags.length)throw conflict('请先在赛事届次的已有场次中取消阶段标记，再修改对阵或赛事并重新核对签表');
}
module.exports={checkFixtureEdit,markStatus,options,create,details,validateTag,detail:id=>w.transaction(c=>details(c,id)),change,published};
