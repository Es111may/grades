'use client';

// Поп-ап человека на «Команде» — общий каркас (0.85.0): поп-ап 360 дизайна
// (admin/users/UserCard360) и урезанный поп-ап людей не из дизайна
// (admin/users/ProfessionCard) собраны из одних кусков, вёрстка одна.
//
//   • PersonPopup — затемнение, карточка, hero (аврора, крестик, аватар,
//     имя, почта, ряды чипов), секции, закреплённый ряд действий и меню «⋯»;
//   • PopupSection / SectionDivider — секции «лейбл—значение»;
//   • HireDateValue — значение строки «Дата найма»: дата, стаж без перерывов
//     и подсказка о перерывах в работе (0.87.0);
//   • usePopupMenu + PopupMenuTrigger + PopupMenuPanel + MENU_ITEM* — меню
//     «⋯»: по ховеру с грейсом, по клику, клик мимо закрывает;
//   • POPUP_ACTION — текстовые кнопки ряда действий.
// Escape у каждого поп-апа свой (у 360 — сначала редактор даты).

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Avatar from '@/components/Avatar';
import TitleAurora from '@/components/TitleAurora';
import Tooltip from '@/components/Tooltip';
import { CloseIcon } from '@/components/icons';
import { isFromCommentsLayer } from '@/lib/commentsLayer';
import { formatDateShort } from '@/lib/dates';
import { breakHint, breakLines, type EmploymentBreak } from '@/lib/employmentBreaks';
import { personTenureShort, type TenurePerson } from '@/lib/tenure';

export default function PersonPopup({
  anchor,
  contextLabel,
  name,
  email,
  avatarUrl,
  chips,
  actions,
  menu,
  outside,
  onClose,
  children,
}: {
  /** data-comment-anchor карточки: «popup-360»; hero — «<anchor>-hero». */
  anchor: string;
  /** Подпись места для комментариев к интерфейсу: «Поп-ап: Имя». */
  contextLabel: string;
  name: string;
  email: string;
  avatarUrl?: string | null;
  /** Ряды чипов под почтой (каждый ряд — свой flex). */
  chips?: ReactNode;
  /** Ряд действий внизу (закреплён); null — ряда нет вовсе. */
  actions?: ReactNode;
  /** Меню «⋯» — PopupMenuPanel, позиционируется от карточки. */
  menu?: ReactNode;
  /** Окна поверх поп-апа (пароль) — вне карточки. */
  outside?: ReactNode;
  onClose: () => void;
  /** Секции: PopupSection и SectionDivider. */
  children: ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-16 pb-10">
      {/* Затемнение без blur. backdrop-blur здесь был на весь экран и сэмплил
          всё позади — включая аврору страницы, которая под модалкой продолжает
          анимироваться. Каждый её кадр заставлял полноэкранный слой блюра
          перерастрироваться, и поп-ап моргал (Pavel, 29.07.2026). Под
          60-процентным чёрным двухпиксельный блюр почти не читался, так что
          внешне потеря незаметна. */}
      <div
        className="absolute inset-0 bg-black/60"
        onClick={(e) => {
          if (!isFromCommentsLayer(e.nativeEvent)) onClose();
        }}
      />
      {/* Каркас Pavel (12.07.2026, секции — 30.09.2026): hero по центру с
          авророй → секции «лейбл—значение» → действия текстом + меню «⋯».
          data-comment-context — подпись места для комментариев к
          интерфейсу; чей это поп-ап, они знают по ?person= в адресе. */}
      <div
        data-comment-anchor={anchor}
        data-comment-context={contextLabel}
        className="relative w-full max-w-[420px] bg-snow rounded-modal shadow-soft-lg flex flex-col max-h-[calc(100dvh-104px)]"
      >
        <div className="overflow-hidden rounded-modal flex flex-col min-h-0">
          {/* Скролл живёт внутри попапа (overscroll-contain — фон не
              уезжает); ряд кнопок ниже — закреплён */}
          <div className="overflow-y-auto overscroll-contain min-h-0">
            {/* ---------- Hero ---------- */}
            <div
              data-comment-anchor={`${anchor}-hero`}
              className="relative text-center px-6 pt-10 pb-1 overflow-hidden isolation-isolate title-halo"
            >
              {/* staticFrame: внутри скроллящегося поп-апа анимация заставляла
                  пересчитывать композицию на каждом кадре скролла. Один кадр —
                  то же мягкое свечение, но без моргания. */}
              <TitleAurora staticFrame className="!w-[560px] !h-[420px] opacity-40" />
              <button
                onClick={onClose}
                className="absolute top-4 right-4 w-8 h-8 rounded-pill bg-ink/5 text-stone
                           hover:text-ink flex items-center justify-center transition-colors z-10"
                aria-label="Закрыть"
                type="button"
              >
                <CloseIcon className="w-4 h-4" />
              </button>
              {/* Fade к низу — аврора растворяется, а не обрезается кромкой
                  hero. -z-[5]: между канвасом (-z-10) и контентом — иначе
                  градиент накрывал нижний ряд чипов «опасити». */}
              <div className="absolute inset-x-0 bottom-0 h-16 -z-[5] bg-gradient-to-b from-transparent to-snow pointer-events-none" />
              <div className="flex justify-center">
                <Avatar name={name} avatarUrl={avatarUrl} size={80} />
              </div>
              <h2 className="font-display text-2xl font-medium tracking-tight mt-4">{name}</h2>
              <div className="text-[13px] text-stone mt-0.5 truncate">{email}</div>
              {chips}
            </div>

            {/* ---------- Секции ----------
                Pavel (30.09.2026): информация — секциями с моно-заголовком;
                между секциями линия с воздухом по 20px, строки внутри — шаг
                12px. pt-10 + заголовок с отступом 12px: первая строка — там
                же, где была при прежних 60px. */}
            <div className="px-6 pt-10 pb-5 text-sm">{children}</div>
          </div>

          {/* ---------- Действия: текстом + меню «⋯» (закреплены) ----------
              Действий нет — нет и полосы, а не пустая строка под линией. */}
          {actions && (
            <div className="px-4 py-3.5 border-t border-cloud flex items-center gap-0.5 shrink-0">
              {actions}
            </div>
          )}
        </div>

        {menu}
      </div>

      {outside}
    </div>
  );
}

