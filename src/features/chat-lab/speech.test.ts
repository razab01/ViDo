import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  primeSpeechVoices,
  selectVoiceForPersona,
  speakReply,
  stopSpeaking,
} from './speech';
import {
  robotSpeechAvailable,
  speakWithRobotVoice,
  stopRobotVoice,
  warmRobotVoice,
} from './robotVoice';
import { getVoicePersona, voiceIntroduction } from './voicePersonas';

vi.mock('./robotVoice', () => ({
  robotSpeechAvailable: vi.fn(() => true),
  warmRobotVoice: vi.fn(async () => {}),
  speakWithRobotVoice: vi.fn(
    async (
      _text: string,
      _persona: unknown,
      handlers?: { onStart?: () => void; onEnd?: () => void; onError?: () => void }
    ) => {
      handlers?.onStart?.();
      handlers?.onEnd?.();
      return true;
    }
  ),
  stopRobotVoice: vi.fn(),
}));

class FakeUtterance {
  static spoken: FakeUtterance[] = [];

  text: string;
  lang = '';
  rate = 1;
  pitch = 1;
  volume = 1;
  voice?: SpeechSynthesisVoice;
  onstart?: (() => void) | null;
  onend?: (() => void) | null;
  onerror?: (() => void) | null;

  constructor(text: string) {
    this.text = text;
    FakeUtterance.spoken.push(this);
  }
}

const makeVoice = (name: string, lang: string): SpeechSynthesisVoice =>
  ({
    name,
    lang,
    voiceURI: name,
    localService: true,
    default: false,
  }) as SpeechSynthesisVoice;

const voices = [
  makeVoice('Microsoft Zira - English (United States)', 'en-US'),
  makeVoice('Microsoft David - English (United States)', 'en-US'),
  makeVoice('Google UK English Female', 'en-GB'),
  makeVoice('Google UK English Male', 'en-GB'),
];

const makeSynth = () => ({
  getVoices: vi.fn(() => voices),
  cancel: vi.fn(),
  resume: vi.fn(),
  speak: vi.fn(),
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
});

let synth: ReturnType<typeof makeSynth>;

const mockedRobotAvailable = vi.mocked(robotSpeechAvailable);
const mockedWarmRobotVoice = vi.mocked(warmRobotVoice);
const mockedRobotSpeak = vi.mocked(speakWithRobotVoice);
const mockedStopRobotVoice = vi.mocked(stopRobotVoice);

