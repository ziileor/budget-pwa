import { backupToCSV, backupToJSON, decodeBackupBytes, detectFormat, formatErrors, validateCSV, validateJSON } from './backup.js';
import { renderDaily, renderDonut } from './charts.js';
import { addCategory, clearAndSeed, deleteCategory, deleteRecord, openDB, replaceAll, saveRecord, setBudget, snapshot } from './db.js';
import {
  currentMonth,
  formatDateLabel,
  formatMonth,
  formatNT,
  formatSignedNT,
  parseAmount,
  parseDate,
  parseNote,
  safeColor,
  shiftMonth,
  todayISO,
  uid,
} from './format.js';
import { budgetStatus, dailyValues, recentRecords, sharePercents, summarizeMonth } from './stats.js';

const state = {
  categories: [],
  records: [],
  budgets: {},
  reportMonth: currentMonth(),
  budgetMonth: currentMonth(),
  editing: null,
};

const $ = (id) => document.getElementById(id);

let renderSeq = 0;
let saving = false;
let toastTimer = 0;
let modalResolve = null;

function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function categoriesOf(type) {
  return state.categories
    .filter((category) => category.type === type)
    .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name, 'zh-Hant'));
}

function showAlert(id, message) {
  const node = $(id);
  node.textContent = message || '';
  node.hidden = !message;
}

function toast(message) {
  const node = $('toast');
  node.textContent = message;
  node.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    node.hidden = true;
  }, 2200);
}

function confirmModal({ title, body, okText }) {
  return new Promise((resolve) => {
    modalResolve = resolve;
    $('modal-title').textContent = title;
    $('modal-body').textContent = body;
    $('modal-ok').textContent = okText;
    $('modal').hidden = false;
    document.body.classList.add('modal-open');
    try { $('app').inert = true; } catch { /* 舊版瀏覽器沒有 inert */ }
    $('modal-ok').focus();
  });
}

function closeModal(result) {
  if (!modalResolve) return;
  const resolve = modalResolve;
  modalResolve = null;
  $('modal').hidden = true;
  document.body.classList.remove('modal-open');
  try { $('app').inert = false; } catch { /* 舊版瀏覽器沒有 inert */ }
  resolve(result);
}

function budgetCopy(status, expense, budget) {
  if (status.state === 'over') {
    const over = expense - budget;
    if (over === 0) {
      return { title: '已用完預算', body: `這個月支出 ${formatNT(expense)}，剛好用完預算。` };
    }
    return { title: '已超出預算', body: `這個月支出 ${formatNT(expense)}，超出 ${formatNT(over)}。` };
  }
  if (status.state === 'warn') {
    return {
      title: '預算快用完了',
      body: `已使用 ${status.percent}%，剩餘 ${formatNT(status.remaining)}。`,
    };
  }
  return null;
}

