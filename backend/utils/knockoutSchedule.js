const {crossRanks}=require('./groupRankings');
const {businessError}=require('./playerRules');

// The campus timetable assigns individual legs, including the reverse order of the return fixtures.
const campusLegs={
  'A.1|win.P1':[61,64], 'B.1|A.4':[59,66], 'A.2|B.3':[62,63], 'B.2|A.3':[60,65],
  'win.Q3|win.Q2':[67,70], 'win.Q4|win.Q1':[68,69]
};
function plannedOrder(snapshot,stage,tie,leg,matches,index){
  if(tie.orders?.[leg-1])return tie.orders[leg-1];
  const n=stage.numbering||snapshot.format.numbering;
  if(stage.legs===2 && n.prefix==='T' && snapshot.terms.some(t=>['校园组11人制','校园组十一人制'].includes(t.league_type))){
    const numbers=campusLegs[[tie.home,tie.away].join('|')];
    if(numbers && (stage.id==='quarter'&&n.start===59||stage.id==='semi'&&n.start===67))return 'T'+numbers[leg-1];
  }
  if(stage.numbering)return n.prefix+(n.start+(leg-1)*stage.ties.length+index);
  let maximum=BigInt(n.start)-1n;
  for(const m of matches){
    const field=String(m.field_order),suffix=field.slice(n.prefix.length);
    if(field.toUpperCase().startsWith(n.prefix.toUpperCase()) && /^\d+$/.test(suffix) && BigInt(suffix)>maximum)maximum=BigInt(suffix);
  }
  return n.prefix+(maximum+1n);
}
function reservedOrders(snapshot){
  const reserved=new Map();
  for(const stage of snapshot.format.stages){
    for(const [index,tie] of stage.ties.entries())for(let leg=1;leg<=stage.legs;leg++){
      if(stage.numbering||tie.orders?.[leg-1]){
        const order=plannedOrder(snapshot,stage,tie,leg,[],index).toUpperCase();
        if(!reserved.has(order))reserved.set(order,[]);
        reserved.get(order).push(tie.id+'/'+leg);
      }
    }
  }
  return reserved;
}
const samePair=(a,b,x,y)=>a&&b&&(a===x&&b===y||a===y&&b===x);

