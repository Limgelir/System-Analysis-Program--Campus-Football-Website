import {test,expect} from '@playwright/test'
import {createRequire} from 'node:module'
import fs from 'node:fs/promises'
import path from 'node:path'
const require=createRequire(import.meta.url)
const mysql=require('../../../backend/node_modules/mysql2/promise')
const {template}=require('../../../backend/utils/editionFormat')

async function seed(c) {
  const insert=async(sql,args)=>(await c.execute(sql,args))[0].insertId
  const season=await insert("INSERT INTO seasons(season_code,season_name,start_date,end_date) VALUES ('P5-R','榜单验收赛季','2033-01-01','2033-06-30')",[])
  const kind='友谊杯8人制',title='友谊杯八人制 · 本地验收'
  const cid=await insert('INSERT INTO season_competitions(season_id,league_type,rules_text) VALUES (?,?,?)',[season,kind,'验收规程'])
  const teams=[]
  for(const team_name of ['经管学院','交通学院','建筑学院','启迪书院','国豪书院','土木学院']){
    const id=await insert('INSERT INTO team(season_id,league_type,team_name) VALUES (?,?,?)',[season,kind,team_name])
    teams.push({id,identity_team_id:id,team_name,season_id:season})
  }
  const format=template('friendship'),stage=format.stages[0]
  format.pending=[];stage.groups[0]={...stage.groups[0],size:6,teams:teams.map(t=>t.id)};stage.reapply=true
  const eid=await insert('INSERT INTO competition_editions(title,draft,published_version) VALUES (?,?,1)',[title,JSON.stringify(format)])
  await c.execute('INSERT INTO edition_terms VALUES (?,?,?)',[cid,eid,season])
  for(const t of teams)await c.execute('INSERT INTO edition_team_links VALUES (?,?,?,?)',[t.id,eid,season,t.id])
  const names=['球员甲','球员乙','球员丙','球员丁','球员戊','球员己'],matches=[]
  const [[admin]]=await c.query("SELECT id FROM admin WHERE username='e2e-admin'")
  for(const [h,a,hs,as,manual] of [[0,1,2,0],[2,3,1,0],[4,5,0,0],[0,2,3,1],[1,4,2,0],[3,5,1,0],[0,4,1,0,true],[1,3,1,1],[2,5,1,0,true]]) {
    const home=teams[h],away=teams[a],field='Y'+(matches.length+1)
    const id=await insert(`INSERT INTO match_schedules(season_id,match_type,team_a_id,team_b_id,team_a_name_snapshot,team_b_name_snapshot,match_date,field_order)
      VALUES (?,?,?,?,?,?,'2020-01-01',?)`,[season,kind,home.id,away.id,home.team_name,away.team_name,field])
    const tag={id,field_order:field,stage_key:stage.id,group_key:'A',home:home.team_name,away:away.team_name}
    matches.push(tag)
    await c.execute('INSERT INTO edition_fixture_tags(schedule_id,edition_id,stage_key,stage_name,group_key) VALUES (?,?,?,?,?)',[id,eid,stage.id,stage.name,'A'])
    const goals=[]
    for(const [team,index,n] of [[home,h,hs],[away,a,as]])for(let i=0;i<n;i++)goals.push({team_id:team.id,credited_team_id:team.id,player_id:index+100,player_name:names[index],goal_type:i===2?'penalty':'normal'})
    const score={home_score:hs,away_score:as,home_penalty_score:hs===as?4:0,away_penalty_score:hs===as?3:0}
    if(manual){
      await c.execute('UPDATE match_schedules SET completion_confirmed_at=UTC_TIMESTAMP(),schedule_revision=1 WHERE id=?',[id])
      await c.execute("INSERT INTO schedule_completion_events(schedule_id,schedule_revision,confirmed,actor_role,actor_id,score_snapshot,changed_at) VALUES (?,1,1,'admin',?,?,NOW())",[id,admin.id,JSON.stringify(score)])
    }else{
      await c.execute("UPDATE match_reports SET main_report_status='submitted' WHERE schedule_id=?",[id])
      const [[report]]=await c.execute('SELECT id FROM match_reports WHERE schedule_id=?',[id])
      if(field==='Y1'){
        const batch=await insert('INSERT INTO team_roster_batches(team_id,season_id,version_no) VALUES (?,?,1)',[home.id,season])
        const [[account]]=await c.execute("SELECT id FROM player_accounts WHERE student_id='GENDER-LEGACY'")
        const roster=await insert("INSERT INTO team_player(team_id,roster_batch_id,jersey_number,player_name,player_account_id) VALUES (?,?,'10','旧版进球队员',?)",[home.id,batch,account.id])
        const prior={data:{home_score:1,away_score:0,home_penalty_score:0,away_penalty_score:0,goals:[{team_player_id:roster,player_team_id:home.id,credited_team_id:home.id,goal_type:'normal',player_name:'旧版进球队员',player_jersey_number:'10'}]}}
        await c.execute("INSERT INTO report_section_history(report_id,section,revision,version_no,operation,source_type,actor_admin_id,after_snapshot) VALUES (?,'main',1,1,'submit','admin_proxy',?,?)",[report.id,admin.id,JSON.stringify(prior)])
      }
      await c.execute('INSERT INTO match_publications(report_id,version_no,result_snapshot,published_at) VALUES (?,?,?,NOW())',[report.id,field==='Y1'?2:1,JSON.stringify({...score,goals})])
    }
  }
  const snapshot={title,terms:[{id:cid,season_id:season,season_name:'榜单验收赛季',league_type:kind}],teams,format,matches}
  await c.execute('INSERT INTO edition_versions VALUES (?,1,?,?,?,NOW())',[eid,JSON.stringify(snapshot),'本地演示',admin.id])
  const other=await insert('INSERT INTO season_competitions(season_id,league_type,rules_text) VALUES (?,?,?)',[season,'另一项赛事','隔离开关验收'])
  const otherEdition=await insert('INSERT INTO competition_editions(title,draft,published_version) VALUES (?,?,1)',['独立测试届次',JSON.stringify(template('blank'))])
  await c.execute('INSERT INTO edition_terms VALUES (?,?,?)',[other,otherEdition,season])
  await c.execute('INSERT INTO edition_versions VALUES (?,1,?,?,?,NOW())',[otherEdition,JSON.stringify({...snapshot,terms:[{id:other,season_id:season}],teams:[],matches:[]}), '本地演示',admin.id])
  return {cid,eid,season,other}
}

