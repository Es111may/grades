'use client';

// «Итоги 2026» (0.88.0) — первая карточка под контролами: до шести выводов
// года (lib/economicsYear → yearInsights) с оценкой точкой: хорошо, тревожно
// или без оценки. Выводы — проценты, п.п. и численность, без рублей: глаз и
// «Для компании» их не меняют. Наведение на вывод подсвечивает его строки в
// «Год к году» (metricKeys).

import type { Insight } from '@/lib/economicsYear';
import { ToneDot } from './ui';

export default function YearSummary({
  year,
  subtitle,
  insights,
  onHighlight,
}: {
  year: number;
  /** «1 января — 8 декабря · в сравнении с тем же периодом 2025». */
  subtitle: string;
  insights: Insight[];
  /** Строки «Год к году» под выводом; null — снять подсветку. */
  onHighlight: (keys: string[] | null) => void;
}) {
  return (
    <section
      data-comment-anchor="economics-summary"
      className="card p-5 animate-fade-up"
      style={{ animationDelay: '105ms' }}
    >
      <h3 className="text-base font-medium text-balance">Итоги {year}</h3>
      <div className="text-[11px] text-stone mt-0.5 tabular-nums">{subtitle}</div>

      {insights.length === 0 ? (
        <div className="mt-4 text-sm text-stone">Выводов нет: за этот период слишком мало данных</div>
      ) : (
        <ul className="mt-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
          {insights.map((x) => (
            // Подложка r-12 внутри карточки r-22 с отступом 20 — как плитки «Найма и уходов»
            <li
              key={x.key}
              className="rounded-[12px] bg-canvas px-4 py-3.5 flex gap-2.5 min-w-0"
              onPointerEnter={x.metricKeys.length ? () => onHighlight(x.metricKeys) : undefined}
              onPointerLeave={x.metricKeys.length ? () => onHighlight(null) : undefined}
            >
              {/* Точка — по центру первой строки заголовка (leading-5) */}
              <ToneDot tone={x.tone} className="mt-1.5" />
              <div className="min-w-0">
                <div className="text-sm font-medium leading-5 text-pretty">{x.title}</div>
                <p className="text-[13px] text-stone leading-relaxed mt-1 text-pretty tabular-nums">{x.text}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
