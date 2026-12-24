import React, { useEffect, useRef, useState } from 'react';
import { Download, Pause, Play, Trash2 } from 'lucide-react';
import { formatClipDuration } from './converseSpeech';

export interface ConverseVoiceNotePlayerProps {
  src: string;
  durationSec: number;
  mimeType?: string;
  onRemove?: () => void;
  fullWidth?: boolean;
}

const SPEED_OPTIONS = [1, 1.25, 1.5, 2] as const;

let activeAudioElement: HTMLAudioElement | null = null;

export const ConverseVoiceNotePlayer: React.FC<ConverseVoiceNotePlayerProps> = ({
  src,
  durationSec,
  mimeType,
  onRemove,
  fullWidth = false,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentSec, setCurrentSec] = useState(0);
  const [knownDuration, setKnownDuration] = useState(Math.max(1, durationSec));
  const [speedIndex, setSpeedIndex] = useState(0);
  const [playError, setPlayError] = useState<string | null>(null);

  const speed = SPEED_OPTIONS[speedIndex];

  useEffect(() => {
    setKnownDuration(Math.max(1, durationSec));
    setCurrentSec(0);
    setPlaying(false);
    setPlayError(null);
  }, [durationSec, src]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.playbackRate = speed;
  }, [speed, src]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const syncDuration = () => {
      // Chrome WebM clips from MediaRecorder often report Infinity initially.
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setKnownDuration(audio.duration);
      } else if (durationSec > 0) {
        setKnownDuration(Math.max(1, durationSec));
      }
    };

    const onTime = () => {
      setCurrentSec(audio.currentTime || 0);
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setKnownDuration(audio.duration);
      }
    };

    const onEnded = () => {
      setPlaying(false);
      setCurrentSec(0);
      if (activeAudioElement === audio) activeAudioElement = null;
    };

    const onPause = () => {
      setPlaying(false);
      if (activeAudioElement === audio) activeAudioElement = null;
    };

    const onError = () => {
      setPlaying(false);
      setPlayError('Could not play this clip.');
      if (activeAudioElement === audio) activeAudioElement = null;
    };

    audio.addEventListener('timeupdate', onTime);
    audio.addEventListener('loadedmetadata', syncDuration);
    audio.addEventListener('durationchange', syncDuration);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('error', onError);

    return () => {
      audio.removeEventListener('timeupdate', onTime);
      audio.removeEventListener('loadedmetadata', syncDuration);
      audio.removeEventListener('durationchange', syncDuration);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('error', onError);
      if (activeAudioElement === audio) activeAudioElement = null;
    };
  }, [src, durationSec]);

  const seekTo = (targetSec: number) => {
    const audio = audioRef.current;
    if (!audio || knownDuration <= 0) return;
    const clamped = Math.min(knownDuration, Math.max(0, targetSec));
    try {
      audio.currentTime = clamped;
    } catch {
      // Ignore seek errors on clips that are still loading metadata.
    }
    setCurrentSec(clamped);
  };

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio) return;
    setPlayError(null);
    if (playing) {
      audio.pause();
      setPlaying(false);
      return;
    }
    if (activeAudioElement && activeAudioElement !== audio) {
      activeAudioElement.pause();
    }
    activeAudioElement = audio;
    audio.playbackRate = speed;
    void audio
      .play()
      .then(() => setPlaying(true))
      .catch(() => {
        setPlaying(false);
        setPlayError('Could not play this clip.');
        if (activeAudioElement === audio) activeAudioElement = null;
      });
  };

  const handleSeekClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / Math.max(1, rect.width)));
    seekTo(ratio * knownDuration);
  };

  const handleSeekKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      seekTo(currentSec + 5);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      seekTo(currentSec - 5);
    } else if (event.key === 'Home') {
      event.preventDefault();
      seekTo(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      seekTo(knownDuration);
    }
  };

  const cycleSpeed = () => {
    setSpeedIndex((prev) => (prev + 1) % SPEED_OPTIONS.length);
  };

  const progress = Math.min(100, Math.max(0, (currentSec / Math.max(1, knownDuration)) * 100));
  const ext = mimeType?.includes('mp4') ? 'm4a' : mimeType?.includes('ogg') ? 'ogg' : 'webm';

  return (
    <div className={`cv-player-wrap${fullWidth ? ' cv-player--full' : ''}`}>
      <div className={`cv-player${fullWidth ? ' cv-player--full' : ''}`}>
        <audio ref={audioRef} preload="metadata" src={src} hidden />
        <button
          type="button"
          onClick={togglePlay}
          aria-label={playing ? 'Pause voice note' : 'Play voice note'}
          className="cv-player-toggle"
        >
          {playing ? <Pause className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current" />}
        </button>
        <div className="cv-player-track-wrap">
          <div
            role="slider"
            aria-label="Audio playback progress"
            aria-valuemin={0}
            aria-valuemax={Math.round(knownDuration)}
            aria-valuenow={Math.round(currentSec)}
            tabIndex={0}
            onClick={handleSeekClick}
            onKeyDown={handleSeekKeyDown}
            className="cv-player-track"
          >
            <div className="cv-player-fill" style={{ width: `${progress}%` }} />
          </div>
          <div className="cv-player-times">
            <span>{formatClipDuration(currentSec)}</span>
            <span>{formatClipDuration(knownDuration)}</span>
          </div>
        </div>
        <button
          type="button"
          onClick={cycleSpeed}
          aria-label={`Playback speed ${speed}x`}
          title="Change playback speed"
          className="cv-player-speed"
        >
          {speed}x
        </button>
        <a
          href={src}
          download={`voice-note.${ext}`}
          title="Download voice note"
          aria-label="Download voice note"
          className="cv-player-icon-btn"
        >
          <Download className="w-3.5 h-3.5" />
        </a>
        {onRemove && (
          <button
            type="button"
            onClick={onRemove}
            title="Remove audio clip"
            aria-label="Remove audio clip"
            className="cv-player-icon-btn cv-player-icon-btn--danger"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
      {playError && <p className="cv-player-error">{playError}</p>}
    </div>
  );
};
