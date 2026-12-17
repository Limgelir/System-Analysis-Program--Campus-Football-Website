<template>
  <section><h2>赛制草稿</h2>
    <label>射手榜同球数排序<select v-model="spec.scorerTiebreak"><option :value="undefined">沿用本届原规程</option><option value="shared">同球数并列</option><option value="league">依次比较非点球进球、淘汰赛进球、球队最终名次</option></select></label>
    <div class="row"><label>整届场序前缀<input v-model="spec.numbering.prefix"></label><label>起号<input type="number" min="0" v-model.number="spec.numbering.start"></label></div>
    <label>待负责人确认的事项（每行一项）<textarea :value="spec.pending.join('\n')" @change="spec.pending=lines($event.target.value)"></textarea></label>
    <div class="row"><label>阶段<select v-model="stageIndex"><option v-for="(s,i) in spec.stages" :value="i">{{s.name}}</option></select></label>
      <button type="button" @click="addStage">添加阶段</button><button v-if="s" type="button" :disabled="stageIndex===0" @click="move(-1)">前移</button>
      <button v-if="s" type="button" :disabled="stageIndex===spec.stages.length-1" @click="move(1)">后移</button><button v-if="s" type="button" @click="removeStage">移除此阶段</button></div>
    <fieldset v-if="s" :key="s.id+'-'+stageIndex"><legend>{{s.name}}</legend>
      <div class="row"><label>阶段编号<input v-model.lazy.trim="s.id"></label><label>阶段名称<input v-model.trim="s.name"></label>
      <label>类型<select v-model="s.kind"><option v-for="(v,k) in kinds" :value="k">{{v}}</option></select></label>
      <label>每场对阵回合数<select v-model.number="s.legs"><option :value="1">单场</option><option :value="2">主客场两回合</option></select></label>
      <label v-if="s.legs===2">主客先后<select v-model="s.homeOrder"><option value="listed">按对阵顺序</option><option value="draw">抽签决定</option><option value="higher_rank_away_first">排名靠前先客后主</option></select></label>
      <label v-if="s.legs===2"><input type="checkbox" v-model="s.awayGoals"> 客场进球优先</label>
      <label>平局处理<select v-model="s.decision"><option :value="null">待确认</option><option v-for="(v,k) in decisions" :value="k">{{v}}</option></select></label></div>
      <label><input type="checkbox" :checked="!!s.numbering" @change="s.numbering=$event.target.checked?{...spec.numbering}:null"> 单独设置本阶段场序</label>
      <div v-if="s.numbering" class="row"><label>阶段前缀<input v-model.trim="s.numbering.prefix"></label><label>阶段起号<input type="number" min="0" v-model.number="s.numbering.start"></label></div>
      <p>同前缀沿用整届序列，下一场顺延到已占场序之后。</p>
      <div class="row"><label v-for="(v,k) in boards"><input type="checkbox" v-model="s.counts[k]"> {{v}}</label>
      <label><input type="checkbox" :checked="spec.discipline.clearResidualYellowBefore.includes(s.id)" @change="toggleBoundary"> 进入本阶段清除未达停赛线的黄牌</label></div>
      <details><summary>弃权、退赛和取消成绩</summary><div class="row">
        <label>双方弃权<select v-model="s.rulings.bothForfeit"><option value="void_zero">双方无成绩、零积分</option><option value="award_result">计入正式裁定和配置积分</option><option value="organizer">逐场由组委会裁定</option></select></label>
        <label>队伍退赛<select v-model="s.rulings.withdrawal"><option value="keep_played">保留已赛场次</option><option value="void_all">取消该队本阶段全部成绩</option><option value="organizer">由组委会裁定</option></select></label>
        <label>取消成绩<select v-model="s.rulings.cancelled"><option value="exclude">从该阶段统计中剔除</option><option value="organizer">按正式裁定处理</option></select></label>
        <label>其他裁定及依据<input maxlength="500" v-model.trim="s.rulings.note"></label></div></details>
      <template v-if="['league','groups'].includes(s.kind)">
        <h3>分组与积分</h3><label><input type="checkbox" :checked="!!s.groupDraw" @change="s.groupDraw=$event.target.checked?{basis:''}:null"> 按赛前抽签分组</label><label v-if="s.groupDraw">分组抽签依据<input v-model.trim="s.groupDraw.basis" maxlength="500" placeholder="抽签日期、种子分档及确认记录"></label><button type="button" @click="addGroup">添加小组</button>
        <fieldset v-for="(g,i) in s.groups" :key="i"><legend>{{g.name}}</legend><div class="row">
          <label>组编号<input v-model.trim="g.id"></label><label>组名<input v-model.trim="g.name"></label>
          <label>队数<input type="number" min="2" v-model.number="g.size"></label><label>循环次数<select v-model.number="g.cycles"><option :value="1">单循环</option><option :value="2">双循环</option></select></label>
          <label>直接出线数<input type="number" min="0" v-model.number="g.qualify"></label>
          <label>组内场序前缀<input :value="g.numbering?.prefix??''" placeholder="使用阶段场序" @change="g.numbering=$event.target.value?{prefix:$event.target.value,start:g.numbering?.start||1}:null"></label>
          <label v-if="g.numbering">组内起号<input type="number" min="0" v-model.number="g.numbering.start"></label></div>
          <details><summary>选择本届参赛队（有效 {{g.teams.filter(id=>availableIds.has(id)).length}} 队）</summary><label v-for="team in identities" :key="team.identity_team_id"><input type="checkbox" :value="team.identity_team_id" v-model="g.teams"> {{team.team_name}}</label>
            <button type="button" v-for="id in g.teams.filter(id=>!availableIds.has(id))" :key="id" @click="g.teams=g.teams.filter(t=>t!==id)">移除失效球队 #{{id}}</button>
          </details>
          <small>计划 {{g.size*(g.size-1)*g.cycles/2}} 场</small> <button type="button" @click="s.groups.splice(i,1)">移除小组</button>
        </fieldset>
        <button v-if="!s.points" type="button" @click="s.points=points()">填写积分规则</button>
        <div v-else class="row"><label v-for="(v,k) in pointLabels">{{v}}<input type="number" :value="s.points[k]" @input="s.points[k]=$event.target.value===''?null:Number($event.target.value)"></label></div>
        <label>同分规则（按比较顺序）<select @change="addRule($event,'tiebreak')"><option value="">添加规则</option><option v-for="(v,k) in ranks" :value="k">{{v}}</option></select></label>
        <p>{{(s.tiebreak||[]).map(k=>ranks[k]).join(' → ')}} <button type="button" @click="s.tiebreak=[]">清空后重选</button></p>
        <label>多队同分部分分出后的重比<select v-model="s.reapply"><option :value="null">待确认</option><option :value="true">剩余球队重新比较</option><option :value="false">继续下一项</option></select></label>
        <label v-if="s.kind==='league'"><input type="checkbox" v-model="s.rankingRulesConfirmed"> 已按本届规程核实红牌排序方向、多人同分重比方式</label>
        <div v-for="(x,i) in s.extraPlaces" class="row"><label>比较各组第几名<input type="number" v-model.number="x.rank"></label><label>跨组选前几支<input type="number" v-model.number="x.count"></label><button type="button" @click="s.extraPlaces.splice(i,1)">移除名额</button></div>
        <button type="button" @click="s.extraPlaces.push({rank:3,count:1})">增加跨组出线名额</button>
        <template v-if="s.extraPlaces.length"><label>跨组比较顺序<select @change="addRule($event,'crossRanking')"><option value="">添加规则</option><option v-for="(v,k) in ranks" :value="k">{{v}}</option></select></label><p>{{(s.crossRanking||[]).map(k=>ranks[k]).join(' → ')}} <button type="button" @click="s.crossRanking=[]">清空后重选</button></p>
        <label>组队数不同时<select v-model="s.unequalGroups"><option :value="null">待确认</option><option value="per_game">场均比较</option><option value="discard_lowest">剔除末位对手</option><option value="organizer">组委会裁定</option></select></label></template>
      </template>
      <template v-else><h3>晋级席位与本轮抽签</h3>
        <label><input type="checkbox" v-model="s.draw"> 本轮重新抽签</label>
        <p>team.12 表示本届球队 #12，A.1 表示 A 组第一，best.3.2 表示第二好的小组第三，win.Q1 和 lose.Q1 分别表示 Q1 胜者和负者。</p>
        <div class="row" v-for="(t,i) in s.ties"><label>对阵编号<input v-model.trim="t.id"></label><label>主队来源<input v-model.trim="t.home"></label><label>客队来源<input v-model.trim="t.away"></label>
          <label v-for="n in s.legs" :key="n">第 {{n}} 回合预留场序<input :value="t.orders?.[n-1]" maxlength="50" placeholder="沿用阶段编号" @change="setOrder(t,n,$event.target.value)"></label>
          <button type="button" @click="s.ties.splice(i,1)">移除对阵</button></div>
        <button type="button" @click="s.ties.push({id:'T'+Date.now().toString(36),home:'',away:''})">添加对阵</button>
        <template v-if="s.draw"><p>每个签池填写席位来源；例如 draw.seed.1 表示 seed 池抽出的第一个位置。</p>
          <div v-for="(p,i) in s.drawPools" class="row"><label>签池编号<input v-model.trim="p.id"></label><label>池内席位（逗号分隔）<input :value="p.slots.join(',')" @change="p.slots=$event.target.value.split(/[,，]/).map(v=>v.trim()).filter(Boolean)"></label><button type="button" @click="s.drawPools.splice(i,1)">移除签池</button></div>
          <button type="button" @click="s.drawPools.push({id:'pool'+(s.drawPools.length+1),slots:[]})">添加签池</button>
        </template>
        <details><summary>登记已确认的线下签表</summary><div v-for="(p,i) in s.drawResults" class="row">
        <label>对阵<select v-model="p.tie"><option v-for="t in s.ties" :value="t.id">{{t.id}}</option></select></label>
        <label v-for="side in ['home','away']">{{side==='home'?'主队':'客队'}}<select v-model="p[side]"><option v-for="team in identities" :value="team.identity_team_id">{{team.team_name}}</option></select></label>
        <button type="button" @click="s.drawResults.splice(i,1)">移除</button></div><button type="button" @click="s.drawResults.push({tie:s.ties[0]?.id,home:null,away:null})">登记抽签结果</button></details>
      </template>
    </fieldset>
  </section>
