import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ConverseView } from './ConverseView';
import {
  VOICE_AGENTS,
  mergeTranscriptOverlap,
  pickVoice,
  refineEnglishTranscript,
} from './converseSpeech';

vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: { workerSrc: '' },
  getDocument: vi.fn(),
}));
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: '' }));

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ConverseView voice notes', () => {
  it('shows a friendly fallback message when voice recording is unavailable', () => {
    render(<ConverseView tasks={[]} onCreateTask={vi.fn()} isPreview />);

    fireEvent.click(screen.getByRole('button', { name: /record a voice note/i }));

    expect(screen.getByText(/voice recording is not available on this device/i)).toBeInTheDocument();
  });

  it('renders typing mode self-awareness and sends a chat message cleanly', () => {
    render(<ConverseView tasks={[]} onCreateTask={vi.fn()} isPreview />);

    const input = screen.getByPlaceholderText(/message converse/i);
    fireEvent.change(input, { target: { value: 'Hi, how are you?' } });
    fireEvent.click(screen.getByRole('button', { name: /send message/i }));

    expect(screen.getByText(/I'm doing great, thanks for asking! I'm Converse/i)).toBeInTheDocument();
  });

  it('provides strictly English accent options for voice input', () => {
    render(<ConverseView tasks={[]} onCreateTask={vi.fn()} isPreview />);

    const select = screen.getByRole('combobox', { name: /english voice accent/i });
    const options = Array.from(select.querySelectorAll('option')).map((o) => o.textContent);
    expect(options).toEqual(['English (IN)', 'English (US)', 'English (UK)']);
  });

  it('hides file-attached clutter when empty and lists one booking suggestion', () => {
    render(<ConverseView tasks={[]} onCreateTask={vi.fn()} isPreview />);

    expect(screen.queryByText(/no file attached/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/no tasks from a file yet/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hey book a task' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /book task 1/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /review pr/i })).not.toBeInTheDocument();
  });
});

describe('converseSpeech English helpers', () => {
  it('merges overlapping speech segments without duplicating words', () => {
    expect(mergeTranscriptOverlap('Book a task for tomorrow', 'for tomorrow at 8 am')).toBe(
      'Book a task for tomorrow at 8 am',
    );
    expect(mergeTranscriptOverlap('morning walk', 'morning walk')).toBe('morning walk');
    expect(mergeTranscriptOverlap('', 'Call dentist tomorrow')).toBe('Call dentist tomorrow');
  });

  it('refines spoken English artifacts while keeping meaning intact', () => {
    expect(refineEnglishTranscript('uh, um book book a task for tomorrow at 8 00 a.m.')).toBe(
      'Book a task for tomorrow at 8:00 am',
    );
    expect(refineEnglishTranscript('set meeting for 9 o clock')).toBe("Set meeting for 9 o'clock");
    expect(refineEnglishTranscript('remind me at 7 30 pm tomorrow')).toBe('Remind me at 7:30 pm tomorrow');
  });

  it('picks only English voices and never selects non-English voices', () => {
    const fakeVoices = [
      { name: 'Swara Neural', lang: 'hi-IN' },
      { name: 'Google US English', lang: 'en-US' },
      { name: 'Microsoft Ravi - English (India)', lang: 'en-IN' },
    ] as SpeechSynthesisVoice[];

    expect(pickVoice(VOICE_AGENTS[0], fakeVoices, 'en-IN')?.lang).toBe('en-IN');
    expect(pickVoice(VOICE_AGENTS[1], fakeVoices, 'en-US')?.lang).toBe('en-US');

    const hindiOnly = [{ name: 'Swara Neural', lang: 'hi-IN' }] as SpeechSynthesisVoice[];
    expect(pickVoice(VOICE_AGENTS[0], hindiOnly, 'en-IN')).toBeNull();
  });
});
