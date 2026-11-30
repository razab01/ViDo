/**
 * Microphone capture for Converse voice chat.
 *
 * Push-to-talk and hands-free voice chat both feed the same Python ASR ->
 * Graph RAG -> speech output pipeline. This module only owns recording: it
 * starts the microphone, decides when a person has actually spoken, stops when
 * they trail off, and hands the finished audio back to the page. No
 * recognition or numeric work happens here.
 *
 * Endpointing uses an adaptive noise floor plus a speech-band spectral check.
 * Plain RMS alone confuses fans, keyboard taps and room hum with a voice.
 * Once speech starts, a short hangover closes the note as soon as the person
 * stops talking, so the assistant can answer without a second tap.
 */

const VOICE_MIME_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
  'audio/mp4',
];

const CALIBRATION_FRAMES = 20;
const SPEECH_START_FRAMES = 3;
/** Hands-free replies should begin as soon as the person trails off. */
const SPEECH_END_MS = 800;
/** Push-to-talk allows a slightly longer pause before it sends the note. */
const PUSH_TO_TALK_END_MS = 1400;
const NO_SPEECH_MS = 5000;
const MAX_RECORDING_MS = 45000;
const MIN_VOICE_RMS = 0.012;
const MAX_VOICE_RMS = 0.2;
const MIN_FLUX = 0.008;
const LEVEL_UPDATE_MS = 80;
const SPEECH_BAND_HZ: [number, number] = [90, 3500];

export interface VoiceRecording {
  blob: Blob;
  name: string;
}

export interface VoiceRecorderHandle {
  /** Stop the recorder. Discarded audio never reaches the chat pipeline. */
  stop: (discard?: boolean) => void;
}

export interface StartVoiceRecordingOptions {
  /** Hands-free mode restarts listening after the assistant replies. */
  continuous: boolean;
  onReady: (recording: VoiceRecording) => void;
  /** Normalised 0..1 microphone level, throttled for a small UI meter. */
  onLevel?: (level: number) => void;
  /** Only room noise was heard: restart listening without an ASR round trip. */
  onNoSpeech?: () => void;
  /** First real voice frame: lets a reply stop talking and accept a barge-in. */
  onVoiceStart?: () => void;
  /** Ignore early speech frames while the assistant's own reply is fading. */
  ignoreVoiceMs?: number;
}

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

const percentile = (values: number[], fraction: number): number => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))];
};

const voiceMimeType = (): string => {
  if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) return '';
  return VOICE_MIME_TYPES.find((type) => MediaRecorder.isTypeSupported(type)) ?? '';
};

const voiceFileExtension = (mime: string): string => {
  if (mime.includes('ogg')) return 'ogg';
  if (mime.includes('mp4')) return 'm4a';
  return 'webm';
};

