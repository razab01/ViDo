import React, { useMemo, useState } from 'react';
import { ArrowLeft, ArrowUpRight, CalendarClock, Check, Clock, ShieldAlert, X } from 'lucide-react';
import type { CalendarEvent } from '../../data/calendar';
import type { SampleTask } from '../../data/sampleTasks';
import type { TaskCreationConflict } from '../../data/taskIntelligence';
import type { AgentId } from './views/converseSpeech';

export type DaypartWindow = 'morning' | 'afternoon' | 'night';

export interface UpcomingReminder {
  kind: 'upcoming';
  task: SampleTask;
  slotKey: string;
  minutesLeft: number;
}

export interface MissedTaskCheckIn {
  kind: 'missed';
  task: SampleTask;
  slotKey: string;
  minutesPast: number;
}

export interface FreeSlotOption {
  date: string; // YYYY-MM-DD
  dayLabel: 'Today' | 'Tomorrow';
  time: string; // HH:mm
  window: DaypartWindow;
}

export interface FreeSlotPlan {
  targetDate: string;
  dayLabel: 'Today' | 'Tomorrow';
  byWindow: Record<DaypartWindow, FreeSlotOption[]>;
  allSlots: FreeSlotOption[];
  shouldAskWindow: boolean;
}

export interface CompanionReminderCardProps {
  reminder: UpcomingReminder;
  agentId: AgentId;
  onOpenTask: (task: SampleTask) => void;
  onMarkDone: (task: SampleTask) => void;
  onDismiss: (slotKey: string) => void;
}

export interface CompanionMissedCardProps {
  checkIn: MissedTaskCheckIn;
  agentId: AgentId;
  tasks: SampleTask[];
  calendarEvents?: CalendarEvent[];
  now: Date;
  onReschedule: (task: SampleTask, dueDate: string, dueTime: string) => void;
  onOpenTask: (task: SampleTask) => void;
  onMarkDone: (task: SampleTask) => void;
  onDismiss: (slotKey: string) => void;
}

export interface CompanionGuardCardProps {
  conflict: TaskCreationConflict;
  candidate: SampleTask;
  suggestedTime: string | null;
  agentId: AgentId;
  onUseSuggestedTime: (task: SampleTask, nextTime: string) => void;
  onOpenExisting: (task: SampleTask) => void;
  onDismiss: () => void;
}

const REMINDER_WINDOW_MINUTES = 5;
const MISSED_LOOKBACK_MINUTES = 24 * 60;
const DEFAULT_SLOT_MINUTES = 30;
const SLOT_STEP_MINUTES = 30;

const WINDOW_BOUNDS: Record<DaypartWindow, { label: string; startMin: number; endMin: number }> = {
  morning: { label: 'Morning', startMin: 7 * 60, endMin: 12 * 60 },
  afternoon: { label: 'Afternoon', startMin: 12 * 60, endMin: 18 * 60 },
  night: { label: 'Night', startMin: 18 * 60, endMin: 23 * 60 + 30 },
};

const WINDOW_ORDER: DaypartWindow[] = ['morning', 'afternoon', 'night'];

export function getReminderSlotKey(task: Pick<SampleTask, 'id' | 'dueDate' | 'dueTime'>): string {
  return `${task.id}:${task.dueDate}:${task.dueTime ?? ''}`;
}

export function getMissedSlotKey(task: Pick<SampleTask, 'id' | 'dueDate' | 'dueTime'>): string {
  return `${task.id}:${task.dueDate}:${task.dueTime ?? ''}:missed`;
}

function toLocalIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function hhmmToMinutes(hhmm: string): number | null {
  const match = hhmm.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h > 23 || m > 59) return null;
  return h * 60 + m;
}

