import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Дизайнерские виды (0.85.0, lib/profession): лидерборд, канбан, 9-Box,
// bento и «Требует внимания» «Команды», перформанс, оценки, портреты,
// самооценка, ИПР, заметки, проекты, план грейдирования, 360-опросы и
// диагностика — берут строго дизайн, даже у владельца. Проверка по коду:
// каждый запрос к людям (и к их оценкам, ячейкам 9-Box, заметкам) в этих
// файлах несёт DESIGN_ONLY. Новый запрос без фильтра — тест упадёт.

const SRC = resolve(__dirname, '../..');
const read = (p: string) => readFileSync(join(SRC, p), 'utf8');

/** Модели, чьи выборки в дизайнерских видах обязаны быть строго про дизайн. */
const MODELS = ['user', 'assessment', 'teamMatrixCell', 'teamMatrixHistory', 'designerNote', 'skillEvidence', 'leadReview'];

const DESIGN_FILES: Record<string, readonly string[]> = {
  // «Команда»: лидерборд, канбан, 9-Box, bento, «Требует внимания»
  'app/admin/users/page.tsx': ['user', 'assessment', 'teamMatrixCell'],
  // 9-Box
  'app/api/team-matrix/route.ts': ['teamMatrixCell'],
  'app/api/team-matrix/[userId]/route.ts': ['user', 'teamMatrixCell', 'teamMatrixHistory'],
  // История 9-Box (07.12.2026) — положение на дату для «Экономики»
  'lib/matrixHistoryDb.ts': ['teamMatrixCell', 'teamMatrixHistory'],
  // Перформанс
  'app/api/performance/leaderboard/route.ts': ['user'],
  'app/api/performance/tasks/route.ts': ['user'],
  // Оценки
  'app/api/assessments/route.ts': ['user', 'assessment'],
  'app/api/assessments/[id]/route.ts': ['assessment'],
  'app/api/assessments/[id]/reopen/route.ts': ['assessment'],
  'app/lead/assess/page.tsx': ['user'],
  'app/lead/assessments/page.tsx': ['assessment'],
  'components/DraftsReminder.tsx': ['assessment'],
  // Портреты, история оценок
  'lib/portrait.ts': ['user'],
  'app/api/users/[id]/history/route.ts': ['user'],
  // Самооценка, подтверждения, ИПР, заметки, проекты, план грейдирования, пароль
  'app/api/users/[id]/self-assessment/route.ts': ['user'],
  'app/api/users/[id]/self-assessment/[skillId]/route.ts': ['user'],
  'app/api/users/[id]/skill-evidence/route.ts': ['user'],
  'app/api/skill-evidence/[id]/route.ts': ['skillEvidence'],
  'app/api/users/[id]/checklists/route.ts': ['user'],
  'app/api/users/[id]/notes/route.ts': ['user', 'designerNote'],
  'app/api/notes/[id]/route.ts': ['designerNote'],
  'app/api/users/[id]/projects/route.ts': ['user'],
  'app/api/users/[id]/grading-date/route.ts': ['user'],
  'app/api/users/[id]/password/route.ts': ['user'],
  // 360-опросы
  'app/api/lead-reviews/route.ts': ['user'],
  'app/admin/lead-reviews/page.tsx': ['user'],
  'app/admin/lead-reviews/new/page.tsx': ['user'],
  'app/admin/lead-reviews/[id]/page.tsx': ['leadReview'],
  // Диагностика грейдов
  'app/api/admin/diag-user/[id]/route.ts': ['user'],
  'app/api/admin/diag-leaderboard/route.ts': ['user'],
};

/**
 * Вызовы prisma.<model>.<op>(…) в тексте: аргумент — до парной скобки.
 * Только чтение и удаление по условию — create/update идут по уже
 * проверенному id.
 */
function calls(src: string, model: string): string[] {
  const re = new RegExp(`prisma\\.${model}\\.(findMany|findFirst|findUnique|findUniqueOrThrow|count|groupBy|deleteMany)\\(`, 'g');
  const out: string[] = [];
  for (let m = re.exec(src); m; m = re.exec(src)) {
    let depth = 1;
    let i = m.index + m[0].length;
    for (; i < src.length && depth > 0; i++) {
      if (src[i] === '(') depth++;
      else if (src[i] === ')') depth--;
    }
    out.push(src.slice(m.index, i));
  }
  return out;
}

// Выборки, где фильтр не нужен: запрос по уже проверенному id (тот же
// человек, что строкой выше прошёл DESIGN_ONLY) — помечены здесь явно.
const ALLOWED = [
  // grading-date: ответ — план того же человека после записи
  /findUniqueOrThrow\(\{ where: \{ id: userId \}, select: planSelect \}\)/,
  // оценки: черновик/последняя опубликованная того же дизайнера (designerId уже проверен)
  /where: \{ designerId(, cycle)?, status: /,
  /where: \{ designerId: ref\.designerId, status: /,
  /where: \{ id: allPublished\[0\]\.id \}/,
  /where: assessmentId \? \{ \.\.\.published, id: assessmentId \} : published/,
  /where: published,/,
  /where: \{ id: assessmentId \},\s*select: \{ leadComment: true \}/,
  // группировки и выборки по оценкам без людей — только для счётчиков статусов
  /prisma\.assessment\.groupBy\(\{\s*by: \['status'\]/,
  /prisma\.assessment\.findMany\(\{\s*select: \{ designerId: true, status: true, effectiveGrade: true \}/,
  /where: \{ designerId: userId \}/,
  // 360-опрос: все опросы того же человека (опрос уже прошёл DESIGN_ONLY)
  /where: \{ targetUserId: review\.targetUserId \}/,
];

describe('дизайнерские виды берут строго дизайн', () => {
  for (const [file, models] of Object.entries(DESIGN_FILES)) {
    it(file, () => {
      const src = read(file);
      let checked = 0;
      for (const model of models) {
        const found = calls(src, model);
        expect(found.length, `${file}: нет запросов к ${model} — список устарел`).toBeGreaterThan(0);
        for (const call of found) {
          checked++;
          if (/DESIGN_ONLY/.test(call)) continue;
          if (ALLOWED.some((re) => re.test(call))) continue;
          // «Команда»: список людей не из дизайна — только владельцу, отдельной вкладкой
          if (file === 'app/admin/users/page.tsx' && /OTHER_ROW_SELECT/.test(call)) continue;
          throw new Error(`${file}: запрос без DESIGN_ONLY:\n${call.slice(0, 400)}`);
        }
      }
      expect(checked).toBeGreaterThan(0);
    });
  }

  it('список людей не из дизайна на «Команде» — только владельцу', () => {
    const src = read('app/admin/users/page.tsx');
    // Выборка others — под pv.seesAllProfessions, иначе пустой список
    expect(src).toMatch(/pv\.seesAllProfessions\s*\?\s*prisma\.user\.findMany\(\{\s*where: \{ profession: \{ in: \[\.\.\.OTHER_PROFESSIONS\] \} \}/);
    // В клиент — только если владелец
    expect(src).toMatch(/if \(pv\.seesAllProfessions\) \{\s*const others = await othersP;/);
  });

  it('все модели из списка проверены хотя бы где-то', () => {
    const used = new Set(Object.values(DESIGN_FILES).flat());
    for (const m of MODELS) expect(used.has(m), m).toBe(true);
  });
});
