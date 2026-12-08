import { APP_ID, BACKUP_VERSION, BUILTIN_IDS, DEFAULT_CATEGORIES, colorForName } from './defaults.js';
import {
  RECORD_ID_RE,
  categoryId,
  parseAmountValue,
  parseCategoryName,
  parseDate,
  parseNote,
  parseTimestamp,
  parseType,
  safeColor,
  uid,
} from './format.js';

const MAX_TEXT = 5_000_000;
const MAX_RECORDS = 5000;
const MAX_CATEGORIES = 100;

export function serializeBackup({ categories, records, budgets }) {
  const sortedCategories = [...categories].sort((a, b) => (
    a.type.localeCompare(b.type) || a.sort - b.sort || a.id.localeCompare(b.id)
  ));
  const sortedRecords = [...records].sort((a, b) => (
    a.date.localeCompare(b.date) || (a.createdAt || 0) - (b.createdAt || 0) || a.id.localeCompare(b.id)
  ));
  const budgetOut = {};
  for (const [month, amount] of Object.entries(budgets || {})) budgetOut[month] = amount;
  return {
    app: APP_ID,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    categories: sortedCategories.map((category) => ({
      id: category.id,
      type: category.type,
      name: category.name,
      builtIn: !!category.builtIn,
      sort: category.sort,
      color: category.color,
    })),
    records: sortedRecords.map((record) => ({
      id: record.id,
      type: record.type,
      amount: record.amount,
      categoryId: record.categoryId,
      date: record.date,
      note: record.note || '',
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    })),
    budgets: budgetOut,
  };
}

export function backupToJSON(data) {
  return `${JSON.stringify(serializeBackup(data), null, 2)}\n`;
}

