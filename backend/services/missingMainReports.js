const {transaction} = require('../utils/playerWorkflow');
const {resolveSeasonScope} = require('../utils/seasonScope');
const {displayMatchTime} = require('../utils/matchTime');
const {mainStarted, mainMissing} = require('../utils/matchCompletion');
const XLSX = require('xlsx');

const assignmentJoin = "LEFT JOIN match_official_assignments a ON a.schedule_id=s.id AND a.role='main'";
const overdue = `((a.id IS NOT NULL OR s.main_referee_id IS NOT NULL)
  AND s.postponement_status<>'pending' AND ${mainMissing}
  AND (s.match_date<DATE(UTC_TIMESTAMP()+INTERVAL 8 HOUR)
    OR (s.match_date=DATE(UTC_TIMESTAMP()+INTERVAL 8 HOUR)
      AND s.match_end_time<=TIME(UTC_TIMESTAMP()+INTERVAL 8 HOUR))))`;
const labels = {unsubmitted:'从未提交', draft:'草稿', returned:'退回待重交', revising:'修订中'};
const columns = [
  ['比赛日期','match_date',15], ['时间','time_label',17], ['场序','field_order',12],
  ['比赛类型','match_type',32], ['主队','team_a',28], ['客队','team_b',28],
  ['主裁判姓名','main_referee',18], ['报告状态','status_label',18]
];

async function list(seasonId) {
  return transaction(async connection => {
    const scope = await resolveSeasonScope(connection, seasonId);
    if (!scope.selected_season) return {...scope, items:[]};
    // A returned report retains its status while the main referee edits it. Read
    // only the main section's latest edit or return, ignoring assignment changes.
    const [rows] = await connection.execute(`
      SELECT s.id, DATE_FORMAT(s.match_date,'%Y-%m-%d') match_date, s.match_time, s.match_end_time,
        s.field_order, s.match_type, COALESCE(NULLIF(s.team_a_name_snapshot,''),home.team_name) team_a,
        COALESCE(NULLIF(s.team_b_name_snapshot,''),away.team_name) team_b,
        COALESCE(NULLIF(a.name_snapshot,''),NULLIF(s.main_referee_name_snapshot,''),r.name) main_referee,
        CASE WHEN mr.main_report_status='returned' THEN
          CASE WHEN (SELECT h.operation FROM report_section_history h WHERE h.report_id=mr.id
            AND h.section='main' AND h.operation IN ('return','save','revise','upload_image','remove_image')
            ORDER BY h.revision DESC LIMIT 1) IN ('save','revise','upload_image','remove_image')
            THEN 'revising' ELSE 'returned' END
        WHEN mr.main_report_submitted_at IS NOT NULL OR st.original_submission IS NOT NULL
          OR (pub.report_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM report_section_history h
            WHERE h.id=pub.source_history_id AND h.reason='管理员核对并导入裁判群报'))
          OR EXISTS (SELECT 1 FROM report_section_history h WHERE h.report_id=mr.id AND h.section='main' AND h.operation='submit')
          OR EXISTS (SELECT 1 FROM report_actor_events e WHERE e.report_id=mr.id AND e.operation='submit_main')
          THEN 'revising'
        WHEN ${mainStarted} THEN 'draft' ELSE 'unsubmitted' END report_status
      FROM match_schedules s
      ${assignmentJoin}
      LEFT JOIN team home ON home.id=s.team_a_id
      LEFT JOIN team away ON away.id=s.team_b_id
      LEFT JOIN referee r ON r.id=s.main_referee_id
      LEFT JOIN match_reports mr ON mr.schedule_id=s.id
      LEFT JOIN report_section_states st ON st.report_id=mr.id AND st.section='main'
      LEFT JOIN match_publications pub ON pub.report_id=mr.id
      WHERE s.season_id=? AND ${overdue}
      ORDER BY s.match_date, s.match_time IS NULL, s.match_time, s.field_order_sort, s.field_order, s.id`,
    [scope.selected_season.id]);
    const items = rows.map(({match_time, match_end_time, ...row}) => ({
      ...row, time_label:displayMatchTime(match_time, match_end_time), status_label:labels[row.report_status]
    }));
    return {...scope, items};
  });
}

function workbook(items) {
  const sheet = XLSX.utils.aoa_to_sheet([columns.map(([label]) => label),
    ...items.map(row => columns.map(([,key]) => row[key]))]);
  sheet['!cols'] = columns.map(([, ,width]) => ({wch:width}));
  sheet['!autofilter'] = {ref:sheet['!ref']};
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, '主裁报告催交清单');
  return XLSX.write(book, {bookType:'xlsx', type:'buffer'});
}

module.exports = {list, workbook, assignmentJoin, overdue};
