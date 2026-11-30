'use client';

// Поп-ап человека не из дизайна (0.85.0, lib/profession) — урезанный 360.
// Видит только владелец. Каркас — общий с поп-апом 360 (components/PersonPopup):
//   • шапка: аватар, имя, почта; чипы — уровень, должность, отдел;
//   • «Уровень» — шесть ступеней шкалы дизайнеров (GRADE_CODES), выбор
//     сохраняется сразу (PUT /api/users/[id]/level, пишется в «Действия»);
//   • «Команда» — даты найма и увольнения, статус ухода;
//   • «Зарплата» — тот же SalaryBlock, что у дизайнера: ставка, история
//     пересмотров, плановый пересмотр и премии из меню «⋯»;
//   • меню «⋯» — пересмотр, премия, деактивация.
// Без «Провести оценку», самооценки, пароля, плана грейдирования, портрета
// и всего про грейды.

import { useEffect, useState } from 'react';
import NeutralChip from '@/components/Chip';
import Segmented from '@/components/Segmented';
import SalaryBlock, { useCompensation } from '@/components/SalaryBlock';
import PersonPopup, {
  MENU_ITEM,
  MENU_ITEM_ARMED,
  MENU_ITEM_DANGER,
  PopupMenuPanel,
  PopupMenuTrigger,
  PopupRow,
  PopupSection,
  SectionDivider,
  useArmed,
  usePopupMenu,
} from '@/components/PersonPopup';
import { CoinsIcon } from '@/components/icons';
import type { PlannedRaiseRow } from '@/components/PlannedRaiseBadge';
import { isCommentsLayerOpen } from '@/lib/commentsLayer';
import { formatDateShort as formatDate } from '@/lib/dates';
import { DISMISSAL_TYPE_LABELS, isDismissalType } from '@/lib/dismissal';
import { MANUAL_GRADE_CODES, PROFESSION_LABELS, manualGradeLabel } from '@/lib/profession';
import type { ProfessionRow } from '@/lib/professionTeam';
import { formatTenureShort } from '@/lib/tenure';
import { GRADE_NAMES } from '@/lib/types';

const LEVEL_OPTIONS = MANUAL_GRADE_CODES.map((code) => ({ value: code, label: GRADE_NAMES[code] }));