function csvEscape(value) {
  const text = String(value ?? '');
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function backupToCSV(records, categories) {
  const byId = new Map(categories.map((category) => [category.id, category]));
  const lines = ['類型,金額,分類,日期,備註'];
  const sorted = [...records].sort((a, b) => (
    a.date.localeCompare(b.date) || (a.createdAt || 0) - (b.createdAt || 0) || a.id.localeCompare(b.id)
  ));
  for (const record of sorted) {
    const category = byId.get(record.categoryId);
    lines.push([
      record.type === 'income' ? '收入' : '支出',
      String(record.amount),
      csvEscape(category ? category.name : ''),
      record.date,
      csvEscape(record.note || ''),
    ].join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function parseCSV(text) {
  let source = String(text);
  if (source.charCodeAt(0) === 0xfeff) source = source.slice(1);
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (inQuotes) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      inQuotes = true;
      continue;
    }
    if (char === ',') {
      row.push(field);
      field = '';
      continue;
    }
    if (char === '\n' || char === '\r') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      if (char === '\r' && source[index + 1] === '\n') index += 1;
      continue;
    }
    field += char;
  }

  if (inQuotes) return { ok: false, error: 'CSV 的引號沒有成對' };
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return { ok: true, rows };
}

export function detectFormat(text, filename = '') {
  const trimmed = String(text).replace(/^\uFEFF/, '').trimStart();
  const name = String(filename).toLowerCase();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return 'json';
  if (name.endsWith('.json')) return 'json';
  if (name.endsWith('.csv')) return 'csv';
  if (trimmed.includes('類型') || trimmed.toLowerCase().includes('amount')) return 'csv';
  return null;
}

export function formatErrors(errors) {
  const shown = errors.slice(0, 8);
  const extra = errors.length - shown.length;
  if (extra > 0) shown.push(`還有 ${extra} 個問題`);
  return shown.join('\n');
}

function tooLarge(text) {
  return String(text).length > MAX_TEXT;
}

function pushLimit(errors, condition, message) {
  if (condition) errors.push(message);
}

export function validateJSON(text) {
  if (tooLarge(text)) return { ok: false, errors: ['檔案太大（超過 5MB）'] };
  let raw;
  try {
    raw = JSON.parse(String(text).replace(/^\uFEFF/, ''));
  } catch {
    return { ok: false, errors: ['JSON 格式不正確，請確認檔案完整'] };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['備份格式不正確，最外層必須是物件'] };
  }
  if (raw.app !== APP_ID) return { ok: false, errors: ['這不是零用記的備份檔'] };
  if (raw.version !== BACKUP_VERSION) return { ok: false, errors: ['無法讀取這個版本的備份'] };
  if (!Array.isArray(raw.categories)) return { ok: false, errors: ['備份缺少分類資料'] };
  if (!Array.isArray(raw.records)) return { ok: false, errors: ['備份缺少紀錄陣列'] };

  const errors = [];
  pushLimit(errors, raw.categories.length > MAX_CATEGORIES, `分類超過 ${MAX_CATEGORIES} 個`);
  pushLimit(errors, raw.records.length > MAX_RECORDS, `紀錄超過 ${MAX_RECORDS} 筆`);

  const categories = [];
  const seenIds = new Set();
  const seenNames = new Set();
  raw.categories.forEach((item, index) => {
    const label = `第 ${index + 1} 個分類`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      errors.push(`${label}：格式不正確`);
      return;
    }
    if (typeof item.id !== 'string' || !RECORD_ID_RE.test(item.id)) {
      errors.push(`${label}：編號不正確`);
      return;
    }
    if (seenIds.has(item.id)) {
      errors.push(`${label}：編號重複`);
      return;
    }
    const type = parseType(item.type);
    if (!type.ok) {
      errors.push(`${label}：${type.error}`);
      return;
    }
    const name = parseCategoryName(item.name);
    if (!name.ok) {
      errors.push(`${label}：${name.error}`);
      return;
    }
    const nameKey = `${type.value}\0${name.value}`;
    if (seenNames.has(nameKey)) {
      errors.push(`${label}：同一類型已有相同名稱`);
      return;
    }
    let sort = item.sort;
    if (sort == null) sort = index + 1;
    if (typeof sort !== 'number' || !Number.isInteger(sort) || sort < 0 || sort > 10000) {
      errors.push(`${label}：排序不正確`);
      return;
    }
    seenIds.add(item.id);
    seenNames.add(nameKey);
    categories.push({
      id: item.id,
      type: type.value,
      name: name.value,
      builtIn: BUILTIN_IDS.has(item.id),
      sort,
      color: safeColor(item.color, colorForName(name.value)),
    });
  });

  const categoryById = new Map(categories.map((category) => [category.id, category]));
  const records = [];
  const recordIds = new Set();
  raw.records.forEach((item, index) => {
    const label = `第 ${index + 1} 筆紀錄`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      errors.push(`${label}：格式不正確`);
      return;
    }
    if (typeof item.id !== 'string' || !RECORD_ID_RE.test(item.id)) {
      errors.push(`${label}：編號不正確`);
      return;
    }
    if (recordIds.has(item.id)) {
      errors.push(`${label}：編號重複`);
      return;
    }
    const type = parseType(item.type);
    const amount = parseAmountValue(item.amount);
    const date = parseDate(item.date);
    const note = parseNote(item.note == null ? '' : item.note);
    const createdAt = parseTimestamp(item.createdAt, '建立時間');
    const updatedAt = parseTimestamp(item.updatedAt, '更新時間');
    const category = typeof item.categoryId === 'string' ? categoryById.get(item.categoryId) : null;
    if (!type.ok) errors.push(`${label}：${type.error}`);
    if (!amount.ok) errors.push(`${label}：${amount.error}`);
    if (!date.ok) errors.push(`${label}：${date.error}`);
    if (!note.ok) errors.push(`${label}：${note.error}`);
    if (!createdAt.ok) errors.push(`${label}：${createdAt.error}`);
    if (!updatedAt.ok) errors.push(`${label}：${updatedAt.error}`);
    if (!category) errors.push(`${label}：找不到對應分類`);
    else if (type.ok && category.type !== type.value) errors.push(`${label}：分類和類型不相符`);
    if (!type.ok || !amount.ok || !date.ok || !note.ok || !createdAt.ok || !updatedAt.ok || !category) return;
    if (type.ok && category.type !== type.value) return;
    recordIds.add(item.id);
    records.push({
      id: item.id,
      type: type.value,
      amount: amount.value,
      categoryId: category.id,
      date: date.value,
      note: note.value,
      month: date.value.slice(0, 7),
      createdAt: createdAt.value,
      updatedAt: updatedAt.value,
    });
  });

  const budgets = {};
  if (raw.budgets == null) {
    // 舊檔可以沒有預算。
  } else if (typeof raw.budgets !== 'object' || Array.isArray(raw.budgets)) {
    errors.push('預算格式不正確');
  } else {
    for (const [month, amount] of Object.entries(raw.budgets)) {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
        errors.push(`預算月份「${month}」不正確`);
        continue;
      }
      const parsed = parseAmountValue(amount);
      if (!parsed.ok) {
        errors.push(`${month} 的預算：${parsed.error}`);
        continue;
      }
      budgets[month] = parsed.value;
    }
  }

  if (errors.length) return { ok: false, errors };
  return { ok: true, data: { categories, records, budgets } };
}

