'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import Avatar from '@/components/Avatar';
import { InlineConfirm } from '@/components/ConfirmDialog';
import { EditIcon, CloseIcon, PlusIcon } from '@/components/icons';
import { formatDateShort, todayLocalIso } from '@/lib/dates';
import { openYandexCalendarOnChange, shouldOpenYandexCalendar } from '@/lib/yandexCalendar';
import { canSetGradingDate } from '@/lib/gradingPlan';
import { canSetEmploymentType, isNonGradingBuild } from '@/lib/employment';
import { isFromCommentsLayer } from '@/lib/commentsLayer';
import { roleLabel } from '@/lib/roleTone';
import { GRADE_CODES, GRADE_NAMES } from '@/lib/types';
import {
  canChangeLead,
  canDeactivateUser,
  canDeleteUser,
  canEditOwnProfile,
  canEditUser,
  canIssuePassword,
} from '@/lib/permissions';
import PasswordReset from '@/components/PasswordReset';
import {
  DISMISSAL_TYPES,
  DISMISSAL_TYPE_LABELS,
  canEditDismissal,
  showsDismissal,
} from '@/lib/dismissal';
import {
  checkBreaks,
  lastReturnedAt,
  sameBreaks,
  type EmploymentBreak,
} from '@/lib/employmentBreaks';

type Build = { id: number; code: string; name: string };
type Lead = { id: number; fullName: string };
type Note = {
  id: number;
  text: string;
  createdAt: string;
  authorId: number;
  author: { fullName: string };
};

type UserData = {
  id: number;
  email: string;
  fullName: string;
  role: string;
  /** Профессия (lib/profession): ответ API несёт её в каждой строке. */
  profession: string;
  buildId: number | null;
  build: Build | null;
  department: string | null;
  leadId: number | null;
  lead: Lead | null;
  stardizId: number | null;
  stardiz: Lead | null;
  hiredAt: string | null;
  active: boolean;
  gradeFloor: string | null;
  gradeFloorReason: string | null;
  /** Ссылка /api/avatar из строки списка (не data URL). */
  avatarUrl?: string | null;
  // Phase 23.2 — план грейдирования
  nextGradingAt?: string | null;
  nextGradingSetBy?: { id: number; fullName: string } | null;
  /** Phase 23.4 — 'hourly' для почасовщика. */
  employmentType?: string;
  /** Phase 23.4 — увольнение. Тип и причина приходят только админу. */
  dismissedAt?: string | null;
  dismissalType?: string | null;
  dismissalReason?: string | null;
  /** 0.87.0 — перерывы в работе. Даты приходят только админу и лиду. */
  employmentBreaks?: EmploymentBreak[];
};

/** Строка перерыва в форме: key — для списка, даты — как в input[type=date]. */
type BreakRow = { key: number; leftAt: string; returnedAt: string };

/**
 * Читает файл, обрезает до квадрата (центр), масштабирует до 256×256
 * и возвращает data URL JPEG. Это держит размер в БД ~10–25 KB.
 */
async function fileToResizedDataUrl(file: File, max = 256): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const minSide = Math.min(img.width, img.height);
        const sx = (img.width - minSide) / 2;
        const sy = (img.height - minSide) / 2;
        const canvas = document.createElement('canvas');
        canvas.width = max;
        canvas.height = max;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas не поддерживается'));
          return;
        }
        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, max, max);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = () => reject(new Error('Не удалось прочитать изображение'));
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

const GRADE_OPTIONS = [
  { value: '', label: 'Не задан' },
  ...GRADE_CODES.map((code) => ({ value: code, label: GRADE_NAMES[code] })),
];
const GRADE_ORDER: readonly string[] = GRADE_CODES;

const DEPARTMENTS = ['Инхаус', 'Криэйт', 'Импрув'];

