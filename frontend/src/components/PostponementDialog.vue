<template>
  <dialog ref="dialog" aria-labelledby="postponement-title" @cancel.prevent="close">
    <header>
      <h2 id="postponement-title">{{ historyOnly ? '延期记录' : pending ? '安排补赛' : '登记延期' }}</h2>
      <button type="button" :disabled="saving" @click="close">关闭</button>
    </header>
    <p><strong>{{ schedule.match_type }} · 场序 {{ schedule.field_order }}</strong><br>
      {{ schedule.team_a_name_snapshot }} vs {{ schedule.team_b_name_snapshot }}</p>
    <p>当前排期 · {{ describe(schedule) }}</p>
    <form v-if="!historyOnly" @submit.prevent="save">
      <fieldset :disabled="saving">
        <legend>补赛时间</legend>
        <label v-if="!pending"><input type="radio" v-model="form.mode" value="pending"> 时间待定</label>
        <label><input type="radio" v-model="form.mode" value="rescheduled"> 指定日期和时间</label>
        <div v-if="form.mode==='rescheduled'" class="times">
          <label>补赛日期<input v-model="form.match_date" type="date" required></label>
          <label>开球时间<input v-model="form.match_time" type="time" required></label>
          <label>结束时间（选填）<input v-model="form.match_end_time" type="time"></label>
        </div>
        <VenueFields v-if="form.mode==='rescheduled'" v-model:venue="form.venue" v-model:detail="form.venue_detail" :required="Boolean(schedule.venue)" />
      </fieldset>
      <p>每次登记延期会腾空全部裁判岗位，并将当前报名转入历史。时间待定期间暂停报名和选派。补赛确定后，管理员可重新选派，裁判可在新报名窗口重新报名。</p>
      <div v-if="conflicts.length" class="conflicts" role="alert">
        <strong>新排期存在时间冲突</strong>
        <ul><li v-for="item in conflicts" :key="item.message">{{ item.message }}</li></ul>
      </div>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <button v-if="stale" type="button" @click="emit('refresh')">关闭并刷新赛程</button>
      <button v-else class="primary" :disabled="saving">{{ saving ? '保存中…' : confirmation ? '确认冲突并保存' : pending ? '保存补赛安排' : '登记延期' }}</button>
    </form>
    <section v-if="historyOnly">
      <p v-if="historyError" class="error" role="alert">{{ historyError }} <button @click="loadHistory">重试</button></p>
      <p v-else-if="loading">正在读取记录…</p>
      <p v-else-if="!history.length">暂无延期记录。</p>
      <ol v-else><li v-for="entry in history" :key="entry.schedule_revision">
        <strong>{{ new Date(entry.changed_at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}) }}</strong>
        <div>由 {{ describe(entry.before_schedule) }}</div><div>改为 {{ describe(entry.after_schedule) }}</div>
        <div>失效报名 {{ entry.invalidated_signups }} 人</div>
        <div v-if="entry.previous_officials.length">原选派 · {{ entry.previous_officials.map(officialName).join('、') }}</div>
      </li></ol>
    </section>
  </dialog>
</template>
<script setup>
import { reactive, ref, watch, onMounted } from 'vue'
import { scheduleAPI } from '../api/index.js'
import { displayMatchTime } from '../utils/matchTime.js'
import { venueText } from '../utils/matchSignup.js'
import { officialRoles } from '../utils/officialRoles.js'
import VenueFields from './VenueFields.vue'

const props = defineProps({schedule:{type:Object,required:true},historyOnly:Boolean})
const emit = defineEmits(['close','saved','refresh'])
const pending = props.schedule.postponement_status === 'pending'
const dialog = ref(null), saving = ref(false), error = ref(''), stale = ref(false)
const conflicts = ref([]), confirmation = ref('')
const history = ref([]), historyError = ref(''), loading = ref(false)
const form = reactive({mode:pending?'rescheduled':'pending',match_date:'',match_time:props.schedule.match_time||'',
  match_end_time:props.schedule.match_end_time||'',venue:props.schedule.venue||'',venue_detail:props.schedule.venue_detail||''})
const close = () => { if (!saving.value) emit('close') }
const describe = s => (s.match_date ? s.match_date+' '+displayMatchTime(s.match_time,s.match_end_time) : '延期，时间待定')+' · '+venueText(s)
const officialName = a => (officialRoles.find(r=>r.code===a.role)?.label || a.role)+' '+a.name_snapshot
watch(form, () => { confirmation.value=''; conflicts.value=[]; error.value='' }, {flush:'sync'})
async function loadHistory() {
  loading.value=true; historyError.value=''
  try { history.value=(await scheduleAPI.postponements(props.schedule.id)).data }
  catch (e) { historyError.value=e.response?.data?.message || '读取延期记录失败' }
  finally { loading.value=false }
}
async function save() {
  if (saving.value || stale.value) return
  saving.value=true; error.value=''
  const body=form.mode==='pending' ? {mode:'pending'} : {...form}
  body.schedule_revision=props.schedule.schedule_revision
  if (confirmation.value) body.confirm_conflicts=confirmation.value
  try { emit('saved',(await scheduleAPI.postpone(props.schedule.id,body)).data) }
  catch (e) {
    const problem=e.response?.data
    if (problem?.code==='POSTPONEMENT_CONFLICTS') {
      conflicts.value=problem.data.conflicts; confirmation.value=problem.data.confirmation
    } else {
      error.value=problem?.message || '保存失败，请重试'
      stale.value=problem?.code==='SCHEDULE_REVISION_CONFLICT'
      confirmation.value=''; conflicts.value=[]
    }
  } finally { saving.value=false }
}
onMounted(() => { dialog.value.showModal(); if (props.historyOnly) loadHistory() })
</script>
<style scoped>
dialog{width:min(34rem,calc(100% - 2rem));max-height:85vh;overflow:auto;box-sizing:border-box;border:1px solid #cbd5e1;border-radius:12px;padding:1.4rem;color:#1e293b}
dialog::backdrop{background:rgba(15,23,42,.55)}header,.times{display:flex;align-items:center;gap:.8rem;flex-wrap:wrap}header{justify-content:space-between}h2{margin:0}fieldset{border:1px solid #cbd5e1;border-radius:6px;padding:.8rem}fieldset>label{margin-right:1rem}.times{margin-top:1rem}.times label{display:grid;gap:.25rem}button,input{font:inherit}button{cursor:pointer;padding:.45rem .8rem;border:1px solid #94a3b8;border-radius:6px;background:white}.primary{background:#164b73;color:white}.error{color:#a22415}.conflicts{background:#fff4d6;padding:.7rem;margin-bottom:1rem}li{margin-bottom:.65rem}
</style>
