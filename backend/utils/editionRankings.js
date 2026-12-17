const {teamRow,addResult,orderGroup,crossRanks}=require('./groupRankings');
const {effectiveCards}=require('./disciplineEngine');
const keys=['standings','scorers','cleanSheets'];
const hidden=()=>Object.fromEntries(keys.map(k=>[k,false]));
const legacyLeague=snapshot=>snapshot.terms.some(t=>['友谊杯8人制','校园组11人制','友谊杯八人制','校园组十一人制'].includes(t.league_type));

function numbered(rows,compare) {
  rows.sort((a,b)=>compare(a,b)||a.name.localeCompare(b.name,'zh-CN'));
  let rank=0;
  return rows.map((row,i)=>{
    if (!i || compare(row,rows[i-1])) rank=i+1;
    return {...row,rank};
  });
}
function validScore(score) {
  return score && [score.home_score,score.away_score].every(n=>Number.isInteger(n)&&n>=0);
}
function calculate(snapshot, games, playerKey=g=>g.player_id?'p'+g.player_id:g.import_person_id?'i'+g.import_person_id:null) {
  const teams=new Map(snapshot.teams.map(t=>[t.id,t.identity_team_id]));
  const names=new Map(snapshot.teams.map(t=>[t.identity_team_id,t.team_name]));
  const tags=new Map(snapshot.matches.map(m=>[m.id,m]));
  const stages=new Map(snapshot.format.stages.map(s=>[s.id,s]));
  const groups=new Map();
  for(const stage of stages.values()) for(const g of stage.groups) {
    groups.set(g.id,{stage,group:g,teams:new Map(g.teams.map(id=>[id,teamRow(id,names.get(id)||'待核球队')])),games:[],voids:[]});
  }
  const standings=[],players=new Map(),clean=new Map(),audit=[],accepted=new Set(),knockoutGames=new Map();
  const counts=Object.fromEntries(keys.map(k=>[k,{count:0,eligible:0}]));
  const name=id=>names.get(id)||'待核球队';
  for(const m of games) {
    if(accepted.has(m.id)) continue;
    accepted.add(m.id);
    const tag=tags.get(m.id),stage=stages.get(tag?.stage_key);
    const homeId=teams.get(m.team_a_id),awayId=teams.get(m.team_b_id);
    const score=m.published||m.manual;
    const item={id:m.id,field_order:m.field_order,home:m.home,away:m.away,stage:stage?.name||'',
      version:m.version||null,source:m.published?(m.returned?'修订中，沿用已发布版本':'正式赛果'):m.manual?'手工比分':'待赛果',
      included:[],issues:[],ruling:m.ruling||'played',basis:m.basis||'',forfeit:score?.forfeit_side||'none',
      scorerPolicy:m.scorerPolicy||'review',scorerSource:m.scorerSource||'',scorerVersion:m.scorerVersion||null};
    audit.push(item);
    if(m.postponement_status==='pending') {item.source='延期';continue;}
    if(!stage) {if(score)item.issues.push('未关联已发布阶段');continue;}
    const group=groups.get(tag.group_key);
    if(m.ruling==='void') {
      item.source='已取消成绩';
      if (group && group.stage===stage && group.teams.has(homeId) && group.teams.has(awayId)) group.voids.push({homeId,awayId});
      continue;
    }
    if(!validScore(score)) {
      if(score || m.due) {
        item.issues.push(score?'比分不完整':'到期场次待核赛果');
        for(const k of keys)if(stage.counts[k] && (k==='standings'||m.ruling!=='awarded'))counts[k].eligible++;
      }
      continue;
    }
    const forfeited=['home','away','both'].includes(score.forfeit_side);
    const administrative=forfeited || m.ruling==='awarded';
    const retained=administrative && score.forfeit_side!=='both' && m.scorerPolicy==='retain' ? m.retained : null;
    for(const k of keys) if(stage.counts[k] && (k==='standings'||!administrative||k==='scorers'&&retained)) counts[k].eligible++;
    if(!homeId||!awayId||homeId===awayId ||
      (tag.team_a_id!=null && (m.team_a_id!==tag.team_a_id||m.team_b_id!==tag.team_b_id))) {
      item.issues.push('本届球队身份或对阵待核');continue;
    }
    const cards=Array.isArray(m.cards)?effectiveCards(m.cards.map(c=>({...c,key:c.manager_key||c.team_id+':'+c.team_player_id}))):null;
    const match={...m,homeId,awayId,score,cards};
    if(stage.counts.standings) {
      if(!group || group.stage!==stage || !group.teams.has(homeId)||!group.teams.has(awayId)||!stage.points)
        item.issues.push('分组或积分规则待核');
      else if(!forfeited && score.home_score===score.away_score && stage.points.penaltyWin!=null &&
        (!Number.isInteger(score.home_penalty_score)||!Number.isInteger(score.away_penalty_score)||score.home_penalty_score===score.away_penalty_score))
        item.issues.push('缺少点球大战胜负');
      else {
        group.games.push(match);
        addResult(group.teams.get(homeId),match,true,stage.points);
        addResult(group.teams.get(awayId),match,false,stage.points);
        counts.standings.count++;item.included.push('standings');
      }
    }
    if(tag.tie_key) {
      if(!knockoutGames.has(tag.tie_key)) knockoutGames.set(tag.tie_key,[]);
      knockoutGames.get(tag.tie_key).push({...match,leg:tag.leg});
    }
    if(administrative) {
      item.issues.push(m.ruling==='awarded'?'行政判胜':'弃权');
      if(stage.counts.scorers && score.forfeit_side!=='both' && !retained && item.scorerPolicy==='review')item.issues.push('如有实踢进球，待逐场裁定');
      if(!retained)continue;
      item.issues.push('按正式报告 v'+m.scorerVersion+' 保留实踢进球');
    }
    if(stage.counts.cleanSheets&&!administrative) {
      for(const [id,opponent] of [[homeId,score.away_score],[awayId,score.home_score]]) {
        if(!clean.has(id)) clean.set(id,{id,name:name(id),played:0,total:0});
        const r=clean.get(id);r.played++;if(opponent===0)r.total++;
      }
      counts.cleanSheets.count++;item.included.push('cleanSheets');
    }
    if(!stage.counts.scorers)continue;
    const goalResult=retained||m.published;
    if(!Array.isArray(goalResult?.goals)) {item.issues.push('待正式进球明细');continue;}
    const credited=new Map([[m.team_a_id,0],[m.team_b_id,0]]);
    let complete=true;
    for(const g of goalResult.goals) {
      if(!['normal','penalty','own_goal','own'].includes(g.goal_type))continue;
      const side=g.credited_team_id??g.team_id;
      if(credited.has(side))credited.set(side,credited.get(side)+1);
      else complete=false;
      if(!['normal','penalty'].includes(g.goal_type))continue;
      const identity=playerKey(g),tid=teams.get(g.team_id);
      if(!identity||!tid||![homeId,awayId].includes(tid)){complete=false;continue;}
      const key=JSON.stringify([tid,identity]);
      if(!players.has(key))players.set(key,{name:g.player_name,teamId:tid,goals:0,nonPenalty:0,knockout:0});
      const r=players.get(key);r.goals++;
      if(g.goal_type==='normal')r.nonPenalty++;
      if(['knockout','playoff'].includes(stage.kind))r.knockout++;
    }
    if(credited.get(m.team_a_id)!==goalResult.home_score||credited.get(m.team_b_id)!==goalResult.away_score) complete=false;
    if(!complete)item.issues.push('进球明细或球员身份待核');
    else counts.scorers.count++;
    item.included.push('scorers');
  }
  const leagueRules=legacyLeague(snapshot);
  for(const {group:g,stage,teams:table,games:fixtures,voids} of groups.values()) {
    if(!stage.counts.standings)continue;
    const pairs=new Map();
    for(const m of [...fixtures,...voids]) {
      const key=[m.homeId,m.awayId].sort((a,b)=>a-b).join('/');
      pairs.set(key,(pairs.get(key)||0)+1);
    }
    const expected=g.size*(g.size-1)*g.cycles/2;
    const complete=table.size===g.size && pairs.size===g.size*(g.size-1)/2 && [...pairs.values()].every(n=>n===g.cycles);
    standings.push({stageId:stage.id,stage:stage.name,id:g.id,name:g.name,qualify:g.qualify,expected,played:fixtures.length,complete,
      penalties:stage.points?.penaltyWin!=null,rows:orderGroup([...table.values()],fixtures,stage,leagueRules&&!stage.rankingRulesConfirmed)});
  }
  const qualification=[];
  for(const stage of stages.values()) {
    const tables=standings.filter(g=>g.stageId===stage.id);
    if(!tables.length)continue;
    let uncertain=tables.some(g=>!g.complete);
    const selected=new Set();
    for(const group of tables) {
      for(const row of group.rows) {
        if(row.rank>group.qualify)continue;
        const last=row.rank+group.rows.filter(r=>r.rank===row.rank).length-1;
        if(last>group.qualify){uncertain=true;continue;}
        selected.add(row.id);
      }
    }
    for(const extra of stage.extraPlaces) {
      const candidates=[];
      for(const group of tables.filter(g=>g.qualify<extra.rank)) {
        const at=group.rows[extra.rank-1];
        if(!at||at.tied){uncertain=true;continue;}
        candidates.push(at);
      }
      if(candidates.length!==tables.filter(g=>g.qualify<extra.rank).length)continue;
      const ranked=crossRanks(candidates,stage);
      for(const row of ranked.filter(r=>r.rank<=extra.count)){
        if(row.rank+ranked.filter(r=>r.rank===row.rank).length-1>extra.count){uncertain=true;continue;}
        selected.add(row.id);
      }
    }
    const next=snapshot.format.stages[snapshot.format.stages.indexOf(stage)+1];
    const drawn=new Set((next?.drawResults||[]).flatMap(p=>[p.home,p.away]));
    const differs=[...selected].filter(id=>!drawn.has(id)).concat([...drawn].filter(id=>!selected.has(id)));
    const playoff=[];
    if(next?.kind==='playoff')for(const tie of next.ties) {
      const labels=[tie.home,tie.away].map(slot=>{
        const [group,place]=slot.split('.');
        const table=tables.find(g=>g.id===group),row=table?.rows[Number(place)-1];
        return slot+' '+(row&&!row.tied?row.name:'待定');
      });
      playoff.push(labels.join(' / '));
    }
    const bestSecond=next?.drawPools?.some(p=>p.slots.some(s=>s.startsWith('best.2.')));
    if(selected.size||stage.extraPlaces.length||tables.some(g=>g.qualify))
      qualification.push({stage:stage.name,teams:[...selected].map(name),status:uncertain?'试算中，席位待核':!drawn.size?'按组排名试算':differs.length?'与已确认签表有差异':'与已确认签表一致',
        playoff,seeding:bestSecond?'最好第二的种子席位口径待裁定，沿用已确认签表。':'',
        differences:!uncertain && drawn.size?differs.map(name):[],drawCount:drawn.size});
  }
  // Only a completed final or a sole completed round-robin determines an overall place.
  const finalRanks=new Map();
  if(stages.size===1 && standings.length===1 && standings[0].complete)
    for(const row of standings[0].rows)if(!row.tied)finalRanks.set(row.id,row.rank);
  for(const stage of stages.values()) {
    if(!['final','third'].includes(stage.id)||stage.ties.length!==1||stage.legs!==1)continue;
    const games=knockoutGames.get(stage.ties[0].id);
    if(games?.length!==1)continue;
    const [{score,homeId,awayId}]=games;
    let diff=score.home_score-score.away_score||score.home_penalty_score-score.away_penalty_score;
    if(score.forfeit_side==='both')continue;
    if(score.forfeit_side==='home')diff=-1;
    if(score.forfeit_side==='away')diff=1;
    if(!diff)continue;
    const base=stage.id==='final'?1:3;
    finalRanks.set(diff>0?homeId:awayId,base);finalRanks.set(diff>0?awayId:homeId,base+1);
  }
  const scorerRows=[...players.values()].map(({teamId,...row})=>({...row,team:name(teamId),finish:finalRanks.get(teamId)}));
  const leagueScorers=snapshot.format.scorerTiebreak?snapshot.format.scorerTiebreak==='league':leagueRules;
  const baseCompare=(a,b)=>b.goals-a.goals||(leagueScorers?(b.nonPenalty-a.nonPenalty||b.knockout-a.knockout):0);
  // If a tied player has no confirmed final place, keep the entire cohort tied.
  const missingFinish=new Set(scorerRows.filter(x=>x.finish==null).map(x=>[x.goals,x.nonPenalty,x.knockout].join('/')));
  const scorers=numbered(scorerRows,(a,b)=>baseCompare(a,b)||(leagueScorers&&!missingFinish.has([a.goals,a.nonPenalty,a.knockout].join('/'))?a.finish-b.finish:0))
    .map(({finish,...r})=>r);
  return {standings,scorers,cleanSheets:numbered([...clean.values()],(a,b)=>b.total-a.total),counts,audit,qualification};
}
// The player and guest endpoints share this projection. Keep audit metadata on the admin endpoint.
function publicBoards(result, visible) {
  const boards={};
  if(visible.standings) boards.standings=result.standings.map(({id,name,stage,penalties,rows})=>({
    id,name,stage,penalties,rows:rows.map(({id,name,rank,played,wins,draws,losses,shootoutWins,shootoutLosses,goals,against,difference,points})=>({
      id,name,rank,played,wins,draws,losses,shootoutWins,shootoutLosses,goals,against,difference,points
    }))
  }));
  if(visible.scorers) boards.scorers=result.scorers;
  if(visible.cleanSheets) boards.cleanSheets=result.cleanSheets;
  return boards;
}
module.exports={keys,hidden,calculate,publicBoards};
