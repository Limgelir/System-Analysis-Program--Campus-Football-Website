const {template}=require('../../utils/editionFormat');

// For the isolated browser suite and local acceptance preview only.
async function seed(c,{played=false}={}){
  const [[db]]=await c.query('SELECT DATABASE() db');
  if(!db.db.endsWith('_test'))throw Error('仅限本地验收数据库');
  const insert=async(sql,args)=>(await c.execute(sql,args))[0].insertId;
  const [[admin]]=await c.query('SELECT id FROM admin ORDER BY id LIMIT 1');
  const title='四平足协杯 · 模拟赛程验收',kind='四平8人制足协杯';
  const season=await insert("INSERT INTO seasons(season_code,season_name,start_date,end_date,is_active) VALUES ('KO-26','淘汰赛本地验收','2026-09-01','2027-01-31',1)",[]);
  const term=await insert('INSERT INTO season_competitions(season_id,league_type,rules_text) VALUES (?,?,?)',[season,kind,'本地模拟']);
  const format=template('cup');format.pending=[];
  const teams=[];
  const names=['小济子','李子园新月','文科联队U21','同济川足','同济湘足','紫色蔷薇队','折耳根','土木联'];
  for(let i=0;i<28;i++){
    const team_name=names[i]||'验收队'+(i+1);
    const id=await insert('INSERT INTO team(season_id,league_type,team_name) VALUES (?,?,?)',[season,kind,team_name]);
    teams.push({id,identity_team_id:id,season_id:season,team_name});
  }
  const [groups,last16,quarter,semi]=format.stages;
  groups.reapply=false;groups.crossRanking=['difference','goals'];groups.groups.forEach((g,i)=>g.teams=teams.slice(i*4,i*4+4).map(t=>t.id));
  for(const [i,s] of format.stages.entries())s.numbering={prefix:'SZ',start:[1,43,51,55,57,58][i]};
  last16.drawResults=last16.ties.map((t,i)=>({tie:t.id,home:teams[i].id,away:teams[i+8].id}));
  const draft=structuredClone(format);draft.pending=['本地未公开的后续修订'];
  const eid=await insert('INSERT INTO competition_editions(title,draft,published_version) VALUES (?,?,1)',[title,JSON.stringify(draft)]);
  await c.execute('INSERT INTO edition_terms VALUES (?,?,?)',[term,eid,season]);
  for(const t of teams)await c.execute('INSERT INTO edition_team_links VALUES (?,?,?,?)',[t.id,eid,season,t.id]);
  const matches=[],ids={};
  async function match(stage,tie,order,h,a,score,unlinked=false){
    const home=teams[h],away=teams[a];
    const id=await insert('INSERT INTO match_schedules(season_id,match_type,team_a_id,team_b_id,team_a_name_snapshot,team_b_name_snapshot,match_date,field_order) VALUES (?,?,?,?,?,?,?,?)',
      [season,kind,home.id,away.id,home.team_name,away.team_name,stage===semi?'2026-12-12':stage===quarter?'2026-12-05':'2026-11-28','SZ'+order]);
    ids[order]=id;
    if(!unlinked){
      await c.execute('INSERT INTO edition_fixture_tags(schedule_id,edition_id,stage_key,stage_name,tie_key,leg) VALUES (?,?,?,?,?,1)',[id,eid,stage.id,stage.name,tie]);
      matches.push({id,stage_key:stage.id,tie_key:tie,leg:1,group_key:null,field_order:'SZ'+order,
        team_a_id:home.id,team_b_id:away.id,home:home.team_name,away:away.team_name});
    }
    if(score)await manual(c,id,admin.id,score);
  }
  for(let i=0;i<8;i++)await match(last16,'R'+(i+1),43+i,i,i+8,[1,0]);
  await match(quarter,'Q1',51,1,0,[1,0],true);
  await match(quarter,'Q2',52,2,3,[1,1,2,3]);
  await match(quarter,'Q3',53,4,5,[4,0]);
  await match(quarter,'Q4',54,6,7,[1,1,5,3]);
  await match(semi,'S1',55,1,3,played?[2,1]:null);
  await match(semi,'S2',56,4,6,played?[1,1,3,4]:null);
  const snap={title,format,teams,terms:[{id:term,league_type:kind,season_id:season,season_name:'淘汰赛本地验收'}],matches};
  await c.execute('INSERT INTO edition_versions VALUES (?,1,?,?,?,NOW())',[eid,JSON.stringify(snap),'隔离验收数据',admin.id]);
  return {eid,term,ids,admin:admin.id,season,teams};
}
async function manual(c,match,admin,[home_score,away_score,home_penalty_score=0,away_penalty_score=0]){
  await c.execute('UPDATE match_schedules SET completion_confirmed_at=NOW(),schedule_revision=schedule_revision+1 WHERE id=?',[match]);
  await c.execute(`INSERT INTO schedule_completion_events(schedule_id,schedule_revision,confirmed,actor_role,actor_id,score_snapshot,changed_at)
    SELECT id,schedule_revision,1,'admin',?,?,NOW() FROM match_schedules WHERE id=?`,[admin,JSON.stringify({home_score,away_score,home_penalty_score,away_penalty_score,forfeit_side:'none'}),match]);
}
module.exports={seed,manual};
