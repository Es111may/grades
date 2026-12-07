'use client';

/**
 * «Экономика» (Phase 23.6b) — клиентская часть страницы /admin/economics.
 *
 * Сервер (page.tsx) отдаёт людей с журналом ставок и наложенными данными
 * Грейдов; всё остальное считается здесь чистыми функциями lib/economics —
 * фильтр «Отдел» применяется ко всей странице сразу.
 *
 * Суммы — «на руки», как в HR; «Для компании» умножает их на 1 + налоговую
 * нагрузку из настроек. Выбор режима — в localStorage. Каждая сумма — через
 * Money: кнопка-глаз в шапке прячет рубли, проценты и численность остаются.
 *
 * Год (0.88.0): переключатель «2025 · 2026» после вкладок профессий, выбор —
 * в адресе (?year=, текущий — без параметра). Все блоки считаются за период
 * года (lib/economicsYear → yearPeriod): окно econWindow(конец периода) — 1
 * января года, конец периода (31 декабря или сегодня) и тот же день годом
 * раньше. Сверху — «Итоги года» и «Год к году» (сравнение с тем же периодом
 * прошлого года; у 2025 его нет — учёт с 2025-го), у дизайна — «Зарплаты по
 * 9-box» на конец периода. Смена года фильтр отдела не сбрасывает.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import TitleAurora from '@/components/TitleAurora';
import FilterDropdown, { type FilterOption } from '@/components/FilterDropdown';
import Tooltip from '@/components/Tooltip';
import Segmented from '@/components/Segmented';
import EmptyState from '@/components/EmptyState';
import { GearIcon, InfoIcon, SearchIcon } from '@/components/icons';
import {
  avgHireSalary,
  bandSummary,
  bridge,
  churn,
  cohortMedianChange,
  companyFotAt,
  companyTurnover,
  coverage,
  econWindow,
  fmtDate,
  inDept,
  isActiveAt,
  levelRows,
  monthKey,
  monthlySeries,
  nf,
  plural,
  addDays,
  showYoY,
  snapshot,
  taxMultiplier,
  TRACK_SINCE,
  type DeptFilter,
  type EconDept,
  type EconomicsDataset,
  type MoneyMode,
} from '@/lib/economics';
import {
  nineBoxSalary,
  normalizeEmail,
  periodMetrics,
  yearInsights,
  yearOptions,
  yearPeriod,
  yoyRows,
  type Level3,
} from '@/lib/economicsYear';
import { resolvePlacements, type CurrentCell, type HistoryRow } from '@/lib/matrixHistory';
import { withYearParam } from '@/lib/yearParam';
import type { EconomicsSettings } from '@/lib/settings';
import {
  PROFESSIONS,
  PROFESSION_LABELS,
  PROFESSION_PARAM,
  withProfessionParam,
  type Profession,
} from '@/lib/profession';
import { DEPT_LABEL, KContext } from './ui';
import { periodColumnLabel, periodWords, summarySubtitle } from './period';
import YearSummary from './YearSummary';
import YoyTable from './YoyTable';
import NineBoxCard from './NineBoxCard';
import Bento from './Bento';
import MoneyBridge from './MoneyBridge';
import LevelsTable from './LevelsTable';
import ChurnCard from './ChurnCard';
import SettingsDialog from './SettingsDialog';
import { MonthlySkeleton } from '@/components/skeletons/economics';

// chart.js — тяжёлый и читает CSS-переменные из DOM: только в браузере
const MonthlyCard = dynamic(() => import('./MonthlyCard'), { ssr: false, loading: () => <MonthlySkeleton /> });

const MODE_KEY = 'economics-money';
const DEPTS: EconDept[] = ['navigator', 'visioner', 'creator', 'leads'];

/** Справка «в HR, но нет в «Команде»» — чьи позиции. */
const HR_ONLY_POSITIONS: Record<Profession, string> = {
  design: 'дизайнерских позициях',
  analytics: 'позициях аналитики',
  research: 'позициях исследователей',
};

/**
 * Данные для «Зарплат по 9-box» (только дизайн): история и текущие ячейки
 * 9-Box (lib/matrixHistoryDb) и email этих людей — по нему положение
 * сводится с людьми «Экономики».
 */
export type NineBoxData = {
  history: HistoryRow[];
  current: CurrentCell[];
  /** userId → email из Грейдов. */
  emails: Record<number, string>;
};

