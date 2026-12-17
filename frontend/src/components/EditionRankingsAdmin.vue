<template><section>
<p v-if="error" role="alert">{{ error }} <button @click="load">重新读取</button></p>
<p v-if="!data && !error">正在读取榜单…</p>
<template v-if="data?.version">
<fieldset :disabled="busy"><legend>球员端榜单</legend>
<p>当前展示：{{ publishedLabels || '全部隐藏' }}</p>
<div class="switches"><label v-for="(name,k) in labels" :key="k"><input type="checkbox" v-model="flags[k]" @change="discardPreview"> {{name}}</label></div>
<button type="button" @click="previewSelection">预览球员端</button></fieldset>
<p v-if="notice" role="status">{{ notice }}</p>
<section v-if="preview" aria-label="球员端预览" class="preview">
<h3>球员端预览</h3>
<EditionRankings v-if="Object.keys(preview.boards).length" :title="preview.title" :data="preview"/>
<p v-else>发布后，球员端将隐藏本届全部榜单。</p>
<div class="actions"><button type="button" :disabled="busy||!changed" @click="publish">发布到球员端</button>
<button type="button" class="secondary" :disabled="busy" @click="discardPreview">返回核对</button></div>
</section>
<template v-else><h3>管理员核对</h3><EditionRankings :title="data.title" :data="data" admin-preview/></template>
<h3>晋级核对</h3><p v-if="!data.qualification.length">本届当前没有需要核对的晋级席位。</p>
<article v-for="q in data.qualification" :key="q.stage"><strong>{{ q.stage }} · {{ q.status }}</strong><p>直接及跨组出线试算（{{q.teams.length}} 队）　{{q.teams.join('、')||'待核'}}</p>
<p v-for="slot in q.playoff" :key="slot">附加赛 · {{slot}}</p><p v-if="q.seeding">{{q.seeding}}</p>
<p v-if="q.differences.length">与签表不同的球队　{{q.differences.join('、')}}</p></article>
<details><summary>逐场核对与统计裁定（{{data.audit.length}} 场）</summary>
<label>筛选场次<input v-model.trim="query" placeholder="场序、球队或待核事项"></label>
<table><thead><tr><th>场次</th><th>赛果来源</th><th>计入榜单</th><th>统计裁定</th></tr></thead><tbody>
<tr v-for="m in matches" :key="m.id"><td>{{m.field_order}} · {{m.home}} / {{m.away}}</td><td>{{m.source}}{{m.version?' v'+m.version:''}}<div>{{m.issues.join('、')}}</div></td><td>{{m.included.map(k=>labels[k]).join('、')||'—'}}</td>
<td><button @click="edit(m)" :disabled="busy">{{ rulingNames[m.ruling] }}</button></td></tr></tbody></table></details>
<fieldset v-if="editing" :disabled="busy"><legend>{{editing.field_order}} · 统计裁定</legend>
<label>场次处理<select v-model="kind"><option v-for="(name,k) in rulingNames" :value="k">{{name}}</option></select></label>
<template v-if="canDecideGoals"><label>实踢进球是否计入射手榜<select v-model="policy"><option value="review">待裁定，暂不计入</option><option value="exclude">本场不计个人进球</option><option value="retain">保留指定正式报告中的实踢进球</option></select></label>
<template v-if="policy==='retain'"><label>实踢进球来源<select v-model="source" :disabled="readingSources"><option value="">请选择正式版本</option><option v-for="o in sources" :key="o.key" :value="o.key">v{{o.version}} · {{o.home}}–{{o.away}} · {{o.goals}} 条进球明细</option></select></label>
<p v-if="!readingSources&&!sources.length">尚无可选的正式进球明细。</p><RouterLink :to="'/admin-schedule/'+editing.id+'/report'">查看本场报告</RouterLink></template></template>
<label v-if="needsBasis">裁定依据<input maxlength="500" v-model.trim="reason"></label>
<button @click="saveRuling" :disabled="(needsBasis&&!reason)||(canDecideGoals&&policy==='retain'&&(readingSources||!sources.some(o=>o.key===source)))">保存场次裁定</button> <button @click="editing=null">取消</button></fieldset>
</template><p v-else-if="data">先发布本届赛制，再按已发布分组和场次试算榜单。</p></section></template>
<script setup>
import {ref,computed,watch} from 'vue'
import EditionRankings from '../../../shared-ui/EditionRankings.vue'
import api from '../api/http'
const props=defineProps({editionId:{type:Number,required:true}}),emit=defineEmits(['revision'])
const labels={standings:'积分榜',scorers:'射手榜',cleanSheets:'球队零封榜'}
const rulingNames={played:'按原赛果',awarded:'行政判胜',void:'取消成绩'}
const data=ref(null),flags=ref({}),error=ref(''),busy=ref(false),notice=ref(''),query=ref(''),editing=ref(null),kind=ref('played'),reason=ref('')
const preview=ref(null)
const policy=ref('review'),source=ref(''),sources=ref([]),readingSources=ref(false)
const canDecideGoals=computed(()=>editing.value && kind.value!=='void'&&editing.value.forfeit!=='both'&&(kind.value==='awarded'||['home','away'].includes(editing.value.forfeit)))
const needsBasis=computed(()=>kind.value!=='played'||canDecideGoals.value&&policy.value!=='review')
const changed=computed(()=>Object.keys(labels).some(k=>flags.value[k]!==data.value?.visible[k]))
const publishedLabels=computed(()=>Object.keys(labels).filter(k=>data.value?.visible[k]).map(k=>labels[k]).join('、'))
const matches=computed(()=>(data.value?.audit||[]).filter(m=>[m.field_order,m.home,m.away,...m.issues].join(' ').includes(query.value)))
const url=()=>'/competitions/editions/'+props.editionId+'/rankings'
let sequence=0
function discardPreview(){preview.value=null;notice.value=''}
async function perform(request,onSuccess){
  const job=++sequence;busy.value=true;error.value=notice.value=''
  try{const r=(await request()).data;if(job===sequence)onSuccess(r)}
  catch(e){if(job===sequence){preview.value=null;error.value=e.response?.data?.message||e.message}}
  finally{if(job===sequence)busy.value=false}
}
function acceptData(r,message){
  const previous=data.value?.revision
  data.value=r;editing.value=null;discardPreview();notice.value=message
  if(r.revision===previous+1)emit('revision',previous,r.revision)
}
function load(){
  data.value=null;editing.value=null;query.value='';discardPreview()
  return perform(()=>api.get(url()),r=>{acceptData(r,'');flags.value={...r.visible}})
}
function previewSelection(){
  return perform(()=>api.post(url()+'/preview',{visible:{...flags.value},revision:data.value.revision}),r=>{preview.value=r})
}
function publish(){
  if(!preview.value||busy.value)return
  const body={visible:preview.value.visible,preview_token:preview.value.preview_token,revision:data.value.revision}
  return perform(()=>api.put(url(),body),r=>{acceptData(r,'已发布到球员端');flags.value={...r.visible}})
}
function edit(m){editing.value=m;kind.value=m.ruling;reason.value=m.basis;policy.value=m.scorerPolicy;source.value=m.scorerSource}
watch([editing,policy,canDecideGoals],async([m,p,allowed],previous,onCleanup)=>{
  let current=true;onCleanup(()=>current=false);sources.value=[];readingSources.value=false
  if(!m||p!=='retain'||!allowed)return
  readingSources.value=true
  try{const r=await api.get(url()+'/'+m.id+'/scorer-sources');if(current)sources.value=r.data}
  catch(e){if(current)error.value=e.response?.data?.message||'读取正式版本失败'}
  finally{if(current)readingSources.value=false}
})
function saveRuling(){return perform(()=>api.put(url()+'/ruling',{revision:data.value.revision,schedule_id:editing.value.id,kind:kind.value,reason:reason.value,scorerPolicy:canDecideGoals.value?policy.value:'review',scorerSource:source.value}),r=>acceptData(r,'已重新试算'))}
watch(()=>props.editionId,load,{immediate:true})
</script>
<style scoped>.switches,.actions{display:flex;gap:1rem;flex-wrap:wrap}.switches{margin:.75rem 0 1rem}.preview{padding:1rem;margin:1rem 0;border:1px solid #cbdced;border-radius:10px;background:#f6f9fd}.preview h3{margin-top:0;color:#123b6d}.actions .secondary{background:white;color:#1e5ca8;border:1px solid #c4d6ea}details{overflow:auto}summary{cursor:pointer;font-weight:600}td{font-size:.9rem} [role=status]{color:var(--primary,#1e5ca8)}</style>
