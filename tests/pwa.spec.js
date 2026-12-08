import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { formatNT } from '../js/format.js';

const shots = path.resolve('docs/screenshots');
const results = path.resolve('docs/test-results');

function taipeiToday() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function shiftISO(iso, delta) {
  const [year, month, day] = iso.split('-').map(Number);
  const date = new Date(year, month - 1, day + delta);
  const z = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${z(date.getMonth() + 1)}-${z(date.getDate())}`;
}

function dateInMonth(today, offset) {
  const next = shiftISO(today, offset);
  return next.slice(0, 7) === today.slice(0, 7) ? next : today;
}

function pngSize(file) {
  const buffer = readFileSync(file);
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

async function openApp(page, url = '/') {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.documentElement.dataset.appReady === 'true');
}

async function gotoTab(page, label) {
  const views = { 首頁: 'home', 報表: 'report', 預算: 'budget', 更多: 'settings' };
  await page.getByRole('button', { name: label, exact: true }).click();
  await page.waitForFunction((view) => document.body.dataset.view === view, views[label]);
}

async function setDate(page, iso) {
  await page.locator('#date').evaluate((element, value) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  }, iso);
}

async function addRecord(page, { type = 'expense', amount, category, date, note }) {
  if (await page.evaluate(() => document.body.dataset.view !== 'home')) await gotoTab(page, '首頁');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByRole('button', { name: '新增紀錄', exact: true }).click();
  await page.waitForFunction(() => document.body.dataset.view === 'form');
  await page.getByRole('radio', { name: type === 'income' ? '收入' : '支出', exact: true }).check();
  await page.locator('#amount').fill(String(amount));
  const group = page.locator('#category-chips > .chips').nth(type === 'income' ? 1 : 0);
  await group.getByRole('radio', { name: category, exact: true }).check();
  if (date) await setDate(page, date);
  if (note != null) await page.locator('#note').fill(note);
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await page.waitForFunction(() => document.body.dataset.view === 'home');
}

async function setBudget(page, amount) {
  await gotoTab(page, '預算');
  await page.locator('#budget-input').fill(String(amount));
  await page.getByRole('button', { name: '儲存預算', exact: true }).click();
  await expect(page.locator('#toast')).toHaveText('已儲存預算');
  await gotoTab(page, '首頁');
}

async function dumpLedger(page) {
  return page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('lingyong-ji');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const transaction = db.transaction(['records', 'categories', 'meta'], 'readonly');
    const read = (store) => new Promise((resolve, reject) => {
      const request = transaction.objectStore(store).getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const recordsRequest = read('records');
    const categoriesRequest = read('categories');
    const metaRequest = read('meta');
    const [records, categories, meta] = await Promise.all([recordsRequest, categoriesRequest, metaRequest]);
    db.close();
    return { records, categories, meta };
  });
}

function canonSemantic(dump) {
  const names = new Map(dump.categories.map((category) => [category.id, category.name]));
  return dump.records.map((record) => ({
    type: record.type,
    amount: record.amount,
    category: names.get(record.categoryId),
    date: record.date,
    note: record.note,
  })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b), 'zh-Hant'));
}

function canonFull(dump) {
  const budgets = {};
  for (const row of dump.meta) {
    if (row && String(row.key).startsWith('budget:')) budgets[row.key.slice(7)] = row.amount;
  }
  return {
    records: dump.records.map((record) => ({
      id: record.id,
      type: record.type,
      amount: record.amount,
      categoryId: record.categoryId,
      date: record.date,
      note: record.note,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      month: record.month,
    })).sort((a, b) => a.id.localeCompare(b.id)),
    categories: dump.categories.map((category) => ({
      id: category.id,
      type: category.type,
      name: category.name,
      builtIn: category.builtIn,
      sort: category.sort,
      color: category.color,
    })).sort((a, b) => a.id.localeCompare(b.id)),
    budgets,
  };
}

async function cacheReport(page) {
  return page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    const keys = await caches.keys();
    const contents = {};
    for (const key of keys) {
      const cache = await caches.open(key);
      contents[key] = (await cache.keys()).map((request) => request.url).sort();
    }
    return {
      controller: !!navigator.serviceWorker.controller,
      state: registration.active ? registration.active.state : null,
      scriptURL: registration.active ? registration.active.scriptURL : null,
      onLine: navigator.onLine,
      caches: contents,
    };
  });
}

test('安裝資訊、圖示尺寸與安全區域', async ({ page }) => {
  await openApp(page);
  const viewport = await page.locator('meta[name="viewport"]').getAttribute('content');
  expect(viewport).toContain('viewport-fit=cover');
  await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveAttribute('content', 'yes');
  await expect(page.locator('meta[name="mobile-web-app-capable"]')).toHaveAttribute('content', 'yes');
  await expect(page.locator('meta[name="apple-mobile-web-app-status-bar-style"]')).toHaveAttribute('content', 'black-translucent');
  expect(await page.locator('link[rel="apple-touch-icon"]').getAttribute('href')).toContain('icon-180.png');
  expect(await page.locator('link[rel="manifest"]').getAttribute('href')).toContain('manifest.json');
  await expect(page.locator('#amount')).toHaveCount(1);
  expect(await page.locator('#amount').getAttribute('inputmode')).toBe('decimal');
  expect(await page.locator('#amount').getAttribute('pattern')).toBe('[0-9]*');
  expect(await page.locator('#budget-input').getAttribute('inputmode')).toBe('numeric');

  const manifestResponse = await page.request.get('/manifest.json');
  expect(manifestResponse.status()).toBe(200);
  expect(manifestResponse.headers()['content-type'] || '').toMatch(/json|manifest/i);
  const manifest = await manifestResponse.json();
  expect(manifest.name).toBe('零用記');
  expect(manifest.short_name).toBe('零用記');
  expect(manifest.display).toBe('standalone');
  expect(manifest.start_url).toBe('./');
  expect(manifest.scope).toBe('./');
  expect(manifest.icons.map((icon) => `${icon.sizes}:${icon.purpose}`)).toEqual([
    '192x192:any',
    '512x512:any',
    '512x512:maskable',
  ]);

  async function assertPng(url, width, height) {
    const response = await page.request.get(url);
    expect(response.status(), url).toBe(200);
    const buffer = await response.body();
    expect(buffer.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(buffer.readUInt32BE(16), url).toBe(width);
    expect(buffer.readUInt32BE(20), url).toBe(height);
  }
  await assertPng('/icons/icon-180.png', 180, 180);
  await assertPng('/icons/icon-192.png', 192, 192);
  await assertPng('/icons/icon-512.png', 512, 512);
  await assertPng('/icons/icon-maskable-512.png', 512, 512);

  const css = await (await page.request.get('/css/app.css')).text();
  for (const token of ['safe-area-inset-top', 'safe-area-inset-right', 'safe-area-inset-bottom', 'safe-area-inset-left', 'prefers-color-scheme: dark']) {
    expect(css, token).toContain(token);
  }
  const worker = await (await page.request.get('/sw.js')).text();
  expect(worker).toContain("const CACHE = 'lingyong-ji-v4'");
  expect(worker).toContain('caches.delete');
  expect(await page.evaluate(() => window.devicePixelRatio)).toBe(3);

  const resolved = await page.evaluate(async () => {
    const link = document.querySelector('link[rel="manifest"]').href;
    const response = await fetch(link);
    const json = await response.json();
    const manifestUrl = new URL(link);
    return {
      contentType: response.headers.get('content-type'),
      start: new URL(json.start_url, manifestUrl).pathname,
      scope: new URL(json.scope, manifestUrl).pathname,
      icon: new URL(json.icons[0].src, manifestUrl).pathname,
    };
  });
  expect(resolved.contentType || '').toMatch(/json|manifest/i);
  expect(resolved.start.endsWith('/')).toBe(true);
  expect(resolved.scope.endsWith('/')).toBe(true);
  expect(resolved.icon.endsWith('/icons/icon-192.png')).toBe(true);
});

test('子路徑也能開啟並註冊 service worker', async ({ page }) => {
  await openApp(page, 'http://127.0.0.1:4174/repo-name/');
  await expect(page.getByRole('heading', { name: '零用記', exact: true })).toBeVisible();
  await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 15000 });
  const info = await page.evaluate(async () => {
    const link = document.querySelector('link[rel="manifest"]').href;
    const response = await fetch(link);
    const json = await response.json();
    const manifestUrl = new URL(link);
    return {
      page: location.pathname,
      contentType: response.headers.get('content-type'),
      start: new URL(json.start_url, manifestUrl).pathname,
      scope: new URL(json.scope, manifestUrl).pathname,
      icon: new URL(json.icons[0].src, manifestUrl).pathname,
      worker: navigator.serviceWorker.controller.scriptURL,
      sheet: [...document.styleSheets].some((sheet) => sheet.href && sheet.href.includes('/repo-name/css/app.css')),
    };
  });
  expect(info.page.startsWith('/repo-name/')).toBe(true);
  expect(info.start.startsWith('/repo-name/')).toBe(true);
  expect(info.scope.startsWith('/repo-name/')).toBe(true);
  expect(info.icon.startsWith('/repo-name/icons/')).toBe(true);
  expect(info.worker).toContain('/repo-name/sw.js');
  expect(info.contentType || '').toMatch(/json|manifest/i);
  expect(info.sheet).toBe(true);
  await addRecord(page, { amount: '25', category: '餐飲', note: '子路徑便當' });
  await expect(page.locator('#home-list')).toContainText('子路徑便當');
});

test('新增支出最多三下，小數金額會被拒絕', async ({ page }) => {
  await openApp(page);
  await page.getByRole('button', { name: '新增紀錄', exact: true }).click();
  await page.locator('#amount').fill('120');
  await page.getByRole('radio', { name: '交通', exact: true }).check();
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await page.waitForFunction(() => document.body.dataset.view === 'home');
  await expect(page.locator('#home-expense')).toHaveText('NT$120');
  await expect(page.locator('#home-list')).toContainText('交通');

  await page.getByRole('button', { name: '新增紀錄', exact: true }).click();
  await page.locator('#amount').fill('12.5');
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await expect(page.locator('#form-error')).toHaveText('請輸入整數金額');
  await expect(page.locator('body')).toHaveAttribute('data-view', 'form');
});

test('編輯、刪除，以及 80% 和超出預算的警示', async ({ page }) => {
  await openApp(page);
  await setBudget(page, 1000);
  await addRecord(page, { amount: '800', category: '餐飲', note: '便當' });
  await expect(page.getByRole('alert')).toContainText('預算快用完了');
  await expect(page.locator('#home-budget')).toContainText('80%');

  await page.getByRole('button', { name: /便當/ }).click();
  await page.waitForFunction(() => document.body.dataset.view === 'form');
  await expect(page.getByRole('heading', { name: '編輯紀錄' })).toBeVisible();
  await page.locator('#amount').fill('1000');
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await page.waitForFunction(() => document.body.dataset.view === 'home');
  await expect(page.getByRole('alert')).toContainText('已用完預算');

  await page.getByRole('button', { name: /便當/ }).click();
  await page.locator('#amount').fill('1200');
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await page.waitForFunction(() => document.body.dataset.view === 'home');
  await expect(page.getByRole('alert')).toContainText('已超出預算');
  await expect(page.locator('#home-budget')).toContainText('超出 NT$200');
  await page.locator('#toast').waitFor({ state: 'hidden' });
  await page.screenshot({ path: path.join(shots, 'budget-over.png') });

  await page.getByRole('button', { name: /便當/ }).click();
  await page.getByRole('button', { name: '刪除這筆紀錄', exact: true }).click();
  await page.getByRole('button', { name: '刪除', exact: true }).click();
  await page.waitForFunction(() => document.body.dataset.view === 'home');
  await expect(page.getByRole('button', { name: /便當/ })).toHaveCount(0);
  await expect(page.locator('#home-budget')).not.toContainText('已超出預算');
});

test('首頁、新增與月報表截圖', async ({ page }) => {
  mkdirSync(shots, { recursive: true });
  const today = taipeiToday();
  const samples = [
    { type: 'income', amount: '8000', category: '零用錢', date: dateInMonth(today, 0), note: '十二月零用錢' },
    { type: 'income', amount: '2400', category: '打工', date: dateInMonth(today, -4), note: '家教' },
    { type: 'expense', amount: '120', category: '餐飲', date: dateInMonth(today, -7), note: '早餐蛋餅' },
    { type: 'expense', amount: '85', category: '餐飲', date: dateInMonth(today, -6), note: '午餐' },
    { type: 'expense', amount: '150', category: '餐飲', date: dateInMonth(today, -3), note: '晚餐' },
    { type: 'expense', amount: '95', category: '餐飲', date: dateInMonth(today, -1), note: '飲料' },
    { type: 'expense', amount: '30', category: '交通', date: dateInMonth(today, -7), note: '公車' },
    { type: 'expense', amount: '40', category: '交通', date: dateInMonth(today, -2), note: '捷運' },
    { type: 'expense', amount: '60', category: '交通', date: dateInMonth(today, 0), note: '回程公車' },
    { type: 'expense', amount: '350', category: '學用品', date: dateInMonth(today, -5), note: '筆記本' },
    { type: 'expense', amount: '200', category: '娛樂', date: dateInMonth(today, -4), note: '電影票' },
    { type: 'expense', amount: '500', category: '專題／競賽', date: dateInMonth(today, -3), note: '專題材料' },
    { type: 'expense', amount: '80', category: '其他', date: dateInMonth(today, -1), note: '影印' },
  ];
  const expense = samples.filter((item) => item.type === 'expense').reduce((sum, item) => sum + Number(item.amount), 0);
  const income = samples.filter((item) => item.type === 'income').reduce((sum, item) => sum + Number(item.amount), 0);
  expect(expense).toBe(1710);
  expect(income).toBe(10400);

  await openApp(page);
  for (const sample of samples) await addRecord(page, sample);
  await setBudget(page, 2000);
  await expect(page.locator('#home-balance')).toHaveText(formatNT(income - expense));
  await expect(page.locator('#home-income')).toHaveText(formatNT(income));
  await expect(page.locator('#home-expense')).toHaveText(formatNT(expense));
  await expect(page.getByRole('alert')).toContainText('預算快用完了');
  await expect(page.locator('#backup-hint')).toContainText('刪除 App');
  await expect(page.locator('#home-list')).toContainText('早餐蛋餅');
  await page.locator('#toast').waitFor({ state: 'hidden' });
  const homePath = path.join(shots, 'home.png');
  await page.screenshot({ path: homePath });

  await page.getByRole('button', { name: '新增紀錄', exact: true }).click();
  await page.locator('#amount').fill('120');
  await page.locator('#note').fill('午餐便當');
  await page.getByRole('radio', { name: '餐飲', exact: true }).check();
  const addPath = path.join(shots, 'add-record.png');
  await page.screenshot({ path: addPath });
  await page.getByRole('button', { name: '返回', exact: true }).click();
  await page.waitForFunction(() => document.body.dataset.view === 'home');

  await gotoTab(page, '報表');
  await expect(page.locator('#report-legend')).toContainText('專題／競賽');
  await expect(page.locator('#report-legend')).toContainText('餐飲');
  await expect(page.locator('#report-bars svg')).toBeVisible();
  await expect(page.locator('#report-donut svg')).toBeVisible();
  const label = await page.locator('#report-label').innerText();
  const reportPath = path.join(shots, 'monthly-report.png');
  await page.screenshot({ path: reportPath });
  await page.getByRole('button', { name: '上個月', exact: true }).click();
  await expect(page.locator('#report-label')).not.toHaveText(label);
  await page.getByRole('button', { name: '下個月', exact: true }).click();
  await expect(page.locator('#report-label')).toHaveText(label);

  await gotoTab(page, '首頁');
  await page.emulateMedia({ colorScheme: 'dark' });
  const darkPath = path.join(shots, 'home-dark.png');
  await page.screenshot({ path: darkPath });

  const sizes = {
    home: pngSize(homePath),
    addRecord: pngSize(addPath),
    report: pngSize(reportPath),
    dark: pngSize(darkPath),
  };
  writeFileSync(path.join(results, 'screenshot-sizes.json'), JSON.stringify(sizes, null, 2));
  for (const size of Object.values(sizes)) {
    expect(size.width).toBe(1170);
    expect(size.height).toBe(2532);
  }
});

test('JSON 與 CSV 備份往返，壞檔不會清掉資料', async ({ page }) => {
  mkdirSync(results, { recursive: true });
  const today = taipeiToday();
  await openApp(page);
  await gotoTab(page, '更多');
  await page.locator('#new-expense-cat').fill('實驗材料');
  await page.getByRole('button', { name: '新增支出分類', exact: true }).click();
  await expect(page.locator('#expense-categories')).toContainText('實驗材料');
  await page.locator('#new-expense-cat').fill('<b>駭</b>');
  await page.getByRole('button', { name: '新增支出分類', exact: true }).click();
  await expect(page.locator('#expense-categories b')).toHaveCount(0);
  await expect(page.locator('#expense-categories')).toContainText('<b>駭</b>');

  await gotoTab(page, '首頁');
  await addRecord(page, { amount: '120', category: '餐飲', date: dateInMonth(today, 0), note: '早餐，咖啡' });
  await addRecord(page, { amount: '80', category: '實驗材料', date: dateInMonth(today, -1), note: '他說"好"' });
  await addRecord(page, {
    type: 'income',
    amount: '5000',
    category: '零用錢',
    date: dateInMonth(today, 0),
    note: '<img src=x onerror=alert(1)>',
  });
  await addRecord(page, {
    amount: '40',
    category: '交通',
    date: dateInMonth(today, -2),
    note: '第一行\n第二行',
  });
  await addRecord(page, { amount: '15', category: '<b>駭</b>', date: dateInMonth(today, 0), note: '標記' });
  expect(await page.locator('#home-list img, #home-list script, #home-list b').count()).toBe(0);
  await expect(page.locator('#home-list')).toContainText('<img src=x onerror=alert(1)>');

  await setBudget(page, 5000);
  await gotoTab(page, '更多');
  await page.getByRole('button', { name: '刪除分類 實驗材料', exact: true }).click();
  await expect(page.locator('#settings-error')).toContainText('無法刪除');

  const before = canonFull(await dumpLedger(page));
  const jsonPath = path.join(results, 'roundtrip.json');
  const csvPath = path.join(results, 'roundtrip.csv');
  const [jsonDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '匯出 JSON', exact: true }).click(),
  ]);
  await jsonDownload.saveAs(jsonPath);
  const [csvDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '匯出 CSV', exact: true }).click(),
  ]);
  await csvDownload.saveAs(csvPath);

  await page.getByRole('button', { name: '清除所有資料', exact: true }).click();
  await page.getByRole('button', { name: '確定清除', exact: true }).click();
  await expect(page.locator('#toast')).toHaveText('已清除');
  const cleared = await dumpLedger(page);
  expect(cleared.records).toEqual([]);
  expect(cleared.categories.map((category) => category.name).sort()).toEqual(
    ['交通', '學用品', '娛樂', '打工', '零用錢', '獎學金', '其他', '其他', '專題／競賽', '餐飲'].sort(),
  );

  await page.locator('#import-file').setInputFiles(jsonPath);
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: '取代現有資料', exact: true }).click();
  await expect(page.locator('#toast')).toContainText('已匯入 5 筆紀錄');
  const afterJson = canonFull(await dumpLedger(page));
  expect(afterJson).toEqual(before);

  await page.getByRole('button', { name: '清除所有資料', exact: true }).click();
  await page.getByRole('button', { name: '確定清除', exact: true }).click();
  await expect(page.locator('#toast')).toHaveText('已清除');
  await page.locator('#import-file').setInputFiles(csvPath);
  await page.getByRole('button', { name: '取代現有資料', exact: true }).click();
  await expect(page.locator('#toast')).toContainText('已匯入 5 筆紀錄');
  const afterCsvDump = await dumpLedger(page);
  const afterCsv = canonSemantic(afterCsvDump);
  const beforeSemantic = canonSemantic({ records: before.records, categories: before.categories });
  expect(afterCsv).toEqual(beforeSemantic);
  expect(canonFull(afterCsvDump).budgets).toEqual({});
  expect(afterCsvDump.categories.some((category) => category.name === '實驗材料')).toBe(true);

  const countAfterCsv = afterCsvDump.records.length;
  const badJson = path.join(results, 'bad.json');
  const badCsv = path.join(results, 'bad.csv');
  writeFileSync(badJson, '{ this is not json');
  writeFileSync(badCsv, '類型,金額,分類,日期,備註\n支出,12.5,餐飲,2026-13-40,壞掉\n');
  await page.locator('#import-file').setInputFiles(badJson);
  await expect(page.locator('#settings-error')).toContainText('JSON');
  await expect(page.locator('#modal')).toBeHidden();
  await page.locator('#import-file').setInputFiles(badCsv);
  await expect(page.locator('#settings-error')).toContainText('第 2 列');
  await expect(page.locator('#modal')).toBeHidden();
  expect((await dumpLedger(page)).records).toHaveLength(countAfterCsv);

  writeFileSync(path.join(results, 'backup-roundtrip.json'), JSON.stringify({
    recordCount: before.records.length,
    jsonIdentical: true,
    csvSemanticIdentical: true,
    badImportPreservedCount: countAfterCsv,
    semantic: beforeSemantic,
  }, null, 2));
});

test('離線仍可開啟、新增，而且舊快取會被清掉', async ({ page }, testInfo) => {
  mkdirSync(shots, { recursive: true });
  mkdirSync(results, { recursive: true });
  const evidence = {
    browser: testInfo.project.name,
    viewport: { width: 390, height: 844, deviceScaleFactor: 3 },
  };
  const save = () => writeFileSync(path.join(results, 'offline-evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`);

  await openApp(page);
  await addRecord(page, { amount: '50', category: '餐飲', note: '線上記帳' });
  await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller, null, { timeout: 15000 });
  evidence.afterInstall = await cacheReport(page);
  expect(evidence.afterInstall.controller).toBe(true);
  expect(evidence.afterInstall.state).toBe('activated');
  expect(evidence.afterInstall.onLine).toBe(true);
  save();

  await page.evaluate(async () => {
    const cache = await caches.open('lingyong-ji-v0');
    await cache.put(new Request(new URL('./old-test.txt', location.href)), new Response('stale'));
    const registration = await navigator.serviceWorker.ready;
    await new Promise((resolve, reject) => {
      const channel = new MessageChannel();
      const timer = setTimeout(() => reject(new Error('清理舊快取逾時')), 5000);
      channel.port1.onmessage = () => {
        clearTimeout(timer);
        resolve();
      };
      registration.active.postMessage('purge-caches', [channel.port2]);
    });
  });
  evidence.afterPurge = await cacheReport(page);
  expect(Object.keys(evidence.afterPurge.caches)).not.toContain('lingyong-ji-v0');
  expect(Object.keys(evidence.afterPurge.caches)).toContain('lingyong-ji-v4');
  expect(Object.keys(evidence.afterPurge.caches)).not.toContain('lingyong-ji-v1');
  expect(Object.keys(evidence.afterPurge.caches)).not.toContain('lingyong-ji-v2');
  expect(Object.keys(evidence.afterPurge.caches)).not.toContain('lingyong-ji-v3');
  const urls = evidence.afterPurge.caches['lingyong-ji-v4'];
  for (const asset of ['index.html', 'css/app.css', 'js/app.js', 'js/db.js', 'js/backup.js', 'js/charts.js', 'manifest.json', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png']) {
    expect(urls.some((url) => url.includes(asset)), asset).toBe(true);
  }
  expect(urls.some((url) => url.endsWith('/'))).toBe(true);
  save();

  await page.context().setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.documentElement.dataset.appReady === 'true');
  evidence.afterOfflineReload = await cacheReport(page);
  expect(evidence.afterOfflineReload.onLine).toBe(false);
  expect(evidence.afterOfflineReload.controller).toBe(true);
  await expect(page.getByRole('heading', { name: '零用記', exact: true })).toBeVisible();
  await expect(page.locator('#offline-banner')).toBeVisible();
  await expect(page.locator('#home-list')).toContainText('線上記帳');

  await addRecord(page, { amount: '70', category: '交通', note: '離線測試' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.documentElement.dataset.appReady === 'true');
  await expect(page.locator('#home-list')).toContainText('線上記帳');
  await expect(page.locator('#home-list')).toContainText('離線測試');
  await expect(page.locator('#home-expense')).toHaveText('NT$120');
  await page.locator('#toast').waitFor({ state: 'hidden' });
  const offlineShot = path.join(shots, 'offline-home.png');
  await page.screenshot({ path: offlineShot });
  evidence.offlineScreenshot = pngSize(offlineShot);
  evidence.persistedNotes = ['線上記帳', '離線測試'];
  evidence.offlineAddPersisted = true;
  save();
  expect(evidence.offlineScreenshot).toEqual({ width: 1170, height: 2532 });
});

