const fs = require('node:fs');
const path = require('node:path');

module.exports = async ({api,refs,season,comp,password,day,cache,base,playerPort,connection}) => {
  const teams = [];
  for (const name of ['验收主队','验收客队']) {
    const [team] = await connection.execute('INSERT INTO team(season_id,league_type,team_name) VALUES (?,?,?)',[season.id,comp.league_type,name]);
    teams.push(team.insertId);
  }
  const create = (order,offset) => api('/schedule',{field_order:order,match_type:comp.league_type,
    team_a_id:teams[0],team_b_id:teams[1],match_date:day(offset),match_time:'15:00-16:00',venue:'樱花人草',main_referee_id:refs[0].id});
  const first = await create('D1',1);
  await api('/match-signups/memberships/'+comp.id,{team_ids:[],revision:0},'PUT',refs[0].token);
  await api('/match-signups/'+first.id,{action:'save',intentions:['main'],revision:0,schedule_revision:first.schedule_revision},'PUT',refs[0].token);
  await create('D2',3);
  const pending = await create('D3',2);
  await api('/schedule/'+pending.id+'/postponements',{mode:'pending',schedule_revision:pending.schedule_revision});
  const locked = await create('D4',-1);
  await api('/report/schedule/'+locked.id+'/main',{home_score:0,away_score:0,stats:[],cards:[],goals:[]},'POST',refs[0].token);
  const stop = path.join(cache,'phase-two-preview.stop');
  if (fs.existsSync(stop)) fs.unlinkSync(stop);
  fs.writeFileSync(path.join(cache,'phase-two-local-acceptance.md'),[
    '# 阶段二本地验收','', '以下账号和比赛均为本次生成的虚构数据。','',
    `- [管理员登录](${base}/admin-login)，账号 \`competition-admin\``,
    `- [裁判登录](${base}/referee-login)，学号 \`LOCAL-REF-1\``,
    `- [球员端公开赛程](http://127.0.0.1:${playerPort}/public/teams/${teams[0]})，可直接查看`,
    `- 本次验收密码为 \`${password}\``,'',
    '打开管理员的「赛程管理」。D1 已有报名和主裁选派，可以用来试延期。D3 已延期，点「安排补赛」可填入新时间。',
    `将 D1 或 D3 补排到 ${day(3)} 15:00，可核对与 D2 的冲突并二次确认。D4 已保存报告草稿，可查看锁定提示。`,
    '', '结束预览时，在仓库的 .cache 目录创建 phase-two-preview.stop 空文件。服务会关闭并清理本次测试库。',''
  ].join('\n'),{mode:0o600});
  console.log('阶段二本地预览已就绪。账号和场次说明见 .cache/phase-two-local-acceptance.md');
  await new Promise(resolve => {
    function done() { clearInterval(timer); resolve(); }
    const timer = setInterval(()=>{ if (fs.existsSync(stop)) { fs.unlinkSync(stop); done(); } },1000);
    process.once('SIGINT',done); process.once('SIGTERM',done);
  });
};
