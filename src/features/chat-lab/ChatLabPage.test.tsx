import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ChatLabPage } from './ChatLabPage';
import {
  extractDocumentWithPython,
  isPythonAvailable,
  answerWithPython,
  classifyConverseIntent,
  transcribeAudioWithPython,
  type ConversePolicyResult,
} from '../ml-lab/pythonApi';
import { answerLocally } from './chatBrain';
import { getActiveChatId, readThreads, resetChatStore } from './chatStore';
import {
  robotSpeechAvailable,
  speakReply,
  speechAvailable,
  stopSpeaking,
  warmRobotVoice,
} from './speech';
import {
  getVoicePersona,
  VOICE_PERSONA_STORAGE_KEY,
  voiceIntroduction,
} from './voicePersonas';
import { startVoiceRecording } from './voiceRecorder';
import { getTodayDateString } from '../../utils/dateUtils';
import type { SampleTask } from '../../data/sampleTasks';

const tomorrowDateString = (): string => {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  return getTodayDateString(date);
};

vi.mock('../ml-lab/pythonApi', () => ({
  isPythonAvailable: vi.fn(),
  answerWithPython: vi.fn(),
  classifyConverseIntent: vi.fn(),
  extractDocumentWithPython: vi.fn(),
  transcribeAudioWithPython: vi.fn(),
}));

vi.mock('./chatBrain', async () => {
  const actual = await vi.importActual<typeof import('./chatBrain')>('./chatBrain');
  return {
    ...actual,
    answerLocally: vi.fn(),
  };
});

vi.mock('./speech', () => ({
  speechAvailable: vi.fn(() => true),
  robotSpeechAvailable: vi.fn(() => true),
  warmRobotVoice: vi.fn(async () => {}),
  speakReply: vi.fn(
    (
      _text: string,
      handlers?: { onEnd?: () => void },
      _persona?: { id: string; name: string }
    ) => {
      handlers?.onEnd?.();
      return true;
    }
  ),
  stopSpeaking: vi.fn(),
}));

vi.mock('./voiceRecorder', () => ({
  startVoiceRecording: vi.fn(),
}));

const mockedAvailable = vi.mocked(isPythonAvailable);
const mockedAnswer = vi.mocked(answerWithPython);
const mockedClassify = vi.mocked(classifyConverseIntent);
const mockedLocal = vi.mocked(answerLocally);
const mockedExtract = vi.mocked(extractDocumentWithPython);
const mockedTranscribe = vi.mocked(transcribeAudioWithPython);
const mockedSpeakReply = vi.mocked(speakReply);
const mockedSpeechAvailable = vi.mocked(speechAvailable);
const mockedRobotSpeechAvailable = vi.mocked(robotSpeechAvailable);
const mockedStopSpeaking = vi.mocked(stopSpeaking);
const mockedWarmRobotVoice = vi.mocked(warmRobotVoice);
const mockedStartVoiceRecording = vi.mocked(startVoiceRecording);

let voiceReady:
  | ((recording: { blob: Blob; name: string }) => void)
  | undefined;
let voiceNoSpeech: (() => void) | undefined;
let voiceStart: (() => void) | undefined;
const voiceStopMock = vi.fn();

