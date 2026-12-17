const fs = require('node:fs');
const path = require('node:path');

module.exports = async ({ api, refs, season, comp, teams, password, cache, base, playerPort, connection }) => {
  const day = n => new Date(Date.now() + 8 * 3600000 + n * 86400000).toISOString().slice(0, 10);
  const external = [];
  for (let i = 1; i <= 2; i++) external.push(await api('/officials/external', { name: '删除验收助理裁判员' + i }));
  const common = { match_type: comp.league_type, team_a_id: teams[0], team_b_id: teams[1], match_date: day(2), match_time: '17:35', venue: '嘉定人草' };
  const assigned = { main_referee_id: refs[0].id, assistant1_id: 'external:' + external[0].id, assistant2_id: 'external:' + external[1].id, fourth_official_id: refs[1].id, supervisor_id: refs[0].id };
  const matches = [];
  async function create(field_order, label, extra = {}) {
    const match = await api('/schedule', { ...common, field_order, ...extra });
    matches.push({ id: match.id, field_order, label, url: base + '/admin-schedule/' + match.id });
    return match;
  }
  async function signup(match) {
    await api('/match-signups/' + match.id, { action: 'save', intentions: ['main'], revision: 0, schedule_revision: match.schedule_revision }, 'PUT', refs[0].token);
  }
  await create('D1', '未报名、未选派，可以删除');
  await signup(await create('D2', '已有裁判报名，可以删除'));
  await create('D3', '完整选派、裁判员兼任裁判监督，可以删除', assigned);
  const reported = await create('D4', '已有报名、裁判员草稿、已提交裁判监督报告，可以一起删除', assigned);
  await signup(reported);
  await api('/report/schedule/' + reported.id + '/main', { home_score: 0, away_score: 0, stats: [{ role: 'main', running_distance_m: 5000 }] }, 'POST', refs[0].token);
  await api('/report/schedule/' + reported.id + '/supervisor', { reviews: ['main', 'assistant1', 'assistant2', 'fourth'].map(target_role => ({ target_role, score: 8, advice: '本地删除验收' })) }, 'POST', refs[0].token);
  await api('/report/schedule/' + reported.id + '/supervisor/submit', {}, 'POST', refs[0].token);
  await create('P1', '已过开球时间、未填报告，可以删除', { match_date: day(-1), ...assigned });
  const completed = await create('F1', '已结束，比分1比0、进球、红黄牌、执裁数据和双区提交报告，删除后全部不计数', { match_date: day(-3), ...assigned });
  const reportUrl = '/report/schedule/' + completed.id;
  const detail = await api(reportUrl);
  const scorer = detail.match_rosters.find(r => r.team_id === teams[0]).players[0];
  const opponent = detail.match_rosters.find(r => r.team_id === teams[1]).players[0];
  await api(reportUrl + '/main', {
    home_score: 1, away_score: 0,
    goals: [{ player_team_id: teams[0], credited_team_id: teams[0], team_player_id: scorer.id, goal_type: 'normal', minute_base: 20 }],
    cards: [{ team_id: teams[0], team_player_id: scorer.id, card_type: 'red', minute_base: 30 }, { team_id: teams[1], team_player_id: opponent.id, card_type: 'yellow', minute_base: 40 }],
    stats: [{ role: 'main', running_distance_m: 6000 }]
  }, 'POST', refs[0].token);
  await api(reportUrl + '/main/submit', {}, 'POST', refs[0].token);
  await api(reportUrl + '/supervisor', { reviews: ['main', 'assistant1', 'assistant2', 'fourth'].map(target_role => ({ target_role, score: 8, advice: '已结束比赛删除验收' })) }, 'POST', refs[0].token);
  await api(reportUrl + '/supervisor/submit', {}, 'POST', refs[0].token);
  const served = await create('S1', '已结束且已执行F1的红牌停赛；删除后恢复待执行场数', { match_date: day(-2), ...assigned });
  await api('/report/schedule/' + served.id + '/main', { home_score: 0, away_score: 0 }, 'POST', refs[0].token);
  await api('/report/schedule/' + served.id + '/main/submit', {}, 'POST', refs[0].token);
  const unknown = await create('U1', '开球时间待定，可以直接删除');
  // Only this synthetic fixture emulates a legacy schedule with no kickoff time.
  await connection.execute('UPDATE match_schedules SET match_time=NULL WHERE id=?', [unknown.id]);
  await signup(await create('QA1', '浏览器自动验收专用，验收后删除', assigned));
  const credentials = {
    warning: '仅本地随机数据库，全部为虚构资料。',
    admin: { username: 'competition-admin', password, url: base + '/admin-login' },
    referees: refs.map((r, i) => ({ student_id: 'LOCAL-REF-' + (i + 1), password, url: base + '/referee-login' })),
    season, matches, admin_url: base, player_url: `http://127.0.0.1:${playerPort}`
  };
  const file = path.join(cache, 'schedule-deletion-preview.seed');
  fs.writeFileSync(file, JSON.stringify(credentials, null, 2), { mode: 0o600 });
  const acceptance = path.join(cache, 'schedule-deletion-local-acceptance.txt');
  fs.writeFileSync(acceptance, `管理员入口：${base}/admin-login\n球员公开入口：http://127.0.0.1:${playerPort}/\n管理员：competition-admin\n密码：${password}\n裁判：LOCAL-REF-1、LOCAL-REF-2，密码同上。\n\n仅本机隔离数据库，全部为虚构资料。\n${matches.map(m => `${m.field_order}：${m.label}`).join('\n')}\n\n建议先检查F1的报告及公开比分，点击删除并取消；随后删除S1，检查停赛恢复为1场；最后删除F1，核对比分、进球、执裁数据及红黄牌不再计数。\n`, { mode: 0o600 });
  console.log('任意状态删除验收环境已就绪：' + base + '；本地凭据与步骤：' + acceptance);
};
