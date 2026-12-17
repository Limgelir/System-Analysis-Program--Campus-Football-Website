import { test, expect } from '@playwright/test'
import { createRequire } from 'node:module'
const mysql = createRequire(import.meta.url)('../../../backend/node_modules/mysql2/promise')

test('管理员登记延期和冲突补赛，两站同步排期与历史', async ({page,context}) => {
  if (process.env.REFWEB_E2E !== '1' || !process.env.DB_NAME.startsWith('tj_refweb_e2e_')) throw Error('仅限隔离E2E库')
  const errors = []
  context.on('weberror', error => errors.push(error.error().message))
  const adminUrl = process.env.E2E_ADMIN_URL
  const api = async (path,data,token) => {
    const r = await page.request.post(adminUrl+'/api'+path,{data,headers:token?{Authorization:'Bearer '+token}:{}})
    expect(r.ok(),await r.text()).toBeTruthy()
    return (await r.json()).data
  }
  const credentials = {username:'e2e-admin',password:process.env.E2E_PASSWORD}
  const {token} = await api('/admin/login',credentials)
  const season = await api('/season',{season_code:'PP-BROWSER',season_name:'延期验收赛季',start_date:'2026-01-01',end_date:'2099-12-31',is_active:true},token)
  const c = await mysql.createConnection({host:process.env.DB_HOST,port:Number(process.env.DB_PORT||3306),user:process.env.DB_USER,password:process.env.DB_PASSWORD,database:process.env.DB_NAME})
  const teams = []
  try {
    await c.execute("INSERT INTO season_competitions(season_id,league_type) VALUES (?,'延期验收赛')",[season.id])
    for (const name of ['同济甲','同济乙']) teams.push((await c.execute("INSERT INTO team(season_id,team_name,league_type) VALUES (?,?,'延期验收赛')",[season.id,name]))[0].insertId)
  } finally { await c.end() }
  const base = {match_type:'延期验收赛',team_a_id:teams[0],team_b_id:teams[1],match_time:'15:00',venue:'樱花人草'}
  const first = await api('/schedule',{...base,field_order:'PY1',match_date:'2090-05-01'},token)
  await api('/schedule',{...base,field_order:'PY2',match_date:'2090-05-03'},token)
  await page.goto(adminUrl+'/admin-login')
  await page.getByPlaceholder('请输入用户名').fill(credentials.username)
  await page.getByPlaceholder('请输入密码',{exact:true}).fill(credentials.password)
  await page.getByRole('button',{name:'登录',exact:true}).click()
  await expect(page).toHaveURL(/admin-dashboard$/)
  await page.goto(adminUrl+'/admin-schedule')
  const row = page.getByRole('row').filter({has:page.getByRole('cell',{name:'PY1',exact:true})})
  await row.getByRole('button',{name:'延期',exact:true}).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button',{name:'登记延期'}).click()
  await expect(row).toContainText('延期，时间待定')
  const board = await context.newPage()
  await board.goto(adminUrl+'/admin-assignments')
  await board.getByRole('button',{name:'全部赛程'}).click()
  const editor = board.locator('#match-'+first.id)
  await expect(editor).toContainText('确定补赛时间，再重新选派裁判')
  await expect(editor.getByRole('button',{name:'保存选派'})).toHaveCount(0)
  const guest = await context.newPage()
  await guest.setViewportSize({width:390,height:844})
  await guest.goto(process.env.E2E_BASE_URL+'/public/teams/'+teams[0])
  const card = guest.locator('article.match-card').filter({hasText:'PY1'})
  await expect(card).toContainText('延期，时间待定')
  await page.getByLabel('排期状态').selectOption('pending')
  await page.getByRole('button',{name:'查询',exact:true}).click()
  await expect(page.getByRole('cell',{name:'PY2',exact:true})).toHaveCount(0)
  await row.getByRole('button',{name:'安排补赛'}).click()
  await dialog.getByLabel('补赛日期').fill('2090-05-03')
  await dialog.getByLabel('开球时间').fill('15:00')
  await dialog.getByRole('button',{name:'保存补赛安排'}).click()
  await expect(dialog.getByRole('alert')).toContainText('PY2')
  await dialog.getByRole('button',{name:'确认冲突并保存'}).click()
  await expect(dialog).toHaveCount(0)
  await page.getByRole('button',{name:'清空筛选'}).click()
  await expect(row).toContainText('2090-05-03（补赛）')
  await row.getByRole('button',{name:'延期记录'}).click()
  await expect(dialog.getByRole('listitem')).toHaveCount(2)
  await expect(dialog).toContainText('2090-05-01')
  await board.getByRole('button',{name:'刷新报名与选派'}).click()
  await expect(editor.getByRole('button',{name:'保存选派'})).toBeVisible()
  await guest.reload()
  await expect(card).toContainText('补赛 · 2090-05-03')
  expect(errors).toEqual([])
})
