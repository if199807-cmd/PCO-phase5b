import {spawn} from 'node:child_process';
import {mkdirSync,writeFileSync} from 'node:fs';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright';

const root = fileURLToPath(new URL('..', import.meta.url));
const evidence = join(root, 'docs', 'business-round', 'evidence');
mkdirSync(evidence, {recursive: true});
const dataDir = mkdtempSync(join(tmpdir(), 'simax-business-accept-'));
const password = 'Business-Round-2026';
const port = 31958;

function start() {
  const child = spawn(process.execPath, ['start.mjs'], {
    cwd: root,
    env: {
      ...process.env,
      SIMAX_DATA_DIR: dataDir,
      SIMAX_ADMIN_USER: 'admin',
      SIMAX_ADMIN_PASSWORD: password,
      SIMAX_HOST: '127.0.0.1',
      SIMAX_PORT: String(port),
      SIMAX_ALLOWED_HOSTS: '127.0.0.1:' + port,
      SIMAX_PUBLIC_ORIGIN: '',
      SIMAX_SECURE_COOKIE: '0',
      SIMAX_TEST_MODE: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', chunk => { log += chunk; });
  child.stderr.on('data', chunk => { log += chunk; });
  return {child, log: () => log, base: 'http://127.0.0.1:' + port};
}
async function waitUp(server) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (server.child.exitCode != null) throw new Error(server.log());
    try { if ((await fetch(server.base + '/api/status')).ok) return; } catch {}
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error(server.log() || 'server did not start');
}
async function api(base, method, path, data, cookie, extra={}) {
  const headers = {'Content-Type': 'application/json', ...extra};
  if (cookie) headers.Cookie = cookie;
  if (method === 'POST' && ['customers', 'surveys', 'quotes', 'proposals'].includes(path.split('/')[0]))
    headers['Idempotency-Key'] = randomUUID();
  const response = await fetch(base + '/api/' + path, {
    method, headers, body: data === undefined ? undefined : JSON.stringify(data),
  });
  const value = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(method + ' ' + path + ' ' + response.status + ' ' + JSON.stringify(value));
  return {value, cookie: response.headers.get('set-cookie')?.split(';')[0] || cookie};
}

const server = start();
await waitUp(server);
const login = await api(server.base, 'POST', 'login', {username: 'admin', password});
const unit = (await api(server.base, 'POST', 'service-units', {
  name: '验收乙方', qualificationNo: 'LIC-UI', addr: '验收路1号', contact: '乙', phone: '13800000001', enabled: true,
}, login.cookie)).value;
const customer = (await api(server.base, 'POST', 'customers', {name: '验收客户', serviceUnitId: unit.id}, login.cookie)).value;
const survey = (await api(server.base, 'POST', 'surveys', {customerId: customer.id, name: '验收勘察', status: 'formal'}, login.cookie)).value;
const quote = (await api(server.base, 'POST', 'quotes', {
  customerId: customer.id, name: '验收报价', freq: 12, finalP: 1000, status: 'formal', surveyId: survey.id, surveyVersion: survey.version,
}, login.cookie)).value;
const proposal = (await api(server.base, 'POST', 'proposals', {
  customerId: customer.id, name: '验收方案', html: '<p>方案</p>', status: 'formal',
  surveyId: survey.id, surveyVersion: survey.version, quoteId: quote.id, quoteVersion: quote.version,
}, login.cookie)).value;
const draft = (await api(server.base, 'POST', 'contracts', {
  customerId: customer.id, name: 'HT-UI', surveyId: survey.id, surveyVersion: survey.version,
  quoteId: quote.id, quoteVersion: quote.version, proposalId: proposal.id, proposalVersion: proposal.version,
  serviceUnitId: unit.id, serviceUnitVersion: unit.version,
  partyB: {name: unit.name, license: unit.qualificationNo, addr: unit.addr, contact: unit.contact, phone: unit.phone},
  drugs: [{n: '溴敌隆蜡块毒饵'}],
}, login.cookie)).value;
const pdf = (await api(server.base, 'POST', 'files', {
  customerId: customer.id, type: 'application/pdf', base64: Buffer.from('%PDF-1.4\nui\n%%EOF\n').toString('base64'),
}, login.cookie)).value;
const contract = (await api(server.base, 'PUT', 'contracts/' + draft.id, {
  ...draft, signedFileId: pdf.id, signMode: 'offline', version: draft.version,
}, login.cookie)).value;
const assets = [];
for (const code of ['SE-10', 'SE-2', 'SE-1']) {
  assets.push((await api(server.base, 'POST', 'facilities', {
    customerId: customer.id, code, type: '鼠饵站', status: 'active',
  }, login.cookie)).value);
}
const order = (await api(server.base, 'POST', 'workorders', {
  contractId: contract.id, no: 'WO-UI', name: 'WO-UI', date: '2026-12-16',
}, login.cookie)).value;
await api(server.base, 'POST', 'workorders/' + order.id + '/tasks/initialize', undefined, login.cookie);
const done = assets.find(item => item.code === 'SE-1');
await api(server.base, 'PUT', 'workorders/' + order.id + '/inspections/' + done.id, {
  status: '已检查', counts: {'盗食情况': '无盗食'}, actions: ['更换诱饵'], materials: {bait: 20}, materialUnits: {bait: 'g'},
  materialProducts: {bait: {name: '溴敌隆蜡块毒饵', source: 'contract', auto: true}},
}, login.cookie, {'Idempotency-Key': randomUUID()});

const browser = await chromium.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: true,
});
const context = await browser.newContext({viewport: {width: 1440, height: 1100}, bypassCSP: true, acceptDownloads: true});
const page = await context.newPage();
const errors = [];
page.on('pageerror', error => errors.push(String(error)));
page.on('dialog', dialog => dialog.accept());
let signed = false;
async function signIn(path) {
  if (!signed) {
    await page.goto(server.base + '/PCO工作台.html', {waitUntil: 'domcontentloaded'});
    if (await page.locator('#sxaSharedName').count()) {
      await page.locator('#sxaSharedName').fill('admin');
      await page.locator('#sxaSharedPassword').fill(password);
      const navigated = page.waitForNavigation({waitUntil: 'domcontentloaded', timeout: 20000}).catch(() => null);
      await page.locator('#sxaSharedForm button[type=submit]').click();
      await navigated;
      if (await page.locator('#sxaSharedMsg').count()) {
        const note = await page.locator('#sxaSharedMsg').innerText();
        if (note.trim()) throw new Error('登录未完成：' + note);
      }
    }
    signed = true;
  }
  await page.goto(server.base + '/' + path, {waitUntil: 'domcontentloaded'});
}
await signIn('PCO共享巡查.html?order=' + encodeURIComponent(order.id));
try {
  await page.locator('#tasks .s5-badge.pending').first().waitFor({timeout: 15000});
} catch (error) {
  await page.screenshot({path: join(evidence, 'patrol-debug.png'), fullPage: true});
  const text = await page.locator('body').innerText().catch(() => '');
  throw new Error(page.url() + '\n' + text.slice(0, 900) + '\n' + errors.join('\n') + '\n' + error.message);
}
const labels = await page.locator('#tasks li strong').allTextContents();
const badges = await page.locator('#tasks .s5-badge').allTextContents();
if (labels.map(item => item.split(' · ')[0]).join(',') !== 'SE-2,SE-10,SE-1')
  throw new Error('排序不正确：' + labels.join(' | '));