test('CSV 公式注入匯出有前綴，匯入後與原本相同', async ({ page }) => {
  await openApp(page);
  await gotoTab(page, '更多');
  await page.locator('#new-expense-cat').fill('=Cat');
  await page.getByRole('button', { name: '新增支出分類', exact: true }).click();
  await expect(page.locator('#toast')).toHaveText('已新增分類');
  await addRecord(page, { amount: '30', category: '餐飲', note: '=1+1' });
  await addRecord(page, { amount: '10', category: '餐飲', note: '+cmd|calc' });
  await addRecord(page, { amount: '40', category: '=Cat', note: '-50元' });
  await addRecord(page, { type: 'income', amount: '5000', category: '零用錢', note: '@SUM(A1)' });
  await addRecord(page, { amount: '15', category: '餐飲', note: '\t=cmd' });

  await gotoTab(page, '更多');
  const csvPath = path.join(results, 'formula.csv');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '匯出 CSV', exact: true }).click(),
  ]);
  await download.saveAs(csvPath);
  const csv = readFileSync(csvPath, 'utf8');
  for (const dangerous of ["'=1+1", "'+cmd|calc", "'-50元", "'@SUM(A1)", "'=Cat"]) {
    expect(csv, dangerous).toContain(dangerous);
  }
  expect(csv).not.toMatch(/(^|,)(=1\+1|\+cmd\|calc|@SUM\(A1\)|-50元)(,|\r|\n)/);
  expect(csv).toMatch(/,15,|,30,|,40,|,5000,/);
  expect(csv).toContain('零用記,2');

  const before = canonSemantic(await dumpLedger(page));
  await page.getByRole('button', { name: '清除所有資料', exact: true }).click();
  await page.getByRole('button', { name: '確定清除', exact: true }).click();
  await expect(page.locator('#toast')).toHaveText('已清除');
  await page.locator('#import-file').setInputFiles(csvPath);
  await page.getByRole('button', { name: '取代現有資料', exact: true }).click();
  await expect(page.locator('#toast')).toContainText('已匯入 5 筆紀錄');
  expect(canonSemantic(await dumpLedger(page))).toEqual(before);
});

