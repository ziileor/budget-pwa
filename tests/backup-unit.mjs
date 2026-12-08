import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { DEFAULT_CATEGORIES } from '../js/defaults.js';
import {
  backupToCSV,
  backupToJSON,
  decodeBackupBytes,
  guardFormula,
  parseCSV,
  restoreFormula,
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
const formulaCategory = {
  id: 'c-formula',
  type: 'expense',
  name: '=Cat',
  builtIn: false,
  sort: 30,
  color: '#3D5A80',
};
const formulaRecords = [
  { id: 'f1', type: 'expense', amount: 30, categoryId: 'exp-food', date: '2026-12-03', note: '=1+1', createdAt: 1, updatedAt: 1 },
  { id: 'f2', type: 'expense', amount: 10, categoryId: 'exp-food', date: '2026-12-04', note: '+cmd|calc', createdAt: 2, updatedAt: 2 },
  { id: 'f3', type: 'expense', amount: 40, categoryId: formulaCategory.id, date: '2026-12-05', note: '-50元', createdAt: 3, updatedAt: 3 },
  { id: 'f4', type: 'income', amount: 5000, categoryId: 'inc-allowance', date: '2026-12-06', note: '@SUM(A1)', createdAt: 4, updatedAt: 4 },
  { id: 'f5', type: 'expense', amount: 15, categoryId: 'exp-food', date: '2026-12-07', note: '\t=cmd', createdAt: 5, updatedAt: 5 },
  { id: 'f6', type: 'expense', amount: 16, categoryId: 'exp-food', date: '2026-12-08', note: '\r=1', createdAt: 6, updatedAt: 6 },
  { id: 'f7', type: 'expense', amount: 17, categoryId: 'exp-food', date: '2026-12-09', note: "'=already", createdAt: 7, updatedAt: 7 },
  { id: 'f8', type: 'expense', amount: 18, categoryId: 'exp-food', date: '2026-12-10', note: '普通早餐', createdAt: 8, updatedAt: 8 },
  { id: 'f9', type: 'expense', amount: 19, categoryId: 'exp-food', date: '2026-12-11', note: '=1,2', createdAt: 9, updatedAt: 9 },
];
const formulaCsv = backupToCSV(formulaRecords, [...categories, formulaCategory]);
const formulaParsed = parseCSV(formulaCsv);
assert(formulaParsed.ok, '公式 CSV 可解析');
assert(formulaParsed.rows[0][0] === '零用記' && formulaParsed.rows[0][1] === '2', 'CSV 第一列是公式前綴標記');
const formulaDataRows = formulaParsed.rows.filter((row) => row[0] === '支出' || row[0] === '收入');
const formulaNotes = formulaDataRows.map((row) => row[4]);
for (const note of ['=1+1', '+cmd|calc', '-50元', '@SUM(A1)', '\t=cmd', '\r=1', "'=already", '=1,2']) {
  assert(formulaNotes.includes(guardFormula(note)), `匯出欄位有公式前綴：${JSON.stringify(note)}`);
  assert(!formulaNotes.includes(note), `危險欄位沒有原樣輸出：${JSON.stringify(note)}`);
  assertEqual(restoreFormula(guardFormula(note)), note, `公式前綴可還原：${JSON.stringify(note)}`);
}
assert(formulaNotes.includes('普通早餐'), '一般備註不加單引號');
assert(formulaParsed.rows.some((row) => row[2] === "'=Cat"), '分類名稱 =Cat 有前綴');
assert(formulaDataRows.every((row) => /^\d+$/.test(row[1])), '金額欄維持正整數、不加前綴');
const formulaImported = validateCSV(formulaCsv);
assert(formulaImported.ok, '公式 CSV 匯入通過驗證');
if (formulaImported.ok) {
  const got = formulaImported.data.records.map((record) => record.note).sort();
  const want = formulaRecords.map((record) => record.note).sort();
  assertEqual(got, want, '公式欄位往返後備註相同');
  const cat = formulaImported.data.categories.find((category) => category.name === '=Cat');
  assert(cat && cat.type === 'expense', '公式分類名稱往返後相同');
  assert(formulaImported.data.records.every((record) => record.amount > 0), '往返後金額仍是正整數');
}

const external = validateCSV('類型,金額,分類,日期,備註\n支出,10,\'=Cat,2026-12-01,\'=z\n支出,11,餐飲,2026-12-02,\'abc\n');
assert(external.ok, '沒有標記的外部 CSV 可匯入');
if (external.ok) {
  const notes = external.data.records.map((record) => record.note).sort();
  assertEqual(notes, ["'=z", "'abc"].sort(), '外部備註的開頭單引號保留');
  assert(external.data.categories.some((category) => category.name === "'=Cat"), '外部分類 \'=Cat 不被剝成 =Cat');
}
const markedOnlyHeader = validateCSV('零用記,2\r\n類型,金額,分類,日期,備註\r\n');
assert(!markedOnlyHeader.ok && markedOnlyHeader.errors.some((error) => error.includes('只有標題')), '有標記但只有標題仍被拒絕');

const emptyJson = JSON.parse(json);
emptyJson.records = [];
const emptyJsonResult = validateJSON(JSON.stringify(emptyJson));
assert(!emptyJsonResult.ok && emptyJsonResult.errors.some((error) => error.includes('沒有任何紀錄')), '空的 records 被拒絕');
assert(!emptyJsonResult.data, '空 JSON 不會回傳可寫入的資料');
const headerOnly = validateCSV('類型,金額,分類,日期,備註\r\n');
assert(!headerOnly.ok && headerOnly.errors.some((error) => error.includes('只有標題')), '只有標題的 CSV 被拒絕');
assert(!headerOnly.data, '只有標題的 CSV 不會回傳可寫入的資料');

const big5 = readFileSync(path.resolve('tests/fixtures/big5-sample.csv'));
const big5Decoded = decodeBackupBytes(big5, 'big5-sample.csv');
assert(big5Decoded.ok && big5Decoded.encoding === 'big5', 'Big5 CSV 會自動轉碼');
assert(big5Decoded.notice.includes('Big5'), 'Big5 轉碼有說明');
const big5Imported = validateCSV(big5Decoded.text);
assert(big5Imported.ok, 'Big5 轉成 UTF-8 後可匯入');
if (big5Imported.ok) {
  assertEqual(big5Imported.data.records[0].note, '早餐', 'Big5 備註還原為早餐');
  assert(big5Imported.data.categories.some((category) => category.name === '餐飲'), 'Big5 分類還原為餐飲');
}
const utf8Csv = Buffer.from('\uFEFF類型,金額,分類,日期,備註\r\n支出,20,餐飲,2026-12-08,午餐\r\n', 'utf8');
const utf8Decoded = decodeBackupBytes(utf8Csv, 'utf8.csv');
assert(utf8Decoded.encoding === 'utf-8' && utf8Decoded.notice === '', 'UTF-8 CSV 不會被當成 Big5');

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
