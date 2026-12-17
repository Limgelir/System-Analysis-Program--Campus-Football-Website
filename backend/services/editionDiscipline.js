const {parseJson}=require('../utils/reportHistory');

// Replay older events in the requesting term's team and player identities. Never rewrite the source reports.
async function collect(c,comp,readEvents){
  const [[edition]]=await c.execute(`SELECT e.id,v.configuration FROM edition_terms t JOIN competition_editions e ON e.id=t.edition_id
    LEFT JOIN edition_versions v ON v.edition_id=e.id AND v.version_no=e.published_version WHERE t.competition_id=?`,[comp.id]);
  if(!edition)return {events:await readEvents(c,comp.id),warnings:[]};
  const [terms]=await c.execute(`SELECT t.competition_id FROM edition_terms t JOIN seasons s ON s.id=t.season_id
    JOIN seasons current_term ON current_term.id=? WHERE t.edition_id=? AND (s.start_date<current_term.start_date OR t.competition_id=?) ORDER BY s.start_date,t.competition_id`,[comp.season_id,edition.id,comp.id]);
  const [teams]=await c.execute(`SELECT a.team_id,b.team_id target FROM edition_team_links a JOIN edition_team_links b
    ON b.edition_id=a.edition_id AND b.identity_team_id=a.identity_team_id AND b.season_id=? WHERE a.edition_id=?`,[comp.season_id,edition.id]);
  const targetTeams=new Map(teams.map(t=>[t.team_id,t.target]));
  const [players]=await c.execute(`SELECT DISTINCT r.team_id,r.person,COALESCE(l.primary_id,r.person) principal FROM (
    SELECT t.id team_id,COALESCE(p.player_account_id,i.player_id) person FROM team t JOIN team_player p ON p.team_id=t.id
      LEFT JOIN imported_player_identities i ON i.id=p.import_person_id WHERE t.season_id=? AND t.league_type=?
        AND p.roster_batch_id <=> (SELECT b.id FROM team_roster_batches b WHERE b.team_id=t.id AND (b.effective_from IS NULL OR b.effective_from<=DATE(UTC_TIMESTAMP()+INTERVAL 8 HOUR))
          ORDER BY b.effective_from DESC,b.version_no DESC,b.id DESC LIMIT 1)
    UNION SELECT id,manager_player_id FROM team WHERE season_id=? AND league_type=?) r
    LEFT JOIN account_identity_links l ON l.role='player' AND l.history_id=r.person WHERE r.person IS NOT NULL`,
    [comp.season_id,comp.league_type,comp.season_id,comp.league_type]);
  const [links]=await c.execute("SELECT primary_id,history_id FROM account_identity_links WHERE role='player'");
  const primary=new Map(links.map(l=>[l.history_id,l.primary_id]));
  const warnings=new Map(),events=[];
  function convert(p){
    const m=/^(\d+):([pir])(\d+)$/.exec(p.key||'');
    if(!m)return null;
    const team=targetTeams.get(Number(m[1])),person=m[2]==='p'?Number(m[3]):null;
    const same=team&&person?players.filter(x=>x.team_id===team&&x.principal===(primary.get(person)||person)):[];
    if(same.length!==1){
      warnings.set(p.key,{key:p.key,message:(p.player_name||'历史参赛人员')+'的跨学期球队或身份尚待核实'});return null;
    }
    return {...p,key:team+':p'+same[0].person,team_id:team,player_id:same[0].person};
  }
  const published=parseJson(edition.configuration),boundaryStages=published?.format?.discipline?.clearResidualYellowBefore||[];
  const fixtureStages=new Map((published?.matches||[]).map(m=>[m.id,m.stage_key]));
  const used=new Set();
  for(const term of terms){
    for(const e of await readEvents(c,term.competition_id)){
      let p=e.payload;
      if(term.competition_id!==comp.id){
        p={...p};
        if(p.key){p=convert(p);if(!p)continue;}
        for(const field of ['cards','served','players'])if(Array.isArray(p[field]))p[field]=p[field].map(convert).filter(Boolean);
        if(p.team_ids)p.team_ids=p.team_ids.map(id=>targetTeams.get(id)).filter(Boolean);
      }
      const stage=fixtureStages.get(p.schedule_id);
      if(e.operation==='report' && boundaryStages.includes(stage)&&!used.has(stage)){
        used.add(stage);events.push({operation:'residual_yellow',payload:{},created_at:e.created_at});
      }
      events.push({...e,payload:p});
    }
  }
  return {events,warnings:[...warnings.values()]};
}
module.exports={collect};
