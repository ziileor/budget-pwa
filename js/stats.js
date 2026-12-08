export function daysInMonth(monthKey) {
  const [year, month] = monthKey.split('-').map(Number);
  return new Date(year, month, 0).getDate();
}

export function summarizeMonth(records, categories, monthKey) {
  const byId = new Map(categories.map((category) => [category.id, category]));
  let income = 0;
  let expense = 0;
  const byCategory = new Map();
  const byDay = new Map();

  for (const record of records) {
    if (!record.date || record.date.slice(0, 7) !== monthKey) continue;
    if (record.type === 'income') {
      income += record.amount;
    } else if (record.type === 'expense') {
      expense += record.amount;
      byCategory.set(record.categoryId, (byCategory.get(record.categoryId) || 0) + record.amount);
      byDay.set(record.date, (byDay.get(record.date) || 0) + record.amount);
    }
  }

  const categoryShares = [...byCategory.entries()]
    .map(([id, total]) => {
      const category = byId.get(id);
      return {
        id,
        name: category ? category.name : '未分類',
        color: category && category.color ? category.color : '#6B645C',
        total,
      };
    })
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'zh-Hant'));

  return {
    income,
    expense,
    balance: income - expense,
    categoryShares,
    byDay,
  };
}

export function sharePercents(totals) {
  const sum = totals.reduce((total, value) => total + value, 0);
  if (sum <= 0) return totals.map(() => 0);
  const raw = totals.map((value) => (value / sum) * 100);
  const floors = raw.map((value) => Math.floor(value));
  let remain = 100 - floors.reduce((total, value) => total + value, 0);
  const order = raw
    .map((value, index) => ({ index, frac: value - Math.floor(value) }))
    .sort((a, b) => b.frac - a.frac || a.index - b.index);
  for (let index = 0; index < order.length && remain > 0; index += 1) {
    floors[order[index].index] += 1;
    remain -= 1;
  }
  return floors;
}

export function budgetStatus(expense, budget) {
  if (budget == null) return { state: 'none', percent: 0, remaining: null };
  const remaining = budget - expense;
  let state = 'ok';
  if (expense >= budget) state = 'over';
  else if (expense * 5 >= budget * 4) state = 'warn';
  const percent = expense >= budget
    ? Math.round((expense / budget) * 100)
    : Math.floor((expense / budget) * 100);
  return { state, percent, remaining };
}

export function recentRecords(records, limit = 30) {
  return [...records]
    .sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      if ((a.createdAt || 0) !== (b.createdAt || 0)) return (b.createdAt || 0) - (a.createdAt || 0);
      return a.id < b.id ? 1 : -1;
    })
    .slice(0, limit);
}

export function dailyValues(byDay, monthKey) {
  const count = daysInMonth(monthKey);
  const values = [];
  for (let day = 1; day <= count; day += 1) {
    const iso = `${monthKey}-${String(day).padStart(2, '0')}`;
    values.push(byDay.get(iso) || 0);
  }
  return values;
}
