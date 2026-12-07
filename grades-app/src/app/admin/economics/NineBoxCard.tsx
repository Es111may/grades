'use client';

// «Зарплаты по 9-box» (0.88.0, только дизайн): ставки на конец выбранного
// периода по клеткам 9-Box — сетка, оси и названия клеток как на «Команде»
// (admin/users/MatrixView): потенциал сверху вниз, производительность слева
// направо. В клетке — число людей, медиана ставки, размах (min–max, полоса
// на общей шкале всех размещённых) и средний уровень. Подложка — тихая
// последовательная заливка по медиане клетки к медиане размещённых: дороже —
// плотнее. Наведение или фокус — список людей клетки по ставке.
//
// Положение — на конец периода (lib/matrixHistory → resolvePlacements):
// история 9-Box ведётся с 07.12.2026, раньше — текущее положение с
// пометкой. Расчёт — lib/economicsYear → nineBoxSalary.

import Avatar from '@/components/Avatar';
import Money from '@/components/Money';
import Tooltip from '@/components/Tooltip';
import { InfoIcon } from '@/components/icons';
import { fmtRate, median, plural, PEOPLE_FORMS } from '@/lib/economics';
import type { NineBoxCell, NineBoxPerson, NineBoxSalary } from '@/lib/economicsYear';
import { LevelName, Rate, useK } from './ui';
import { dayMonth, type PeriodWords } from './period';

/** Шкала размаха — общая на все клетки. */
type Scale = { lo: number; hi: number };

/** Заливка: медиана клетки к медиане команды. 0,75 и ниже — едва заметно, 1,25 и выше — плотнее всего. */
const TINT_MIN = 0.02;
const TINT_MAX = 0.16;
function tint(cellMedian: number, teamMedian: number): string {
  const t = Math.max(0, Math.min(1, (cellMedian / teamMedian - 0.75) / 0.5));
  return `rgb(var(--c-sky) / ${(TINT_MIN + t * (TINT_MAX - TINT_MIN)).toFixed(3)})`;
}

const POT_WORD = { high: 'высокий', mid: 'средний', low: 'низкий' } as const;
const PERF_WORD = { high: 'высокая', mid: 'средняя', low: 'низкая' } as const;

/** Размах ставок: «95,0–180,0»; одна ставка — она сама. */
function RangeText({ min, max }: { min: number; max: number }) {
  const k = useK();
  return <Money className="tabular-nums" value={min === max ? fmtRate(min, k) : `${fmtRate(min, k)}–${fmtRate(max, k)}`} />;
}

/** Полоса размаха на общей шкале: отрезок min–max и риска медианы. */
function RangeBar({ cell, scale }: { cell: NineBoxCell; scale: Scale }) {
  if (cell.min == null || cell.max == null || cell.median == null) return null;
  const span = scale.hi - scale.lo;
  const pos = (v: number) => (span > 0 ? ((v - scale.lo) / span) * 100 : 50);
  return (
    <div className="relative h-2.5" aria-hidden>
      <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-1 rounded-full bg-ink/[0.07]" />
      <div
        className="absolute top-1/2 -translate-y-1/2 h-1 rounded-full bg-ink/25"
        style={{ left: `${pos(cell.min)}%`, width: `max(4px, ${pos(cell.max) - pos(cell.min)}%)` }}
      />
      <div
        className="absolute top-0 h-2.5 w-0.5 -translate-x-1/2 rounded-full bg-ink ring-1 ring-snow"
        style={{ left: `${pos(cell.median)}%` }}
      />
    </div>
  );
}