export default function ProfessionCard({
  person,
  onClose,
  onChange,
}: {
  person: ProfessionRow;
  onClose: () => void;
  /** Строка поменялась (уровень, пересмотр, деактивация) — в список и в поп-ап. */
  onChange: (id: number, patch: Partial<ProfessionRow>) => void;
}) {
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape' || e.defaultPrevented || isCommentsLayerOpen()) return;
      onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // ── Уровень вручную: сохраняется сразу, при ошибке — назад ─────────────
  const [levelSaving, setLevelSaving] = useState(false);
  const [levelError, setLevelError] = useState<string | null>(null);
  useEffect(() => setLevelError(null), [person.id]);
  async function saveLevel(level: string) {
    const prev = person.manualGrade;
    setLevelError(null);
    setLevelSaving(true);
    onChange(person.id, { manualGrade: level });
    try {
      const res = await fetch(`/api/users/${person.id}/level`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ level }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(typeof j.error === 'string' ? j.error : 'Не удалось сохранить уровень');
      onChange(person.id, { manualGrade: j.manualGrade ?? level });
    } catch (e) {
      onChange(person.id, { manualGrade: prev });
      setLevelError(e instanceof Error ? e.message : 'Не удалось сохранить уровень');
    } finally {
      setLevelSaving(false);
    }
  }

  // ── Зарплата: данные грузит поп-ап и отдаёт блоку (как у 360) ─────────
  const comp = useCompensation(person.id);
  const [planSignal, setPlanSignal] = useState(0);
  const [bonusSignal, setBonusSignal] = useState(0);
  const [bonusReady, setBonusReady] = useState(false);
  const menu = usePopupMenu();
  const deactivateArm = useArmed();

  const canPlan = person.active;
  const hasPlan = !!person.plannedRaise;
  const canAddBonus = canPlan && bonusReady;
  const canDeactivate = person.active;

  function startPlan() {
    menu.setOpen(false);
    setPlanSignal((n) => n + 1);
  }
  async function clearPlan() {
    menu.setOpen(false);
    const res = await fetch(`/api/users/${person.id}/planned-raise`, { method: 'DELETE' });
    if (!res.ok) return;
    onChange(person.id, { plannedRaise: null });
    await comp.reload();
  }
  function startBonus() {
    menu.setOpen(false);
    setBonusSignal((n) => n + 1);
  }
  async function handleDeactivate() {
    const res = await fetch(`/api/users/${person.id}`, { method: 'DELETE' });
    const j = await res.json().catch(() => ({}));
    deactivateArm.disarm();
    if (!res.ok) {
      alert(`Не удалось деактивировать: ${j.error ?? res.statusText}`);
      return;
    }
    // Дату увольнения сервер ставит сам — показываем сразу
    onChange(person.id, {
      active: false,
      plannedRaise: null,
      ...(typeof j.dismissedAt === 'string' ? { dismissedAt: j.dismissedAt } : {}),
    });
  }

  const dismissedAt = !person.active ? person.dismissedAt ?? null : null;
  const tenure = formatTenureShort(person.hiredAt, dismissedAt);
  const level = manualGradeLabel(person.manualGrade);
  const showStatus = !person.active && (isDismissalType(person.dismissalType) || !!person.dismissalReason);
  const hasTeam = !!person.hiredAt || !person.active;
  const menuOnlySalary = canPlan && !canDeactivate;

  return (
    <PersonPopup
      anchor="popup-profession"
      contextLabel={`Поп-ап: ${person.fullName}`}
      name={person.fullName}
      email={person.email}
      avatarUrl={person.avatarUrl}
      onClose={onClose}
      chips={
        <>
          {/* Ряд 1: уровень · должность (или профессия) · отдел */}
          <div className="flex items-center justify-center gap-1 mt-4 flex-wrap">
            {level && <span className="chip h-6 bg-ink text-snow">{level}</span>}
            <NeutralChip size="md" className="h-6">
              {person.specialty ?? PROFESSION_LABELS[person.profession]}
            </NeutralChip>
            {person.department && (
              <NeutralChip size="md" className="h-6">
                {person.department}
              </NeutralChip>
            )}
          </div>
          {(person.employmentType === 'hourly' || !person.active) && (
            <div className="flex items-center justify-center gap-1 mt-1.5 flex-wrap">
              {person.employmentType === 'hourly' && (
                <span className="chip-gold h-6 inline-flex items-center gap-1">
                  <CoinsIcon className="w-3 h-3 text-gold" />
                  Почасовщик
                </span>
              )}
              {!person.active && <span className="chip-danger h-6">Неактивен</span>}
            </div>
          )}
        </>
      }
      actions={
        canPlan || canDeactivate ? (
          <PopupMenuTrigger menu={menu} className={menuOnlySalary ? 'salary-sensitive' : ''} />
        ) : null
      }
      menu={
        <PopupMenuPanel menu={menu}>
          {canPlan && (
            <button type="button" onClick={startPlan} className={`salary-sensitive ${MENU_ITEM}`}>
              {hasPlan ? 'Изменить пересмотр' : 'Запланировать пересмотр'}
            </button>
          )}
          {canPlan && hasPlan && (
            <button type="button" onClick={clearPlan} className={`salary-sensitive ${MENU_ITEM}`}>
              Снять пересмотр
            </button>
          )}
          {canAddBonus && (
            <button type="button" onClick={startBonus} className={`salary-sensitive ${MENU_ITEM}`}>
              Добавить премию
            </button>
          )}
          {canDeactivate &&
            (!deactivateArm.armed ? (
              <button type="button" onClick={deactivateArm.arm} className={MENU_ITEM_DANGER}>
                Деактивировать
              </button>
            ) : (
              <button type="button" onClick={handleDeactivate} className={MENU_ITEM_ARMED}>
                Точно деактивировать?
              </button>
            ))}
        </PopupMenuPanel>
      }
    >
      {/* Уровень — шкала дизайнеров, вручную. Выбор сохраняется сразу */}
      <PopupSection title="Уровень" anchor="popup-profession-level">
        <Segmented
          size="compact"
          label="Уровень"
          value={person.manualGrade ?? ''}
          onChange={(v) => {
            if (!levelSaving) void saveLevel(v);
          }}
          options={LEVEL_OPTIONS}
          // Шесть ступеней в колонку поп-апа: ширина по подписи, без переноса
          // «Пре-мидл», свободное место — поровну между ступенями
          className="w-full justify-between"
          itemClassName="!px-[9px] whitespace-nowrap"
        />
        {levelError ? (
          <p className="text-xs text-blaze">{levelError}</p>
        ) : (
          !person.manualGrade && <p className="text-xs text-ash">Уровень не задан — выберите ступень</p>
        )}
      </PopupSection>

      {hasTeam && (
        <>
          <SectionDivider />
          <PopupSection title="Команда" anchor="popup-profession-team">
            {person.hiredAt && (
              <PopupRow label="Дата найма">
                {formatDate(person.hiredAt)}
                {tenure && <span className="text-stone"> · {tenure}</span>}
              </PopupRow>
            )}
            {!person.active && (
              <PopupRow label="Дата увольнения">
                {dismissedAt ? formatDate(dismissedAt) : <span className="text-ash">Не указана</span>}
              </PopupRow>
            )}
            {showStatus && (
              <div className="flex items-baseline gap-3">
                <span className="text-stone shrink-0">Статус</span>
                <span className="ml-auto text-right min-w-0 break-words">
                  {isDismissalType(person.dismissalType) && (
                    <span className="text-ink">{DISMISSAL_TYPE_LABELS[person.dismissalType]}</span>
                  )}
                  {person.dismissalReason && (
                    <span
                      className={
                        isDismissalType(person.dismissalType) ? 'block text-xs text-stone mt-0.5' : 'text-ink'
                      }
                    >
                      {person.dismissalReason}
                    </span>
                  )}
                </span>
              </div>
            )}
          </PopupSection>
        </>
      )}

      {/* Зарплата — как у дизайнера; глаз в шапке прячет секцию с её линией */}
      <div className="salary-sensitive">
        <SectionDivider />
        <PopupSection title="Зарплата" anchor="popup-profession-salary">
          <SalaryBlock
            userId={person.id}
            variant="popup"
            source={comp}
            label={person.active ? 'Ставка' : 'Последняя ставка'}
            inactive={!person.active}
            editSignal={planSignal}
            bonusSignal={bonusSignal}
            onPlannedChange={(p: PlannedRaiseRow | null) => onChange(person.id, { plannedRaise: p })}
            onBonusReadyChange={setBonusReady}
          />
        </PopupSection>
      </div>
    </PersonPopup>
  );
}