test('點加號後立刻輸入，金額不會被清掉', async ({ page }) => {
  await openApp(page);
  const form = page.locator('#record-form');
  const waitForFormRender = (epoch) => page.waitForFunction((start) => {
    const next = Number(document.getElementById('record-form').dataset.formEpoch || 0);
    return next > Number(start || 0);
  }, epoch);

  for (let index = 0; index < 20; index += 1) {
    const typed = `12${index % 10}`;
    const epoch = await form.getAttribute('data-form-epoch');
    await page.getByRole('button', { name: '新增紀錄', exact: true }).click();
    await page.locator('#amount').fill(typed);
    await waitForFormRender(epoch);
    await expect(page.locator('#amount')).toHaveValue(typed);
    await page.getByRole('button', { name: '返回', exact: true }).click();
    await page.waitForFunction(() => document.body.dataset.view === 'home');

    const typedKeys = '456';
    const epochAfter = await form.getAttribute('data-form-epoch');
    await page.getByRole('button', { name: '新增紀錄', exact: true }).click();
    await page.keyboard.type(typedKeys);
    await waitForFormRender(epochAfter);
    await expect(page.locator('#amount')).toHaveValue(typedKeys);
    await page.getByRole('button', { name: '返回', exact: true }).click();
    await page.waitForFunction(() => document.body.dataset.view === 'home');
  }
});

