export type AgentId = 'aarav' | 'ananya';
export type EnglishLocale = 'en-IN' | 'en-US' | 'en-GB';

export function loadPreferredAgentId(storageKey: string): AgentId {
  try {
    const saved = localStorage.getItem(storageKey);
    return saved === 'ananya' ? 'ananya' : 'aarav';
  } catch {
    return 'aarav';
  }
}

export function savePreferredAgentId(storageKey: string, agentId: AgentId): void {
  try {
    localStorage.setItem(storageKey, agentId);
  } catch {
    // Keep in-memory state if storage is unavailable.
  }
}

export interface EnglishLocaleOption {
  code: EnglishLocale;
  label: string;
}

export const ENGLISH_LOCALE_OPTIONS: EnglishLocaleOption[] = [
  { code: 'en-IN', label: 'English (IN)' },
  { code: 'en-US', label: 'English (US)' },
  { code: 'en-GB', label: 'English (UK)' },
];

export const AUDIO_RECORDING_BITRATE = 64000;
export const MAX_VOICE_NOTE_SECONDS = 60;
export const MIN_VOICE_NOTE_MS = 450;

export function getDefaultEnglishLocale(): EnglishLocale {
  if (typeof navigator === 'undefined') return 'en-IN';
  const lang = (navigator.language || '').toLowerCase();
  if (lang.startsWith('en-us')) return 'en-US';
  if (lang.startsWith('en-gb') || lang.startsWith('en-au') || lang.startsWith('en-nz')) return 'en-GB';
  return 'en-IN';
}

export interface VoiceAgent {
  id: AgentId;
  name: 'Aarav' | 'Ananya';
  pitch: number;
  rate: number;
  hints: RegExp[];
  avoid: RegExp;
}

export interface SpeechRecognitionResultAlternativeLike {
  transcript?: string;
}

export interface SpeechRecognitionResultLike {
  isFinal?: boolean;
  0?: SpeechRecognitionResultAlternativeLike;
}

export interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

export interface SpeechRecognitionErrorEventLike {
  error?: string;
}

export interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onstart?: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export interface SpeechRecognitionConstructor {
  new (): SpeechRecognitionLike;
}

export interface WindowWithSpeech extends Window {
  SpeechRecognition?: SpeechRecognitionConstructor;
  webkitSpeechRecognition?: SpeechRecognitionConstructor;
  AudioContext?: typeof AudioContext;
  webkitAudioContext?: typeof AudioContext;
}

/** Voice companions using calm English pacing. No external services required. */
export const VOICE_AGENTS: VoiceAgent[] = [
  {
    id: 'aarav',
    name: 'Aarav',
    pitch: 0.96,
    rate: 0.92,
    hints: [/\bravi\b/i, /\bprabhat\b/i, /\barjun\b/i, /\bdaniel\b/i, /\bdavid\b/i, /\bmale\b/i],
    avoid: /\bfemale\b|heera|neerja|swara|samantha|victoria|karen|serena|hazel/i,
  },
  {
    id: 'ananya',
    name: 'Ananya',
    pitch: 1.04,
    rate: 0.9,
    hints: [/\bheera\b/i, /\bneerja\b/i, /\bswara\b/i, /\bsamantha\b/i, /\bhazel\b/i, /\bfemale\b/i],
    avoid: /\bmale\b|ravi|prabhat|arjun|daniel|david/i,
  },
];

/** Strictly selects English voices only, preferring the chosen English accent. */
export function pickVoice(
  agent: VoiceAgent,
  voices: SpeechSynthesisVoice[],
  preferredLocale: EnglishLocale = 'en-IN',
): SpeechSynthesisVoice | null {
  const englishVoices = voices.filter((v) => /^en(-|$)/i.test(v.lang));
  if (englishVoices.length === 0) return null;

  const isNatural = (v: SpeechSynthesisVoice) => /natural|neural|google|microsoft/i.test(v.name);
  const matchingLocale = englishVoices.filter((v) => v.lang.toLowerCase() === preferredLocale.toLowerCase());
  const otherEnglish = englishVoices.filter((v) => v.lang.toLowerCase() !== preferredLocale.toLowerCase());

  const buckets = [
    matchingLocale.filter(isNatural),
    matchingLocale,
    otherEnglish.filter(isNatural),
    otherEnglish,
  ];

  for (const bucket of buckets) {
    for (const hint of agent.hints) {
      const match = bucket.find((v) => hint.test(v.name));
      if (match) return match;
    }
    const nonConflicting = bucket.find((v) => !agent.avoid.test(v.name));
    if (nonConflicting) return nonConflicting;
  }

  return matchingLocale[0] || englishVoices[0] || null;
}

export function softVoiceGreeting(agent: VoiceAgent): string {
  return agent.id === 'aarav'
    ? 'Hello, I am Aarav. Please take your time — tell me whenever you would like to plan or check a task.'
    : 'Hi there, I am Ananya. Whenever you feel ready, I would be happy to help you organize your tasks gently.';
}

