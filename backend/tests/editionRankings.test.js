const test=require('node:test');
const assert=require('node:assert/strict');
const {calculate}=require('../utils/editionRankings');
const {template}=require('../utils/editionFormat');

function example(kind='friendship') {
  const format=template(kind),stage=format.stages[0];
  stage.groups=[{id:'A',name:'A',size:2,teams:[1,2],cycles:1,qualify:1}];
  stage.extraPlaces=[];
  const snapshot={format,terms:[{league_type:kind==='friendship'?'友谊杯8人制':'足协杯'}],
    teams:[1,2,3].map(id=>({id,identity_team_id:id===3?1:id,team_name:id===2?'客队':'主队'})),
    matches:[{id:9,stage_key:stage.id,group_key:'A'}]};
  const game={id:9,team_a_id:3,team_b_id:2,field_order:'Y1',cards:[]};
  return {snapshot,game,run:(changes,more=[])=>calculate(snapshot,[{...game,...changes},...more])};
}
test('手工 0–0 点胜各得 2/1 分并双零封，正式修订替换原场贡献',()=>{
  const {run,game}=example();
  const manual={home_score:0,away_score:0,home_penalty_score:5,away_penalty_score:4};
  const manualOnly=run({manual});
  assert.deepEqual(manualOnly.standings[0].rows.map(r=>r.points),[2,1]);
  assert.deepEqual(manualOnly.cleanSheets.map(r=>r.total),[1,1]);assert.equal(manualOnly.counts.scorers.count,0);
  const published={home_score:1,away_score:1,home_penalty_score:3,away_penalty_score:4,goals:[
    {player_id:8,player_name:'同名',team_id:3,credited_team_id:3,goal_type:'penalty'},
    {player_id:8,player_name:'同名',team_id:3,credited_team_id:2,goal_type:'own_goal'}]};
  const result=run({manual,published,returned:true,version:2},[{...game,manual}]);
  assert.equal(result.audit.length,1);assert.equal(result.audit[0].version,2);
  assert.equal(result.standings[0].rows[0].id,2);assert.equal(result.standings[0].rows[0].played,1);
  assert.deepEqual(result.cleanSheets.map(r=>r.total),[0,0]);
  assert.deepEqual(result.scorers.map(r=>[r.goals,r.nonPenalty]),[[1,0]]);assert.equal(result.counts.scorers.count,1);
});
test('弃权、行政判胜只计裁定比分；取消和延期排除；缺点球不擅自分配积分',()=>{
  const {run}=example('cup');
  for(const [rule,forfeit,points] of [['awarded','none',[3,0]],['played','away',[3,0]],['played','both',[0,0]]]){
    const r=run({ruling:rule,manual:{home_score:3,away_score:0,forfeit_side:forfeit}});
    assert.deepEqual(r.standings[0].rows.map(t=>t.points),points);
    assert.equal(r.cleanSheets.length,0);assert.equal(r.counts.scorers.eligible,0);
  }
  for(const override of [{ruling:'void'},{postponement_status:'pending'}]){
    const r=run({...override,published:{home_score:2,away_score:0,goals:[]}});
    assert.equal(r.counts.standings.count,0);assert.equal(r.counts.cleanSheets.eligible,0);
  }
  const missing=example().run({manual:{home_score:0,away_score:0,home_penalty_score:0,away_penalty_score:0}});
  assert.equal(missing.counts.standings.count,0);assert.equal(missing.cleanSheets.length,2);
  assert.match(missing.audit[0].issues.join(' '),/点球大战/);
});
test('跨学期球队合并，正式明细中的同名球员独立，草稿和未发布阶段无贡献',()=>{
  const {run,snapshot,game}=example('cup');
  snapshot.matches.push({...snapshot.matches[0],id:10});
  const score={home_score:2,away_score:0,goals:[{player_id:7,player_name:'同名',team_id:3,goal_type:'normal'},
    {import_person_id:7,player_name:'同名',team_id:3,goal_type:'penalty'}]};
  const r=run({published:score},[{...game,id:10,team_a_id:1,manual:{home_score:1,away_score:0}},{...game,id:11,published:score}]);
  assert.equal(r.scorers.length,2);assert.deepEqual(r.scorers.map(t=>t.rank),[1,1]);
  assert.equal(r.standings[0].rows[0].played,2);assert.equal(r.cleanSheets[0].total,2);
  assert.match(r.audit[2].issues[0],/阶段/);
});
test('同一射手同队跨学期累计，跨队分列，同队同名不同身份分列',()=>{
  const {run,snapshot,game}=example('cup');
  snapshot.matches.push({...snapshot.matches[0],id:10});
  const goal=(player_id,team_id)=>({player_id,player_name:'同名',team_id,goal_type:'normal'});
  const first={home_score:2,away_score:1,goals:[goal(7,3),goal(8,3),goal(7,2)]};
  const next={home_score:1,away_score:0,goals:[goal(7,1)]};
  const result=run({published:first},[{...game,id:10,team_a_id:1,published:next}]);
  assert.deepEqual(result.scorers.map(r=>[r.team,r.goals,r.rank]).sort(),[['主队',1,2],['主队',2,1],['客队',1,2]].sort());
});
test('两黄变红按一红零黄，同分缺正式牌数保留并列',()=>{
  const {run,snapshot}=example('cup');
  snapshot.format.stages[0].tiebreak=['red_fewer','yellow_fewer'];
  const published={home_score:0,away_score:0,goals:[]};
  const r=run({published,cards:['yellow','second_yellow_red'].map(card_type=>({team_id:3,team_player_id:12,card_type}))});
  const home=r.standings[0].rows.find(t=>t.id===1);
  assert.deepEqual([home.reds,home.yellows,home.rank],[1,0,2]);
  const missing=run({published,cards:null});
  assert.deepEqual(missing.standings[0].rows.map(t=>t.rank),[1,1]);assert.match(missing.qualification[0].status,/待核/);
});

test('赛后单方弃权只保留管理员选中的正式进球，双方弃权或取消成绩排除旧版本',()=>{
  const {run}=example('cup');
  const kept={home_score:1,away_score:0,goals:[{player_id:4,player_name:'实踢球员',team_id:3,credited_team_id:3,goal_type:'normal'}]};
  const manual={home_score:3,away_score:0,forfeit_side:'away'};
  const chosen={manual,scorerPolicy:'retain',scorerVersion:1,retained:kept};
  const r=run(chosen);
  assert.equal(r.scorers[0].goals,1);assert.equal(r.standings[0].rows[0].goals,3);assert.equal(r.cleanSheets.length,0);
  for(const change of [{scorerPolicy:'review'},{scorerPolicy:'exclude'},{ruling:'void'},{manual:{...manual,forfeit_side:'both'}}])
    assert.equal(run({...chosen,...change}).scorers.length,0);
});

test('跨组同分先比较红黄牌，牌数不全时保留未决名次',()=>{
  const {crossRanks}=require('../utils/groupRankings');
  const rows=[1,2,3].map(id=>({id,name:'队'+id,points:4,difference:1,goals:3,reds:id===1?1:0,yellows:1,cardsKnown:true}));
  const rules={groups:[{size:4},{size:4},{size:4}],crossRanking:['points','difference','goals','red_fewer','yellow_fewer']};
  assert.deepEqual(crossRanks(rows,rules).map(t=>[t.id,t.rank]),[[2,1],[3,1],[1,3]]);
  rows[0].cardsKnown=false;
  assert.ok(crossRanks(rows,rules).every(t=>t.rank===1&&t.reason.includes('待核')));
});
