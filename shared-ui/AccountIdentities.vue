<template>
  <section class="identities">
    <h2>{{registration?'使用新学号关联旧账号':'学号与关联身份'}}</h2>
    <p v-if="error" role="alert" class="error">{{error}}</p><p v-if="message" role="status">{{message}}</p>
    <form v-if="registration || (role==='referee' && info?.current_id===info?.primary_id)" @submit.prevent="rename">
      <label v-if="registration">旧学号<input v-model.trim="old" autocomplete="username" maxlength="50" required></label>
      <label>{{registration?'旧账号密码':'当前密码'}}<input v-model="password" type="password" autocomplete="current-password" required></label>
      <label>新登录学号<input v-model.trim="student" maxlength="50" required></label>
      <button :disabled="busy">{{registration?'验证并关联新学号':'修改登录学号'}}</button>
    </form>
    <p v-if="registration">新学号已有账号或忘记旧密码时，用新账号登录，在账号设置里申请人工核验。</p>
    <template v-if="!registration && info">
      <form v-if="info.current_id===info.primary_id" @submit.prevent="request">
        <label>申请关联的旧学号<input v-model.trim="old" maxlength="50" required></label>
        <button :disabled="busy">申请管理员核验</button>
      </form>
      <p v-for="r in info.requests" :key="r.id">{{r.old_student_id}} · {{({pending:'待管理员核验',approved:'已关联',rejected:'已退回'})[r.status]}} {{r.reason}}</p>
      <div v-if="info.identities.length>1"><h3>选择办理身份</h3><button v-for="a in info.identities" :key="a.id" :disabled="busy || a.id===info.current_id" @click="switchTo(a.id)">{{a.name}} · {{a.student_id}} · {{a.id===info.primary_id?'主身份':'历史身份'}}</button></div>
      <details v-if="info.notices.length"><summary>账号活跃提醒</summary><p v-for="n in info.notices" :key="String(n.created_at)">{{String(n.created_at).slice(0,10)}} · {{({warn:'长期未登录，请确认仍在使用',sleep:'账号已转为休眠',wake:'已凭密码恢复使用'})[n.operation]}}</p></details>
    </template>
  </section>
</template>
<script setup>
import {ref,onMounted} from 'vue'
const props=defineProps({role:{type:String,required:true},registration:Boolean})
const info=ref(null),old=ref(''),password=ref(''),student=ref(''),busy=ref(false),error=ref(''),message=ref('')
const tokenKey=props.role==='referee'?'refereeToken':'playerToken'
const base=(import.meta.env.VITE_API_BASE_URL||'').replace(/\/+$/,'')+'/api'
async function api(path,data,token=localStorage.getItem(tokenKey)){
  const response=await fetch(base+path,{method:data?'POST':'GET',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},...(data?{body:JSON.stringify(data)}:{})})
  const body=await response.json()
  if(!response.ok)throw Error(body.message||'请求失败')
  return body.data
}
async function run(fn){if(busy.value)return;busy.value=true;error.value=message.value=''
  try{await fn()}catch(e){error.value=e.message}finally{busy.value=false}}
async function load(){info.value=await api('/account-lifecycle/me')}
function rename(){return run(async()=>{
  let token=localStorage.getItem(tokenKey)
  if(props.registration)token=(await api('/'+props.role+'/login',{student_id:old.value,password:password.value},null)).token
  await api('/account-lifecycle/student-id',{student_id:student.value,current_password:password.value},token)
  password.value='';localStorage.removeItem(tokenKey)
  if(props.role==='referee')localStorage.removeItem('refereeInfo')
  window.location.assign(props.role==='referee'?'/referee-login':'/login?notice=changed')
})}
function request(){return run(async()=>{await api('/account-lifecycle/requests',{old_student_id:old.value});old.value='';await load();message.value='申请已送交管理员核验'})}
function switchTo(id){return run(async()=>{const account=await api('/account-lifecycle/switch',{id});localStorage.setItem(tokenKey,account.token)
  if(props.role==='referee'){const {token,...profile}=account;localStorage.setItem('refereeInfo',JSON.stringify({...profile,referee_id:profile.id}))}
  window.location.assign(props.role==='referee'?'/referee-dashboard':'/dashboard')
})}
onMounted(()=>{if(!props.registration)run(load)})
</script>
<style scoped>
.identities{margin:1rem 0;padding:1rem;border:1px solid #cbd5df;border-radius:.6rem;background:white;color:#213347}.identities h2{margin-top:0;font-size:1.15rem}.identities form,.identities label{display:grid;gap:.4rem}.identities form{gap:.7rem;margin:1rem 0}.identities input,.identities button{padding:.55rem;font:inherit}.identities .error{color:#9f2931}
</style>