function hexToRgba(hex, alpha) {
  const value = hex.replace('#', '');
  const red = Number.parseInt(value.slice(0, 2), 16);
  const green = Number.parseInt(value.slice(2, 4), 16);
  const blue = Number.parseInt(value.slice(4, 6), 16);
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

function renderBudgetBanner(container, month, expense, { hideIfNone = false } = {}) {
  container.replaceChildren();
  const budget = Object.prototype.hasOwnProperty.call(state.budgets, month) ? state.budgets[month] : null;
  const status = budgetStatus(expense, budget);
  if (status.state === 'none') {
    if (hideIfNone) return;
    const paragraph = document.createElement('p');
    paragraph.className = 'budget-empty';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'text-btn';
    button.textContent = '設定本月預算';
    button.addEventListener('click', () => go('#/budget'));
    paragraph.append('尚未設定本月預算。', button);
    container.append(paragraph);
    return;
  }

  const wrap = document.createElement('div');
  wrap.className = `budget-card is-${status.state}`;
  const top = document.createElement('div');
  top.className = 'budget-top';
  const label = document.createElement('span');
  label.textContent = '本月預算';
  const rest = document.createElement('strong');
  rest.textContent = status.remaining < 0
    ? `超出 ${formatNT(Math.abs(status.remaining))}`
    : `剩餘 ${formatNT(status.remaining)}`;
  top.append(label, rest);

  const bar = document.createElement('div');
  bar.className = 'bar';
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', '100');
  bar.setAttribute('aria-valuenow', String(Math.min(100, status.percent)));
  bar.setAttribute('aria-valuetext', `已使用 ${status.percent}%`);
  bar.setAttribute('aria-label', '本月預算使用率');
  const fill = document.createElement('span');
  fill.style.width = `${Math.min(100, status.percent)}%`;
  bar.append(fill);

  const meta = document.createElement('p');
  meta.className = 'budget-meta';
  meta.textContent = `已支出 ${formatNT(expense)}／${formatNT(budget)}（${status.percent}%）`;
  wrap.append(top, bar, meta);

  const message = budgetCopy(status, expense, budget);
  if (message) {
    const alert = document.createElement('div');
    alert.className = `warn is-${status.state}`;
    alert.setAttribute('role', 'alert');
    const heading = document.createElement('strong');
    heading.textContent = message.title;
    const body = document.createElement('p');
    body.textContent = message.body;
    alert.append(heading, body);
    wrap.append(alert);
  }
  container.append(wrap);
}

function renderRecordList(container, records) {
  container.replaceChildren();
  const today = todayISO();
  for (const record of records) {
    const category = state.categories.find((item) => item.id === record.categoryId);
    const name = category ? category.name : '未分類';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'record';

    const avatar = document.createElement('span');
    avatar.className = 'avatar';
    avatar.textContent = [...name][0] || '·';
    const color = safeColor(category && category.color, '#6B645C');
    avatar.style.color = color;
    avatar.style.background = hexToRgba(color, 0.16);

    const main = document.createElement('span');
    main.className = 'record-main';
    const title = document.createElement('span');
    title.className = 'record-title';
    title.textContent = record.note || name;
    const meta = document.createElement('span');
    meta.className = 'record-meta';
    meta.textContent = record.note
      ? `${formatDateLabel(record.date, today)} · ${name}`
      : formatDateLabel(record.date, today);
    main.append(title, meta);

    const amount = document.createElement('span');
    amount.className = `record-amt is-${record.type}`;
    amount.textContent = formatSignedNT(record.type, record.amount);

    button.append(avatar, main, amount);
    button.addEventListener('click', () => go(`#/edit/${encodeURIComponent(record.id)}`));
    container.append(button);
  }
}

function renderHome() {
  const month = currentMonth();
  const summary = summarizeMonth(state.records, state.categories, month);
  $('home-month').textContent = formatMonth(month);
  const balance = $('home-balance');
  balance.textContent = formatNT(summary.balance);
  balance.classList.toggle('is-negative', summary.balance < 0);
  $('home-income').textContent = formatNT(summary.income);
  $('home-expense').textContent = formatNT(summary.expense);
  renderBudgetBanner($('home-budget'), month, summary.expense);
  const recent = recentRecords(state.records, 30);
  renderRecordList($('home-list'), recent);
  $('home-empty').hidden = recent.length !== 0;
  $('home-list').hidden = recent.length === 0;
}

function renderChips(selectedId) {
  const wrap = $('category-chips');
  wrap.replaceChildren();
  const all = state.categories;
  const picked = all.some((category) => category.id === selectedId)
    ? selectedId
    : (categoriesOf('expense')[0] && categoriesOf('expense')[0].id);
  for (const type of ['expense', 'income']) {
    const heading = document.createElement('p');
    heading.className = 'chip-heading';
    heading.textContent = type === 'expense' ? '支出' : '收入';
    wrap.append(heading);
    const row = document.createElement('div');
    row.className = 'chips';
    const list = categoriesOf(type);
    if (!list.length) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = '還沒有這個類型的分類';
      row.append(empty);
    }
    for (const category of list) {
      const label = document.createElement('label');
      label.className = 'chip';
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'category';
      input.value = category.id;
      input.checked = category.id === picked;
      input.addEventListener('change', () => {
        if (!input.checked) return;
        const typeInput = document.querySelector(`input[name="type"][value="${category.type}"]`);
        if (typeInput && !typeInput.checked) typeInput.checked = true;
      });
      const dot = document.createElement('i');
      dot.className = 'dot';
      const color = safeColor(category.color, '');
      if (color) dot.style.background = color;
      const name = document.createElement('span');
      name.textContent = category.name;
      label.append(input, dot, name);
      row.append(label);
    }
    wrap.append(row);
  }
}