describe('ChatLabPage', () => {
  let originalMediaDevices: PropertyDescriptor | undefined;

  beforeEach(() => {
    vi.clearAllMocks();
    mockedSpeechAvailable.mockReturnValue(true);
    mockedRobotSpeechAvailable.mockReturnValue(true);
    mockedSpeakReply.mockImplementation((_text, handlers) => {
      handlers?.onEnd?.();
      return true;
    });
    localStorage.clear();
    resetChatStore();
    originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
    voiceReady = undefined;
    voiceNoSpeech = undefined;
    voiceStart = undefined;
    mockedStartVoiceRecording.mockImplementation(
      async ({ onReady, onNoSpeech, onVoiceStart }) => {
        voiceReady = onReady;
        voiceNoSpeech = onNoSpeech;
        voiceStart = onVoiceStart;
        return { stop: voiceStopMock };
      }
    );
    mockedAvailable.mockResolvedValue(true);
    mockedClassify.mockResolvedValue(null as unknown as ConversePolicyResult);
    mockedAnswer.mockResolvedValue('Spain has no president; the head of state is King Felipe VI.');
    mockedLocal.mockResolvedValue('India is a country in South Asia.');
    mockedExtract.mockResolvedValue({
      name: 'report.pdf',
      text: 'The project deadline is 2026-12-01.',
      truncated: false,
    });
    mockedTranscribe.mockResolvedValue({
      text: 'who is president of spain',
      model: 'tiny',
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (originalMediaDevices) {
      Object.defineProperty(navigator, 'mediaDevices', originalMediaDevices);
    } else {
      Reflect.deleteProperty(navigator, 'mediaDevices');
    }
  });

  const sendMessage = (value: string) => {
    fireEvent.change(screen.getByPlaceholderText(/chat, book a task/i), { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: /send/i }));
  };

  it('renders the empty state with booking prompts', async () => {
    render(<ChatLabPage />);
    expect(await screen.findByText('Start a conversation')).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/chat, book a task/i)).toBeInTheDocument();
    expect(screen.queryByText(/vido \/ workspace companion/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/offline-ready/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/think out loud\. turn it into action\./i)).not.toBeInTheDocument();
    expect(screen.queryByText(/natural conversation/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/task booking/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/attachment planning/i)).not.toBeInTheDocument();
    const prompts = screen
      .getAllByRole('button')
      .filter((button) =>
        /^(Book a task for tomorrow at 9am|Book the tasks in my attachment)$/.test(
          button.textContent ?? ''
        )
      );
    expect(prompts).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Hey, I just want to chat' })).not.toBeInTheDocument();
  });

  it('answers through Python without showing any engine badge', async () => {
    render(<ChatLabPage />);
    await screen.findByText('Start a conversation');
    sendMessage('who is president of spain');

    await waitFor(() => {
      expect(
        screen.getByText('Spain has no president; the head of state is King Felipe VI.')
      ).toBeInTheDocument();
    });
    expect(screen.queryByText('Python')).not.toBeInTheDocument();
    expect(screen.queryByText('Local')).not.toBeInTheDocument();
    expect(mockedAnswer).toHaveBeenCalledTimes(1);
  });

  it('grounds task updates in the workspace tasks', async () => {
    const tasks: SampleTask[] = [
      {
        id: 't1',
        title: 'Draft spec',
        description: 'Write the outline and review it.',
        dueDate: '2030-12-01',
        state: 'active',
        category: 'work',
        createdAt: '2030-11-01',
      },
    ];
    mockedAnswer.mockResolvedValueOnce('“Draft spec” is active. Due 2030-12-01.');
    render(<ChatLabPage tasks={tasks} />);
    await screen.findByText('Start a conversation');
    sendMessage("what's the update on Draft spec?");

    await waitFor(() => {
      expect(screen.getByText('“Draft spec” is active. Due 2030-12-01.')).toBeInTheDocument();
    });
    expect(mockedAnswer.mock.calls[0][0].tasks).toEqual([
      expect.objectContaining({ id: 't1', title: 'Draft spec', dueDate: '2030-12-01' }),
    ]);
    expect(mockedClassify).not.toHaveBeenCalled();
    expect(screen.queryByText(/Wikipedia|arXiv|Source:|Engine:|Local:/i)).not.toBeInTheDocument();
  });

  it('applies a task field change from the task just discussed', async () => {
    const tasks: SampleTask[] = [
      {
        id: 't1',
        title: 'Draft spec',
        dueDate: '2030-12-01',
        priority: 'medium',
        state: 'active',
        category: 'work',
        createdAt: '2030-11-01',
      },
    ];
    const onUpdateTask = vi.fn();
    mockedAnswer.mockResolvedValueOnce('“Draft spec” is active. Due 2030-12-01.');
    render(<ChatLabPage tasks={tasks} onUpdateTask={onUpdateTask} />);
    await screen.findByText('Start a conversation');

    sendMessage('Tell me about Draft spec');
    await screen.findByText('“Draft spec” is active. Due 2030-12-01.');

    sendMessage('ok change Priority to high');
    await waitFor(() => {
      expect(screen.getByText('Updated “Draft spec” priority to high.')).toBeInTheDocument();
    });
    expect(onUpdateTask).toHaveBeenCalledWith(
      expect.objectContaining({ id: 't1', priority: 'high' })
    );
    expect(mockedAnswer).toHaveBeenCalledTimes(1);
    expect(mockedClassify).not.toHaveBeenCalled();
  });

  it('resolves an indexed follow-up from the last numbered task list', async () => {
    const tasks: SampleTask[] = [
      {
        id: 't1',
        title: 'Draft spec',
        dueDate: '2030-12-01',
        state: 'active',
        category: 'work',
        createdAt: '2030-11-01',
      },
      {
        id: 't2',
        title: 'Call plumber',
        dueDate: '2030-12-03',
        state: 'active',
        category: 'personal',
        createdAt: '2030-11-01',
      },
      {
        id: 't3',
        title: 'Review budget',
        dueDate: '2030-12-05',
        state: 'active',
        category: 'work',
        createdAt: '2030-11-01',
      },
    ];
    const listReply = [
      'You have 3 active tasks:',
      '1. “Draft spec” — active; due 2030-12-01; category work.',
      '2. “Call plumber” — active; due 2030-12-03; category personal.',
      '3. “Review budget” — active; category work.',
    ].join('\n');
    const statusReply = '“Call plumber” is active. Due 2030-12-03.';
    const onUpdateTask = vi.fn();
    mockedAnswer.mockResolvedValueOnce(listReply).mockResolvedValueOnce(statusReply);

    render(<ChatLabPage tasks={tasks} onUpdateTask={onUpdateTask} />);
    await screen.findByText('Start a conversation');

    sendMessage('ok tell me all task I have');
    await screen.findByText('2. “Call plumber” — active; due 2030-12-03; category personal.');

    sendMessage('tell me about 2nd one');
    await waitFor(() => {
      expect(screen.getByText(statusReply)).toBeInTheDocument();
    });

    sendMessage('change category');
    await screen.findByText(
      'What category should I set for “Call plumber” — personal, home, or work?'
    );

    sendMessage('home');
    await waitFor(() => {
      expect(screen.getByText('Updated “Call plumber” category to home.')).toBeInTheDocument();
    });
    expect(onUpdateTask).toHaveBeenCalledWith(
      expect.objectContaining({ id: 't2', category: 'home' })
    );
    expect(mockedAnswer).toHaveBeenCalledTimes(2);
    expect(mockedAnswer.mock.calls[1][0].question).toContain('Call plumber');
    expect(mockedClassify).not.toHaveBeenCalled();
    expect(screen.queryByText(/Wikipedia|arXiv|Source:|Engine:/i)).not.toBeInTheDocument();
  });

  it('does not drop a message sent immediately after render', async () => {
    render(<ChatLabPage />);
    sendMessage('who is president of spain');

    await waitFor(() => {
      expect(
        screen.getByText('Spain has no president; the head of state is King Felipe VI.')
      ).toBeInTheDocument();
    });
    expect(mockedAnswer).toHaveBeenCalledTimes(1);
  });

  it('uses the local answer when Python is unavailable', async () => {
    mockedAvailable.mockResolvedValue(false);
    render(<ChatLabPage />);
    await screen.findByText('Start a conversation');
    sendMessage('Tell me about India');

    await waitFor(() => {
      expect(screen.getByText('India is a country in South Asia.')).toBeInTheDocument();
    });
    expect(mockedAnswer).not.toHaveBeenCalled();
    expect(mockedLocal).toHaveBeenCalledTimes(1);
  });

  it('passes task context to the local fallback when Python is unavailable', async () => {
    mockedAvailable.mockResolvedValue(false);
    const tasks: SampleTask[] = [
      {
        id: 't1',
        title: 'Draft spec',
        dueDate: '2030-12-01',
        state: 'active',
        category: 'work',
        createdAt: '2030-11-01',
      },
    ];
    mockedLocal.mockResolvedValueOnce('To finish “Draft spec”: 1) Write the outline.');
    render(<ChatLabPage tasks={tasks} />);
    await screen.findByText('Start a conversation');
    sendMessage('how do I finish Draft spec?');

    await waitFor(() => {
      expect(screen.getByText('To finish “Draft spec”: 1) Write the outline.')).toBeInTheDocument();
    });
    expect(mockedAnswer).not.toHaveBeenCalled();
    expect(mockedLocal.mock.calls[0][1].tasks).toEqual([
      expect.objectContaining({ id: 't1', title: 'Draft spec' }),
    ]);
  });

  it('resolves pronouns from the previous question', async () => {
    mockedAnswer
      .mockResolvedValueOnce('Adam Smith was a Scottish economist.')
      .mockResolvedValueOnce('Adam Smith wrote The Wealth of Nations.');
    render(<ChatLabPage />);
    await screen.findByText('Start a conversation');

    sendMessage('who is adam smith');
    await screen.findByText('Adam Smith was a Scottish economist.');

    sendMessage('what did he write?');
    await screen.findByText('Adam Smith wrote The Wealth of Nations.');

    expect(mockedAnswer.mock.calls[1][0].question).toBe('what did Adam Smith write?');
  });

  it('persists chat history across remounts', async () => {
    const first = render(<ChatLabPage />);
    await first.findByText('Start a conversation');
    sendMessage('who is president of spain');
    await screen.findByText('Spain has no president; the head of state is King Felipe VI.');
    const chatId = getActiveChatId('demo-user-uid');
    first.unmount();

    render(<ChatLabPage />);
    expect(await screen.findByText('who is president of spain')).toBeInTheDocument();
    expect(getActiveChatId('demo-user-uid')).toBe(chatId);
    expect(readThreads('demo-user-uid')[0].messages).toHaveLength(2);
  });

  it('starts a new chat and keeps the old one in history', async () => {
    mockedAvailable.mockResolvedValue(false);
    render(<ChatLabPage />);
    await screen.findByText('Start a conversation');
    sendMessage('Tell me about India');
    await screen.findByText('India is a country in South Asia.');

    fireEvent.click(screen.getByRole('button', { name: /new chat/i }));
    expect(await screen.findByText('Start a conversation')).toBeInTheDocument();
    expect(readThreads('demo-user-uid')).toHaveLength(2);
  });

  it('understands relative dates and always asks about a flowchart', async () => {
    const onCreateTask = vi.fn();
    render(<ChatLabPage onCreateTask={onCreateTask} />);
    await screen.findByText('Start a conversation');

    sendMessage('hey create a task for tomorrow morning 4 am for walk.');
    expect(await screen.findByText(/would you like a flowchart/i)).toBeInTheDocument();
    expect(onCreateTask).not.toHaveBeenCalled();
    expect(readThreads('demo-user-uid')[0].taskDraft).toEqual(
      expect.objectContaining({
        title: 'walk',
        startDate: getTodayDateString(),
        dueDate: tomorrowDateString(),
        dueTime: '04:00',
        flowchartPrompted: true,
      })
    );

    sendMessage('no');
    await waitFor(() => expect(onCreateTask).toHaveBeenCalledTimes(1));
    expect(onCreateTask).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'walk',
        startDate: getTodayDateString(),
        dueDate: tomorrowDateString(),
        dueTime: '04:00',
        state: 'active',
      })
    );
    expect(mockedAnswer).not.toHaveBeenCalled();
    expect(mockedLocal).not.toHaveBeenCalled();
  });

  it('creates a task with a flowchart from chat', async () => {
    const onCreateTask = vi.fn();
    render(<ChatLabPage onCreateTask={onCreateTask} />);
    await screen.findByText('Start a conversation');

    sendMessage('create a flowchart for Launch plan');
    expect(await screen.findByText(/flowchart steps/i)).toBeInTheDocument();

    sendMessage('Research -> Design -> Build');
    expect(await screen.findByText(/what due date/i)).toBeInTheDocument();
    expect(screen.getAllByRole('img', { name: /flowchart preview/i })).toHaveLength(1);

    sendMessage('tomorrow');
    await waitFor(() => expect(onCreateTask).toHaveBeenCalledTimes(1));
    expect(onCreateTask).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Launch plan',
        flowchart: expect.objectContaining({
          nodes: [
            expect.objectContaining({ label: 'Research' }),
            expect.objectContaining({ label: 'Design' }),
            expect.objectContaining({ label: 'Build' }),
          ],
        }),
      })
    );
    expect(mockedAnswer).not.toHaveBeenCalled();
  });

  it('shows a process graph for the last task created in chat', async () => {
    const onCreateTask = vi.fn();
    const onUpdateTask = vi.fn();
    render(<ChatLabPage onCreateTask={onCreateTask} onUpdateTask={onUpdateTask} />);
    await screen.findByText('Start a conversation');

    sendMessage('create a task to review payroll tomorrow');
    expect(await screen.findByText(/would you like a flowchart/i)).toBeInTheDocument();
    sendMessage('no');
    await waitFor(() => expect(onCreateTask).toHaveBeenCalledTimes(1));

    sendMessage('ok can u show me a process graph for this');
    expect(await screen.findByText(/process graph for "review payroll"/i)).toBeInTheDocument();
    expect(screen.getAllByRole('img', { name: /flowchart preview/i })).toHaveLength(1);
    expect(onUpdateTask).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'review payroll',
        flowchart: expect.objectContaining({ nodes: expect.any(Array) }),
      })
    );
    expect(mockedAnswer).not.toHaveBeenCalled();
    expect(mockedLocal).not.toHaveBeenCalled();
  });

  it('stages a document until the chat message is sent, then answers from it', async () => {
    mockedAvailable.mockResolvedValue(false);
    const actual = await vi.importActual<typeof import('./chatBrain')>('./chatBrain');
    mockedLocal.mockImplementation((question, context) =>
      actual.answerLocally(question, context)
    );
    render(<ChatLabPage />);
    await screen.findByText('Start a conversation');

    const file = new File(
      ['The project deadline is 2026-12-01.'],
      'plan.txt',
      { type: 'text/plain' }
    );
    fireEvent.change(screen.getByLabelText('Choose document'), {
      target: { files: [file] },
    });

    expect(await screen.findByText(/ready to send/i)).toBeInTheDocument();
    expect(screen.queryByText(/Loaded "plan.txt"/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Attached "plan.txt"/i)).not.toBeInTheDocument();
    expect(readThreads('demo-user-uid')[0].document).toBeUndefined();
    expect(readThreads('demo-user-uid')[0].messages).toHaveLength(0);

    sendMessage('what is the project deadline?');
    expect(await screen.findByText(/Loaded "plan.txt"/i)).toBeInTheDocument();
    expect(screen.getByText(/Text · .* · text extracted/i)).toBeInTheDocument();
    expect(readThreads('demo-user-uid')[0].document).toEqual(
      expect.objectContaining({ name: 'plan.txt' })
    );
    expect(readThreads('demo-user-uid')[0].messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          role: 'user',
          text: 'what is the project deadline?',
          attachment: expect.objectContaining({ name: 'plan.txt' }),
        }),
      ])
    );
    expect(
      await screen.findByText(/From "plan.txt": The project deadline is 2026-12-01/i)
    ).toBeInTheDocument();
    expect(mockedExtract).not.toHaveBeenCalled();
    expect(mockedAnswer).not.toHaveBeenCalled();
  });

  it('uses Python extraction for PDF documents and rejects images without posting either', async () => {
    render(<ChatLabPage />);
    await screen.findByText('Start a conversation');

    const pdf = new File(['%PDF-1.4'], 'report.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText('Choose document'), {
      target: { files: [pdf] },
    });
    expect(await screen.findByText(/ready to send/i)).toBeInTheDocument();
    expect(mockedExtract).toHaveBeenCalledTimes(1);
    expect(readThreads('demo-user-uid')[0].document).toBeUndefined();
    expect(screen.queryByText(/Loaded "report.pdf"/i)).not.toBeInTheDocument();

    const image = new File(['image-bytes'], 'photo.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Choose document'), {
      target: { files: [image] },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(/Images are not supported/i);
    expect(readThreads('demo-user-uid')[0].document).toBeUndefined();
    expect(mockedExtract).toHaveBeenCalledTimes(1);
  });

  it('summarizes a staged PDF when it is sent without a question', async () => {
    mockedAvailable.mockResolvedValue(false);
    const actual = await vi.importActual<typeof import('./chatBrain')>('./chatBrain');
    mockedLocal.mockImplementation((question, context) =>
      actual.answerLocally(question, context)
    );
    render(<ChatLabPage />);
    await screen.findByText('Start a conversation');

    const pdf = new File(['%PDF-1.4'], 'report.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText('Choose document'), {
      target: { files: [pdf] },
    });
    expect(await screen.findByText(/ready to send/i)).toBeInTheDocument();

    const send = screen.getByRole('button', { name: /send/i });
    expect(send).not.toBeDisabled();
    fireEvent.click(send);

    const summary = await screen.findByText(/Here's the gist of "report\.pdf"/i);
    expect(summary).toHaveTextContent('The project deadline is 2026-12-01');
    expect(screen.queryByText(/Loaded "report\.pdf"/i)).not.toBeInTheDocument();
    expect(
      readThreads('demo-user-uid')[0].messages.some(
        (message) => message.text === 'Tell me about this document.'
      )
    ).toBe(true);
  });

  it('books Graph RAG plan items through the task callback', async () => {
    const onCreateTask = vi.fn();
    const dueDate = tomorrowDateString();
    mockedAnswer.mockImplementation(async (_input, onResult) => {
      onResult?.({
        actions: {
          type: 'book_plans',
          tasks: [
            {
              title: 'Draft spec',
              dueDate,
              priority: 'high',
              category: 'work',
            },
          ],
        },
        booking: null,
      });
      return 'I found 1 plan item and I’m booking it now.';
    });

    render(<ChatLabPage onCreateTask={onCreateTask} />);
    await screen.findByText('Start a conversation');
    sendMessage('book this plan');

    expect(await screen.findByText(/All set — I booked "Draft spec"/)).toBeInTheDocument();
    expect(onCreateTask).toHaveBeenCalledTimes(1);
    expect(onCreateTask).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Draft spec',
        dueDate,
        priority: 'high',
        category: 'work',
        state: 'active',
      })
    );
    expect(readThreads('demo-user-uid')[0].booking).toBeUndefined();
  });

  it('transcribes a voice note and books a task through the normal chat pipeline', async () => {
    const transcript = 'book a task for morning walk tomorrow at 4am';
    const dueDate = tomorrowDateString();
    const onCreateTask = vi.fn();
    mockedTranscribe.mockResolvedValue({ text: transcript, model: 'tiny' });
    mockedAnswer.mockImplementation(async (input, onResult) => {
      expect(input.question).toBe(transcript);
      onResult?.({
        actions: {
          type: 'book_plans',
          tasks: [{ title: 'morning walk', dueDate, dueTime: '04:00' }],
        },
        booking: null,
      });
      return 'Got it — I’m booking 1 task now.';
    });

    render(<ChatLabPage onCreateTask={onCreateTask} />);
    await screen.findByText('Start a conversation');

    fireEvent.click(screen.getByRole('button', { name: /record voice note/i }));
    await waitFor(() => expect(mockedStartVoiceRecording).toHaveBeenCalledTimes(1));
    expect(mockedStartVoiceRecording).toHaveBeenCalledWith(
      expect.objectContaining({ continuous: false })
    );
    await act(async () => {
      voiceReady?.({
        blob: new Blob(['voice'], { type: 'audio/webm' }),
        name: 'voice-test.webm',
      });
    });

    await waitFor(() => expect(mockedTranscribe).toHaveBeenCalledTimes(1));
    expect(mockedTranscribe.mock.calls[0][1]).toMatch(/^voice-.*\.webm$/);
    expect(await screen.findByText(transcript)).toBeInTheDocument();
    expect(await screen.findByText(/All set — I booked "morning walk"/)).toBeInTheDocument();
    await waitFor(() =>
      expect(mockedSpeakReply).toHaveBeenCalledWith(
        expect.stringContaining('All set — I booked "morning walk"'),
        expect.any(Object),
        expect.objectContaining({ id: 'amara', name: 'Amara' })
      )
    );
    expect(onCreateTask).toHaveBeenCalledTimes(1);
    expect(onCreateTask).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'morning walk', dueDate, dueTime: '04:00' })
    );
    expect(screen.queryByText('tiny')).not.toBeInTheDocument();
  });

  it('keeps a hands-free voice chat going by listening again after each reply', async () => {
    mockedTranscribe.mockResolvedValue({ text: 'hello there', model: 'tiny' });
    mockedAnswer.mockResolvedValue('Hello! How can I help?');
    render(<ChatLabPage />);
    await screen.findByText('Start a conversation');

    fireEvent.click(screen.getByRole('button', { name: /start voice chat/i }));
    await waitFor(() => expect(mockedStartVoiceRecording).toHaveBeenCalledTimes(1));
    expect(mockedStartVoiceRecording).toHaveBeenCalledWith(
      expect.objectContaining({ continuous: true })
    );
    expect(screen.getByRole('status')).toHaveTextContent(/listening/i);

    await act(async () => {
      voiceReady?.({
        blob: new Blob(['voice'], { type: 'audio/webm' }),
        name: 'voice-chat-1.webm',
      });
    });

    expect(await screen.findByText('hello there')).toBeInTheDocument();
    await waitFor(() =>
      expect(mockedSpeakReply).toHaveBeenCalledWith(
        expect.stringContaining('Hello!'),
        expect.any(Object),
        expect.objectContaining({ id: 'amara', name: 'Amara' })
      )
    );
    await waitFor(
      () => expect(mockedStartVoiceRecording).toHaveBeenCalledTimes(2),
      { timeout: 2000 }
    );

    fireEvent.click(screen.getByRole('button', { name: /stop voice chat/i }));
    expect(voiceStopMock).toHaveBeenCalledWith(true);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('walks a spoken date-only booking through title, time, flowchart, then creation', async () => {
    const dueDate = tomorrowDateString();
    const onCreateTask = vi.fn();
    mockedAnswer.mockImplementation(async (input, onResult) => {
      const booking = input.booking as
        | {
            pending?: { field?: string };
            tasks?: Array<{ title?: string }>;
          }
        | null
        | undefined;
      const field = booking?.pending?.field;
      if (!booking) {
        expect(input.question).toBe('book a task for tomorrow');
        onResult?.({
          actions: null,
          booking: {
            tasks: [{ title: '', dueDate }],
            pending: {
              taskIndex: 0,
              field: 'title',
              question: 'What should I call this task?',
            },
          },
        });
        return 'What should I call this task?';
      }
      if (field === 'title') {
        expect(input.question).toBe('morning walk');
        onResult?.({
          actions: null,
          booking: {
            tasks: [{ title: 'morning walk', dueDate, dueTime: '' }],
            pending: {
              taskIndex: 0,
              field: 'dueTime',
              question: 'What time should I use for "morning walk"?',
            },
          },
        });
        return 'What time should I use for "morning walk"?';
      }
      if (field === 'dueTime') {
        expect(input.question).toBe('6 am');
        onResult?.({
          actions: null,
          booking: {
            tasks: [{ title: 'morning walk', dueDate, dueTime: '06:00' }],
            pending: {
              taskIndex: 0,
              field: 'flowchart',
              question: 'Would you like a flowchart for this task?',
            },
          },
        });
        return 'Would you like a flowchart for this task?';
      }
      if (field === 'flowchart') {
        expect(input.question).toBe('no');
        onResult?.({
          actions: {
            type: 'book_plans',
            tasks: [{ title: 'morning walk', dueDate, dueTime: '06:00' }],
          },
          booking: null,
        });
        return 'Got it — I’m booking 1 task now.';
      }
      throw new Error(`Unexpected booking field: ${field}`);
    });

    const sendVoiceNote = async (text: string) => {
      const before = mockedStartVoiceRecording.mock.calls.length;
      mockedTranscribe.mockResolvedValueOnce({ text, model: 'tiny' });
      fireEvent.click(screen.getByRole('button', { name: /record voice note/i }));
      await waitFor(() =>
        expect(mockedStartVoiceRecording).toHaveBeenCalledTimes(before + 1)
      );
      const ready = voiceReady;
      await act(async () => {
        ready?.({
          blob: new Blob(['voice'], { type: 'audio/webm' }),
          name: `voice-${before + 1}.webm`,
        });
      });
    };

    render(<ChatLabPage onCreateTask={onCreateTask} />);
    await screen.findByText('Start a conversation');

    await sendVoiceNote('book a task for tomorrow');
    expect(await screen.findByText('What should I call this task?')).toBeInTheDocument();
    expect(onCreateTask).not.toHaveBeenCalled();

    await sendVoiceNote('morning walk');
    expect(
      await screen.findByText('What time should I use for "morning walk"?')
    ).toBeInTheDocument();
    expect(screen.queryByText(/flowchart/i)).not.toBeInTheDocument();
    expect(onCreateTask).not.toHaveBeenCalled();

    await sendVoiceNote('6 am');
    expect(await screen.findByText(/would you like a flowchart/i)).toBeInTheDocument();
    expect(onCreateTask).not.toHaveBeenCalled();

    await sendVoiceNote('no');
    expect(await screen.findByText(/All set — I booked "morning walk"/)).toBeInTheDocument();
    expect(onCreateTask).toHaveBeenCalledTimes(1);
    expect(onCreateTask).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'morning walk', dueDate, dueTime: '06:00' })
    );
  });

  it('stops speaking when the person starts talking during hands-free voice chat', async () => {
    let speechCalls = 0;
    let replyHandlers: { onEnd?: () => void } | undefined;
    mockedSpeakReply.mockImplementation((_text, handlers) => {
      speechCalls += 1;
      if (speechCalls === 1) {
        // The persona introduction should finish so the first mic can open.
        handlers?.onEnd?.();
        return true;
      }
      replyHandlers = handlers;
      return true;
    });
    mockedTranscribe.mockResolvedValue({ text: 'hello there', model: 'tiny' });
    mockedAnswer.mockResolvedValue('Tell me more about that.');

    render(<ChatLabPage />);
    await screen.findByText('Start a conversation');
    fireEvent.click(screen.getByRole('button', { name: /start voice chat/i }));
    await waitFor(() => expect(mockedStartVoiceRecording).toHaveBeenCalledTimes(1));

    await act(async () => {
      voiceReady?.({
        blob: new Blob(['voice'], { type: 'audio/webm' }),
        name: 'voice-chat-barge-in.webm',
      });
    });

    expect(await screen.findByText('hello there')).toBeInTheDocument();
    await waitFor(() => expect(mockedSpeakReply).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(mockedStartVoiceRecording).toHaveBeenCalledTimes(2));
    expect(mockedStartVoiceRecording.mock.calls[1][0]).toEqual(
      expect.objectContaining({ continuous: true, ignoreVoiceMs: 500 })
    );
    expect(voiceStart).toBeTypeOf('function');

    mockedStopSpeaking.mockClear();
    await act(async () => {
      voiceStart?.();
    });
    expect(mockedStopSpeaking).toHaveBeenCalledTimes(1);

    const recorderCallsAfterBargeIn = mockedStartVoiceRecording.mock.calls.length;
    await act(async () => {
      replyHandlers?.onEnd?.();
    });
    expect(mockedStartVoiceRecording).toHaveBeenCalledTimes(recorderCallsAfterBargeIn);

    fireEvent.click(screen.getByRole('button', { name: /stop voice chat/i }));
  });

  it('reopens the mic after pure silence without sending it to transcription', async () => {
    render(<ChatLabPage />);
    await screen.findByText('Start a conversation');

    fireEvent.click(screen.getByRole('button', { name: /start voice chat/i }));
    await waitFor(() => expect(mockedStartVoiceRecording).toHaveBeenCalledTimes(1));

    await act(async () => {
      voiceNoSpeech?.();
    });

    await waitFor(() => expect(mockedStartVoiceRecording).toHaveBeenCalledTimes(2), {
      timeout: 2000,
    });
    expect(mockedTranscribe).not.toHaveBeenCalled();
  });

  it('offers a manual speak fallback while hands-free voice chat is on', async () => {
    render(<ChatLabPage />);
    await screen.findByText('Start a conversation');

    fireEvent.click(screen.getByRole('button', { name: /start voice chat/i }));
    await waitFor(() => expect(mockedStartVoiceRecording).toHaveBeenCalledTimes(1));

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /speak now manually/i }));
    });

    await waitFor(() => expect(mockedStartVoiceRecording).toHaveBeenCalledTimes(2));
    expect(mockedStartVoiceRecording.mock.calls[1][0]).toEqual(
      expect.objectContaining({ continuous: false })
    );
    expect(voiceStopMock).toHaveBeenCalledWith(true);
  });

  it('books a described task instead of answering the attachment', async () => {
    const onCreateTask = vi.fn();
    const dueDate = tomorrowDateString();
    mockedAnswer.mockImplementation(async (input, onResult) => {
      expect(input.documents).toHaveLength(1);
      onResult?.({
        actions: {
          type: 'book_plans',
          tasks: [{ title: 'morning walk', dueDate, dueTime: '04:00' }],
        },
        booking: null,
      });
      return 'Got it — I’m booking 1 task now.';
    });

    render(<ChatLabPage onCreateTask={onCreateTask} />);
    await screen.findByText('Start a conversation');
    fireEvent.change(screen.getByLabelText('Choose document'), {
      target: {
        files: [
          new File(
            ['Meeting Plans Handbook\nMEETING PLAN 01\nProject Kickoff Meeting'],
            'Meeting_Plans_Handbook.txt',
            { type: 'text/plain' }
          ),
        ],
      },
    });
    expect(await screen.findByText(/ready to send/i)).toBeInTheDocument();

    sendMessage('hey book a task for morning walk for tomorrow at 4am');

    expect(await screen.findByText(/All set — I booked "morning walk"/)).toBeInTheDocument();
    expect(screen.queryByText(/Project Kickoff Meeting/)).not.toBeInTheDocument();
    expect(onCreateTask).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'morning walk', dueDate, dueTime: '04:00' })
    );
    expect(mockedLocal).not.toHaveBeenCalled();
  });

  it('asks for a task name without reading the attachment for a bare todo booking', async () => {
    mockedAnswer.mockImplementationOnce(async (_input, onResult) => {
      onResult?.({
        actions: null,
        booking: {
          tasks: [{ title: '', dueDate: tomorrowDateString() }],
          pending: { taskIndex: 0, field: 'title', question: 'What should I call this task?' },
        },
      });
      return 'What should I call this task?';
    });

    render(<ChatLabPage onCreateTask={vi.fn()} />);
    await screen.findByText('Start a conversation');
    fireEvent.change(screen.getByLabelText('Choose document'), {
      target: {
        files: [
          new File(['Meeting Plans Handbook\nMEETING PLAN 01\nProject Kickoff Meeting'], 'handbook.txt', {
            type: 'text/plain',
          }),
        ],
      },
    });
    expect(await screen.findByText(/ready to send/i)).toBeInTheDocument();

    sendMessage('hey wanted to book todo task for tomorrow');

    expect(await screen.findByText('What should I call this task?')).toBeInTheDocument();
    expect(screen.queryByText(/Project Kickoff Meeting/)).not.toBeInTheDocument();
    expect(mockedLocal).not.toHaveBeenCalled();
  });

  it('asks for a flowchart before completing an offline booking', async () => {
    mockedAvailable.mockResolvedValue(false);
    const onCreateTask = vi.fn();
    render(<ChatLabPage onCreateTask={onCreateTask} />);
    await screen.findByText('Start a conversation');

    sendMessage('hey book a task');
    expect(await screen.findByText('What should I call the task?')).toBeInTheDocument();

    sendMessage('book a task for morning walk tomorrow at 4am');
    expect(await screen.findByText(/would you like a flowchart/i)).toBeInTheDocument();
    expect(onCreateTask).not.toHaveBeenCalled();

    sendMessage('no');
    expect(await screen.findByText(/All set — I booked "morning walk"/)).toBeInTheDocument();
    expect(onCreateTask).toHaveBeenCalledTimes(1);
    expect(onCreateTask).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'morning walk', dueTime: '04:00' })
    );
  });

  it('books an attachment without posting the loaded-document aside', async () => {
    mockedAnswer.mockImplementationOnce(async (_input, onResult) => {
      onResult?.({
        actions: {
          type: 'book_plans',
          tasks: [
            {
              title: 'Monthly Goal Setting & Planning',
              description: 'Define objectives and key results for December',
              startDate: tomorrowDateString(),
              dueDate: tomorrowDateString(),
              dueTime: '09:00',
              priority: 'high',
            },
          ],
        },
        booking: null,
      });
      return 'Got it — I’m booking 1 task now.';
    });

    render(<ChatLabPage onCreateTask={vi.fn()} />);
    await screen.findByText('Start a conversation');
    fireEvent.change(screen.getByLabelText('Choose document'), {
      target: {
        files: [
          new File(
            ['December 2026 | Monthly Task Planner'],
            'Monthly_Task_Planner_December_2026.pdf',
            { type: 'application/pdf' }
          ),
        ],
      },
    });
    expect(await screen.findByText(/ready to send/i)).toBeInTheDocument();

    sendMessage('book the task in my attachment');

    expect(
      await screen.findByText(/All set — I booked "Monthly Goal Setting & Planning"/)
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Loaded "Monthly_Task_Planner_December_2026\.pdf"/i)
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/one date for all/i)).not.toBeInTheDocument();
  });

  it('persists Graph RAG clarification and completes booking from the reply', async () => {
    const onCreateTask = vi.fn();
    const dueDate = tomorrowDateString();
    mockedAnswer
      .mockImplementationOnce(async (_input, onResult) => {
        onResult?.({
          actions: null,
          booking: {
            tasks: [{ title: 'Draft spec', dueDate: '' }],
            pending: {
              taskIndex: 0,
              field: 'dueDate',
              question: 'What due date should I use for "Draft spec"?',
            },
          },
        });
        return 'What due date should I use for "Draft spec"?';
      })
      .mockImplementationOnce(async (input, onResult) => {
        expect(input.booking).toEqual(
          expect.objectContaining({
            pending: expect.objectContaining({ field: 'dueDate' }),
          })
        );
        onResult?.({
          actions: {
            type: 'book_plans',
            tasks: [{ title: 'Draft spec', dueDate }],
          },
          booking: null,
        });
        return 'Got it.';
      });

    render(<ChatLabPage onCreateTask={onCreateTask} />);
    await screen.findByText('Start a conversation');
    sendMessage('book this plan');
    expect(await screen.findByText(/What due date should I use/)).toBeInTheDocument();
    expect(readThreads('demo-user-uid')[0].booking?.pending?.field).toBe('dueDate');
    expect(onCreateTask).not.toHaveBeenCalled();

    sendMessage(dueDate);
    expect(await screen.findByText(/All set — I booked "Draft spec"/)).toBeInTheDocument();
    expect(onCreateTask).toHaveBeenCalledTimes(1);
    expect(readThreads('demo-user-uid')[0].booking).toBeUndefined();
  });

  it('routes short document booking requests to Graph RAG instead of the local task draft', async () => {
    const booking = {
      tasks: [{ title: 'Project Kickoff Meeting', dueDate: '' }],
      pending: {
        taskIndex: 0,
        taskIndices: [0],
        group: true,
        field: 'dueDate' as const,
        question: 'What due date should I use for all 8 plan items?',
      },
    };
    mockedAnswer
      .mockImplementationOnce(async (input, onResult) => {
        expect(input.documents).toEqual([
          expect.objectContaining({ name: 'Meeting_Plans_Handbook.pdf' }),
        ]);
        onResult?.({ actions: null, booking });
        return booking.pending.question;
      })
      .mockImplementationOnce(async (input, onResult) => {
        expect(input.booking).toEqual(
          expect.objectContaining({
            pending: expect.objectContaining({ field: 'dueDate' }),
          })
        );
        onResult?.({ actions: null, booking });
        return 'The document has no calendar due date. Give one date.';
      });

    render(<ChatLabPage onCreateTask={vi.fn()} />);
    await screen.findByText('Start a conversation');

    const file = new File(
      ['MEETING PLAN 01\nProject Kickoff Meeting\nPURPOSE\nAlign the team.'],
      'Meeting_Plans_Handbook.pdf',
      { type: 'application/pdf' }
    );
    fireEvent.change(screen.getByLabelText('Choose document'), {
      target: { files: [file] },
    });
    expect(await screen.findByText(/ready to send/i)).toBeInTheDocument();
    expect(mockedExtract).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Loaded "Meeting_Plans_Handbook.pdf"/i)).not.toBeInTheDocument();

    sendMessage('schedule task');
    expect(await screen.findByText(/all 8 plan items/)).toBeInTheDocument();
    expect(screen.queryByText(/What should I call the task\?/)).not.toBeInTheDocument();
    expect(mockedAnswer).toHaveBeenCalledTimes(1);

    sendMessage('mentioned in the document');
    expect(await screen.findByText(/no calendar due date/i)).toBeInTheDocument();
    expect(screen.queryByText(/What due date should I use\? Try/)).not.toBeInTheDocument();
    expect(mockedAnswer).toHaveBeenCalledTimes(2);
  });

  it('uses the server DPO policy to understand a reworded task request', async () => {
    mockedClassify.mockResolvedValue({
      action: 'create_task',
      confidence: 0.94,
      scores: { create_task: 0.94, book_plan: 0.04, answer: 0.02 },
      canonicalPrompt: 'create a task for call Riya tomorrow at 5',
      source: 'dpo',
    });

    render(<ChatLabPage onCreateTask={vi.fn()} />);
    await screen.findByText('Start a conversation');
    sendMessage('remind me to call Riya tomorrow at 5');

    expect(await screen.findByText(/Would you like a flowchart for this task/)).toBeInTheDocument();
    expect(mockedClassify).toHaveBeenCalledWith('remind me to call Riya tomorrow at 5', false);
    expect(mockedAnswer).not.toHaveBeenCalled();
    expect(screen.getByText(/call Riya/)).toBeInTheDocument();
  });

  it('offers named regional personas and introduces the chosen one before voice chat', async () => {
    render(<ChatLabPage />);
    await screen.findByText('Start a conversation');

    const selector = screen.getByLabelText('Voice persona') as HTMLSelectElement;
    expect(selector.options).toHaveLength(16);
    expect(selector.options[0].textContent).toContain('Amara');
    expect(selector.options[0].textContent).toContain('Girl voice');
    expect(selector.options[1].textContent).toContain('Boy voice');

    fireEvent.change(selector, { target: { value: 'kenji' } });
    expect(localStorage.getItem(VOICE_PERSONA_STORAGE_KEY)).toBe('kenji');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /start voice chat/i }));
    });
    expect(mockedWarmRobotVoice).toHaveBeenCalled();
    expect(mockedSpeakReply).toHaveBeenCalledWith(
      voiceIntroduction(getVoicePersona('kenji')),
      expect.objectContaining({ onEnd: expect.any(Function) }),
      expect.objectContaining({ id: 'kenji', name: 'Kenji' })
    );
    const spokenIntro = mockedSpeakReply.mock.calls[0][0] as string;
    expect(spokenIntro).toContain("I'm Kenji");
    expect(spokenIntro).toContain('How are you?');
    expect(spokenIntro).toContain('I will book a task');
    expect(spokenIntro).not.toContain('East Asia');
    await waitFor(() => expect(mockedStartVoiceRecording).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: /stop voice chat/i }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('enables voice chat through the offline robot when browser speech is missing', async () => {
    mockedSpeechAvailable.mockReturnValue(false);
    render(<ChatLabPage />);
    await screen.findByText('Start a conversation');

    const startButton = screen.getByRole('button', { name: /start voice chat/i });
    expect(startButton).toBeEnabled();

    fireEvent.click(startButton);
    expect(mockedWarmRobotVoice).toHaveBeenCalled();
    await waitFor(() => expect(mockedStartVoiceRecording).toHaveBeenCalledTimes(1));
  });

  it('shows a modern voice-session card with the selected regional voice identity', async () => {
    render(<ChatLabPage />);
    await screen.findByText('Start a conversation');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /start voice chat/i }));
    });

    const session = screen.getByRole('region', { name: /voice conversation/i });
    expect(session).toHaveTextContent('Amara');
    expect(session).toHaveTextContent('West Africa');
    expect(session).toHaveTextContent('Africa');
    expect(session).toHaveTextContent('Girl voice');
    expect(session).toHaveTextContent(/saying hello|listening/i);
    expect(screen.getByRole('status')).toHaveTextContent(/listening|saying hello/i);
    expect(
      screen.getByRole('button', { name: /end voice conversation/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /speak now manually/i })
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /end voice conversation/i }));
    expect(
      screen.queryByRole('region', { name: /voice conversation/i })
    ).not.toBeInTheDocument();
  });

  it('remembers the selected persona after remounting', async () => {
    const first = render(<ChatLabPage />);
    await first.findByText('Start a conversation');
    fireEvent.change(screen.getByLabelText('Voice persona'), {
      target: { value: 'valentina' },
    });
    first.unmount();

    render(<ChatLabPage />);
    await screen.findByText('Start a conversation');
    expect(screen.getByLabelText('Voice persona')).toHaveValue('valentina');
  });
});