/** Год — в адрес (?year=; текущий — без параметра), как вкладка профессии. */
function writeYearParam(year: number, currentYear: number) {
  const href = withYearParam(window.location.href, year, currentYear);
  if (href === window.location.pathname + window.location.search + window.location.hash) return;
  window.history.replaceState(null, '', href);
}

/** Вкладка профессии — в адрес (?prof=), без перехода и без перерисовки сервером. */
function writeProfessionParam(p: Profession) {
  const href = withProfessionParam(window.location.href, p);
  if (href === window.location.pathname + window.location.search + window.location.hash) return;
  window.history.replaceState(null, '', href);
}

function readMode(): MoneyMode {
  try {
    return localStorage.getItem(MODE_KEY) === 'company' ? 'company' : 'hand';
  } catch {
    return 'hand';
  }
}

function writeMode(m: MoneyMode) {
  try {
    localStorage.setItem(MODE_KEY, m);
  } catch {
    // приватный режим — выбор просто не переживёт перезагрузку
  }
}

export default function EconomicsView({
  datasets,
  initialProfession = 'design',
  today,
  initialYear,
  nineBox = null,
  initialSettings,
  asOfLabel,
  stale,
  hrDateLabel = null,
}: {
  /**
   * Набор на профессию (lib/profession): у владельца — три вкладки, у
   * остальных админов — только дизайн. null — HR не ответил, а удачной
   * выборки ещё не было.
   */
  datasets: Partial<Record<Profession, EconomicsDataset | null>>;
  /** Вкладка из адреса (?prof=) — сервер уже проверил, что она доступна. */
  initialProfession?: Profession;
  /** Сегодня по Москве (YYYY-MM-DD) — годы переключателя и конец текущего года. */
  today: string;
  /** Год из адреса (?year=) — сервер уже проверил; иначе текущий. */
  initialYear: number;
  /** Положение в 9-Box людей дизайна; null — нет дизайна или не прочиталось. */
  nineBox?: NineBoxData | null;
  initialSettings: EconomicsSettings;
  /** «01.10.2026, 09:40» — когда пришли данные HR. */
  asOfLabel: string | null;
  /** HR сейчас не ответил — показываем последнюю удачную выборку. */
  stale: boolean;
  /** «Данные HR на 27 ноября» — набор из слепка HR; null — живые данные. */
  hrDateLabel?: string | null;
}) {
  const router = useRouter();
  // Вкладки профессий — только если зрителю доступно больше одной (владелец)
  const professions = PROFESSIONS.filter((p) => p in datasets);
  const [profession, setProfessionState] = useState<Profession>(initialProfession);
  const dataset = datasets[profession] ?? null;
  const [dept, setDept] = useState<DeptFilter>('all');
  // ?prof= без вкладок (не владелец) — убрать из адреса: вкладки нет
  useEffect(() => {
    if (professions.length < 2 && new URLSearchParams(window.location.search).has(PROFESSION_PARAM)) {
      writeProfessionParam('design');
    }
  }, [professions.length]);
  // Другая профессия — другие люди: фильтр отдела сбрасываем
  function setProfession(p: Profession) {
    setProfessionState(p);
    setDept('all');
    writeProfessionParam(p);
  }
  const [mode, setModeState] = useState<MoneyMode>('hand');
  const [settings, setSettings] = useState(initialSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const gearRef = useRef<HTMLButtonElement | null>(null);

  // Режим сумм — после гидрации: на сервере localStorage нет
  useEffect(() => setModeState(readMode()), []);
  const setMode = (m: MoneyMode) => {
    setModeState(m);
    writeMode(m);
  };
  const k = taxMultiplier(mode, settings.payrollTaxRate);

  const closeSettings = useCallback(() => {
    setSettingsOpen(false);
    gearRef.current?.focus();
  }, []);

  // Год: период — с 1 января по 31 декабря, у текущего — по сегодня
  const currentYear = Number(today.slice(0, 4));
  const years = useMemo(() => yearOptions(today), [today]);
  const [year, setYearState] = useState(initialYear);
  const period = useMemo(() => yearPeriod(year, today), [year, today]);
  const words = useMemo(() => periodWords(period), [period]);
  // Адрес — как выбрал сервер: недопустимый ?year= уходит из адреса
  useEffect(() => writeYearParam(initialYear, currentYear), [initialYear, currentYear]);
  function setYear(y: number) {
    setYearState(y);
    writeYearParam(y, currentYear);
  }
  // Окно блоков — как раньше от «сегодня», только «сегодня» — конец периода
  const w = useMemo(() => econWindow(period.to), [period.to]);
  // Строки «Год к году» под наведённым выводом «Итогов» — подсветка
  const [highlight, setHighlight] = useState<string[] | null>(null);

  // Положение в 9-Box на конец периода → по email людей «Экономики»
  const placements = useMemo(() => {
    if (!nineBox) return null;
    const r = resolvePlacements(nineBox.history, nineBox.current, period.to);
    const byEmail = new Map<string, { potential: Level3; performance: Level3 }>();
    for (const [userId, pl] of r.byUser) {
      const email = nineBox.emails[userId];
      if (email) byEmail.set(normalizeEmail(email), pl);
    }
    return { byEmail, mode: r.mode, since: r.since };
  }, [nineBox, period.to]);

  const deptOptions = useMemo<FilterOption<DeptFilter>[]>(() => {
    if (!dataset) return [{ value: 'all', label: 'Все' }];
    // Счётчики — на конец выбранного периода
    const active = dataset.people.filter((p) => isActiveAt(p, period.to));
    const count = (f: DeptFilter) => active.filter((p) => inDept(p, f)).length;
    const opts: FilterOption<DeptFilter>[] = [
      { value: 'all', label: 'Все', count: count('all') },
      ...DEPTS.map((d) => ({ value: d as DeptFilter, label: DEPT_LABEL[d], count: count(d) })),
    ];
    // «Без отдела» — только если такие есть (или выбран)
    const none = count('none');
    if (none || dept === 'none') opts.push({ value: 'none', label: 'Без отдела', count: none });
    return opts;
  }, [dataset, dept, period.to]);

  const view = useMemo(() => {
    if (!dataset) return null;
    const people = dataset.people.filter((p) => inDept(p, dept));
    const series = monthlySeries(people, dataset.company, w.today);
    const b = bridge(people, w);
    // Уровни — грейды дизайна или ручной уровень, вилки — своей профессии
    const rows = levelRows(people, w, dataset.profession);
    const now = snapshot(people, w.today);
    const ago = snapshot(people, w.yearAgo);
    const { banded, above } = bandSummary(rows);
    const companyNow = companyFotAt(dataset.company, monthKey(w.today));
    const companyAgo = companyFotAt(dataset.company, monthKey(w.yearAgo));
    // Год к году: тот же период прошлого года; у первого года учёта его нет
    const cur = periodMetrics(people, dataset, period.from, period.to);
    const prev = period.prev ? periodMetrics(people, dataset, period.prev.from, period.prev.to) : null;
    // 9-Box — только у дизайна
    const nb = dataset.profession === 'design' && placements ? nineBoxSalary(people, placements.byEmail, period.to) : null;
    return {
      people,
      series,
      b,
      rows,
      bento: {
        now,
        ago,
        // До начала учёта ушедших в наборе нет — изменение за год было бы неверным
        yoy: period.prev != null && showYoY(now, ago),
        series,
        bridge: b,
        targetRate: settings.fotGrowthTarget,
        banded,
        above,
        cohort: cohortMedianChange(people, w.jan1, w.today),
        companyFotNow: companyNow,
        shareNow: companyNow ? (now.fot / companyNow) * 100 : null,
        shareAgo: companyAgo ? (ago.fot / companyAgo) * 100 : null,
      },
      churn: churn(people, dataset.reasons, w, series),
      hireAvg: avgHireSalary(people, w),
      coverage: coverage(people, w.today),
      companyTurnover: companyTurnover(dataset.company, w.today),
      yoyRows: yoyRows(cur, prev),
      insights: yearInsights(cur, prev, { nineBox: nb && nb.placed > 0 ? nb : null, complete: period.complete }),
      nineBox: nb,
      // Закончившийся год: подписи «В 2025 — N» под наймами и уходами
      prevFlow: prev && period.complete ? { year: period.year - 1, hires: prev.hires, exits: prev.exits } : null,
    };
  }, [dataset, w, dept, settings.fotGrowthTarget, period, placements]);

  const filtered = dept !== 'all';
  const empty = view != null && view.bento.now.count === 0 && view.b.startCount === 0;
  // Ни на начало, ни на конец периода: «сейчас» — у идущего года
  const bothEnds = words.live ? 'Ни сейчас, ни на 1 января' : `Ни на 1 января, ни на 31 декабря ${year}`;

  return (
    <KContext.Provider value={k}>
      <main className="max-w-[1240px] mx-auto px-8 pt-[164px] pb-16">
        <div data-comment-anchor="page-title" className="text-center mb-[164px] animate-fade-up title-halo">
          <TitleAurora />
          <h1 className="font-display text-[64px] leading-none font-medium tracking-[-0.035em] text-balance">
            Экономика
          </h1>
        </div>

        {/* Ряд контролов, как на «Команде»: фильтр слева; дата слепка HR, суммы и настройки справа */}
        <div
          data-comment-anchor="economics-controls"
          className="flex items-center gap-1.5 mb-5 flex-wrap animate-fade-up"
          style={{ animationDelay: '70ms' }}
        >
          {professions.length > 1 && (
            <Segmented
              kind="tabs"
              label="Профессия"
              value={profession}
              onChange={setProfession}
              options={professions.map((p) => ({ value: p, label: PROFESSION_LABELS[p] }))}
            />
          )}
          {/* Год: два — сегменты (133 px); с третьим ряд при «Отдел: Без отдела» + «Сбросить»
              перестал бы влезать в 1176 px — тогда пилюля «Год: 2027» */}
          {dataset && years.length > 1 && years.length <= 2 && (
            <Segmented
              label="Год"
              press
              value={String(year)}
              onChange={(v) => setYear(Number(v))}
              options={years.map((y) => ({ value: String(y), label: String(y) }))}
            />
          )}
          {dataset && years.length > 2 && (
            <FilterDropdown
              label="Год"
              value={String(year)}
              options={[...years].reverse().map((y) => ({ value: String(y), label: String(y) }))}
              onChange={(v) => setYear(Number(v))}
            />
          )}
          {dataset && <FilterDropdown label="Отдел" value={dept} options={deptOptions} onChange={setDept} />}
          {filtered && (
            <button
              type="button"
              onClick={() => setDept('all')}
              className="btn-ghost h-10 py-0 text-[13px] active:scale-[0.96]"
            >
              Сбросить
            </button>
          )}
          <div className="ml-auto flex items-center gap-1.5">
            {/* Дата слепка HR — тихой подписью перед суммами; при отказе HR — отдельная строка ниже */}
            {!stale && hrDateLabel && dataset && (
              <Tooltip
                align="right"
                maxWidth={260}
                className="mr-2"
                text="Выгрузка из HR-портала на эту дату. Обновляется вручную"
              >
                <span className="text-[13px] text-stone whitespace-nowrap tabular-nums">{hrDateLabel}</span>
              </Tooltip>
            )}
            <Segmented
              label="Суммы"
              press
              value={mode}
              onChange={setMode}
              options={[
                { value: 'hand', label: 'На руки' },
                {
                  value: 'company',
                  label: 'Для компании',
                  wrap: (item) => (
                    <Tooltip
                      align="right"
                      maxWidth={260}
                      text={`С налогами и взносами: на руки × ${nf(1 + settings.payrollTaxRate, 2)}. Коэффициент — в настройках.`}
                    >
                      {item}
                    </Tooltip>
                  ),
                },
              ]}
            />
            <Tooltip text="Настройки" align="right">
              <button
                ref={gearRef}
                type="button"
                onClick={() => setSettingsOpen(true)}
                aria-label="Настройки экономики"
                aria-haspopup="dialog"
                className="w-10 h-10 rounded-pill bg-ink/5 border border-ink/5 text-stone flex items-center justify-center
                           hover:text-ink hover:bg-ink/10 active:scale-[0.96]
                           transition-[color,background-color,transform] duration-150"
              >
                <GearIcon className="w-[18px] h-[18px]" />
              </button>
            </Tooltip>
          </div>
        </div>

        {stale && asOfLabel && (
          <div className="flex items-center gap-2 mb-4 text-xs text-stone animate-fade-in" role="status">
            <InfoIcon className="w-3.5 h-3.5 text-sunset shrink-0" />
            HR-портал сейчас не отвечает — показываем данные от {asOfLabel}
          </div>
        )}

        {!dataset || !view ? (
          <div className="card py-6 animate-fade-in">
            <EmptyState
              icon={<InfoIcon className="w-5 h-5" />}
              title="HR-портал не ответил"
              hint="Экономика считается из HR. Запрос дорабатывает в фоне — обновите страницу через минуту."
              action={
                <button type="button" onClick={() => router.refresh()} className="btn-secondary btn-sm active:scale-[0.96]">
                  Обновить
                </button>
              }
            />
          </div>
        ) : empty && !filtered && dataset.people.length === 0 ? (
          // Профессия без людей в «Команде» — до сверки с HR так у новых
          <div className="card py-6 animate-fade-in">
            <EmptyState
              icon={<SearchIcon className="w-5 h-5" />}
              title={`${PROFESSION_LABELS[profession]}: в «Команде» никого нет`}
              hint="Ни сейчас, ни с начала учёта. Люди появятся после сверки состава с HR"
            />
          </div>
        ) : empty && !filtered ? (
          // Люди у профессии есть, но не в этом году
          <div className="card py-6 animate-fade-in">
            <EmptyState
              icon={<SearchIcon className="w-5 h-5" />}
              title={`${PROFESSION_LABELS[profession]}: в ${year} году никого нет`}
              hint={`${bothEnds} — цифр за этот год нет`}
            />
          </div>
        ) : empty ? (
          <div className="card py-6 animate-fade-in">
            <EmptyState
              icon={<SearchIcon className="w-5 h-5" />}
              title="В этом отделе никого нет"
              hint={`${bothEnds} — цифр для этого фильтра нет`}
              action={
                <button type="button" onClick={() => setDept('all')} className="btn-secondary btn-sm active:scale-[0.96]">
                  Сбросить фильтр
                </button>
              }
            />
          </div>
        ) : (
          <div className="space-y-4">
            <YearSummary
              year={year}
              subtitle={summarySubtitle(period, Number(TRACK_SINCE.slice(0, 4)))}
              insights={view.insights}
              onHighlight={setHighlight}
            />
            <Bento d={view.bento} words={words} />
            <YoyTable
              rows={view.yoyRows}
              curLabel={periodColumnLabel(period.from, period.to)}
              prevLabel={period.prev ? periodColumnLabel(period.prev.from, period.prev.to) : null}
              trackSinceYear={Number(TRACK_SINCE.slice(0, 4))}
              highlight={highlight}
            />
            <MoneyBridge
              b={view.b}
              targetRate={settings.fotGrowthTarget}
              today={w.today}
              coverage={view.coverage}
              words={words}
            />
            {view.rows.length > 0 && (
              <LevelsTable
                rows={view.rows}
                ceiling={settings.salaryCeiling}
                profession={profession}
                showPlanned={words.live}
              />
            )}
            {view.nineBox && placements && (
              <NineBoxCard nb={view.nineBox} words={words} mode={placements.mode} since={placements.since} />
            )}
            <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_440px] gap-3 items-start">
              <MonthlyCard series={view.series} today={w.today} />
              <ChurnCard
                c={view.churn}
                companyTurnoverPct={view.companyTurnover}
                ytd={{ hires: view.b.hireCount + view.b.inOut, exits: view.b.leaverCount + view.b.inOut }}
                hireAvg={view.hireAvg}
                windowLabel={`${fmtDate(addDays(w.yearAgo, 1))} — ${fmtDate(w.today)}`}
                words={words}
                prevYear={view.prevFlow}
              />
            </div>
          </div>
        )}

        <p className="text-center text-[11px] text-ash mt-10 text-pretty tabular-nums">
          {asOfLabel ? `Данные HR-портала от ${asOfLabel}` : 'Данных HR-портала нет'} ·{' '}
          {mode === 'hand' ? 'Суммы на руки' : `Суммы для компании, × ${nf(k, 2)}`} ·{' '}
          {/* «Экономика» целиком — только владельцу (решение владельца 07.12.2026) */}
          Видно только вам
          {dataset && dataset.notes.missingInHr > 0 && (
            <>
              <br />
              {dataset.notes.missingInHr} {plural(dataset.notes.missingInHr, ['человек', 'человека', 'человек'])} из
              «Команды» нет в HR — в цифры не {dataset.notes.missingInHr === 1 ? 'входит' : 'входят'}
            </>
          )}
          {dataset && dataset.notes.hrOnly > 0 && (
            <>
              <br />В HR на {HR_ONLY_POSITIONS[profession]}, но нет в «Команде»: {dataset.notes.hrOnly}
            </>
          )}
        </p>
      </main>

      {settingsOpen && (
        <SettingsDialog
          settings={settings}
          onClose={closeSettings}
          onSaved={(s) => setSettings(s)}
        />
      )}
    </KContext.Provider>
  );
}
