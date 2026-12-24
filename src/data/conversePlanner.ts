import type { CalendarEvent } from './calendar';
import type { SampleTask } from './sampleTasks';
import {
  addDaysIso,
  minutesToTime,
  normalizeSpace,
  parseConverseMessage,
  timeToMinutes,
  type ParsedMessage,
  type RecurrencePattern,
  type TaskPriorityLevel,
  type TimeWindow,
} from './converseNlu';

export type AssistantPersonaName = 'Converse' | 'Aarav' | 'Ananya';

export interface PlannerContext {
  todayStr: string;
  nowMinutes: number;
  persona: AssistantPersonaName;
  isVoiceMode: boolean;
  tasks: SampleTask[];
  calendarEvents: CalendarEvent[];
  hasUploadedFile: boolean;
}

export interface TaskBookingDraft {
  title: string;
  dueDate: string;
  dueTime?: string;
  reminderTime?: string;
  priority: TaskPriorityLevel;
  durationMinutes?: number;
  recurrence?: RecurrencePattern;
  recurrenceLabel?: string;
  description?: string;
  source: 'message' | 'file';
}

export interface SlotOption {
  id: string;
  label: string;
  dueDate: string;
  startTime: string;
  endTime: string;
  remainingMinutes?: number;
  note?: string;
}

export interface DialogState {
  pendingDraft: TaskBookingDraft | null;
  partialSlot: {
    title?: string;
    dueDate?: string;
    dueTime?: string;
    durationMinutes?: number;
    priority?: TaskPriorityLevel;
    recurrence?: RecurrencePattern;
    recurrenceLabel?: string;
    unscheduledOffered?: boolean;
  } | null;
  pendingOptions: SlotOption[];
  pendingCancelTitle: string | null;
  lastMissedTitle: string | null;
  greetingTurn: number;
}

export const EMPTY_DIALOG_STATE: DialogState = {
  pendingDraft: null,
  partialSlot: null,
  pendingOptions: [],
  pendingCancelTitle: null,
  lastMissedTitle: null,
  greetingTurn: 0,
};

export interface PlannerAction {
  type: 'create_task' | 'complete_task';
  draft?: TaskBookingDraft;
  task?: SampleTask;
}

export interface PlannerOutput {
  handled: boolean;
  reply: string;
  state: DialogState;
  actions?: PlannerAction[];
  quickReplies?: string[];
  delegateTo?: 'date_query' | 'list_tasks' | 'edit_index' | 'book_index' | 'book_all' | 'doc_question';
  targetIndex?: number;
}

const KEY_CATEGORIES_RE = /\b(work|project|report|client|pr|meeting|study|exam|assignment|chapter|class|homework|health|doctor|dentist|medicine|gym|fitness|finance|bill|rent|tax|invoice|bank|fees|payment)\b/i;

function computeSmartPriority(input: {
  title: string;
  dueDate?: string;
  todayStr: string;
  isUrgent: boolean;
  isFlexible: boolean;
  explicit?: TaskPriorityLevel;
  recurrence?: RecurrencePattern;
}): TaskPriorityLevel {
  if (input.isUrgent || input.explicit === 'high') return 'high';
  if (input.isFlexible || input.explicit === 'low') return 'low';
  if (input.explicit === 'medium') return 'medium';
  if (input.recurrence) return 'medium';
  if (!input.dueDate) return 'low';

  const tomorrow = addDaysIso(input.todayStr, 1);
  const weekAhead = addDaysIso(input.todayStr, 7);
  const isKey = KEY_CATEGORIES_RE.test(input.title);

  if (input.dueDate <= input.todayStr) return 'high';
  if (input.dueDate === tomorrow) return isKey ? 'high' : 'medium';
  if (input.dueDate <= weekAhead && isKey) return 'medium';
  return 'low';
}

function computeReminderLabel(input: {
  dueDate?: string;
  dueTime?: string;
  dateLabel?: string;
  hasTravel: boolean;
  hasDeadlineOnly: boolean;
  todayStr: string;
}): string | undefined {
  if (!input.dueDate) return undefined;
  if (input.hasDeadlineOnly && !input.dueTime) {
    const prev = addDaysIso(input.dueDate, -1);
    return `${prev} at 18:00`;
  }
  if (input.dueTime) {
    const lead = input.hasTravel ? 30 : 10;
    const mins = timeToMinutes(input.dueTime) - lead;
    if (mins >= 0) return `${input.dueDate} at ${minutesToTime(mins)}`;
    return `${addDaysIso(input.dueDate, -1)} at ${minutesToTime(mins + 1440)}`;
  }
  if (input.dateLabel === 'this weekend' || input.dateLabel === 'next week') {
    return `${input.dueDate} at 10:00`;
  }
  return `${input.dueDate} at 09:00`;
}