// 草稿只屬於一次「進入新增頁」。點＋後、IndexedDB 讀完前打的金額要留下；
// 上一頁、網址、捷徑、重新整理或另一次進入都會換新世代並清空。
const pageSession = Math.random().toString(36).slice(2);
let entryToken = 0;
let pendingEntry = false;
let newDraft = { token: 0, amountEdited: false, amount: '' };

function blankDraft() {
  return { token: 0, amountEdited: false, amount: '' };
}

function startNewEntry() {
  entryToken += 1;
  state.editing = null;
  newDraft = { token: entryToken, amountEdited: false, amount: '' };
  $('amount').value = '';
  updateAmountPreview();
}

function discardNewDraft() {
  pendingEntry = false;
  entryToken += 1;
  newDraft = blankDraft();
  $('amount').value = '';
  updateAmountPreview();
}

function keepCurrentEntryAmount() {
  return newDraft.token === entryToken && newDraft.amountEdited;
}

function focusNewAmount() {
  startNewEntry();
  pendingEntry = true;
  for (const name of ['home', 'form', 'report', 'budget', 'settings']) {
    $(`view-${name}`).hidden = name !== 'form';
  }
  document.body.classList.remove('is-home', 'is-form', 'is-report', 'is-budget', 'is-settings');
  document.body.classList.add('is-form');
  document.body.dataset.view = 'form';
  $('save-btn').disabled = false;
  $('back-btn').disabled = false;
  $('title').textContent = '新增紀錄';
  const amount = $('amount');
  amount.value = '';
  amount.focus();
}

function updateAmountPreview() {
  const raw = $('amount').value;
  const parsed = parseAmount(raw);
  if (!raw.trim()) $('amount-preview').textContent = 'NT$0';
  else $('amount-preview').textContent = parsed.ok ? formatNT(parsed.value) : '請輸入整數';
}

function updateNoteCount() {
  $('note-count').textContent = `${[...$('note').value].length}/200`;
}

function renderForm(id) {
  let record = null;
  if (id) {
    record = state.records.find((item) => item.id === id) || null;
    if (!record) {
      state.editing = null;
      toast('找不到這筆紀錄');
      go('#/home');
      return false;
    }
  }
  state.editing = record;
  showAlert('form-error', '');
  $('form-delete').hidden = !record;
  const type = record ? record.type : 'expense';
  for (const input of document.querySelectorAll('input[name="type"]')) {
    input.checked = input.value === type;
  }
  const amount = $('amount');
  if (record) {
    newDraft = blankDraft();
    amount.value = String(record.amount);
  } else if (keepCurrentEntryAmount()) {
    if (amount.value !== newDraft.amount) amount.value = newDraft.amount;
  } else if (newDraft.token === entryToken && document.activeElement === amount && amount.value !== '') {
    newDraft.amountEdited = true;
    newDraft.amount = amount.value;
  } else {
    amount.value = '';
  }
  $('date').value = record ? record.date : todayISO();
  $('note').value = record ? record.note : '';
  updateAmountPreview();
  updateNoteCount();
  const selected = record ? record.categoryId : (categoriesOf(type)[0] && categoriesOf(type)[0].id);
  renderChips(selected);
  const form = $('record-form');
  form.dataset.formEpoch = String(Number(form.dataset.formEpoch || 0) + 1);
  if (!record) form.dataset.entryToken = `${pageSession}-${entryToken}`;
  return true;
}