if (badges.join(',') !== '待巡检,待巡检,已巡检') throw new Error('状态文字不正确：' + badges.join(','));
const pendingColor = await page.locator('#tasks .s5-badge.pending').first().evaluate(el => getComputedStyle(el).backgroundColor);
const doneColor = await page.locator('#tasks .s5-badge.done').first().evaluate(el => getComputedStyle(el).backgroundColor);
await page.screenshot({path: join(evidence, 'patrol-sort.png'), fullPage: true});
await page.locator('#tasks li').filter({hasText: 'SE-2'}).getByRole('button').click();
await page.locator('#inspectionDialog').waitFor();
await page.locator('input[name=action][value="更换诱饵"]').check();
await page.locator('[data-material=bait]').waitFor();
const baitValue = await page.locator('[data-material=bait]').inputValue();
const product = await page.locator('[name=baitProduct]').inputValue();
if (baitValue !== '20') throw new Error('默认用量不是 20：' + baitValue);
if (product !== 'chem:溴敌隆蜡块毒饵') throw new Error('合同鼠饵未带入：' + product);
await page.screenshot({path: join(evidence, 'bait-default.png'), fullPage: true});

await signIn('PCO现场施工服务工作单.html');
await page.locator('#newTempService').click();
await page.locator('#btnAddChem').click();
await page.locator('.m-sel').evaluate(el => {
  const option = [...el.options].find(item => item.textContent.includes('顺式氯氰菊酯悬浮剂'));
  el.value = option.value;
  el.dispatchEvent(new Event('change', {bubbles: true}));
});
await page.locator('.m-area').waitFor();
await page.locator('.m-area').fill('100');
await page.locator('.m-dil').fill('200');
await page.locator('.m-coverage').fill('50');
await page.locator('.mcalc').filter({hasText: '10 mL'}).waitFor();
await page.locator('.m-actual').fill('8');
await page.locator('.m-area').fill('200');
await page.locator('.mcalc').filter({hasText: '20 mL'}).waitFor();
const actual = await page.locator('.m-actual').inputValue();
if (actual !== '8') throw new Error('实际用量被理论值覆盖：' + actual);
await page.screenshot({path: join(evidence, 'dosage-m01.png'), fullPage: true});
await page.locator('.m-sel').evaluate(el => {
  const option = [...el.options].find(item => item.textContent.includes('粘鼠板｜'));
  if (!option) throw new Error('找不到粘鼠板选项：' + [...el.options].map(item => item.textContent).join(' / '));
  el.value = option.value;
  el.dispatchEvent(new Event('change', {bubbles: true}));
});
const heading = await page.locator('.mhd b').innerText();
if (!heading.includes('物理防治耗材')) throw new Error('卡片标题：' + heading + '\n' + errors.join('\n'));
if (await page.locator('.m-coverage').count()) throw new Error('物理耗材不应显示稀释字段');

