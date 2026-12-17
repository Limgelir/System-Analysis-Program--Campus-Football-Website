<template><main class="content"><RouterLink to="/public">返回球队与赛程</RouterLink>
<p v-if="error" role="alert">{{error}}</p><p v-else-if="loading">正在读取赛制…</p><p v-else-if="!view">本届尚未发布赛制。</p>
<template v-else><h1>{{view.title}}</h1>
<nav v-if="hasBoards" class="edition-nav" aria-label="赛事内容"><button :aria-pressed="!showFormat" @click="showFormat=false">赛事榜单</button><button :aria-pressed="showFormat" @click="showFormat=true">赛制与签表</button></nav>
<p v-if="rankingError" role="alert">{{ rankingError }}</p>
<EditionRankings v-if="hasBoards&&!showFormat" :data="rankings" :title="view.title"/>
<template v-else><p>{{view.terms.map(t=>t.season_name).join(' / ')}} · 赛制第 {{view.version}} 版</p>
<section v-for="s in view.format.stages" class="card"><h2>{{s.name}}</h2>
<p v-if="s.points">胜 {{s.points.win}} 分，平 {{s.points.draw}} 分，负 {{s.points.loss}} 分。<span v-if="s.points.penaltyWin!=null">平局后点球胜 {{s.points.penaltyWin}} 分，点球负 {{s.points.penaltyLoss}} 分。</span></p>
<p v-if="s.tiebreak?.length">同分顺序：{{s.tiebreak.map(k=>ranks[k]).join(' → ')}}</p>
<p v-if="s.groupDraw">分组经抽签确认。{{s.groupDraw.basis}}</p>
<div v-for="g in s.groups"><h3>{{g.name}}</h3><p>{{g.cycles===2?'双循环':'单循环'}} · {{g.size}} 队<span v-if="g.qualify"> · 前 {{g.qualify}} 队直接出线</span></p><p>{{g.teams.map(name).join('、')}}</p></div>
<p v-for="extra in s.extraPlaces">从各组第 {{extra.rank}} 名中选前 {{extra.count}} 队出线。</p>
<p v-if="s.crossRanking?.length">跨组比较顺序为 {{s.crossRanking.map(k=>ranks[k]).join(' → ')}}。</p>
<p v-if="s.rulings">双方弃权{{rulings[s.rulings.bothForfeit]}}，退赛{{rulings[s.rulings.withdrawal]}}，取消成绩{{rulings[s.rulings.cancelled]}}。{{s.rulings.note}}</p>
<p v-if="s.ties.length">{{s.legs===2?'主客场两回合':'单场'}} · {{decisions[s.decision]}}<span v-if="s.draw"> · 本轮抽签</span></p>
<p v-if="s.legs===2">两回合按总比分决胜。{{s.awayGoals?'采用客场进球优先。':'客场进球不优先。'}}{{({listed:'按签表顺序安排主客场',draw:'抽签决定主客先后',higher_rank_away_first:'排名靠前者先客后主'})[s.homeOrder]}}。</p>
<ul v-if="s.ties.length"><li v-for="t in s.ties">{{t.id}} · {{pair(s,t)}}</li></ul>
<details v-if="view.matches.some(m=>m.stage_key===s.id)"><summary>本阶段已确认场次</summary><p v-for="m in view.matches.filter(m=>m.stage_key===s.id)">{{m.field_order}} · {{m.home}} vs {{m.away}} {{m.group_key||''}}</p></details>
</section></template></template></main></template>
<script setup>
import {computed,ref,watch} from 'vue'
import {useRoute} from 'vue-router'
import {publicApi} from '../publicApi'
import EditionRankings from '../../../shared-ui/EditionRankings.vue'
const rankings=ref(null),rankingError=ref('')
const showFormat=ref(false),hasBoards=computed(()=>Object.keys(rankings.value?.boards||{}).length>0)
const route=useRoute(),view=ref(null),error=ref(''),loading=ref(false);let sequence=0
const ranks={head_points:'相互积分',head_wins:'相互胜负',head_difference:'相互净胜球',head_goals:'相互进球',difference:'净胜球',goals:'进球',wins:'胜场',red_fewer:'红牌少',red_more:'红牌多',yellow_fewer:'黄牌少',draw:'抽签',extra_game:'加赛',points:'积分'}
const rulings={void_zero:'双方无成绩、计零分',award_result:'按正式比分和配置积分处理',organizer:'由组委会裁定',keep_played:'保留已赛成绩',void_all:'取消该队本阶段全部成绩',exclude:'从本阶段统计中剔除'}
const decisions={penalties:'平局直接点球',extra_time_penalties:'加时后点球',draw:'允许平局',replay:'加赛',organizer:'组委会裁定'}
const name=id=>(view.value.teams.find(t=>t.id===id)||view.value.teams.find(t=>t.identity_team_id===id))?.team_name||'球队 '+id
function label(slot){const [kind,a,b]=slot.split('.');if(kind==='team')return name(Number(a));if(kind==='win'||kind==='lose')return a+(kind==='win'?'胜者':'负者');if(kind==='draw')return a+'签池第 '+b+' 位';if(kind==='best')return '小组第 '+a+' 名中的第 '+b+' 队';return kind+'组第 '+a+' 名'}
function pair(s,t){const p=s.drawResults.find(p=>p.tie===t.id);return p?name(p.home)+' vs '+name(p.away):label(t.home)+' vs '+label(t.away)}
watch(()=>route.params.id,async id=>{
  const current=++sequence;loading.value=true;showFormat.value=false;error.value=rankingError.value='';view.value=rankings.value=null
  const base='/competitions/'+id
  const [format,boards]=await Promise.allSettled([publicApi.get(base+'/format'),publicApi.get(base+'/rankings')])
  if(sequence!==current)return
  if(format.status==='fulfilled')view.value=format.value;else error.value='读取赛制失败'
  if(boards.status==='fulfilled')rankings.value=boards.value;else rankingError.value='读取赛事榜单失败，请刷新重试。'
  loading.value=false
},{immediate:true})
</script>
<style scoped>
.edition-nav{display:flex;gap:6px}.edition-nav button{width:auto;padding:5px 12px;background:white;border:1px solid var(--line,#d6e0ec);border-radius:6px;color:var(--muted,#52657a);font:inherit;cursor:pointer}.edition-nav button[aria-pressed=true]{background:#edf4fc;color:var(--primary,#1e5ca8);border-color:#bed3ed}
</style>