function renderReport() {
  const month = state.reportMonth;
  $('report-label').textContent = formatMonth(month);
  const summary = summarizeMonth(state.records, state.categories, month);
  $('report-income').textContent = formatNT(summary.income);
  $('report-expense').textContent = formatNT(summary.expense);
  $('report-balance').textContent = formatNT(summary.balance);
  const empty = summary.expense === 0;
  $('report-empty').hidden = !empty;
  $('report-charts').hidden = empty;
  if (empty) return;

  const percents = sharePercents(summary.categoryShares.map((slice) => slice.total));
  const legend = $('report-legend');
  legend.replaceChildren();
  summary.categoryShares.forEach((slice, index) => {
    const item = document.createElement('li');
    const swatch = document.createElement('i');
    swatch.style.background = safeColor(slice.color, '#6B645C');
    const name = document.createElement('span');
    name.className = 'legend-name';
    name.textContent = slice.name;
    const amount = document.createElement('span');
    amount.className = 'legend-amt';
    amount.textContent = formatNT(slice.total);
    const percent = document.createElement('span');
    percent.className = 'legend-pct';
    percent.textContent = `${percents[index]}%`;
    item.append(swatch, name, amount, percent);
    legend.append(item);
  });
  $('report-donut-total').textContent = formatNT(summary.expense);
  renderDonut($('report-donut'), summary.categoryShares, summary.expense, cssVar('--line') || '#E6DDD2');

  const values = dailyValues(summary.byDay, month);
  const max = values.reduce((peak, value) => Math.max(peak, value), 0);
  const activeDays = values.filter((value) => value > 0).length;
  $('report-peak').textContent = max > 0 ? `單日最高 ${formatNT(max)}` : '';
  $('report-daily-summary').textContent = `每日支出長條圖，${activeDays} 天有支出，單日最高 ${formatNT(max)}。`;
  renderDaily($('report-bars'), values, {
    max,
    fill: cssVar('--expense') || '#B4381B',
    muted: cssVar('--muted') || '#6E655C',
    track: cssVar('--line') || '#E6DDD2',
  });
}

function renderBudget() {
  const month = state.budgetMonth;
  $('budget-label').textContent = formatMonth(month);
  const summary = summarizeMonth(state.records, state.categories, month);
  const budget = Object.prototype.hasOwnProperty.call(state.budgets, month) ? state.budgets[month] : null;
  $('budget-input').value = budget == null ? '' : String(budget);
  showAlert('budget-error', '');
  renderBudgetBanner($('budget-status'), month, summary.expense, { hideIfNone: true });
}

function renderCategoryGroup(type) {
  const list = $(type === 'expense' ? 'expense-categories' : 'income-categories');
  list.replaceChildren();
  for (const category of categoriesOf(type)) {
    const item = document.createElement('li');
    const dot = document.createElement('i');
    dot.className = 'dot';
    const color = safeColor(category.color, '');
    if (color) dot.style.background = color;
    const name = document.createElement('span');
    name.className = 'cat-name';
    name.textContent = category.name;
    item.append(dot, name);
    if (category.builtIn) {
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = '預設';
      item.append(badge);
    } else {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'text-btn danger';
      button.textContent = '刪除';
      button.setAttribute('aria-label', `刪除分類 ${category.name}`);
      button.addEventListener('click', () => onDeleteCategory(category.id));
      item.append(button);
    }
    list.append(item);
  }
}

function renderSettings() {
  renderCategoryGroup('expense');
  renderCategoryGroup('income');
  showAlert('settings-error', '');
  showAlert('settings-notice', '');
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const tip = $('standalone-tip');
  const apple = /iPhone|iPad/.test(navigator.userAgent);
  if (apple && !standalone) {
    tip.hidden = false;
    tip.textContent = '用 Safari 的「分享」→「加入主畫面」開啟，離線會比較穩，資料也不容易被系統清掉。';
  } else {
    tip.hidden = true;
    tip.textContent = '';
  }
  updateStorageStatus();
}

