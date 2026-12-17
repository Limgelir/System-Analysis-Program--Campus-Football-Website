import { test, expect } from '@playwright/test'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
const require = createRequire(import.meta.url)
const mysql = require('../../../backend/node_modules/mysql2/promise')
const xlsx = require('../../../backend/node_modules/xlsx')
let fixture
async function connection() {
  if (process.env.REFWEB_E2E !== '1' || !process.env.DB_NAME?.startsWith('tj_refweb_e2e_')) throw Error('仅限隔离E2E库')
  return mysql.createConnection({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME })
}
test.beforeAll(async () => {
  const c = await connection()
  try { fixture = await require('../../../backend/scripts/seedCompetitionRosterExport')(c, { active: true }) }
  finally { await c.end() }
})
for (const mobile of [false, true]) test(`赛事名单下载与报名裁判学院（${mobile ? '手机' : '桌面'}）`, async ({ page }) => {
  if (mobile) await page.setViewportSize({ width: 390, height: 844 })
  const errors = []; page.on('pageerror', e => errors.push(e.message))
  await page.goto('/admin-login')
  await page.getByPlaceholder('请输入用户名').fill('e2e-admin')
  await page.getByPlaceholder('请输入密码', { exact: true }).fill(process.env.E2E_PASSWORD)
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(page).toHaveURL(/admin-dashboard$/)
  await page.goto('/admin-seasons')
  const region = page.getByRole('region', { name: '赛事队员信息导出' })
  const button = region.getByRole('button', { name: '导出大联赛队员 CSV', exact: true })
  await expect(button).toBeVisible()
  async function downloadRows() {
    const event = page.waitForEvent('download'); await button.click(); const download = await event
    expect(await download.failure()).toBeNull()
    expect(download.suggestedFilename()).toBe('赛事队员导出与裁判学院验收-大联赛-队员信息.csv')
    const bytes = await readFile(await download.path())
    expect([...bytes.subarray(0, 3)]).toEqual([239, 187, 191])
    const wb = xlsx.read(bytes.toString('utf8').replace(/^\uFEFF/, ''), { type: 'string', raw: true })
    return xlsx.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' })
  }
  const rows = await downloadRows()
  expect(rows).toHaveLength(4)
  expect(rows.find(r => r['姓名'] === '全标签队员')['担任职务及标签']).toBe('负责人、队长、守门员、外援、运训、足球特长生')
  expect(rows.find(r => r['姓名'] === '导入队员')['学号']).toBe('00123456789012345678')
  // An unsaved settings edit does not change the export or submit the form.
  const training = page.locator('.competition-settings').filter({ has: page.locator('legend').filter({ hasText: /^大联赛$/ }) }).getByLabel('使用运训标签')
  await training.uncheck()
  expect((await downloadRows())[0]).toHaveProperty('运训')
  await expect(training).not.toBeChecked(); await training.check()
  await page.route('**/competition-roster/export?*', route => route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ message: '该赛事暂无当前生效的正式队员名单' }) }))
  await button.click(); await page.getByRole('alertdialog').filter({hasText:'暂无当前生效'}).getByRole('button',{name:'知道了'}).click()
  await expect(button).toBeEnabled(); await page.unroute('**/competition-roster/export?*')
  expect(await downloadRows()).toHaveLength(4); await expect(region.getByRole('alert')).toHaveCount(0)
  await region.scrollIntoViewIfNeeded()
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBeTruthy()
  await page.screenshot({ path: `test-results/competition-roster-${mobile ? 'mobile' : 'desktop'}.png` })
  await page.goto(`/admin-assignments?view=all&season_id=${fixture.seasonId}`)
  const day = page.locator('.match-day').filter({ has: page.locator('#match-' + fixture.matches.A05) })
  await expect(day.locator('.registrant').filter({ hasText: '张裁判' })).toContainText('学院：建筑与城市规划学院')
  await expect(day.locator('.registrant').filter({ hasText: '李助理' })).toContainText('学院：土木工程学院')
  await expect(day.locator('.registrant').filter({ hasText: '王助理' })).toContainText('学院：未填写')
  await day.locator('.registrants').scrollIntoViewIfNeeded()
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBeTruthy()
  await page.screenshot({ path: `test-results/assignment-college-${mobile ? 'mobile' : 'desktop'}.png` })
  await page.reload()
  await expect(day.locator('.registrant').filter({ hasText: '张裁判' })).toContainText('学院：建筑与城市规划学院')
  expect(errors).toEqual([])
})
