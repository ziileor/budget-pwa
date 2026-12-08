import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { DEFAULT_CATEGORIES } from '../js/defaults.js';
import {
  backupToCSV,
  backupToJSON,
  parseCSV,
  validateCSV,
  validateJSON,
} from '../js/backup.js';
import { formatNT, parseAmount } from '../js/format.js';
import { budgetStatus, daysInMonth, sharePercents } from '../js/stats.js';

let passed = 0;
let failed = 0;

function assert(condition, message) {
  if (condition) {
    passed += 1;
    console.log(`PASS ${message}`);
    return;
  }
  failed += 1;
  console.error(`FAIL ${message}`);
}

function assertEqual(actual, expected, message) {
  const same = JSON.stringify(actual) === JSON.stringify(expected);
  assert(same, same ? message : `${message}\n  actual: ${JSON.stringify(actual)}\n  expected: ${JSON.stringify(expected)}`);
}

const sampleCategories = DEFAULT_CATEGORIES.map((category) => ({ ...category }));
const custom = {
  id: 'c-custom-1',
  type: 'expense',
  name: '實驗材料',
  builtIn: false,
  sort: 20,
  color: '#3D5A80',
};
const categories = [...sampleCategories, custom];
const records = [
  {
    id: 'rec-1',
    type: 'expense',
    amount: 120,
    categoryId: 'exp-food',
    date: '2026-12-01',
    note: '早餐，咖啡',
    createdAt: 1000,
    updatedAt: 1000,
  },
  {
    id: 'rec-2',
    type: 'expense',
    amount: 80,
    categoryId: 'c-custom-1',
    date: '2026-12-02',
    note: '他說"好"\n下一行',
    createdAt: 2000,
    updatedAt: 2000,
  },
  {
    id: 'rec-3',
    type: 'income',
    amount: 5000,
    categoryId: 'inc-allowance',
    date: '2026-12-01',
    note: '<img src=x onerror=alert(1)>',
    createdAt: 1500,
    updatedAt: 1500,
  },
];
const budgets = { '2026-12': 8000 };

const json = backupToJSON({ categories, records, budgets });
const jsonResult = validateJSON(json);
assert(jsonResult.ok, 'JSON 往返通過驗證');
if (jsonResult.ok) {
  const byId = new Map(jsonResult.data.records.map((record) => [record.id, record]));
  assertEqual(jsonResult.data.records.length, 3, 'JSON 紀錄筆數');
  assertEqual(byId.get('rec-2').note, '他說"好"\n下一行', 'JSON 保留引號與換行');
  assertEqual(byId.get('rec-3').note, '<img src=x onerror=alert(1)>', 'JSON 保留原始備註文字');
  assertEqual(byId.get('rec-1').amount, 120, 'JSON 金額');
  assertEqual(jsonResult.data.budgets['2026-12'], 8000, 'JSON 預算');
  assert(jsonResult.data.categories.some((category) => category.name === '實驗材料' && category.type === 'expense'), 'JSON 自訂分類');
  assert(jsonResult.data.categories.some((category) => category.id === 'exp-food' && category.name === '餐飲'), 'JSON 預設分類');
}

const polluted = `{"__proto__":{"polluted":true},${json.trim().slice(1)}`;
const pollutedResult = validateJSON(polluted);
assert(pollutedResult.ok, '含 __proto__ 的 JSON 仍可驗證');
assert(({}).polluted === undefined, '匯入不會污染 Object.prototype');

assert(!validateJSON('{').ok, '壞掉的 JSON 被拒絕');
assert(validateJSON('{"app":"other","version":1}').errors[0].includes('不是零用記'), '拒絕其他 App 的檔案');
const badDate = json.replace('2026-12-01', '2026-02-31');
const badDateResult = validateJSON(badDate);
assert(!badDateResult.ok && badDateResult.errors.some((error) => error.includes('日期不存在')), '拒絕不存在的日期');

