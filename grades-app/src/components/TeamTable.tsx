'use client';

// Таблицы «Команды» — общие ячейки (0.85.0): лидерборд дизайна
// (admin/users/LeaderboardView) и список людей не из дизайна
// (admin/users/ProfessionTeam).
//   • SortableTh — заголовок колонки с сортировкой по клику и хинтом;
//   • SalaryTd — ячейка «З/п»: ставка в тысячах, «—» — нет данных в HR,
//     пусто — ставка зрителю не положена (lib/teamSalary).

import type { ReactNode } from 'react';
import { ChevronDownIcon } from '@/components/icons';
import Tooltip from '@/components/Tooltip';
import { formatThousands } from '@/lib/compensation';
import type { SalaryCell } from '@/lib/teamSalary';

export function SortableTh({
  active,
  dir,
  onSort,
  children,
  align = 'left',
  tooltip,
  className = '',
}: {
  /** Таблица отсортирована по этой колонке — рядом шеврон. */
  active: boolean;
  dir: 'asc' | 'desc';
  onSort: () => void;
  children: ReactNode;
  align?: 'left' | 'center' | 'right';
  /** Хинт к заголовку — по ховеру и по фокусу с клавиатуры. */
  tooltip?: string;
  className?: string;
}) {
  const alignClass = align === 'center' ? 'text-center' : align === 'right' ? 'text-right' : 'text-left';
  return (
    <th
      onClick={onSort}
      className={`label-mono py-2.5 px-4 text-stone cursor-pointer select-none hover:text-ink transition-colors ${alignClass} ${className}`}
    >
      {/* portal: карточка таблицы — overflow: hidden, и при 1–2 строках
          (поиск) длинный хинт «Топ» обрезался её нижним краем */}
      <Tooltip text={tooltip ?? null} maxWidth={340} portal>
        <span className="inline-flex items-center gap-1">
          {children}
          {active && <ChevronDownIcon className={`w-3 h-3 text-ink ${dir === 'asc' ? 'rotate-180' : ''}`} />}
        </span>
      </Tooltip>
    </th>
  );
}

/** Ячейка «З/п»: ставка в тысячах, «—» — нет данных в HR, пусто — не свой человек. */
export function SalaryTd({ cell }: { cell: SalaryCell }) {
  return (
    <td className="salary-sensitive py-3 px-4 text-center tabular-nums whitespace-nowrap">
      {typeof cell === 'number' ? (
        formatThousands(cell)
      ) : cell === 'none' ? (
        <span className="text-ash">—</span>
      ) : null}
    </td>
  );
}
