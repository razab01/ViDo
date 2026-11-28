/**
 * Offline regional robot voice for Converse. Browser speech packs are used
 * first when they truly match a persona's region and gender; this adapter is
 * the fallback so every persona still has a distinct accent and voice instead
 * of silently falling back to a generic US voice.
 *
 * Hearing and reasoning remain in Python. This module only renders the final
 * assistant reply as audio.
 */

import type { Espeak } from '@spelling-creator/spellophone';
import type { VoicePersona } from './voicePersonas';

export interface RobotSpeechHandlers {
  onStart?: () => void;
  onEnd?: () => void;
  onError?: () => void;
}

let espeakPromise: Promise<Espeak> | null = null;
let audioContext: AudioContext | null = null;
let activeSource: AudioBufferSourceNode | null = null;
let playbackToken = 0;

export const robotSpeechAvailable = (): boolean =>
  typeof window !== 'undefined' &&
  typeof window.AudioContext === 'function' &&
  typeof window.fetch === 'function';

const loadEspeak = (): Promise<Espeak> => {
  if (!espeakPromise) {
    const base = import.meta.env.BASE_URL || '/';
    espeakPromise = import('@spelling-creator/spellophone/browser')
      .then(({ createEspeak }) =>
        createEspeak({
          dataUrl: `${base}espeak-ng-data/`,
          fallback: () => import('@spelling-creator/spellophone/wasm2js'),
        })
      )
      .catch((error) => {
        espeakPromise = null;
        throw error;
      });
  }
  return espeakPromise;
};

/** Load the offline accent engine early so the first reply is not delayed. */
export const warmRobotVoice = async (): Promise<void> => {
  if (!robotSpeechAvailable()) return;
  try {
    await loadEspeak();
  } catch {
    // The browser voice path remains available if the bundle cannot load.
  }
};

const getAudioContext = (): AudioContext => {
  if (!audioContext) audioContext = new window.AudioContext();
  return audioContext;
};

const stopActiveSource = (): void => {
  if (!activeSource) return;
  const source = activeSource;
  activeSource = null;
  source.onended = null;
  try {
    source.stop();
  } catch {
    // Already stopped.
  }
};

/** Stop any robot speech and invalidate pending playback. */
export const stopRobotVoice = (): void => {
  playbackToken += 1;
  stopActiveSource();
};

/**
 * Render one reply with the persona's regional accent and gender voice.
 * Returns true when playback was started; end/error handlers stay async.
 */
export const speakWithRobotVoice = async (
  text: string,
  persona: VoicePersona,
  handlers: RobotSpeechHandlers = {},
): Promise<boolean> => {
  if (!robotSpeechAvailable() || !text) return false;
  const token = ++playbackToken;
  stopActiveSource();

  try {
    const espeak = await loadEspeak();
    if (token !== playbackToken) return false;

    const result = espeak.synthesize(text, {
      voice: {
        language: persona.accentVoice,
        gender: persona.gender === 'girl' ? 'female' : 'male',
      },
      rate: persona.robotRate,
      pitch: persona.robotPitch,
      range: persona.robotRange,
      volume: 100,
    });
    if (token !== playbackToken) return false;

    const context = getAudioContext();
    await context.resume();
    if (token !== playbackToken) return false;

    const buffer = context.createBuffer(1, result.samples.length, result.sampleRate);
    const channel = buffer.getChannelData(0);
    for (let index = 0; index < result.samples.length; index += 1) {
      channel[index] = result.samples[index] / 32768;
    }

    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    activeSource = source;
    source.onended = () => {
      if (activeSource !== source) return;
      activeSource = null;
      handlers.onEnd?.();
    };
    source.start();
    handlers.onStart?.();
    return true;
  } catch {
    if (token === playbackToken) handlers.onError?.();
    return false;
  }
};
