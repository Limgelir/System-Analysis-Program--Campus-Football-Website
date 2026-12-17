const fs=require('node:fs');
const path=require('node:path');

module.exports=async ({api,refs,season,comp,password,day,cache,base,playerPort,connection})=>{
  const teams=[];
  for (const name of ['完赛验收主队','完赛验收客队']) {
    const [team]=await connection.execute('INSERT INTO team(season_id,league_type,team_name) VALUES (?,?,?)',[season.id,comp.league_type,name]);
    teams.push(team.insertId);
  }
  const create=(order,options={})=>api('/schedule',{match_type:comp.league_type,field_order:order,team_a_id:teams[0],team_b_id:teams[1],
    match_date:day(-2),match_time:'15:00-16:00',venue:'樱花人草',fourth_required:false,main_referee_id:refs[0].id,
    supervisor_required:true,supervisor_id:refs[1].id,...options});
  const missing=await create('C1');
  await api('/schedule/completions',{action:'confirm',matches:[{id:missing.id,schedule_revision:missing.schedule_revision,score:{home_score:1,away_score:1,home_penalty_score:5,away_penalty_score:4}}]});
  await create('C2');
  const done=await create('C3',{supervisor_required:false,supervisor_id:null});
  await api('/report/schedule/'+done.id+'/main/submit',{},'POST',refs[0].token);
  const postponed=await create('C4');
  await api('/schedule/'+postponed.id+'/postponements',{mode:'pending',schedule_revision:postponed.schedule_revision});
  const draft=await create('C5');
  await api('/report/schedule/'+draft.id+'/main',{home_score:0,away_score:0},'POST',refs[0].token);
  const stop=path.join(cache,'phase-three-score-preview.stop');
  if (fs.existsSync(stop)) fs.unlinkSync(stop);
  fs.writeFileSync(path.join(cache,'phase-three-score-local-acceptance.md'),[
    '# 阶段三本地验收','','本次登录信息和场次仅供虚构的验收赛季使用。','',
    `- [管理员登录](${base}/admin-login)，账号 \`competition-admin\``,
    `- [裁判登录](${base}/referee-login)，主裁学号 \`LOCAL-REF-1\`，监督学号 \`LOCAL-REF-2\``,
    `- [访客查看球队赛果](http://127.0.0.1:${playerPort}/public/teams/${teams[0]})，选择“历史比赛”`,
    `- 本次密码为 \`${password}\``,'',
    '管理员首页初始显示已完赛缺报 1 场，缺主裁 1 份、监督 1 份，另有 2 场待核。','',
    '| 场序 | 可核对的行为 |','|---|---|',
    '| C1 | 人工登记 1∶1、点球 5∶4，主裁和监督均未提交。可直达报告或在详情查看人工确认记录。 |',
    '| C2 | 已过结束时间，两份报告均未提交。可由主裁单场确认，也可由管理员批量确认后撤销。 |',
    '| C3 | 无须监督，主裁已正式提交，自动认定完赛。 |',
    '| C4 | 已延期、时间待定。 |','| C5 | 主裁只存了草稿，进入待核。 |','',
    '在 .cache 目录创建 phase-three-score-preview.stop 空文件即可结束预览并清理本次随机测试库。',''
  ].join('\n'),{mode:0o600});
  console.log('阶段三本地预览已就绪。账号与场次见 .cache/phase-three-score-local-acceptance.md');
  await new Promise(resolve=>{
    const done=()=>{clearInterval(timer);resolve();};
    const timer=setInterval(()=>{if(fs.existsSync(stop)){fs.unlinkSync(stop);done();}},1000);
    process.once('SIGINT',done);process.once('SIGTERM',done);
  });
};