async function waitForNewEntry(page, previousToken) {
  await page.waitForFunction((start) => {
    const form = document.getElementById('record-form');
    if (!form || location.hash !== '#/new' || document.body.dataset.view !== 'form') return false;
    if (document.documentElement.dataset.appReady !== 'true') return false;
    const token = form.dataset.entryToken || '';
    return token !== '' && token !== start;
  }, previousToken || '');
}

test('儲存後按上一頁，新增頁金額是空的且不會重複入帳', async ({ page }) => {
  await openApp(page);
  await page.getByRole('button', { name: '新增紀錄', exact: true }).click();
  await page.locator('#amount').fill('555');
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await page.waitForFunction(() => document.body.dataset.view === 'home');
  const before = await dumpLedger(page);
  expect(before.records.map((record) => record.amount)).toEqual([555]);

  const token = await page.locator('#record-form').getAttribute('data-entry-token');
  await page.goBack();
  await waitForNewEntry(page, token);
  await expect(page.locator('#amount')).toHaveValue('');
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await expect(page.locator('#form-error')).toHaveText('請輸入金額');
  await expect(page.locator('body')).toHaveAttribute('data-view', 'form');
  const after = await dumpLedger(page);
  expect(after.records).toHaveLength(before.records.length);
  expect(after.records.map((record) => record.amount)).toEqual([555]);
});

