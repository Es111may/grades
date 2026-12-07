// Год «Экономики» в адресе (?year=, 0.88.0) — чистые функции, общие для
// сервера (page.tsx проверяет значение) и клиента (переключатель пишет его
// через history.replaceState, как ?prof=). Текущий год — без параметра:
// адрес страницы по умолчанию остаётся чистым.

export const YEAR_PARAM = 'year';

/**
 * Значение ?year= → год из списка переключателя; не число, не из списка или
 * параметра нет — null (страница возьмёт текущий год).
 */
export function parseYearParam(raw: string | null | undefined, years: readonly number[]): number | null {
  if (!raw || !/^\d{4}$/.test(raw)) return null;
  const y = Number(raw);
  return years.includes(y) ? y : null;
}

/** Тот же адрес с ?year=; текущий год — без параметра. Остальные параметры и hash — как были. */
export function withYearParam(href: string, year: number, currentYear: number): string {
  const url = new URL(href, 'http://local');
  if (year === currentYear) url.searchParams.delete(YEAR_PARAM);
  else url.searchParams.set(YEAR_PARAM, String(year));
  return `${url.pathname}${url.search}${url.hash}`;
}
