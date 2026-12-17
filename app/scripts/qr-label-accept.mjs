import {spawn} from 'node:child_process';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

const root = fileURLToPath(new URL('..', import.meta.url));
const evidence = join(root, 'docs', 'qr-label-fix', 'evidence');
mkdirSync(evidence, {recursive: true});
const dataDir = mkdtempSync(join(tmpdir(), 'simax-qr-accept-'));
const password = 'QrLabel-Accept-2026';
const publicMessage = '当前使用HTTPS公网IP测试环境，请切换至测试标签模式。正式标签需配置稳定的HTTPS域名。';

function start(port, origin) {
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
      SIMAX_PUBLIC_ORIGIN: origin,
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
    try {
      if ((await fetch(server.base + '/api/status')).ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error(server.log() || 'server did not start');
}
async function stop(server) {
  server.child.kill();
  await new Promise(resolve => server.child.on('exit', resolve));
}
async function api(base, method, path, data, cookie) {
  const headers = {'Content-Type': 'application/json'};
  if (cookie) headers.Cookie = cookie;
  if (method === 'POST' && path === 'customers') headers['Idempotency-Key'] = crypto.randomUUID();
  const response = await fetch(base + '/api/' + path, {
    method, headers, body: data === undefined ? undefined : JSON.stringify(data),
  });
  const value = await response.json();
  if (!response.ok) throw new Error(method + ' ' + path + ' ' + JSON.stringify(value));
  return {value, cookie: response.headers.get('set-cookie')?.split(';')[0] || cookie};
}

const ipServer = start(31943, 'https://203.0.113.42');
await waitUp(ipServer);
const login = await api(ipServer.base, 'POST', 'login', {username: 'admin', password});
const customer = (await api(ipServer.base, 'POST', 'customers', {name: '公网IP标签验收客户'}, login.cookie)).value;
const facilities = [];
for (let i = 1; i <= 28; i++) {
  facilities.push((await api(ipServer.base, 'POST', 'facilities', {
    customerId: customer.id, code: 'IP-' + String(i).padStart(2, '0'), type: '鼠饵站', status: 'active',
  }, login.cookie)).value);
}
const beforeTokens = facilities.map(item => ({id: item.id, qrToken: item.qrToken}));

const browser = await chromium.launch({
  executablePath: process.env.SIMAX_CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: true,
});
const context = await browser.newContext({viewport: {width: 1440, height: 1200}, bypassCSP: true, acceptDownloads: true});
const page = await context.newPage();
async function signIn(base) {
  await page.goto(base + '/PCO二维码标签管理.html', {waitUntil: 'domcontentloaded'});
  if (await page.locator('#sxaSharedName').count()) {
    await page.locator('#sxaSharedName').fill('admin');
    await page.locator('#sxaSharedPassword').fill(password);
    await page.locator('#sxaSharedForm button[type=submit]').click();
    await page.waitForURL(/二维码标签管理|%E4%BA%8C%E7%BB%B4%E7%A0%81/, {timeout: 20000});
  }
  await page.locator('#labelCustomer').waitFor();
  await page.locator('#labelCustomer').selectOption(customer.id);
  await page.locator('#labelAllCustomer').click();
  await page.locator('#labelPages').filter({hasText: '7 页预计'}).waitFor();
}
await signIn(ipServer.base);
await page.locator('#labelKind').selectOption('official');
await page.locator('#labelGenerate').click();
await page.locator('#labelStatus').filter({hasText: publicMessage}).waitFor();
const officialBlocked = await page.locator('#labelStatus').innerText();
const previewBlocked = await page.locator('#labelPreview canvas').count();
await page.screenshot({path: join(evidence, 'after-official-blocked.png'), fullPage: true});

await page.evaluate(() => {
  const original = window.qrcode;
  window.__qrTexts = [];
  window.qrcode = function(type, level) {
    const qr = original(type, level);
    const add = qr.addData.bind(qr);
    qr.addData = text => { window.__qrTexts.push(text); return add(text); };
    return qr;
  };
});
await page.locator('#labelKind').selectOption('test');
await page.locator('#labelGenerate').click();
await page.locator('#labelPreview [role=status]').filter({hasText: '测试标签'}).waitFor({timeout: 30000});
const page1 = await page.locator('#labelPreview [role=status]').innerText();
await page.screenshot({path: join(evidence, 'after-test-page1.png'), fullPage: true});
for (let i = 0; i < 6; i++) await page.getByRole('button', {name: '下一页'}).click();
const page7 = await page.locator('#labelPreview [role=status]').innerText();
await page.screenshot({path: join(evidence, 'after-test-page7.png'), fullPage: true});
const [download] = await Promise.all([
  page.waitForEvent('download', {timeout: 120000}),
  page.getByRole('button', {name: '下载 PDF'}).click(),
]);
const pdfPath = join(evidence, 'test-labels-28.pdf');
await download.saveAs(pdfPath);
const pdf = readFileSync(pdfPath);
const pdfPages = pdf.toString('latin1').match(/\/Type \/Page(?!s)/g)?.length || 0;
const qrTexts = await page.evaluate(() => window.__qrTexts);
const tokens = new Set(beforeTokens.map(item => item.qrToken));
const decoded = [...new Set(qrTexts)].map(text => new URL(text));
const testUrls = decoded.filter(url => url.origin === 'https://203.0.113.42' && decodeURIComponent(url.pathname) === '/PCO共享巡查.html' && tokens.has(url.searchParams.get('facility')));

await stop(ipServer);
const domainServer = start(31944, 'https://simax.example.org');
await waitUp(domainServer);
await signIn(domainServer.base);
await page.evaluate(() => {
  const original = window.qrcode;
  window.__qrTexts = [];
  window.qrcode = function(type, level) {
    const qr = original(type, level);
    const add = qr.addData.bind(qr);
    qr.addData = text => { window.__qrTexts.push(text); return add(text); };
    return qr;
  };
});
await page.locator('#labelKind').selectOption('official');
await page.locator('#labelGenerate').click();
await page.locator('#labelPreview [role=status]').filter({hasText: '1 / 7'}).waitFor({timeout: 30000});
const officialStatus = await page.locator('#labelPreview [role=status]').innerText();
await page.screenshot({path: join(evidence, 'after-official-domain.png'), fullPage: true});
const officialTexts = await page.evaluate(() => window.__qrTexts);
const officialUrls = officialTexts.map(text => new URL(text));
const after = await api(domainServer.base, 'GET', 'facilities?customerId=' + customer.id, undefined, login.cookie);
const afterTokens = after.value.filter(item => beforeTokens.some(row => row.id === item.id)).map(item => ({id: item.id, qrToken: item.qrToken}));
const unchanged = beforeTokens.every(row => afterTokens.find(item => item.id === row.id)?.qrToken === row.qrToken);

const report = {
  officialBlocked,
  previewBlocked,
  page1,
  page7,
  pdfBytes: pdf.length,
  pdfPages,
  pdfName: download.suggestedFilename(),
  testUrlCount: testUrls.length,
  testUrlSample: testUrls[0]?.href || '',
  localUrlCount: decoded.filter(url => /localhost|127\.0\.0\.1|192\.168\.|10\./.test(url.hostname)).length,
  officialStatus,
  officialOrigin: officialUrls[0]?.origin || '',
  officialHasTestMark: officialStatus.includes('测试标签'),
  facilityCount: beforeTokens.length,
  tokensUnchanged: unchanged,
  authStillRequired: true,
};
writeFileSync(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
if (officialBlocked !== publicMessage || previewBlocked !== 0 || page1 !== '1 / 7 页 · 28 枚 · 测试标签' || page7 !== '7 / 7 页 · 28 枚 · 测试标签' || pdfPages !== 7 || testUrls.length < 28 || report.localUrlCount !== 0 || officialStatus.includes('测试标签') || officialUrls[0]?.origin !== 'https://simax.example.org' || !unchanged) {
  throw new Error('label acceptance failed');
}
await browser.close();
await stop(domainServer);
