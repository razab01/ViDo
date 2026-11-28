import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startVoiceRecording } from './voiceRecorder';

type Sample = { rms: number; speech: boolean };

let clock = 0;
let frames: FrameRequestCallback[];
let sample: Sample;

class FakeAnalyser {
  fftSize = 2048;
  smoothingTimeConstant = 0;
  frequencyBinCount = 1024;

  connect() {
    // The analyser is a leaf node in the recorder graph.
  }

  getFloatTimeDomainData(values: Float32Array) {
    for (let index = 0; index < values.length; index += 1) {
      values[index] = sample.speech ? sample.rms * Math.sin(index * 0.4) * Math.SQRT2 : 0;
    }
  }

  getByteFrequencyData(values: Uint8Array) {
    for (let index = 0; index < values.length; index += 1) {
      values[index] = sample.speech && index >= 4 && index <= 163 ? 200 : 0;
    }
  }
}

class FakeAudioContext {
  sampleRate = 44100;

  createMediaStreamSource() {
    return { connect: () => undefined };
  }

  createAnalyser() {
    return new FakeAnalyser();
  }

  async resume() {
    return undefined;
  }

  async close() {
    return undefined;
  }
}

class FakeMediaRecorder {
  static isTypeSupported() {
    return true;
  }

  state: 'inactive' | 'recording' = 'inactive';
  mimeType = 'audio/webm;codecs=opus';
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;

  start() {
    this.state = 'recording';
  }

  stop() {
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['audio'], { type: this.mimeType }) });
    this.onstop?.();
  }
}

const advance = (durationMs: number, nextSample: () => Sample) => {
  for (let elapsed = 0; elapsed < durationMs; elapsed += 50) {
    clock += 50;
    sample = nextSample();
    const callback = frames.shift();
    if (!callback) return;
    callback(clock);
  }
};

const hearSpeechForFourFrames = () => {
  advance(200, () => ({ rms: 0.08, speech: true }));
};

describe('voiceRecorder endpointing', () => {
  beforeEach(() => {
    clock = 0;
    frames = [];
    sample = { rms: 0, speech: false };
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    vi.stubGlobal('AudioContext', FakeAudioContext);
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
    Object.defineProperty(window, 'AudioContext', {
      configurable: true,
      value: FakeAudioContext,
    });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: async () => ({ getTracks: () => [] }),
      },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('stops hands-free recording soon after the person trails off', async () => {
    const onReady = vi.fn();
    const onNoSpeech = vi.fn();
    await startVoiceRecording({ continuous: true, onReady, onNoSpeech });

    advance(1000, () => ({ rms: 0, speech: false }));
    hearSpeechForFourFrames();
    expect(onReady).not.toHaveBeenCalled();

    advance(900, () => ({ rms: 0, speech: false }));

    expect(onReady).toHaveBeenCalledTimes(1);
    expect(onReady.mock.calls[0][0].blob.size).toBeGreaterThan(0);
    expect(onNoSpeech).not.toHaveBeenCalled();
  });

  it('allows a longer pause before ending push-to-talk audio', async () => {
    const onReady = vi.fn();
    await startVoiceRecording({ continuous: false, onReady });

    advance(1000, () => ({ rms: 0, speech: false }));
    hearSpeechForFourFrames();
    advance(1200, () => ({ rms: 0, speech: false }));
    expect(onReady).not.toHaveBeenCalled();

    advance(300, () => ({ rms: 0, speech: false }));

    expect(onReady).toHaveBeenCalledTimes(1);
  });
});