/** Люди в хинте: аватар, имя, уровень, ставка; без ставки — «—». */
function PeopleList({ people }: { people: NineBoxPerson[] }) {
  return (
    <span className="block mt-2 space-y-1.5">
      {people.map((x) => (
        <span key={x.key} className="grid grid-cols-[20px_minmax(0,1fr)_auto_48px] items-center gap-2">
          <Avatar name={x.name} avatarUrl={x.avatarUrl} size={20} />
          <span className="text-ink truncate">{x.name}</span>
          <span className="text-stone">
            <LevelName level={x.level} label={x.levelLabel} size="xs" />
          </span>
          <span className="text-right text-ink font-medium tabular-nums">
            {x.salary > 0 ? <Rate rub={x.salary} /> : <span className="text-ash font-normal">—</span>}
          </span>
        </span>
      ))}
    </span>
  );
}

function CellTip({ cell }: { cell: NineBoxCell }) {
  return (
    <span className="block">
      <span className="block text-ink font-medium">
        {cell.title} · {cell.count} {plural(cell.count, PEOPLE_FORMS)}
      </span>
      <span className="block">
        Потенциал {POT_WORD[cell.potential]}, производительность {PERF_WORD[cell.performance]}
      </span>
      <PeopleList people={cell.people} />
      {cell.paidCount < cell.count && (
        <span className="block mt-2 text-ash">Без ставки в HR — в медиане и размахе не учтены</span>
      )}
      {cell.avgLevelLabel?.startsWith('≈') && (
        <span className="block mt-2 text-ash">Уровни разные — средний округлён до ближайшего</span>
      )}
      <span className="block mt-2 text-ash">Ставки, тыс.</span>
    </span>
  );
}

function Cell({ cell, scale, teamMedian }: { cell: NineBoxCell; scale: Scale; teamMedian: number | null }) {
  const empty = cell.count === 0;
  const body = (
    <div
      className={`h-full w-full rounded-[14px] border px-3.5 py-3 flex flex-col min-h-[128px] text-left transition-colors duration-150 ${
        empty ? 'border-cloud bg-canvas/40' : 'border-cloud hover:border-ash/60'
      }`}
      style={!empty && cell.median != null && teamMedian ? { backgroundColor: tint(cell.median, teamMedian) } : undefined}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className={`text-[11px] font-medium leading-tight truncate ${empty ? 'text-ash' : 'text-ink'}`}>
          {cell.title}
        </span>
        <span className={`text-[11px] tabular-nums shrink-0 ${empty ? 'text-ash' : 'text-stone'}`}>
          {cell.count} чел.
        </span>
      </div>
      <div
        className={`mt-2.5 font-display text-[22px] leading-none font-medium tracking-tight tabular-nums whitespace-nowrap ${
          empty || cell.median == null ? 'text-ash' : ''
        }`}
      >
        {cell.median == null ? (
          '—'
        ) : (
          <>
            <Rate rub={cell.median} />
            <span className="text-sm text-ash font-normal tracking-normal ml-1">тыс.</span>
          </>
        )}
      </div>
      {!empty && (
        <div className="mt-auto pt-3">
          <RangeBar cell={cell} scale={scale} />
          <div className="flex items-baseline justify-between gap-2 mt-1.5 text-[11px] text-stone tabular-nums">
            <span className="truncate">
              {cell.min != null && cell.max != null ? <RangeText min={cell.min} max={cell.max} /> : 'Без ставок'}
            </span>
            {cell.avgLevelLabel && <span className="shrink-0 whitespace-nowrap">{cell.avgLevelLabel}</span>}
          </div>
        </div>
      )}
    </div>
  );
  if (empty) return body;
  // Хинт со списком людей — по наведению и с клавиатуры (Tooltip сам ставит таб-стоп)
  return (
    <Tooltip
      portal
      align="center"
      maxWidth={340}
      className="h-full w-full rounded-[14px]"
      text={<CellTip cell={cell} />}
    >
      {body}
    </Tooltip>
  );
}

