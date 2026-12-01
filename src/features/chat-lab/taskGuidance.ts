/**
 * Task-grounded Converse reads.
 *
 * The Python answer engine owns the full path when it is available. This
 * module provides the same deterministic task selection and local fallback, so
 * asking "what's the update on X" or "how do I finish X" still works on a
 * machine without the Python service.
 */
import type { SampleTask, TaskCategory, TaskPriority } from '../../data/sampleTasks';
import type { PythonTaskInput } from '../ml-lab/pythonApi';
import { getTodayDateString } from '../../utils/dateUtils';
import { bestProceduralGuide, formatProceduralGuide } from './proceduralAnswers';

const BOOKING_START = /^\s*(?:(?:please\s+)?(?:book|schedule|create|add|set\s*up|remind\s+me)\b)/i;
const TASK_NOUN = /\b(?:task|tasks|to-?do|todos?|checklist|errand|errands|deadline|deadlines)\b/i;
const REFERENCE = /\b(?:it|this|that|my|mine|last|previous|current)\b/i;
const STATUS_INTENT =
  /\b(?:update|updates|status|progress|state|due|deadline|when|completed|complete|finished|done|overdue|upcoming|today|show|list|which|what|tell(?:\s+me)?|about|have|all|any|give)\b/i;
const HELP_INTENT =
  /\b(?:how|steps?|guide|complete|finish|get\s+done|work\s+on|next|help|tutorial)\b/i;

const STOP_WORDS = new Set([
  'about', 'active', 'all', 'an', 'and', 'any', 'are', 'book', 'can',
  'checklist', 'complete', 'completed', 'deadline', 'deadlines', 'do',
  'does', 'done', 'due', 'errand', 'errands', 'finish', 'finished', 'for',
  'from', 'get', 'give', 'help', 'how', 'is', 'it', 'latest', 'list',
  'me', 'my', 'next', 'of', 'on', 'or', 'overdue', 'progress', 'show',
  'state', 'status', 'steps', 'task', 'tasks', 'tell', 'that', 'the',
  'this', 'to', 'today', 'todo', 'todos', 'update', 'updates', 'upcoming',
  'was', 'what', 'when', 'which', 'who', 'with', 'work', 'working', 'you',
]);

const clean = (value: unknown): string =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();

const tokens = (value: unknown): Set<string> =>
  new Set(
    String(value ?? '')
      .toLowerCase()
      .match(/[a-z0-9]+/g)
      ?.filter((token) => token.length > 2 && !STOP_WORDS.has(token)) ?? []
  );

export const serializeTask = (task: SampleTask): PythonTaskInput => ({
  id: task.id,
  title: task.title,
  ...(task.description ? { description: task.description } : {}),
  ...(task.startDate ? { startDate: task.startDate } : {}),
  dueDate: task.dueDate,
  ...(task.dueTime ? { dueTime: task.dueTime } : {}),
  ...(task.priority ? { priority: task.priority } : {}),
  state: task.state,
  category: task.category,
  ...(task.completedAt ? { completedAt: task.completedAt } : {}),
  ...(task.isArchived ? { isArchived: true } : {}),
  ...(task.checkpoints?.length
    ? { checkpointNotes: task.checkpoints.map((checkpoint) => clean(checkpoint.note)).filter(Boolean).slice(0, 8) }
    : {}),
  ...(task.flowchart?.nodes.length
    ? { steps: task.flowchart.nodes.map((node) => clean(node.label)).filter(Boolean).slice(0, 10) }
    : {}),
});

/** Build a compact task snapshot for a chat turn, including the last touched task. */
export const buildTaskContext = (
  tasks: SampleTask[] | undefined,
  lastTask?: SampleTask | null
): PythonTaskInput[] => {
  const byId = new Map<string, PythonTaskInput>();
  for (const task of [...(tasks ?? []), lastTask]) {
    if (!task) continue;
    const serialised = serializeTask(task);
    const key = serialised.id || serialised.title.toLowerCase();
    if (!byId.has(key)) byId.set(key, serialised);
  }
  // Lists are intentionally unlimited: the workspace may hold a long plan and
  // the user asked for complete answers, not a truncated preview.
  return Array.from(byId.values());
};

