'use client';

import { Fragment, useEffect, useId, useRef, useState } from 'react';
import { ChevronDownIcon } from '@/components/icons';
import { isCommentsLayerOpen, isFromCommentsLayer } from '@/lib/commentsLayer';
import { filterSummary, moveOptionFocus } from '@/lib/filterDropdown';

export type FilterOption<T extends string> = {
  value: T;
  label: string;
  count?: number;
  /** Вторичная подпись после названия, мельче и бледнее: «Стардиз» у команды. */
  hint?: string;
  /** Нативная подсказка (title): полное имя, когда в списке — падеж. */
  title?: string;
  /** Линия-разделитель над пунктом — начало новой группы. */
  divider?: boolean;
};

/** Фильтр-секция пилюли с несколькими фильтрами — колонка меню. */
export type FilterSection<T extends string = string> = {
  /** Ключ React — постоянный: 'scope', 'role'. */
  key: string;
  /** Заголовок колонки: «Команда», «Роль». */
  label: string;
  value: T;
  options: FilterOption<T>[];
  onChange: (value: T) => void;
  /** Ширина колонки не меньше, px. По умолчанию — 190. */
  minWidth?: number;
};

/**
 * Секция с проверкой типов: value, options и onChange — одного T. Дальше
 * секции разных фильтров лежат в одном массиве уже как строки.
 */
export function filterSection<T extends string>(section: FilterSection<T>): FilterSection {
  return section as unknown as FilterSection;
}

type SingleProps<T extends string> = {
  /** Подпись перед значением, без двоеточия: «Роль», «Тип» */
  label: string;
  value: T;
  options: FilterOption<T>[];
  onChange: (value: T) => void;
  minWidth?: number;
  /**
   * На пилюле — только значение («Дизайн 36 ⌄»), без «Профессия:». Подпись
   * остаётся доступным именем кнопки и списка.
   */
  hideLabel?: boolean;
  sections?: undefined;
};

type MultiProps = {
  /** Подпись на пилюле, без двоеточия: «Команда» */
  label: string;
  /** Фильтры от широкого к узкому — колонки меню слева направо (см. filterSummary). */
  sections: ReadonlyArray<FilterSection>;
  value?: undefined;
  options?: undefined;
  onChange?: undefined;
  minWidth?: undefined;
  hideLabel?: undefined;
};

/**
 * Общая фильтр-пилюля ряда контролов: «Роль: Все 14 ⌄» и список вариантов со
 * счётчиками. Один компонент на все фильтры сервиса: «Команда» (с ролью) и
 * профессия на «Команде», «Тип» и «Роль» в «Функционале», «Отдел» в «Экономике».
 * Закрывается по клику мимо, Esc и уходу фокуса; стрелки ходят по пунктам.
 * Слой комментариев к интерфейсу — не «мимо»: открытый список можно
 * прокомментировать, и он не свернётся.
 *
 * Группы — `divider` у первого пункта новой группы. Вторичная подпись —
 * `hint`: если она есть хоть у одного пункта, названия во всём списке
 * обрезаются многоточием, а не переносятся (так было у «Команды»).
 *
 * Несколько фильтров в одной пилюле — `sections` (0.86.0): в меню колонки
 * с заголовками, у каждой свой список. Выбор пункта меню не закрывает —
 * можно выбрать сразу в обеих колонках; влево-вправо — между колонками. На
 * пилюле — выбранное через « · » и счётчик под все фильтры
 * (lib/filterDropdown → filterSummary), длинное — с многоточием, целиком — в
 * подсказке.
 */