function formatDuration(mins: number): string {
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h} hr ${m} min` : `${h} hr`;
}

function friendlyTimePhrase(iso: string, todayStr: string): string {
  if (iso === todayStr) return 'today';
  if (iso === addDaysIso(todayStr, 1)) return 'tomorrow';
  return iso;
}

function softLead(ctx: PlannerContext, turn: number): string {
  if (ctx.isVoiceMode) {
    const lines =
      ctx.persona === 'Aarav'
        ? ['Of course.', 'Happy to help.', 'Sure thing.', 'Right away.']
        : ['Certainly.', 'I would be glad to help.', 'Of course.', 'Always happy to help.'];
    return lines[turn % lines.length];
  }
  const lines = ['Sure!', 'Got it.', 'Of course.', 'Happy to help.'];
  return lines[turn % lines.length];
}

function findConflicts(
  date: string,
  time: string,
  durationMinutes: number | undefined,
  tasks: SampleTask[],
  calendarEvents: CalendarEvent[],
): { title: string; start: string; end: string }[] {
  const start = timeToMinutes(time);
  const end = start + Math.max(durationMinutes ?? 30, 15);
  const hits: { title: string; start: string; end: string }[] = [];

  for (const task of tasks) {
    if (task.state !== 'active' || task.isArchived) continue;
    if (task.dueDate !== date || !task.dueTime) continue;
    const tStart = timeToMinutes(task.dueTime);
    const tEnd = tStart + 30;
    if (start < tEnd && end > tStart) {
      hits.push({ title: task.title, start: task.dueTime, end: minutesToTime(tEnd) });
    }
  }

  for (const event of calendarEvents) {
    if (event.date !== date || !event.startTime) continue;
    const eStart = timeToMinutes(event.startTime);
    const eEnd = event.endTime ? timeToMinutes(event.endTime) : eStart + 30;
    if (start < eEnd && end > eStart) {
      hits.push({ title: event.title, start: event.startTime, end: event.endTime || minutesToTime(eEnd) });
    }
  }

  return hits;
}

function findNextOpenSlot(
  date: string,
  preferredStart: number,
  durationMinutes: number,
  tasks: SampleTask[],
  calendarEvents: CalendarEvent[],
): { start: string; end: string; gapMinutes: number } | null {
  const busy: { start: number; end: number }[] = [];
  for (const task of tasks) {
    if (task.state !== 'active' || task.isArchived || task.dueDate !== date || !task.dueTime) continue;
    const s = timeToMinutes(task.dueTime);
    busy.push({ start: s, end: s + 30 });
  }
  for (const event of calendarEvents) {
    if (event.date !== date || !event.startTime) continue;
    const s = timeToMinutes(event.startTime);
    const e = event.endTime ? timeToMinutes(event.endTime) : s + 30;
    busy.push({ start: s, end: e });
  }
  busy.sort((a, b) => a.start - b.start);

  let candidate = Math.max(preferredStart, 6 * 60);
  const limit = 22 * 60;
  while (candidate + durationMinutes <= limit) {
    const clash = busy.find((b) => candidate < b.end && candidate + durationMinutes > b.start);
    if (!clash) {
      const lastEndedBefore = busy
        .filter((b) => b.end <= candidate)
        .reduce((max, b) => Math.max(max, b.end), preferredStart);
      return {
        start: minutesToTime(candidate),
        end: minutesToTime(candidate + durationMinutes),
        gapMinutes: Math.max(0, candidate - lastEndedBefore),
      };
    }
    candidate = clash.end + 10; // Keep a gentle 10-minute buffer between items.
  }
  return null;
}

function evaluateFreeWindows(
  windows: TimeWindow[],
  durationMinutes: number,
  dueDate: string,
): { options: SlotOption[]; tooShort?: { available: number; shortfall: number; window: TimeWindow } } {
  const options: SlotOption[] = [];
  for (const win of windows) {
    const span = win.endMinutes - win.startMinutes;
    if (span >= durationMinutes) {
      options.push({
        id: `opt-${options.length + 1}`,
        label: `${win.startLabel} to ${minutesToTime(win.startMinutes + durationMinutes)}`,
        dueDate,
        startTime: win.startLabel,
        endTime: minutesToTime(win.startMinutes + durationMinutes),
        remainingMinutes: span - durationMinutes,
      });
    }
  }
  if (options.length === 0 && windows.length > 0) {
    const first = windows[0];
    const available = first.endMinutes - first.startMinutes;
    return { options: [], tooShort: { available, shortfall: durationMinutes - available, window: first } };
  }
  return { options };
}

function rankTasksForNow(
  tasks: SampleTask[],
  todayStr: string,
): { task: SampleTask; reason: string }[] {
  const tomorrow = addDaysIso(todayStr, 1);
  const active = tasks.filter((t) => t.state === 'active' && !t.isArchived);
  const prioRank = (p?: SampleTask['priority']) => (p === 'high' ? 0 : p === 'medium' ? 1 : 2);
  const dateRank = (d: string) => {
    if (!d) return 4;
    if (d < todayStr) return 0;
    if (d === todayStr) return 1;
    if (d === tomorrow) return 2;
    return 3;
  };
  return active
    .sort((a, b) => dateRank(a.dueDate) - dateRank(b.dueDate) || a.dueDate.localeCompare(b.dueDate) || prioRank(a.priority) - prioRank(b.priority))
    .map((task) => {
      const reasons: string[] = [];
      if (task.dueDate && task.dueDate < todayStr) reasons.push('overdue');
      else if (task.dueDate === todayStr) reasons.push('due today');
      else if (task.dueDate === tomorrow) reasons.push('due tomorrow');
      if (task.priority === 'high') reasons.push('high priority');
      return { task, reason: reasons.join(', ') || 'next on your list' };
    });
}

function findTaskByTitle(tasks: SampleTask[], queryTitle?: string): SampleTask | undefined {
  if (!queryTitle) return undefined;
  const q = normalizeSpace(queryTitle).toLowerCase();
  const active = tasks.filter((t) => t.state === 'active' && !t.isArchived);
  return (
    active.find((t) => t.title.toLowerCase() === q) ||
    active.find((t) => t.title.toLowerCase().includes(q) || q.includes(t.title.toLowerCase()))
  );
}

function composeDraftPreview(draft: TaskBookingDraft, ctx: PlannerContext, extraLine?: string): string {
  const lines = [
    `${ctx.isVoiceMode ? 'I would be glad to add this task for you' : 'Here is what I have ready to add'}:`,
    `- Task: ${draft.title}`,
    `- When: ${friendlyTimePhrase(draft.dueDate, ctx.todayStr)}${draft.dueTime ? ` at ${draft.dueTime}` : ''}${draft.durationMinutes ? ` (${formatDuration(draft.durationMinutes)})` : ''}`,
    `- Priority: ${draft.priority}`,
  ];
  if (draft.recurrenceLabel) lines.push(`- Repeats: ${draft.recurrenceLabel} (each day stays separate)`);
  if (draft.reminderTime) lines.push(`- Reminder: ${draft.reminderTime}`);
  if (extraLine) lines.push(extraLine);
  lines.push('', ctx.isVoiceMode ? 'Would you like me to save this?' : 'Confirm to save, or tell me anything you would like to change.');
  return lines.join('\n');
}

function handleConversational(parsed: ParsedMessage, state: DialogState, ctx: PlannerContext): PlannerOutput | null {
  const name = ctx.persona;
  const turn = state.greetingTurn;
  const nextState: DialogState = { ...state, greetingTurn: turn + 1 };

  if (parsed.intent === 'safety') {
    return {
      handled: true,
      state: nextState,
      reply:
        "Please pause tasks for a moment. Your safety comes first — if you or someone near you is in immediate danger, please call your local emergency number right away or reach out to someone you trust.",
    };
  }

  if (parsed.intent === 'greeting') {
    const reply = ctx.isVoiceMode
      ? name === 'Aarav'
        ? `Hello there, I am Aarav. Whenever you are ready, just tell me what you would like to plan or check.`
        : `Hi there, I am Ananya. It is lovely to speak with you — how can I gently help with your tasks today?`
      : `Hi! I'm Converse. I'd be happy to help you plan tasks, check your schedule, or find what's coming up. What can I help with?`;
    return { handled: true, state: nextState, reply, quickReplies: ['What should I do now?', 'Show today tasks', 'Add a task'] };
  }

  if (parsed.intent === 'how_are_you') {
    const reply = ctx.isVoiceMode
      ? name === 'Aarav'
        ? `I am doing very well, thank you for asking! I am Aarav, right here whenever you would like help planning your day. How are you doing?`
        : `Thank you so much for asking — I am doing wonderfully. I am Ananya, and I am here to make planning feel easy for you. How is your day going?`
      : `I'm doing great, thanks for asking! I'm Converse, ready to help you keep things calm and organized. How is your day going, and what would you like to plan?`;
    return { handled: true, state: nextState, reply, quickReplies: ['What should I do now?', 'Show overdue tasks'] };
  }

  if (parsed.intent === 'identity') {
    const reply = ctx.isVoiceMode
      ? `I am ${name}, your polite voice companion inside ViDo. You can ask me about your upcoming tasks, check your free time, plan deadlines comfortably, or ask me to add a task for you.`
      : `I'm Converse, your friendly planning assistant inside ViDo. I can help you add tasks, check any date or month, spot schedule overlaps, figure out what fits your free time, and read tasks from uploaded files — all privately on your device.`;
    return { handled: true, state: nextState, reply, quickReplies: ['What tasks do I have tomorrow?', 'Add a task'] };
  }

  if (parsed.intent === 'thanks') {
    const reply = ctx.isVoiceMode
      ? `You are very welcome! Let me know gently whenever you need anything else.`
      : `You're very welcome! Always here whenever you want to plan or adjust anything.`;
    return { handled: true, state: nextState, reply };
  }

  if (parsed.intent === 'goodbye') {
    const reply = ctx.isVoiceMode
      ? `Take care, and have a gentle rest of your day. ${name} will be right here whenever you return.`
      : `Take care! Come back anytime you'd like to plan or check your tasks.`;
    return { handled: true, state: nextState, reply };
  }

  return null;
}