export const wantsTaskGuidance = (question: string, tasks: PythonTaskInput[]): boolean => {
  const text = clean(question);
  if (!text || !tasks.length || BOOKING_START.test(text)) return false;
  const mentionsTask =
    TASK_NOUN.test(text) ||
    REFERENCE.test(text) ||
    selectTaskForQuestion(text, tasks) !== null;
  return mentionsTask && (STATUS_INTENT.test(text) || HELP_INTENT.test(text));
};

export const selectTaskForQuestion = (
  question: string,
  tasks: PythonTaskInput[]
): PythonTaskInput | null => {
  const queryTokens = tokens(question);
  const lowerQuestion = String(question ?? '').toLowerCase();
  let best: { score: number; task: PythonTaskInput } | null = null;

  for (const task of tasks) {
    const title = clean(task.title);
    const titleTokens = tokens(title);
    if (!titleTokens.size) continue;
    const overlap = [...queryTokens].filter((token) => titleTokens.has(token)).length;
    let score = overlap * 12;
    if (title && lowerQuestion.includes(title.toLowerCase())) score += 100;
    if (task.id && lowerQuestion.includes(String(task.id).toLowerCase())) score += 100;
    score += Math.min(3, [...queryTokens].filter((token) => tokens(task.description).has(token)).length);
    if (score > 0 && (!best || score > best.score)) best = { score, task };
  }

  if (best && (best.score >= 12 || clean(best.task.title).toLowerCase() !== '' && lowerQuestion.includes(clean(best.task.title).toLowerCase()))) {
    return best.task;
  }

  const visible = tasks.filter((task) => !task.isArchived);
  if (visible.length === 1 && REFERENCE.test(String(question ?? ''))) return visible[0];
  return null;
};

const dueLabel = (task: PythonTaskInput): string => {
  if (!task.dueDate) return '';
  return ` due ${task.dueDate}${task.dueTime ? ` at ${task.dueTime}` : ''}`;
};

const taskStateLabel = (task: PythonTaskInput): string => {
  if (task.isArchived) {
    return task.state === 'completed' ? 'archived, complete' : 'archived';
  }
  return task.state === 'completed' ? 'complete' : 'active';
};

const taskLine = (task: PythonTaskInput, index: number): string => {
  const details = [`${taskStateLabel(task)}${dueLabel(task)}`];
  if (task.priority) details.push(`priority ${clean(task.priority)}`);
  if (task.category) details.push(`category ${clean(task.category)}`);
  return `${index}. “${clean(task.title)}” — ${details.join('; ')}.`;
};

const numberedTasks = (items: PythonTaskInput[]): string =>
  items.map((task, index) => taskLine(task, index + 1)).join('\n');