const CSV_FIELDS = {
  類型: 'type',
  type: 'type',
  金額: 'amount',
  amount: 'amount',
  分類: 'category',
  category: 'category',
  日期: 'date',
  date: 'date',
  備註: 'note',
  note: 'note',
};

export function validateCSV(text) {
  if (tooLarge(text)) return { ok: false, errors: ['檔案太大（超過 5MB）'] };
  const parsed = parseCSV(text);
  if (!parsed.ok) return { ok: false, errors: [parsed.error] };
  const rows = parsed.rows.filter((row) => row.some((cell) => String(cell).trim() !== ''));
  if (!rows.length) return { ok: false, errors: ['CSV 是空的'] };

  const header = {};
  rows[0].forEach((cell, index) => {
    const key = String(cell).trim().replace(/^\uFEFF/, '');
    const field = CSV_FIELDS[key];
    if (field && header[field] == null) header[field] = index;
  });
  for (const field of ['type', 'amount', 'category', 'date']) {
    if (header[field] == null) {
      return { ok: false, errors: ['CSV 標題列需包含：類型、金額、分類、日期。備註可省略。'] };
    }
  }

  const errors = [];
  const dataRows = rows.slice(1);
  pushLimit(errors, dataRows.length > MAX_RECORDS, `紀錄超過 ${MAX_RECORDS} 筆`);

  const categories = DEFAULT_CATEGORIES.map((category) => ({ ...category }));
  const byName = new Map(categories.map((category) => [`${category.type}\0${category.name}`, category]));
  const records = [];
  const now = Date.now();

  dataRows.forEach((row, index) => {
    const line = index + 2;
    const cell = (field) => (header[field] == null ? '' : row[header[field]] ?? '');
    const type = parseType(String(cell('type')).trim());
    const amount = parseAmountValue(String(cell('amount')).trim());
    const name = parseCategoryName(String(cell('category')));
    const date = parseDate(String(cell('date')).trim());
    const note = parseNote(header.note == null ? '' : String(cell('note')));
    const problems = [type, amount, name, date, note].filter((item) => !item.ok);
    if (problems.length) {
      problems.forEach((item) => errors.push(`第 ${line} 列：${item.error}`));
      return;
    }
    const key = `${type.value}\0${name.value}`;
    let category = byName.get(key);
    if (!category) {
      if (categories.length >= MAX_CATEGORIES) {
        errors.push(`第 ${line} 列：分類數量超過上限`);
        return;
      }
      category = {
        id: categoryId(),
        type: type.value,
        name: name.value,
        builtIn: false,
        sort: 100 + categories.length,
        color: colorForName(name.value),
      };
      categories.push(category);
      byName.set(key, category);
    }
    records.push({
      id: uid(),
      type: type.value,
      amount: amount.value,
      categoryId: category.id,
      date: date.value,
      note: note.value,
      month: date.value.slice(0, 7),
      createdAt: now + index,
      updatedAt: now + index,
    });
  });

  if (errors.length) return { ok: false, errors };
  return { ok: true, data: { categories, records, budgets: {} } };
}