describe('speech output personas', () => {
  beforeEach(() => {
    FakeUtterance.spoken = [];
    synth = makeSynth();
    vi.stubGlobal('speechSynthesis', synth);
    vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
    mockedRobotAvailable.mockReturnValue(true);
    mockedWarmRobotVoice.mockClear();
    mockedStopRobotVoice.mockClear();
    mockedRobotSpeak.mockClear();
    mockedRobotSpeak.mockImplementation(async (_text, _persona, handlers) => {
      handlers?.onStart?.();
      handlers?.onEnd?.();
      return true;
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uses a true installed browser match for a US boy instead of the robot voice', () => {
    const persona = getVoicePersona('cody');
    expect(speakReply('Hello there', {}, persona)).toBe(true);

    const utterance = FakeUtterance.spoken[0];
    expect(utterance.text).toBe('Hello there');
    expect(utterance.voice?.name).toMatch(/david|male/i);
    expect(utterance.lang).toBe('en-US');
    expect(utterance.pitch).toBeCloseTo(persona.pitch);
    expect(utterance.rate).toBeCloseTo(persona.rate);
    expect(synth.speak).toHaveBeenCalledWith(utterance);
    expect(mockedRobotSpeak).not.toHaveBeenCalled();
  });

  it('uses a true installed browser match for a British boy', () => {
    const persona = getVoicePersona('oliver');
    expect(speakReply('Hello there', {}, persona)).toBe(true);
    expect(FakeUtterance.spoken[0].voice?.name).toBe('Google UK English Male');
    expect(FakeUtterance.spoken[0].lang).toBe('en-GB');
    expect(mockedRobotSpeak).not.toHaveBeenCalled();
  });

  it('routes personas without a matching installed accent to the offline robot voice', () => {
    for (const personaId of ['priya', 'amara', 'kenji']) {
      const persona = getVoicePersona(personaId);
      expect(speakReply('Hello there', {}, persona)).toBe(true);

      const call = mockedRobotSpeak.mock.calls.at(-1);
      expect(call?.[0]).toBe('Hello there');
      expect(call?.[1].id).toBe(personaId);
      expect(call?.[1].accentVoice).toBeTruthy();
      expect(FakeUtterance.spoken).toHaveLength(0);
    }
    expect(mockedRobotSpeak).toHaveBeenCalledTimes(3);
  });

  it('speaks the selected persona introduction with the chosen voice path', () => {
    const persona = getVoicePersona('amara');
    const introduction = voiceIntroduction(persona);
    expect(speakReply(introduction, {}, persona)).toBe(true);
    expect(mockedRobotSpeak.mock.calls[0][0]).toBe(introduction);
    expect(introduction).toContain("I'm Amara");
    expect(introduction).toContain('How are you?');
    expect(introduction).toContain('I will book a task');
    expect(introduction).not.toContain(persona.region);
  });

  it('uses the offline robot voice when browser speech is unavailable', () => {
    vi.stubGlobal('speechSynthesis', undefined);
    vi.stubGlobal('SpeechSynthesisUtterance', undefined);

    expect(speakReply('Hello', {}, getVoicePersona('amara'))).toBe(true);
    expect(mockedRobotSpeak).toHaveBeenCalledTimes(1);
    expect(FakeUtterance.spoken).toHaveLength(0);
  });

  it('prefers a matching locale before a generic voice', () => {
    const selected = selectVoiceForPersona(getVoicePersona('nora'), [
      makeVoice('Generic US English', 'en-US'),
      makeVoice('Google UK English Female', 'en-GB'),
    ]);
    expect(selected?.name).toBe('Google UK English Female');
  });

  it('prefers a regional fallback with the persona gender', () => {
    const selected = selectVoiceForPersona(getVoicePersona('amara'), [
      makeVoice('Microsoft David - English (United States)', 'en-US'),
      makeVoice('Google UK English Female', 'en-GB'),
    ]);
    expect(selected?.name).toBe('Google UK English Female');
  });

  it('uses installed voices that arrive after voiceschanged', () => {
    let changed: (() => void) | undefined;
    synth.addEventListener.mockImplementation((...args: unknown[]) => {
      changed = args[1] as () => void;
    });
    synth.getVoices.mockReturnValue([]);

    expect(speakReply('Hello', {}, getVoicePersona('oliver'))).toBe(true);
    expect(mockedRobotSpeak).toHaveBeenCalledTimes(1);
    expect(FakeUtterance.spoken).toHaveLength(0);
    expect(synth.addEventListener).toHaveBeenCalledWith(
      'voiceschanged',
      expect.any(Function)
    );

    const delayed = [makeVoice('Google UK English Male', 'en-GB')];
    synth.getVoices.mockReturnValue(delayed);
    changed?.();
    expect(primeSpeechVoices()).toEqual(delayed);

    expect(speakReply('Hello again', {}, getVoicePersona('oliver'))).toBe(true);
    expect(FakeUtterance.spoken[0].voice?.name).toBe('Google UK English Male');
    expect(FakeUtterance.spoken[0].lang).toBe('en-GB');
    expect(mockedRobotSpeak).toHaveBeenCalledTimes(1);
  });

  it('stops browser and robot playback together', () => {
    stopSpeaking();
    expect(synth.cancel).toHaveBeenCalledTimes(1);
    expect(mockedStopRobotVoice).toHaveBeenCalledTimes(1);
  });

  it('does not fall back to browser speech after robot playback is stopped', async () => {
    let resolveRobot: ((started: boolean) => void) | undefined;
    mockedRobotSpeak.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          resolveRobot = resolve;
        })
    );

    expect(speakReply('Hello', {}, getVoicePersona('amara'))).toBe(true);
    stopSpeaking();
    resolveRobot?.(false);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(FakeUtterance.spoken).toHaveLength(0);
  });
});
