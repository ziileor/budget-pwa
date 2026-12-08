export const DB_NAME = 'lingyong-ji';
export const DB_VERSION = 1;
export const APP_ID = 'lingyong-ji';
export const BACKUP_VERSION = 1;

export const PALETTE = [
  '#C4553A',
  '#2F6F62',
  '#3D5A80',
  '#A33B5A',
  '#8A6508',
  '#6B645C',
  '#1D4E89',
  '#B45309',
];

export const DEFAULT_CATEGORIES = [
  { id: 'exp-food', type: 'expense', name: '餐飲', builtIn: true, sort: 1, color: '#C4553A' },
  { id: 'exp-transit', type: 'expense', name: '交通', builtIn: true, sort: 2, color: '#2F6F62' },
  { id: 'exp-school', type: 'expense', name: '學用品', builtIn: true, sort: 3, color: '#3D5A80' },
  { id: 'exp-project', type: 'expense', name: '專題／競賽', builtIn: true, sort: 4, color: '#A33B5A' },
  { id: 'exp-fun', type: 'expense', name: '娛樂', builtIn: true, sort: 5, color: '#8A6508' },
  { id: 'exp-other', type: 'expense', name: '其他', builtIn: true, sort: 6, color: '#6B645C' },
  { id: 'inc-allowance', type: 'income', name: '零用錢', builtIn: true, sort: 1, color: '#0F6E56' },
  { id: 'inc-scholarship', type: 'income', name: '獎學金', builtIn: true, sort: 2, color: '#1D4E89' },
  { id: 'inc-work', type: 'income', name: '打工', builtIn: true, sort: 3, color: '#B45309' },
  { id: 'inc-other', type: 'income', name: '其他', builtIn: true, sort: 4, color: '#57534E' },
];

export const BUILTIN_IDS = new Set(DEFAULT_CATEGORIES.map((category) => category.id));

export function colorForName(name) {
  let hash = 0;
  for (const char of String(name)) {
    hash = (Math.imul(hash, 31) + char.codePointAt(0)) >>> 0;
  }
  return PALETTE[hash % PALETTE.length];
}