function outcome(stage,games){
  const ordered=[...games].sort((a,b)=>a.leg-b.leg);
  if(ordered.length!==stage.legs||ordered.some((g,i)=>g.leg!==i+1||!g.score||g.pending||g.void))return null;
  const {home,away}=ordered[0];
  if(!home||!away||home===away)return null;
  let aggregate=0,awayDiff=0;
  for(const g of ordered){
    const s=g.score;
    if(!samePair(home,away,g.home,g.away)||(g.leg===2&&g.home!==away)||s.forfeit_side==='both'||
      ![s.home_score,s.away_score].every(v=>Number.isInteger(v)&&v>=0))return null;
    const direction=g.home===home?1:-1;
    if(stage.legs===1 && ['home','away'].includes(s.forfeit_side))
      return s.forfeit_side==='home'?{win:away,lose:home}:{win:home,lose:away};
    aggregate+=direction*(s.home_score-s.away_score);
    awayDiff-=direction*s.away_score;
  }
  const last=ordered.at(-1),s=last.score;
  let delta=aggregate||(stage.legs===2&&stage.awayGoals?awayDiff:0);
  if(!delta && ['penalties','extra_time_penalties'].includes(stage.decision) &&
    [s.home_penalty_score,s.away_penalty_score].every(v=>Number.isInteger(v)&&v>=0)){
    delta=(last.home===home?1:-1)*(s.home_penalty_score-s.away_penalty_score);
  }
  return delta?{win:delta>0?home:away,lose:delta>0?away:home}:null;
}
function planRound({snapshot,stageKey,term,teams,matches,standings,choices={}}){
  const stages=snapshot.format.stages;
  const stage=stages.find(s=>s.id===stageKey&&['knockout','playoff'].includes(s.kind));
  if(!stage)throw businessError('请选择已发布的淘汰赛或附加赛轮次');
  const byIdentity=new Map(teams.filter(t=>t.season_id===term.season_id&&snapshot.teams.some(
    p=>p.id===t.id&&p.identity_team_id===t.identity_team_id)).map(t=>[t.identity_team_id,t]));
  const names=new Map(snapshot.teams.map(t=>[t.identity_team_id,t.team_name]));
  const registered=new Map(snapshot.teams.map(t=>[t.id,t.identity_team_id]));
  const publicTags=new Map(snapshot.matches.map(m=>[m.id,m]));
  const games=new Map(),results=new Map();
  for(const m of matches){
    const tag=publicTags.get(m.id);
    if(!tag?.tie_key)continue;
    const sameTeams=tag.team_a_id!=null?tag.team_a_id===m.team_a_id&&tag.team_b_id===m.team_b_id:
      tag.home===m.home&&tag.away===m.away;
    if(!sameTeams)continue;
    const list=games.get(tag.tie_key)||[];
    list.push({home:registered.get(m.team_a_id),away:registered.get(m.team_b_id),score:m.score,leg:tag.leg,field:m.field_order,source:m.source,
      pending:m.postponement_status==='pending',void:m.ruling==='void'});
    games.set(tag.tie_key,list);
  }
  for(const s of stages)for(const t of s.ties)results.set(t.id,outcome(s,games.get(t.id)||[]));
  const priorGroup=stages.slice(0,stages.indexOf(stage)).filter(s=>s.groups.length).at(-1);
  const tables=standings.filter(t=>t.stageId===priorGroup?.id);
  function slot(key){
    const [kind,value,index]=key.split('.');
    if(kind==='team')return Number(value);
    if(kind==='win'||kind==='lose')return results.get(value)?.[kind];
    if(kind==='best'){
      if(!priorGroup || !tables.length || tables.some(g=>!g.complete))return;
      const groups=tables.filter(g=>!priorGroup.extraPlaces.some(p=>p.rank===Number(value))||g.qualify<Number(value));
      const candidates=groups.map(g=>g.rows[Number(value)-1]);
      if(!candidates.length||candidates.some(r=>!r||r.tied))return;
      const r=crossRanks(candidates,priorGroup)[Number(index)-1];
      return r&&!r.tied?r.id:undefined;
    }
    const group=standings.find(g=>g.id===kind),r=group?.rows[Number(value)-1];
    return group?.complete && r&&!r.tied?r.id:undefined;
  }
  const rank=id=>tables.filter(g=>g.complete).flatMap(g=>g.rows).find(r=>r.id===id&&!r.tied)?.rank;
  const rows=[],numbered=[...matches],reserved=reservedOrders(snapshot);
  for(const [index,tie] of stage.ties.entries()){
    const draw=stage.drawResults.find(p=>p.tie===tie.id);
    let home=draw?.home??(!stage.draw?slot(tie.home):null),away=draw?.away??(!stage.draw?slot(tie.away):null);
    let needsOrder=false;
    const fixed=matches.find(m=>m.stage_key===stage.id && m.tie_key===tie.id && samePair(home,away,m.home_identity,m.away_identity));
    if(stage.legs===2 && fixed){
      const first=fixed.leg===1?fixed.home_identity:fixed.away_identity;
      if(first===away)[home,away]=[away,home];
    }else if(stage.legs===2 && !draw && home && away && stage.homeOrder!=='listed'){
      const hr=rank(home),ar=rank(away);
      if(stage.homeOrder==='higher_rank_away_first' && hr && ar && hr!==ar){
        if(hr<ar)[home,away]=[away,home];
      }else{
        const first=choices[tie.id];
        if(first===away)[home,away]=[away,home];
        else needsOrder=first!==home;
      }
    }
    for(let leg=1;leg<=stage.legs;leg++){
      const [h,a]=leg===1?[home,away]:[away,home];
      const sequence=stage.numbering||snapshot.format.numbering;
      let order=plannedOrder(snapshot,stage,tie,leg,numbered,index);
      if(!stage.numbering&&!tie.orders?.[leg-1]){
        let number=BigInt(order.slice(sequence.prefix.length));
        while(reserved.has(order.toUpperCase()))order=sequence.prefix+(++number);
      }
      const key=tie.id+'/'+leg;
      const row={key,tie:tie.id,leg,field_order:order,home_id:h||null,away_id:a||null,
        home:names.get(h)||(leg===1?tie.home:tie.away),away:names.get(a)||(leg===1?tie.away:tie.home),
        state:'create',reason:'',needsOrder:false,evidence:[]};
      for(const raw of draw?[]:[tie.home,tie.away]){
        const [type,from]=raw.split('.');
        if(type!=='win'&&type!=='lose')continue;
        for(const g of games.get(from)||[]){
          const s=g.score;
          const score=s?s.home_score+'–'+s.away_score:'待比分';
          const penalties=s&&(s.home_penalty_score||s.away_penalty_score)?'（点球 '+s.home_penalty_score+'–'+s.away_penalty_score+'）':'';
          row.evidence.push(g.field+' '+names.get(g.home)+' '+score+' '+names.get(g.away)+penalties+' · '+(g.void?'已取消成绩':g.pending?'延期':g.source));
        }
      }
      const tagged=matches.filter(m=>(m.stage_key===stage.id&&m.tie_key===tie.id&&m.leg===leg)||
        (publicTags.get(m.id)?.stage_key===stage.id&&publicTags.get(m.id)?.tie_key===tie.id&&publicTags.get(m.id)?.leg===leg));
      const same=m=>samePair(h,a,m.home_identity,m.away_identity);
      const candidates=matches.filter(m=>{
        const pub=publicTags.get(m.id);
        return m.season_id===term.season_id&&(!m.stage_key||m.stage_key===stage.id&&!m.tie_key)&&
          (!pub||pub.stage_key===stage.id&&!pub.tie_key)&&same(m);
      });
      const existing=tagged[0];
      if(existing){
        row.match_id=existing.id;row.field_order=existing.field_order;row.home=existing.home;row.away=existing.away;
        const pub=publicTags.get(existing.id);
        const unchanged=existing.stage_key===stage.id&&existing.tie_key===tie.id&&existing.leg===leg;
        const published=pub?.stage_key===stage.id&&pub.tie_key===tie.id&&pub.leg===leg;
        row.state=unchanged&&published?'existing':'review';
        if(tagged.length!==1||!unchanged||pub&&!published){row.state='review';row.reason='已发布关联与后台标记有差异，请核对';}
        else if(h&&a&&!same(existing)){row.state='review';row.reason='晋级结果已变化，应为 '+names.get(h)+' 对 '+names.get(a)+'，请复核原场次';}
        else if(stage.legs===2 && h&&a && existing.home_identity!==h){row.state='review';row.reason='两个回合主队相同，请复核已有场次';}
        else if(!published&&same(existing)){row.state='link';row.reason='公开已有场次关联';}
        else if(!h||!a){row.state='review';row.reason='上游席位尚未确定，保留已排场次待核';}
      }else if(!h||!a||h===a){row.state='pending';row.reason=stage.draw?'等待本轮已确认签表':'等待上游赛果或名次确定';}
      else if(!byIdentity.has(h)||!byIdentity.has(a)){row.state='pending';row.reason='本学期球队报名或跨学期对应待核';}
      else if(needsOrder){row.state='pending';row.reason='请指定首回合主队';row.needsOrder=true;}
      else if(candidates.length){
        const hits=candidates.filter(m=>stage.legs===1||m.home_identity===h);
        if(hits.length===1){
          const m=hits[0];Object.assign(row,{state:'link',match_id:m.id,home:m.home,away:m.away,field_order:m.field_order,reason:'确认关联手排场次，保留当前主客、时间与报告'});
        }else if(hits.length>1){row.state='review';row.reason='有多场相同对阵，请在已有场次里指定回合';}
      }
      if(row.state==='create'){
        row.team_a_id=byIdentity.get(h).id;row.team_b_id=byIdentity.get(a).id;
        if(matches.some(m=>m.field_order.toUpperCase()===order.toUpperCase()))row.reason='预留场序已占用，请更换场序';
      }
      if(row.match_id){
        const m=matches.find(m=>m.id===row.match_id);
        row.schedule=[m.postponement_status==='pending'?'延期，日期待定':m.match_date,m.match_time?.slice(0,5),m.venue_detail||m.venue].filter(Boolean).join(' · ');
      }
      numbered.push({field_order:row.field_order});rows.push(row);
    }
  }
  return rows;
}
module.exports={planRound,outcome,reservedOrders};