export default function UserModal({
  user,
  isNew,
  builds,
  leads,
  stardizes,
  meRole,
  meId,
  manageAdmins,
  onClose,
  onSaved,
  onDeleted,
}: {
  user: UserData | null;
  isNew: boolean;
  builds: Build[];
  leads: Lead[];
  stardizes: Lead[];
  meRole: string;
  /** id текущего пользователя — нужен для проверки прав «свой подопечный»
   *  у lead/stardiz (выдача паролей). */
  meId: number | null;
  /** Правит аккаунты других админов (lib/permissions). */
  manageAdmins?: boolean;
  onClose: () => void;
  onSaved: (u: UserData) => void;
  onDeleted: (id: number) => void;
}) {
  const isAdmin = meRole === 'admin';
  // Увольнение (дата, тип, причина) правит только админ — см. lib/dismissal
  const canDismiss = canEditDismissal({ role: meRole });
  // Кто может выдать пароль этому пользователю — тот же хелпер, что
  // проверяет /api/users/[id]/password: админ всем, кроме других админов
  // (себе — можно), лид — своим дизайнерам и стардизам, стардиз — своим
  // дизайнерам (lib/permissions).
  const canManagePassword =
    !isNew && !!user && canIssuePassword(meId !== null ? { id: meId, role: meRole } : null, user);
  // Дата грейдирования при открытии — с ней сравниваем при сохранении:
  // поставили или сменили — открываем Я.Календарь
  const initialNextGradingAt = user?.nextGradingAt ? user.nextGradingAt.split('T')[0] : '';
  const [form, setForm] = useState({
    fullName: user?.fullName ?? '',
    email: user?.email ?? '',
    role: user?.role ?? 'designer',
    buildId: user?.buildId ?? null as number | null,
    department: user?.department ?? '',
    leadId: user?.leadId ?? null as number | null,
    stardizId: user?.stardizId ?? null as number | null,
    hiredAt: user?.hiredAt ? user.hiredAt.split('T')[0] : '',
    active: user?.active ?? true,
    gradeFloor: user?.gradeFloor ?? '',
    gradeFloorReason: user?.gradeFloorReason ?? '',
    nextGradingAt: initialNextGradingAt,
    employmentType: user?.employmentType ?? 'staff',
    dismissedAt: user?.dismissedAt ? user.dismissedAt.split('T')[0] : '',
    dismissalType: user?.dismissalType ?? '',
    dismissalReason: user?.dismissalReason ?? '',
  });
  // Почасовщиком бывает только дизайнер: сменили роль — формат штатный,
  // что бы ни осталось в форме (сервер делает так же).
  const employmentType = form.role === 'designer' ? form.employmentType : 'staff';
  // Билд — у дизайнера и стардиза; лиду и админу он не нужен
  const hasBuild = form.role === 'designer' || form.role === 'stardiz';
  // Билд без грейдов («Коммуникации») — даты грейдирования у него нет
  const nonGradingBuild =
    hasBuild && isNonGradingBuild({ build: builds.find((b) => b.id === form.buildId) ?? null });
  const me = meId !== null ? { id: meId, role: meRole, manageAdmins } : null;
  // Phase 23.2 — поле «Ближайшее грейдирование». Только у тех, кто
  // грейдируется (не почасовщик и не билд без грейдов), и только тем, у кого
  // есть на это права (админ всем, лид/стардиз своим подопечным). По нему же
  // решаем, открывать ли Я.Календарь при сохранении.
  const showGradingDate =
    !!user &&
    (user.role === 'designer' || user.role === 'stardiz') &&
    employmentType !== 'hourly' &&
    !nonGradingBuild &&
    canSetGradingDate({ id: meId ?? -1, role: meRole }, {
      id: user.id,
      leadId: form.leadId,
      stardizId: form.stardizId,
    });
  // Лид правит только своих и может отдать человека другому лиду, но не
  // снять лида вовсе — пункт «Не назначен» ему недоступен (lib/permissions).
  const canUnsetLead = isNew || !user || canChangeLead(me, user, null);
  // Лид отдаёт своего человека — предупреждаем, что доступ пропадёт
  const handingOff =
    meRole === 'lead' && !!user && user.leadId === meId && form.leadId !== user.leadId;
  const canDeactivate = !isNew && !!user && canDeactivateUser(me, user);
  const canHardDelete = !isNew && !!user && canDeleteUser(me, user);
  // Лид в своей карточке: правит только имя и аватар (lib/permissions →
  // canEditOwnProfile), остальные поля видны, но заблокированы. Сервер
  // проверяет то же самое.
  const profileOnly =
    !isNew && !!user && !canEditUser(me, user) && canEditOwnProfile(me, user);
  const lockedCls = profileOnly ? 'disabled:opacity-50 disabled:cursor-not-allowed' : '';

  // Дата увольнения подставлена автоматически при выключении «Активен».
  // Если админ передумал и включил обратно — возвращаем прежнее значение,
  // чтобы не сохранить активному человеку случайную дату. Введённое руками
  // не трогаем. null — подстановки не было.
  const [dismissalAutoFilled, setDismissalAutoFilled] = useState<string | null>(null);

  // 0.87.0 — перерывы в работе (lib/employmentBreaks): уходил и вернулся,
  // стаж — без них. Как увольнение — только админу; у новой карточки нет.
  // Даты строки — только у админа и лида: нет списка — секции нет, иначе
  // сохранение стёрло бы перерывы, которых форма не видела.
  const showBreaks = canDismiss && !isNew && Array.isArray(user?.employmentBreaks);
  const initialBreaks = user?.employmentBreaks ?? [];
  const breakKey = useRef(0);
  const [breaks, setBreaks] = useState<BreakRow[]>(() =>
    initialBreaks.map((b) => ({ key: breakKey.current++, leftAt: b.leftAt, returnedAt: b.returnedAt })),
  );
  // Пустую строку («Добавить» без дат) не считаем — половинку проверит checkBreaks
  const filledBreaks = breaks.filter((b) => b.leftAt || b.returnedAt);
  const breaksDirty =
    filledBreaks.some((b) => !b.leftAt || !b.returnedAt) || !sameBreaks(initialBreaks, filledBreaks);
  // Ошибка проверки перерывов — под ними, а не вверху формы: правят их внизу
  const [breaksError, setBreaksError] = useState('');
  function editBreaks(next: (prev: BreakRow[]) => BreakRow[]) {
    setBreaks(next);
    setBreaksError('');
    setError('');
  }
  const addBreak = () => editBreaks((prev) => [...prev, { key: breakKey.current++, leftAt: '', returnedAt: '' }]);
  const setBreak = (key: number, field: 'leftAt' | 'returnedAt', value: string) =>
    editBreaks((prev) => prev.map((b) => (b.key === key ? { ...b, [field]: value } : b)));
  const removeBreak = (key: number) => editBreaks((prev) => prev.filter((b) => b.key !== key));

  const [floorEnabled, setFloorEnabled] = useState(!!user?.gradeFloor);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // В строке — ссылка /api/avatar. Серверу шлём аватар, только если его
  // сменили (data URL) или удалили (null): ссылку сервер бы и не сохранил.
  const initialAvatarUrl = user?.avatarUrl ?? null;
  const [avatarUrl, setAvatarUrl] = useState<string | null>(initialAvatarUrl);
  const avatarChanged = avatarUrl !== initialAvatarUrl;
  const [avatarBusy, setAvatarBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  async function handleAvatarPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      alert('Можно загружать только изображения');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      alert('Слишком большой файл (>10 MB)');
      return;
    }
    setAvatarBusy(true);
    try {
      const dataUrl = await fileToResizedDataUrl(file);
      setAvatarUrl(dataUrl);
    } catch (err) {
      alert(`Не удалось обработать: ${(err as Error).message}`);
    } finally {
      setAvatarBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  function handleAvatarRemove() {
    setAvatarUrl(null);
  }
  const [notes, setNotes] = useState<Note[]>([]);
  const [newNote, setNewNote] = useState('');
  const [confirmLower, setConfirmLower] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const loadNotes = useCallback(async () => {
    // Заметки о себе лиду не показываем — они для тех, кто ведёт человека
    if (!user?.id || profileOnly) return;
    const res = await fetch(`/api/users/${user.id}/notes`);
    if (res.ok) setNotes(await res.json());
  }, [user?.id, profileOnly]);

  useEffect(() => {
    loadNotes();
  }, [loadNotes]);

  function set<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
    setError('');
  }

  function toggleActive() {
    const nextActive = !form.active;
    // Дата увольнения раньше последнего возвращения — от ухода перед
    // перерывом, старая: подставляем сегодняшнюю, как сервер (lib/userUpdate)
    const returned = showBreaks ? lastReturnedAt(filledBreaks) : null;
    const staleDismissal = !!form.dismissedAt && !!returned && form.dismissedAt < returned;
    if (!nextActive && canDismiss && (!form.dismissedAt || staleDismissal)) {
      setDismissalAutoFilled(form.dismissedAt);
      setForm((prev) => ({ ...prev, active: false, dismissedAt: todayLocalIso() }));
    } else if (nextActive && dismissalAutoFilled !== null) {
      setForm((prev) => ({ ...prev, active: true, dismissedAt: dismissalAutoFilled }));
      setDismissalAutoFilled(null);
    } else {
      setForm((prev) => ({ ...prev, active: nextActive }));
    }
    setError('');
  }

  function isLoweringFloor(): boolean {
    if (!user?.gradeFloor || !form.gradeFloor) return false;
    const beforeIdx = GRADE_ORDER.indexOf(user.gradeFloor);
    const afterIdx = GRADE_ORDER.indexOf(form.gradeFloor);
    return afterIdx < beforeIdx;
  }

  async function handleSave() {
    if (!form.fullName.trim() || !form.email.trim()) {
      setError('Заполни имя и email');
      return;
    }

    // Перерывы — тем же правилом, что сервер (lib/employmentBreaks), с
    // датами карточки после правки. Не меняли — не шлём и не проверяем
    if (showBreaks && breaksDirty && !profileOnly) {
      const r = checkBreaks(filledBreaks, {
        hiredAt: form.hiredAt || null,
        active: form.active,
        dismissedAt: form.dismissedAt || null,
        today: todayLocalIso(),
      });
      if ('error' in r) {
        setBreaksError(r.error);
        return;
      }
    }

    if (isLoweringFloor() && !confirmLower) {
      setConfirmLower(true);
      return;
    }

    // Дату грейдирования поставили или сменили в поле — открываем
    // Я.Календарь, чтобы создать встречу. Условия — как у поля и у payload
    // ниже (дата уходит только у дизайнера и стардиза). Синхронно, до
    // запроса: после await браузер заблокировал бы вкладку как всплывающее
    // окно.
    if (showGradingDate && !profileOnly && (form.role === 'designer' || form.role === 'stardiz')) {
      openYandexCalendarOnChange(initialNextGradingAt, form.nextGradingAt);
    }

    setSaving(true);
    setError('');

    const avatarPart = avatarChanged ? { avatarUrl } : {};
    const payload = profileOnly
      ? { fullName: form.fullName.trim(), ...avatarPart }
      : {
          fullName: form.fullName.trim(),
          email: form.email.trim(),
          role: form.role,
          buildId: hasBuild ? form.buildId : null,
          department: form.department || null,
          // Лид может быть и у дизайнера, и у стардиза (стардизы тоже грейдируются).
          leadId:
            form.role === 'designer' || form.role === 'stardiz' ? form.leadId : null,
          stardizId: form.role === 'designer' ? form.stardizId : null,
          hiredAt: form.hiredAt || null,
          active: form.active,
          gradeFloor: floorEnabled && form.gradeFloor ? form.gradeFloor : null,
          gradeFloorReason:
            floorEnabled && form.gradeFloor ? form.gradeFloorReason || null : null,
          ...avatarPart,
          // Дату грейдирования отправляем только для грейдируемых ролей. Если поле
          // не показывали, значение равно исходному — сервер увидит «не менялось»
          // и не будет проверять права (см. api/users/[id]).
          ...(form.role === 'designer' || form.role === 'stardiz'
            ? { nextGradingAt: form.nextGradingAt || null }
            : {}),
          // Формат занятости: у дизайнера — из формы (не меняли — значение равно
          // исходному, и сервер права не проверяет), у остальных — всегда штатный.
          employmentType,
          // Увольнение — только от админа: лиду сервер ответит 403 на само
          // присутствие полей. Скрытые поля шлём как есть — значения не теряются,
          // если человек снова стал активным.
          ...(canDismiss
            ? {
                dismissedAt: form.dismissedAt || null,
                dismissalType: form.dismissalType || null,
                dismissalReason: form.dismissalReason.trim() || null,
              }
            : {}),
          // Перерывы — списком целиком и только если поменялись (только админ)
          ...(showBreaks && breaksDirty
            ? { employmentBreaks: filledBreaks.map(({ leftAt, returnedAt }) => ({ leftAt, returnedAt })) }
            : {}),
        };

    const url = isNew ? '/api/users' : `/api/users/${user!.id}`;
    const method = isNew ? 'POST' : 'PATCH';

    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const data = await res.json().catch(() => null);
      setError(data?.error ?? `Ошибка ${res.status}`);
      setSaving(false);
      return;
    }

    const saved = await res.json();
    onSaved(saved);
    setSaving(false);
    setConfirmLower(false);
  }

  async function handleDelete() {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    const res = await fetch(`/api/users/${user!.id}`, { method: 'DELETE' });
    if (res.ok) {
      onDeleted(user!.id);
    }
  }

  const [confirmHard, setConfirmHard] = useState(false);
  const [hardBusy, setHardBusy] = useState(false);
  const [reassignTo, setReassignTo] = useState<number | ''>('');

  const isLeadOrStardiz = user?.role === 'lead' || user?.role === 'stardiz';
  // Список других активных лидов/стардизов для переноса.
  const reassignTargets = leads.filter((l) => l.id !== user?.id);

  async function handleHardDelete() {
    if (!confirmHard) {
      setConfirmHard(true);
      return;
    }
    if (isLeadOrStardiz && !reassignTo) {
      alert('Выбери, на кого перенести подопечных, заметки и оценки');
      return;
    }
    setHardBusy(true);
    const qs = isLeadOrStardiz ? `&reassignTo=${reassignTo}` : '';
    const res = await fetch(`/api/users/${user!.id}?hard=true${qs}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      onDeleted(user!.id);
    } else {
      const j = await res.json().catch(() => ({}));
      alert(j.message ?? j.error ?? 'Не получилось удалить навсегда');
      setHardBusy(false);
    }
  }

  async function handleDeleteNote(noteId: number) {
    const res = await fetch(`/api/notes/${noteId}`, { method: 'DELETE' });
    if (res.ok) {
      setNotes((prev) => prev.filter((n) => n.id !== noteId));
    } else {
      const j = await res.json().catch(() => ({}));
      alert(`Не удалилось: ${j.error ?? res.statusText}`);
    }
  }

  async function handleAddNote() {
    if (!newNote.trim() || !user?.id) return;
    const res = await fetch(`/api/users/${user.id}/notes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: newNote.trim() }),
    });
    if (res.ok) {
      const note = await res.json();
      setNotes((prev) => [note, ...prev]);
      setNewNote('');
    }
  }

  const roleTitle = roleLabel(form.role);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-10 pb-10">
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-[2px]"
        onClick={(e) => {
          if (!isFromCommentsLayer(e.nativeEvent)) onClose();
        }}
      />
      <div
        data-comment-anchor="user-modal"
        className="relative w-full max-w-2xl overflow-y-auto max-h-[calc(100vh-80px)] bg-snow rounded-modal shadow-soft-lg"
      >
        {/* Header */}
        <div className="sticky top-0 px-7 py-4 flex items-center gap-4 rounded-t-modal border-b border-cloud z-10 bg-snow/95 backdrop-blur-md">
          {/* Аватар: hover → overlay «Загрузить/Заменить», в углу — X для удаления */}
          <div className="relative group shrink-0">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={avatarBusy}
              aria-label={avatarUrl ? 'Заменить аватар' : 'Загрузить аватар'}
              className="block rounded-pill"
            >
              <Avatar name={form.fullName || '?'} avatarUrl={avatarUrl} size={48} />
              <span
                className="absolute inset-0 rounded-pill bg-ink/60 text-snow flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                aria-hidden
              >
                {avatarBusy ? (
                  <span className="text-xs">…</span>
                ) : (
                  <EditIcon className="w-4 h-4" />
                )}
              </span>
            </button>
            {avatarUrl && (
              <button
                type="button"
                onClick={handleAvatarRemove}
                aria-label="Удалить аватар"
                className="absolute -top-1 -right-1 w-5 h-5 rounded-pill bg-snow border border-cloud text-stone hover:text-blaze hover:border-blaze/40 shadow-soft flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
              >
                <CloseIcon className="w-3 h-3" />
              </button>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleAvatarPick}
              className="hidden"
            />
          </div>

          <div className="min-w-0 flex-1">
            <div className="text-[11px]  text-stone mb-0.5">
              {isNew ? 'Новый пользователь' : roleTitle}
            </div>
            <h2 className="font-display text-xl font-medium tracking-tight truncate">
              {isNew ? 'Новый пользователь' : form.fullName || '—'}
            </h2>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button onClick={onClose} className="btn-ghost btn-sm">
              Отмена
            </button>
            <button onClick={handleSave} disabled={saving} className="btn-accent btn-sm">
              {saving ? 'Сохраняю…' : 'Сохранить'}
            </button>
          </div>
        </div>

        <div className="p-7 space-y-7">
          {error && (
            <div className="bg-blaze/8 border border-blaze/25 rounded-card px-4 py-3 text-sm text-blaze">
              {typeof error === 'string' ? error : JSON.stringify(error)}
            </div>
          )}

          {/* Basic fields */}
          <section>
            <div className="text-xs  text-stone mb-3">
              Основное
            </div>
            {profileOnly && (
              <p className="text-xs text-stone -mt-1.5 mb-3">
                У себя можно поменять имя и аватар — остальное меняет админ
              </p>
            )}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-stone mb-1.5">ФИО</label>
                <input
                  className="input"
                  value={form.fullName}
                  onChange={(e) => set('fullName', e.target.value)}
                />
              </div>
              <div>
                <label className="block text-xs text-stone mb-1.5">Email</label>
                <input
                  className={`input ${lockedCls}`}
                  disabled={profileOnly}
                  value={form.email}
                  onChange={(e) => set('email', e.target.value)}
                />
              </div>
              <div>
                <label className="block text-xs text-stone mb-1.5">Роль</label>
                <select
                  className={`input ${lockedCls}`}
                  disabled={profileOnly}
                  value={form.role}
                  onChange={(e) => set('role', e.target.value)}
                >
                  <option value="designer">Дизайнер</option>
                  <option value="stardiz">Стардиз</option>
                  <option value="lead">Лид</option>
                  {/* Только админ может назначать админов */}
                  {(isAdmin || form.role === 'admin') && (
                    <option value="admin" disabled={!isAdmin}>
                      Админ {!isAdmin && '(только админ может назначить)'}
                    </option>
                  )}
                </select>
              </div>
              {hasBuild && (
                <div>
                  <label className="block text-xs text-stone mb-1.5">Билд</label>
                  <select
                    className={`input ${lockedCls}`}
                    disabled={profileOnly}
                    value={form.buildId ?? ''}
                    onChange={(e) =>
                      set('buildId', e.target.value ? Number(e.target.value) : null)
                    }
                  >
                    <option value="">Не назначен</option>
                    {builds.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label className="block text-xs text-stone mb-1.5">Отдел</label>
                <select
                  className={`input ${lockedCls}`}
                  disabled={profileOnly}
                  value={form.department ?? ''}
                  onChange={(e) => set('department', e.target.value)}
                >
                  <option value="">Не указан</option>
                  {DEPARTMENTS.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                  {/* Прошлый отдел из HR (Lite, Самолет, Ида.Бид — у ушедших,
                      Phase 23.6a): без своего пункта select показал бы
                      «Не указан», хотя отдел записан */}
                  {form.department && !DEPARTMENTS.includes(form.department) && (
                    <option value={form.department}>{form.department}</option>
                  )}
                </select>
              </div>
              {(form.role === 'designer' || form.role === 'stardiz') && (
                <div>
                  <label className="block text-xs text-stone mb-1.5">Лид</label>
                  <select
                    className={`input ${lockedCls}`}
                    disabled={profileOnly}
                    value={form.leadId ?? ''}
                    onChange={(e) =>
                      set('leadId', e.target.value ? Number(e.target.value) : null)
                    }
                  >
                    <option value="" disabled={!canUnsetLead}>
                      Не назначен
                    </option>
                    {leads.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.fullName}
                      </option>
                    ))}
                  </select>
                  {handingOff && (
                    <p className="text-[11px] text-sunset mt-1.5">
                      После сохранения зарплата и оценки этого человека будут вам недоступны
                    </p>
                  )}
                </div>
              )}
              {form.role === 'designer' && (
                <div>
                  <label className="block text-xs text-stone mb-1.5">
                    Стардиз{' '}
                    <span className="text-ash">(дополнительный наставник)</span>
                  </label>
                  <select
                    className={`input ${lockedCls}`}
                    disabled={profileOnly}
                    value={form.stardizId ?? ''}
                    onChange={(e) =>
                      set('stardizId', e.target.value ? Number(e.target.value) : null)
                    }
                  >
                    <option value="">Не назначен</option>
                    {stardizes
                      .filter((s) => s.id !== user?.id)
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.fullName}
                        </option>
                      ))}
                  </select>
                </div>
              )}
              <div>
                <label className="block text-xs text-stone mb-1.5">Дата найма</label>
                <input
                  type="date"
                  className={`input ${lockedCls}`}
                  disabled={profileOnly}
                  value={form.hiredAt}
                  onChange={(e) => set('hiredAt', e.target.value)}
                />
              </div>
              {/* Phase 23.2 — дата грейдирования (условия — в showGradingDate) */}
              {user && showGradingDate && (
                <div>
                  <label className="block text-xs text-stone mb-1.5">
                    Ближайшее грейдирование
                  </label>
                  <input
                    type="date"
                    className="input"
                    value={form.nextGradingAt}
                    onChange={(e) => set('nextGradingAt', e.target.value)}
                  />
                  <p className="text-[11px] text-ash mt-1.5">
                    {/* Дату поставили или сменили — предупреждаем о вкладке
                        календаря, которая откроется по «Сохранить» */}
                    {shouldOpenYandexCalendar(initialNextGradingAt, form.nextGradingAt)
                      ? 'После сохранения откроется Я.Календарь'
                      : user.nextGradingSetBy
                        ? `Поставил ${user.nextGradingSetBy.fullName.split(' ')[0]}`
                        : 'Дизайнер увидит эту дату у себя'}
                  </p>
                </div>
              )}
              <div>
                <label className="block text-xs text-stone mb-1.5">Активен</label>
                <div className="flex items-center gap-3 pt-2.5">
                  <Switch
                    on={form.active}
                    onToggle={toggleActive}
                    label="Активен"
                    disabled={profileOnly}
                  />
                  <span className="text-sm">
                    {form.active ? 'Учётка активна' : 'Деактивирован'}
                  </span>
                </div>
              </div>
              {/* Phase 23.4 — почасовщик: такой же дизайнер, но не
                  грейдируется и не входит в таланты. Ставят админ и лид. */}
              {form.role === 'designer' &&
                canSetEmploymentType(
                  { id: meId ?? -1, role: meRole },
                  { role: form.role, leadId: form.leadId },
                ) && (
                  <div>
                    <label className="block text-xs text-stone mb-1.5">Почасовщик</label>
                    <div className="flex items-center gap-3 pt-2.5">
                      <Switch
                        on={form.employmentType === 'hourly'}
                        onToggle={() =>
                          set(
                            'employmentType',
                            form.employmentType === 'hourly' ? 'staff' : 'hourly',
                          )
                        }
                        label="Почасовщик"
                      />
                      <span className="text-sm">
                        {form.employmentType === 'hourly' ? 'Не грейдируется' : 'Штатный'}
                      </span>
                    </div>
                  </div>
                )}
              {/* Phase 23.4 — увольнение: у деактивированных и почасовщиков,
                  только админу. Реагирует на переключатели выше, с новой строки. */}
              {canDismiss &&
                showsDismissal({ active: form.active, employmentType }) && (
                  <div className="col-span-2 grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs text-stone mb-1.5">Дата увольнения</label>
                      <input
                        type="date"
                        className="input"
                        value={form.dismissedAt}
                        onChange={(e) => {
                          set('dismissedAt', e.target.value);
                          setDismissalAutoFilled(null);
                        }}
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-stone mb-1.5">Статус</label>
                      <select
                        className="input"
                        value={form.dismissalType}
                        onChange={(e) => set('dismissalType', e.target.value)}
                      >
                        <option value="">—</option>
                        {DISMISSAL_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {DISMISSAL_TYPE_LABELS[t]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="col-span-2">
                      <label className="block text-xs text-stone mb-1.5">Причина</label>
                      <input
                        className="input"
                        maxLength={300}
                        placeholder="Коротко: куда ушли или почему"
                        value={form.dismissalReason}
                        onChange={(e) => set('dismissalReason', e.target.value)}
                      />
                    </div>
                  </div>
                )}
            </div>
          </section>

          {/* 0.87.0 — перерывы в работе: уходил и вернулся. Стаж — сумма
              периодов работы. Сохраняются вместе с карточкой */}
          {showBreaks && (
            <section data-comment-anchor="user-modal-breaks">
              <div className="text-xs  text-stone mb-3">
                Перерывы в работе
              </div>
              {breaks.length > 0 && (
                <div className="space-y-2 mb-2">
                  {breaks.map((b, i) => (
                    <div key={b.key} className="grid grid-cols-[1fr_1fr_36px] gap-4 items-end">
                      <div>
                        {i === 0 && (
                          <label htmlFor={`break-left-${b.key}`} className="block text-xs text-stone mb-1.5">
                            Уход
                          </label>
                        )}
                        <input
                          id={`break-left-${b.key}`}
                          type="date"
                          className="input"
                          aria-label={i === 0 ? undefined : 'Уход'}
                          value={b.leftAt}
                          onChange={(e) => setBreak(b.key, 'leftAt', e.target.value)}
                        />
                      </div>
                      <div>
                        {i === 0 && (
                          <label htmlFor={`break-back-${b.key}`} className="block text-xs text-stone mb-1.5">
                            Возвращение
                          </label>
                        )}
                        <input
                          id={`break-back-${b.key}`}
                          type="date"
                          className="input"
                          aria-label={i === 0 ? undefined : 'Возвращение'}
                          value={b.returnedAt}
                          onChange={(e) => setBreak(b.key, 'returnedAt', e.target.value)}
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => removeBreak(b.key)}
                        aria-label="Удалить перерыв"
                        className="w-9 h-9 rounded-pill flex items-center justify-center text-ash
                                   hover:text-blaze hover:bg-blaze/10 transition-colors"
                      >
                        <CloseIcon className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <button type="button" onClick={addBreak} className="btn-ghost btn-sm -ml-3">
                <PlusIcon className="w-3.5 h-3.5" />
                Добавить перерыв
              </button>
              {breaksError && (
                <p role="alert" className="text-xs text-blaze mt-1.5">
                  {breaksError}
                </p>
              )}
              <p className="text-[11px] text-ash mt-1.5">
                Стаж считается без перерывов. Уход — последний рабочий день, возвращение — первый
              </p>
            </section>
          )}

          {/* Grade floor */}
          <section className="bg-canvas border border-cloud rounded-card p-5">
            <div className="flex items-center justify-between mb-3">
              <div>
                <div className="font-medium text-sm">
                  Зафиксированный грейд (grade floor)
                </div>
                <div className="text-xs text-graphite mt-0.5">
                  Используется при переходе со старой системы — чтобы не откатывать
                  уровень
                </div>
              </div>
              <Switch
                on={floorEnabled}
                disabled={profileOnly}
                onToggle={() => {
                  setFloorEnabled(!floorEnabled);
                  if (floorEnabled) {
                    set('gradeFloor', '');
                    set('gradeFloorReason', '');
                  }
                }}
                label="Зафиксированный грейд"
              />
            </div>
            <div className="grid grid-cols-2 gap-3 mt-4">
              <div>
                <label className="block text-xs text-graphite mb-1.5">
                  Минимальный грейд
                </label>
                <select
                  className="input disabled:opacity-50"
                  disabled={!floorEnabled || profileOnly}
                  value={form.gradeFloor}
                  onChange={(e) => set('gradeFloor', e.target.value)}
                >
                  {GRADE_OPTIONS.map((g) => (
                    <option key={g.value} value={g.value}>
                      {g.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-graphite mb-1.5">
                  Обоснование
                </label>
                <input
                  className="input disabled:opacity-50"
                  disabled={!floorEnabled || profileOnly}
                  placeholder="Например: переход со старой системы"
                  value={form.gradeFloorReason}
                  onChange={(e) => set('gradeFloorReason', e.target.value)}
                />
              </div>
            </div>

            {confirmLower && (
              <div className="mt-4 bg-red-50 border border-red-200 rounded-card p-4">
                <div className="text-sm font-medium text-red-800 mb-2">
                  Подтверди понижение grade floor
                </div>
                <div className="text-xs text-red-700 mb-3">
                  Ты понижаешь grade floor с{' '}
                  <strong>
                    {GRADE_OPTIONS.find((g) => g.value === user?.gradeFloor)?.label}
                  </strong>{' '}
                  до{' '}
                  <strong>
                    {GRADE_OPTIONS.find((g) => g.value === form.gradeFloor)?.label}
                  </strong>
                  . Это действие попадёт в журнал действий.
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => setConfirmLower(false)}
                    className="px-3 py-1.5 text-xs rounded-pill border border-cloud hover:border-ash"
                  >
                    Отмена
                  </button>
                  <button
                    onClick={handleSave}
                    className="px-3 py-1.5 text-xs rounded-pill bg-red-600 text-white hover:bg-red-700"
                  >
                    Да, понизить
                  </button>
                </div>
              </div>
            )}

            <div className="text-xs text-stone mt-3">
              <strong className="text-graphite">Правило:</strong> Понижение grade_floor —
              только Admin, с подтверждением. Все изменения фиксируются в журнале действий.
            </div>
          </section>

          {/* Notes — не в своей карточке */}
          {!isNew && !profileOnly && (
            <section>
              <div className="text-xs  text-stone mb-3">
                Заметка по дизайнеру
              </div>
              <textarea
                rows={3}
                className="input"
                placeholder="Контекст, договорённости, особенности — приватно для лидов и админов"
                value={newNote}
                onChange={(e) => setNewNote(e.target.value)}
              />
              <div className="flex items-center justify-between mt-2">
                <div className="text-xs text-stone">
                  Не показывается дизайнеру. Привязана к человеку, переживает циклы.
                </div>
                {newNote.trim() && (
                  <button
                    onClick={handleAddNote}
                    className="px-3 py-1.5 text-xs rounded-pill bg-ink text-snow hover:bg-graphite transition"
                  >
                    Добавить заметку
                  </button>
                )}
              </div>
              {notes.length > 0 && (
                <div className="mt-4 space-y-3">
                  {notes.map((n) => (
                    <div
                      key={n.id}
                      className="bg-canvas border border-cloud rounded-card p-4 relative group"
                    >
                      {(isAdmin || n.authorId === meId) && (
                        <button
                          type="button"
                          onClick={() => handleDeleteNote(n.id)}
                          className="absolute top-2.5 right-2.5 w-6 h-6 rounded-pill
                                     flex items-center justify-center text-ash
                                     hover:text-blaze hover:bg-blaze/10
                                     opacity-0 group-hover:opacity-100 transition-all"
                          aria-label="Удалить заметку"
                        >
                          ×
                        </button>
                      )}
                      <div className="text-sm whitespace-pre-wrap pr-6">{n.text}</div>
                      <div className="text-xs text-stone mt-2">
                        {n.author.fullName} · {formatDateShort(n.createdAt)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Пароль — admin всем, lead/stardiz только своему дизайнеру.
              Сам блок — общий с окном из меню «⋯» поп-апа 360 */}
          {canManagePassword && user && (
            <section>
              <div className="text-xs  text-stone mb-3">
                Пароль для входа
              </div>
              <div className="card p-5">
                <PasswordReset userId={user.id} email={user.email} />
              </div>
            </section>
          )}

          {/* Danger zone. Деактивировать — админ всех, кроме себя (сервер
              себя и не даст), лид — своих; у админа себя и удалить нельзя */}
          {canDeactivate && (
            <section>
              <div className="text-xs  text-stone mb-3">
                Опасная зона
              </div>
              <div className="card p-5 flex items-center justify-between gap-4">
                <div>
                  <div className="font-medium text-sm">Деактивировать пользователя</div>
                  <div className="text-xs text-stone mt-1 leading-relaxed">
                    История оценок сохранится в архиве.
                  </div>
                </div>
                {confirmDelete ? (
                  <InlineConfirm
                    className="gap-2 shrink-0"
                    confirmLabel="Да, деактивировать"
                    onCancel={() => setConfirmDelete(false)}
                    onConfirm={handleDelete}
                  />
                ) : (
                  <button onClick={handleDelete} className="btn-ghost-danger btn-sm">
                    Деактивировать
                  </button>
                )}
              </div>

              {/* Hard-delete — только admin (другого админа — с manageAdmins) */}
              {canHardDelete && (
                <div className="card p-5 mt-3 space-y-3">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <div className="font-medium text-sm">Удалить навсегда</div>
                      <div className="text-xs text-stone mt-1 leading-relaxed">
                        {isLeadOrStardiz
                          ? 'Для лида/стардиза нужно выбрать, на кого перенести подопечных, заметки и оценки.'
                          : 'Дизайнер удалится со всеми оценками и заметками без переноса.'}
                      </div>
                    </div>
                    {!confirmHard && (
                      <button
                        onClick={handleHardDelete}
                        className="btn-ghost-danger btn-sm shrink-0"
                      >
                        Удалить навсегда
                      </button>
                    )}
                  </div>

                  {confirmHard && (
                    <div className="space-y-3 pt-1">
                      {isLeadOrStardiz && (
                        <div>
                          <label className="block text-xs text-stone mb-1.5">
                            Переназначить на
                          </label>
                          <select
                            className="input"
                            value={reassignTo}
                            onChange={(e) =>
                              setReassignTo(e.target.value ? Number(e.target.value) : '')
                            }
                          >
                            <option value="">Выбрать…</option>
                            {reassignTargets.map((l) => (
                              <option key={l.id} value={l.id}>
                                {l.fullName}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                      <InlineConfirm
                        className="gap-1.5 justify-end"
                        confirmLabel="Да, удалить навсегда"
                        pendingLabel="Удаляю…"
                        pending={hardBusy}
                        cancelDisabled={hardBusy}
                        confirmDisabled={isLeadOrStardiz && !reassignTo}
                        onCancel={() => {
                          setConfirmHard(false);
                          setReassignTo('');
                        }}
                        onConfirm={handleHardDelete}
                      />
                    </div>
                  )}
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

/** Переключатель карточки: зелёный — включено. Один вид для всех свитчей формы. */
function Switch({
  on,
  onToggle,
  label,
  disabled = false,
}: {
  on: boolean;
  onToggle: () => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={onToggle}
      disabled={disabled}
      className={`relative w-9 h-5 rounded-full transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
        on ? 'bg-emerald' : 'bg-cloud'
      }`}
    >
      <span
        className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
          on ? 'left-[18px]' : 'left-0.5'
        }`}
      />
    </button>
  );
}
