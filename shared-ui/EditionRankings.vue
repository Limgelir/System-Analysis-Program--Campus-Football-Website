<template>
<section v-if="tabs.length" class="rank-panel" :class="{'rank-compact':!expanded}" aria-label="赛事榜单">
  <header class="rank-head"><div><span v-if="adminPreview" class="rank-kicker">{{ title }}</span><h2>{{ labels[active] }}</h2></div>
    <div class="coverage" v-if="adminPreview && coverage"><b>{{ coverage.count }}<small> / {{ coverage.eligible }}</small></b><span>{{ active==='scorers'?'明细齐全 / 应核场次':'已计入 / 应核场次' }}</span></div>
  </header>
  <nav class="rank-tabs" aria-label="选择榜单"><button v-for="k in tabs" :key="k" type="button" :aria-pressed="active===k" @click="active=k">{{ labels[k] }}</button></nav>
  <template v-if="active==='standings'">
    <div v-if="groups.length>1" class="rank-groups" aria-label="选择积分组"><button v-for="g in groups" :key="g.id" :aria-pressed="current?.id===g.id" @click="groupId=g.id">{{ groupName(g) }}</button></div>
    <template v-if="current"><div v-if="adminPreview" class="rank-sub"><strong>{{ current.stage }} · {{ groupName(current) }}</strong><span>小组赛程 {{ current.played }} / {{ current.expected }} 场</span></div>
    <button type="button" class="columns-toggle" :aria-expanded="expanded" @click="expanded=!expanded">{{expanded?'收起详细数据':'展开胜平负等数据'}}</button>
    <div class="rank-scroll" tabindex="0" aria-label="小组积分明细"><table class="standing-table"><thead><tr><th>名次</th><th>球队</th><th>场</th><th>胜</th><th>平</th><th>负</th><template v-if="current.penalties"><th>点胜</th><th>点负</th></template><th>进</th><th>失</th><th>净胜</th><th>积分</th></tr></thead>
    <tbody><tr v-for="row in current.rows" :key="row.id"><td><span class="place" :class="{leader:row.rank===1}">{{ row.rank }}</span></td><th scope="row">{{ row.name }}<small v-if="adminPreview && row.reason" class="pending">{{ row.reason }}</small></th><td>{{ row.played }}</td><td>{{ row.wins }}</td><td>{{ row.draws }}</td><td>{{ row.losses }}</td><template v-if="current.penalties"><td>{{ row.shootoutWins }}</td><td>{{ row.shootoutLosses }}</td></template><td>{{ row.goals }}</td><td>{{ row.against }}</td><td>{{ signed(row.difference) }}</td><td class="score">{{ row.points }}</td></tr></tbody></table></div></template>
    <p v-else class="rank-empty">本届暂无计入积分榜的小组。</p>
  </template>
  <template v-else-if="rows.length || !adminPreview">
    <div v-if="adminPreview" class="rank-sub"><strong>整届赛事</strong><span>{{ rows.length }} {{ active==='scorers'?'名球员':'支球队' }}</span></div>
    <button v-if="active==='scorers'" type="button" class="columns-toggle" :aria-expanded="expanded" @click="expanded=!expanded">{{expanded?'收起进球明细':'展开进球明细'}}</button>
    <div class="rank-scroll" tabindex="0" :aria-label="labels[active]+'明细'"><table :class="{'scorer-table':active==='scorers'}"><thead><tr><th>名次</th><template v-if="active==='scorers'"><th>球员</th><th class="text-col">球队</th><th>非点球进球</th><th>比赛内点球</th><th>进球</th></template><template v-else><th>球队</th><th>计入场数</th><th>零封场数</th></template></tr></thead>
    <tbody><tr v-for="(row,i) in rows" :key="i"><td><span class="place" :class="{leader:row.rank===1}">{{ row.rank }}</span></td><th scope="row">{{ row.name }}</th><template v-if="active==='scorers'"><td class="text-col">{{ row.team }}</td><td>{{ row.nonPenalty }}</td><td>{{ row.goals-row.nonPenalty }}</td><td class="score">{{ row.goals }}</td></template><template v-else><td>{{ row.played }}</td><td class="score">{{ row.total }}</td></template></tr></tbody></table></div>
  </template>
  <p v-else class="rank-empty">{{ active==='scorers'?'暂无可计入的正式进球明细。':'暂无可统计零封的实踢赛果。' }}</p>
  <p v-if="adminPreview" class="rank-note">{{ notes[active] }}</p>
