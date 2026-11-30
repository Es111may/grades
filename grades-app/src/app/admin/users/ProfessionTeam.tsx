'use client';

// «Команда» людей не из дизайна (0.85.0, lib/profession) — простой список:
// имя, должность, уровень (вручную), отдел, стаж, «З/п». Видит только
// владелец. Фильтры «Текущие · Все» и поиск применяет UsersClient (правила —
// lib/professionTeam), сортировка — здесь. Клик по строке — урезанный поп-ап
// (ProfessionCard). Ячейки — общие с лидербордом (components/TeamTable).

import { useEffect, useMemo, useState } from 'react';
import NeutralChip from '@/components/Chip';
import EmptyState from '@/components/EmptyState';
import AvatarWithRaise from '@/components/PlannedRaiseBadge';
import { SalaryTd, SortableTh } from '@/components/TeamTable';
import { SearchIcon } from '@/components/icons';
import { PROFESSION_LABELS, manualGradeLabel, type OtherProfession } from '@/lib/profession';
import {
  defaultSortDir,
  sortProfessionRows,
  type ProfessionRow,
  type ProfessionSortKey,
} from '@/lib/professionTeam';
import { salaryCell } from '@/lib/teamSalary';
import { formatTenure, tenureMonths, tenureUntil } from '@/lib/tenure';

export default function ProfessionTeam({
  profession,
  rows,
  searching,
  onOpen,
}: {
  profession: OtherProfession;
  /** Уже отфильтрованные «Текущие · Все» и поиском. */
  rows: ProfessionRow[];
  searching: boolean;
  onOpen: (row: ProfessionRow) => void;
}) {
  const [sortKey, setSortKey] = useState<ProfessionSortKey>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  // Зарплаты спрятали кнопкой-глазом — порядок строк не должен их выдавать:
  // сортировку по «З/п» сбрасываем на имя (как в лидерборде)
  useEffect(() => {
    if (sortKey !== 'salary') return;
    const root = document.documentElement;
    const resetIfHidden = () => {
      if (root.getAttribute('data-salary') !== 'hidden') return;
      setSortKey('name');
      setSortDir('asc');
    };
    resetIfHidden();
    const mo = new MutationObserver(resetIfHidden);
    mo.observe(root, { attributes: true, attributeFilter: ['data-salary'] });
    return () => mo.disconnect();
  }, [sortKey]);

  function toggleSort(key: ProfessionSortKey) {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir(defaultSortDir(key));
    }
  }

  const sorted = useMemo(() => sortProfessionRows(rows, sortKey, sortDir), [rows, sortKey, sortDir]);

  if (sorted.length === 0) {
    return (
      <div className="card">
        <EmptyState
          icon={<SearchIcon className="w-5 h-5" />}
          title={searching ? 'Никого не нашлось' : `${PROFESSION_LABELS[profession]}: пока никого`}
          hint={
            searching
              ? 'Поменяй поисковый запрос или покажи всех, вместе с ушедшими'
              : 'Люди появятся после сверки состава с HR'
          }
        />
      </div>
    );
  }

  const th = (key: ProfessionSortKey, label: string, align: 'left' | 'center' = 'left', className = '') => (
    <SortableTh
      active={sortKey === key}
      dir={sortDir}
      onSort={() => toggleSort(key)}
      align={align}
      className={className}
    >
      {label}
    </SortableTh>
  );

  return (
    <div data-comment-anchor="team-profession-list" className="card overflow-hidden">
      <table className="w-full text-sm">
        <thead>
          <tr className="bg-ink/[0.03] border-b border-cloud">
            {/* Ширины колонок — одни на обеих вкладках: таблица не прыгает
                при переключении «Аналитика · Исследования» */}
            {th('name', 'Имя')}
            {th('specialty', 'Должность', 'left', 'w-[200px]')}
            {th('level', 'Уровень', 'left', 'w-[140px]')}
            {th('dept', 'Отдел', 'left', 'w-[180px]')}
            {th('tenure', 'Стаж', 'center', 'w-[160px]')}
            {th('salary', 'З/п, тыс.', 'center', 'salary-sensitive w-[130px]')}
          </tr>
        </thead>
        <tbody className="divide-y divide-cloud">
          {sorted.map((u) => {
            const level = manualGradeLabel(u.manualGrade);
            return (
              <tr
                key={u.id}
                onClick={() => onOpen(u)}
                className={`hover:bg-canvas/60 transition-colors cursor-pointer ${!u.active ? 'opacity-50' : ''}`}
              >
                <td className="py-3 px-4">
                  {/* Кнопка, а не ссылка: портрета у людей не из дизайна нет */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpen(u);
                    }}
                    className="flex items-center gap-3 text-left min-w-0"
                  >
                    <AvatarWithRaise name={u.fullName} avatarUrl={u.avatarUrl} size={32} planned={u.plannedRaise} />
                    <span className="font-medium leading-tight truncate">{u.fullName}</span>
                  </button>
                </td>
                <td className="py-3 px-4">
                  {u.specialty ? <NeutralChip>{u.specialty}</NeutralChip> : <span className="text-ash">—</span>}
                </td>
                <td className="py-3 px-4">
                  {level ? (
                    <span className="font-display text-sm font-medium tracking-tight">{level}</span>
                  ) : (
                    // Как «Без оценки» у дизайнеров: текстом в стиле уровня, серым
                    <span className="font-display text-sm font-medium tracking-tight text-ash whitespace-nowrap">
                      Не задан
                    </span>
                  )}
                </td>
                <td className="py-3 px-4">
                  {u.department ? <NeutralChip>{u.department}</NeutralChip> : <span className="text-ash">—</span>}
                </td>
                <td className="py-3 px-4 text-center text-stone whitespace-nowrap">
                  {formatTenure(tenureMonths(u.hiredAt, tenureUntil(u)))}
                </td>
                {/* Ставку владелец видит у всех, как админ у дизайнеров: «—» —
                    нет данных в HR (у неактивных ставки в строке нет) */}
                <SalaryTd cell={salaryCell(u.salary, true)} />
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