const statusAnswer = (question: string, tasks: PythonTaskInput[]): string => {
  const lower = String(question ?? '').toLowerCase();
  const visible = tasks.filter((task) => task && clean(task.title));
  const archived = visible.filter((task) => task.isArchived);
  const unarchived = visible.filter((task) => !task.isArchived);
  const active = unarchived.filter((task) => task.state !== 'completed');
  const completed = unarchived.filter((task) => task.state === 'completed');
  const selected = selectTaskForQuestion(question, visible);

  if (selected) {
    const parts = [`“${clean(selected.title)}” is ${taskStateLabel(selected)}.`];
    if (selected.dueDate) parts.push(`Due ${selected.dueDate}${selected.dueTime ? ` at ${selected.dueTime}` : ''}.`);
    if (selected.priority) parts.push(`Priority: ${clean(selected.priority)}.`);
    if (selected.category) parts.push(`Category: ${clean(selected.category)}.`);
    const notes = (selected.checkpointNotes ?? []).filter(Boolean);
    if (notes.length) parts.push(`Latest update: ${notes[notes.length - 1]}.`);
    if (selected.completedAt) parts.push(`Completed on ${clean(selected.completedAt)}.`);
    return parts.join(' ');
  }

  if (/\b(?:how many|count|number)\b/.test(lower)) {
    const archivedPart = archived.length
      ? ` and ${archived.length} archived ${archived.length === 1 ? 'task' : 'tasks'}`
      : '';
    return `You have ${active.length} active ${active.length === 1 ? 'task' : 'tasks'}, ${completed.length} completed ${completed.length === 1 ? 'task' : 'tasks'}${archivedPart}.`;
  }
  if (/\b(?:archived|archive)\b/.test(lower)) {
    if (!archived.length) return 'No tasks are archived.';
    return `Archived:\n${numberedTasks(archived)}`;
  }
  if (/\b(?:completed|finished|done)\b/.test(lower)) {
    if (!completed.length) return 'No tasks are marked complete yet.';
    return `Completed:\n${numberedTasks(completed)}`;
  }
  if (/\b(?:overdue|late)\b/.test(lower)) {
    const today = getTodayDateString();
    const overdue = active.filter((task) => task.dueDate && task.dueDate < today);
    if (!overdue.length) return 'No active tasks are overdue.';
    return `Overdue:\n${numberedTasks(overdue)}`;
  }
  if (/\btoday\b/.test(lower)) {
    const today = getTodayDateString();
    const dueToday = active.filter((task) => task.dueDate === today);
    if (!dueToday.length) return 'No active tasks are due today.';
    return `Due today:\n${numberedTasks(dueToday)}`;
  }
  if (/\bupcoming\b/.test(lower)) {
    const today = getTodayDateString();
    const upcoming = active.filter((task) => task.dueDate && task.dueDate >= today);
    if (!upcoming.length) return 'No active tasks have a future due date.';
    return `Upcoming:\n${numberedTasks(upcoming)}`;
  }
  if (!visible.length) return 'You do not have any tasks to update yet.';
  if (/\ball\b/.test(lower)) {
    return `All ${visible.length} ${visible.length === 1 ? 'task' : 'tasks'}:\n${numberedTasks(visible)}`;
  }
  if (!active.length) {
    const plural = completed.length === 1 ? 'task is' : 'tasks are';
    const archivedPart = archived.length ? ` ${archived.length} archived.` : '';
    return `All ${completed.length} ${plural} complete:\n${numberedTasks(completed)}${archivedPart}`;
  }
  const extraParts: string[] = [];
  if (completed.length) extraParts.push(`${completed.length} completed`);
  if (archived.length) extraParts.push(`${archived.length} archived`);
  const extra = extraParts.length ? ` You also have ${extraParts.join(' and ')}.` : '';
  return `You have ${active.length} active ${active.length === 1 ? 'task' : 'tasks'}:\n${numberedTasks(active)}${extra}`;
};

const stepsFromTask = (task: PythonTaskInput): string[] => {
  const steps: string[] = [];
  const add = (value: unknown) => {
    const text = clean(value).replace(/[ .;:]+$/, '');
    if (text && !steps.some((item) => item.toLowerCase() === text.toLowerCase())) steps.push(text);
  };
  (task.steps ?? []).forEach(add);
  if (task.description) String(task.description).split(/(?<=[.!?;])\s+/).forEach(add);
  if (!steps.length) {
    return [];
  }
  return steps.slice(0, 5);
};