function minutesToHhmm(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function parseTaskDueDate(task: SampleTask): Date | null {
  if (!task.dueDate || !task.dueTime) return null;
  const dateParts = task.dueDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const mins = hhmmToMinutes(task.dueTime);
  if (!dateParts || mins === null) return null;

  const dt = new Date(
    Number(dateParts[1]),
    Number(dateParts[2]) - 1,
    Number(dateParts[3]),
    Math.floor(mins / 60),
    mins % 60,
    0,
    0,
  );
  return Number.isNaN(dt.getTime()) ? null : dt;
}

function parseTaskDuration(task: SampleTask): number {
  const match = task.description?.match(/Estimated:\s*(\d+)\s*min/i);
  if (!match) return DEFAULT_SLOT_MINUTES;
  const val = Number(match[1]);
  return Number.isFinite(val) && val >= 15 && val <= 240 ? val : DEFAULT_SLOT_MINUTES;
}

/** Finds the soonest active, non-archived task due within the next 5 minutes. */
export function findUpcomingReminder(
  tasks: SampleTask[],
  now: Date,
  dismissedKeys: Set<string>,
): UpcomingReminder | null {
  let soonest: { task: SampleTask; slotKey: string; diffMs: number } | null = null;

  for (const task of tasks) {
    if (task.state !== 'active' || task.isArchived || !task.dueTime) continue;
    const slotKey = getReminderSlotKey(task);
    if (dismissedKeys.has(slotKey)) continue;

    const dueAt = parseTaskDueDate(task);
    if (!dueAt) continue;

    const diffMs = dueAt.getTime() - now.getTime();
    if (diffMs < -45_000 || diffMs > REMINDER_WINDOW_MINUTES * 60_000) continue;

    if (!soonest || diffMs < soonest.diffMs) {
      soonest = { task, slotKey, diffMs };
    }
  }

  if (!soonest) return null;
  const minutesLeft = soonest.diffMs <= 0 ? 0 : Math.min(REMINDER_WINDOW_MINUTES, Math.ceil(soonest.diffMs / 60_000));
  return {
    kind: 'upcoming',
    task: soonest.task,
    slotKey: soonest.slotKey,
    minutesLeft,
  };
}

/** Finds the most recently missed active task (between 1 min and 24 hours past due). */
export function findMissedTaskCheckIn(
  tasks: SampleTask[],
  now: Date,
  dismissedKeys: Set<string>,
): MissedTaskCheckIn | null {
  let latest: { task: SampleTask; slotKey: string; pastMs: number } | null = null;

  for (const task of tasks) {
    if (task.state !== 'active' || task.isArchived || !task.dueTime) continue;
    const slotKey = getMissedSlotKey(task);
    if (dismissedKeys.has(slotKey)) continue;

    const dueAt = parseTaskDueDate(task);
    if (!dueAt) continue;

    const pastMs = now.getTime() - dueAt.getTime();
    if (pastMs < 60_000 || pastMs > MISSED_LOOKBACK_MINUTES * 60_000) continue;

    if (!latest || pastMs < latest.pastMs) {
      latest = { task, slotKey, pastMs };
    }
  }

  if (!latest) return null;
  return {
    kind: 'missed',
    task: latest.task,
    slotKey: latest.slotKey,
    minutesPast: Math.max(1, Math.round(latest.pastMs / 60_000)),
  };
}

function collectBusyIntervals(
  dateStr: string,
  tasks: SampleTask[],
  calendarEvents: CalendarEvent[],
  excludeTaskId?: string,
): Array<{ start: number; end: number }> {
  const busy: Array<{ start: number; end: number }> = [];

  for (const task of tasks) {
    if (task.id === excludeTaskId || task.isArchived || task.state !== 'active') continue;
    if (task.dueDate !== dateStr || !task.dueTime) continue;
    const start = hhmmToMinutes(task.dueTime);
    if (start === null) continue;
    busy.push({ start, end: start + parseTaskDuration(task) });
  }

  for (const event of calendarEvents) {
    if (event.date !== dateStr || !event.time) continue;
    const start = hhmmToMinutes(event.time);
    if (start === null) continue;
    const end = event.endTime ? (hhmmToMinutes(event.endTime) ?? start + 30) : start + 30;
    busy.push({ start, end: Math.max(start + 15, end) });
  }

  return busy;
}

function buildPlanForDate(
  dateStr: string,
  dayLabel: 'Today' | 'Tomorrow',
  earliestStartMin: number,
  durationMin: number,
  busy: Array<{ start: number; end: number }>,
): FreeSlotPlan {
  const byWindow: Record<DaypartWindow, FreeSlotOption[]> = {
    morning: [],
    afternoon: [],
    night: [],
  };
  const allSlots: FreeSlotOption[] = [];

  for (const win of WINDOW_ORDER) {
    const { startMin, endMin } = WINDOW_BOUNDS[win];
    const loopStart = Math.max(startMin, earliestStartMin);
    const alignedStart = Math.ceil(loopStart / SLOT_STEP_MINUTES) * SLOT_STEP_MINUTES;

    for (let cursor = alignedStart; cursor + durationMin <= endMin; cursor += SLOT_STEP_MINUTES) {
      const slotEnd = cursor + durationMin;
      const overlaps = busy.some((b) => cursor < b.end && slotEnd > b.start);
      if (overlaps) continue;
      const option: FreeSlotOption = {
        date: dateStr,
        dayLabel,
        time: minutesToHhmm(cursor),
        window: win,
      };
      byWindow[win].push(option);
      allSlots.push(option);
    }
  }

  const activeWindowCount = WINDOW_ORDER.filter((w) => byWindow[w].length > 0).length;
  // Ask the user which part of the day they prefer when there are many open slots across windows.
  const shouldAskWindow = allSlots.length > 3 && activeWindowCount >= 2;

  return { targetDate: dateStr, dayLabel, byWindow, allSlots, shouldAskWindow };
}

/** Finds free reschedule slots for today, falling back to tomorrow if today is full or late. */
export function buildFreeSlotPlan(
  tasks: SampleTask[],
  calendarEvents: CalendarEvent[],
  now: Date,
  missedTask: SampleTask,
): FreeSlotPlan {
  const durationMin = parseTaskDuration(missedTask);
  const todayStr = toLocalIsoDate(now);
  const nowMin = now.getHours() * 60 + now.getMinutes() + 15;
  const todayBusy = collectBusyIntervals(todayStr, tasks, calendarEvents, missedTask.id);
  const todayPlan = buildPlanForDate(todayStr, 'Today', nowMin, durationMin, todayBusy);

  if (todayPlan.allSlots.length > 0) return todayPlan;

  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const tomorrowStr = toLocalIsoDate(tomorrow);
  const tomorrowBusy = collectBusyIntervals(tomorrowStr, tasks, calendarEvents, missedTask.id);
  return buildPlanForDate(tomorrowStr, 'Tomorrow', WINDOW_BOUNDS.morning.startMin, durationMin, tomorrowBusy);
}

/** Picks up to 3 well-spaced slot options from a window list so buttons feel helpful, not cramped. */
function pickFeaturedSlots(slots: FreeSlotOption[], limit = 3): FreeSlotOption[] {
  if (slots.length <= limit) return slots;
  const picked: FreeSlotOption[] = [];
  const step = Math.max(1, Math.floor((slots.length - 1) / (limit - 1)));
  for (let i = 0; i < slots.length && picked.length < limit; i += step) {
    picked.push(slots[i]);
  }
  return picked;
}

export function formatCompanionReminderMessage(
  agentId: AgentId,
  taskTitle: string,
  minutesLeft: number,
  dueTime?: string,
): string {
  const timeSuffix = dueTime ? ` (${dueTime})` : '';

  if (agentId === 'ananya') {
    if (minutesLeft <= 0) {
      return `Right on cue — "${taskTitle}" is scheduled for now${timeSuffix}. Take a calm start.`;
    }
    if (minutesLeft === 1) {
      return `A gentle heads-up — "${taskTitle}" is just a minute away${timeSuffix}.`;
    }
    return `Just a quiet reminder — "${taskTitle}" starts in ${minutesLeft} minutes${timeSuffix}. Ease in whenever you're ready.`;
  }

  if (minutesLeft <= 0) {
    return `It's time — "${taskTitle}" is set to begin right now${timeSuffix}.`;
  }
  if (minutesLeft === 1) {
    return `Quiet heads-up — "${taskTitle}" begins in a minute${timeSuffix}.`;
  }
  return `Pardon the gentle nudge — "${taskTitle}" is coming up in ${minutesLeft} minutes${timeSuffix}.`;
}

export function formatMissedTaskMessage(
  agentId: AgentId,
  taskTitle: string,
  shouldAskWindow: boolean,
  dayLabel: 'Today' | 'Tomorrow',
  dueTime?: string,
): string {
  const timeSuffix = dueTime ? ` (${dueTime})` : '';
  const dayWord = dayLabel === 'Tomorrow' ? 'tomorrow' : 'today';

  if (agentId === 'ananya') {
    if (shouldAskWindow) {
      return `It's completely okay — "${taskTitle}"${timeSuffix} slipped past, and you still have plenty of open time ${dayWord}. Which part of the day feels best?`;
    }
    return `No worries at all — "${taskTitle}"${timeSuffix} slipped past. I found a calm opening ${dayWord} if you'd like to move it there.`;
  }

  if (shouldAskWindow) {
    return `It's okay — "${taskTitle}"${timeSuffix} got missed. Your schedule has plenty of room ${dayWord}. When are you free to work on it?`;
  }
  return `No worries — "${taskTitle}"${timeSuffix} passed by. Here is an open slot ${dayWord} if you'd like to reschedule it.`;
}

export const CompanionReminderCard: React.FC<CompanionReminderCardProps> = ({
  reminder,
  agentId,
  onOpenTask,
  onMarkDone,
  onDismiss,
}) => {
  const { task, slotKey, minutesLeft } = reminder;
  const agentName = agentId === 'ananya' ? 'Ananya' : 'Aarav';
  const countdownLabel =
    minutesLeft <= 0 ? 'Due now' : minutesLeft === 1 ? 'In 1 min' : `In ${minutesLeft} min`;
  const progressPercent = Math.max(8, Math.min(100, Math.round((minutesLeft / REMINDER_WINDOW_MINUTES) * 100)));
  const isUrgent = minutesLeft <= 1;
  const message = formatCompanionReminderMessage(agentId, task.title, minutesLeft, task.dueTime);

  const toneBarClass = isUrgent ? 'bg-[var(--red)]' : minutesLeft <= 2 ? 'bg-[var(--amber)]' : 'bg-[var(--accent)]';
  const toneBadgeClass = isUrgent
    ? 'bg-[var(--red-soft)] text-[var(--red)]'
    : minutesLeft <= 2
      ? 'bg-[var(--amber-soft)] text-[var(--amber)]'
      : 'bg-[var(--accent-soft)] text-[var(--accent)]';

  return (
    <aside
      role="status"
      aria-live="polite"
      aria-label={`${agentName} task reminder`}
      className="pointer-events-auto relative overflow-hidden rounded-2xl border border-[var(--line-strong)] bg-[var(--surface)] shadow-xl transition-all duration-200 animate-in fade-in slide-in-from-bottom-3"
    >
      <div className="h-1 w-full bg-[var(--canvas)]">
        <div
          className={`h-full transition-all duration-500 ${toneBarClass}`}
          style={{ width: `${progressPercent}%` }}
        />
      </div>

      <div className="p-4">
        <div className="flex items-start gap-3">
          <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--line)] bg-[var(--accent-soft)] font-display text-sm font-bold text-[var(--accent)]">
            {agentName.charAt(0)}
            <span
              className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[var(--surface)] ${toneBarClass}`}
              aria-hidden="true"
            />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span className="text-xs font-bold tracking-tight text-[var(--ink)]">{agentName}</span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold tabular-nums ${toneBadgeClass}`}
                >
                  <Clock className="h-2.5 w-2.5" />
                  {countdownLabel}
                </span>
              </div>
              <button
                type="button"
                aria-label="Dismiss reminder"
                onClick={() => onDismiss(slotKey)}
                className="rounded-lg p-1 text-[var(--faint)] transition-colors hover:bg-[var(--canvas)] hover:text-[var(--ink)] cursor-pointer shrink-0"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--ink)]">{message}</p>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onOpenTask(task)}
                className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--surface)] transition-opacity hover:opacity-90 cursor-pointer"
              >
                <span>Open task</span>
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onMarkDone(task)}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--canvas)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] transition-colors hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <Check className="h-3.5 w-3.5" />
                <span>Mark done</span>
              </button>
              {task.priority === 'high' && (
                <span className="ml-auto text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--red)]">
                  High priority
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    </aside>
  );
};

