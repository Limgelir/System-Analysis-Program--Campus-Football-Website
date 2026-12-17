import {officialRoles} from './officialRoles.js'
let staged=null
export function stageGroupText(id,text){staged={id,text}}
export function takeGroupText(id){const text=staged?.id===id?staged.text:'';staged=null;return text}

export const nameKey = value => String(value??'').normalize('NFKC').toLowerCase().replace(/\s+/g,'')
const quote = /['’‘′´＇`]/g
const roleLabels = {
  main:'(?:主裁(?:判员?)?|裁判员)', assistant1:'第一助理(?:裁判员?)?', assistant2:'第二助理(?:裁判员?)?',
  fourth:'第四官员|四官', supervisor:'比赛监督|裁判监督', second:'第二裁判员?', timekeeper:'计时员'
}
const rolePatterns = Object.entries(roleLabels).map(([code,pattern])=>[code,new RegExp('^(?:'+pattern+')\\s*:\\s*(.+)$')])
const isNone = s=>/^(?:无|无牌|无进球|🈚)[。️\s]*$/.test(s)
const normalized = s=>s.replace(quote,"'").normalize('NFKC').replace(/\\$/,'').replace(/\*\*/g,'').trim()

function scoreLine(line) {
  const text=line.replace(/[（]/g,'(').replace(/[）]/g,')')
  const m=text.match(/^(.+?)\s*(\d{1,2})\s*(?:\((\d{1,2})\))?\s*[:：]\s*(\d{1,2})\s*(?:\((\d{1,2})\))?\s*(.+)$/)
  if (!m) return null
  let right=m[6].trim(), shootout=right.match(/\((\d{1,2})\s*[:：-]\s*(\d{1,2})\)/)
  if (shootout) right=right.replace(shootout[0],'').trim()
  const clean=s=>s.replace(/\(?弃权\)?/g,'').trim()
  const forfeit=[m[1],right].map(s=>s.includes('弃权'))
  return {teams:[clean(m[1]),clean(right)],scores:[+m[2],+m[4]],
    penalties:shootout?[+shootout[1],+shootout[2]]:[+(m[3]||0),+(m[5]||0)],forfeit}
}

export function parseGroupReport(raw) {
  const lines=String(raw).split(/\r?\n/).map(normalized).filter(Boolean)
  const out={events:[],officials:{},warnings:[],sections:{},score:null,date:null,order:'',competition:'',time:''}
  let section='', team='', dateNext=false, scoreNext=false
  function eventLine(line) {
    if (isNone(line)) {out.sections[section]='none';return}
    if (/[:：]$/.test(line)) {team=line.slice(0,-1).trim();return}
    if (out.score?.teams.some(n=>nameKey(n)===nameKey(line))) {team=line;return}
    const clean=line.replace(quote,"'").replace(/(\d)'\s*\+\s*(\d)/g,'$1+$2')
    const shirt=clean.match(/^(\d{1,3})\s*号?\s*/)
    const content=shirt?clean.slice(shirt[0].length):clean
    const minutes=[...content.matchAll(/(\d{1,3})(?:\s*\+\s*(\d{1,2}))?\s*(?:'+|分钟)/g)]
    if (!minutes.length && !shirt && !/教练|领队/.test(clean)) {
      out.warnings.push('请人工核对：'+line);return
    }
    const card=section==='cards'
    const name=content.slice(0,minutes[0]?.index??content.length)
      .replace(/\s*(?:\((?:OG|P|PK|F)\)|YC|RC|黄牌|红牌|两黄变红).*$/i,'').trim()
    const cardType=/两黄变红|2YC/i.test(clean)?'second_yellow_red':/\bRC\b|红牌/i.test(clean)?'red':/YC|黄牌/i.test(clean)?'yellow':''
    const goalType=/\bOG\b|乌龙/i.test(clean)?'own_goal':/\bPK?\b|点球/i.test(clean)?'penalty':'normal'
    const reason=(clean.match(/\(([^()]*)\)\s*$/)||[])[1]||''
    for (const minute of (minutes.length?minutes:[null])) {
      out.events.push({kind:section,team,number:shirt?.[1]??'',name,raw:line,minute_base:minute?+minute[1]:null,
        minute_extra:+(minute?.[2]||0),type:card?cardType:goalType,description:card?reason:''})
    }
  }
  for (const line of lines) {
    if (/^比赛报告/.test(line)) continue
    const order=line.match(/^场序\s*([\w-]+)\s*#?\s*(.*)$/i)
    if(order) {if(out.order)throw new Error('请一次粘贴一场、一个版本的群报');out.order=order[1];out.competition=order[2];continue}
    if (/^日期与时间/.test(line)) {dateNext=true;section='';if(!line.replace(/^日期与时间\s*:?/,'').trim())continue}
    if(dateNext){
      const d=line.match(/(?:(\d{4})年)?\s*(\d{1,2})月\s*(\d{1,2})日/), t=line.match(/(\d{1,2}):(\d{2})/)
      if(d){out.date={year:d[1]?+d[1]:null,month:+d[2],day:+d[3]};out.time=t?t[1].padStart(2,'0')+':'+t[2]:'';dateNext=false;continue}
      dateNext=false
    }
    if (/^对阵双方及比分/.test(line)) {
      section='';const rest=line.replace(/^对阵双方及比分\s*:?/,'').trim()
      if(rest)out.score=scoreLine(rest);else scoreNext=true
      continue
    }
    if(scoreNext){out.score=scoreLine(line);scoreNext=false;continue}
    const role=rolePatterns.find(([,re])=>re.test(line))
    if(role){out.officials[role[0]]=line.match(role[1])[1].trim();section='';continue}
    const heading=line.match(/^(进球|纪律处罚)\s*:\s*(.*)$/)
    if(heading){section=heading[1]==='进球'?'goals':'cards';team='';out.sections[section]='provided';if(heading[2])eventLine(heading[2]);continue}
    if(section)eventLine(line)
  }
  return out
}
export function matchDate(parsed,schedule) {
  const [year,month,day]=String(schedule.match_date??'').slice(0,10).split('-').map(Number)
  return parsed.date && parsed.date.month===month && parsed.date.day===day && (!parsed.date.year || parsed.date.year===year)
}
export function teamOrder(parsed,schedule) {
  const names=[schedule.team_a_name_snapshot,schedule.team_b_name_snapshot].map(nameKey)
  const sides=parsed.score?.teams.map(t=>names.indexOf(nameKey(t)))
  return sides?.every(i=>i>=0)&&sides[0]!==sides[1]?sides[0]:null
}
export function competitionMatches(parsed,schedule){
  const title=nameKey(parsed.competition),type=nameKey(schedule.match_type)
  return !title || type.includes(title) || (title==='大联赛' && /校园组.*十一人制/.test(type))
}
export function scoresFor(score,order) {
  const [home,away]=[order,1-order]
  return {home_score:score.scores[home],away_score:score.scores[away],home_penalty_score:score.penalties[home],away_penalty_score:score.penalties[away],
    forfeit_side:score.forfeit.every(Boolean)?'both':score.forfeit[home]?'home':score.forfeit[away]?'away':'none'}
}
export function rosterChoices(rosters,managers={},kind='goals') {
  return Object.entries(rosters).flatMap(([id,players])=>{
    const members=players.map(p=>({key:'p'+p.id,id:p.id,team:+id,name:p.player_name,number:String(p.jersey_number??'')}))
    const m=managers[id]
    if(kind==='cards' && m?.key)members.push({key:'m'+m.key,manager_key:m.key,team:+id,name:m.player_name,number:''})
    return members
  })
}
export function eventRows(parsed,schedule,order,rosters,managers) {
  const ids=[schedule.team_a_id,schedule.team_b_id], teamMap=new Map()
  for(const [i,name] of [schedule.team_a_name_snapshot,schedule.team_b_name_snapshot].entries())teamMap.set(nameKey(name),ids[i])
  parsed.score.teams.forEach((name,i)=>teamMap.set(nameKey(name),ids[i===0?order:1-order]))
  return parsed.events.map(event=>{
    const team=teamMap.get(nameKey(event.team))
    const options=rosterChoices(rosters,managers,event.kind)
    const matches=options.filter(p=>(!event.team||p.team===team) && (!event.name||nameKey(p.name)===nameKey(event.name))
      && (!event.number||p.number===event.number))
    const choice=matches.length===1 && (event.name||event.number)?matches[0].key:''
    return {...event,choice,selected:Boolean(choice && event.type && event.minute_base!=null)}
  })
}
export function buildEvent(row,schedule,options) {
  const p=options.find(p=>p.key===row.choice)
  if (!p || !row.type || row.minute_base==null || row.minute_base==='' || !Number.isInteger(+row.minute_base)||+row.minute_base<0 ||
      !Number.isInteger(+row.minute_extra)||+row.minute_extra<0) return null
  const common={team_player_id:p.id??null,minute_base:+row.minute_base,minute_extra:+row.minute_extra,description:row.description}
  if(row.kind==='cards')return {...common,manager_key:p.manager_key??null,team_id:p.team,card_type:row.type}
  const opposite=p.team===schedule.team_a_id?schedule.team_b_id:schedule.team_a_id
  return {...common,player_team_id:p.team,credited_team_id:row.type==='own_goal'?opposite:p.team,goal_type:row.type}
}
export function eventKey(e) {
  return JSON.stringify([e.team_player_id||e.manager_key,e.team_id||e.credited_team_id,e.card_type||e.goal_type,+e.minute_base,+e.minute_extra||0])
}
export function officialRows(parsed,schedule,candidates) {
  return officialRoles.filter(r=>parsed.officials[r.code]).map(role=>{
    const name=parsed.officials[role.code], current=schedule.officials?.find(a=>a.role===role.code)
    const none=isNone(name), required=role.code==='supervisor'?schedule.supervisor_required:role.code==='fourth'?schedule.fourth_required:false
    const same=none?!current && !required:nameKey(name)===nameKey(current?.name_snapshot)
    const options=candidates.filter(c=>nameKey(c.name)===nameKey(name))
    return {...role,name,current:current?.name_snapshot||'空岗',none,same,options,choice:options.length===1?options[0].selection:'',selected:false}
  })
}

// Blank lines also occur inside a report, for example between goals and cards.
// Only a following report heading/field order opens another record.
export function splitGroupReports(text) {
  const lines=String(text).replace(/\r\n?/g,'\n').split('\n')
  const parts=[]
  let current=[],hasOrder=false
  for(const line of lines){
    const value=normalized(line)
    if(hasOrder && (/^比赛报告\s*$/.test(value) || /^场序\s*[\w-]+\s*#/.test(value))){
      while(current.length && !current.at(-1).trim())current.pop()
      if (/\d{4}年\d{1,2}月\d{1,2}日\s+\d{1,2}:\d{2}/.test(current.at(-1)||'')){
        current.pop()
        // WeChat puts the next sender immediately above their timestamp.
        if(current.length && current.at(-1).trim() && current.at(-2)?.trim()==='') current.pop()
      }
      const previous=current.join('\n').trim()
      if(previous)parts.push(previous)
      current=[];hasOrder=false
    }
    current.push(line)
    if(/^场序/.test(value))hasOrder=true
  }
  if(current.join('\n').trim())parts.push(current.join('\n').trim())
  return parts
}

export function groupForm(detail){
  return {...detail.report,cards:detail.cards,goals:detail.goals}
}
export function groupRosterMaps(detail){
  const entries=detail.match_rosters||[]
  return {rosters:Object.fromEntries(entries.map(r=>[r.team_id,r.players||[]])),managers:Object.fromEntries(entries.map(r=>[r.team_id,r.manager]))}
}
export function batchProposal(parsed,detail){
  const s=detail.schedule, order=teamOrder(parsed,s)
  if(order===null || !matchDate(parsed,s))return {warning:'请核对场次及主客队'}
  if(!competitionMatches(parsed,s))return {warning:'群报赛事名称与网站有差异，请核对后确认'}
  if(s.postponement_status==='pending')return {warning:'延期时间待定，请先补排'}
  if(parsed.time && s.match_time && parsed.time!==String(s.match_time).slice(0,5))return {warning:'开球时间和排期有差异'}
  if(parsed.warnings.length)return {warning:parsed.warnings.join('；')}
  const officials=officialRows(parsed,s,[])
  if(officials.some(r=>!r.same))return {warning:'裁判组有差异，请选择是否调岗'}
  const {rosters,managers}=groupRosterMaps(detail)
  const rows=eventRows(parsed,s,order,rosters,managers)
  if(rows.some(r=>!r.selected))return {warning:'部分人员、时间或事件类型待核对'}
  const data=scoresFor(parsed.score,order)
  for(const kind of ['goals','cards']){
    const events=rows.filter(r=>r.kind===kind).map(r=>buildEvent(r,s,rosterChoices(rosters,managers,kind)))
    const key=e=>eventKey(e)+'/'+String(e.description||'')
    const prior=detail[kind]||[]
    if(parsed.sections[kind] && prior.some(e=>!events.some(newEvent=>key(newEvent)===key(e))))return {warning:'网站已有不同的进球或牌罚，请核对保留或移除'}
    data[kind]=[...prior]
    for(const event of events)if(!data[kind].some(e=>key(e)===key(event)))data[kind].push(event)
  }
  if((data.forfeit_side!=='none' && data.goals.length) || (data.forfeit_side==='none' &&
      [[s.team_a_id,data.home_score],[s.team_b_id,data.away_score]].some(([id,n])=>data.goals.filter(g=>g.credited_team_id===id).length!==n)))
    return {warning:'比分与进球明细需要核对，可单独确认只发布已核实进球'}
  return {body:{schedule_revision:s.schedule_revision,supervisor_revision:detail.sections.supervisor.revision,assignments:{},data},revision:detail.sections.main.revision}
}