/** Browser-only fallback; no network access and no source metadata in replies. */
export const localTaskGuidanceAnswer = (
  question: string,
  tasks: PythonTaskInput[]
): string | null => {
  if (!wantsTaskGuidance(question, tasks)) return null;
  const selected = selectTaskForQuestion(question, tasks);
  if (HELP_INTENT.test(String(question ?? ''))) {
    if (!selected) return 'Tell me which task you want to complete, and I’ll lay out the steps.';
    const title = clean(selected.title);
    const guide = bestProceduralGuide(title, 16);
    if (guide) {
      const answer = formatProceduralGuide(guide, title);
      return selected.state === 'completed'
        ? `“${title}” is already marked complete. For reference:\n${answer}`
        : answer;
    }
    const steps = stepsFromTask(selected);
    if (!steps.length) {
      const stateNote = selected.state === 'completed' ? ' It is already marked complete.' : '';
      return `I don’t have a specific guide for “${title}” yet.${stateNote} Add a description or checklist to the task and I can use those details, or tell me what the task involves.`;
    }
    const notes = (selected.checkpointNotes ?? []).filter(Boolean);
    const parts = [`To finish “${title}”:`, ...steps.map((step, index) => `${index + 1}) ${step}.`)];
    if (selected.state === 'completed') parts.unshift(`“${title}” is already marked complete. For reference:`);
    if (notes.length) parts.push(`You have already noted: ${notes[notes.length - 1]}.`);
    return parts.join(' ');
  }
  return statusAnswer(question, tasks);
};

export interface ChatHistoryTurnLike {
  question: string;
  answer: string;
}

// The Python side owns the place list and typo handling. The client only has
// to notice that a turn might state a location, then pass the sentence through
// so "germant" and "suppose if i am germany then" can be resolved there.
const LOCATION_CUE =
  /(?:suppose\s+(?:if\s+)?i\s+am(?:\s+in)?|what\s+if\s+i\s+am(?:\s+in)?|if\s+i\s+am(?:\s+in)?|i\s+am(?:\s+in)?|i'm(?:\s+in)?|from|in|based\s+in|living\s+in|located\s+in|here\s+in)\s+(?:the\s+)?[a-z][\w.'-]*/i;

const mentionsLocation = (text: string): boolean => LOCATION_CUE.test(clean(text));

/**
 * Keep the latest sentence that may state a location. Python canonicalises it,
 * so a later "tell me how to do it" still follows "I am from India" or a typo.
 */
export const rememberUserLocation = (
  question: string,
  history: ChatHistoryTurnLike[]
): string | null => {
  if (mentionsLocation(question)) return question;
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const text = history[index]?.question ?? '';
    if (mentionsLocation(text)) return text;
  }
  return null;
};

/** A deterministic task edit parsed from conversational wording. */
export interface TaskMutation {
  task: SampleTask | null;
  reply: string;
  patch?: Partial<SampleTask>;
}

const MUTATION_START =
  /^(?:(?:ok|okay|so|please|now|also|alright)\s+)*(?:(?:can|could)\s+you\s+(?:please\s+)?)?(?:change|set(?!\s+up)|update|make|mark|move|reschedule|push)\b/i;
const MUTATION_FIELDS: Array<{ field: 'priority' | 'category' | 'state' | 'dueDate' | 'dueTime' | 'startDate'; pattern: RegExp }> = [
  { field: 'dueTime', pattern: /\b(?:due\s+time|time)\b/i },
  { field: 'dueDate', pattern: /\b(?:due\s*date|deadline|due)\b/i },
  { field: 'startDate', pattern: /\bstart(?:\s+date)?\b/i },
  { field: 'priority', pattern: /\bpriority\b/i },
  { field: 'category', pattern: /\bcategory\b/i },
  { field: 'state', pattern: /\b(?:state|status|complete|completed|done|finished|reopen|reopened|active)\b/i },
];

const parsePriority = (value: string): TaskPriority | 'clear' | null => {
  if (/\b(?:no|none|without)\b|\bclear\b/i.test(value)) return 'clear';
  if (/\b(?:high|urgent|critical|important)\b/i.test(value)) return 'high';
  if (/\bmedium\b/i.test(value)) return 'medium';
  if (/\blow\b/i.test(value)) return 'low';
  return null;
};

const parseCategory = (value: string): TaskCategory | null => {
  if (/\b(?:work|professional|office)\b/i.test(value)) return 'work';
  if (/\b(?:home|household|living)\b/i.test(value)) return 'home';
  if (/\bpersonal\b/i.test(value)) return 'personal';
  return null;
};

