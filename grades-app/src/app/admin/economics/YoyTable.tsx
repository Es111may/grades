'use client';

// «Год к году» (0.88.0): показатели выбранного периода против того же периода
// прошлого года — строки, подписи и подсказки из lib/economicsYear (yoyRows),
// здесь только вид. Группы — тихими заголовками. Суммы — через Rate, SumK и
// Mln (глаз и «Для компании»), люди и счётчики — как есть, проценты — nf,
// fmtShare, fmtSignedPct, fmtPp. Изменение — со знаком всегда, в единицах
// строки (deltaKind): суммы — %, люди и счётчики — разницей, доли — п.п.;
// цвет — только где направление однозначно (tone). У первого года учёта
// сравнения нет — один столбец и тихая пометка.
//
// Столбцы значений — списком (valueCols): сравнение с другими направлениями
// HR (фаза 2) добавит столбцы сюда же, не трогая строки.

import Tooltip from '@/components/Tooltip';
import { fmtPp, fmtShare, fmtSignedPct, nf, YOY_MIN_COUNT } from '@/lib/economics';
import type { YoyRow } from '@/lib/economicsYear';
import { Info, Mln, Rate, SumK, TONE_TEXT } from './ui';

const GROUP_LABEL: Record<YoyRow['group'], string> = {
  team: 'Команда',
  money: 'Деньги',
  raises: 'Повышения',
  // Не «Доля в ФОТ компании»: так называется единственная строка группы
  share: 'Компания',
};

/** Ставка на человека — до десятых тысячи (Rate); остальное — суммы. */
const PER_PERSON = new Set(['fotPerHead', 'medianEnd']);

/** «тыс.», «млн» — тише числа, как в bento. */
const Unit = ({ children }: { children: string }) => <span className="ml-1 font-normal text-ash">{children}</span>;

/** Значение строки в её единицах. Ед. изм. у сумм — одна на строку, по большему из значений. */
function Value({ row, v, big }: { row: YoyRow; v: number | null; big: boolean }) {
  if (v == null) return <span className="text-ash">—</span>;
  switch (row.unit) {
    case 'money':
      if (PER_PERSON.has(row.key)) {
        return (
          <>
            <Rate rub={v} />
            <Unit>тыс.</Unit>
          </>
        );
      }
      return big ? (
        <>
          <Mln rub={v} />
          <Unit>млн</Unit>
        </>
      ) : (
        <>
          <SumK rub={v} />
          <Unit>тыс.</Unit>
        </>
      );
    case 'people':
      // Средняя численность — с десятыми
      return <>{nf(v, Number.isInteger(v) ? 0 : 1)}</>;
    case 'count':
      return <>{nf(v)}</>;
    case 'pp':
      return <>{fmtPp(v)}</>;
    case 'pct':
      // Изменение медианы — со знаком; доля — всегда с десятыми
      if (row.key === 'samePeople') return <>{fmtSignedPct(v)}</>;
      if (row.key === 'share') return <>{fmtShare(v)}%</>;
      return <>{nf(v, 1)}%</>;
  }
}

/** Почему изменения нет — для хинта у «—». */
function noDeltaReason(row: YoyRow): string {
  if (row.n && (row.n.cur < YOY_MIN_COUNT || (row.n.prev ?? 0) < YOY_MIN_COUNT)) {
    return `Мало людей для сравнения: нужно не меньше ${YOY_MIN_COUNT} в обоих годах`;
  }
  if (row.deltaKind === 'pct' && row.prev === 0) return 'Годом раньше — ноль: изменение в процентах не считается';
  return 'Не с чем сравнить';
}

/** Разница со знаком: «+4», «−1», у средней численности — «+1,1». */
function fmtSignedAbs(v: number): string {
  const r = Math.round(v * 10) / 10;
  return `${r > 0 ? '+' : r < 0 ? '−' : ''}${nf(Math.abs(r), 1)}`;
}

const DELTA_FMT: Record<YoyRow['deltaKind'], (v: number) => string> = {
  pct: (v) => fmtSignedPct(v),
  pp: fmtPp,
  abs: fmtSignedAbs,
};

function Delta({ row }: { row: YoyRow }) {
  if (row.delta == null) {
    return (
      <Tooltip portal align="right" maxWidth={240} text={noDeltaReason(row)}>
        <span className="text-ash">—</span>
      </Tooltip>
    );
  }
  return (
    <span className={`${TONE_TEXT[row.tone]} ${row.tone === 'neutral' ? '' : 'font-medium'}`}>
      {DELTA_FMT[row.deltaKind](row.delta)}
    </span>
  );
}

type ValueCol = { key: 'cur' | 'prev'; label: string; muted: boolean };

