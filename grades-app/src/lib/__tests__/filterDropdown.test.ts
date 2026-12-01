import { describe, it, expect } from 'vitest';
import { filterSummary, moveOptionFocus, type SummaryOption, type SummarySection } from '../filterDropdown';

// Пилюля «Команда» на «Команде»: скоуп и роль. Счётчики ролей посчитаны уже
// внутри выбранной команды — как counts в UsersClient. Люди выдуманы.
const SCOPE: SummaryOption[] = [
  { value: 'all', label: 'Все', count: 36 },
  { value: 'mine', label: 'Мои', count: 8 },
  { value: 'u:5', label: 'Никиты', count: 6 },
];
/** Счётчики ролей при выбранной команде. */
const ROLE_COUNTS: Record<string, Record<string, number>> = {
  all: { all: 36, designer: 25, stardiz: 4, lead: 5, admin: 2 },
  mine: { all: 8, designer: 6, stardiz: 2, lead: 0, admin: 0 },
  'u:5': { all: 6, designer: 5, stardiz: 1, lead: 0, admin: 0 },
};
const ROLE_LABELS: Array<[string, string]> = [
  ['all', 'Все'],
  ['designer', 'Дизайнеры'],
  ['stardiz', 'Стардизы'],
  ['lead', 'Лиды'],
  ['admin', 'Админы'],
];

function team(scope: string, role: string): SummarySection[] {
  const counts = ROLE_COUNTS[scope];
  return [
    { value: scope, options: SCOPE },
    { value: role, options: ROLE_LABELS.map(([value, label]) => ({ value, label, count: counts[value] })) },
  ];
}

describe('filterSummary — пилюля «Команда»', () => {
  it('ничего не выбрано — «Все» и вся команда', () => {
    expect(filterSummary(team('all', 'all'))).toEqual({ text: 'Все', count: 36 });
  });

  it('выбрана только команда — её название и размер', () => {
    expect(filterSummary(team('mine', 'all'))).toEqual({ text: 'Мои', count: 8 });
    expect(filterSummary(team('u:5', 'all'))).toEqual({ text: 'Никиты', count: 6 });
  });

  it('выбрана только роль — роль и её число по всей команде', () => {
    expect(filterSummary(team('all', 'stardiz'))).toEqual({ text: 'Стардизы', count: 4 });
  });

  it('выбраны обе — через « · », число людей под оба фильтра', () => {
    expect(filterSummary(team('mine', 'stardiz'))).toEqual({ text: 'Мои · Стардизы', count: 2 });
    expect(filterSummary(team('u:5', 'designer'))).toEqual({ text: 'Никиты · Дизайнеры', count: 5 });
  });

  it('ноль — тоже число, не «нет счётчика»', () => {
    expect(filterSummary(team('mine', 'lead'))).toEqual({ text: 'Мои · Лиды', count: 0 });
  });

  it('значения нет среди пунктов — как первый пункт (пилюля и раньше так показывала)', () => {
    // Лид без подопечных: «Мои» в списке нет, а скоуп по умолчанию — 'mine'
    const noMine = [{ value: 'mine', options: SCOPE.filter((o) => o.value !== 'mine') }];
    expect(filterSummary(noMine)).toEqual({ text: 'Все', count: 36 });
  });
});

describe('filterSummary — одна секция (как обычная пилюля)', () => {
  const roles = team('all', 'all')[1].options;

  it('подпись — выбранный пункт со своим счётчиком', () => {
    expect(filterSummary([{ value: 'all', options: roles }])).toEqual({ text: 'Все', count: 36 });
    expect(filterSummary([{ value: 'lead', options: roles }])).toEqual({ text: 'Лиды', count: 5 });
  });

  it('пункты без счётчиков — без числа', () => {
    const plain = [{ value: 'b', options: [{ value: 'a', label: 'А' }, { value: 'b', label: 'Б' }] }];
    expect(filterSummary(plain)).toEqual({ text: 'Б', count: undefined });
  });

  it('пустые пункты — пустая подпись, без падения', () => {
    expect(filterSummary([{ value: 'x', options: [] }])).toEqual({ text: '', count: undefined });
    expect(filterSummary([])).toEqual({ text: '', count: undefined });
  });
});