function applyChrome(view) {
  document.body.classList.remove('is-home', 'is-form', 'is-report', 'is-budget', 'is-settings');
  document.body.classList.add(`is-${view}`);
  document.body.dataset.view = view;
  for (const name of ['home', 'form', 'report', 'budget', 'settings']) {
    $(`view-${name}`).hidden = name !== view;
  }
  const titles = {
    home: '零用記',
    form: state.editing ? '編輯紀錄' : '新增紀錄',
    report: '月報表',
    budget: '每月預算',
    settings: '更多',
  };
  $('title').textContent = titles[view];
  document.title = view === 'home' ? '零用記' : `${titles[view]} · 零用記`;
  $('save-btn').disabled = view !== 'form';
  $('back-btn').disabled = view !== 'form';
  for (const button of document.querySelectorAll('[data-nav]')) {
    const current = button.dataset.nav === view;
    if (current) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  window.scrollTo(0, 0);
}

function parseRoute() {
  let raw = '';
  try {
    raw = decodeURIComponent(location.hash.replace(/^#/, ''));
  } catch {
    raw = '';
  }
  const parts = raw.split('/').filter(Boolean);
  const name = parts[0] || 'home';
  if (name === 'new') return { view: 'form', id: null };
  if (name === 'edit') return { view: 'form', id: parts[1] || '' };
  if (name === 'report' || name === 'budget' || name === 'settings' || name === 'home') return { view: name };
  return { view: 'home' };
}

function go(hash) {
  if (location.hash === hash) {
    renderRoute();
    return;
  }
  location.hash = hash;
}

async function reload() {
  const data = await snapshot();
  state.categories = data.categories;
  state.records = data.records;
  state.budgets = data.budgets;
}

async function renderRoute() {
  const seq = ++renderSeq;
  const route = parseRoute();
  if (route.view === 'form' && !route.id) {
    if (pendingEntry) pendingEntry = false;
    else startNewEntry();
  } else discardNewDraft();
  try {
    await reload();
  } catch (error) {
    showBootError(error);
    return;
  }
  if (seq !== renderSeq) return;
  $('boot-error').hidden = true;
  if (route.view === 'form') {
    const ok = renderForm(route.id);
    if (!ok) return;
    applyChrome('form');
    const amount = $('amount');
    amount.focus();
    document.documentElement.dataset.appReady = 'true';
    return;
  }
  if (route.view === 'home') renderHome();
  else if (route.view === 'report') renderReport();
  else if (route.view === 'budget') renderBudget();
  else renderSettings();
  applyChrome(route.view);
  document.documentElement.dataset.appReady = 'true';
}

function showBootError(error) {
  const node = $('boot-error');
  node.hidden = false;
  const name = error && error.name;
  if (name === 'SecurityError' || name === 'InvalidStateError') {
    node.textContent = '無法使用本機資料庫。若你正在使用無痕模式，請改用一般分頁，或加入主畫面後再開啟。';
  } else {
    node.textContent = '無法開啟本機資料庫。請重新開啟 App 再試一次。';
  }
  $('view-home').hidden = false;
  document.body.classList.add('is-home');
  document.documentElement.dataset.appReady = 'error';
}

async function onSave(event) {
  event.preventDefault();
  if (saving || document.body.dataset.view !== 'form') return;
  const amount = parseAmount($('amount').value);
  if (!$('date').value) return showAlert('form-error', '請選擇日期');
  const date = parseDate($('date').value);
  const note = parseNote($('note').value);
  const typeInput = document.querySelector('input[name="type"]:checked');
  const categoryInput = document.querySelector('input[name="category"]:checked');
  if (!amount.ok) return showAlert('form-error', amount.error);
  if (!date.ok) return showAlert('form-error', date.error);
  if (!note.ok) return showAlert('form-error', note.error);
  if (!typeInput) return showAlert('form-error', '請選擇收入或支出');
  if (!categoryInput) return showAlert('form-error', '請選擇分類');
  const category = state.categories.find((item) => item.id === categoryInput.value);
  if (!category || category.type !== typeInput.value) return showAlert('form-error', '分類和類型不相符');

  const now = Date.now();
  const record = {
    id: state.editing ? state.editing.id : uid(),
    type: typeInput.value,
    amount: amount.value,
    categoryId: category.id,
    date: date.value,
    note: note.value,
    month: date.value.slice(0, 7),
    createdAt: state.editing ? state.editing.createdAt : now,
    updatedAt: now,
  };
  saving = true;
  $('save-btn').disabled = true;
  try {
    await saveRecord(record);
    discardNewDraft();
    toast(state.editing ? '已更新' : '已儲存');
    go('#/home');
  } catch {
    showAlert('form-error', '儲存失敗，請再試一次');
    $('save-btn').disabled = false;
  } finally {
    saving = false;
  }
}

async function onDelete() {
  if (!state.editing) return;
  const ok = await confirmModal({
    title: '刪除這筆紀錄？',
    body: '刪除後無法從記帳本復原。若還需要，請先到「更多」匯出備份。',
    okText: '刪除',
  });
  if (!ok) return;
  try {
    await deleteRecord(state.editing.id);
    discardNewDraft();
    toast('已刪除');
    go('#/home');
  } catch {
    showAlert('form-error', '刪除失敗，請再試一次');
  }
}

async function onSaveBudget() {
  const parsed = parseAmount($('budget-input').value);
  if (!parsed.ok) {
    showAlert('budget-error', parsed.error);
    return;
  }
  try {
    await setBudget(state.budgetMonth, parsed.value);
    toast('已儲存預算');
    await reload();
    renderBudget();
  } catch {
    showAlert('budget-error', '儲存失敗，請再試一次');
  }
}

async function onClearBudget() {
  try {
    await setBudget(state.budgetMonth, null);
    toast('已清除預算');
    await reload();
    renderBudget();
  } catch {
    showAlert('budget-error', '清除失敗，請再試一次');
  }
}

async function onAddCategory(type) {
  const input = $(type === 'expense' ? 'new-expense-cat' : 'new-income-cat');
  try {
    await addCategory(type, input.value);
    input.value = '';
    await reload();
    renderCategoryGroup(type);
    showAlert('settings-error', '');
    toast('已新增分類');
  } catch (error) {
    showAlert('settings-error', error.message || '無法新增分類');
  }
}

async function onDeleteCategory(id) {
  try {
    await deleteCategory(id);
    await reload();
    renderCategoryGroup('expense');
    renderCategoryGroup('income');
    toast('已刪除分類');
  } catch (error) {
    showAlert('settings-error', error.message || '無法刪除分類');
  }
}

function downloadBlob(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function onExportJSON() {
  const json = backupToJSON({
    categories: state.categories,
    records: state.records,
    budgets: state.budgets,
  });
  downloadBlob(`lingyong-ji-${todayISO()}.json`, json, 'application/json');
  toast('已匯出 JSON');
}

function onExportCSV() {
  const csv = backupToCSV(state.records, state.categories);
  downloadBlob(`lingyong-ji-${todayISO()}.csv`, csv, 'text/csv;charset=utf-8');
  toast('已匯出 CSV');
}

async function onImportFile(event) {
  const input = event.target;
  const file = input.files && input.files[0];
  input.value = '';
  showAlert('settings-error', '');
  showAlert('settings-notice', '');
  if (!file) return;
  let decoded;
  try {
    decoded = decodeBackupBytes(await file.arrayBuffer(), file.name);
  } catch {
    showAlert('settings-error', '無法讀取檔案');
    return;
  }
  if (!decoded.ok) {
    showAlert('settings-error', decoded.error || '無法讀取檔案');
    return;
  }
  if (decoded.notice) showAlert('settings-notice', decoded.notice);
  const text = decoded.text;
  const format = detectFormat(text, file.name);
  if (!format) {
    showAlert('settings-error', '無法辨識備份格式，請選擇 JSON 或 CSV。');
    return;
  }
  const result = format === 'json' ? validateJSON(text) : validateCSV(text);
  if (!result.ok) {
    showAlert('settings-error', formatErrors(result.errors));
    return;
  }
  const count = result.data.records.length;
  const notice = decoded.notice ? `${decoded.notice} ` : '';
  const body = format === 'json'
    ? `將以備份裡的 ${count} 筆紀錄取代這支手機上的紀錄、分類與預算。此動作無法還原。`
    : `${notice}將以這份 CSV 的 ${count} 筆紀錄取代現有紀錄。預算會被清除，分類會依名稱重新對應。此動作無法還原。`;
  const ok = await confirmModal({
    title: '要以備份取代現有資料嗎？',
    body,
    okText: '取代現有資料',
  });
  if (!ok) return;
  try {
    await replaceAll(result.data);
    toast(decoded.encoding === 'big5' ? `已匯入 ${count} 筆紀錄（Big5 已轉成 UTF-8）` : `已匯入 ${count} 筆紀錄`);
    await reload();
    renderSettings();
  } catch {
    showAlert('settings-error', '匯入失敗，原本的資料沒有被改動。');
  }
}

async function onClear() {
  const ok = await confirmModal({
    title: '清除所有資料？',
    body: '紀錄、自訂分類和預算都會刪除，只留下預設分類。此動作無法還原。',
    okText: '確定清除',
  });
  if (!ok) return;
  try {
    await clearAndSeed();
    toast('已清除');
    await reload();
    renderSettings();
  } catch {
    showAlert('settings-error', '清除失敗，請再試一次');
  }
}

function updateOffline() {
  $('offline-banner').hidden = navigator.onLine;
}

async function updateStorageStatus() {
  const worker = $('sw-status');
  const persist = $('persist-status');
  const active = !!(navigator.serviceWorker && navigator.serviceWorker.controller);
  worker.textContent = active ? '已就緒' : '尚未就緒（請連上網路開啟一次）';
  if (!navigator.storage || !navigator.storage.persist) {
    persist.textContent = '這台瀏覽器沒有提供';
    return;
  }
  try {
    let granted = await navigator.storage.persisted();
    if (!granted) granted = await navigator.storage.persist();
    persist.textContent = granted ? '已取得' : '未取得（加入主畫面後比較不容易被清掉）';
  } catch {
    persist.textContent = '無法判斷';
  }
}

function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'http:' && location.protocol !== 'https:') return;
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
  if (hadController) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (document.body.classList.contains('is-form')) return;
      location.reload();
    });
  }
}

