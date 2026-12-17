<template>
  <dialog ref="dialog" aria-labelledby="completion-title" @cancel.prevent="close">
    <form @submit.prevent="submit">
      <h2 id="completion-title">{{ title }}</h2>
      <p v-if="!undo">逐场登记比分。确认后球员和访客即可查看，主裁和监督仍须提交各自应交的报告。</p>
      <ul>
        <li v-for="match in matches" :key="match.id">
          <strong>{{ match.match_type }} · {{ match.field_order }}</strong>
          <div>{{ match.team_a_name_snapshot }} vs {{ match.team_b_name_snapshot }}</div>
          <small>{{ match.match_date }} · {{ displayMatchTime(match.match_time,match.match_end_time) }}</small>
          <p v-if="undo && match.completion?.score">登记比分 {{ formatCompletionScore(match.completion.score) }}</p>
          <fieldset v-if="!undo" :disabled="busy" :aria-label="'场序 '+match.field_order+' 比分'">
            <label>比赛结果<select v-model="forms[match.id].kind" @change="changeKind(forms[match.id])">
              <option value="normal">正常比赛（胜、平、负）</option>
              <option value="shootout">点球大战</option>
              <option value="home">主队弃权</option><option value="away">客队弃权</option><option value="both">双方弃权</option>
            </select></label>
            <div class="scores">
              <label>主队比分<input type="number" v-model.number="forms[match.id].home_score" required min="0" max="30" step="1"></label>
              <label>客队比分<input type="number" v-model.number="forms[match.id].away_score" required min="0" max="30" step="1"></label>
            </div>
            <div v-if="forms[match.id].kind==='shootout'" class="scores">
              <label>主队点球比分<input type="number" v-model.number="forms[match.id].home_penalty_score" required min="0" max="30" step="1"></label>
              <label>客队点球比分<input type="number" v-model.number="forms[match.id].away_penalty_score" required min="0" max="30" step="1"></label>
            </div>
          </fieldset>
        </li>
      </ul>
      <label v-if="undo">撤销原因<input v-model.trim="reason" required maxlength="500" :disabled="busy"></label>
      <p v-if="error" role="alert">{{ error }}</p>
      <footer>
        <button type="button" @click="close" :disabled="busy">取消</button>
        <button v-if="stale" type="button" @click="emit('refresh')">刷新场次</button>
        <button v-else class="primary" :disabled="busy || (undo && !reason)">{{ busy ? '保存中…' : title }}</button>
      </footer>
    </form>
  </dialog>
</template>
<script setup>
import {computed, onMounted, reactive, ref} from 'vue'
import {scheduleAPI} from '../api/index.js'
import {displayMatchTime} from '../utils/matchTime.js'
import {formatCompletionScore} from '../utils/matchCompletion.js'
const props = defineProps({matches:{type:Array,required:true},undo:Boolean})
const emit = defineEmits(['close','saved','refresh'])
const title = computed(()=>props.undo?'撤销完赛确认':'确认已完赛')
const dialog = ref(null), reason=ref(''), busy=ref(false), stale=ref(false), error=ref('')
const forms = reactive(Object.fromEntries(props.matches.map(m=>[m.id,{
  kind:'normal', home_score:'', away_score:'', home_penalty_score:'', away_penalty_score:''
}])))
function changeKind(form) {
  error.value=''
  form.home_penalty_score=form.away_penalty_score=''
  if (form.kind==='home' || form.kind==='away') {
    form.home_score=form.kind==='home'?0:3
    form.away_score=form.kind==='away'?0:3
  } else if (form.kind==='both' || form.wasForfeit) {
    form.home_score=form.away_score=''
  }
  form.wasForfeit=['home','away','both'].includes(form.kind)
}
function scoreFor(match) {
  const {kind,home_score,away_score,home_penalty_score,away_penalty_score}=forms[match.id]
  const score={home_score,away_score,forfeit_side:['home','away','both'].includes(kind)?kind:'none'}
  if (kind==='shootout') {
    if (home_penalty_score===away_penalty_score) throw Error('场序 '+match.field_order+' 的点球大战须分出胜负。')
    Object.assign(score,{home_penalty_score,away_penalty_score})
  }
  return score
}
function close() { if (!busy.value) emit('close') }
async function submit() {
  if (busy.value || stale.value) return
  busy.value=true
  error.value=''
  try {
    const matches=props.matches.map(m=>({id:m.id,schedule_revision:m.schedule_revision,...(props.undo?{}:{score:scoreFor(m)})}))
    await scheduleAPI.changeCompletion({action:props.undo?'undo':'confirm',matches,...(props.undo?{reason:reason.value}:{})})
    emit('saved')
  } catch(e) {
    error.value=e.response?.data?.message || e.message || '保存失败，请重试'
    stale.value=e.response?.status===409
  } finally { busy.value=false }
}
onMounted(()=>dialog.value.showModal())
</script>
<style scoped>
dialog{width:min(34rem,calc(100% - 2rem));max-height:90dvh;overflow:auto;box-sizing:border-box;padding:1.4rem;border:1px solid #cbd5e1;border-radius:12px;color:#1e293b}
dialog::backdrop{background:#0f172a88}h2{margin-top:0}ul{list-style:none;margin:0;padding:0}li{padding:.8rem 0;border-top:1px solid #d8e0e8}
fieldset{margin:.7rem 0 0;border:0;padding:0}.scores{display:grid;grid-template-columns:1fr 1fr;gap:.7rem;margin-top:.5rem}
label{display:grid;gap:.3rem}button,input,select{min-width:0;font:inherit;padding:.5rem;border:1px solid #94a3b8;border-radius:6px;background:white}
footer{position:sticky;bottom:0;background:white;padding-top:.7rem;display:flex;justify-content:flex-end;gap:.6rem}.primary{background:#164b73;color:white}[role=alert]{color:#a22415}
</style>