const csv = backupToCSV(records, categories);
assert(csv.charCodeAt(0) === 0xfeff, 'CSV 含 UTF-8 BOM');
const csvResult = validateCSV(csv);
assert(csvResult.ok, 'CSV 往返通過驗證');
if (csvResult.ok) {
  const canon = (list, cats) => list.map((record) => ({
    type: record.type,
    amount: record.amount,
    category: cats.find((category) => category.id === record.categoryId).name,
    date: record.date,
    note: record.note,
  })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  assertEqual(canon(csvResult.data.records, csvResult.data.categories), canon(records, categories), 'CSV 紀錄內容相同');
  assertEqual(csvResult.data.budgets, {}, 'CSV 不含預算');
  assert(csvResult.data.categories.some((category) => category.name === '實驗材料'), 'CSV 會建立缺少的分類');
}

const quoted = parseCSV('類型,金額,分類,日期,備註\r\n支出,10,餐飲,2026-12-01,"他說""好"",而且換行\n第二行"\r\n');
assert(quoted.ok && quoted.rows[1][4] === '他說"好",而且換行\n第二行', 'CSV 解析引號、逗號與換行');

const badRow = validateCSV('類型,金額,分類,日期,備註\n支出,12.5,餐飲,2026-12-01,x\n支出,20,餐飲,2026-12-02,y\n');
assert(!badRow.ok && badRow.errors.some((error) => error.includes('第 2 列')), '壞掉的列會標出列號');
assert(!badRow.data, '有錯誤時不會回傳部分資料');
assert(!validateCSV('hello').ok, '無法辨識的 CSV 被拒絕');

assertEqual(parseAmount('1,200'), { ok: true, value: 1200 }, '千分位金額');
assertEqual(parseAmount('１２３').value, 123, '全形數字');
assert(!parseAmount('12.5').ok, '拒絕小數');
assert(!parseAmount('0').ok, '拒絕 0 元');
assertEqual(formatNT(1234567), 'NT$1,234,567', '新台幣格式');
assertEqual(formatNT(-40), '−NT$40', '負數使用減號');

assertEqual(budgetStatus(799, 1000).state, 'ok', '未達 80%');
assertEqual(budgetStatus(800, 1000).state, 'warn', '剛好 80%');
assertEqual(budgetStatus(800, 1000).percent, 80, '80% 顯示');
assertEqual(budgetStatus(1000, 1000).state, 'over', '剛好 100%');
assertEqual(budgetStatus(1200, 1000), { state: 'over', percent: 120, remaining: -200 }, '超出預算');
assertEqual(budgetStatus(10, null).state, 'none', '未設預算');
assertEqual(sharePercents([1, 1, 1]), [34, 33, 33], '百分比加總 100');
assertEqual(daysInMonth('2026-12'), 31, '12 月天數');
assertEqual(daysInMonth('2024-02'), 29, '閏年二月');
assertEqual(daysInMonth('2026-02'), 28, '平年二月');

function walk(dir, files = []) {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, files);
    else files.push(full);
  }
  return files;
}

const sourceRoots = ['js', 'css'].map((dir) => path.resolve(dir));
const sources = [
  path.resolve('index.html'),
  path.resolve('sw.js'),
  path.resolve('manifest.json'),
  ...sourceRoots.flatMap((dir) => walk(dir)),
];
for (const file of sources) {
  const text = readFileSync(file, 'utf8').replaceAll('http://www.w3.org/2000/svg', '');
  assert(!/https?:\/\//i.test(text), `${path.relative(process.cwd(), file)} 沒有外部網址`);
  if (file.endsWith('.js')) assert(!/\.innerHTML\s*=/.test(text), `${path.basename(file)} 不寫入 innerHTML`);
}

console.log(`\n單元測試 ${passed} 通過、${failed} 失敗`);
if (failed > 0) process.exit(1);