// Последний столбец — pr-5, как отступ шапки карточки
const CELL = 'py-2.5 pl-4 text-right tabular-nums whitespace-nowrap';

export default function YoyTable({
  rows,
  curLabel,
  prevLabel,
  trackSinceYear,
  highlight,
}: {
  rows: YoyRow[];
  /** Шапка столбца периода: «2026, янв — 8 дек» или «2025». */
  curLabel: string;
  /** То же для прошлого года; null — сравнения нет (первый год учёта). */
  prevLabel: string | null;
  trackSinceYear: number;
  /** Ключи строк под наведённым выводом «Итогов». */
  highlight: string[] | null;
}) {
  const compare = prevLabel != null;
  const valueCols: ValueCol[] = [
    { key: 'cur', label: curLabel, muted: false },
    ...(compare ? [{ key: 'prev' as const, label: prevLabel, muted: true }] : []),
  ];
  const groups = (Object.keys(GROUP_LABEL) as YoyRow['group'][])
    .map((g) => ({ g, rows: rows.filter((r) => r.group === g) }))
    .filter((x) => x.rows.length);
  const colSpan = 1 + valueCols.length + (compare ? 1 : 0);

  return (
    <section
      data-comment-anchor="economics-yoy"
      className="card overflow-hidden animate-fade-up"
      style={{ animationDelay: '175ms' }}
    >
      <div className="flex items-baseline justify-between gap-4 px-5 pt-5 pb-4">
        <h3 className="text-base font-medium text-balance">Год к году</h3>
        <span className="text-[11px] text-ash text-right text-pretty">
          {compare
            ? 'Изменение: суммы — в %, количества — разницей, доли — в п.п.'
            : `Сравнения нет: учёт ведётся с ${trackSinceYear} года`}
        </span>
      </div>
      <table className="w-full text-sm table-fixed">
        <colgroup>
          <col />
          {valueCols.map((c) => (
            <col key={c.key} style={{ width: 200 }} />
          ))}
          {compare && <col style={{ width: 152 }} />}
        </colgroup>
        <thead>
          <tr className="bg-ink/[0.03] border-y border-cloud">
            <th className="label-mono text-left py-2.5 pl-5 pr-4 text-stone">Показатель</th>
            {valueCols.map((c, i) => (
              <th
                key={c.key}
                className={`label-mono text-right py-2.5 pl-4 text-stone tabular-nums ${
                  !compare && i === valueCols.length - 1 ? 'pr-5' : 'pr-4'
                }`}
              >
                {c.label}
              </th>
            ))}
            {compare && <th className="label-mono text-right py-2.5 pl-4 pr-5 text-stone">Изменение</th>}
          </tr>
        </thead>
        {groups.map(({ g, rows: list }, gi) => (
          <tbody key={g}>
            <tr className={gi ? 'border-t border-cloud' : ''}>
              <th colSpan={colSpan} scope="colgroup" className="label-mono text-left text-ash pt-4 pb-1.5 pl-5 pr-4">
                {GROUP_LABEL[g]}
              </th>
            </tr>
            {list.map((r) => {
              const big = Math.max(Math.abs(r.cur ?? 0), Math.abs(r.prev ?? 0)) >= 1_000_000;
              const lit = highlight?.includes(r.key) ?? false;
              return (
                <tr
                  key={r.key}
                  className={`border-t border-cloud/60 transition-colors duration-150 ${lit ? 'bg-ink/[0.045]' : ''}`}
                >
                  <th scope="row" className="py-2.5 pl-5 pr-4 text-left font-normal align-top">
                    <span className="flex items-center gap-1.5 min-w-0">
                      <span className="truncate">{r.label}</span>
                      {r.hint && <Info text={r.hint} />}
                    </span>
                    {r.sub && <span className="block text-[11px] text-stone mt-0.5">{r.sub.label}</span>}
                  </th>
                  {valueCols.map((c, i) => (
                    <td
                      key={c.key}
                      className={`${CELL} align-top ${c.muted ? 'text-stone' : 'font-medium'} ${
                        !compare && i === valueCols.length - 1 ? 'pr-5' : 'pr-4'
                      }`}
                    >
                      <Value row={r} v={r[c.key]} big={big} />
                      {r.sub && (
                        <span className="block text-[11px] text-stone font-normal mt-0.5">
                          {r.sub[c.key] == null ? '—' : nf(r.sub[c.key]!)}
                        </span>
                      )}
                    </td>
                  ))}
                  {compare && (
                    <td className={`${CELL} align-top pr-5`}>
                      <Delta row={r} />
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        ))}
      </table>
      {/* Нижний отступ таблицы — как у карточек с внутренним p-5 */}
      <div className="h-2" aria-hidden />
    </section>
  );
}

