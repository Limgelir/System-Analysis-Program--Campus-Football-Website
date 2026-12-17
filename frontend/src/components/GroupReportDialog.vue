<template>
  <dialog ref="dialog" aria-labelledby="group-title" @cancel="cancel" @close="$emit('close')">
    <h2 id="group-title">导入裁判群报</h2>
    <p><strong>{{schedule.field_order}}</strong> · {{String(schedule.match_date).slice(0,10)}} · {{schedule.match_type}} · {{schedule.team_a_name_snapshot}} 对 {{schedule.team_b_name_snapshot}}</p>
    <label for="group-text">一场比赛的群报原文</label>
    <textarea id="group-text" v-model="raw" :disabled="busy" rows="6" maxlength="30000" @input="reset"></textarea>
    <button type="button" :disabled="busy || !raw.trim()" @click="preview">核对群报</button>
    <template v-if="parsed">
      <p>群报 {{parsed.competition}} {{parsed.order}} · {{parsed.date?.month}} 月 {{parsed.date?.day}} 日 {{parsed.time}} · {{parsed.score?.teams.join(' 对 ')}}</p>
      <p v-if="!dated" role="alert">群报比赛日期与网站不符或未提供，请核对原文和所选场次。</p>
      <label v-if="!competitionMatches(parsed,schedule)"><input type="checkbox" v-model="confirmedType">群报赛事与网站名称不同，我已核实属于本场</label>
      <label v-if="parsed.score && knownOrder===null">核实队名后选择原文第一队「{{parsed.score.teams[0]}}」对应的网站球队
        <select v-model="order" @change="prepareRows"><option :value="null">请选择</option><option :value="0">{{schedule.team_a_name_snapshot}}</option><option :value="1">{{schedule.team_b_name_snapshot}}</option></select>
      </label>
      <p v-if="parsed.time && schedule.match_time && parsed.time!==String(schedule.match_time).slice(0,5)">开球时间有差异，网站排期 {{schedule.match_time}}，群报 {{parsed.time}}。</p>
      <template v-if="score && dated">
        <label><input type="checkbox" v-model="useScore" :disabled="admin && !schedule.report?.main_report_started_at && !schedule.completion?.score">采用群报比分（按网站主客顺序）</label>
        <p>当前表单 {{scoreLabel(form)}} → 群报 {{scoreLabel(score)}}</p>
        <p v-if="schedule.completion?.score">已登记手工比分 {{scoreLabel(schedule.completion.score)}}</p>
        <p v-if="score.forfeit_side!=='none' && rows.some(r=>r.kind==='goals')">本场含弃权及实踢进球。弃权赛果按裁定比分发布，射手榜沿用届次榜单里的逐场弃权裁定。</p>
        <h3>裁判组</h3>
        <div v-for="r in officials" :key="r.code" class="line">
          <label><input v-if="!r.same" type="checkbox" v-model="r.selected"> {{r.label}} · 网站 {{r.current}} → 群报 {{r.name}}{{r.same?'（一致）':''}}</label>
          <template v-if="!r.same && !r.none">
            <select v-if="r.options.length" v-model="r.choice"><option value="">选择人员</option><option v-for="p in r.options" :key="p.selection" :value="p.selection">{{p.name}} · {{p.selection}}</option></select>
            <span v-else>未匹配到合资格人员。</span>
            <input v-model="r.lookup" aria-label="按网站登记姓名查找裁判" placeholder="网站登记姓名"><button @click="lookup(r)" :disabled="busy">查找</button>
          </template>
          <span v-if="r.selected && r.code==='main' && !admin">变更主裁后由新主裁接手，本次仅保存调岗。</span>
        </div>
        <label v-if="officials.some(r=>r.selected)"><input type="checkbox" v-model="distinct">选派中如有同名记录，我已核实为不同人员</label>
        <template v-for="kind in ['goals','cards']" :key="kind">
          <h3>{{kind==='goals'?'进球':'纪律处罚'}}</h3>
          <p v-if="!parsed.sections[kind]">群报未提供</p><p v-else-if="parsed.sections[kind]==='none'">群报明确填写「无」</p>
          <div v-for="r in rows.filter(e=>e.kind===kind)" :key="r.index" class="line">
            <label><input type="checkbox" v-model="r.selected" :disabled="!valueFor(r) || duplicate(r)"> {{r.team}} {{r.raw}} <strong v-if="duplicate(r)">已有相同记录</strong></label>
            <select v-model="r.choice" aria-label="本场球员或领队"><option value="">待核对人员</option><option v-for="p in choices[kind]" :key="p.key" :value="p.key">{{teamName(p.team)}} · {{p.number}} {{p.name}}</option></select>
            <select v-model="r.type" aria-label="事件类型"><option value="">待核对类型</option><option v-for="t in types[kind]" :key="t[0]" :value="t[0]">{{t[1]}}</option></select>
            <label>分钟 <input type="number" v-model.number="r.minute_base" min="0"></label><label>补时 <input type="number" v-model.number="r.minute_extra" min="0"></label>
          </div>
          <div v-for="(e,i) in existing[kind]" :key="i" class="line">
            网站已有 {{describe(e,kind)}} <label><input type="checkbox" v-model="remove[kind]" :value="i">确认移除这条记录</label>
          </div>
        </template>
        <p v-for="w in parsed.warnings" :key="w">{{w}}</p>
        <p v-if="admin">发布后比分和已核实进球公开。已交报告直接修订，退回报告恢复已交，首次待交报告仍须主裁提交。</p>
        <p v-else>确认后，勾选的调岗立即保存。比分和事件填入本页，照片由你选传，报告须手动提交。</p>
        <p v-if="schedule.postponement_status==='pending'">延期日期待定，请先补排。</p>
        <button type="button" :disabled="busy || schedule.postponement_status==='pending' || (!competitionMatches(parsed,schedule) && !confirmedType)" @click="confirm">{{busy?'处理中…':staging?'加入待导入清单':admin?'确认修改并发布赛果':'确认填入及调整岗位'}}</button>
      </template>
    </template>
    <p v-if="error" role="alert">{{error}}</p>
    <button type="button" :disabled="busy" @click="dialog.close()">关闭</button>
  </dialog>