export function formatCreationGuardMessage(
  agentId: AgentId,
  conflict: TaskCreationConflict,
  candidateTitle: string,
  suggestedTime: string | null,
): string {
  const { existingTask, kind } = conflict;
  const when = existingTask.dueTime
    ? `${existingTask.dueDate} at ${existingTask.dueTime}`
    : existingTask.dueDate;

  if (kind === 'duplicate') {
    return agentId === 'ananya'
      ? `Just a soft heads-up — "${existingTask.title}" is already on your list for ${when}, so I didn't add a duplicate.`
      : `Gentle pause — "${existingTask.title}" is already scheduled for ${when} with the same title, day, and time.`;
  }

  if (suggestedTime) {
    return agentId === 'ananya'
      ? `"${existingTask.title}" is already using ${when}. I can place "${candidateTitle}" at ${suggestedTime} instead if that works for you.`
      : `That slot (${when}) is already held by "${existingTask.title}". Would you like to book "${candidateTitle}" at ${suggestedTime} instead?`;
  }

  return agentId === 'ananya'
    ? `"${existingTask.title}" is already using ${when}. Please pick a different time for "${candidateTitle}".`
    : `That slot (${when}) is already taken by "${existingTask.title}". Please choose another time for "${candidateTitle}".`;
}

export const CompanionGuardCard: React.FC<CompanionGuardCardProps> = ({
  conflict,
  candidate,
  suggestedTime,
  agentId,
  onUseSuggestedTime,
  onOpenExisting,
  onDismiss,
}) => {
  const agentName = agentId === 'ananya' ? 'Ananya' : 'Aarav';
  const isDuplicate = conflict.kind === 'duplicate';
  const message = formatCreationGuardMessage(agentId, conflict, candidate.title, suggestedTime);

  const barClass = isDuplicate ? 'bg-[var(--red)]' : 'bg-[var(--amber)]';
  const badgeClass = isDuplicate
    ? 'bg-[var(--red-soft)] text-[var(--red)]'
    : 'bg-[var(--amber-soft)] text-[var(--amber)]';
  const avatarClass = isDuplicate
    ? 'bg-[var(--red-soft)] text-[var(--red)]'
    : 'bg-[var(--amber-soft)] text-[var(--amber)]';

  return (
    <aside
      role="alert"
      aria-live="assertive"
      aria-label={`${agentName} scheduling alert`}
      className="pointer-events-auto relative overflow-hidden rounded-2xl border border-[var(--line-strong)] bg-[var(--surface)] shadow-xl transition-all duration-200 animate-in fade-in slide-in-from-bottom-3"
    >
      <div className={`h-1 w-full ${barClass}`} />

      <div className="p-4">
        <div className="flex items-start gap-3">
          <div className={`relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--line)] font-display text-sm font-bold ${avatarClass}`}>
            {agentName.charAt(0)}
            <span
              className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[var(--surface)] ${barClass}`}
              aria-hidden="true"
            />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span className="text-xs font-bold tracking-tight text-[var(--ink)]">{agentName}</span>
                <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${badgeClass}`}>
                  <ShieldAlert className="h-2.5 w-2.5" />
                  {isDuplicate ? 'Duplicate task' : 'Time slot taken'}
                </span>
              </div>
              <button
                type="button"
                aria-label="Dismiss alert"
                onClick={onDismiss}
                className="rounded-lg p-1 text-[var(--faint)] transition-colors hover:bg-[var(--canvas)] hover:text-[var(--ink)] cursor-pointer shrink-0"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--ink)]">{message}</p>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              {!isDuplicate && suggestedTime && (
                <button
                  type="button"
                  onClick={() => onUseSuggestedTime(candidate, suggestedTime)}
                  className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--surface)] tabular-nums transition-opacity hover:opacity-90 cursor-pointer"
                >
                  <span>Use {suggestedTime}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onOpenExisting(conflict.existingTask)}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--canvas)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] transition-colors hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <span>Open existing</span>
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </aside>
  );
};

