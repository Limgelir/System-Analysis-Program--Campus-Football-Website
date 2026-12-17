const {businessError}=require('./playerRules');
const {kinds,tieRules}=require('./editionFormat');
const isList=Array.isArray;
const isObject=v=>v!=null && typeof v==='object' && !isList(v);
const num=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const key=v=>typeof v==='string' && /^[A-Za-z][\w-]{0,39}$/.test(v);
const name=v=>typeof v==='string' && v.trim() && [...v].length<=100;
function validate(spec, identities=[], {rejectUnavailable=false}={}) {
  if (!isObject(spec)||!isObject(spec.numbering)||!isList(spec.discipline?.clearResidualYellowBefore)||spec.schema!==1||!isList(spec.stages)||spec.stages.length>64||!isList(spec.pending)||
      !spec.pending.every(name)||JSON.stringify(spec).length>250000) throw businessError('赛制需使用版本 1，最多 64 个阶段，待确认事项须填写文字');
  const issues=[...spec.pending], stages=new Set(),groups=new Map(),finished=new Set(),teams=new Set(identities);
  const reservedOrders=new Set();
  if(spec.scorerTiebreak!=null&&!['league','shared'].includes(spec.scorerTiebreak))throw businessError('射手榜同分规则无效');
  function issue(test,msg){if(!test)issues.push(msg)}
  function available(teamId){
    if(teams.has(teamId))return true;
    if(rejectUnavailable)throw businessError('球队 #'+teamId+' 已撤销报名或尚未确认本届身份，请重新选择');
    return false;
  }
  function numbering(x,where) {
    issue(isObject(x)&&typeof x.prefix==='string'&&x.prefix.length<=35&&num(x.start,0,999999999),where+'需要有效场序前缀和起号');
  }
  numbering(spec.numbering,'整届');issue(spec.stages.length,'请添加至少一个阶段');
  let recentGroups=[],recentExtra=[];
  for(const s of spec.stages) {
    if (!isObject(s)||!key(s.id)||!name(s.name)||!kinds.includes(s.kind)||stages.has(s.id)||
      ![s.groups,s.ties,s.drawPools,s.drawResults,s.extraPlaces].every(isList)) throw businessError('阶段编号、名称、类型或分组与对阵列表无效，阶段编号须唯一');
    if(!isObject(s.counts)||!['standings','scorers','cleanSheets'].every(k=>typeof s.counts[k]==='boolean'))throw businessError('请指定本阶段计入哪些榜单');
    if(s.rankingRulesConfirmed!=null && typeof s.rankingRulesConfirmed!=='boolean')throw businessError('排名细则的确认状态无效');
    if(!s.extraPlaces.every(isObject)||!s.ties.every(isObject))throw businessError('请检查出线名额及对阵格式');
    stages.add(s.id);
    if(s.numbering)numbering(s.numbering,s.name);
    if(!isObject(s.rulings)||typeof s.rulings.note!=='string'||s.rulings.note.length>500)throw businessError('裁定依据最多 500 字');
    issue(['void_zero','award_result','organizer'].includes(s.rulings.bothForfeit)&&['keep_played','void_all','organizer'].includes(s.rulings.withdrawal)&&['exclude','organizer'].includes(s.rulings.cancelled),s.name+'请确定弃权、退赛和取消成绩的影响');
    issue([1,2].includes(s.legs),s.name+'请选择单场或两回合');
    issue(['penalties','extra_time_penalties','draw','replay','organizer'].includes(s.decision),s.name+'请确认平局处理');
    if(s.legs===2)issue(['listed','draw','higher_rank_away_first'].includes(s.homeOrder)&&typeof s.awayGoals==='boolean',s.name+'请确定主客顺序及客场进球规则');
    const members=new Set(),pools=new Map(),slots=new Set(),roundTies=new Set();
    if(['league','groups'].includes(s.kind)){
      recentGroups=s.groups;recentExtra=s.extraPlaces;
      if(s.groupDraw!=null&&(!isObject(s.groupDraw)||typeof s.groupDraw.basis!=='string'||s.groupDraw.basis.length>500))throw businessError('分组抽签确认依据最多 500 字');
      if(s.groupDraw)issue(s.groupDraw.basis.trim().length>0,s.name+'请填写分组抽签的确认依据');
      issue(s.groups.length>0,s.name+'请设置分组');
      issue(isObject(s.points)&&['win','draw','loss','forfeitWin','forfeitLoss','doubleForfeit'].every(k=>num(s.points[k],-100,100))&&
        ((s.points.penaltyWin==null&&s.points.penaltyLoss==null)||(num(s.points.penaltyWin,-100,100)&&num(s.points.penaltyLoss,-100,100))),s.name+'请确定积分规则');
      issue(isList(s.tiebreak)&&s.tiebreak.length&&s.tiebreak.every(x=>tieRules.includes(x))&&typeof s.reapply==='boolean',s.name+'请确定同分排序和多队同分重比规则');
    }
    for(const g of s.groups){
      if(!isObject(g)||!key(g.id)||(groups.has(g.id)||['team','win','lose','draw','best'].includes(g.id))||!name(g.name)||!isList(g.teams))throw businessError('组编号须整届唯一，各组须有名称及球队列表');
      groups.set(g.id,g);
      issue(num(g.size,2,256)&&[1,2].includes(g.cycles)&&num(g.qualify,0,g.size),g.name+'请检查队数、循环次数和出线名额');
      issue(g.teams.length===g.size,g.name+'参赛球队尚未配齐');
      for(const id of g.teams){issue(available(id)&&!members.has(id),g.name+'有重复或报名无效的球队，请核对成员');members.add(id)}
      if(g.numbering)numbering(g.numbering,g.name);
    }
    for(const x of s.extraPlaces){
      issue(isObject(x)&&num(x.rank,1,256)&&num(x.count,1,s.groups.filter(g=>g.size>=x.rank&&g.qualify<x.rank).length),s.name+'跨组出线名额无效');
    }
    issue(new Set(s.extraPlaces.map(x=>x.rank)).size===s.extraPlaces.length,s.name+'同一名次的跨组名额重复');
    if(s.extraPlaces.length)issue(isList(s.crossRanking)&&s.crossRanking.length&&s.crossRanking.every(r=>tieRules.includes(r))&&
      (new Set(s.groups.map(g=>g.size)).size<2||['per_game','discard_lowest','organizer'].includes(s.unequalGroups)),s.name+'请确定跨组比较规则');
    function source(raw){
      if(typeof raw!=='string'||raw.split('.').some(x=>!x||/^0\d/.test(x)))return false;
      const [a,b,d,...rest]=raw.split('.');if(rest.length)return false;
      if(a==='team')return !d&&/^[1-9]\d*$/.test(b)&&available(Number(b));
      if(a==='win'||a==='lose')return !d&&finished.has(b);
      if(a==='draw')return pools.has(b)&&/^[1-9]\d*$/.test(d)&&num(Number(d),1,pools.get(b));
      if(a==='best'){
        const rank=Number(b);
        const direct=recentGroups.filter(g=>g.qualify>=rank).length;
        const extra=recentExtra.find(x=>x.rank===rank);
        return /^[1-9]\d*$/.test(b)&&/^[1-9]\d*$/.test(d)&&num(rank,1,256)&&num(Number(d),1,extra?extra.count:direct);
      }
      return groups.has(a)&&!d&&/^[1-9]\d*$/.test(b)&&num(Number(b),1,groups.get(a).size);
    }
    const poolSources=new Set();
    if(s.drawPools.length)issue(s.draw===true,s.name+'设置签池后须启用本轮抽签');
    for(const p of s.drawPools){
      if(!isObject(p)||!key(p.id)||!isList(p.slots)||pools.has(p.id))throw businessError('抽签池编号或席位列表无效');
      issue(p.slots.length>0,s.name+'签池需要至少一个席位');
      for(const slot of p.slots){issue(source(slot)&&!poolSources.has(slot),s.name+'抽签池席位重复或来源无效：'+slot);poolSources.add(slot)}
      pools.set(p.id,p.slots.length);
    }
    for(const t of s.ties){
      if(!isObject(t)||!key(t.id)||roundTies.has(t.id)||finished.has(t.id))throw businessError('对阵编号须整届唯一');
      if(t.orders!=null){
        if(!isList(t.orders)||t.orders.length>s.legs)throw businessError('请核对逐回合预留场序');
        for(const order of t.orders.filter(Boolean)){
          if(typeof order!=='string'||require('./competitionRules').fieldOrder(order)!==order)throw businessError('预留场序格式无效');
          issue(!reservedOrders.has(order.toUpperCase()),'预留场序重复：'+order);
          reservedOrders.add(order.toUpperCase());
        }
      }
      for(const slot of [t.home,t.away]){issue(source(slot)&&!poolSources.has(slot)&&!slots.has(slot),s.name+'对阵席位重复、未确定或引用尚未结束的轮次：'+slot);slots.add(slot)}
      roundTies.add(t.id);
    }
    if(['playoff','knockout'].includes(s.kind))issue(roundTies.size,s.name+'尚未设置对阵席位');
    const drawn=new Set(),drawnTeams=new Set();
    for(const pair of s.drawResults){
      if(!isObject(pair)||!roundTies.has(pair.tie)||drawn.has(pair.tie)||
        drawnTeams.has(pair.home)||drawnTeams.has(pair.away)||pair.home===pair.away)throw businessError(s.name+'抽签结果必须是本轮不同对阵及未重复的已确认参赛队');
      issue(available(pair.home)&&available(pair.away),s.name+'抽签结果有报名无效的球队，请重新选择');
      drawn.add(pair.tie);drawnTeams.add(pair.home);drawnTeams.add(pair.away);
    }
    for(const id of roundTies)finished.add(id);
  }
  issue(isList(spec.discipline?.clearResidualYellowBefore)&&spec.discipline.clearResidualYellowBefore.every(k=>stages.has(k)),'请检查黄牌结转的阶段边界');
  return [...new Set(issues)];
}
module.exports={validate};
