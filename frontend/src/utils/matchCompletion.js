const labels={unsubmitted:'未提交',draft:'草稿未提交',returned:'已退回待重交',submitted:'已提交'}
export function formatCompletionScore(score) {
  if (!score) return ''
  const parts=[score.home_score+'∶'+score.away_score]
  if (score.forfeit_side && score.forfeit_side!=='none') parts.push(({home:'主队弃权',away:'客队弃权',both:'双方弃权'})[score.forfeit_side])
  if (score.home_penalty_score || score.away_penalty_score) parts.push('点球 '+score.home_penalty_score+'∶'+score.away_penalty_score)
  return parts.join(' · ')
}
export function completionDescription(info) {
  return {result:'已完赛（正式赛果）',report:'已完赛（报告已核实）',manual:'已完赛（人工确认）'}[info.source] || '已完赛'
}
export function completionReports(match) {
  return ['main','supervisor'].filter(role=>match.completion[role]).map(role=>{
    const label=role==='main'?'主裁':'监督'
    const state=match.completion[role]
    const official=match.officials?.find(a=>a.role===role)
    const responsible=official ? official.name_snapshot+(official.source_type==='external'?'（管理员代填）':'') : '岗位未选派'
    return {role,missing:state!=='submitted',text:label+' · '+labels[state]+' · '+responsible}
  })
}