const parseDate = (value: string, now: Date): string | null => {
  const iso = value.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (iso) return iso[1];
  if (/\btomorrow\b/i.test(value)) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    return getTodayDateString(date);
  }
  if (/\bnext\s+week\b/i.test(value)) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7);
    return getTodayDateString(date);
  }
  if (/\btoday\b/i.test(value)) return getTodayDateString(now);
  const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const weekday = value.toLowerCase().match(/\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/);
  if (weekday) {
    const target = weekdays.indexOf(weekday[1]);
    const delta = (target - now.getDay() + 7) % 7 || 7;
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + delta);
    return getTodayDateString(date);
  }
  return null;
};

const parseTime = (value: string): string | null => {
  const withoutDate = value.replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ');
  const match = withoutDate.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = match[2] ?? '00';
  if (match[3]) {
    if (hour === 12) hour = 0;
    if (/pm/i.test(match[3])) hour += 12;
  }
  if (hour > 23 || Number(minute) > 59) return null;
  return `${String(hour).padStart(2, '0')}:${minute}`;
};

const findTaskInHistory = (history: ChatHistoryTurnLike[], tasks: SampleTask[]): SampleTask | null => {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const turn = history[index];
    const text = `${turn.question ?? ''} ${turn.answer ?? ''}`.toLowerCase();
    const mentioned = tasks.filter((task) => {
      const title = clean(task.title).toLowerCase();
      return title.length > 3 && text.includes(title);
    });
    if (mentioned.length === 1) return mentioned[0];
  }
  return null;
};

const stripMutationWords = (question: string): string =>
  clean(question)
    .replace(MUTATION_START, ' ')
    .replace(/\b(?:priority|category|status|state|due(?:\s*date|\s*time)?|deadline|start(?:\s*date)?|time)\b/gi, ' ')
    .replace(
      /\b(?:high|medium|low|urgent|critical|important|work|home|personal|complete|completed|done|finished|active|reopen|reopened|today|tomorrow)\b/gi,
      ' '
    )
    .replace(/\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\b/gi, ' ')
    .replace(/\b(?:to|of|for|the|a|an|is|on|at)\b/gi, ' ')
    .trim();

const resolveMutationTask = (
  question: string,
  tasks: SampleTask[],
  history: ChatHistoryTurnLike[]
): SampleTask | null => {
  const inputs = tasks.map(serializeTask);
  const byKey = new Map(tasks.map((task) => [`${task.id ?? ''}|${clean(task.title).toLowerCase()}`, task]));
  const selected = selectTaskForQuestion(stripMutationWords(question), inputs);
  if (selected) {
    const key = `${selected.id ?? ''}|${clean(selected.title).toLowerCase()}`;
    const match = byKey.get(key);
    if (match) return match;
  }
  if (REFERENCE.test(question)) {
    const visible = tasks.filter((task) => !task.isArchived);
    if (visible.length === 1) return visible[0];
  }
  return findTaskInHistory(history, tasks);
};

/** The one-line reply that asks the user for a missing mutation value. */
const pendingMutationPrefix = (history: ChatHistoryTurnLike[]): string | null => {
  const latest = history[history.length - 1]?.answer ?? '';
  const answer = clean(latest);
  if (/^What category should I set for\b/i.test(answer)) return 'change category';
  if (/^What priority should I set for\b/i.test(answer)) return 'change priority';
  if (/^What time should I set for\b/i.test(answer)) return 'change time';
  if (/^What date should I set for\b/i.test(answer)) return 'change due date';
  if (/^Should .+ be marked complete or active\?$/i.test(answer)) return 'mark';
  return null;
};

/**
 * Handles follow-ups such as "ok change priority to high" after the user has
 * just asked about a task. A bare "home" immediately after a category question
 * is treated the same way, so it never falls through to encyclopedia routing.
 */