export default function NineBoxCard({
  nb,
  words,
  mode,
  since,
}: {
  nb: NineBoxSalary;
  words: PeriodWords;
  /** 'current' — история 9-Box не покрывает конец периода: положение текущее. */
  mode: 'at' | 'current';
  /** С какой даты есть данные о положении (YYYY-MM-DD). */
  since: string | null;
}) {
  // Нет ни одного таланта (например, фильтр «Лиды») — карточки нет
  if (nb.placed + nb.unplaced === 0) return null;
  const pay = nb.cells.flatMap((c) => c.people.map((x) => x.salary)).filter((s) => s > 0);
  const teamMedian = median(pay);
  const scale: Scale = { lo: pay.length ? Math.min(...pay) : 0, hi: pay.length ? Math.max(...pay) : 0 };

  return (
    <section
      data-comment-anchor="economics-ninebox"
      className="card p-5 animate-fade-up"
      style={{ animationDelay: '315ms' }}
    >
      <div className="flex items-baseline justify-between gap-4">
        <div>
          <h3 className="text-base font-medium text-balance">Зарплаты по 9-box</h3>
          <div className="text-[11px] text-stone mt-0.5">
            Медиана и размах ставок на {words.endDay}
            {words.live ? '' : ` ${words.year}`}, тыс. · дизайнеры и стардизы
          </div>
        </div>
        {teamMedian != null && (
          <div className="flex items-center gap-2 text-[11px] text-stone tabular-nums whitespace-nowrap">
            <span>Медиана размещённых — <Rate rub={teamMedian} /> тыс.</span>
            <span className="text-ash">·</span>
            <span>ниже</span>
            <span
              className="w-12 h-2 rounded-full border border-cloud"
              style={{
                backgroundImage: `linear-gradient(90deg, rgb(var(--c-sky) / ${TINT_MIN}), rgb(var(--c-sky) / ${TINT_MAX}))`,
              }}
              aria-hidden
            />
            <span>выше</span>
          </div>
        )}
      </div>

      <div className="mt-4 flex gap-2.5">
        {/* Ось Y — как на «Команде» */}
        <div className="flex flex-col items-center justify-center w-7 shrink-0 pb-6">
          <div
            className="text-[10px] text-stone font-medium whitespace-nowrap"
            style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)' }}
          >
            Потенциал ↑
          </div>
        </div>
        <div className="flex-1 min-w-0">
          {/* 3×3: строки сверху вниз — потенциал high, mid, low; столбцы — производительность low → high */}
          <div className="grid grid-cols-3 gap-2">
            {nb.cells.map((c) => (
              <Cell key={`${c.potential}_${c.performance}`} cell={c} scale={scale} teamMedian={teamMedian} />
            ))}
          </div>
          <div className="text-center text-[10px] text-stone font-medium pt-2">Производительность →</div>
        </div>
      </div>

      {(nb.unplaced > 0 || mode === 'current') && (
        <div className="flex items-start justify-between gap-4 mt-4 pt-4 border-t border-cloud/60 text-[11px]">
          {nb.unplaced > 0 ? (
            <Tooltip
              portal
              maxWidth={340}
              text={
                <span className="block">
                  <span className="block text-ink font-medium">
                    Не размещены в 9-box · {nb.unplaced} {plural(nb.unplaced, PEOPLE_FORMS)}
                  </span>
                  <span className="block">В медиану размещённых и в клетки не входят</span>
                  <PeopleList people={nb.unplacedPeople} />
                </span>
              }
            >
              <span className="text-stone tabular-nums cursor-default underline decoration-dotted decoration-ash underline-offset-[3px]">
                Не размещены в 9-box: {nb.unplaced}
              </span>
            </Tooltip>
          ) : (
            <span />
          )}
          {mode === 'current' && (
            <span className="flex items-start gap-1.5 text-ash text-right text-pretty">
              <InfoIcon className="w-3.5 h-3.5 shrink-0 mt-px" />
              Положение в 9-box — текущее: история перемещений ведётся
              {since ? ` с ${dayMonth(since)} ${since.slice(0, 4)}` : ' недавно'}
            </span>
          )}
        </div>
      )}
    </section>
  );
}