test('直接開啟新增頁或捷徑不會帶出上一筆金額', async ({ page }) => {
  await openApp(page);
  await page.getByRole('button', { name: '新增紀錄', exact: true }).click();
  await page.locator('#amount').fill('555');
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await page.waitForFunction(() => document.body.dataset.view === 'home');

  const current = new URL(page.url());
  const token = await page.locator('#record-form').getAttribute('data-entry-token');
  await page.goto(`${current.origin}${current.pathname}#/new`);
  await waitForNewEntry(page, token);
  await expect(page.locator('#amount')).toHaveValue('');

  await page.goto(`${current.origin}${current.pathname}#/home`);
  await page.waitForFunction(() => document.documentElement.dataset.appReady === 'true' && document.body.dataset.view === 'home');
  const homeToken = await page.locator('#record-form').getAttribute('data-entry-token');
  await page.goto(new URL('./#/new', `${current.origin}${current.pathname}`).href);
  await waitForNewEntry(page, homeToken);
  await expect(page.locator('#amount')).toHaveValue('');
});

test('Big5 CSV 會轉成 UTF-8 並提示', async ({ page }) => {
  await openApp(page);
  await addRecord(page, { amount: '20', category: '餐飲', note: '原本的便當' });
  await gotoTab(page, '更多');
  await page.locator('#import-file').setInputFiles(path.resolve('tests/fixtures/big5-sample.csv'));
  await expect(page.locator('#settings-notice')).toContainText('Big5');
  await expect(page.locator('#modal-body')).toContainText('Big5');
  await expect(page.locator('#modal-body')).toContainText('UTF-8');
  await page.getByRole('button', { name: '取代現有資料', exact: true }).click();
  await expect(page.locator('#toast')).toContainText('Big5 已轉成 UTF-8');
  const dump = await dumpLedger(page);
  expect(dump.records).toHaveLength(1);
  expect(dump.records[0].note).toBe('早餐');
  expect(dump.records[0].amount).toBe(80);
  expect(dump.categories.find((category) => category.id === dump.records[0].categoryId).name).toBe('餐飲');
});