export const findTaskMutation = (
  question: string,
  tasks: SampleTask[],
  history: ChatHistoryTurnLike[] = [],
  now: Date = new Date()
): TaskMutation | null => {
  const original = clean(question);
  if (!tasks.length) return null;

  const pending = MUTATION_START.test(original) ? null : pendingMutationPrefix(history);
  const text = pending ? `${pending} ${original}` : original;
  if (!MUTATION_START.test(text)) return null;

  const match = MUTATION_FIELDS.map((entry) => ({ ...entry, found: entry.pattern.exec(text) }))
    .filter((entry) => entry.found)
    .sort((a, b) => (a.found?.index ?? 0) - (b.found?.index ?? 0))[0];
  if (!match?.found) return null;

  const field = match.field;
  const value = text.slice((match.found.index ?? 0) + match.found[0].length);
  const task = resolveMutationTask(text, tasks, history);
  const title = task ? clean(task.title) : '';

  if (!task) {
    return { task: null, reply: 'Which task should I update?' };
  }

  if (field === 'priority') {
    const priority = parsePriority(value);
    if (!priority) {
      return { task, reply: `What priority should I set for “${title}” — high, medium, or low?` };
    }
    if (priority === 'clear') {
      return { task, reply: `Cleared the priority for “${title}”.`, patch: { priority: undefined } };
    }
    return { task, reply: `Updated “${title}” priority to ${priority}.`, patch: { priority } };
  }

  if (field === 'category') {
    const category = parseCategory(value);
    if (!category) {
      return { task, reply: `What category should I set for “${title}” — personal, home, or work?` };
    }
    return { task, reply: `Updated “${title}” category to ${category}.`, patch: { category } };
  }

  if (field === 'state') {
    const completed = /\b(?:complete|completed|done|finished)\b/i.test(value);
    const active = /\b(?:active|reopen|reopened|incomplete|not\s+done)\b/i.test(value);
    if (completed === active) {
      return { task, reply: `Should “${title}” be marked complete or active?` };
    }
    return {
      task,
      reply: completed ? `Marked “${title}” complete.` : `Reopened “${title}”.`,
      patch: completed
        ? { state: 'completed', completedAt: new Date().toISOString() }
        : { state: 'active', completedAt: undefined },
    };
  }

  if (field === 'dueTime') {
    const time = parseTime(value);
    if (!time) return { task, reply: `What time should I set for “${title}”?` };
    return { task, reply: `Updated “${title}” time to ${time}.`, patch: { dueTime: time } };
  }

  const date = parseDate(value, now);
  if (!date) return { task, reply: `What date should I set for “${title}”?` };
  const label = field === 'startDate' ? 'start date' : 'due date';
  return { task, reply: `Updated “${title}” ${label} to ${date}.`, patch: { [field]: date } };
};

type TaskTitleLike = { title?: string | null };

interface NumberedTaskEntry {
  index: number;
  title: string;
}

interface OrdinalReference {
  start: number;
  length: number;
  value: number;
}

const ORDINAL_VALUES: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14,
  fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20,
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7,
  eighth: 8, ninth: 9, tenth: 10, eleventh: 11, twelfth: 12,
  last: -1, latest: -1,
};

const ORDINAL_WORDS =
  'first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|last|latest';
const CARDINAL_WORDS =
  'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty';

const ORDINAL_PATTERNS: RegExp[] = [
  /#\s*(\d{1,3})\b/i,
  /\b(?:task|item|entry)\s*(?:number\s*)?#?(\d{1,3})\b/i,
  new RegExp(`\\bnumber\\s+(\\d{1,3}|${CARDINAL_WORDS}|${ORDINAL_WORDS})\\b`, 'i'),
  /\b(\d{1,3})(?:st|nd|rd|th)(?:\s+(?:one|task|item|entry))\b/i,
  /\b(\d{1,3})(?:st|nd|rd|th)\b(?=[?.!,]|$)/i,
  new RegExp(`\\b(${ORDINAL_WORDS})(?:\\s+(?:one|task|item|entry))\\b`, 'i'),
  new RegExp(`\\b(${ORDINAL_WORDS})\\b(?=[?.!,]|$)`, 'i'),
];

