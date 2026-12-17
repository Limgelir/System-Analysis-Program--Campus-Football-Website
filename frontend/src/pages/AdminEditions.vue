<template><main class="edition"><RouterLink to="/admin-dashboard">返回管理员工作台</RouterLink><h1>赛事届次与赛制</h1>
<p v-if="error" role="alert">{{error}}</p><p v-if="notice" role="status">{{notice}}</p>
<fieldset :disabled="busy"><legend>学期赛事</legend><label>选择赛事<select v-model="selected" :disabled="dirty"><option :value="null">请选择</option><option v-for="t in options.terms" :value="t.id">{{t.season_name}} · {{t.league_type}}</option></select></label>
<template v-if="term"><div class="row"><label>实际进度<select v-model="status"><option value="unverified">待核实</option><option value="ongoing">在赛</option><option value="ended">已结束</option></select></label><label>确认依据<input v-model.trim="basis" maxlength="500"></label><button :disabled="!basis" @click="mark">保存赛事进度</button></div>
<template v-if="!term.edition_id"><div class="row"><label>新届次名称<input v-model.trim="title" maxlength="100"></label><label>起始模板<select v-model="template"><option v-for="[id,name] in options.templates" :value="id">{{name}}</option><option v-for="e in options.editions.filter(e=>e.published_version)" :value="'edition:'+e.id">沿用 {{e.title}} 第 {{e.published_version}} 版</option></select></label><button :disabled="!title" @click="create">建立届次</button></div>
<div v-if="options.editions.length" class="row"><label>延续哪一届<select v-model="extendId"><option :value="null">请选择</option><option v-for="e in options.editions" :value="e.id">{{e.title}}</option></select></label><button :disabled="!extendId" @click="extend">确认将本学期赛事加入该届</button></div></template></template></fieldset>
<section v-if="view"><h2>{{view.title}}</h2><p>{{view.terms.map(t=>t.season_name+' · '+t.league_type).join(' / ')}} · {{view.published_version?'已发布第 '+view.published_version+' 版':'尚未发布'}}</p>
<nav><button v-for="t in tabs" :aria-pressed="tab===t" @click="tab=t">{{t}}</button></nav>
<EditionRankingsAdmin v-if="tab==='榜单与晋级'" :key="view.id" :edition-id="view.id" @revision="updateRevision"/>
<EditionKnockout v-if="tab==='淘汰赛排程'" :key="selected" :view="view" :term="term" :dirty="dirty" @saved="reloadEdition"/>
<fieldset :disabled="busy" v-if="tab==='球队对应'"><legend>本届参赛队</legend><p>春季报名完成后，选择对应的本届球队。改名的球队也可对应；退出的球队保留原学期记录。</p>
<div class="row" v-for="t in view.teams" :key="t.id"><strong>{{view.terms.find(s=>s.season_id===t.season_id)?.season_name}} · {{t.team_name}}</strong>
<label>本届球队<select v-model="teamMap[t.id]"><option :value="null">待核实</option><option :value="t.id">作为本届独立球队</option><option v-for="a in identities.filter(a=>a.identity_team_id!==t.id)" :value="a.identity_team_id">{{a.team_name}}（#{{a.identity_team_id}}）</option></select></label>
<button :disabled="!teamMap[t.id]||t.identity_team_id===teamMap[t.id]" @click="change('team',{team_id:t.id,identity_team_id:teamMap[t.id]})">确认球队对应</button></div></fieldset>
<fieldset v-if="tab==='赛制草稿'" :disabled="busy"><EditionFormatEditor :spec="spec" :identities="identities"/><button @click="save">保存赛制草稿</button></fieldset>
<fieldset v-if="tab==='已有场次'" :disabled="busy"><legend>标记已有赛程</legend><p>勾选同阶段、同组的场次一起登记；已有签表可以逐场指定对阵和回合。</p>
<div class="row"><label>阶段<select v-model="stageKey"><option value="">取消标记</option><option v-for="s in view.draft.stages" :value="s.id">{{s.name}}</option></select></label>
<label v-if="stage?.groups.length">小组<select v-model="groupKey"><option value="">仅登记阶段</option><option v-for="g in stage.groups" :value="g.id">{{g.name}}</option></select></label>
<label v-if="stage?.ties.length">签表对阵<select v-model="tieKey"><option value="">仅登记阶段</option><option v-for="t in stage.ties" :value="t.id">{{t.id}}</option></select></label>
<label v-if="tieKey">回合<select v-model.number="leg"><option v-for="n in stage.legs" :value="n">第 {{n}} 回合</option></select></label><button :disabled="!checked.length" @click="tag">保存所选 {{checked.length}} 场</button></div>
<table><thead><tr><th>选择</th><th>场序</th><th>对阵</th><th>阶段与组别</th></tr></thead><tbody><tr v-for="m in view.matches"><td><input type="checkbox" v-model="checked" :value="m.id" :aria-label="'选择 '+m.field_order"></td><td>{{m.field_order}}</td><td>{{m.home}} vs {{m.away}}</td><td>{{view.draft.stages.find(s=>s.id===m.stage_key)?.name||'待标记'}} {{m.group_key}} {{m.tie_key}} {{m.leg}}</td></tr></tbody></table></fieldset>
<section v-if="tab==='预览与发布'"><h3>阶段、席位与场序预览</h3><p v-if="dirty">请先保存赛制草稿，以下预览来自上次保存。</p>
<article v-for="s in view.draft.stages"><strong>{{s.name}}</strong><p v-for="g in s.groups">{{g.name}} · {{g.size}} 队 · {{g.cycles}} 循环 · {{g.qualify}} 队直接出线 · {{g.size*(g.size-1)*g.cycles/2}} 场 · 下一可用场序 {{nextOrder(g.numbering||s.numbering||view.draft.numbering)}}</p>
<p v-if="s.ties.length">每组对阵 {{s.legs}} 回合 · 下一可用场序 {{nextOrder(s.numbering||view.draft.numbering)}} · {{s.ties.map(t=>t.id+'（'+t.home+' / '+t.away+'）').join('、')}}</p></article>
<p>本届 {{view.matches.length}} 场，已标记 {{view.matches.filter(m=>m.stage_key).length}} 场。发布后，访客和球员会看到此版赛制以及已确认的分组、签表。</p>
<div v-if="view.published_version"><h3>相较现行版本的变更</h3><p v-if="!view.changes.length">本次预览与现行版本一致。</p><ul v-else><li v-for="change in view.changes">{{change}}</li></ul></div>
<ul v-if="view.issues.length"><li v-for="issue in view.issues">{{issue}}</li></ul><form @submit.prevent="publish"><label>发布依据及影响范围<input required maxlength="500" v-model.trim="reason"></label><button :disabled="busy||dirty||view.issues.length>0||!reason">正式发布赛制</button></form>
<details v-if="view.versions.length"><summary>已发布版本</summary><p v-for="v in view.versions">第 {{v.version_no}} 版 · {{v.reason}}</p></details></section>
</section></main></template>
<script setup>
import {ref,computed,watch,onMounted} from 'vue'
import {onBeforeRouteLeave} from 'vue-router'
import api from '../api/http'
import EditionFormatEditor from '../components/EditionFormatEditor.vue'
import EditionRankingsAdmin from '../components/EditionRankingsAdmin.vue'
import EditionKnockout from '../components/EditionKnockout.vue'
const options=ref({terms:[],editions:[],templates:[]}),selected=ref(null),view=ref(null),spec=ref(null),tab=ref('赛制草稿')
const title=ref(''),template=ref('blank'),extendId=ref(null),teamMap=ref({}),checked=ref([]),reason=ref(''),basis=ref(''),status=ref('unverified'),stageKey=ref(''),groupKey=ref(''),tieKey=ref(''),leg=ref(1)
const notice=ref(''),error=ref(''),busy=ref(false),tabs=['球队对应','赛制草稿','已有场次','预览与发布','榜单与晋级','淘汰赛排程']
const term=computed(()=>options.value.terms.find(t=>t.id===selected.value)),identities=computed(()=>view.value?.identities||[])
const stage=computed(()=>view.value?.draft.stages.find(s=>s.id===stageKey.value)),dirty=computed(()=>view.value && JSON.stringify(spec.value)!==JSON.stringify(view.value.draft))
onBeforeRouteLeave(()=>!dirty.value||window.confirm('赛制草稿尚未保存，确定离开？'))
let seq=0
function updateRevision(previous,next){if(view.value?.revision===previous)view.value.revision=next}
async function reloadEdition(){
  const editionId=view.value?.id;
  await run(async()=>{const r=await api.get(base+'/'+editionId);if(view.value?.id===editionId&&!dirty.value)display(r.data);await list()});
}
async function run(work){if(busy.value)return;busy.value=true;error.value=notice.value='';try{await work()}catch(e){error.value=e.response?.data?.message||e.message}finally{busy.value=false}}
const base='/competitions/editions'
async function list(){options.value=(await api.get(base)).data}
function display(v){view.value=v;spec.value=v?JSON.parse(JSON.stringify(v.draft)):null;checked.value=[];teamMap.value=Object.fromEntries((v?.teams||[]).map(t=>[t.id,t.identity_team_id]));reason.value=''}
watch(selected,async()=>{const key=++seq;display(null);const t=term.value;if(!t)return;status.value=t.competition_status;basis.value=t.status_basis||'';title.value=t.season_name+' '+t.league_type
  if(t.edition_id)try{const r=await api.get(base+'/'+t.edition_id);if(key===seq)display(r.data)}catch(e){if(key===seq)error.value=e.response?.data?.message||'获取届次失败'}})
