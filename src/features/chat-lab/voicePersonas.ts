/**
 * Named voice personas for Converse. These are presentation identities for the
 * spoken output adapter; hearing and reasoning stay with the Python service.
 * Every persona is tied to a region and an English locale so browser speech
 * synthesis can choose the closest installed voice without changing the words
 * the assistant actually wrote. When no matching regional pack is installed,
 * the offline robot voice uses `accentVoice` and the persona prosody instead.
 */

export type VoiceGender = 'girl' | 'boy';

export interface VoicePersona {
  id: string;
  name: string;
  region: string;
  continent: string;
  gender: VoiceGender;
  /** English locale hint for `speechSynthesis`. */
  lang: string;
  /** Extra words to look for in an installed voice's name or locale. */
  voiceHints: string[];
  pitch: number;
  rate: number;
  /** espeak-ng English accent used by the offline regional robot voice. */
  accentVoice: string;
  /** Robot voice pitch (0-99), range and speed for this persona. */
  robotPitch: number;
  robotRange: number;
  robotRate: number;
}

export const VOICE_PERSONA_STORAGE_KEY = 'vido-voice-persona';
export const DEFAULT_VOICE_PERSONA_ID = 'amara';

export const VOICE_PERSONAS: VoicePersona[] = [
  {
    id: 'amara',
    name: 'Amara',
    region: 'West Africa',
    continent: 'Africa',
    gender: 'girl',
    lang: 'en-GH',
    voiceHints: ['west africa', 'ghana', 'africa', 'amara', 'akosua'],
    pitch: 1.12,
    rate: 1,
    accentVoice: 'en-gb-x-rp',
    robotPitch: 56,
    robotRange: 26,
    robotRate: 162,
  },
  {
    id: 'kofi',
    name: 'Kofi',
    region: 'West Africa',
    continent: 'Africa',
    gender: 'boy',
    lang: 'en-GH',
    voiceHints: ['west africa', 'ghana', 'kofi', 'kwame'],
    pitch: 0.94,
    rate: 0.98,
    accentVoice: 'en-gb',
    robotPitch: 33,
    robotRange: 20,
    robotRate: 152,
  },
  {
    id: 'zawadi',
    name: 'Zawadi',
    region: 'East Africa',
    continent: 'Africa',
    gender: 'girl',
    lang: 'en-KE',
    voiceHints: ['east africa', 'kenya', 'swahili', 'zawadi', 'amina'],
    pitch: 1.1,
    rate: 1,
    accentVoice: 'en-029',
    robotPitch: 58,
    robotRange: 24,
    robotRate: 160,
  },
  {
    id: 'juma',
    name: 'Juma',
    region: 'East Africa',
    continent: 'Africa',
    gender: 'boy',
    lang: 'en-KE',
    voiceHints: ['east africa', 'kenya', 'juma', 'swahili'],
    pitch: 0.94,
    rate: 0.98,
    accentVoice: 'en-gb-x-gbcwmd',
    robotPitch: 35,
    robotRange: 22,
    robotRate: 154,
  },
  {
    id: 'priya',
    name: 'Priya',
    region: 'South Asia',
    continent: 'Asia',
    gender: 'girl',
    lang: 'en-IN',
    voiceHints: ['south asia', 'india', 'indian', 'priya', 'hindi'],
    pitch: 1.13,
    rate: 1.01,
    accentVoice: 'en-gb',
    robotPitch: 57,
    robotRange: 26,
    robotRate: 166,
  },
  {
    id: 'rohan',
    name: 'Rohan',
    region: 'South Asia',
    continent: 'Asia',
    gender: 'boy',
    lang: 'en-IN',
    voiceHints: ['south asia', 'india', 'rohan', 'hindi'],
    pitch: 0.94,
    rate: 0.99,
    accentVoice: 'en-gb-x-rp',
    robotPitch: 34,
    robotRange: 22,
    robotRate: 158,
  },
  {
    id: 'mei',
    name: 'Mei',
    region: 'East Asia',
    continent: 'Asia',
    gender: 'girl',
    lang: 'en-SG',
    voiceHints: ['east asia', 'singapore', 'china', 'chinese', 'mei', 'ling'],
    pitch: 1.12,
    rate: 1,
    accentVoice: 'en-us',
    robotPitch: 55,
    robotRange: 18,
    robotRate: 156,
  },
  {
    id: 'kenji',
    name: 'Kenji',
    region: 'East Asia',
    continent: 'Asia',
    gender: 'boy',
    lang: 'en-SG',
    voiceHints: ['east asia', 'japan', 'japanese', 'kenji', 'hiro'],
    pitch: 0.93,
    rate: 0.98,
    accentVoice: 'en-us-nyc',
    robotPitch: 34,
    robotRange: 20,
    robotRate: 152,
  },
  {
    id: 'nora',
    name: 'Nora',
    region: 'Ireland',
    continent: 'Europe',
    gender: 'girl',
    lang: 'en-IE',
    voiceHints: ['ireland', 'irish', 'nora', 'europe'],
    pitch: 1.1,
    rate: 1,
    accentVoice: 'en-gb-scotland',
    robotPitch: 56,
    robotRange: 28,
    robotRate: 158,
  },
  {
    id: 'oliver',
    name: 'Oliver',
    region: 'Britain',
    continent: 'Europe',
    gender: 'boy',
    lang: 'en-GB',
    voiceHints: ['britain', 'united kingdom', 'england', 'english', 'oliver'],
    pitch: 0.94,
    rate: 0.98,
    accentVoice: 'en-gb-x-rp',
    robotPitch: 34,
    robotRange: 20,
    robotRate: 152,
  },
  {
    id: 'maya',
    name: 'Maya',
    region: 'Canada',
    continent: 'North America',
    gender: 'girl',
    lang: 'en-CA',
    voiceHints: ['canada', 'canadian', 'maya'],
    pitch: 1.11,
    rate: 1,
    accentVoice: 'en-us-nyc',
    robotPitch: 54,
    robotRange: 22,
    robotRate: 160,
  },
  {
    id: 'cody',
    name: 'Cody',
    region: 'United States',
    continent: 'North America',
    gender: 'boy',
    lang: 'en-US',
    voiceHints: ['united states', 'america', 'american', 'cody'],
    pitch: 0.95,
    rate: 0.99,
    accentVoice: 'en-us',
    robotPitch: 34,
    robotRange: 18,
    robotRate: 156,
  },
  {
    id: 'valentina',
    name: 'Valentina',
    region: 'Brazil',
    continent: 'South America',
    gender: 'girl',
    lang: 'en-US',
    voiceHints: ['brazil', 'brazilian', 'valentina', 'south america'],
    pitch: 1.14,
    rate: 1.01,
    accentVoice: 'en-029',
    robotPitch: 59,
    robotRange: 28,
    robotRate: 166,
  },
  {
    id: 'santiago',
    name: 'Santiago',
    region: 'Argentina',
    continent: 'South America',
    gender: 'boy',
    lang: 'en-US',
    voiceHints: ['argentina', 'argentinian', 'santiago', 'south america'],
    pitch: 0.93,
    rate: 0.98,
    accentVoice: 'en-gb-x-gbcwmd',
    robotPitch: 36,
    robotRange: 22,
    robotRate: 154,
  },
  {
    id: 'talia',
    name: 'Talia',
    region: 'New Zealand',
    continent: 'Oceania',
    gender: 'girl',
    lang: 'en-NZ',
    voiceHints: ['new zealand', 'zealand', 'talia', 'oceania'],
    pitch: 1.11,
    rate: 1,
    accentVoice: 'en-gb-scotland',
    robotPitch: 57,
    robotRange: 26,
    robotRate: 158,
  },
  {
    id: 'jack',
    name: 'Jack',
    region: 'Australia',
    continent: 'Oceania',
    gender: 'boy',
    lang: 'en-AU',
    voiceHints: ['australia', 'australian', 'jack', 'oceania'],
    pitch: 0.94,
    rate: 0.98,
    accentVoice: 'en-gb',
    robotPitch: 32,
    robotRange: 24,
    robotRate: 150,
  },
];

export const getVoicePersona = (id?: string | null): VoicePersona =>
  VOICE_PERSONAS.find((persona) => persona.id === id) ??
  VOICE_PERSONAS.find((persona) => persona.id === DEFAULT_VOICE_PERSONA_ID) ??
  VOICE_PERSONAS[0];

export const voiceIntroduction = (persona: VoicePersona): string =>
  `Hi, I'm ${persona.name}. How are you? I'm here to chat, and I will book a task for you whenever you're ready.`;

export const readVoicePersonaId = (): string => {
  if (typeof window === 'undefined') return DEFAULT_VOICE_PERSONA_ID;
  try {
    const stored = window.localStorage.getItem(VOICE_PERSONA_STORAGE_KEY);
    return stored ? getVoicePersona(stored).id : DEFAULT_VOICE_PERSONA_ID;
  } catch {
    return DEFAULT_VOICE_PERSONA_ID;
  }
};

export const saveVoicePersonaId = (id: string): string => {
  const validId = getVoicePersona(id).id;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(VOICE_PERSONA_STORAGE_KEY, validId);
    } catch {
      // Private browsing can block storage; the choice still applies this session.
    }
  }
  return validId;
};
