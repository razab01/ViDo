/**
 * Spoken output for Converse. Hearing stays in Python (offline ASR), and the
 * Graph RAG planner still owns the booking; this module is only the final
 * output adapter that reads the assistant's reply aloud, using the persona the
 * user picked in the composer.
 *
 * A real installed voice pack is preferred only when it really matches the
 * persona's region and gender. Otherwise the offline regional robot voice is
 * used so Amara, Priya, Kenji, Oliver and the other personas keep distinct
 * accents instead of all sounding like one generic browser voice.
 */

import { getVoicePersona, type VoicePersona } from './voicePersonas';
import {
  robotSpeechAvailable,
  speakWithRobotVoice,
  stopRobotVoice,
} from './robotVoice';

export { robotSpeechAvailable, warmRobotVoice } from './robotVoice';

export interface SpeechHandlers {
  onStart?: () => void;
  onEnd?: () => void;
  onError?: () => void;
}

export const speechAvailable = (): boolean =>
  typeof window !== 'undefined' &&
  typeof window.speechSynthesis !== 'undefined' &&
  typeof window.SpeechSynthesisUtterance === 'function';

/** Keep the spoken version conversational; no markup or engine chatter. */
export const toSpeechText = (text: string): string =>
  String(text || '')
    .replace(/`/g, '')
    .replace(/\*\*/g, '')
    .replace(/->/g, ' then ')
    .replace(/\s+/g, ' ')
    .trim();

const GIRL_VOICE_RE =
  /\b(female|woman|women|girl|aria|jenny|zira|samantha|karen|moira|tessa|victoria|serena|allison|ava|susan|linda|kate|nora|sofia|sophia|mei|priya|amara|zawadi|valentina|talia|maya|zoe|emma|amy|fiona|vivian|catherine|elizabeth)\b/i;
const BOY_VOICE_RE =
  /\b(male|man|men|boy|david|daniel|george|alex|fred|ryan|oliver|cody|jack|kofi|juma|rohan|kenji|santiago|mark|tom|william|james|arthur|ravi|arjun|guy)\b/i;

/** Regions where a plain locale match is a real regional accent. */
const NATURAL_LOCALE_REGIONS = new Set([
  'Britain',
  'Ireland',
  'United States',
  'Canada',
  'Australia',
  'New Zealand',
]);

/**
 * English voice packs are uneven across browsers. These fallbacks let a
 * persona keep its closest installed regional accent instead of dropping to a
 * random default. Region words in `voiceHints` still refine the final choice.
 */
const REGION_LOCALES: Record<string, string[]> = {
  'West Africa': ['en-GH', 'en-NG', 'en-GB', 'en-US'],
  'East Africa': ['en-KE', 'en-GB', 'en-US'],
  'South Asia': ['en-IN', 'en-GB', 'en-US'],
  'East Asia': ['en-SG', 'en-AU', 'en-GB', 'en-US'],
  Ireland: ['en-IE', 'en-GB', 'en-US'],
  Britain: ['en-GB', 'en-US'],
  Canada: ['en-CA', 'en-US', 'en-GB'],
  'United States': ['en-US', 'en-CA', 'en-GB'],
  Brazil: ['en-US', 'en-GB'],
  Argentina: ['en-US', 'en-GB'],
  'New Zealand': ['en-NZ', 'en-AU', 'en-GB'],
  Australia: ['en-AU', 'en-NZ', 'en-GB'],
};

const normalize = (value: string): string =>
  String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const canonicalLocale = (value: string): string =>
  normalize(value).replace(/\s+/g, '-');

let cachedSynth: SpeechSynthesis | null = null;
let cachedVoices: SpeechSynthesisVoice[] = [];
let voicesListener: (() => void) | null = null;
/** Invalidates async robot fallback when a newer reply or stop takes over. */
let outputGeneration = 0;

/**
 * Some browsers expose speech voices only after `voiceschanged`. Cache them so
 * the first spoken reply still benefits once the pack arrives.
 */
export const primeSpeechVoices = (): SpeechSynthesisVoice[] => {
  if (!speechAvailable()) return [];
  const synth = window.speechSynthesis;

  if (cachedSynth !== synth) {
    if (
      cachedSynth &&
      voicesListener &&
      typeof cachedSynth.removeEventListener === 'function'
    ) {
      cachedSynth.removeEventListener('voiceschanged', voicesListener);
    }
    cachedSynth = synth;
    cachedVoices = [];
    voicesListener = null;
  }

  if (!voicesListener && typeof synth.addEventListener === 'function') {
    voicesListener = () => {
      cachedVoices = synth.getVoices() ?? [];
    };
    synth.addEventListener('voiceschanged', voicesListener);
  }

  const current = synth.getVoices() ?? [];
  if (current.length > 0) cachedVoices = current;
  return cachedVoices;
};

const voiceGender = (voice: SpeechSynthesisVoice): 'girl' | 'boy' | null => {
  const soundsGirl = GIRL_VOICE_RE.test(voice.name);
  const soundsBoy = BOY_VOICE_RE.test(voice.name);
  if (soundsGirl && !soundsBoy) return 'girl';
  if (soundsBoy && !soundsGirl) return 'boy';
  return null;
};

const scoreVoice = (voice: SpeechSynthesisVoice, persona: VoicePersona): number => {
  const voiceLocale = canonicalLocale(voice.lang);
  const personaLocales = Array.from(
    new Set([persona.lang, ...(REGION_LOCALES[persona.region] ?? []), 'en'])
  ).map(canonicalLocale);
  const localeIndex = personaLocales.indexOf(voiceLocale);

  let score = 0;
  if (localeIndex === 0) score += 14;
  else if (localeIndex === personaLocales.length - 1 || voiceLocale === 'en') score += 5;
  else if (localeIndex > 0) score += Math.max(6, 12 - localeIndex * 2);
  else score -= 8;

  const haystack = normalize(`${voice.name} ${voice.lang}`);
  if (persona.voiceHints.some((hint) => haystack.includes(normalize(hint)))) score += 8;

  const gender = voiceGender(voice);
  if (gender === persona.gender) score += 7;
  else if (gender) score -= 7;

  if (/natural|premium|enhanced|neural/i.test(voice.name)) score += 2;
  if (voice.localService) score += 1;
  if (voice.default) score -= 1;
  return score;
};

/** Choose the closest installed browser voice for the selected persona. */
export const selectVoiceForPersona = (
  persona: VoicePersona,
  voices: SpeechSynthesisVoice[] = primeSpeechVoices(),
): SpeechSynthesisVoice | undefined => {
  let best: SpeechSynthesisVoice | undefined;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const voice of voices) {
    const score = scoreVoice(voice, persona);
    if (score > bestScore) {
      best = voice;
      bestScore = score;
    }
  }
  return best;
};

/**
 * Only use a browser voice when it genuinely matches the persona's locale and
 * gender. A UK voice "close enough" for Priya would erase the regional accent,
 * so that case belongs to the offline robot voice.
 */
export const naturalVoiceForPersona = (
  persona: VoicePersona,
  voices: SpeechSynthesisVoice[] = primeSpeechVoices(),
): SpeechSynthesisVoice | undefined => {
  if (!speechAvailable()) return undefined;
  const personaLocale = canonicalLocale(persona.lang);
  return voices.find((voice) => {
    if (canonicalLocale(voice.lang) !== personaLocale) return false;
    if (voiceGender(voice) !== persona.gender) return false;
    if (NATURAL_LOCALE_REGIONS.has(persona.region)) return true;
    const haystack = normalize(`${voice.name} ${voice.lang}`);
    return persona.voiceHints.some((hint) => haystack.includes(normalize(hint)));
  });
};

const speakWithBrowser = (
  spoken: string,
  persona: VoicePersona,
  handlers: SpeechHandlers,
  selected?: SpeechSynthesisVoice,
): boolean => {
  if (!speechAvailable()) return false;
  window.speechSynthesis.cancel();
  // Chrome can leave the synthesis queue suspended after a previous cancel.
  window.speechSynthesis.resume();
  const utterance = new SpeechSynthesisUtterance(spoken);
  utterance.rate = persona.rate;
  utterance.pitch = persona.pitch;
  utterance.volume = 1;
  const voice = selected ?? selectVoiceForPersona(persona, primeSpeechVoices());
  if (voice) utterance.voice = voice;
  utterance.lang = voice?.lang ?? persona.lang;
  utterance.onstart = () => handlers.onStart?.();
  utterance.onend = () => handlers.onEnd?.();
  utterance.onerror = () => handlers.onError?.();
  window.speechSynthesis.speak(utterance);
  return true;
};

/** Speak one reply, replacing any previous utterance. Returns false if unavailable. */
export const speakReply = (
  text: string,
  handlers: SpeechHandlers = {},
  persona: VoicePersona = getVoicePersona(),
): boolean => {
  if (!speechAvailable() && !robotSpeechAvailable()) return false;
  const spoken = toSpeechText(text);
  if (!spoken) return false;

  stopSpeaking();
  const generation = outputGeneration;
  const voices = primeSpeechVoices();
  const natural = speechAvailable() ? naturalVoiceForPersona(persona, voices) : undefined;
  if (natural) return speakWithBrowser(spoken, persona, handlers, natural);

  if (robotSpeechAvailable()) {
    void speakWithRobotVoice(spoken, persona, {
      onStart: handlers.onStart,
      onEnd: handlers.onEnd,
    }).then((started) => {
      if (generation !== outputGeneration) return;
      if (started) return;
      if (!speakWithBrowser(spoken, persona, handlers)) handlers.onError?.();
    });
    return true;
  }

  return speakWithBrowser(spoken, persona, handlers);
};

export const stopSpeaking = (): void => {
  outputGeneration += 1;
  if (speechAvailable()) window.speechSynthesis.cancel();
  stopRobotVoice();
};