</template>
<script setup>
function setOrder(t,n,value){
  const orders=[...(t.orders||[])];orders[n-1]=value.trim();
  while(orders.length&&!orders.at(-1))orders.pop();
  if(orders.length)t.orders=orders;else delete t.orders;
}
import {computed,ref} from 'vue'
const props=defineProps({spec:Object,identities:Array})
const availableIds=computed(()=>new Set(props.identities.map(team=>team.identity_team_id)))
const stageIndex=ref(0),s=computed(()=>props.spec.stages[stageIndex.value])
const kinds={league:'联赛',groups:'小组赛',playoff:'附加赛',knockout:'淘汰赛'}
const decisions={penalties:'直接点球',extra_time_penalties:'加时后点球',draw:'允许平局',replay:'加赛',organizer:'组委会裁定'}
const boards={standings:'积分榜',scorers:'射手榜',cleanSheets:'球队零封榜'}
const pointLabels={win:'胜',draw:'平',loss:'负',penaltyWin:'点球胜',penaltyLoss:'点球负',forfeitWin:'对方弃权',forfeitLoss:'本队弃权',doubleForfeit:'双方弃权'}
const ranks={head_points:'相互积分',head_wins:'相互胜负',head_difference:'相互净胜球',head_goals:'相互进球',difference:'净胜球',goals:'进球',wins:'胜场',red_fewer:'红牌少',red_more:'红牌多',yellow_fewer:'黄牌少',draw:'抽签',extra_game:'加赛',points:'积分'}
const lines=t=>t.split('\n').map(v=>v.trim()).filter(Boolean)
const points=()=>({win:3,draw:1,loss:0,penaltyWin:null,penaltyLoss:null,forfeitWin:3,forfeitLoss:0,doubleForfeit:0})
function addStage(){props.spec.stages.push({id:'stage'+Date.now().toString(36),name:'新增阶段',kind:'groups',groups:[],ties:[],extraPlaces:[],drawPools:[],drawResults:[],points:points(),tiebreak:[],reapply:null,crossRanking:[],legs:1,draw:false,awayGoals:false,decision:'draw',rulings:{bothForfeit:'organizer',withdrawal:'organizer',cancelled:'exclude',note:''},counts:{standings:true,scorers:true,cleanSheets:true}});stageIndex.value=props.spec.stages.length-1}
function addGroup(){const id='G'+Date.now().toString(36);s.value.groups.push({id,name:'新组',size:4,cycles:1,qualify:2,teams:[]})}
function move(d){const i=stageIndex.value;props.spec.stages.splice(i+d,0,...props.spec.stages.splice(i,1));stageIndex.value=i+d}
function removeStage(){props.spec.stages.splice(stageIndex.value,1);stageIndex.value=Math.max(0,stageIndex.value-1)}
function addRule(e,k){const rule=e.target.value;if(rule&&!s.value[k]?.includes(rule))(s.value[k]??=[]).push(rule);e.target.value=''}
function toggleBoundary(e){const list=props.spec.discipline.clearResidualYellowBefore;if(e.target.checked)list.push(s.value.id);else props.spec.discipline.clearResidualYellowBefore=list.filter(k=>k!==s.value.id)}
</script>