</template>
<script setup>
import {computed,ref,onMounted} from 'vue'
import {reportAPI} from '../api/index.js'
import {parseGroupReport,matchDate,teamOrder,scoresFor,eventRows,rosterChoices,buildEvent,eventKey,officialRows,competitionMatches} from '../utils/groupReport.js'
const props=defineProps({schedule:Object,form:Object,rosters:Object,managers:Object,admin:Boolean,staging:Boolean,sections:Object,initialText:String})
const emit=defineEmits(['close','applied','published','transferred','staged'])
const dialog=ref(null),raw=ref(props.initialText||''),busy=ref(false),error=ref(''),parsed=ref(null),order=ref(null),confirmedType=ref(false)
const rows=ref([]),officials=ref([]),remove=ref({goals:[],cards:[]}),useScore=ref(true),versions=ref(null),distinct=ref(false)
const types={goals:[['normal','普通进球'],['own_goal','乌龙球'],['penalty','比赛内点球']],cards:[['yellow','黄牌'],['red','红牌'],['second_yellow_red','两黄变红']]}
const knownOrder=computed(()=>parsed.value?teamOrder(parsed.value,props.schedule):null)
const dated=computed(()=>parsed.value && matchDate(parsed.value,props.schedule))
const score=computed(()=>parsed.value?.score && order.value!==null?scoresFor(parsed.value.score,order.value):null)
const choices=computed(()=>Object.fromEntries(['goals','cards'].map(k=>[k,rosterChoices(props.rosters,props.managers,k)])))
const existing=computed(()=>({goals:props.form.goals.filter(g=>g.team_player_id || g.minute_base || g.minute_extra || g.description || g.goal_type!=='normal'),cards:props.form.cards}))
function teamName(id){return id===props.schedule.team_a_id?props.schedule.team_a_name_snapshot:props.schedule.team_b_name_snapshot}
function scoreLabel(s){
  const pens=s.home_penalty_score||s.away_penalty_score?'，点球 '+s.home_penalty_score+'–'+s.away_penalty_score:''
  return s.home_score+'–'+s.away_score+pens+({home:'，主队弃权',away:'，客队弃权',both:'，双方弃权'}[s.forfeit_side]||'')
}
function valueFor(r){return buildEvent(r,props.schedule,choices.value[r.kind])}
function duplicate(r){const e=valueFor(r);return e && existing.value[r.kind].some((g,i)=>!remove.value[r.kind].includes(i)&&eventKey(g)===eventKey(e)&&String(g.description||'')===String(e.description||''))}
function describe(e,kind){
  const person=choices.value[kind].find(p=>e.team_player_id?p.id===e.team_player_id:p.manager_key===e.manager_key)
  const type=types[kind].find(t=>t[0]===(e.goal_type||e.card_type))?.[1]||''
  return [teamName(e.team_id||e.player_team_id),person?.name||e.player_name||'待补人员',e.minute_base+(e.minute_extra?'+'+e.minute_extra:'')+'′',type,e.description].filter(Boolean).join(' · ')
}
function reset(){parsed.value=null;rows.value=[];officials.value=[];error.value='';order.value=null;remove.value={goals:[],cards:[]};useScore.value=true;distinct.value=false;confirmedType.value=false}
function prepareRows(){
  rows.value=order.value===null?[]:eventRows(parsed.value,props.schedule,order.value,props.rosters,props.managers)
    .map((r,index)=>({...r,index,selected:r.selected && !(r.kind==='goals' && score.value.forfeit_side!=='none')}))
}
async function preview(){
  reset();busy.value=true
  try{
    const p=parseGroupReport(raw.value)
    if(!p.score)throw new Error('未识别到对阵及比分，请核对原文。')
    const names=[...new Set(Object.values(p.officials))].filter(n=>n!=='无')
    const matches=names.length?(await reportAPI.groupOfficials(props.schedule.id,names)).data:[]
    parsed.value=p;order.value=teamOrder(p,props.schedule);prepareRows()
    officials.value=officialRows(p,props.schedule,matches)
    versions.value={schedule_revision:props.schedule.schedule_revision,supervisor_revision:props.sections.supervisor.revision,main:props.sections.main.revision}
  }catch(e){error.value=e.response?.data?.message||e.message}finally{busy.value=false}
}
async function lookup(r){
  if(!r.lookup?.trim())return
  busy.value=true
  try{r.options=(await reportAPI.groupOfficials(props.schedule.id,[r.lookup.trim()])).data;r.choice=r.options.length===1?r.options[0].selection:''}
  catch(e){error.value=e.response?.data?.message||e.message}finally{busy.value=false}
}
async function confirm(){
  if(busy.value || !dated.value || !score.value)return
  busy.value=true;error.value=''
  try{
    const {main,...base}=versions.value
    const assignments={}
    for(const r of officials.value.filter(r=>r.selected && !r.same)){
      if(!r.none && !r.choice)throw new Error('请先核对'+r.label+'的人选，或取消勾选该岗位。')
      assignments[r.field]=r.none?null:r.choice
      if(r.code==='supervisor')assignments.supervisor_required=!r.none
      if(r.code==='fourth')assignments.fourth_required=!r.none
    }
    if(distinct.value && Object.keys(assignments).length)assignments.confirm_distinct_people=true
    if (!props.admin && assignments.main_referee_id!==undefined) {
      const result=await reportAPI.correctGroupOfficials(props.schedule.id,{...base,assignments},main)
      if(result.data.transferred){emit('transferred');return}
      emit('applied',null,result.data.detail);return
    }
    const data=Object.fromEntries(Object.keys(score.value).map(k=>[k,useScore.value?score.value[k]:props.form[k]]))
    for(const kind of ['goals','cards']){
      data[kind]=existing.value[kind].filter((_,i)=>!remove.value[kind].includes(i))
      for(const r of rows.value.filter(r=>r.kind===kind&&r.selected)){
        const e=valueFor(r)
        if(!e)throw new Error('请核对选中的记录：'+r.raw)
        const prior=data[kind].find(g=>eventKey(e)===eventKey(g))
        if(prior && String(prior.description||'')!==String(e.description||''))throw new Error('该事件说明不同，请明确勾选移除旧记录后再采用群报。')
        if(!prior)data[kind].push(e)
      }
    }
    for(const [field,id] of [['home_score',props.schedule.team_a_id],['away_score',props.schedule.team_b_id]]){
      if(data.goals.filter(g=>g.credited_team_id===id).length>data[field])throw new Error(teamName(id)+'的进球记录超过比分，请核对新旧记录。')
    }
    if(data.forfeit_side!=='none' && data.goals.length)throw new Error('弃权场次的实踢进球需单独裁定，请取消或移除本次赛果中的进球。')
    const body={...base,assignments,data}
    if(props.staging)emit('staged',{body,revision:main})
    else if(props.admin){const result=await reportAPI.importGroup(props.schedule.id,body,main);emit('published',result.data)}
    else{
      let latest=null
      if(Object.keys(assignments).length)latest=(await reportAPI.correctGroupOfficials(props.schedule.id,{...base,assignments},main)).data.detail
      else {
        const snapshot=(await reportAPI.getScheduleReport(props.schedule.id)).data
        if(snapshot.sections.main.revision!==main || snapshot.schedule.schedule_revision!==base.schedule_revision || !snapshot.viewer_permissions.can_edit_main)
          throw new Error('场次或报告已更新，请保留原文，重新打开最新报告后核对。')
      }
      emit('applied',data,latest)
    }
  }catch(e){error.value=e.response?.data?.message||e.message}finally{busy.value=false}
}
function cancel(e){if(busy.value)e.preventDefault()}
onMounted(()=>{dialog.value.showModal();if(raw.value)preview()})
</script>
<style scoped>
dialog{width:min(760px,94vw);max-height:88vh;overflow:auto;border:1px solid #c7d3df;border-radius:12px;padding:20px}
dialog::backdrop{background:#18283988}textarea{display:block;width:100%;box-sizing:border-box;margin:6px 0 12px}button,select,input{width:auto;margin:4px;padding:6px}input[type=number]{width:4em}.line{border-top:1px solid #ddd;padding:8px 0}.line>label:first-child{display:block}[role=alert]{color:#a12323}
</style>
