const AMOUNT_MAX = 99999999;

export function uid() {
  if (globalThis.crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function categoryId() {
  return `c-${uid()}`;
}

export function todayISO(date = new Date()) {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

export function currentMonth(date = new Date()) {
  return todayISO(date).slice(0, 7);
}

export function shiftMonth(ym, delta) {
  const [year, month] = ym.split('-').map(Number);
  const next = new Date(year, month - 1 + delta, 1);
  return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`;
}

export function formatMonth(ym) {
  const [year, month] = ym.split('-');
  return `${year}年${Number(month)}月`;
}

export function formatDateLabel(iso, today = todayISO()) {
  if (iso === today) return '今天';
  const [year, month, day] = today.split('-').map(Number);
  const yesterday = todayISO(new Date(year, month - 1, day - 1));
  if (iso === yesterday) return '昨天';
  const [recordYear, recordMonth, recordDay] = iso.split('-');
  if (recordYear === String(year)) return `${Number(recordMonth)}月${Number(recordDay)}日`;
  return `${recordYear}年${Number(recordMonth)}月${Number(recordDay)}日`;
}

export function formatGrouped(value) {
  return String(Math.abs(Math.trunc(Number(value)))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function formatNT(value) {
  const negative = Number(value) < 0;
  return `${negative ? '−' : ''}NT$${formatGrouped(value)}`;
}

export function formatSignedNT(type, amount) {
  const sign = type === 'expense' ? '−' : '＋';
  return `${sign}NT$${formatGrouped(amount)}`;
}

export function safeColor(color, fallback) {
  if (typeof color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(color)) return color;
  return fallback;
}

function normalizeDigits(value) {
  return String(value).replace(/[０-９]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0));
}

export function parseAmount(raw) {
  if (raw == null) return { ok: false, error: '請輸入金額' };
  let text = normalizeDigits(raw).trim();
  if (!text) return { ok: false, error: '請輸入金額' };
  text = text.replace(/,/g, '').replace(/\s/g, '');
  if (!/^\d+$/.test(text)) return { ok: false, error: '請輸入整數金額' };
  const amount = Number(text);
  if (!Number.isInteger(amount) || amount < 1 || amount > AMOUNT_MAX) {
    return { ok: false, error: '金額須介於 1 到 99,999,999 元' };
  }
  return { ok: true, value: amount };
}

export function parseAmountValue(value) {
  if (typeof value === 'number') {
    if (!Number.isInteger(value) || value < 1 || value > AMOUNT_MAX) {
      return { ok: false, error: '金額須為 1 到 99,999,999 的整數' };
    }
    return { ok: true, value };
  }
  if (typeof value === 'string') return parseAmount(value);
  return { ok: false, error: '金額須為整數' };
}

export function parseType(value) {
  if (value === 'expense' || value === '支出') return { ok: true, value: 'expense' };
  if (value === 'income' || value === '收入') return { ok: true, value: 'income' };
  return { ok: false, error: '類型須為收入或支出' };
}

export function parseDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return { ok: false, error: '日期須為 YYYY-MM-DD' };
  }
  const [year, month, day] = value.split('-').map(Number);
  if (year < 2000 || year > 2100) return { ok: false, error: '日期年份須介於 2000 到 2100' };
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return { ok: false, error: '日期不存在' };
  }
  return { ok: true, value };
}

export function parseNote(value) {
  if (value == null) return { ok: true, value: '' };
  if (typeof value !== 'string') return { ok: false, error: '備註格式不正確' };
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(value)) {
    return { ok: false, error: '備註含有不支援的控制字元' };
  }
  const note = value.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if ([...note].length > 200) return { ok: false, error: '備註最多 200 字' };
  return { ok: true, value: note };
}

export function parseCategoryName(value) {
  if (typeof value !== 'string') return { ok: false, error: '分類名稱不正確' };
  const name = value.trim();
  if (!name) return { ok: false, error: '請輸入分類名稱' };
  if ([...name].length > 20) return { ok: false, error: '分類名稱最多 20 字' };
  if (/[\u0000-\u001F]/.test(name)) return { ok: false, error: '分類名稱含有不支援的字元' };
  return { ok: true, value: name };
}

export function parseTimestamp(value, label) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 4102444800000) {
    return { ok: false, error: `${label}不正確` };
  }
  return { ok: true, value };
}

export const RECORD_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,80}$/;
