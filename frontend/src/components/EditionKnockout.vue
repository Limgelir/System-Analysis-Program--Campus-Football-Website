<template>
  <section aria-label="淘汰赛排程">
    <h3>按轮生成赛程</h3>
    <p v-if="!view.publishedRounds?.length">请先发布含淘汰赛或附加赛的赛制。</p>
    <template v-else>
      <label>轮次<select v-model="stage" :disabled="saving">
        <option value="">请选择轮次</option>
        <option v-for="s in view.publishedRounds" :key="s.id" :value="s.id">{{s.name}}</option>
      </select></label>
      <button v-if="stage" :disabled="busy" @click="refresh">重新预览</button>
      <p role="status" aria-live="polite">{{notice}}</p>
      <template v-if="plan">
        <aside v-if="plan.downstream?.length"><strong>后续轮次需复核</strong>
          <p v-for="r in plan.downstream" :key="r.field_order">{{r.stage}} · {{r.field_order}} · {{r.reason}}</p>
        </aside>
        <p v-if="dirty">请先保存正在编辑的赛制草稿，再确认排程。</p>
        <p v-if="!plan.editable">当前学期或赛事已关闭排程，仅供核对。</p>
        <article v-for="row in plan.rows" :key="row.key">
          <h4>{{row.field_order}} · {{row.tie}} 第 {{row.leg}} 回合 · {{labels[row.state]}}</h4>
          <p>{{side(row.home)}} vs {{side(row.away)}}</p><p v-if="row.schedule">{{row.schedule}}</p>
          <p v-if="row.reason">{{row.reason}}</p>
          <details v-if="row.evidence.length"><summary>晋级依据</summary><p v-for="source in row.evidence" :key="source">{{source}}</p></details>
          <label v-if="row.needsOrder && row.leg===1">首回合主队
            <select v-model.number="firstHome[row.tie]" @change="refresh"><option :value="undefined">请选择</option>
              <option :value="row.home_id">{{row.home}}</option><option :value="row.away_id">{{row.away}}</option>
            </select>
          </label>
          <template v-if="forms[row.key] && plan.editable && !dirty">
            <label><input type="checkbox" v-model="forms[row.key].selected" :disabled="busy">
              {{row.state==='link'?'关联原场次 #'+row.match_id:'生成此场'}}</label>
            <fieldset v-if="row.state==='create' && forms[row.key].selected" :disabled="busy">
              <div class="row"><label>场序<input maxlength="50" v-model.trim="forms[row.key].field_order"></label>
                <label>比赛日期<input type="date" v-model="forms[row.key].match_date"></label>
                <label>开球时间<input type="time" v-model="forms[row.key].match_time"></label>
                <label>结束时间<input type="time" v-model="forms[row.key].match_end_time"></label></div>
              <VenueFields v-model:venue="forms[row.key].venue" v-model:detail="forms[row.key].venue_detail"/>
              <label><input type="checkbox" v-model="forms[row.key].futsal"> 五人制裁判安排</label>
              <label v-if="!forms[row.key].futsal"><input type="checkbox" v-model="forms[row.key].fourth_required"> 需要第四官员</label>
              <label><input type="checkbox" v-model="forms[row.key].supervisor_required"> 需要比赛监督</label>
            </fieldset>
          </template>
        </article>
        <template v-if="selected.length">
          <p v-if="missing">填写所选新场次的日期和场序即可确认，时间和场地可稍后补。</p>
          <button :disabled="busy||dirty||missing" @click="confirm">确认生成或关联 {{selected.length}} 场</button>
        </template>
      </template>
    </template>
    <dialog ref="errorDialog" @close="error=''"><p>{{error}}</p><button @click="errorDialog.close()">知道了</button></dialog>
  </section>
</template>
<script setup>
import {ref,computed,watch} from 'vue'
import api from '../api/http'
import VenueFields from './VenueFields.vue'
const props=defineProps({view:Object,term:Object,dirty:Boolean}),emit=defineEmits(['saved'])
const stage=ref(''),plan=ref(null),forms=ref({}),firstHome=ref({}),notice=ref(''),error=ref(''),errorDialog=ref(null)
const loading=ref(false),saving=ref(false),busy=computed(()=>loading.value||saving.value)
const labels={create:'待新增',link:'待关联',existing:'已有场次',review:'需要核对',pending:'席位待定'}
const selected=computed(()=>Object.values(forms.value).filter(f=>f.selected))
const missing=computed(()=>selected.value.some(f=>f.create&&(!f.match_date||!f.field_order)))
function side(s){const [type,id]=s.split('.');return type==='win'?id+' 胜者':type==='lose'?id+' 负者':s}
const params=()=>({competition_id:props.term.id,stage_key:stage.value,first_home:{...firstHome.value}})
const url=action=>'/competitions/editions/'+props.view.id+'/knockout/'+action
function fail(e){error.value=e.response?.data?.message||e.message;if(!errorDialog.value?.open)errorDialog.value?.showModal()}
let sequence=0
async function refresh(){
  const seq=++sequence;plan.value=null;forms.value={};loading.value=false
  if(!stage.value)return
  loading.value=true
  try{
    const {data}=await api.post(url('preview'),params())
    if(seq!==sequence)return
    for(const r of data.rows.filter(r=>['create','link'].includes(r.state))){
      forms.value[r.key]={key:r.key,selected:false,create:r.state==='create',field_order:r.field_order,
        match_date:'',match_time:'',match_end_time:'',venue:'',venue_detail:'',futsal:/五人|5人/.test(props.term.league_type),fourth_required:true,supervisor_required:true}
    }
    plan.value=data
  }catch(e){if(seq===sequence)fail(e)}finally{if(seq===sequence)loading.value=false}
}
watch(stage,()=>{firstHome.value={};notice.value='';refresh()})
async function confirm(){
  if(!plan.value||busy.value||missing.value||props.dirty)return
  const items=selected.value.map(({key,field_order,match_date,match_time,match_end_time,venue,venue_detail,futsal,fourth_required,supervisor_required})=>
    ({key,field_order,match_date,match_time,match_end_time,venue,venue_detail,futsal,fourth_required,supervisor_required}))
  if(!window.confirm('确认公开所选 '+items.length+' 场赛程及其阶段关联？'))return
  saving.value=true
  try{
    const {data}=await api.post(url('generate'),{...params(),token:plan.value.token,items})
    notice.value='已新增 '+data.created+' 场，关联 '+data.linked+' 场。公开赛制第 '+data.version+' 版。'
    emit('saved');await refresh()
  }catch(e){fail(e)}finally{saving.value=false}
}
</script>