test('逐赛事开关、后台预览、访客三榜、裁定与移动页面',async({page,browser,request})=>{
  const {DB_HOST:host,DB_PORT:port,DB_USER:user,DB_PASSWORD:password,DB_NAME:database,E2E_PLAYER_URL:playerUrl}=process.env
  if(!database?.endsWith('_test')||!['localhost','127.0.0.1','::1'].includes(host))throw Error('只允许隔离测试库')
  const c=await mysql.createConnection({host,port:Number(port||3306),user,password,database})
  let seeded
  try{seeded=await seed(c)}finally{await c.end()}
  const {cid,eid,season}=seeded,endpoint='/api/public/competitions/'+cid+'/rankings'
  const service=require('../../../backend/services/editionRankingService')
  try {
    const preview=await service.read(eid,true)
    expect(preview.counts.standings.count).toBe(9)
  } finally { await require('../../../backend/db').end() }
  const boards=async()=>(await (await request.get(endpoint)).json()).data
  expect(await boards()).toMatchObject({visible:{standings:false,scorers:false,cleanSheets:false},boards:{}})
  expect((await request.get('/api/competitions/editions/'+eid+'/rankings')).status()).toBe(401)
  await page.goto('/admin-login');await page.getByPlaceholder('请输入用户名').fill('e2e-admin');await page.getByPlaceholder('请输入密码',{exact:true}).fill(process.env.E2E_PASSWORD)
  await page.getByRole('button',{name:'登录',exact:true}).click();await expect(page).toHaveURL(/admin-dashboard$/)
  await page.goto('/admin-editions');await page.getByLabel('选择赛事').selectOption(String(cid))
  await page.getByRole('button',{name:'榜单与晋级'}).click()
  await expect(page.getByRole('heading',{name:'积分榜',exact:true})).toBeVisible()
  const adminPanel=page.getByRole('region',{name:'赛事榜单'})
  for(const [label,count] of [['射手榜','7 / 9'],['球队零封榜','9 / 9'],['积分榜','9 / 9']]){
    await adminPanel.getByRole('button',{name:label,exact:true}).click()
    await expect(adminPanel.locator('.coverage b')).toHaveText(count)
  }
  const selectBoard=name=>page.getByRole('checkbox',{name,exact:true})
  const showPreview=page.getByRole('button',{name:'预览球员端'})
  const draft=page.getByRole('region',{name:'球员端预览'})
  const publish=draft.getByRole('button',{name:'发布到球员端'})
  await expect(page.getByText('当前展示：全部隐藏')).toBeVisible()
  await expect(publish).toHaveCount(0)
  await selectBoard('积分榜').check()
  const capture=page.waitForResponse(res=>res.url().endsWith('/rankings/preview')&&res.request().method()==='POST')
  await showPreview.click()
  const reply=await capture
  const proof=(await reply.json()).data
  const adminUrl='/api/competitions/editions/'+eid+'/rankings'
  const headers={authorization:await reply.request().headerValue('authorization')}
  const selection=reply.request().postDataJSON()
  expect((await request.post(adminUrl+'/preview',{data:selection})).status()).toBe(401)
  const names=['standings','scorers','cleanSheets']
  for(let mask=0;mask<8;mask++){
    const visible=Object.fromEntries(names.map((name,i)=>[name,Boolean(mask & (1<<i))]))
    const response=await request.post(adminUrl+'/preview',{headers,data:{...selection,visible}})
    expect(response.status()).toBe(200)
    const {data}=await response.json()
    expect(Object.keys(data.boards)).toEqual(names.filter(name=>visible[name]))
    expect(data).not.toHaveProperty('counts')
  }
  expect((await request.put(adminUrl,{headers,data:selection})).status()).toBe(409)
  expect((await request.put(adminUrl,{headers,data:{...selection,visible:{...selection.visible,scorers:true},preview_token:proof.preview_token}})).status()).toBe(409)
  await expect(draft.getByRole('heading',{name:'积分榜',exact:true})).toBeVisible()
  await expect(draft.getByRole('button',{name:'射手榜',exact:true})).toHaveCount(0)
  await expect(draft.locator('.coverage,.rank-note,.rank-sub,.pending')).toHaveCount(0)
  expect((await boards()).boards).toEqual({})
  await selectBoard('球队零封榜').check()
  await expect(draft).toHaveCount(0)
  await selectBoard('球队零封榜').uncheck()
  await showPreview.click();await publish.click()
  await expect.poll(async()=>Object.keys((await boards()).boards)).toEqual(['standings'])
  expect((await request.put(adminUrl,{headers,data:{...selection,preview_token:proof.preview_token}})).status()).toBe(409)
  for(const name of ['射手榜','球队零封榜'])await page.getByRole('checkbox',{name,exact:true}).check()
  await showPreview.click()
  await expect(draft.getByRole('button',{name:'射手榜',exact:true})).toBeVisible()
  await expect(draft.getByRole('button',{name:'球队零封榜',exact:true})).toBeVisible()
  expect(Object.keys((await boards()).boards)).toEqual(['standings'])
  await publish.click()
  await expect.poll(async()=>Object.keys((await boards()).boards).length).toBe(3)
  const published=await boards()
  expect(published).not.toHaveProperty('counts')
  expect(published.boards.standings[0]).not.toHaveProperty('expected')
  expect(published.boards.standings[0].rows[0]).not.toHaveProperty('reason')
  const played=rows=>rows.reduce((sum,row)=>sum+row.played,0)/2
  const groupMatches=async()=>played((await boards()).boards.standings.flatMap(group=>group.rows))
  const other=await request.get('/api/public/competitions/'+seeded.other+'/rankings')
  expect((await other.json()).data.boards).toEqual({})
  const guest=await browser.newPage({viewport:{width:1140,height:850}})
  try{
    await guest.goto(playerUrl+'/public');await guest.getByLabel('查询赛季').selectOption(String(season))
    await guest.getByRole('link',{name:/查看榜单、赛制和签表/}).click()
    const panel=guest.getByRole('region',{name:'赛事榜单'})
    const output=process.env.RANKINGS_PREVIEW_DIR
    if(output) await fs.mkdir(output,{recursive:true})
    await guest.getByRole('button',{name:'赛制与签表',exact:true}).click()
    await expect(panel).toHaveCount(0)
    await guest.getByRole('button',{name:'赛事榜单',exact:true}).click()
    for(const [key,label] of [['standings','积分榜'],['scorers','射手榜'],['cleanSheets','球队零封榜']]){
      await panel.getByRole('button',{name:label,exact:true}).click()
      await expect(panel.getByRole('heading',{name:label,exact:true})).toBeVisible()
      await expect(panel.getByRole('table')).toBeVisible()
      await expect(panel.locator('.coverage,.rank-note,.rank-sub,.pending')).toHaveCount(0)
      if(output)await panel.screenshot({path:path.join(output,'blue-white-'+key+'.png'),animations:'disabled'})
    }
    await guest.setViewportSize({width:390,height:844});await panel.getByRole('button',{name:'积分榜',exact:true}).click()
    expect(await guest.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
    const points=await panel.getByRole('columnheader',{name:'积分',exact:true}).boundingBox()
    expect(points.x+points.width).toBeLessThanOrEqual(390)
    if(output)await panel.screenshot({path:path.join(output,'blue-white-standings-mobile.png'),animations:'disabled'})
    await panel.getByRole('button',{name:'展开胜平负等数据'}).click()
    await expect(panel.getByRole('columnheader',{name:'点胜'})).toBeVisible()
    await page.getByText(/逐场核对与统计裁定/).click();await page.getByLabel('筛选场次').fill('Y1')
    await page.getByRole('button',{name:'按原赛果',exact:true}).click();await page.getByLabel('场次处理').selectOption('awarded')
    await page.getByLabel('实踢进球是否计入射手榜').selectOption('retain')
    await page.getByLabel('实踢进球来源').selectOption({label:'v1 · 1–0 · 1 条进球明细'})
    await page.getByLabel('裁定依据').fill('保留首版正式报告中的实踢进球');await page.getByRole('button',{name:'保存场次裁定'}).click()
    await expect.poll(async()=>(await boards()).boards.scorers.find(g=>g.name==='旧版进球队员')?.goals).toBe(1)
    expect(played((await boards()).boards.cleanSheets)).toBe(8)
    expect(await groupMatches()).toBe(9)
    await page.getByRole('button',{name:'行政判胜',exact:true}).click()
    await page.getByLabel('实踢进球是否计入射手榜').selectOption('exclude');await page.getByRole('button',{name:'保存场次裁定'}).click()
    await expect.poll(async()=>(await boards()).boards.scorers.some(g=>g.name==='旧版进球队员')).toBe(false)
    await page.getByRole('button',{name:'行政判胜',exact:true}).click();await page.getByLabel('场次处理').selectOption('void')
    await page.getByLabel('裁定依据').fill('本地验收取消成绩');await page.getByRole('button',{name:'保存场次裁定'}).click()
    await expect.poll(groupMatches).toBe(8)
    await selectBoard('射手榜').uncheck()
    await showPreview.click()
    await expect(draft.getByRole('button',{name:'射手榜',exact:true})).toHaveCount(0)
    expect((await boards()).boards.scorers).toBeDefined()
    await publish.click()
    await expect.poll(async()=>(await boards()).boards.scorers).toBeUndefined()
    await guest.reload();await expect(panel.getByRole('button',{name:'射手榜',exact:true})).toHaveCount(0)
    await expect(panel.getByRole('button',{name:'球队零封榜',exact:true})).toBeVisible()
    await selectBoard('积分榜').uncheck();await showPreview.click()
    await expect(draft.getByRole('heading',{name:'球队零封榜',exact:true})).toBeVisible()
    await publish.click()
    await expect.poll(async()=>Object.keys((await boards()).boards)).toEqual(['cleanSheets'])
    await guest.reload();await expect(panel.getByRole('heading',{name:'球队零封榜',exact:true})).toBeVisible()
    await expect(panel.getByRole('button',{name:'积分榜',exact:true})).toHaveCount(0)
    await selectBoard('球队零封榜').uncheck()
    await showPreview.click()
    await expect(draft.getByText('发布后，球员端将隐藏本届全部榜单。')).toBeVisible()
    await expect(draft.getByRole('table')).toHaveCount(0)
    expect(Object.keys((await boards()).boards)).toEqual(['cleanSheets'])
    await publish.click()
    await expect.poll(async()=>(await boards()).boards).toEqual({})
    await guest.reload();await expect(guest.getByRole('heading',{name:'友谊杯八人制 · 本地验收',exact:true})).toBeVisible()
    await expect(panel).toHaveCount(0)
    await expect(guest.getByRole('button',{name:'赛事榜单',exact:true})).toHaveCount(0)
  }finally{await guest.close()}
})
