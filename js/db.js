import { DB_NAME, DB_VERSION, DEFAULT_CATEGORIES, colorForName } from './defaults.js';
import { categoryId, parseCategoryName } from './format.js';

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('資料庫讀取失敗'));
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error || new Error('資料庫交易已中止'));
    transaction.onerror = () => reject(transaction.error || new Error('資料庫交易失敗'));
  });
}

let dbPromise = null;

function open() {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) {
      reject(new Error('這台裝置沒有可用的 IndexedDB'));
      return;
    }
    let request;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (error) {
      reject(error);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('categories')) {
        const categories = db.createObjectStore('categories', { keyPath: 'id' });
        categories.createIndex('byType', 'type');
        for (const category of DEFAULT_CATEGORIES) categories.add({ ...category });
      }
      if (!db.objectStoreNames.contains('records')) {
        const records = db.createObjectStore('records', { keyPath: 'id' });
        records.createIndex('byDate', 'date');
        records.createIndex('byCategory', 'categoryId');
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('無法開啟本機資料庫'));
    request.onblocked = () => reject(new Error('資料庫被其他分頁鎖定，請關掉其他分頁後再試'));
  });
}

export function openDB() {
  if (!dbPromise) {
    dbPromise = open().catch((error) => {
      dbPromise = null;
      throw error;
    });
  }
  return dbPromise;
}

export async function snapshot() {
  const db = await openDB();
  const transaction = db.transaction(['categories', 'records', 'meta'], 'readonly');
  const categoriesRequest = transaction.objectStore('categories').getAll();
  const recordsRequest = transaction.objectStore('records').getAll();
  const metaRequest = transaction.objectStore('meta').getAll();
  const [categories, records, meta] = await Promise.all([
    requestToPromise(categoriesRequest),
    requestToPromise(recordsRequest),
    requestToPromise(metaRequest),
  ]);
  const budgets = {};
  for (const row of meta) {
    if (row && typeof row.key === 'string' && row.key.startsWith('budget:')) {
      budgets[row.key.slice('budget:'.length)] = row.amount;
    }
  }
  return { categories, records, budgets };
}

export async function replaceAll({ categories, records, budgets }) {
  const db = await openDB();
  const transaction = db.transaction(['categories', 'records', 'meta'], 'readwrite');
  const categoryStore = transaction.objectStore('categories');
  const recordStore = transaction.objectStore('records');
  const metaStore = transaction.objectStore('meta');
  categoryStore.clear();
  recordStore.clear();
  metaStore.clear();
  for (const category of categories) categoryStore.put(category);
  for (const record of records) recordStore.put(record);
  for (const [month, amount] of Object.entries(budgets || {})) {
    metaStore.put({ key: `budget:${month}`, amount });
  }
  await transactionDone(transaction);
}

export async function clearAndSeed() {
  await replaceAll({
    categories: DEFAULT_CATEGORIES.map((category) => ({ ...category })),
    records: [],
    budgets: {},
  });
}

export async function saveRecord(record) {
  const db = await openDB();
  const transaction = db.transaction('records', 'readwrite');
  transaction.objectStore('records').put(record);
  await transactionDone(transaction);
}

export async function deleteRecord(id) {
  const db = await openDB();
  const transaction = db.transaction('records', 'readwrite');
  transaction.objectStore('records').delete(id);
  await transactionDone(transaction);
}

export async function addCategory(type, rawName) {
  const parsed = parseCategoryName(rawName);
  if (!parsed.ok) throw new Error(parsed.error);
  const { categories } = await snapshot();
  const sameType = categories.filter((category) => category.type === type);
  if (sameType.length >= 50) throw new Error('分類已達上限（50 個）');
  if (sameType.some((category) => category.name === parsed.value)) throw new Error('這個分類已經有了');
  const sort = sameType.reduce((max, category) => Math.max(max, category.sort || 0), 0) + 1;
  const category = {
    id: categoryId(),
    type,
    name: parsed.value,
    builtIn: false,
    sort,
    color: colorForName(parsed.value),
  };
  const db = await openDB();
  const transaction = db.transaction('categories', 'readwrite');
  transaction.objectStore('categories').put(category);
  await transactionDone(transaction);
  return category;
}

export async function deleteCategory(id) {
  const { categories, records } = await snapshot();
  const category = categories.find((item) => item.id === id);
  if (!category) throw new Error('找不到這個分類');
  if (category.builtIn) throw new Error('預設分類無法刪除');
  const used = records.filter((record) => record.categoryId === id).length;
  if (used > 0) throw new Error(`還有 ${used} 筆紀錄使用「${category.name}」，無法刪除`);
  const db = await openDB();
  const transaction = db.transaction('categories', 'readwrite');
  transaction.objectStore('categories').delete(id);
  await transactionDone(transaction);
}

export async function setBudget(month, amount) {
  const db = await openDB();
  const transaction = db.transaction('meta', 'readwrite');
  const key = `budget:${month}`;
  if (amount == null) transaction.objectStore('meta').delete(key);
  else transaction.objectStore('meta').put({ key, amount });
  await transactionDone(transaction);
}