export const startVoiceRecording = async ({
  continuous,
  onReady,
  onLevel,
  onNoSpeech,
  onVoiceStart,
  ignoreVoiceMs = 0,
}: StartVoiceRecordingOptions): Promise<VoiceRecorderHandle> => {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    throw new Error('Voice capture is not available in this browser.');
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
  } catch {
    throw new Error('Microphone access was not granted.');
  }

  const mime = voiceMimeType();
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  } catch (error) {
    stream.getTracks().forEach((track) => track.stop());
    throw error;
  }
  const chunks: Blob[] = [];
  let discard = false;
  let finished = false;
  let animationFrame = 0;
  let audioContext: AudioContext | null = null;

  const cleanup = () => {
    onLevel?.(0);
    if (animationFrame) cancelAnimationFrame(animationFrame);
    animationFrame = 0;
    if (audioContext) void audioContext.close().catch(() => undefined);
    audioContext = null;
    stream.getTracks().forEach((track) => track.stop());
  };

  const finish = (onlyNoise = false) => {
    if (finished) return;
    finished = true;
    cleanup();
    if (onlyNoise) {
      onNoSpeech?.();
      return;
    }
    if (discard) return;
    const type = recorder.mimeType || mime || 'audio/webm';
    onReady({
      blob: new Blob(chunks, { type }),
      name: `voice-${Date.now()}.${voiceFileExtension(type)}`,
    });
  };

  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) chunks.push(event.data);
  };
  recorder.onstop = () => finish();

  const endSpeechMs = continuous ? SPEECH_END_MS : PUSH_TO_TALK_END_MS;
  const noSpeechMs = continuous ? NO_SPEECH_MS : 4000;
  const AudioContextCtor: typeof AudioContext | undefined =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

  if (AudioContextCtor) {
    audioContext = new AudioContextCtor();
    void audioContext.resume().catch(() => undefined);
    const source = audioContext.createMediaStreamSource(stream);
    const analyser = audioContext.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.2;
    source.connect(analyser);

    const timeSamples = new Float32Array(analyser.fftSize);
    const freqSamples = new Uint8Array(analyser.frequencyBinCount);
    const previousSpectrum = new Float32Array(analyser.frequencyBinCount);
    const binHz = audioContext.sampleRate / analyser.fftSize;
    const firstBin = Math.max(1, Math.floor(SPEECH_BAND_HZ[0] / binHz));
    const lastBin = Math.min(freqSamples.length - 1, Math.ceil(SPEECH_BAND_HZ[1] / binHz));
    const speechBins = Math.max(1, lastBin - firstBin + 1);

    const measure = () => {
      analyser.getFloatTimeDomainData(timeSamples);
      let mean = 0;
      for (const value of timeSamples) mean += value;
      mean /= timeSamples.length;
      let sum = 0;
      for (const value of timeSamples) {
        const centred = value - mean;
        sum += centred * centred;
      }
      const rms = Math.sqrt(sum / timeSamples.length);

      analyser.getByteFrequencyData(freqSamples);
      let speechEnergy = 0;
      let totalEnergy = 0;
      let delta = 0;
      for (let index = 1; index < freqSamples.length; index += 1) {
        const magnitude = freqSamples[index] / 255;
        totalEnergy += magnitude;
        if (index >= firstBin && index <= lastBin) {
          speechEnergy += magnitude;
          delta += Math.abs(magnitude - previousSpectrum[index]);
        }
        previousSpectrum[index] = magnitude;
      }
      return {
        rms,
        lowRatio: totalEnergy > 0 ? speechEnergy / totalEnergy : 0,
        flux: delta / speechBins,
      };
    };

    const startedAt = performance.now();
    let lastTick = startedAt;
    let lastLevelAt = 0;
    let calibrating = true;
    const calibrationRms: number[] = [];
    const calibrationFlux: number[] = [];
    let noiseRms = MIN_VOICE_RMS * 0.5;
    let noiseFlux = 0;
    let voiceFrames = 0;
    let heardVoice = false;
    let quietMs = 0;

    const stopIfRecording = () => {
      if ((recorder.state as string) !== 'inactive') recorder.stop();
    };
    const stopForNoSpeech = () => {
      stopIfRecording();
      finish(true);
    };

    const tick = () => {
      if (finished || recorder.state === 'inactive') return;
      const { rms, lowRatio, flux } = measure();
      const now = performance.now();
      const deltaMs = Math.min(now - lastTick, 100);
      lastTick = now;

      const threshold = clamp(
        Math.max(MIN_VOICE_RMS, noiseRms * 2.6),
        MIN_VOICE_RMS,
        MAX_VOICE_RMS,
      );
      if (now - lastLevelAt >= LEVEL_UPDATE_MS) {
        lastLevelAt = now;
        onLevel?.(clamp(rms / Math.max(threshold * 2, 0.05), 0, 1));
      }

      if (calibrating) {
        calibrationRms.push(rms);
        calibrationFlux.push(flux);
        if (calibrationRms.length >= CALIBRATION_FRAMES) {
          // A low percentile keeps a word spoken during calibration from
          // inflating the room-noise estimate.
          noiseRms = Math.max(MIN_VOICE_RMS * 0.4, percentile(calibrationRms, 0.25));
          noiseFlux = percentile(calibrationFlux, 0.5);
          calibrating = false;
        }
        if (now - startedAt >= MAX_RECORDING_MS) {
          stopIfRecording();
          return;
        }
        animationFrame = requestAnimationFrame(tick);
        return;
      }

      const fluxThreshold = Math.max(noiseFlux * 2.2, MIN_FLUX);
      const loud = rms > threshold;
      // Voice occupies the speech formant bands and changes from frame to
      // frame. Steady hum or a single click fails this combined test.
      const voiced =
        loud &&
        lowRatio > 0.42 &&
        (flux > fluxThreshold || rms > threshold * 1.6);

      if (!heardVoice) {
        voiceFrames = voiced ? voiceFrames + 1 : 0;
        if (
          voiceFrames >= SPEECH_START_FRAMES &&
          now - startedAt >= ignoreVoiceMs
        ) {
          heardVoice = true;
          quietMs = 0;
          onVoiceStart?.();
        } else {
          if (!voiced) {
            noiseRms = noiseRms * 0.98 + Math.min(rms, noiseRms * 4) * 0.02;
            noiseFlux = noiseFlux * 0.98 + Math.min(flux, noiseFlux * 4) * 0.02;
          }
          if (now - startedAt >= noSpeechMs) {
            stopForNoSpeech();
            return;
          }
        }
      } else {
        // Keep quieter word endings and trailing consonants in the note, but
        // close it as soon as the speech-band energy falls away.
        const stillSpeaking =
          voiced ||
          (rms > threshold * 0.9 && lowRatio > 0.38) ||
          (flux > fluxThreshold && lowRatio > 0.34);
        if (stillSpeaking) quietMs = 0;
        else quietMs += deltaMs;
        if (quietMs >= endSpeechMs || now - startedAt >= MAX_RECORDING_MS) {
          stopIfRecording();
          return;
        }
      }

      animationFrame = requestAnimationFrame(tick);
    };
    animationFrame = requestAnimationFrame(tick);
  } else {
    // No waveform API: still stop by itself so the assistant always answers.
    setTimeout(() => {
      if ((recorder.state as string) !== 'inactive') recorder.stop();
    }, MAX_RECORDING_MS);
  }

  recorder.start(250);

  return {
    stop: (shouldDiscard = false) => {
      discard = discard || shouldDiscard;
      if (recorder.state !== 'inactive') recorder.stop();
      else finish();
    },
  };
};
