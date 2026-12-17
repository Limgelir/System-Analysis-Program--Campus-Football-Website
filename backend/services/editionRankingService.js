const crypto=require('node:crypto');
const w=require('../utils/playerWorkflow');
const {id,businessError,requiredText}=require('../utils/playerRules');
const {parseJson}=require('../utils/reportHistory');
const {manualScoreSql}=require('../utils/matchCompletion');
const {calculate,keys,hidden,publicBoards}=require('../utils/editionRankings');
const visibility=value=>({...hidden(),...(parseJson(value)||{})});

async function scoreRows(c,editionId) {
  const [rows]=await c.execute(`SELECT m.id,m.field_order,m.team_a_id,m.team_b_id,
    COALESCE(m.team_a_name_snapshot,a.team_name) home,COALESCE(m.team_b_name_snapshot,b.team_name) away,
    m.postponement_status,IF(m.match_time IS NULL,m.match_date<DATE(UTC_TIMESTAMP()+INTERVAL 8 HOUR),
      TIMESTAMP(m.match_date,COALESCE(m.match_end_time,m.match_time))<=UTC_TIMESTAMP()+INTERVAL 8 HOUR) due,
    ${manualScoreSql('m')} manual_score,p.result_snapshot published,p.version_no version,
    r.main_report_status='returned' returned,JSON_EXTRACT(h.after_snapshot,'$.data.cards') cards,
    ruling.kind ruling,ruling.reason basis,ruling.scorer_policy scorerPolicy,ruling.scorer_source scorerSource,
    ruling.scorer_version scorerVersion,ruling.scorer_result retained
    FROM edition_terms t JOIN season_competitions c ON c.id=t.competition_id
    JOIN match_schedules m ON m.season_id=c.season_id AND m.match_type=c.league_type
    LEFT JOIN team a ON a.id=m.team_a_id LEFT JOIN team b ON b.id=m.team_b_id
    LEFT JOIN match_reports r ON r.schedule_id=m.id LEFT JOIN match_publications p ON p.report_id=r.id
    LEFT JOIN report_section_history h ON h.id=p.source_history_id
    LEFT JOIN edition_match_rulings ruling ON ruling.edition_id=t.edition_id AND ruling.schedule_id=m.id
    WHERE t.edition_id=? ORDER BY m.match_date,m.field_order_sort,m.id`,[editionId]);
  for(const row of rows) {
    row.manual=parseJson(row.manual_score);
    row.published=parseJson(row.published);
    row.cards=parseJson(row.cards);
    row.retained=parseJson(row.retained);
  }
  return rows;
}
async function scores(c,editionId,snapshot,rows) {
  rows=rows||await scoreRows(c,editionId);
  const goals=rows.flatMap(m=>[...(m.published?.goals||[]),...(m.retained?.goals||[])]);
  const importedIds=[...new Set(goals.map(g=>g.import_person_id).filter(Boolean))];
  const imported=importedIds.length?(await c.query('SELECT id,player_id,name,student_id FROM imported_player_identities WHERE id IN (?)',[importedIds]))[0]:[];
  const importedById=new Map(imported.map(i=>[i.id,i]));
  const playerIds=[...new Set([...goals.map(g=>g.player_id),...imported.map(i=>i.player_id)].filter(Boolean))];
  const linked=playerIds.length?(await c.query("SELECT history_id,primary_id FROM account_identity_links WHERE role='player' AND history_id IN (?)",[playerIds]))[0]:[];
  const primary=new Map(linked.map(a=>[a.history_id,a.primary_id]));
  const accountIds=[...new Set([...playerIds,...primary.values()])];
  const accounts=accountIds.length?(await c.query('SELECT id,name,student_id FROM player_accounts WHERE id IN (?)',[accountIds]))[0]:[];
  const accountById=new Map(accounts.map(a=>[a.id,a]));
  return calculate(snapshot,rows,g=>{
    const entry=importedById.get(g.import_person_id);
    const player=g.player_id||entry?.player_id;
    const canonical=primary.get(player)||player;
    const identity=accountById.get(canonical)||entry;
    if(identity?.name && identity.student_id)return JSON.stringify([identity.name,identity.student_id]);
    return canonical?'p'+canonical:g.import_person_id?'i'+g.import_person_id:null;
  });
}
async function matchForRuling(c,editionId,matchId,lock=false) {
  const [[match]]=await c.execute(`SELECT m.id,r.id report_id,p.version_no,p.source_history_id,p.result_snapshot,
    ${manualScoreSql('m')} manual_score,er.scorer_source,er.scorer_result,er.scorer_version
    FROM edition_terms t JOIN season_competitions sc ON sc.id=t.competition_id
    JOIN match_schedules m ON m.season_id=sc.season_id AND m.match_type=sc.league_type
    LEFT JOIN match_reports r ON r.schedule_id=m.id LEFT JOIN match_publications p ON p.report_id=r.id
    LEFT JOIN edition_match_rulings er ON er.schedule_id=m.id AND er.edition_id=t.edition_id
    WHERE t.edition_id=? AND m.id=?`+(lock?' FOR UPDATE':''),[id(editionId),id(matchId)]);
  if(!match)throw businessError('场次不属于本届赛事',404);
  return match;
}
const officialHistory="section='main' AND (operation='submit' OR (operation='revise' AND source_type='admin_revision'))";
async function goalSources(c,match) {
  const published=parseJson(match.result_snapshot),options=[];
  if(published?.goals?.length)options.push({key:'published:'+match.report_id+':'+match.version_no,version:match.version_no,
    home:published.home_score,away:published.away_score,goals:published.goals.length});
  if(match.report_id) {
    const [history]=await c.execute(`SELECT id,version_no version,JSON_EXTRACT(after_snapshot,'$.data.home_score') home,
      JSON_EXTRACT(after_snapshot,'$.data.away_score') away,JSON_LENGTH(after_snapshot,'$.data.goals') goals
      FROM report_section_history WHERE report_id=? AND ${officialHistory} AND JSON_LENGTH(after_snapshot,'$.data.goals')>0
      ORDER BY revision DESC`,[match.report_id]);
    for(const h of history)if(h.id!==match.source_history_id)options.push({key:'history:'+h.id,version:h.version,home:h.home,away:h.away,goals:h.goals});
  }
  const saved=parseJson(match.scorer_result);
  if(saved&&!options.some(o=>o.key===match.scorer_source))options.push({key:match.scorer_source,version:match.scorer_version,home:saved.home_score,away:saved.away_score,goals:saved.goals.length});
  return options;
}
async function scorerSources(editionId,matchId) {
  return w.transaction(async c=>goalSources(c,await matchForRuling(c,editionId,matchId)));
}
async function retain(c,match,source) {
  const option=(await goalSources(c,match)).find(o=>o.key===source);
  if(!option)throw businessError('该正式进球版本不可用，请刷新后核对',409);
  let score;
  if(source===match.scorer_source && match.scorer_result)score=parseJson(match.scorer_result);
  else if(source.startsWith('published:'))score=parseJson(match.result_snapshot);
  else {
    const [[history]]=await c.execute(`SELECT JSON_EXTRACT(after_snapshot,'$.data') data FROM report_section_history
      WHERE id=? AND report_id=? AND ${officialHistory}`,[source.slice(8),match.report_id]);
    score=await require('./matchPublicationService').publicResult(c,parseJson(history.data));
  }
  return {source,version:option.version,score:JSON.stringify(score)};
}
function read(value,admin=false) {
  return w.transaction(async c=>{
    const by=admin?'e.id':'t.competition_id';
    const [[row]]=await c.execute(`SELECT e.id,e.revision,e.ranking_visibility,v.configuration,v.version_no
      FROM competition_editions e JOIN edition_terms t ON t.edition_id=e.id
      LEFT JOIN edition_versions v ON v.edition_id=e.id AND v.version_no=e.published_version WHERE ${by}=? LIMIT 1`,[id(value)]);
    const snapshot=parseJson(row?.configuration);
    const visible=visibility(row?.ranking_visibility);
    const empty={visible:hidden(),boards:{},...(admin?{counts:{}}:{})};
    if(!snapshot || (!admin && !snapshot.terms.some(t=>t.id===Number(value)))) return {...empty,version:null,revision:admin?row?.revision:undefined};
    if(!admin && !keys.some(k=>visible[k]))return empty;
    const result=await scores(c,row.id,snapshot);
    const base={visible,version:row.version_no,title:snapshot.title};
    if(!admin)return {...base,boards:publicBoards(result,visible)};
    return {...base,boards:Object.fromEntries(keys.map(k=>[k,result[k]])),counts:result.counts,
      revision:row.revision,audit:result.audit,qualification:result.qualification};
  });
}
async function reviewSelection(editionId,body,user,publish=false) {
  const visible=body.visible;
  if(!visible || !keys.every(k=>typeof visible[k]==='boolean'))throw businessError('请分别选择三个榜单的展示状态');
  const flags=Object.fromEntries(keys.map(k=>[k,visible[k]]));
  const token=body.preview_token;
  if(publish && (typeof token!=='string'||!/^[0-9a-f]{64}$/.test(token)))throw businessError('请先预览球员端，再发布榜单',409);
  const preview=await w.transaction(async c=>{
    const [[edition]]=await c.execute(`SELECT e.id,e.revision,v.configuration
      FROM competition_editions e LEFT JOIN edition_versions v ON v.edition_id=e.id AND v.version_no=e.published_version
      WHERE e.id=?`+(publish?' FOR UPDATE':''),[id(editionId)]);
    if(!edition)throw businessError('找不到赛事届次',404);
    w.expectRevision(edition.revision,body.revision);
    const snapshot=parseJson(edition.configuration);
    if(!snapshot)throw businessError('请先发布本届赛制');
    const boards=keys.some(k=>flags[k])?publicBoards(await scores(c,edition.id,snapshot),flags):{};
    const content={title:snapshot.title,visible:flags,boards};
    const signature=crypto.createHmac('sha256',process.env.JWT_SECRET)
      .update('edition-rankings:'+JSON.stringify([edition.id,edition.revision,user.id,content])).digest();
    if(!publish)return {...content,preview_token:signature.toString('hex')};
    if(!crypto.timingSafeEqual(signature,Buffer.from(token,'hex')))throw businessError('榜单内容或选择已变化，请重新预览后发布',409);
    await c.execute('UPDATE competition_editions SET ranking_visibility=?,revision=revision+1 WHERE id=?',[JSON.stringify(flags),edition.id]);
  });
  return publish?read(editionId,true):preview;
}
async function changeRuling(editionId,body,user) {
  await w.transaction(async c=>{
    const [[edition]]=await c.execute('SELECT id,revision,published_version FROM competition_editions WHERE id=? FOR UPDATE',[id(editionId)]);
    if(!edition)throw businessError('找不到赛事届次',404);
    w.expectRevision(edition.revision,body.revision);
    if(!edition.published_version)throw businessError('请先发布本届赛制');
    const matchId=id(body.schedule_id);
    const match=await matchForRuling(c,edition.id,matchId,true);
    const score=parseJson(match.result_snapshot)||parseJson(match.manual_score);
    const policy=body.scorerPolicy??'review';
    if(!['played','awarded','void'].includes(body.kind)||!['review','retain','exclude'].includes(policy))throw businessError('无效的场次裁定');
    if(policy!=='review' && (body.kind==='void'||score?.forfeit_side==='both'||
      (body.kind!=='awarded'&&!['home','away'].includes(score?.forfeit_side))))throw businessError('仅单方弃权或行政判胜可以另行裁定实踢进球');
    const kept=policy==='retain'?await retain(c,match,body.scorerSource):{};
    if(body.kind==='played'&&policy==='review')await c.execute('DELETE FROM edition_match_rulings WHERE edition_id=? AND schedule_id=?',[edition.id,matchId]);
    else await c.execute(`INSERT INTO edition_match_rulings(edition_id,schedule_id,kind,reason,admin_id,scorer_policy,scorer_source,scorer_version,scorer_result)
      VALUES (?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE kind=VALUES(kind),reason=VALUES(reason),admin_id=VALUES(admin_id),
      scorer_policy=VALUES(scorer_policy),scorer_source=VALUES(scorer_source),scorer_version=VALUES(scorer_version),scorer_result=VALUES(scorer_result)`,
      [edition.id,matchId,body.kind,requiredText(body.reason,'裁定依据',500),user.id,policy,kept.source??null,kept.version??null,kept.score??null]);
    await c.execute('UPDATE competition_editions SET revision=revision+1 WHERE id=?',[edition.id]);
  });
  return read(editionId,true);
}
async function single(feature,query) {
  const pool=require('../db');
  const seasonId=query.season_id?id(query.season_id):null;
  const kind=query.league_type||null;
  let competition=query.competition_id;
  if(!competition && kind) {
    const [[c]]=await pool.execute(`SELECT c.id FROM season_competitions c JOIN seasons s ON s.id=c.season_id
      WHERE c.league_type=? AND IF(? IS NULL,s.is_active=1,s.id=?) ORDER BY s.start_date DESC LIMIT 1`,[kind,seasonId,seasonId]);
    competition=c?.id;
  }
  const result=competition?await read(competition):null;
  const enabled=!!result?.visible[feature];
  return {feature,enabled,status:enabled?'published':'hidden',season_id:seasonId,league_type:kind,
    ...(enabled?{rows:result.boards[feature]}:{})};
}
module.exports={read,reviewSelection,changeRuling,single,scorerSources,scoreRows,scores};