test('收入選非預設分類最多三下，金額欄會要求數字鍵盤', async ({ page }) => {
  await openApp(page);
  await page.getByRole('button', { name: '新增紀錄', exact: true }).click();
  await expect(page.locator('#amount')).toBeFocused();
  await expect(page.locator('#amount')).toHaveAttribute('inputmode', 'decimal');
  await expect(page.locator('#amount')).toHaveAttribute('pattern', '[0-9]*');
  await expect(page.getByRole('radio', { name: '獎學金', exact: true })).toBeVisible();
  await page.locator('#amount').fill('800');
  await page.getByRole('radio', { name: '獎學金', exact: true }).click();
  await expect(page.locator('input[name="type"][value="income"]')).toBeChecked();
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await page.waitForFunction(() => document.body.dataset.view === 'home');
  await expect(page.locator('#home-income')).toHaveText('NT$800');
  await expect(page.locator('#home-list')).toContainText('獎學金');

  await gotoTab(page, '更多');
  await page.locator('#new-income-cat').fill('家教');
  await page.getByRole('button', { name: '新增收入分類', exact: true }).click();
  await expect(page.locator('#toast')).toHaveText('已新增分類');
  await gotoTab(page, '首頁');
  await page.getByRole('button', { name: '新增紀錄', exact: true }).click();
  await page.locator('#amount').fill('2400');
  await page.getByRole('radio', { name: '家教', exact: true }).click();
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await page.waitForFunction(() => document.body.dataset.view === 'home');
  const income = await dumpLedger(page);
  const custom = income.records.find((record) => record.amount === 2400);
  expect(custom.type).toBe('income');
  expect(income.categories.find((category) => category.id === custom.categoryId).name).toBe('家教');
});

