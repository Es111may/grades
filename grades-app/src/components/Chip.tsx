import type { ReactNode } from 'react';

/**
 * Нейтральная пилюля — подпись без тона: должность, отдел, профессия
 * (0.85.0). Размеры — как у BuildChip, только без точки билда:
 *  • sm — `.chip-build` (10px): плотные списки — таблицы «Команды»;
 *  • md — `.chip-neutral` (11.5px): шапки — поп-ап, где пилюля стоит в ряду
 *    с уровнем и статусом и равна им по размеру.
 * className — добавки места (h-6 в ряду чипов поп-апа).
 */
export default function NeutralChip({
  children,
  size = 'sm',
  className = '',
}: {
  children: ReactNode;
  size?: 'sm' | 'md';
  className?: string;
}) {
  return (
    <span className={`${size === 'md' ? 'chip-neutral' : 'chip-build'} whitespace-nowrap${className ? ` ${className}` : ''}`}>
      {children}
    </span>
  );
}