export function formatForSpeech(text: string): string {
  return text
    .replace(/^[•\-]\s*/gm, '')
    .replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (_, y: string, m: string, d: string) => {
      const dt = new Date(Number(y), Number(m) - 1, Number(d));
      return Number.isNaN(dt.getTime())
        ? `${y}-${m}-${d}`
        : dt.toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
    })
    .replace(/\n+/g, '. ')
    .slice(0, 500);
}

export function formatClipDuration(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return '0:00';
  const safe = Math.max(0, Math.round(totalSeconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** Joins two English speech chunks while removing overlapping repeated tails. */
export function mergeTranscriptOverlap(existing: string, incoming: string): string {
  const left = existing.replace(/\s+/g, ' ').trim();
  const right = incoming.replace(/\s+/g, ' ').trim();
  if (!left) return right;
  if (!right) return left;

  const leftWords = left.split(' ');
  const rightWords = right.split(' ');
  const maxOverlap = Math.min(8, leftWords.length, rightWords.length);

  const norm = (word: string) => word.toLowerCase().replace(/[^a-z0-9']/g, '');
  for (let size = maxOverlap; size >= 1; size -= 1) {
    let matches = true;
    for (let i = 0; i < size; i += 1) {
      if (norm(leftWords[leftWords.length - size + i]) !== norm(rightWords[i])) {
        matches = false;
        break;
      }
    }
    if (matches) {
      const remainder = rightWords.slice(size).join(' ');
      return remainder ? `${left} ${remainder}` : left;
    }
  }

  return `${left} ${right}`;
}

/** Refines common English speech-to-text artifacts without altering user intent. */
export function refineEnglishTranscript(raw: string): string {
  let text = raw.replace(/\s+/g, ' ').replace(/[’‘]/g, "'").trim();
  if (!text) return '';

  // Remove leading hesitation fillers only when followed by more speech.
  text = text.replace(/^(?:(?:uh+|um+|erm+|hmm+)[,\s]+)+/i, '').trim();

  // Fix spoken clock phrases like "o clock", "8 00 am", "9 30 p.m.".
  text = text.replace(/\bo\s+clock\b/gi, "o'clock");
  text = text.replace(/\ba\.\s*m\.(?!\w)/gi, 'am').replace(/\bp\.\s*m\.(?!\w)/gi, 'pm');
  text = text.replace(/\ba\.\s*m\b/gi, 'am').replace(/\bp\.\s*m\b/gi, 'pm');
  text = text.replace(/\b([01]?\d|2[0-3])\s+([0-5]\d)\s*(am|pm)\b/gi, '$1:$2 $3');
  text = text.replace(/\b([1-9]|1[0-2])\s+00\b/g, '$1:00');
  text = text.replace(/\b(\d{1,2})\s+30\b(?=\s+(?:tomorrow|today|tonight|on|for|at|with|in)\b|$)/gi, '$1:30');

  // Collapse immediate accidental duplicate words (excluding valid English doubles like "had had").
  const words = text.split(' ');
  const deduped: string[] = [];
  for (const word of words) {
    const prev = deduped[deduped.length - 1];
    const cleanWord = word.toLowerCase().replace(/[^a-z0-9']/g, '');
    const cleanPrev = prev ? prev.toLowerCase().replace(/[^a-z0-9']/g, '') : '';
    const keepDouble = cleanWord === 'had' || cleanWord === 'that' || cleanWord === 'very';
    if (prev && cleanWord && cleanWord === cleanPrev && !keepDouble) continue;
    deduped.push(word);
  }
  text = deduped.join(' ').trim();

  if (!text) return '';
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function getSupportedAudioMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return undefined;
  }
  const preferred = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  return preferred.find((type) => MediaRecorder.isTypeSupported(type));
}

export function getAudioRecordingErrorMessage(error: unknown): string {
  const name = error instanceof DOMException ? error.name : error instanceof Error ? error.name : '';
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return 'Microphone access was blocked. Allow mic access in your browser bar to record a voice note, or type your message.';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'No microphone was found on this device. Connect a mic to record, or type your message.';
    case 'NotReadableError':
    case 'TrackStartError':
      return 'Your microphone seems busy in another app. Close it and try again, or type your message.';
    case 'OverconstrainedError':
      return 'Could not start recording with the selected microphone settings. Please try again.';
    default:
      return 'Could not start the microphone right now. Please try again or type your message.';
  }
}

export function getSpeechRecognitionHint(errorCode?: string): string | null {
  switch (errorCode) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Live voice text is blocked — check microphone permissions.';
    case 'audio-capture':
      return 'No microphone input was detected while listening.';
    case 'network':
      return 'Live transcription paused briefly due to a connection hiccup — your audio is still recording.';
    default:
      return null;
  }
}