/** Текстовая кнопка ряда действий: «Портрет», «Оценить», «Изменить». */
export const POPUP_ACTION = 'text-sm font-medium px-3.5 py-2 rounded-pill hover:bg-ink/5 transition-colors';

/**
 * Секция поп-апа: моно-заголовок (как у «Заметок»), под ним через 12px —
 * строки с шагом 12px. Заголовок — h3: имя в hero — h2. anchor — имя
 * области для комментариев к интерфейсу (data-comment-anchor).
 */
export function PopupSection({
  title,
  anchor,
  children,
}: {
  title: string;
  anchor?: string;
  children: ReactNode;
}) {
  return (
    <section data-comment-anchor={anchor}>
      <h3 className="label-mono text-stone mb-3">{title}</h3>
      <div className="flex flex-col gap-3">{children}</div>
    </section>
  );
}

/** Линия между секциями: по 20px воздуха сверху и снизу, по ширине строк. */
export function SectionDivider() {
  return <div aria-hidden className="my-5 border-t border-cloud" />;
}

/** Строка секции «лейбл — значение справа». */
export function PopupRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <span className="text-stone">{label}</span>
      <span className="ml-auto text-ink text-right">{children}</span>
    </div>
  );
}

/**
 * Значение строки «Дата найма»: «10 мар. 2020 · 6 г 6 мес». Стаж — без
 * перерывов в работе (lib/tenure). Если человек уходил и вернулся, а
 * зрителю видны даты перерывов (админ и лид — сервер других без них и
 * оставляет), — тихая подсказка «· перерыв 2 мес», в хинте — даты.
 */
export function HireDateValue({
  person,
}: {
  person: TenurePerson & { hiredAt: string; employmentBreaks?: EmploymentBreak[] };
}) {
  const tenure = personTenureShort(person);
  const hint = breakHint(person.employmentBreaks);
  return (
    <>
      {formatDateShort(person.hiredAt)}
      {tenure && <span className="text-stone"> · {tenure}</span>}
      {hint && (
        <>
          <span className="text-stone"> · </span>
          {/* Портал — секции поп-апа в overflow-контейнере; справа — край поп-апа */}
          <Tooltip
            portal
            align="right"
            maxWidth={320}
            text={breakLines(person.employmentBreaks).map((line) => (
              <span key={line} className="block whitespace-nowrap">
                {line}
              </span>
            ))}
          >
            <span className="text-stone underline decoration-dotted decoration-ash underline-offset-[3px] cursor-default">
              {hint}
            </span>
          </Tooltip>
        </>
      )}
    </>
  );
}