const knownTaskTitles = (tasks: TaskTitleLike[]): string[] =>
  Array.from(
    new Set(
      tasks
        .map((task) => clean(task.title).toLowerCase())
        .filter((title) => title.length > 0)
    )
  );

const isKnownTaskTitle = (title: string, titles: string[]): boolean =>
  titles.length === 0 || titles.includes(clean(title).toLowerCase());

const parseNumberedTaskEntries = (
  answer: string,
  titles: string[]
): NumberedTaskEntry[] => {
  const entries: NumberedTaskEntry[] = [];
  const text = String(answer ?? '').replace(/\r\n/g, '\n');
  for (const rawLine of text.split('\n')) {
    const match = rawLine.match(/^\s*(\d{1,3})[.)]\s+(.*)$/);
    if (!match) continue;
    const quoted = match[2].match(/[“"]([^”"]+)[”"]/);
    const title = quoted
      ? clean(quoted[1])
      : clean(match[2].split(/\s+[—–-]\s+/)[0]).replace(/[.;:]+$/, '');
    if (title && isKnownTaskTitle(title, titles)) {
      entries.push({ index: Number(match[1]), title });
    }
  }
  return entries;
};

const findLatestNumberedTaskEntries = (
  history: ChatHistoryTurnLike[],
  titles: string[]
): NumberedTaskEntry[] => {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const entries = parseNumberedTaskEntries(history[index]?.answer ?? '', titles);
    if (entries.length) return entries;
  }
  return [];
};

const findLatestSingleTaskTitle = (
  history: ChatHistoryTurnLike[],
  titles: string[]
): string | null => {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const answer = String(history[index]?.answer ?? '');
    const quoted = Array.from(answer.matchAll(/[“"]([^”"]+)[”"]/g))
      .map((match) => clean(match[1]))
      .filter((title) => isKnownTaskTitle(title, titles));
    if (quoted.length === 1) return quoted[0];
  }
  return null;
};

const findOrdinalReference = (text: string): OrdinalReference | null => {
  let best: OrdinalReference | null = null;
  for (const pattern of ORDINAL_PATTERNS) {
    const match = pattern.exec(text);
    if (!match) continue;
    const raw = match[1].toLowerCase();
    const value = /^\d+$/.test(raw) ? Number(raw) : ORDINAL_VALUES[raw] ?? null;
    if (value === null || value === 0) continue;
    if (!best || match.index < best.start) {
      best = { start: match.index, length: match[0].length, value };
    }
  }
  return best;
};

/**
 * Turn "tell me about 2nd one" into a task-grounded question by resolving the
 * index against the most recent numbered task list in the chat history.
 * Explicit task names and booking requests are left untouched.
 */
export const resolveTaskReferenceQuestion = (
  question: string,
  history: ChatHistoryTurnLike[] = [],
  tasks: TaskTitleLike[] = []
): string => {
  const original = String(question ?? '').trim();
  const text = clean(original);
  if (!text || BOOKING_START.test(text)) return original;

  const titles = knownTaskTitles(tasks);
  const lower = text.toLowerCase();
  if (titles.some((title) => lower.includes(title))) return original;

  const entries = findLatestNumberedTaskEntries(history, titles);
  const ordinal = findOrdinalReference(text);
  if (ordinal && entries.length) {
    const entry =
      ordinal.value === -1 ? entries[entries.length - 1] : entries[ordinal.value - 1];
    if (entry) {
      return `${text.slice(0, ordinal.start)}“${entry.title}”${text.slice(
        ordinal.start + ordinal.length
      )}`.trim();
    }
  }

  const pronoun = /\b(?:it|this|that)\b/i.exec(text);
  if (pronoun) {
    const single =
      findLatestSingleTaskTitle(history, titles) ??
      (entries.length === 1 ? entries[0].title : null);
    if (single) {
      return `${text.slice(0, pronoun.index)}“${single}”${text.slice(
        pronoun.index + pronoun[0].length
      )}`.trim();
    }
  }

  return original;
};
