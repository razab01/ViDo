/**
 * Task-grounded Converse reads.
 *
 * The Python answer engine owns the full path when it is available. This
 * module provides the same deterministic task selection and local fallback, so
 * asking "what's the update on X" or "how do I finish X" still works on a
 * machine without the Python service.
 */
import type { SampleTask } from '../../data/sampleTasks';
import type { PythonTaskInput } from '../ml-lab/pythonApi';

const BOOKING_START = /^\s*(?:(?:please\s+)?(?:book|schedule|create|add|set\s*up|remind\s+me)\b)/i;
const TASK_NOUN = /\b(?:task|tasks|to-?do|todos?|checklist|errand|errands|deadline|deadlines)\b/i;
const REFERENCE = /\b(?:it|this|that|my|mine|last|previous|current)\b/i;
const STATUS_INTENT =
  /\b(?:update|updates|status|progress|state|due|deadline|when|completed|complete|finished|done|overdue|upcoming|today|show|list|which|what|tell\s+me\s+about)\b/i;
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
    if (!task || task.isArchived) continue;
    const serialised = serializeTask(task);
    const key = serialised.id || serialised.title.toLowerCase();
    if (!byId.has(key)) byId.set(key, serialised);
  }
  return Array.from(byId.values()).slice(0, 12);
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

const summary = (task: PythonTaskInput): string => {
  const state = task.state === 'completed' ? 'complete' : 'active';
  return `“${clean(task.title)}” (${state}${dueLabel(task)})`;
};

const statusAnswer = (question: string, tasks: PythonTaskInput[]): string => {
  const lower = String(question ?? '').toLowerCase();
  const visible = tasks.filter((task) => !task.isArchived);
  const active = visible.filter((task) => task.state !== 'completed');
  const completed = visible.filter((task) => task.state === 'completed');
  const selected = selectTaskForQuestion(question, visible);

  if (selected) {
    const state = selected.state === 'completed' ? 'complete' : 'active';
    const parts = [`“${clean(selected.title)}” is ${state}.`];
    if (selected.dueDate) parts.push(`Due ${selected.dueDate}${selected.dueTime ? ` at ${selected.dueTime}` : ''}.`);
    if (selected.priority) parts.push(`Priority: ${clean(selected.priority)}.`);
    if (selected.category) parts.push(`Category: ${clean(selected.category)}.`);
    const notes = (selected.checkpointNotes ?? []).filter(Boolean);
    if (notes.length) parts.push(`Latest update: ${notes[notes.length - 1]}.`);
    if (selected.completedAt) parts.push(`Completed on ${clean(selected.completedAt)}.`);
    return parts.join(' ');
  }

  if (/\b(?:how many|count|number)\b/.test(lower)) {
    return `You have ${active.length} active ${active.length === 1 ? 'task' : 'tasks'} and ${completed.length} completed ${completed.length === 1 ? 'task' : 'tasks'}.`;
  }
  if (/\b(?:completed|finished|done)\b/.test(lower)) {
    if (!completed.length) return 'No tasks are marked complete yet.';
    return `Completed: ${completed.slice(0, 6).map(summary).join(', ')}.`;
  }
  if (!visible.length) return 'You do not have any tasks to update yet.';
  if (!active.length) {
    return `All ${completed.length} ${completed.length === 1 ? 'task is' : 'tasks are'} complete: ${completed.slice(0, 6).map(summary).join(', ')}.`;
  }
  const extra = completed.length ? ` You have ${completed.length} completed.` : '';
  return `You have ${active.length} active ${active.length === 1 ? 'task' : 'tasks'}: ${active.slice(0, 6).map(summary).join(', ')}.${extra}`;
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
    const title = clean(task.title) || 'this task';
    add(`Clarify what ${title} needs`);
    add(`Work through the main items for ${title}`);
    add(`Check the result against the deadline and mark ${title} complete`);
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
    if (selected.state === 'completed') return `“${clean(selected.title)}” is already marked complete.`;
    const steps = stepsFromTask(selected);
    const notes = (selected.checkpointNotes ?? []).filter(Boolean);
    const parts = [`To finish “${clean(selected.title)}”:`, ...steps.map((step, index) => `${index + 1}) ${step}.`)];
    if (notes.length) parts.push(`You have already noted: ${notes[notes.length - 1]}.`);
    return parts.join(' ');
  }
  return statusAnswer(question, tasks);
};