function bind() {
  for (const button of document.querySelectorAll('[data-nav]')) {
    button.addEventListener('click', () => go(`#/${button.dataset.nav}`));
  }
  $('fab').addEventListener('click', () => {
    focusNewAmount();
    go('#/new');
  });
  $('back-btn').addEventListener('click', () => {
    discardNewDraft();
    go('#/home');
  });
  $('backup-hint').addEventListener('click', () => go('#/settings'));
  $('record-form').addEventListener('submit', onSave);
  $('form-delete').addEventListener('click', onDelete);
  $('amount').addEventListener('input', () => {
    if (!state.editing && newDraft.token === entryToken) {
      newDraft.amountEdited = true;
      newDraft.amount = $('amount').value;
    }
    updateAmountPreview();
  });
  $('note').addEventListener('input', updateNoteCount);
  for (const input of document.querySelectorAll('input[name="type"]')) {
    input.addEventListener('change', () => {
      if (!input.checked) return;
      const selected = document.querySelector('input[name="category"]:checked');
      const selectedCategory = selected && state.categories.find((category) => category.id === selected.value);
      if (selectedCategory && selectedCategory.type === input.value) return;
      const first = categoriesOf(input.value)[0];
      renderChips(first && first.id);
    });
  }
  $('report-prev').addEventListener('click', () => {
    state.reportMonth = shiftMonth(state.reportMonth, -1);
    renderReport();
  });
  $('report-next').addEventListener('click', () => {
    state.reportMonth = shiftMonth(state.reportMonth, 1);
    renderReport();
  });
  $('budget-prev').addEventListener('click', () => {
    state.budgetMonth = shiftMonth(state.budgetMonth, -1);
    renderBudget();
  });
  $('budget-next').addEventListener('click', () => {
    state.budgetMonth = shiftMonth(state.budgetMonth, 1);
    renderBudget();
  });
  $('budget-save').addEventListener('click', onSaveBudget);
  $('budget-clear').addEventListener('click', onClearBudget);
  $('export-json').addEventListener('click', onExportJSON);
  $('export-csv').addEventListener('click', onExportCSV);
  $('import-btn').addEventListener('click', () => $('import-file').click());
  $('import-file').addEventListener('change', onImportFile);
  $('clear-data').addEventListener('click', onClear);
  $('add-expense-cat').addEventListener('click', () => onAddCategory('expense'));
  $('add-income-cat').addEventListener('click', () => onAddCategory('income'));
  $('new-expense-cat').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      onAddCategory('expense');
    }
  });
  $('new-income-cat').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      onAddCategory('income');
    }
  });
  $('modal-ok').addEventListener('click', () => closeModal(true));
  $('modal-cancel').addEventListener('click', () => closeModal(false));
  $('modal').addEventListener('click', (event) => {
    if (event.target === $('modal')) closeModal(false);
  });
  window.addEventListener('hashchange', () => {
    renderRoute();
  });
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    const route = parseRoute();
    if (route.view === 'form' && !route.id) startNewEntry();
  });
  window.addEventListener('online', updateOffline);
  window.addEventListener('offline', updateOffline);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !$('modal').hidden) closeModal(false);
  });
}

async function init() {
  bind();
  updateOffline();
  try {
    await openDB();
    await renderRoute();
    registerSW();
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  } catch (error) {
    showBootError(error);
  }
}

init();