test('只有標題的 CSV 和空 JSON 不會清資料，舊錯誤會先清掉', async ({ page }) => {
  await openApp(page);
  await addRecord(page, { amount: '60', category: '交通', note: '要留下來' });
  const before = canonFull(await dumpLedger(page));
  await gotoTab(page, '更多');

  await page.locator('#import-file').setInputFiles({
    name: 'blank.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('   \r\n'),
  });
  await expect(page.locator('#settings-error')).toContainText('CSV 是空的');
  await expect(page.locator('#modal')).toBeHidden();

  await page.locator('#import-file').setInputFiles({
    name: 'header.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('類型,金額,分類,日期,備註\r\n'),
  });
  await expect(page.locator('#settings-error')).toContainText('只有標題');
  await expect(page.locator('#settings-error')).not.toContainText('CSV 是空的');
  await expect(page.locator('#modal')).toBeHidden();
  expect(canonFull(await dumpLedger(page))).toEqual(before);

  const ownJson = path.join(results, 'empty-source.json');
  const [jsonDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '匯出 JSON', exact: true }).click(),
  ]);
  await jsonDownload.saveAs(ownJson);
  const emptyBackup = JSON.parse(readFileSync(ownJson, 'utf8'));
  emptyBackup.records = [];
  await page.locator('#import-file').setInputFiles({
    name: 'empty.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(emptyBackup)),
  });
  await expect(page.locator('#settings-error')).toContainText('沒有任何紀錄');
  await expect(page.locator('#settings-error')).not.toContainText('只有標題');
  await expect(page.locator('#modal')).toBeHidden();
  expect(canonFull(await dumpLedger(page))).toEqual(before);

  await page.locator('#import-file').setInputFiles({
    name: 'one.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('類型,金額,分類,日期,備註\r\n支出,60,交通,2026-12-08,要留下來\r\n'),
  });
  await expect(page.locator('#settings-error')).toBeHidden();
  await expect(page.locator('#modal')).toBeVisible();
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.locator('#modal')).toBeHidden();
  expect(canonFull(await dumpLedger(page))).toEqual(before);
});