// ── Меню «⋯» ────────────────────────────────────────────────────────────

export type PopupMenuState = ReturnType<typeof usePopupMenu>;

/**
 * Меню «⋯»: открывается по ховеру (грейс 160мс на уход) и по клику;
 * клик мимо закрывает. Слой комментариев — не «мимо».
 */
export function usePopupMenu() {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function enter() {
    if (timer.current) clearTimeout(timer.current);
    setOpen(true);
  }
  function leave() {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(false), 160);
  }
  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);
  useEffect(() => {
    if (!open) return;
    // Кнопка «⋯» — не «вне»: иначе mousedown закрывал меню, а click тут же
    // открывал снова, и второй клик по «⋯» меню не закрывал. Слой
    // комментариев — тоже не «вне»: меню можно прокомментировать
    function onDoc(e: MouseEvent) {
      if (isFromCommentsLayer(e)) return;
      const t = e.target as Node;
      if (menuRef.current?.contains(t) || btnRef.current?.contains(t)) return;
      setOpen(false);
    }
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);
  return { open, setOpen, menuRef, btnRef, enter, leave };
}

/** Кнопка «⋯» в ряду действий (справа). className — например, salary-sensitive. */
export function PopupMenuTrigger({ menu, className = '' }: { menu: PopupMenuState; className?: string }) {
  return (
    /* Меню — по ховеру (грейс на уход), клик тоже работает */
    <span className={`ml-auto ${className}`} onMouseEnter={menu.enter} onMouseLeave={menu.leave}>
      <button
        ref={menu.btnRef}
        type="button"
        onClick={() => menu.setOpen((v) => !v)}
        className="w-9 h-9 rounded-pill flex items-center justify-center
                   text-stone hover:text-ink hover:bg-ink/5 transition-colors text-lg tracking-widest"
        aria-label="Ещё действия"
        aria-expanded={menu.open}
      >
        ⋯
      </button>
    </span>
  );
}

/** Само меню «⋯» — над рядом действий справа. Рисуется, пока открыто. */
export function PopupMenuPanel({ menu, children }: { menu: PopupMenuState; children: ReactNode }) {
  if (!menu.open) return null;
  return (
    <div
      ref={menu.menuRef}
      onMouseEnter={menu.enter}
      onMouseLeave={menu.leave}
      className="absolute right-3 bottom-[58px] w-max z-20 card p-1.5 shadow-soft-lg animate-scale-in"
    >
      {children}
    </div>
  );
}

// Пункт меню «⋯»: строка на всю ширину меню. Тоны — обычный, опасный,
// взведённое подтверждение и выключенный (с подсказкой, почему).
const MENU_ITEM_BASE = 'block w-full whitespace-nowrap text-left px-3 py-2 rounded-[10px] text-sm';
export const MENU_ITEM = `${MENU_ITEM_BASE} text-ink hover:bg-canvas transition-colors`;
export const MENU_ITEM_DANGER = `${MENU_ITEM_BASE} text-blaze hover:bg-canvas transition-colors`;
export const MENU_ITEM_ARMED = `${MENU_ITEM_BASE} font-medium text-white bg-blaze hover:brightness-95 transition-all`;
export const MENU_ITEM_OFF = `${MENU_ITEM_BASE} text-ash cursor-default`;

/**
 * Двухступенчатое подтверждение в меню: «Деактивировать» → «Точно
 * деактивировать?» на 5 секунд. Без нативного confirm.
 */
export function useArmed(ms = 5000) {
  const [armed, setArmed] = useState(false);
  const t = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (t.current) clearTimeout(t.current);
  }, []);
  function arm() {
    setArmed(true);
    if (t.current) clearTimeout(t.current);
    t.current = setTimeout(() => setArmed(false), ms);
  }
  return { armed, arm, disarm: () => setArmed(false) };
}
