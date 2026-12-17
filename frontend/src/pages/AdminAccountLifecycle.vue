<template><main class="management"><RouterLink to="/admin-dashboard">返回管理员工作台</RouterLink><h1>学号关联与账号休眠</h1>
  <p v-if="error" role="alert">{{error}}</p><button :disabled="busy" @click="run(load)">刷新</button>
  <section><h2>学号关联核验</h2><p v-if="!requests.length">暂无申请。</p>
    <article v-for="r in requests" :key="r.id"><strong>{{r.role==='player'?'球员':'裁判'}} · {{r.old_student_id}} → {{r.accounts.find(a=>a.id===r.primary_id)?.student_id}}</strong>
      <p>{{r.accounts.map(a=>a.name+'（'+a.student_id+'）').join(' / ')}}</p>
      <template v-if="r.status==='pending'"><p v-if="r.conflicts.length" role="status">须核对：{{r.conflicts.join('；')}}</p>
      <label>本人核验依据或退回原因<input maxlength="500" v-model.trim="reasons[r.id]"></label>
      <button :disabled="busy||!reasons[r.id]||r.conflicts.length>0" @click="review(r,'approve')">核验通过并关联</button>
      <button :disabled="busy||!reasons[r.id]" @click="review(r,'reject')">退回申请</button></template>
      <p v-else>{{r.status==='approved'?'已关联':'已退回'}} · {{r.reason}}</p></article></section>
  <section v-if="inactivity"><h2>长期未登录账号</h2><p>每月复核满六个月未登录的账号。提醒后满宽限天数且仍符合条件的账号转为休眠。待联系名单可用于线下通知。</p>
    <form @submit.prevent="setGrace"><label>提醒宽限天数<input type="number" min="1" max="365" v-model.number="days" required></label><button :disabled="busy">保存宽限天数</button></form>
    <label>查看<select v-model="filter"><option value="">全部</option><option v-for="(label,key) in states" :key="key" :value="key">{{label}}</option></select></label>
    <p v-if="!visible.length">暂无符合条件的账号。</p><ul><li v-for="a in visible" :key="a.role+a.id">{{a.name}} · {{a.student_id}} · {{a.role==='referee'?'裁判':'球员'}} · {{states[a.state]}} {{a.reasons.join('、')}} <small v-if="a.warned_at">提醒于 {{a.warned_at}}</small></li></ul>
  </section></main></template>
<script setup>
import {ref,computed,onMounted} from 'vue'
import api from '../api/http'
const requests=ref([]),inactivity=ref(null),error=ref(''),busy=ref(false),days=ref(30),reasons=ref({}),filter=ref('')
const states={candidate:'待提醒',warned:'已提醒，待联系',due:'宽限已满，待月度复核',protected:'仍有业务，保留',unknown:'历史登录依据不足，待核实',dormant:'已休眠'}
const visible=computed(()=>inactivity.value?.items.filter(a=>!filter.value||a.state===filter.value)||[])
async function load(){const [a,b]=await Promise.all([api.get('/account-lifecycle/admin/links'),api.get('/account-lifecycle/admin/inactivity')]);requests.value=a.data;inactivity.value=b.data;days.value=b.data.policy.grace_days}
async function run(f){if(busy.value)return;busy.value=true;error.value='';try{await f()}catch(e){error.value=e.response?.data?.message||e.message}finally{busy.value=false}}
function review(r,action){run(async()=>{await api.post('/account-lifecycle/admin/links/'+r.id,{action,reason:reasons.value[r.id]});await load()})}
function setGrace(){run(async()=>{await api.put('/account-lifecycle/admin/inactivity',{grace_days:days.value});await load()})}
onMounted(()=>run(load))
</script>
<style scoped>.management{max-width:64rem;margin:auto;padding:1.3rem}.management section,.management article{border-top:1px solid #cdd7e0;padding:1rem 0}.management input,.management button,.management select{font:inherit;padding:.45rem;margin:.25rem}.management [role=alert]{color:#a72222}</style>