describe('moveOptionFocus', () => {
  // Две колонки: команда (4 пункта, выбран 2-й) и роль (5 пунктов, выбран 4-й)
  const two = [
    { count: 4, selected: 1 },
    { count: 5, selected: 3 },
  ];
  const one = [{ count: 5, selected: 0 }];

  it('вверх-вниз — по колонке по кругу', () => {
    expect(moveOptionFocus(two, { col: 0, row: 1 }, 'ArrowDown')).toEqual({ col: 0, row: 2 });
    expect(moveOptionFocus(two, { col: 0, row: 3 }, 'ArrowDown')).toEqual({ col: 0, row: 0 });
    expect(moveOptionFocus(two, { col: 1, row: 0 }, 'ArrowUp')).toEqual({ col: 1, row: 4 });
  });

  it('Home/End — к краям своей колонки', () => {
    expect(moveOptionFocus(two, { col: 1, row: 2 }, 'Home')).toEqual({ col: 1, row: 0 });
    expect(moveOptionFocus(two, { col: 0, row: 0 }, 'End')).toEqual({ col: 0, row: 3 });
  });

  it('влево-вправо — в соседнюю колонку на её выбранный пункт', () => {
    expect(moveOptionFocus(two, { col: 0, row: 0 }, 'ArrowRight')).toEqual({ col: 1, row: 3 });
    expect(moveOptionFocus(two, { col: 1, row: 4 }, 'ArrowLeft')).toEqual({ col: 0, row: 1 });
  });

  it('в колонке нет выбранного — на ту же строку, в пределах колонки', () => {
    const noSel = [
      { count: 6, selected: 1 },
      { count: 3, selected: -1 },
    ];
    expect(moveOptionFocus(noSel, { col: 0, row: 1 }, 'ArrowRight')).toEqual({ col: 1, row: 1 });
    expect(moveOptionFocus(noSel, { col: 0, row: 5 }, 'ArrowRight')).toEqual({ col: 1, row: 2 });
  });

  it('за крайние колонки не уходит: событие не трогаем', () => {
    expect(moveOptionFocus(two, { col: 0, row: 1 }, 'ArrowLeft')).toBeNull();
    expect(moveOptionFocus(two, { col: 1, row: 1 }, 'ArrowRight')).toBeNull();
  });

  it('одна колонка — как прежнее меню: влево-вправо ничего не делают', () => {
    expect(moveOptionFocus(one, { col: 0, row: 2 }, 'ArrowLeft')).toBeNull();
    expect(moveOptionFocus(one, { col: 0, row: 2 }, 'ArrowRight')).toBeNull();
    expect(moveOptionFocus(one, { col: 0, row: 4 }, 'ArrowDown')).toEqual({ col: 0, row: 0 });
  });

  it('фокус не на пункте — вниз к первому, вверх к последнему', () => {
    expect(moveOptionFocus(one, { col: 0, row: -1 }, 'ArrowDown')).toEqual({ col: 0, row: 0 });
    expect(moveOptionFocus(one, { col: 0, row: -1 }, 'ArrowUp')).toEqual({ col: 0, row: 4 });
  });

  it('чужие клавиши и пустая колонка — null', () => {
    expect(moveOptionFocus(two, { col: 0, row: 1 }, 'Enter')).toBeNull();
    expect(moveOptionFocus(two, { col: 0, row: 1 }, ' ')).toBeNull();
    expect(moveOptionFocus([{ count: 0, selected: -1 }], { col: 0, row: -1 }, 'ArrowDown')).toBeNull();
  });
});
