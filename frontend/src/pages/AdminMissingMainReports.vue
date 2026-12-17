<template>
  <main class="report-list">
    <RouterLink to="/admin-dashboard">返回管理员工作台</RouterLink>
    <h1>主裁报告催交清单</h1>
    <p>收录已选派主裁、已到排定结束时间且仍需提交主裁报告的比赛。只有开球时间或日期的场次，从北京时间次日零点起列入。待核完赛的场次也会列入。</p>

    <div class="tools">
      <label>赛季
        <select :value="seasonId" :disabled="!seasons.length || exporting" @change="selectSeason">
          <option v-if="!seasonId" value="">当前启用赛季</option>
          <option v-for="s in seasons" :key="s.id" :value="s.id">{{s.season_name}}</option>
        </select>
      </label>
      <button :disabled="loading || exporting" @click="load">刷新清单</button>
      <button class="export" :disabled="!data?.selected_season || loading || exporting" @click="exportList">
        {{exporting ? '正在导出…' : '导出 Excel'}}
      </button>
    </div>
    <p v-if="error" role="alert">{{error}}</p>
    <p v-if="loading" role="status">正在读取催交清单…</p>
    <template v-else-if="data">
      <p v-if="!data.selected_season">当前没有启用的赛季，可选择历史赛季查看。</p>
      <template v-else>
        <h2>{{data.selected_season.season_name}} · 待交 {{data.items.length}} 场</h2>
        <p v-if="!data.items.length">本赛季当前没有需要催交的主裁报告。</p>
        <div v-else class="table-wrap">
          <table aria-label="主裁报告催交清单">
            <thead><tr><th scope="col" v-for="label in headers" :key="label">{{label}}</th></tr></thead>
            <tbody>
              <tr v-for="m in data.items" :key="m.id">
                <td>{{m.match_date}}</td><td>{{m.time_label}}</td><td>{{m.field_order}}</td><td>{{m.match_type}}</td>
                <td>{{m.team_a}}</td><td>{{m.team_b}}</td><td>{{m.main_referee}}</td><td>{{m.status_label}}</td>
                <td><RouterLink :to="'/admin-schedule/'+m.id+'/report'">查看报告</RouterLink></td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
    </template>
  </main>
</template>

<script setup>
import {ref, watch, onBeforeUnmount} from 'vue'
import {useRoute, useRouter} from 'vue-router'
import {adminAPI} from '../api'
import {downloadBlob, exportError} from '../utils/download.js'

const headers = ['比赛日期','时间','场序','比赛类型','主队','客队','主裁判姓名','报告状态','操作']
const route = useRoute(), router = useRouter()
const seasons = ref([]), seasonId = ref(''), data = ref(null)
const error = ref(''), loading = ref(false), exporting = ref(false)
let requestId = 0

function selectSeason(event) {
  router.push({path:route.path, query:{season_id:event.target.value}})
}

async function load() {
  const id = ++requestId
  const selected = route.query.season_id
  loading.value = true
  data.value = null
  error.value = ''
  seasonId.value = selected || ''
  try {
    const response = await adminAPI.getMissingMainReports({season_id:selected})
    if (id !== requestId) return
    data.value = response.data
    seasons.value = response.data.seasons
    seasonId.value = response.data.selected_season?.id || ''
  } catch (e) {
    if (id === requestId) error.value = e.response?.data?.message || e.message
  } finally {
    if (id === requestId) loading.value = false
  }
}

async function exportList() {
  const season = data.value?.selected_season
  if (!season || exporting.value) return
  const id = requestId
  exporting.value = true
  error.value = ''
  try {
    const blob = await adminAPI.exportMissingMainReports({season_id:season.id})
    if (id === requestId) downloadBlob(blob, `主裁报告催交清单-${season.season_code}.xlsx`)
  } catch (e) {
    const message = await exportError(e)
    if (id === requestId) error.value = message
  } finally {
    exporting.value = false
  }
}

watch(() => route.query.season_id, load, {immediate:true})
onBeforeUnmount(() => requestId++)
</script>

<style scoped>
.report-list{max-width:1180px;margin:0 auto;padding:clamp(16px,3vw,36px);color:#172c3e}
h1{font-size:clamp(24px,4vw,34px);margin:20px 0 8px}h2{font-size:20px;margin:24px 0 12px}
p{line-height:1.6}.tools{display:flex;align-items:flex-end;flex-wrap:wrap;gap:12px;margin:20px 0}
label{display:grid;gap:4px}select,button{font:inherit;padding:8px 12px;border:1px solid #a9b9c4;border-radius:6px;background:#fff}
button{cursor:pointer}button.export{background:#1c5578;color:#fff}button:disabled{opacity:.55;cursor:default}
.table-wrap{overflow-x:auto;border:1px solid #c9d5dd;border-radius:8px;background:#fff}
table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:10px;border-bottom:1px solid #dbe3e8}
th{background:#ecf2f5}th,td:first-child,td:nth-child(2),td:last-child{white-space:nowrap}
</style>