await signIn('PCO勘察风控.html');
await page.locator('#survey-tab-act').click();
await page.getByRole('heading', {name: '现场签字确认'}).waitFor();
const box = await page.locator('#signClient').boundingBox();
await page.mouse.move(box.x + 30, box.y + 40);
await page.mouse.down();
await page.mouse.move(box.x + 220, box.y + 90, {steps: 8});
await page.mouse.up();
await page.locator('#signClientName').fill('张现场');
await page.locator('#signClientConfirm').click();
await page.locator('#signClientStatus').filter({hasText: '签名已确认'}).waitFor();
await page.screenshot({path: join(evidence, 'survey-sign.png'), fullPage: true});
await page.locator('#signClientClear').click();
await page.locator('#signClientStatus').filter({hasText: '尚未签名'}).waitFor();

await signIn('PCO二维码标签管理.html');
await page.locator('#labelKind').waitFor();
const modes = await page.locator('#labelKind option').allTextContents();
if (!modes.includes('测试标签') || !modes.includes('正式标签')) throw new Error('二维码标签模式被改动：' + modes.join(','));

const report = {labels, badges, pendingColor, doneColor, baitValue, product, actual, modes, errors};
writeFileSync(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
if (errors.length) throw new Error(errors.join('\n'));
await context.close();
await browser.close();
server.child.kill();
console.log(JSON.stringify(report, null, 2));