export const CompanionMissedCard: React.FC<CompanionMissedCardProps> = ({
  checkIn,
  agentId,
  tasks,
  calendarEvents = [],
  now,
  onReschedule,
  onOpenTask,
  onMarkDone,
  onDismiss,
}) => {
  const { task, slotKey } = checkIn;
  const agentName = agentId === 'ananya' ? 'Ananya' : 'Aarav';
  const [chosenWindow, setChosenWindow] = useState<DaypartWindow | null>(null);

  const plan = useMemo(
    () => buildFreeSlotPlan(tasks, calendarEvents, now, task),
    [tasks, calendarEvents, now, task],
  );

  const message = formatMissedTaskMessage(
    agentId,
    task.title,
    plan.shouldAskWindow,
    plan.dayLabel,
    task.dueTime,
  );

  const availableWindows = WINDOW_ORDER.filter((win) => plan.byWindow[win].length > 0);
  const slotChoices = chosenWindow
    ? pickFeaturedSlots(plan.byWindow[chosenWindow], 3)
    : pickFeaturedSlots(plan.allSlots, 3);

  return (
    <aside
      role="status"
      aria-live="polite"
      aria-label={`${agentName} missed task check-in`}
      className="pointer-events-auto relative overflow-hidden rounded-2xl border border-[var(--line-strong)] bg-[var(--surface)] shadow-xl transition-all duration-200 animate-in fade-in slide-in-from-bottom-3"
    >
      <div className="h-1 w-full bg-[var(--amber)]" />

      <div className="p-4">
        <div className="flex items-start gap-3">
          <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--line)] bg-[var(--amber-soft)] font-display text-sm font-bold text-[var(--amber)]">
            {agentName.charAt(0)}
            <span
              className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[var(--surface)] bg-[var(--amber)]"
              aria-hidden="true"
            />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span className="text-xs font-bold tracking-tight text-[var(--ink)]">{agentName}</span>
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--amber-soft)] px-2 py-0.5 text-[10px] font-bold text-[var(--amber)] tabular-nums">
                  <CalendarClock className="h-2.5 w-2.5" />
                  Missed{task.dueTime ? ` · ${task.dueTime}` : ''}
                </span>
              </div>
              <button
                type="button"
                aria-label="Dismiss reminder"
                onClick={() => onDismiss(slotKey)}
                className="rounded-lg p-1 text-[var(--faint)] transition-colors hover:bg-[var(--canvas)] hover:text-[var(--ink)] cursor-pointer shrink-0"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--ink)]">{message}</p>

            {/* Step 1: Many free slots -> ask Morning / Afternoon / Night */}
            {plan.shouldAskWindow && !chosenWindow && (
              <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Choose a free time of day">
                {availableWindows.map((win) => (
                  <button
                    key={win}
                    type="button"
                    onClick={() => setChosenWindow(win)}
                    className="rounded-lg border border-[var(--line)] bg-[var(--canvas)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)] cursor-pointer"
                  >
                    {WINDOW_BOUNDS[win].label}
                  </button>
                ))}
              </div>
            )}

            {/* Step 2 (or direct when few free slots): exact one-click free time slots */}
            {(!plan.shouldAskWindow || chosenWindow) && slotChoices.length > 0 && (
              <div className="mt-3 space-y-2">
                {chosenWindow && (
                  <button
                    type="button"
                    onClick={() => setChosenWindow(null)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer"
                  >
                    <ArrowLeft className="h-3 w-3" />
                    <span>Pick another time of day</span>
                  </button>
                )}
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Suggested free time slots">
                  {slotChoices.map((slot) => (
                    <button
                      key={`${slot.date}-${slot.time}`}
                      type="button"
                      onClick={() => onReschedule(task, slot.date, slot.time)}
                      className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--surface)] tabular-nums transition-opacity hover:opacity-90 cursor-pointer"
                    >
                      {slot.dayLabel} · {slot.time}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[var(--line)] pt-2.5">
              <button
                type="button"
                onClick={() => onMarkDone(task)}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--canvas)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ink)] transition-colors hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <Check className="h-3 w-3" />
                <span>Mark done</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenTask(task)}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-[var(--muted)] transition-colors hover:text-[var(--ink)] cursor-pointer"
              >
                <span>Open task</span>
                <ArrowUpRight className="h-3 w-3" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </aside>
  );
};
