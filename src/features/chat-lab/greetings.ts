/** Adaptive greeting replies backed by the shared greeting.json catalog. */

import greetingCatalog from '../../../greeting.json';

type IntentKey = 'greeting' | 'how_are_you' | 'small_talk' | 'welcome_back';

interface GreetingChoice {
  id: string;
  text: string;
  weight?: number;
}

interface LearningConfig {
  reward: number;
  penalty: number;
  minScore: number;
  maxScore: number;
  recentPenalty: number;
}

interface GreetingState {
  scores: Record<string, number>;
  uses: Record<string, number>;
  recent: string[];
}

const catalog = greetingCatalog as {
  learning: LearningConfig;
  intents: Record<IntentKey, { responses: GreetingChoice[] }>;
};

const STORAGE_KEY = 'vido.greeting-learning.v1';
const FALLBACK: Record<IntentKey, string> = {
  greeting: 'Hi there! Good to see you. How can I help today?',
  how_are_you: 'I’m doing well, thanks for asking! What can I help you with today?',
  small_talk: 'Good to see you! I’m up for a chat. What’s on your mind?',
  welcome_back: 'Welcome back! Good to see you again. What should we work on?',
};

const blankState = (): GreetingState => ({ scores: {}, uses: {}, recent: [] });
const clamp = (value: number, low: number, high: number): number =>
  Math.max(low, Math.min(high, value));

function readState(): GreetingState {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(STORAGE_KEY);
    if (!raw) return blankState();
    const parsed = JSON.parse(raw) as Partial<GreetingState>;
    const scores: Record<string, number> = {};
    const uses: Record<string, number> = {};
    for (const [key, value] of Object.entries(parsed.scores ?? {})) {
      if (typeof value === 'number' && Number.isFinite(value)) scores[key] = value;
    }
    for (const [key, value] of Object.entries(parsed.uses ?? {})) {
      if (typeof value === 'number' && Number.isFinite(value)) uses[key] = value;
    }
    return {
      scores,
      uses,
      recent: Array.isArray(parsed.recent) ? parsed.recent.filter((item): item is string => typeof item === 'string') : [],
    };
  } catch {
    return blankState();
  }
}

let state = readState();

function persist(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    }
  } catch {
    // Storage can be disabled; rotation still works for this page session.
  }
}

const choicesFor = (intent: IntentKey): GreetingChoice[] =>
  (catalog.intents[intent]?.responses ?? []).filter((choice) => Boolean(choice?.text?.trim()));

const knownIds = new Set(
  Object.values(catalog.intents).flatMap((group) =>
    group.responses.map((choice) => String(choice.id || choice.text))
  )
);

/** Reply strings for one intent, useful for tests and future UI hints. */
export const greetingTexts = (intent: IntentKey): string[] =>
  choicesFor(intent).map((choice) => choice.text);

/** Map a previously displayed reply back to its catalog id. */
export function findGreetingResponseId(text: string): string | null {
  const value = String(text || '').trim();
  for (const choice of Object.values(catalog.intents).flatMap((group) => group.responses)) {
    if (String(choice.text || '').trim() === value) {
      return String(choice.id || value);
    }
  }
  return null;
}

export const greetingScore = (responseId: string): number => {
  const { minScore, maxScore } = catalog.learning;
  return clamp(state.scores[responseId] ?? 1, minScore, maxScore);
};

/** Nudge one reply's score after an implicit or explicit signal. */
export function adjustGreetingScore(responseId: string, positive: boolean): number | null {
  if (!knownIds.has(responseId)) return null;
  const { reward, penalty, minScore, maxScore } = catalog.learning;
  const current = state.scores[responseId] ?? 1;
  const updated = clamp(current + (positive ? reward : -penalty), minScore, maxScore);
  state = { ...state, scores: { ...state.scores, [responseId]: updated } };
  persist();
  return updated;
}

/**
 * Choose the next reply for an intent. Least-used wins; the last two replies
 * are penalised so a greeting never repeats back-to-back, and learned scores
 * can bring a preferred reply forward sooner.
 */
export function nextGreetingReply(intent: IntentKey): string {
  const choices = choicesFor(intent);
  if (!choices.length) return FALLBACK[intent] ?? '';
  const { minScore, maxScore, recentPenalty } = catalog.learning;
  const recent = state.recent.slice(-2);
  let best: { value: number; id: string; text: string } | null = null;

  for (const choice of choices) {
    const id = String(choice.id || choice.text);
    const score = clamp(state.scores[id] ?? 1, minScore, maxScore);
    const weight = Number(choice.weight ?? 1);
    const novelty = recent.includes(id) ? recentPenalty : 1;
    const pressure = 1 / (1 + (state.uses[id] ?? 0));
    const value = weight * score * novelty * pressure;
    if (!best || value > best.value + 1e-9) best = { value, id, text: choice.text };
  }

  if (!best) return FALLBACK[intent] ?? '';
  const id = best.id;
  state = {
    scores: state.scores,
    uses: { ...state.uses, [id]: (state.uses[id] ?? 0) + 1 },
    recent: [...state.recent, id].slice(-3),
  };
  persist();
  return best.text;
}

/** Clear learned preferences; useful for tests or a user reset. */
export function resetGreetingLearning(): void {
  state = blankState();
  persist();
}
