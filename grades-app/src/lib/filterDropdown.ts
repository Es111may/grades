// Чистая часть фильтр-пилюли (components/FilterDropdown): подпись на пилюле и
// ходьба стрелками по пунктам. Без React и DOM — поведение проверяют тесты.
//
// Пилюля бывает с несколькими фильтрами сразу (0.86.0): на «Команде»
// «Команда» и «Роль» — одна пилюля, в меню две колонки.

/** Минимум пункта, нужный для подписи. */
export type SummaryOption = { value: string; label: string; count?: number };

/** Фильтр-секция: выбранное значение и пункты. Первый пункт — «Все». */
export type SummarySection = { value: string; options: ReadonlyArray<SummaryOption> };

/**
 * Подпись пилюли: что выбрано и сколько под это попадает.
 *
 *  • ничего не выбрано — первый пункт первой секции: «Все 36»;
 *  • выбрано — выбранные пункты через « · »: «Мои · Стардизы»; счётчик —
 *    у самой узкой выбранной секции (последней).
 *
 * Секции идут от широкой к узкой, и счётчики каждой посчитаны внутри выбора
 * предыдущих (на «Команде» счётчики ролей — уже по выбранной команде). Тогда
 * счётчик последней выбранной — число людей под все фильтры сразу.
 *
 * Значения нет среди пунктов — как будто выбран первый: пилюля и раньше
 * показывала первый пункт.
 */
export function filterSummary(sections: ReadonlyArray<SummarySection>): { text: string; count?: number } {
  const current = sections.map((s) => s.options.find((o) => o.value === s.value) ?? s.options[0]);
  const chosen = current.filter((o, i): o is SummaryOption => !!o && o !== sections[i].options[0]);
  if (!chosen.length) return { text: current[0]?.label ?? '', count: current[0]?.count };
  return { text: chosen.map((o) => o.label).join(' · '), count: chosen[chosen.length - 1].count };
}

/** Колонка пунктов меню: сколько их и какой выбран (-1 — никакой). */
export type OptionColumn = { count: number; selected: number };
/** Пункт в фокусе: колонка и строка (-1 — фокус не на пункте). */
export type OptionPos = { col: number; row: number };

/**
 * Куда перевести фокус по клавише. Вверх-вниз — по колонке по кругу,
 * Home/End — к краям колонки, влево-вправо — в соседнюю колонку на её
 * выбранный пункт (как при открытии меню), без выбранного — на ту же строку.
 * null — клавиша не наша или идти некуда: событие не трогаем. У меню с одной
 * колонкой влево-вправо ничего не делают — как было.
 */
export function moveOptionFocus(
  columns: ReadonlyArray<OptionColumn>,
  at: OptionPos,
  key: string,
): OptionPos | null {
  const n = columns[at.col]?.count ?? 0;
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    const col = at.col + (key === 'ArrowRight' ? 1 : -1);
    const target = columns[col];
    if (!target || target.count === 0) return null;
    const row = target.selected >= 0 ? target.selected : Math.min(Math.max(at.row, 0), target.count - 1);
    return { col, row };
  }
  if (n === 0) return null;
  if (key === 'ArrowDown') return { col: at.col, row: at.row < 0 ? 0 : (at.row + 1) % n };
  if (key === 'ArrowUp') return { col: at.col, row: at.row < 0 ? n - 1 : (at.row - 1 + n) % n };
  if (key === 'Home') return { col: at.col, row: 0 };
  if (key === 'End') return { col: at.col, row: n - 1 };
  return null;
}
