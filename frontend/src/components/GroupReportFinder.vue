<template>
  <button type="button" class="btn-secondary" @click="dialog.showModal()">粘贴群报找比赛 / 批量导入</button>
  <dialog ref="dialog" aria-labelledby="find-group-title" @cancel="e=>{if(busy)e.preventDefault()}">
    <h3 id="find-group-title">按群报查找本赛季比赛</h3>
    <label for="bulk-text">群报原文（多场之间空一行）</label>
    <textarea id="bulk-text" v-model="raw" :disabled="busy" aria-label="群报原文" rows="7" @input="reset"></textarea>
    <button type="button" :disabled="busy||!raw.trim()" @click="find">查找比赛</button>
    <p v-if="error" role="alert">{{error}}</p>
    <button v-for="s in items" :key="s.id" type="button" @click="open(s)">{{label(s)}}</button>
    <template v-if="batch.length">
      <p aria-live="polite">{{busy?progress:'共 '+batch.length+' 份群报，已选 '+selected.length+' 场，已成功 '+batch.filter(r=>r.done).length+' 场。'}}</p>
      <article v-for="(r,i) in batch" :key="i">
        <strong>群报 {{r.parsed?.order||i+1}} · {{r.parsed?.score?.teams.join(' 对 ')||'未识别对阵'}}</strong>
        <span v-if="r.done"> · 已成功发布</span>
        <template v-else>
          <label v-if="r.matches.length">网站场次
            <select v-model="r.id" :disabled="busy" @change="prepare(r)"><option :value="null">请选择</option>
              <option v-for="s in r.matches" :key="s.id" :value="s.id">{{label(s)}}</option></select>
          </label>
          <p v-if="r.warning">{{r.warning}}</p>
          <template v-if="r.plan">
            <p>网站 {{scoreText(r.detail.report)}} → 发布 {{scoreText(r.plan.body.data)}} · 进球 {{r.plan.body.data.goals.length}} 条 · 牌罚 {{r.plan.body.data.cards.length}} 条 · {{r.detail.report.main_report_status==='draft'?'主裁仍待提交':'主裁报告已交'}}</p>
            <details><summary>查看将发布的明细</summary>
              <ul><li v-for="(event,j) in [...r.plan.body.data.goals,...r.plan.body.data.cards]" :key="j">{{eventLabel(r,event)}}</li>
                <li v-for="(v,k) in r.plan.body.assignments" :key="k">{{assignmentLabel(r,k,v)}}</li></ul>
            </details>
            <label><input type="checkbox" v-model="r.checked" :disabled="busy">选择本场</label>
          </template>
          <button v-if="r.id" :disabled="busy||r.loading" @click="review(r)">逐项核对</button>
        </template>
        <details><summary>群报原文</summary><pre>{{r.raw}}</pre></details>
      </article>
      <button :disabled="busy||!selected.length||batch.some(r=>r.loading)" @click="publish">确认导入选中的 {{selected.length}} 场并发布</button>
    </template>
    <button type="button" :disabled="busy" @click="dialog.close()">关闭</button>
  </dialog>
  <GroupReportDialog v-if="editing?.detail" :key="editing.id" admin staging :schedule="editing.detail.schedule"
    :form="groupForm(editing.detail)" :sections="editing.detail.sections" v-bind="groupRosterMaps(editing.detail)"
    :initial-text="editing.raw" @close="editing=null" @staged="stage" />
