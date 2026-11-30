// Стаж человека — общие правила «Команды»: лидерборд и список людей не из
// дизайна (колонка «Стаж»), поп-апы (строка «Дата найма · 1 г 10 мес»).
// Чистые функции, без React — для клиента, сервера и тестов.
//
// У неактивных стаж — до даты увольнения, если зрителю она известна; у
// остальных — до сегодня.

/** Стаж в месяцах; нет даты найма — −1 (в сортировке такие внизу). */
export function tenureMonths(hiredAt: string | null, until: string | null = null, now: Date = new Date()): number {
  if (!hiredAt) return -1;
  const s = new Date(hiredAt);
  const n = until ? new Date(until) : now;
  let m = (n.getFullYear() - s.getFullYear()) * 12 + (n.getMonth() - s.getMonth());
  if (n.getDate() < s.getDate()) m--;
  return m;
}

/** До какой даты считать стаж: у неактивного — до увольнения, если она известна зрителю. */
export function tenureUntil(u: { active: boolean; dismissedAt?: string | null }): string | null {
  return !u.active && u.dismissedAt ? u.dismissedAt : null;
}

function yearWord(n: number): string {
  const last = n % 10;
  const lastTwo = n % 100;
  if (lastTwo >= 11 && lastTwo <= 14) return 'лет';
  if (last === 1) return 'год';
  if (last >= 2 && last <= 4) return 'года';
  return 'лет';
}

/** Колонка «Стаж»: «2 года 3 мес.», «<1 мес.», «—». */
export function formatTenure(months: number): string {
  if (months < 0) return '—';
  if (months < 1) return '<1 мес.';
  const years = Math.floor(months / 12);
  const m = months % 12;
  if (years === 0) return `${m} мес.`;
  if (m === 0) return `${years} ${yearWord(years)}`;
  return `${years} ${yearWord(years)} ${m} мес.`;
}

/** Строка поп-апа: «1 г 10 мес», «<1 мес»; нет даты найма — null. */
export function formatTenureShort(hiredAt: string | null, until: string | null = null, now: Date = new Date()): string | null {
  if (!hiredAt) return null;
  const m = tenureMonths(hiredAt, until, now);
  if (m < 1) return '<1 мес';
  const y = Math.floor(m / 12);
  const mm = m % 12;
  if (y === 0) return `${mm} мес`;
  return mm === 0 ? `${y} г` : `${y} г ${mm} мес`;
}
