const test=require('node:test'),assert=require('node:assert/strict');
const {outcome,planRound}=require('../utils/knockoutSchedule');
const {template}=require('../utils/editionFormat');
const game=(leg,home,away,hs,as,hp=0,ap=0)=>({leg,home,away,score:{home_score:hs,away_score:as,home_penalty_score:hp,away_penalty_score:ap}});
test('两回合总比分、末回合点球、客场进球和无有效结果',()=>{
  const stage={legs:2,decision:'penalties',awayGoals:false},a=game(1,1,2,2,1),b=game(2,2,1,1,0,4,2);
  assert.deepEqual(outcome(stage,[b,a]),{win:2,lose:1});
  assert.deepEqual(outcome({...stage,awayGoals:true},[a,game(2,2,1,1,0,1,4)]),{win:2,lose:1});
  for(const bad of [[a],[a,{...b,leg:1}],[a,{...b,pending:true}],[a,{...b,void:true}],[a,game(2,3,1,1,0)],[a,game(2,2,1,1,0)]])assert.equal(outcome(stage,bad),null);
  const single={...stage,legs:1},f=game(1,1,2,0,2);
  assert.deepEqual(outcome(single,[{...f,score:{...f.score,forfeit_side:'away'}}]),{win:1,lose:2});
  assert.equal(outcome(single,[{...f,score:{...f.score,forfeit_side:'both'}}]),null);
});
test('校园十一人制附表、未决名次、已确认重抽和首回合主队',()=>{
  const format=template('campus');
  const [,playoff,q,s,third,final]=format.stages;
  for(const [i,stage] of [playoff,q,s,third,final].entries())stage.numbering={prefix:'T',start:[57,59,67,71,72][i]};
  s.ties=[{id:'S1',home:'win.Q3',away:'win.Q2'},{id:'S2',home:'win.Q4',away:'win.Q1'}];
  const teams=Array.from({length:14},(_,i)=>({id:i+1,identity_team_id:i+1,team_name:'队'+i,season_id:1}));
  const term={league_type:'校园组11人制',season_id:1};
  const tables=['A','B'].map((id,i)=>({stageId:'league',id,complete:true,rows:teams.slice(i?9:0,i?14:9).map((t,j)=>({id:t.id,rank:j+1}))}));
  const args={snapshot:{format,terms:[term],teams,matches:[]},term,teams,standings:tables,matches:[]};
  const plan=(stage,extras)=>planRound({...args,stageKey:stage.id,...extras});
  assert.deepEqual(plan(q).map(r=>r.field_order),['T61','T64','T59','T66','T62','T63','T60','T65']);
  assert.deepEqual(plan(s).map(r=>r.field_order),['T67','T70','T68','T69']);
  assert.equal(plan(third)[0].field_order,'T71');assert.equal(plan(final)[0].field_order,'T72');
  assert.equal(plan(playoff)[0].needsOrder,true);
  assert.deepEqual(plan(playoff,{choices:{P1:13}}).map(r=>[r.state,r.home_id,r.away_id]),[['create',13,5],['create',5,13]]);
  tables[0].complete=false;assert.equal(plan(playoff)[0].state,'pending');
  q.draw=true;assert.equal(plan(q)[2].state,'pending');
  q.drawResults=[{tie:'Q2',home:1,away:14}];assert.equal(plan(q)[2].home_id,1);
});
test('首回合人工调换主客后按原场补次回合，跨学期按本届身份对应',()=>{
  const format=template('blank'),stage={...template('campus').stages[1],homeOrder:'listed',
    ties:[{id:'P1',home:'team.1',away:'team.2'}],numbering:{prefix:'P',start:1}};
  format.stages=[stage];
  const teams=[1,2,3,4].map((id,i)=>({id,identity_team_id:i%2+1,team_name:'队'+(i%2+1),season_id:i<2?1:2}));
  const match={id:90,season_id:1,team_a_id:2,team_b_id:1,home:'队2',away:'队1',home_identity:2,away_identity:1,
    stage_key:stage.id,tie_key:'P1',leg:1,field_order:'P1'};
  const term={id:12,season_id:2,league_type:'跨学期联赛'},snapshot={format,teams,terms:[term],matches:[match]};
  const args={snapshot,stageKey:stage.id,term,teams,standings:[],matches:[match]};
  assert.deepEqual(planRound(args).map(r=>[r.key,r.state,r.home_id,r.away_id]),[['P1/1','existing',2,1],['P1/2','create',1,2]]);
  assert.equal(planRound(args)[1].team_a_id,3);
  assert.equal(planRound({...args,teams:teams.slice(0,3)})[1].state,'pending');
});