watch(stageKey,()=>{groupKey.value='';tieKey.value='';leg.value=1})
async function mark(){await run(async()=>{await api.put('/competitions/'+term.value.id+'/status',{previous:term.value.competition_status,status:status.value,basis:basis.value});await list();notice.value='已保存赛事进度'})}
async function create(){await run(async()=>{display((await api.post(base,{competition_id:term.value.id,title:title.value,...(template.value.startsWith('edition:')?{source_edition_id:Number(template.value.slice(8))}:{template:template.value})})).data);await list()})}
async function extend(){await run(async()=>{const e=options.value.editions.find(e=>e.id===extendId.value);if(!window.confirm('将'+term.value.season_name+'的'+term.value.league_type+'加入'+e.title+'？'))return;display((await api.post(base+'/'+e.id+'/extend',{revision:e.revision,competition_id:term.value.id})).data);await list();tab.value='球队对应'})}
function change(action,body){return run(async()=>{if(action!=='draft'&&dirty.value)throw Error('请先保存赛制草稿再继续');display((await api.post(base+'/'+view.value.id+'/'+action,{...body,revision:view.value.revision})).data);await list();notice.value='已保存'})}
function save(){return change('draft',{configuration:spec.value})}
function tag(){return change('tags',{matches:view.value.matches.filter(m=>checked.value.includes(m.id)).map(m=>({schedule_id:m.id,schedule_revision:m.schedule_revision,stage_key:stageKey.value,group_key:groupKey.value,tie_key:tieKey.value,leg:leg.value}))})}
function publish(){if(window.confirm('确认公开当前版本的赛制、分组和签表？'))change('publish',{reason:reason.value})}
function nextOrder(n){let max=n.start-1;for(const m of view.value.matches){const f=String(m.field_order);if(f.startsWith(n.prefix)&&/^\d+$/.test(f.slice(n.prefix.length)))max=Math.max(max,Number(f.slice(n.prefix.length)))}return n.prefix+(max+1)}
onMounted(()=>run(list))
</script>
<style scoped>
.edition{max-width:70rem;margin:auto;padding:1.5rem;color:#1f3442}.edition :deep(fieldset){min-width:0;border:1px solid #c9d5dc;border-radius:8px;margin:1rem 0;padding:1rem}
.edition :deep(legend){font-weight:650}.edition :deep(label){display:block;margin:.4rem 0}.edition :deep(input:not([type=checkbox])),.edition :deep(select),.edition :deep(textarea){display:block;max-width:100%;box-sizing:border-box;padding:.4rem;font:inherit}.edition :deep(textarea){width:100%}.edition :deep(.row){display:flex;flex-wrap:wrap;gap:.65rem;align-items:flex-end}.edition :deep(button){padding:.48rem .7rem;cursor:pointer;margin:.15rem;font:inherit}.edition button[aria-pressed=true]{background:#194f72;color:white}.edition article{border-bottom:1px solid #ccd9df;padding:.55rem}.edition td,.edition th{padding:.4rem;text-align:left}.edition [role=alert]{color:#a32323}
</style>
