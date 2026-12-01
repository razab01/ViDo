/**
 * Deterministic procedural how-to answers for the browser fallback.
 *
 * The curated guides live in a shared local knowledge base. A light keyword
 * scorer picks the best guide and a template renders it, so answers stay
 * grounded without a generative model or an external API.
 */

import guideData from '../../../data/procedural_guides.json';

export interface ProceduralGuide {
  title: string;
  aliases?: string[];
  keywords?: string[];
  summary?: string;
  materials?: string[];
  steps: string[];
  tip?: string;
  sources?: { title: string; url: string }[];
  locationNeutral?: boolean;
}

const GUIDES = guideData as unknown as ProceduralGuide[];

const PROCEDURAL =
  /\b(?:how|steps?|guide|recipe|make|bake|cook|prepare|fix|change|clean|write|draft|send|brew|set\s*up|start|do)\b/i;

const STOP_WORDS = new Set([
  'about', 'after', 'again', 'all', 'also', 'an', 'and', 'any', 'are',
  'can', 'could', 'do', 'does', 'for', 'from', 'get', 'give', 'have',
  'help', 'how', 'i', 'in', 'is', 'it', 'me', 'my', 'of', 'on', 'or',
  'please', 'should', 'some', 'that', 'the', 'this', 'to', 'task',
  'tasks', 'tell', 'then', 'there', 'these', 'they', 'up', 'use', 'want',
  'was', 'what', 'when', 'where', 'which', 'who', 'with', 'would', 'you', 'your',
]);

const clean = (value: unknown): string => String(value ?? '').replace(/\s+/g, ' ').trim();

const tokens = (value: unknown): Set<string> =>
  new Set(
    String(value ?? '')
      .toLowerCase()
      .match(/[a-z0-9]+/g)
      ?.filter((token) => token.length > 2 && !STOP_WORDS.has(token)) ?? []
  );

export const wantsProceduralAnswer = (question: string): boolean => {
  const text = clean(question);
  return Boolean(text && PROCEDURAL.test(text));
};

const scoreGuide = (question: string, guide: ProceduralGuide): number => {
  const questionTokens = tokens(question);
  if (!questionTokens.size) return 0;

  const aliases = (guide.aliases ?? []).map(clean).filter(Boolean);
  const keywords = (guide.keywords ?? []).map(clean).filter(Boolean);
  const aliasTokens = tokens(aliases.join(' '));
  const titleTokens = tokens(guide.title);
  const keywordTokens = tokens(keywords.join(' '));

  let score = 0;
  for (const token of questionTokens) {
    if (aliasTokens.has(token)) score += 8;
    if (titleTokens.has(token)) score += 5;
    if (keywordTokens.has(token)) score += 3;
  }

  const lowerQuestion = clean(question).toLowerCase();
  for (const phrase of [...aliases, clean(guide.title)]) {
    if (phrase && lowerQuestion.includes(phrase.toLowerCase())) score += 25;
  }
  if (PROCEDURAL.test(question)) score += 2;
  return score;
};

export const bestProceduralGuide = (
  question: string,
  minScore = 14
): ProceduralGuide | null => {
  let best: ProceduralGuide | null = null;
  let bestScore = 0;
  for (const guide of GUIDES) {
    const score = scoreGuide(question, guide);
    if (score >= minScore && score > bestScore) {
      best = guide;
      bestScore = score;
    }
  }
  return best;
};

export const proceduralGuideForTopic = (topic: string): ProceduralGuide | null =>
  bestProceduralGuide(topic, 16);

const actionTitle = (value: unknown): string => {
  const text = clean(value)
    .replace(/^\s*(?:(?:can|could)\s+you\s+)?(?:please\s+)?(?:how\s+to|how\s+do\s+i)\s+/i, '')
    .replace(/^[ .]+|[ .]+$/g, '');
  if (!text) return '';
  return text[0].toUpperCase() === text[0] ? text[0].toLowerCase() + text.slice(1) : text;
};

export const formatProceduralGuide = (
  guide: ProceduralGuide,
  titleOverride?: string
): string => {
  const title = actionTitle(titleOverride ?? guide.title);
  const summary = clean(guide.summary).replace(/[ .]+$/, '');
  const parts = [summary ? `To ${title}: ${summary}.` : `To ${title}:`];

  const materials = (guide.materials ?? []).map((item) => clean(item).replace(/[ .]+$/, '')).filter(Boolean);
  if (materials.length) parts.push(`You'll need: ${materials.join('; ')}.`);

  const steps = (guide.steps ?? []).map((item) => clean(item).replace(/[ .]+$/, '')).filter(Boolean);
  if (steps.length) {
    parts.push(`Steps:\n${steps.map((step, index) => `${index + 1}. ${step}.`).join('\n')}`);
  }

  const tip = clean(guide.tip).replace(/[ .]+$/, '');
  if (tip) parts.push(`Tip: ${tip}.`);
  const sources = (guide.sources ?? []).filter((source) => clean(source.title) && clean(source.url));
  if (sources.length) {
    parts.push(`Sources:\n${sources.map((source) => `- ${clean(source.title)} — ${clean(source.url)}`).join('\n')}`);
  }
  return parts.join('\n');
};

export const proceduralAnswer = (question: string): string | null => {
  if (!wantsProceduralAnswer(question)) return null;
  const guide = bestProceduralGuide(question);
  return guide ? formatProceduralGuide(guide) : null;
};