export function planConverseTurn(
  rawText: string,
  state: DialogState,
  ctx: PlannerContext,
): PlannerOutput {
  const parsed = parseConverseMessage(rawText, ctx.todayStr, ctx.nowMinutes);
  const { slots } = parsed;

  // 1. Safety & warm self-aware conversation work in both typing (Converse) and voice (Aarav / Ananya) modes.
  const social = handleConversational(parsed, state, ctx);
  if (social) return social;

  // 2. Delegate direct workspace/file actions that ConverseView executes natively.
  if (parsed.intent === 'edit_index') {
    return { handled: false, reply: '', state, delegateTo: 'edit_index', targetIndex: slots.targetIndex };
  }
  if (parsed.intent === 'book_index') {
    return { handled: false, reply: '', state, delegateTo: 'book_index', targetIndex: slots.targetIndex };
  }
  if (parsed.intent === 'book_all') {
    return { handled: false, reply: '', state, delegateTo: 'book_all' };
  }

  // 3. Handle choosing between previously offered time slots ("earlier", "later", "option 1").
  if ((parsed.intent === 'choose_option' || slots.optionIndex !== undefined) && state.pendingOptions.length > 0) {
    const idx = slots.optionIndex ?? (slots.optionHint === 'later' ? state.pendingOptions.length - 1 : 0);
    const chosen = state.pendingOptions[idx] ?? state.pendingOptions[0];
    const baseTitle = state.partialSlot?.title || 'Planned task';
    const draft: TaskBookingDraft = {
      title: baseTitle,
      dueDate: chosen.dueDate,
      dueTime: chosen.startTime,
      durationMinutes: state.partialSlot?.durationMinutes,
      priority: computeSmartPriority({
        title: baseTitle,
        dueDate: chosen.dueDate,
        todayStr: ctx.todayStr,
        isUrgent: false,
        isFlexible: false,
        explicit: state.partialSlot?.priority,
      }),
      reminderTime: computeReminderLabel({
        dueDate: chosen.dueDate,
        dueTime: chosen.startTime,
        hasTravel: false,
        hasDeadlineOnly: false,
        todayStr: ctx.todayStr,
      }),
      source: 'message',
    };
    const nextState: DialogState = { ...state, pendingOptions: [], pendingDraft: draft, partialSlot: null };
    return {
      handled: true,
      state: nextState,
      reply: composeDraftPreview(draft, ctx, chosen.remainingMinutes !== undefined ? `This leaves ${formatDuration(chosen.remainingMinutes)} free afterwards.` : undefined),
      quickReplies: ['Confirm', 'Cancel'],
    };
  }

  // 4. Confirm / decline pending booking preview.
  if (state.pendingDraft && parsed.intent === 'confirm') {
    const draft = state.pendingDraft;
    return {
      handled: true,
      state: { ...state, pendingDraft: null, partialSlot: null, pendingOptions: [] },
      reply: '',
      actions: [{ type: 'create_task', draft }],
    };
  }
  if (state.pendingDraft && parsed.intent === 'decline') {
    return {
      handled: true,
      state: { ...state, pendingDraft: null, partialSlot: null, pendingOptions: [] },
      reply: ctx.isVoiceMode
        ? 'No problem at all — I have cancelled that task preview.'
        : 'No problem, I cancelled that task preview. Let me know if you want to try a different time.',
    };
  }

  // 4b. Reschedule / delete existing workspace tasks cleanly.
  if (parsed.intent === 'reschedule_task') {
    const match = findTaskByTitle(ctx.tasks, slots.title);
    if (!match) {
      return {
        handled: true,
        state,
        reply: slots.title
          ? `I could not find an open task matching "${slots.title}". Say "show active tasks" to check the exact name.`
          : 'Which task would you like to reschedule?',
      };
    }
    const whenParts = [slots.date ? friendlyTimePhrase(slots.date, ctx.todayStr) : null, slots.startTime ? `at ${slots.startTime}` : null].filter(Boolean);
    return {
      handled: true,
      state,
      reply: `I found "${match.title}"${match.dueDate ? ` (currently ${match.dueDate}${match.dueTime ? ` at ${match.dueTime}` : ''})` : ''}. To move it${whenParts.length ? ` to ${whenParts.join(' ')}` : ''}, open it from your task list and adjust the date or time — I will never move an existing task silently.`,
      quickReplies: ['Show active tasks'],
    };
  }

  if (parsed.intent === 'delete_task') {
    const match = findTaskByTitle(ctx.tasks, slots.title);
    if (!match) {
      return {
        handled: true,
        state,
        reply: slots.title
          ? `I could not find an open task matching "${slots.title}". Say "show active tasks" to check the exact name.`
          : 'Which task would you like to delete?',
      };
    }
    return {
      handled: true,
      state,
      reply: `I found "${match.title}". For safety, please open it from your task list and confirm Delete there — I never delete tasks directly from chat.`,
      quickReplies: ['Show active tasks'],
    };
  }

  // 4c. Guard clearly invalid dates/times (e.g. "31st February 2027", "25:00").
  if (slots.invalidDateRaw || slots.invalidTimeRaw) {
    const problems: string[] = [];
    if (slots.invalidDateRaw) problems.push(`"${slots.invalidDateRaw}" is not a real calendar date`);
    if (slots.invalidTimeRaw) problems.push(`"${slots.invalidTimeRaw}" is not a valid clock time`);
    return {
      handled: true,
      state,
      reply: `I noticed ${problems.join(' and ')}. Could you share a valid date and time so I can schedule it accurately?`,
    };
  }

  // 5. Modify an active pending preview or partial booking ("actually make it 4:30", "move it to Friday", "keep priority high").
  if ((state.pendingDraft || state.partialSlot) && parsed.intent === 'modify_pending') {
    const base = state.pendingDraft ?? {
      title: state.partialSlot?.title || 'Task',
      dueDate: state.partialSlot?.dueDate || ctx.todayStr,
      dueTime: state.partialSlot?.dueTime,
      priority: state.partialSlot?.priority || 'medium',
      durationMinutes: state.partialSlot?.durationMinutes,
      source: 'message' as const,
    };
    const nextTitle = parsed.isTitleChange && slots.title ? slots.title : base.title;
    const nextDate = slots.date ?? base.dueDate;
    const nextTime = slots.startTime ?? base.dueTime;
    const nextPriority = slots.priority
      ? slots.priority
      : slots.date || slots.isUrgent || slots.isFlexible
        ? computeSmartPriority({
            title: nextTitle,
            dueDate: nextDate,
            todayStr: ctx.todayStr,
            isUrgent: slots.isUrgent,
            isFlexible: slots.isFlexible,
          })
        : base.priority;
    const conflicts = nextTime ? findConflicts(nextDate, nextTime, base.durationMinutes, ctx.tasks, ctx.calendarEvents) : [];
    const draft: TaskBookingDraft = {
      ...base,
      title: nextTitle,
      dueDate: nextDate,
      dueTime: nextTime,
      priority: nextPriority,
      reminderTime: computeReminderLabel({
        dueDate: nextDate,
        dueTime: nextTime,
        hasTravel: false,
        hasDeadlineOnly: false,
        todayStr: ctx.todayStr,
      }),
    };
    let conflictNote: string | undefined;
    if (conflicts.length > 0 && nextTime) {
      const suggestion = findNextOpenSlot(nextDate, timeToMinutes(nextTime) + 30, base.durationMinutes ?? 30, ctx.tasks, ctx.calendarEvents);
      conflictNote = suggestion
        ? `Heads up: that overlaps with "${conflicts[0].title}" (${conflicts[0].start} to ${conflicts[0].end}). ${suggestion.start} to ${suggestion.end} is open instead.`
        : `Heads up: that overlaps with "${conflicts[0].title}" (${conflicts[0].start} to ${conflicts[0].end}).`;
    }
    return {
      handled: true,
      state: { ...state, pendingDraft: draft, partialSlot: null },
      reply: composeDraftPreview(draft, ctx, conflictNote),
      quickReplies: ['Confirm', 'Cancel'],
    };
  }

  // 6. Follow-up answer when we are waiting for missing booking details.
  const isExplicitQuery = /\b(?:show|list|what|which|how\s+many|count|total|tasks?|overdue|upcoming)\b/i.test(rawText);
  if (state.partialSlot && parsed.intent !== 'book_task' && !isExplicitQuery) {
    if (parsed.intent === 'decline') {
      return {
        handled: true,
        state: { ...state, partialSlot: null, pendingOptions: [] },
        reply: 'Alright, I cleared that task. Just let me know whenever you want to add something else.',
      };
    }

    // User says "keep it unscheduled" / "haven't decided yet"
    if (/\b(?:not decided|haven'?t decided|no time yet|unscheduled|just save it|save without|keep it unscheduled|no deadline)\b/i.test(rawText) && state.partialSlot.title) {
      const draft: TaskBookingDraft = {
        title: state.partialSlot.title,
        dueDate: state.partialSlot.dueDate || ctx.todayStr,
        dueTime: undefined,
        priority: 'low',
        durationMinutes: state.partialSlot.durationMinutes,
        source: 'message',
      };
      return {
        handled: true,
        state: { ...state, pendingDraft: null, partialSlot: null },
        reply: '',
        actions: [{ type: 'create_task', draft }],
      };
    }

    const mergedTitle = state.partialSlot.title || slots.title;
    const mergedDate = slots.date || state.partialSlot.dueDate;
    const mergedTime = slots.startTime || state.partialSlot.dueTime;
    const mergedDuration = slots.durationMinutes || state.partialSlot.durationMinutes;

    const missing: string[] = [];
    if (!mergedTitle) missing.push('what the task is');
    if (!mergedDate) missing.push('which day');
    if (!mergedTime) missing.push('what time');

    if (missing.length > 0) {
      return {
        handled: true,
        state: {
          ...state,
          partialSlot: {
            ...state.partialSlot,
            title: mergedTitle,
            dueDate: mergedDate,
            dueTime: mergedTime,
            durationMinutes: mergedDuration,
          },
        },
        reply: `Thank you — I just need ${missing.join(' and ')} to finish setting that up. Or say "keep it unscheduled" if you have not decided yet.`,
        quickReplies: mergedTitle ? ['Keep it unscheduled', 'Cancel'] : ['Cancel'],
      };
    }

    const draft: TaskBookingDraft = {
      title: mergedTitle!,
      dueDate: mergedDate!,
      dueTime: mergedTime!,
      durationMinutes: mergedDuration,
      priority: computeSmartPriority({
        title: mergedTitle!,
        dueDate: mergedDate,
        todayStr: ctx.todayStr,
        isUrgent: slots.isUrgent,
        isFlexible: slots.isFlexible,
        explicit: state.partialSlot.priority,
      }),
      reminderTime: computeReminderLabel({
        dueDate: mergedDate,
        dueTime: mergedTime,
        hasTravel: false,
        hasDeadlineOnly: false,
        todayStr: ctx.todayStr,
      }),
      source: 'message',
    };
    return {
      handled: true,
      state: { ...state, pendingDraft: draft, partialSlot: null, pendingOptions: [] },
      reply: composeDraftPreview(draft, ctx),
      quickReplies: ['Confirm', 'Cancel'],
    };
  }

  // 7. Cancel occurrence / entire series control.
  if (parsed.intent === 'cancel_occurrence' || state.pendingCancelTitle) {
    if (slots.cancelScope === 'single' && state.pendingCancelTitle) {
      return {
        handled: true,
        state: { ...state, pendingCancelTitle: null },
        reply: `Understood — I would cancel only this occurrence of "${state.pendingCancelTitle}" and leave any other occurrences and history untouched. (Open it from your task list to adjust or delete.)`,
      };
    }
    if (slots.cancelScope === 'series' && state.pendingCancelTitle) {
      return {
        handled: true,
        state: { ...state, pendingCancelTitle: null },
        reply: `Got it — to remove "${state.pendingCancelTitle}" completely, open it from your list and choose Delete. I never delete tasks silently without your final confirmation.`,
      };
    }
    const targetTitle = slots.title || state.pendingCancelTitle || 'that task';
    return {
      handled: true,
      state: { ...state, pendingCancelTitle: targetTitle },
      reply: `Would you like to cancel only this occurrence of "${targetTitle}", or remove the task entirely?`,
      quickReplies: ['Only this occurrence', 'Remove entirely'],
    };
  }

  // 8. Missed task recovery (never marks completed silently).
  if (parsed.intent === 'missed_task') {
    const title = slots.title || 'that task';
    return {
      handled: true,
      state: { ...state, lastMissedTitle: title },
      reply: `${parsed.isStressedOrTired ? 'Please do not be hard on yourself — it happens to everyone.' : 'No worries at all — I will keep it incomplete.'}\nFor "${title}", is it still needed, did something get in the way, and would you like to pick a new time for it?`,
      quickReplies: ['Move it to tomorrow', 'Keep it unscheduled'],
    };
  }

  // 9. Avoided / postponed repeatedly -> gentle tiny step.
  if (parsed.intent === 'postpone_or_avoid') {
    const title = slots.title || 'that task';
    return {
      handled: true,
      state,
      reply: `Totally understandable — starting is often the hardest part. Try just a gentle 5-minute first step on "${title}" right now. You can stop right after 5 minutes if you want.`,
      quickReplies: ['What should I do now?', 'Show today tasks'],
    };
  }

  // 10. Progress & pace math ("20% done, spent 10 min, estimate 40 min, due at 13:15").
  if (parsed.intent === 'pace_check' && slots.progressPercent !== undefined) {
    const pct = slots.progressPercent;
    const spent = slots.spentMinutes;
    if (pct <= 0 || spent === undefined) {
      return {
        handled: true,
        state,
        reply: 'Tell me roughly how much is done (like 40%) and how many minutes you have spent so far, and I can check your pace.',
      };
    }
    const expectedTotal = Math.round(spent / (pct / 100));
    const remaining = Math.max(0, expectedTotal - spent);
    const est = slots.durationMinutes;
    const paceLabel = est
      ? expectedTotal > est * 1.15
        ? 'a little slower than planned'
        : expectedTotal < est * 0.85
          ? 'faster than planned'
          : 'right on plan'
      : 'moving steadily';

    const lines = [
      `Your pace is ${paceLabel}.`,
      `- Expected total: about ${formatDuration(expectedTotal)}`,
      `- Estimated time left: about ${formatDuration(remaining)}`,
    ];

    const deadlineMins = slots.deadlineMinutes ?? slots.startMinutes;
    if (deadlineMins !== undefined) {
      const timeLeft = deadlineMins - ctx.nowMinutes;
      if (timeLeft > 0) {
        const diff = timeLeft - remaining;
        if (diff < 0) {
          lines.push(`- Result: at this speed you may finish about ${Math.abs(diff)} min late. Focus on the most important part first, or give yourself a little extra time.`);
        } else {
          lines.push(`- Result: you look on track to finish with about ${diff} min to spare.`);
        }
      }
    }
    return { handled: true, state, reply: lines.join('\n') };
  }

  // 11. Honest past-attempt statistics ("completed 4 of 7 attempts").
  if (parsed.intent === 'stats_check' && slots.attemptsCompleted !== undefined && slots.attemptsTotal !== undefined && slots.attemptsTotal > 0) {
    const done = slots.attemptsCompleted;
    const total = slots.attemptsTotal;
    const rate = Math.round((done / total) * 100);
    return {
      handled: true,
      state,
      reply: `Your past record is ${done} out of ${total} (${rate}%). That describes past tries, not a guarantee for next time. To make the next try smoother, check for likely blockers, resize the estimate if needed, and pick a time that genuinely fits your day.`,
    };
  }

  // 12. Habit timing check (honest when not enough data exists).
  if (parsed.intent === 'habit_check') {
    return {
      handled: true,
      state,
      reply: `I need at least 3 tries in each time of day with a clear lead before recommending your best time. Right now I will always respect whatever time you prefer instead of guessing.`,
    };
  }

  // 13. "What should I do now?" ranking against real workspace tasks.
  if (parsed.intent === 'what_now') {
    const ranked = rankTasksForNow(ctx.tasks, ctx.todayStr);
    if (ranked.length === 0) {
      return {
        handled: true,
        state,
        reply: 'You have no open tasks right now — enjoy the calm space! Let me know if you want to add something new.',
      };
    }
    const top = ranked[0];
    const lines = [
      `${softLead(ctx, state.greetingTurn)} Based on your list${slots.energy === 'low' ? ' and keeping things light' : ''}:`,
      `- Do next: ${top.task.title} (${top.reason})${top.task.dueDate ? ` · ${friendlyTimePhrase(top.task.dueDate, ctx.todayStr)}` : ''}`,
    ];
    if (slots.durationMinutes && slots.durationMinutes <= 15) {
      lines.push(`- Tip: since you have about ${slots.durationMinutes} min free, just start with a quick first step on it.`);
    }
    if (ranked.length > 1) {
      lines.push(`- Up after that: ${ranked.slice(1, 3).map((r) => r.task.title).join('; ')}`);
    }
    return {
      handled: true,
      state: { ...state, greetingTurn: state.greetingTurn + 1 },
      reply: lines.join('\n'),
      quickReplies: [`Done: ${top.task.title}`, 'Show today tasks'],
    };
  }

  // 14. Quick task completion ("done: pay rent" / "finished email").
  if (parsed.intent === 'complete_task') {
    const match = findTaskByTitle(ctx.tasks, slots.title);
    if (!match) {
      return {
        handled: true,
        state,
        reply: slots.title
          ? `I could not find an open task matching "${slots.title}". Say "show active tasks" to check the exact title.`
          : 'Which task did you finish? Say "done: <task name>".',
      };
    }
    const remaining = rankTasksForNow(ctx.tasks.filter((t) => t.id !== match.id), ctx.todayStr);
    const nextNote = remaining.length > 0 ? ` Next up when you are ready: "${remaining[0].task.title}" (${remaining[0].reason}).` : '';
    return {
      handled: true,
      state,
      reply: `Opening completion confirmation for "${match.title}".${nextNote}`,
      actions: [{ type: 'complete_task', task: match }],
    };
  }

  // 15. Start focus check-in ("start write report").
  if (parsed.intent === 'start_timer') {
    const match = findTaskByTitle(ctx.tasks, slots.title);
    const taskName = match?.title || slots.title || 'your task';
    const planned = slots.durationMinutes ?? 25;
    const midpoint = minutesToTime(ctx.nowMinutes + Math.max(5, Math.round(planned / 2)));
    return {
      handled: true,
      state,
      reply: `Starting focus session for "${taskName}". Planned time: ${formatDuration(planned)}. A gentle check-in point is around ${midpoint}. Take it one step at a time.`,
    };
  }

  // 16. Delegate date/period queries, full lists, and uploaded-file questions.
  if (parsed.intent === 'date_query') {
    return { handled: false, reply: '', state, delegateTo: 'date_query' };
  }
  if (parsed.intent === 'list_tasks') {
    return { handled: false, reply: '', state, delegateTo: 'list_tasks' };
  }
  if (parsed.intent === 'doc_question' && ctx.hasUploadedFile) {
    return { handled: false, reply: '', state, delegateTo: 'doc_question' };
  }

  // 17. Booking / scheduling math (actual vs estimate, free windows, deadlines, prep/travel, conflicts, unscheduled).
  if (parsed.intent === 'book_task' || (parsed.intent === 'modify_pending' && !state.pendingDraft && !state.partialSlot && parsed.hasExplicitBookingVerb)) {
    // Recording actual finished duration vs estimate.
    if (slots.actualMinutes !== undefined && slots.durationMinutes !== undefined) {
      return {
        handled: true,
        state,
        reply: `Noted: estimated ${formatDuration(slots.durationMinutes)}, actual ${formatDuration(slots.actualMinutes)}. Keep both for comparison — one completion alone does not mean every future try will take exactly ${formatDuration(slots.actualMinutes)}.`,
      };
    }

    const title = slots.title;
    const dueDate = slots.date;

    // A) Free-window fit check & multi-option tie (user stays in control).
    if (slots.freeWindows.length > 0 && slots.durationMinutes) {
      const targetDate = dueDate || ctx.todayStr;
      const evaluation = evaluateFreeWindows(slots.freeWindows, slots.durationMinutes, targetDate);

      if (evaluation.tooShort) {
        return {
          handled: true,
          state: {
            ...state,
            partialSlot: { title, dueDate: targetDate, durationMinutes: slots.durationMinutes },
          },
          reply: `That slot (${evaluation.tooShort.window.startLabel} to ${evaluation.tooShort.window.endLabel}) is ${formatDuration(evaluation.tooShort.available)}, which is ${formatDuration(evaluation.tooShort.shortfall)} too short for a ${formatDuration(slots.durationMinutes)} task. I did not schedule it yet — would you prefer a longer slot or a smaller first step?`,
          quickReplies: ['Keep it unscheduled', 'Cancel'],
        };
      }

      if (evaluation.options.length === 1) {
        const chosen = evaluation.options[0];
        const draft: TaskBookingDraft = {
          title: title || 'Planned task',
          dueDate: chosen.dueDate,
          dueTime: chosen.startTime,
          durationMinutes: slots.durationMinutes,
          priority: computeSmartPriority({
            title: title || '',
            dueDate: chosen.dueDate,
            todayStr: ctx.todayStr,
            isUrgent: slots.isUrgent,
            isFlexible: slots.isFlexible,
            explicit: slots.priority,
          }),
          reminderTime: computeReminderLabel({
            dueDate: chosen.dueDate,
            dueTime: chosen.startTime,
            hasTravel: Boolean(slots.travelMinutes),
            hasDeadlineOnly: false,
            todayStr: ctx.todayStr,
          }),
          source: 'message',
        };
        return {
          handled: true,
          state: { ...state, pendingDraft: draft, partialSlot: null, pendingOptions: [] },
          reply: composeDraftPreview(
            draft,
            ctx,
            chosen.remainingMinutes !== undefined
              ? `Fits comfortably from ${chosen.startTime} to ${chosen.endTime}, leaving ${formatDuration(chosen.remainingMinutes)} free.`
              : undefined,
          ),
          quickReplies: ['Confirm', 'Cancel'],
        };
      }

      if (evaluation.options.length >= 2) {
        const optLines = evaluation.options.map((opt, i) => `${i + 1}. ${opt.label} (${formatDuration(opt.remainingMinutes ?? 0)} free after)`);
        return {
          handled: true,
          state: {
            ...state,
            pendingOptions: evaluation.options,
            partialSlot: { title, dueDate: targetDate, durationMinutes: slots.durationMinutes, priority: slots.priority },
          },
          reply: `Both slots fit ${title ? `"${title}"` : 'your task'} (${formatDuration(slots.durationMinutes)}):\n${optLines.join('\n')}\nChoose the earlier one to finish sooner, or the later one if it suits your day better. I will not pick for you.`,
          quickReplies: ['Earlier slot', 'Later slot', 'Cancel'],
        };
      }
    }

    // B) Deadline backward-scheduling ("finish by 10:15, needs 20 min").
    if (slots.deadlineMinutes !== undefined && slots.durationMinutes && !slots.startMinutes) {
      const targetDate = dueDate || ctx.todayStr;
      const buffer = slots.durationMinutes <= 15 ? 5 : 10;
      const finishMins = slots.deadlineMinutes - buffer;
      const startMins = finishMins - slots.durationMinutes;
      const startLabel = minutesToTime(startMins);
      const endLabel = minutesToTime(finishMins);
      const draft: TaskBookingDraft = {
        title: title || 'Deadline task',
        dueDate: targetDate,
        dueTime: startLabel,
        durationMinutes: slots.durationMinutes,
        priority: computeSmartPriority({
          title: title || '',
          dueDate: targetDate,
          todayStr: ctx.todayStr,
          isUrgent: slots.isUrgent,
          isFlexible: slots.isFlexible,
          explicit: slots.priority,
        }),
        reminderTime: computeReminderLabel({
          dueDate: targetDate,
          dueTime: startLabel,
          hasTravel: Boolean(slots.travelMinutes),
          hasDeadlineOnly: false,
          todayStr: ctx.todayStr,
        }),
        source: 'message',
      };
      return {
        handled: true,
        state: { ...state, pendingDraft: draft, partialSlot: null, pendingOptions: [] },
        reply: composeDraftPreview(
          draft,
          ctx,
          `Planned for ${startLabel} to ${endLabel} so you finish ${buffer} min before your ${slots.deadlineTime} deadline (not starting at the deadline).`,
        ),
        quickReplies: ['Confirm', 'Cancel'],
      };
    }

    // C) Travel + prep chaining ("at 10:20, 20 min travel, 10 min prep, lasts 25 min").
    if (slots.startMinutes !== undefined && (slots.prepMinutes || slots.travelMinutes)) {
      const targetDate = dueDate || ctx.todayStr;
      const travel = slots.travelMinutes ?? 0;
      const prep = slots.prepMinutes ?? 0;
      const dur = slots.durationMinutes ?? 30;
      const leaveAt = minutesToTime(slots.startMinutes - travel - prep);
      const finishAt = minutesToTime(slots.startMinutes + dur);
      const breakdown: string[] = [];
      if (travel) breakdown.push(`Leave at ${leaveAt} (${formatDuration(travel)} travel)`);
      if (prep) breakdown.push(`Prep ${formatDuration(prep)} before starting`);
      breakdown.push(`Main task: ${slots.startTime} to ${finishAt} (${formatDuration(dur)})`);

      const draft: TaskBookingDraft = {
        title: title || 'Scheduled task',
        dueDate: targetDate,
        dueTime: slots.startTime,
        durationMinutes: dur,
        priority: computeSmartPriority({
          title: title || '',
          dueDate: targetDate,
          todayStr: ctx.todayStr,
          isUrgent: slots.isUrgent,
          isFlexible: slots.isFlexible,
          explicit: slots.priority,
        }),
        reminderTime: computeReminderLabel({
          dueDate: targetDate,
          dueTime: slots.startTime,
          hasTravel: travel > 0,
          hasDeadlineOnly: false,
          todayStr: ctx.todayStr,
        }),
        source: 'message',
      };
      return {
        handled: true,
        state: { ...state, pendingDraft: draft, partialSlot: null, pendingOptions: [] },
        reply: composeDraftPreview(draft, ctx, `Timing plan: ${breakdown.join(' · ')}.`),
        quickReplies: ['Confirm', 'Cancel'],
      };
    }

    // D) Standard booking (with honest unscheduled capture + conflict check).
    const chosenTime = slots.preferredTime || slots.startTime;
    if (!title || !dueDate || (!chosenTime && !slots.deadlineTime)) {
      const missing: string[] = [];
      if (!title) missing.push('what the task is');
      if (!dueDate) missing.push('which day');
      if (!chosenTime && !slots.deadlineTime) missing.push('what time');
      const have: string[] = [];
      if (title) have.push(`task "${title}"`);
      if (dueDate) have.push(friendlyTimePhrase(dueDate, ctx.todayStr));
      if (chosenTime) have.push(`at ${chosenTime}`);

      return {
        handled: true,
        state: {
          ...state,
          partialSlot: {
            title,
            dueDate,
            dueTime: chosenTime,
            durationMinutes: slots.durationMinutes,
            priority: slots.priority,
            recurrence: slots.recurrence,
            recurrenceLabel: slots.recurrenceLabel,
            unscheduledOffered: Boolean(title),
          },
        },
        reply: `${softLead(ctx, state.greetingTurn)} ${have.length ? `I noted ${have.join(' ')}. ` : ''}Could you share ${missing.join(' and ')}?${title ? ' If you have not decided yet, say "keep it unscheduled" and I will not invent a reminder.' : ''}`,
        quickReplies: title ? ['Keep it unscheduled', 'Cancel'] : ['Cancel'],
      };
    }

    const effectiveTime = chosenTime ?? slots.deadlineTime;
    const effectiveDate = dueDate;
    const conflicts = effectiveTime
      ? findConflicts(effectiveDate, effectiveTime, slots.durationMinutes, ctx.tasks, ctx.calendarEvents)
      : [];
    const smartPriority = computeSmartPriority({
      title,
      dueDate: effectiveDate,
      todayStr: ctx.todayStr,
      isUrgent: slots.isUrgent,
      isFlexible: slots.isFlexible,
      explicit: slots.priority,
      recurrence: slots.recurrence,
    });
    const reminderTime = computeReminderLabel({
      dueDate: effectiveDate,
      dueTime: chosenTime,
      dateLabel: slots.dateLabel,
      hasTravel: Boolean(slots.travelMinutes),
      hasDeadlineOnly: Boolean(slots.deadlineTime && !chosenTime),
      todayStr: ctx.todayStr,
    });

    const draft: TaskBookingDraft = {
      title,
      dueDate: effectiveDate,
      dueTime: effectiveTime,
      durationMinutes: slots.durationMinutes,
      priority: smartPriority,
      recurrence: slots.recurrence,
      recurrenceLabel: slots.recurrenceLabel,
      reminderTime,
      source: 'message',
    };

    let note: string | undefined;
    if (conflicts.length > 0 && effectiveTime) {
      const nextOpen = findNextOpenSlot(
        effectiveDate,
        timeToMinutes(effectiveTime) + 30,
        slots.durationMinutes ?? 30,
        ctx.tasks,
        ctx.calendarEvents,
      );
      note = nextOpen
        ? `Note: this overlaps with "${conflicts[0].title}" (${conflicts[0].start} to ${conflicts[0].end}). ${nextOpen.start} to ${nextOpen.end} looks open instead — tell me "make it ${nextOpen.start}" if you prefer that.`
        : `Note: this overlaps with "${conflicts[0].title}" (${conflicts[0].start} to ${conflicts[0].end}).`;
    } else if (slots.preferredTime) {
      note = `Using your stated preference (${slots.preferredTime}) since it fits your plan.`;
    }

    return {
      handled: true,
      state: { ...state, pendingDraft: draft, partialSlot: null, pendingOptions: [] },
      reply: composeDraftPreview(draft, ctx, note),
      quickReplies: ['Confirm', 'Cancel'],
    };
  }

  // Fallback for uploaded file questions.
  if (ctx.hasUploadedFile) {
    return { handled: false, reply: '', state, delegateTo: 'doc_question' };
  }

  const politeFallback = ctx.isVoiceMode
    ? `I am ${ctx.persona}, and I am here to help with your tasks and schedule. You could say something like "add a task to call the dentist tomorrow at 4 pm", or ask "what should I do now?".`
    : `I'm Converse, here to help with your tasks and schedule. Try asking "what tasks do I have tomorrow?", "what should I do now?", or "add a task to review notes tomorrow at 10 am".`;

  return {
    handled: true,
    state,
    reply: politeFallback,
    quickReplies: ['What should I do now?', 'What tasks do I have tomorrow?', 'Add a task'],
  };
}