</template>
<script setup>
import {ref,computed} from 'vue'
import {useRouter} from 'vue-router'
import {reportAPI,scheduleAPI} from '../api/index.js'
import {officialRoles} from '../utils/officialRoles.js'
import GroupReportDialog from './GroupReportDialog.vue'
import {parseGroupReport,splitGroupReports,matchDate,teamOrder,stageGroupText,batchProposal,groupForm,groupRosterMaps} from '../utils/groupReport.js'
const props=defineProps({seasonId:Number}),router=useRouter()
const dialog=ref(null),raw=ref(''),items=ref([]),batch=ref([]),editing=ref(null),error=ref(''),busy=ref(false),progress=ref('')
const selected=computed(()=>batch.value.filter(r=>r.checked&&r.plan&&!r.done))
function reset(){items.value=[];batch.value=[];error.value=''}
function label(s){return s.field_order+' · '+s.match_type+' · '+String(s.match_date||'').slice(0,10)+' '+(s.match_time||'')+' · '+s.team_a_name_snapshot+' 对 '+s.team_b_name_snapshot}
function scoreText(s){return s.home_score+'–'+s.away_score+(s.home_penalty_score||s.away_penalty_score?'（点球 '+s.home_penalty_score+'–'+s.away_penalty_score+'）':'')+({home:' 主队弃权',away:' 客队弃权',both:' 双方弃权'}[s.forfeit_side]||'')}
function eventLabel(r,e){
  const roster=r.detail.match_rosters?.find(t=>t.team_id===(e.team_id||e.player_team_id))
  const name=e.player_name||roster?.players.find(p=>p.id===e.team_player_id)?.player_name||roster?.manager?.player_name
  return (name||'未匹配人员')+' '+e.minute_base+(e.minute_extra?'+'+e.minute_extra:'')+'′ '+({normal:'进球',own_goal:'乌龙球',penalty:'点球',yellow:'黄牌',red:'红牌',second_yellow_red:'两黄变红'}[e.goal_type||e.card_type])+' '+(e.description||'')
}
function assignmentLabel(r,k,v){
  const role=officialRoles.find(it=>it.field===k)
  return role?role.label+' → '+(r.parsed.officials[role.code]||v):({fourth_required:'第四官员岗位',supervisor_required:'监督岗位',confirm_distinct_people:'同名身份已核实'}[k]||k)+' '+(v?'启用':'取消')
}
function candidates(p,rows){
  const date=rows.filter(s=>matchDate(p,s)),teams=date.filter(s=>teamOrder(p,s)!==null)
  const type=teams.filter(s=>p.competition && s.match_type.includes(p.competition))
  const compatible=type.length?type:teams
  const timed=compatible.filter(s=>p.time && String(s.match_time).slice(0,5)===p.time)
  const exact=timed.length?timed:compatible
  return {items:teams.length?teams:date,exact}
}
async function find(){
  reset();busy.value=true;progress.value='正在按日期和对阵核对…'
  try{
    const groups=splitGroupReports(raw.value)
    const entries=groups.map(raw=>{
      let parsed=null,warning=''
      try{parsed=parseGroupReport(raw);if(!parsed.date||!parsed.score)warning='请提供比赛日期与对阵比分'}catch(e){warning=e.message}
      return {raw,parsed,warning,matches:[],id:null,detail:null,plan:null,checked:false,done:false,loading:false}
    })
    if(!entries.length)throw new Error('请先粘贴群报。')
    const rows=[]
    for(let page=1;;page++){
      const res=await scheduleAPI.getAll({season_id:props.seasonId,page_size:100,page})
      rows.push(...scheduleAPI.normalizeListResponse(res.data))
      if(page>=(res.meta?.pagination?.total_pages||1))break
    }
    for(const r of entries){
      if(r.warning)continue
      const matched=candidates(r.parsed,rows)
      r.matches=matched.items
      if(!r.matches.length)r.warning='本赛季没有找到该比赛日的场次'
      if(matched.exact.length===1)r.id=matched.exact[0].id
    }
    if(entries.length===1){items.value=entries[0].matches;error.value=entries[0].warning;return}
    batch.value=entries
    // Limit parallel roster/detail requests on the local server.
    for(let i=0;i<entries.length;i+=4)await Promise.all(batch.value.slice(i,i+4).filter(r=>r.id).map(prepare))
    const repetitions=new Set(batch.value.filter(r=>r.id&&batch.value.filter(other=>other.id===r.id).length>1).map(r=>r.id))
    for(const r of batch.value)if(repetitions.has(r.id)){r.checked=false;r.warning='同一场有多个版本，请只选一份'}
  }catch(e){error.value=e.response?.data?.message||e.message}finally{busy.value=false}
}
async function prepare(r){
  const id=r.id,sequence=(r.sequence||0)+1;r.sequence=sequence;r.plan=null;r.detail=null;r.checked=false;r.warning=''
  if(!id){r.loading=false;return}
  r.loading=true
  try{
    const d=(await reportAPI.getScheduleReport(id)).data
    if(r.sequence!==sequence)return
    r.detail=d
    const proposal=batchProposal(r.parsed,d)
    if(proposal.warning)r.warning=proposal.warning
    else{r.plan=proposal;r.checked=true}
  }catch(e){if(r.sequence===sequence)r.warning=e.response?.data?.message||e.message}finally{if(r.sequence===sequence)r.loading=false}
}
async function review(r){await prepare(r);r.checked=false;if(r.detail)editing.value=r}
function stage(plan){editing.value.plan=plan;editing.value.checked=true;editing.value.warning='已逐项核对';editing.value=null}
async function publish(){
  const targets=[...selected.value],ids=new Set(targets.map(r=>r.id))
  error.value=''
  if(ids.size!==targets.length || batch.value.some(r=>r.done&&ids.has(r.id))){error.value='同一场比赛只能选一份群报，请核对重复版本。';return}
  busy.value=true
  try{
    for(const [i,r] of targets.entries()){
      progress.value='正在处理 '+(i+1)+' / '+targets.length
      try{
        await reportAPI.importGroup(r.id,r.plan.body,r.plan.revision)
        r.done=true;r.checked=false;r.warning=''
      }catch(e){
        r.plan=null;r.checked=false;r.warning=(e.response?.data?.message||'未收到服务器确认')+'。请逐项核对最新记录。'
      }
    }
  }finally{busy.value=false}
}
function open(s){stageGroupText(s.id,raw.value);dialog.value.close();router.push('/admin-schedule/'+s.id+'/report')}
</script>
<style scoped>
dialog{width:min(730px,92vw);max-height:85vh;overflow:auto;border:1px solid #b6c7d8;border-radius:12px;padding:20px}dialog::backdrop{background:#18283988}
textarea,select{max-width:100%;box-sizing:border-box}textarea{width:100%}dialog button{display:block;width:auto;margin:8px 0}
article{border-top:1px solid #cbd5df;padding:12px 0}article>label{display:block}input[type=checkbox]{width:auto}pre{white-space:pre-wrap;overflow-wrap:anywhere}
</style>