export default function FilterDropdown<T extends string>(props: SingleProps<T> | MultiProps) {
  const { label } = props;
  const multi = props.sections !== undefined;
  const sections: ReadonlyArray<FilterSection> =
    props.sections !== undefined
      ? props.sections
      : [filterSection({ key: 'value', label, value: props.value, options: props.options, onChange: props.onChange })];
  const minWidth = props.minWidth ?? 190;
  const hideLabel = !!props.hideLabel;

  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const listId = useId();

  useEffect(() => {
    if (!open) return;
    const inside = (t: EventTarget | null) => !!ref.current && ref.current.contains(t as Node);
    function onDoc(e: MouseEvent) {
      if (!inside(e.target) && !isFromCommentsLayer(e)) setOpen(false);
    }
    // Tab увёл фокус за пределы — закрываем (blur не годится: Safari не
    // фокусирует кнопки по клику, и меню закрывалось бы до выбора пункта).
    // Фокус ушёл в поле комментария — не закрываем
    function onFocus(e: FocusEvent) {
      if (!inside(e.target) && !isFromCommentsLayer(e)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape' || isCommentsLayerOpen()) return;
      setOpen(false);
      triggerRef.current?.focus();
    }
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('focusin', onFocus);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // При открытии фокус — на выбранный пункт (в первой колонке), чтобы сразу
  // работали стрелки
  useEffect(() => {
    if (open) listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
  }, [open]);

  function onListKey(e: React.KeyboardEvent) {
    const root = listRef.current;
    if (!root) return;
    // Колонки — списки пунктов; у меню с одним фильтром список — сам корень
    const lists = multi ? Array.from(root.querySelectorAll<HTMLElement>('[role="listbox"]')) : [root];
    const cols = lists.map((l) => Array.from(l.querySelectorAll<HTMLElement>('[role="option"]')));
    const active = document.activeElement as HTMLElement | null;
    const col = Math.max(0, cols.findIndex((c) => c.includes(active as HTMLElement)));
    const next = moveOptionFocus(
      cols.map((c) => ({ count: c.length, selected: c.findIndex((el) => el.getAttribute('aria-selected') === 'true') })),
      { col, row: cols[col]?.indexOf(active as HTMLElement) ?? -1 },
      e.key,
    );
    if (!next) return;
    e.preventDefault();
    cols[next.col]?.[next.row]?.focus();
  }

  const summary = filterSummary(sections);
  const fullText = `${label}: ${summary.text}${summary.count !== undefined ? ` ${summary.count}` : ''}`;

  function renderOptions(s: FilterSection) {
    const hinted = s.options.some((o) => o.hint);
    return s.options.map((o) => {
      const active = o.value === s.value;
      return (
        <Fragment key={o.value}>
          {/* Разделитель — только визуальный: в listbox допустимы лишь пункты */}
          {o.divider && <div aria-hidden className="my-1.5 h-px bg-cloud/60" />}
          <button
            type="button"
            role="option"
            aria-selected={active}
            title={o.title}
            onClick={() => {
              s.onChange(o.value);
              // В пилюле с колонками меню остаётся: выбирают сразу оба фильтра
              if (multi) return;
              setOpen(false);
              triggerRef.current?.focus();
            }}
            className={`w-full flex items-center justify-between gap-4 px-3 py-2 rounded-[10px]
                        text-xs text-left transition-colors ${
                          active
                            ? 'bg-cloud/60 text-ink font-medium'
                            : 'text-stone hover:bg-canvas hover:text-ink'
                        }`}
          >
            {hinted ? (
              <span className="flex items-center gap-1.5 min-w-0">
                <span className="truncate">{o.label}</span>
                {o.hint && <span className="text-[10px] text-ash shrink-0">{o.hint}</span>}
              </span>
            ) : (
              o.label
            )}
            {o.count !== undefined && <span className="text-ash tabular-nums shrink-0">{o.count}</span>}
          </button>
        </Fragment>
      );
    });
  }

  return (
    <div className="relative" ref={ref}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        // Без подписи на пилюле имя кнопки — полное: «Профессия: Дизайн 36»
        aria-label={hideLabel ? fullText : undefined}
        title={multi ? fullText : undefined}
        className={`inline-flex items-center gap-1.5 bg-ink/5 border border-ink/5 rounded-pill
                   px-4 h-10 text-[13px] font-normal leading-none text-stone
                   hover:text-ink hover:bg-ink/10 transition-colors${multi ? ' max-w-[240px]' : ''}`}
      >
        {/* Одним текстовым узлом: «{label}:» дало бы два узла, и пара «а:»
            набиралась бы без кернинга — подпись на 1/64 px шире */}
        {!hideLabel && <span className={`text-stone font-normal${multi ? ' shrink-0' : ''}`}>{`${label}:`}</span>}
        {/* Выбранное в двух фильтрах бывает длинным — режем многоточием.
            py-1 — место выносным «у», «р», «д»: при leading-none они выходят
            за строку, и overflow-hidden срезал бы их. Не leading-normal: та
            строка округляется иначе и сдвигает текст на 1px от подписи */}
        {multi ? <span className="truncate py-1">{summary.text}</span> : summary.text}
        {summary.count !== undefined && (
          <span className={`text-stone text-xs tabular-nums${multi ? ' shrink-0' : ''}`}>{summary.count}</span>
        )}
        <ChevronDownIcon
          className={`w-3 h-3 text-stone transition-transform duration-150 ${open ? 'rotate-180' : ''}${
            multi ? ' shrink-0' : ''
          }`}
        />
      </button>
      {open && !multi && (
        <div
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label={label}
          onKeyDown={onListKey}
          className="absolute left-0 top-full mt-2 z-30 card p-1.5 shadow-soft-lg animate-scale-in"
          style={{ minWidth }}
        >
          {renderOptions(sections[0])}
        </div>
      )}
      {open && multi && (
        <div
          ref={listRef}
          id={listId}
          role="group"
          aria-label={label}
          onKeyDown={onListKey}
          className="absolute left-0 top-full mt-2 z-30 card p-1.5 shadow-soft-lg animate-scale-in flex"
        >
          {sections.map((s, i) => (
            <Fragment key={s.key}>
              {i > 0 && <div aria-hidden className="w-px mx-1.5 bg-cloud/60" />}
              <div style={{ minWidth: s.minWidth ?? 190 }}>
                <div id={`${listId}-${s.key}`} className="label-mono text-ash px-3 pt-2.5 pb-2">
                  {s.label}
                </div>
                <div role="listbox" aria-labelledby={`${listId}-${s.key}`}>
                  {renderOptions(s)}
                </div>
              </div>
            </Fragment>
          ))}
        </div>
      )}
    </div>
  );
}