</section>
</template>
<script setup>
import {computed,ref,watch} from 'vue'
const props=defineProps({data:{type:Object,required:true},title:{type:String,required:true},adminPreview:Boolean})
const labels={standings:'积分榜',scorers:'射手榜',cleanSheets:'球队零封榜'}
const notes={standings:'胜平负按比赛比分统计，点球大战单列。',scorers:'统计正式报告中的普通进球和比赛内罚入的点球。',cleanSheets:'实踢零失球计一次零封。0–0 双方各计一次，点球大战不影响零封。'}
const active=ref('standings'),groupId=ref(''),expanded=ref(false)
watch(active,()=>{expanded.value=false})
const tabs=computed(()=>Object.keys(labels).filter(k=>Object.hasOwn(props.data.boards||{},k)))
watch(tabs,ks=>{if(!ks.includes(active.value))active.value=ks[0]},{immediate:true})
const groups=computed(()=>props.data.boards?.standings||[])
const current=computed(()=>groups.value.find(g=>g.id===groupId.value)||groups.value[0]||(!props.adminPreview?{rows:[],penalties:false}:null))
const coverage=computed(()=>props.data.counts?.[active.value]),rows=computed(()=>props.data.boards?.[active.value]||[])
const groupName=g=>g.name.endsWith('组')?g.name:g.name+' 组'
const signed=n=>n>0?'+'+n:n
</script>
<style scoped>
.rank-panel {
  --rank-accent:var(--primary,#1e5ca8);
  --rank-ink:var(--ink,#172b45);
  --rank-muted:var(--muted,#52657a);
  --rank-line:#e1e9f3;
  box-sizing:border-box;width:100%;min-width:0;overflow:hidden;margin:1.25rem 0;
  border:1px solid var(--line,#d6e0ec);border-radius:var(--radius,12px);
  background:#fff;color:var(--rank-ink);font-family:inherit;
}
.rank-panel .rank-head {
  display:flex;justify-content:space-between;align-items:center;gap:16px;
  padding:20px 24px 13px;background:#fff;color:var(--rank-ink);border:0;
}
.rank-panel .rank-kicker {color:var(--rank-muted);font-size:13px;letter-spacing:.02em}
.rank-panel .rank-head h2 {margin:4px 0 0;font-size:clamp(23px,3vw,28px);line-height:1.3;font-weight:650;color:var(--brand,#123b6d)}
.coverage {text-align:right;display:grid;gap:1px;flex-shrink:0}
.coverage b {color:var(--rank-accent);font-size:22px;font-variant-numeric:tabular-nums}
.coverage small {font-size:15px;color:var(--rank-muted);font-weight:500}
.coverage span {font-size:12px;color:var(--rank-muted)}
.rank-panel .rank-tabs,.rank-panel .rank-groups {
  display:flex;flex-wrap:wrap;align-items:center;gap:10px;
  margin:0;padding:0 20px;background:#fff;border:0;box-shadow:none;
}
.rank-panel .rank-tabs {border-bottom:1px solid var(--rank-line)}
.rank-panel .rank-tabs button,.rank-panel .rank-groups button {
  width:auto;min-width:0;min-height:38px;margin:0;padding:7px 9px;border:0;border-radius:0;
  background:transparent;color:var(--rank-muted);box-shadow:none;font:inherit;font-size:14px;cursor:pointer;
}
.rank-panel .rank-tabs button {border-bottom:2px solid transparent}
.rank-panel .rank-tabs button[aria-pressed=true] {color:var(--rank-accent);border-bottom-color:var(--rank-accent);font-weight:650}
.rank-panel .rank-tabs button:hover,.rank-panel .rank-groups button:hover {color:var(--rank-accent);background:#f6f9fd}
.rank-panel .rank-groups {gap:6px;padding-top:14px}
.rank-panel .rank-groups button {min-height:30px;padding:3px 10px;border:1px solid var(--rank-line);border-radius:5px}
.rank-panel .rank-groups button[aria-pressed=true] {color:var(--rank-accent);background:#edf4fc;border-color:#c4d8ee}
.rank-panel button:focus-visible,.rank-scroll:focus-visible {outline:2px solid var(--rank-accent);outline-offset:-2px}
.rank-sub {display:flex;justify-content:space-between;align-items:center;gap:8px;padding:12px 24px;font-size:13px;color:var(--rank-muted)}
.rank-sub strong {color:var(--rank-ink);font-weight:600}
.rank-scroll {overflow-x:auto}
.rank-panel table {width:100%;margin:0;border:0;border-spacing:0;border-collapse:collapse;font-size:14px;font-variant-numeric:tabular-nums}
.rank-panel th,.rank-panel td {text-align:right;padding:9px 10px;white-space:nowrap;border:0;border-bottom:1px solid var(--rank-line);background:transparent;color:var(--rank-ink)}
.rank-panel thead th {background:#f3f7fc;color:var(--rank-muted);font-size:12px;font-weight:600}
.rank-panel tr>:first-child {width:58px;text-align:center}
.rank-panel tr>:nth-child(2),.rank-panel .text-col {text-align:left}
.rank-panel tr>:last-child {padding-right:24px}
.rank-panel tbody th {font-weight:600}
.rank-panel tbody tr:hover {background:#f8faff}
.rank-panel td.score {font-size:18px;font-weight:650;color:var(--rank-accent)}
.rank-panel .columns-toggle {display:none}
.place {display:inline-block;min-width:24px;line-height:24px;color:var(--rank-muted);font-weight:600}
.place.leader {background:#eaf2fc;color:var(--rank-accent);border-radius:5px}
.rank-panel .pending {display:block;color:var(--rank-muted);white-space:normal;font-size:11px;font-weight:500}
.rank-note,.rank-empty {margin:0;padding:12px 24px;color:var(--rank-muted);font-size:13px;line-height:1.6}
@media(max-width:600px) {
  .rank-panel .rank-head {padding:16px 14px 8px}
  .rank-panel .rank-tabs,.rank-panel .rank-groups {padding-left:10px;padding-right:10px;gap:4px}
  .rank-sub {padding:10px 12px}
  .rank-panel td,.rank-panel th {padding:8px}
  .rank-panel tr>:last-child {padding-right:12px}
  .rank-note {padding:10px 12px}
  .rank-compact .standing-table tr>:nth-child(n+4):nth-last-child(n+3),
  .rank-compact .scorer-table tr>:nth-child(4),.rank-compact .scorer-table tr>:nth-child(5) {display:none}
  .rank-compact tbody th,.rank-compact .text-col {white-space:normal;overflow-wrap:anywhere}
  .rank-panel .columns-toggle {display:block;width:auto;margin:0 12px 10px;padding:4px 8px;font:inherit;font-size:12px;color:var(--rank-accent);background:white;border:1px solid var(--rank-line);border-radius:5px;cursor:pointer}
}
</style>