test('有 CSP，操作時主控台沒有違規', async ({ page }) => {
  const violations = [];
  page.on('console', (message) => {
    const text = message.text();
    if (/content security policy|refused to/i.test(text)) violations.push(text);
  });
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      window.__csp.push(`${event.violatedDirective} ${event.blockedURI}`);
    });
  });
  await openApp(page);
  const policy = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  expect(policy).toContain("default-src 'none'");
  expect(policy).toContain("script-src 'self'");
  expect(policy).toContain("style-src 'self'");
  expect(policy).toContain("worker-src 'self'");
  expect(policy).not.toContain('unsafe-inline');
  await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller, null, { timeout: 15000 });
  await addRecord(page, { amount: '45', category: '餐飲', note: 'CSP 便當' });
  await gotoTab(page, '報表');
  await expect(page.locator('#report-donut svg, #report-bars svg').first()).toBeVisible();
  await gotoTab(page, '更多');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '匯出 CSV', exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.csv$/);
  const found = await page.evaluate(() => window.__csp);
  expect(found).toEqual([]);
  expect(violations).toEqual([]);
});

test('浮動按鈕不遮住最後一列，更多頁有加入主畫面步驟', async ({ page }) => {
  mkdirSync(shots, { recursive: true });
  await openApp(page);
  await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('lingyong-ji');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tx = db.transaction('records', 'readwrite');
    const store = tx.objectStore('records');
    const now = Date.now();
    for (let index = 0; index < 12; index += 1) {
      const day = String(index + 1).padStart(2, '0');
      store.put({
        id: `pad-${index}`,
        type: 'expense',
        amount: 20 + index,
        categoryId: 'exp-transit',
        date: `2026-12-${day}`,
        note: `底部紀錄${index + 1}`,
        month: '2026-12',
        createdAt: now + index,
        updatedAt: now + index,
      });
    }
    await new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.documentElement.dataset.appReady === 'true');
  await page.locator('#toast').waitFor({ state: 'hidden' }).catch(() => {});
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const boxes = await page.evaluate(() => {
    const overlap = (a, b) => a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
    const fab = document.querySelector('#fab').getBoundingClientRect();
    const last = document.querySelector('#home-list .record:last-child');
    const amount = last.querySelector('.record-amt').getBoundingClientRect();
    const row = last.getBoundingClientRect();
    return {
      overlapAmount: overlap(fab, amount),
      overlapRow: overlap(fab, row),
      amountBottom: amount.bottom,
      fabTop: fab.top,
    };
  });
  expect(boxes.overlapAmount).toBe(false);
  expect(boxes.overlapRow).toBe(false);
  expect(boxes.amountBottom).toBeLessThanOrEqual(boxes.fabTop);
  await page.screenshot({ path: path.join(shots, 'home-list-end.png') });

  await gotoTab(page, '更多');
  await expect(page.locator('#install-steps li')).toHaveCount(5);
  await expect(page.locator('#install-steps')).toContainText('加入主畫面');
  await expect(page.locator('#install-steps')).toContainText('分享');
  await expect(page.locator('#install-steps')).toContainText('零用記');
  await page.locator('#install-card').evaluate((element) => {
    const top = element.getBoundingClientRect().top + window.scrollY - 76;
    window.scrollTo(0, Math.max(0, top));
  });
  await page.screenshot({ path: path.join(shots, 'settings-install.png') });
});
