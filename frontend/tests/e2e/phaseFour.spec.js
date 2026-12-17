import {test,expect} from '@playwright/test'
import {createRequire} from 'node:module'
const mysql=createRequire(import.meta.url)('../../../backend/node_modules/mysql2/promise')

test('管理员选择学籍来源、保存和公开赛制，球员申请关联并切换历史身份',async({page,browser})=>{
  if(process.env.REFWEB_E2E!=='1'||!process.env.DB_NAME.startsWith('tj_refweb_e2e_'))throw Error('仅限本地隔离验收')
  const password=process.env.E2E_PASSWORD,playerURL=process.env.E2E_PLAYER_URL
  const faults=[]
  page.on('pageerror',error=>faults.push(error.message))
  async function api(path,body,token){
    const res=await page.request.post('/api'+path,{data:body,headers:token?{Authorization:'Bearer '+token}:{}})
    expect(res.ok(),path+' '+await res.text()).toBeTruthy();return (await res.json()).data
  }
  const admin=await api('/admin/login',{username:'e2e-admin',password})
  const spring=await api('/season',{season_code:'P4-E-A',season_name:'网页样例秋季',start_date:'2038-01-01',end_date:'2038-05-01',is_active:true},admin.token)
  const c=await mysql.createConnection({host:process.env.DB_HOST,port:Number(process.env.DB_PORT||3306),user:process.env.DB_USER,password:process.env.DB_PASSWORD,database:process.env.DB_NAME})
  let competition
  try{
    competition=(await c.execute("INSERT INTO season_competitions(season_id,league_type,rules_text) VALUES (?,'小联赛','网页验收')",[spring.id]))[0].insertId
    for(const name of ['网页甲','网页乙'])await c.execute("INSERT INTO team(season_id,team_name,league_type) VALUES (?,?,'小联赛')",[spring.id,name])
    await c.execute(`INSERT INTO referee(student_id,name,grade,target_level,password_hash,password_changed_at)
      SELECT 'P4-E-REF-OLD','换号验收裁判',grade,target_level,password_hash,NOW() FROM referee WHERE student_id='E2E-1'`)
  }finally{await c.end()}
  for(const student_id of ['P4-E-NEW','P4-E-OLD'])await api('/player/register',{student_id,name:'网页验收',college:'土木工程学院',gender:'male',password,password_confirm:password})
  await page.goto('/admin-login');await page.getByPlaceholder('请输入用户名').fill('e2e-admin');await page.getByPlaceholder('请输入密码',{exact:true}).fill(password)
  await page.getByRole('button',{name:'登录',exact:true}).click();await expect(page).toHaveURL(/admin-dashboard$/)
  await page.goto('/admin-seasons');await page.getByPlaceholder('例如：2025-fall').fill('P4-E-B');await page.getByPlaceholder('例如：2025秋').fill('网页样例春季')
  await page.locator('input[type=date]').nth(0).fill('2039-01-01');await page.locator('input[type=date]').nth(1).fill('2039-05-01')
  await page.getByRole('button',{name:'创建赛季',exact:true}).click()
  await page.getByLabel('沿用有效的历史审核').check();await expect(page.getByRole('button',{name:'确认创建'})).toBeDisabled()
  await page.getByLabel('网页样例秋季',{exact:true}).check();await page.getByRole('button',{name:'确认创建'}).click()
  await expect(page.getByText('网页样例春季',{exact:true}).first()).toBeVisible()
  await page.goto('/admin-editions');await page.getByLabel('选择赛事').selectOption(String(competition))
  await page.getByLabel('新届次名称').fill('样例联赛公开赛制');await page.getByLabel('起始模板').selectOption('friendship');await page.getByRole('button',{name:'建立届次'}).click()
  await page.getByRole('button',{name:'赛制草稿',exact:true}).click()
  await page.getByLabel('待负责人确认的事项').fill('')
  await page.getByLabel('队数',{exact:true}).fill('2')
  await page.getByText('选择本届参赛队',{exact:false}).click()
  await page.getByLabel('网页甲',{exact:true}).check();await page.getByLabel('网页乙',{exact:true}).check()
  await page.getByLabel('多队同分部分分出后的重比').selectOption({label:'剩余球队重新比较'})
  await page.getByRole('button',{name:'保存赛制草稿'}).click();await expect(page.getByRole('status').filter({hasText:'已保存'})).toBeVisible()
  const guest=await browser.newPage();guest.on('pageerror',e=>faults.push(e.message))
  try{
    const url=playerURL+'/public/competitions/'+competition;await guest.goto(url)
    await expect(guest.getByText('样例联赛公开赛制',{exact:true})).toHaveCount(0)
    await page.getByRole('button',{name:'预览与发布'}).click();await page.getByLabel('发布依据及影响范围').fill('两队与规则已确认')
    page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'正式发布赛制'}).click();await expect(page.getByText(/已发布第 1 版/)).toBeVisible()
    await guest.reload();await expect(guest.getByRole('heading',{name:'样例联赛公开赛制'})).toBeVisible();await expect(guest.getByText('网页甲、网页乙')).toBeVisible()
    async function playerLogin(){
      await guest.goto(playerURL+'/login');await guest.locator('input[autocomplete=username]').fill('P4-E-NEW')
      await guest.locator('input[type=password]').fill(password);await guest.getByRole('button',{name:'登录',exact:true}).click();await expect(guest).toHaveURL(/dashboard/)
    }
    await playerLogin();await guest.goto(playerURL+'/identities');await guest.getByLabel('申请关联的旧学号').fill('P4-E-OLD')
    await guest.getByRole('button',{name:'申请管理员核验'}).click();await expect(guest.getByText(/待管理员核验/)).toBeVisible()
    await page.goto('/admin-account-lifecycle');await page.getByLabel('本人核验依据或退回原因').fill('网页验收核验')
    await page.getByRole('button',{name:'核验通过并关联'}).click();await expect(page.getByText(/已关联 · 网页验收核验/)).toBeVisible()
    await guest.goto(playerURL+'/identities');await expect(guest).toHaveURL(/login/);await playerLogin();await guest.goto(playerURL+'/identities')
    await guest.getByRole('button',{name:/P4-E-OLD.*历史身份/}).click();await expect(guest).toHaveURL(/dashboard/)
    await guest.goto(playerURL+'/identities');await expect(guest.getByRole('button',{name:/P4-E-OLD.*历史身份/})).toBeDisabled()
    await guest.getByRole('button',{name:/P4-E-NEW.*主身份/}).click();await expect(guest).toHaveURL(/dashboard/)
    await page.goto('/referee-register')
    await page.getByRole('link',{name:'换了学号？关联已有裁判账号'}).click()
    await page.getByLabel('旧学号',{exact:true}).fill('P4-E-REF-OLD')
    await page.getByLabel('旧账号密码').fill(password)
    await page.getByLabel('新登录学号').fill('E2E-P4-REF')
    await page.getByRole('button',{name:'验证并关联新学号'}).click()
    await expect(page).toHaveURL(/referee-login/)
    await page.getByPlaceholder('请输入学号').fill('E2E-P4-REF')
    await page.getByPlaceholder('请输入密码',{exact:true}).fill(password)
    await page.getByRole('button',{name:'登录',exact:true}).click()
    await expect(page).toHaveURL(/referee-dashboard/)
    expect(faults).toEqual([])
  }finally{await guest.close()}
})
