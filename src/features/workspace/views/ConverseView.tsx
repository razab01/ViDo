import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarClock,
  Check,
  FileText,
  Mic,
  Pause,
  Play,
  Send,
  Sparkles,
  Square,
  Volume2,
  X,
} from 'lucide-react';
import { Badge, Button } from '../../../components/ui';
import type { CalendarEvent } from '../../../data/calendar';
import type { SampleTask } from '../../../data/sampleTasks';
import { normalizeSpace } from '../../../data/converseNlu';
import {
  EMPTY_DIALOG_STATE,
  planConverseTurn,
  type AssistantPersonaName,
  type DialogState,
  type TaskBookingDraft,
} from '../../../data/conversePlanner';
import { answerTaskQuery, parseTaskQuery } from '../../../data/taskQuery';
import { getTodayDateString } from '../../../utils/dateUtils';
import {
  answerFromFile,
  parseUploadedFile,
  readPdfText,
  type UploadedFileInfo,
  type UploadedTaskItem,
} from './converseFileHelper';
import {
  AUDIO_RECORDING_BITRATE,
  ENGLISH_LOCALE_OPTIONS,
  MAX_VOICE_NOTE_SECONDS,
  MIN_VOICE_NOTE_MS,
  VOICE_AGENTS,
  formatClipDuration,
  formatForSpeech,
  getAudioRecordingErrorMessage,
  getDefaultEnglishLocale,
  getSpeechRecognitionHint,
  getSupportedAudioMimeType,
  mergeTranscriptOverlap,
  pickVoice,
  refineEnglishTranscript,
  softVoiceGreeting,
  type AgentId,
  type EnglishLocale,
  type SpeechRecognitionErrorEventLike,
  type SpeechRecognitionEventLike,
  type SpeechRecognitionLike,
  type VoiceAgent,
  type WindowWithSpeech,
} from './converseSpeech';
import { ConverseVoiceNotePlayer } from './ConverseVoiceNotePlayer';
import './ConverseView.css';

type Role = 'user' | 'assistant';

interface ChatMessage {
  id: string;
  role: Role;
  sender: string;
  liveTaskList?: boolean;
  text: string;
  audioUrl?: string;
  audioDurationSec?: number;
  audioMimeType?: string;
  audioRemoved?: boolean;
  quickReplies?: string[];
  createdAt: string;
}

export interface ConverseViewProps {
  tasks: SampleTask[];
  onEditTask?: (task: SampleTask) => void;
  onToggleTask?: (task: SampleTask) => void;
  dashboardTasks?: SampleTask[];
  calendarEvents?: CalendarEvent[];
  onCreateTask: (task: SampleTask) => Promise<void>;
  isPreview?: boolean;
}

const IDLE_BARS = [20, 26, 22, 28, 22, 26, 20];

const SUGGESTIONS = [
  'What tasks do I have tomorrow?',
  'Total tasks in January',
  'Tasks from a month back',
  'Show my today tasks',
  'What tasks are overdue?',
  'Hey book a task',
];

function uid(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function makeTaskFromDraft(draft: TaskBookingDraft): SampleTask {
  const notes: string[] = [];
  if (draft.description) notes.push(draft.description);
  if (draft.recurrenceLabel) notes.push(`Repeats: ${draft.recurrenceLabel}`);
  if (draft.durationMinutes) notes.push(`Estimated: ${draft.durationMinutes} min`);
  if (draft.reminderTime) notes.push(`Reminder: ${draft.reminderTime}`);
  return {
    id: uid('task'),
    title: draft.title,
    description: notes.length ? notes.join(' · ') : 'Added in Converse',
    dueDate: draft.dueDate,
    dueTime: draft.dueTime,
    priority: draft.priority,
    state: 'active',
    category: 'personal',
    createdAt: new Date().toISOString(),
  };
}

function formatReadableList(tasks: SampleTask[], choice: 'active' | 'completed' | 'all'): string {
  const label = choice === 'all' ? 'All' : choice === 'active' ? 'Active' : 'Completed';
  return [
    `${label} tasks (${tasks.length})`,
    ...tasks.map(
      (task, index) =>
        `${index + 1}. ${task.title} — ${task.state}${task.dueDate ? ` | ${task.dueDate}` : ''}${task.dueTime ? ` ${task.dueTime}` : ''}`,
    ),
    ...(tasks.length ? ['Say "edit task 1" to open its details.'] : []),
  ].join('\n');
}

export const ConverseView: React.FC<ConverseViewProps> = ({
  tasks,
  dashboardTasks = tasks,
  calendarEvents = [],
  onEditTask,
  onToggleTask,
  onCreateTask,
  isPreview = false,
}) => {
  const todayStr = getTodayDateString();
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: uid('m'),
      role: 'assistant',
      sender: 'Converse',
      createdAt: new Date().toISOString(),
      text: "Hi! I'm Converse — your friendly planning assistant. Ask me about any date or month, figure out what to do next, add a task, or start a voice chat with Aarav or Ananya.",
      quickReplies: ['What should I do now?', 'What tasks do I have tomorrow?', 'Add a task'],
    },
  ]);
  const [input, setInput] = useState('');
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [voiceMode, setVoiceMode] = useState(false);
  const [agentId, setAgentId] = useState<AgentId>('aarav');
  const [englishLocale, setEnglishLocale] = useState<EnglishLocale>(() => getDefaultEnglishLocale());
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [uploadedFile, setUploadedFile] = useState<UploadedFileInfo | null>(null);
  const [dialogState, setDialogState] = useState<DialogState>(EMPTY_DIALOG_STATE);
  const [offeredAll, setOfferedAll] = useState(false);
  const [scope, setScope] = useState<'active' | 'completed' | 'all' | null>(null);
  const [choosingScope, setChoosingScope] = useState(false);
  const [lastShownTasks, setLastShownTasks] = useState<SampleTask[] | null>(null);

  // Voice-note state
  const [noteRecording, setNoteRecording] = useState(false);
  const [notePaused, setNotePaused] = useState(false);
  const [noteProcessing, setNoteProcessing] = useState(false);
  const [noteSeconds, setNoteSeconds] = useState(0);
  const [noteLiveText, setNoteLiveText] = useState('');
  const [noteBars, setNoteBars] = useState<number[]>(IDLE_BARS);
  const [noteWarning, setNoteWarning] = useState<string | null>(null);

  const listRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const voiceCommittedRef = useRef('');
  const voiceFinalRef = useRef('');
  const voiceInterimRef = useRef('');
  const voiceRestartTimerRef = useRef<number | null>(null);
  const voiceTimerRef = useRef<number | null>(null);
  const greetingTimerRef = useRef<number | null>(null);
  const speechFallbackRef = useRef<number | null>(null);
  const voiceSessionRef = useRef<AgentId | null>(null);
  const speakingNowRef = useRef(false);
  const speechTokenRef = useRef(0);
  const startVoiceRef = useRef<() => void>(() => {});
  const savingRef = useRef(false);

  // Voice-note refs
  const noteRecorderRef = useRef<MediaRecorder | null>(null);
  const noteStreamRef = useRef<MediaStream | null>(null);
  const noteChunksRef = useRef<Blob[]>([]);
  const noteRecogRef = useRef<SpeechRecognitionLike | null>(null);
  const noteRecordingActiveRef = useRef(false);
  const notePausedRef = useRef(false);
  const noteRestartTimerRef = useRef<number | null>(null);
  const noteCommittedTextRef = useRef('');
  const noteFinalTextRef = useRef('');
  const noteInterimTextRef = useRef('');
  const noteBestTranscriptRef = useRef('');
  const noteGotSpeechResultRef = useRef(false);
  const noteRecErrorRef = useRef<string | null>(null);
  const noteRecStartedRef = useRef(false);
  const noteSpeechWarningShownRef = useRef(false);
  const noteWaitTimerRef = useRef<number | null>(null);
  const noteTimerRef = useRef<number | null>(null);
  const noteElapsedMsRef = useRef(0);
  const noteSegmentStartRef = useRef(0);
  const noteCancelledRef = useRef(false);
  const noteUrlsRef = useRef<Set<string>>(new Set());
  const noteAudioCtxRef = useRef<AudioContext | null>(null);
  const noteRafRef = useRef<number | null>(null);
  const noteLastSoundAtRef = useRef(0);
  const noteHeardAnySoundRef = useRef(false);
  const noteLastMeterPaintRef = useRef(0);
  const noteWarningShownRef = useRef(false);
  const notePreferredMimeRef = useRef<string | undefined>(undefined);
  const stopVoiceNoteRef = useRef<() => void>(() => {});

  const suppressNextSpeakRef = useRef(false);
  const answerRef = useRef<
    (
      text: string,
      userMessageMeta?: { audioUrl?: string; audioDurationSec?: number; audioMimeType?: string; silentReply?: boolean },
    ) => void
  >(() => {});
  const agentRef = useRef<VoiceAgent>(VOICE_AGENTS[0]);
  const localeRef = useRef<EnglishLocale>(englishLocale);
  const voicesRef = useRef<SpeechSynthesisVoice[]>([]);

  const activeAgent = useMemo(
    () => VOICE_AGENTS.find((a) => a.id === agentId) ?? VOICE_AGENTS[0],
    [agentId],
  );
  const activePersona: AssistantPersonaName = voiceMode ? activeAgent.name : 'Converse';

  useEffect(() => {
    agentRef.current = activeAgent;
  }, [activeAgent]);
  useEffect(() => {
    localeRef.current = englishLocale;
  }, [englishLocale]);
  useEffect(() => {
    voicesRef.current = voices;
  }, [voices]);

  useEffect(() => {
    const synth = window.speechSynthesis;
    if (!synth || typeof synth.getVoices !== 'function') return;
    const load = () => setVoices(synth.getVoices() || []);
    load();
    synth.addEventListener?.('voiceschanged', load);
    return () => synth.removeEventListener?.('voiceschanged', load);
  }, []);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages]);

  const clearVoiceTimer = () => {
    if (voiceTimerRef.current !== null) {
      window.clearTimeout(voiceTimerRef.current);
      voiceTimerRef.current = null;
    }
  };

  const clearVoiceRestartTimer = () => {
    if (voiceRestartTimerRef.current !== null) {
      window.clearTimeout(voiceRestartTimerRef.current);
      voiceRestartTimerRef.current = null;
    }
  };

  const clearGreetingTimer = () => {
    if (greetingTimerRef.current !== null) {
      window.clearTimeout(greetingTimerRef.current);
      greetingTimerRef.current = null;
    }
  };

  const clearNoteTimer = () => {
    if (noteTimerRef.current !== null) {
      window.clearInterval(noteTimerRef.current);
      noteTimerRef.current = null;
    }
  };

  const clearNoteRestartTimer = () => {
    if (noteRestartTimerRef.current !== null) {
      window.clearTimeout(noteRestartTimerRef.current);
      noteRestartTimerRef.current = null;
    }
  };

  const clearNoteWaitTimer = () => {
    if (noteWaitTimerRef.current !== null) {
      window.clearTimeout(noteWaitTimerRef.current);
      noteWaitTimerRef.current = null;
    }
  };

  const stopAudioMeter = () => {
    if (noteRafRef.current !== null) {
      cancelAnimationFrame(noteRafRef.current);
      noteRafRef.current = null;
    }
    const ctx = noteAudioCtxRef.current;
    noteAudioCtxRef.current = null;
    if (ctx && ctx.state !== 'closed') {
      void ctx.close().catch(() => undefined);
    }
    setNoteBars(IDLE_BARS);
  };

  const stopRecognition = () => {
    clearVoiceRestartTimer();
    try {
      recognitionRef.current?.stop();
    } catch {
      // Ignore stop errors when recognition already ended.
    }
  };

  const getCombinedVoiceTranscript = () => {
    const withFinal = mergeTranscriptOverlap(voiceCommittedRef.current, voiceFinalRef.current);
    return normalizeSpace(mergeTranscriptOverlap(withFinal, voiceInterimRef.current));
  };

  const getCombinedNoteTranscript = () => {
    const withFinal = mergeTranscriptOverlap(noteCommittedTextRef.current, noteFinalTextRef.current);
    return normalizeSpace(mergeTranscriptOverlap(withFinal, noteInterimTextRef.current));
  };

  const releaseNoteStream = () => {
    noteStreamRef.current?.getTracks().forEach((track) => track.stop());
    noteStreamRef.current = null;
  };

  const stopNoteRecognition = () => {
    clearNoteRestartTimer();
    noteRecordingActiveRef.current = false;
    try {
      noteRecogRef.current?.stop();
    } catch {
      // Ignore stop errors.
    }
  };

  const discardNoteUrl = (url: string) => {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore revoke errors.
    }
    noteUrlsRef.current.delete(url);
  };

  useEffect(
    () => () => {
      voiceSessionRef.current = null;
      speechTokenRef.current += 1;
      clearVoiceTimer();
      clearVoiceRestartTimer();
      clearGreetingTimer();
      if (speechFallbackRef.current !== null) window.clearTimeout(speechFallbackRef.current);
      stopRecognition();
      clearNoteTimer();
      clearNoteRestartTimer();
      clearNoteWaitTimer();
      stopAudioMeter();
      try {
        noteRecogRef.current?.stop();
      } catch {
        // Ignore cleanup errors.
      }
      try {
        noteCancelledRef.current = true;
        if (noteRecorderRef.current && noteRecorderRef.current.state !== 'inactive') {
          noteRecorderRef.current.stop();
        }
      } catch {
        // Ignore cleanup errors.
      }
      releaseNoteStream();
      for (const url of noteUrlsRef.current) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // Ignore revoke errors.
        }
      }
      noteUrlsRef.current.clear();
      try {
        window.speechSynthesis?.cancel();
      } catch {
        // Ignore cleanup errors.
      }
    },
    [],
  );

  const speakText = (text: string) => {
    if (suppressNextSpeakRef.current) {
      suppressNextSpeakRef.current = false;
      return;
    }
    if (!voiceSessionRef.current) return;
    const synth = window.speechSynthesis;
    if (!synth || typeof synth.speak !== 'function') return;

    const agent = agentRef.current;
    const token = ++speechTokenRef.current;
    if (speechFallbackRef.current !== null) window.clearTimeout(speechFallbackRef.current);
    stopRecognition();
    setListening(false);
    speakingNowRef.current = true;
    setSpeaking(true);
    synth.cancel();

    const finish = () => {
      if (token !== speechTokenRef.current) return;
      speakingNowRef.current = false;
      setSpeaking(false);
      if (speechFallbackRef.current !== null) {
        window.clearTimeout(speechFallbackRef.current);
        speechFallbackRef.current = null;
      }
      if (voiceSessionRef.current) {
        window.setTimeout(() => {
          if (voiceSessionRef.current && !speakingNowRef.current) startVoiceRef.current();
        }, 220);
      }
    };

    const spokenText = formatForSpeech(text);
    const utter = new SpeechSynthesisUtterance(spokenText);
    const chosenVoice = pickVoice(agent, voicesRef.current, localeRef.current);
    if (chosenVoice) {
      utter.voice = chosenVoice;
      utter.lang = chosenVoice.lang;
    } else {
      utter.lang = localeRef.current;
    }
    utter.pitch = agent.pitch;
    utter.rate = agent.rate;
    utter.onend = finish;
    utter.onerror = finish;
    speechFallbackRef.current = window.setTimeout(finish, Math.max(4000, spokenText.length * 95));
    try {
      synth.speak(utter);
    } catch {
      finish();
    }
  };

  const push = (
    role: Role,
    text: string,
    options?: {
      liveTaskList?: boolean;
      quickReplies?: string[];
      sender?: string;
      audioUrl?: string;
      audioDurationSec?: number;
      audioMimeType?: string;
    },
  ) => {
    const sender =
      options?.sender ??
      (role === 'user' ? 'You' : voiceSessionRef.current ? agentRef.current.name : 'Converse');
    setMessages((prev) => [
      ...prev,
      {
        id: uid('m'),
        role,
        sender,
        text,
        liveTaskList: options?.liveTaskList,
        quickReplies: options?.quickReplies,
        audioUrl: options?.audioUrl,
        audioDurationSec: options?.audioDurationSec,
        audioMimeType: options?.audioMimeType,
        createdAt: new Date().toISOString(),
      },
    ]);
    if (role === 'assistant') speakText(text);
  };

  const listFor = (choice: 'active' | 'completed' | 'all') =>
    dashboardTasks
      .filter((task) => !task.isArchived && (choice === 'all' || task.state === choice))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));

  const liveListText = formatReadableList(listFor(scope || 'active'), scope || 'active');

  const showList = (choice: 'active' | 'completed' | 'all') => {
    setMessages((prev) =>
      prev.map((m) => (m.liveTaskList ? { ...m, text: liveListText, liveTaskList: false } : m)),
    );
    setScope(choice);
    setLastShownTasks(null);
    setChoosingScope(false);
    push('assistant', formatReadableList(listFor(choice), choice), { liveTaskList: true });
  };

  const saveDrafts = async (selection: TaskBookingDraft[]) => {
    if (savingRef.current) return;
    savingRef.current = true;
    setDialogState((prev) => ({ ...prev, pendingDraft: null, partialSlot: null, pendingOptions: [] }));
    setOfferedAll(false);

    const key = (t: Pick<SampleTask, 'title' | 'dueDate' | 'dueTime'>) =>
      JSON.stringify([normalizeSpace(t.title).toLowerCase(), t.dueDate, t.dueTime || '']);
    const existing = new Set(tasks.map(key));

    let added = 0;
    let duplicates = 0;
    let incomplete = 0;
    let failed = 0;

    try {
      for (const draft of selection) {
        if (!draft.dueDate) {
          incomplete += 1;
          continue;
        }
        if (existing.has(key(draft))) {
          duplicates += 1;
          continue;
        }
        try {
          await onCreateTask(makeTaskFromDraft(draft));
          existing.add(key(draft));
          added += 1;
        } catch {
          failed += 1;
        }
      }

      const parts: string[] = [];
      if (added === 1 && selection.length === 1) {
        parts.push(`All set — I saved "${selection[0].title}".`);
      } else if (added > 0) {
        parts.push(`All set — I saved ${added} ${added === 1 ? 'task' : 'tasks'}.`);
      }
      if (duplicates > 0) parts.push(`${duplicates} ${duplicates === 1 ? 'was' : 'were'} already on your list.`);
      if (incomplete > 0) parts.push(`${incomplete} still needed a day before saving.`);
      if (failed > 0) parts.push(`${failed} could not be saved — please try again.`);

      push('assistant', parts.join(' ') || 'Nothing new was added.');
    } finally {
      savingRef.current = false;
    }
  };

  const fileItemToDraft = (item: UploadedTaskItem): TaskBookingDraft => ({
    title: item.title,
    dueDate: item.dueDate || todayStr,
    dueTime: item.dueTime,
    priority: 'medium',
    description: `From ${uploadedFile?.name || 'uploaded file'}`,
    source: 'file',
  });

  const handleAnswer = (
    raw: string,
    userMessageMeta?: { audioUrl?: string; audioDurationSec?: number; audioMimeType?: string; silentReply?: boolean },
  ) => {
    const text = normalizeSpace(raw);
    if (!text) return;
    if (userMessageMeta?.silentReply) suppressNextSpeakRef.current = true;
    push('user', text, userMessageMeta);
    const lower = text.toLowerCase();

    if (choosingScope) {
      if (/\b(both|all|everything|including completed)\b/.test(lower)) {
        showList('all');
        return;
      }
      if (/\b(completed|finished|done)\b/.test(lower)) {
        showList('completed');
        return;
      }
      if (/^(yes|yeah|yep|active|pending|sure|ok|okay)\b/.test(lower)) {
        showList('active');
        return;
      }
      if (/^(no|cancel|stop)\b/.test(lower)) {
        setChoosingScope(false);
        push('assistant', 'No problem — cancelled that.');
        return;
      }
      setChoosingScope(false);
    }

    if (offeredAll) {
      if (/^(yes|yeah|yep|sure|confirm|ok|okay|add all|book all)\b/.test(lower)) {
        if (uploadedFile && uploadedFile.items.length > 0) {
          void saveDrafts(uploadedFile.items.filter((i) => i.dueDate && i.dueTime).map(fileItemToDraft));
        }
        return;
      }
      if (/^(no|nope|cancel|skip|stop)\b/.test(lower)) {
        setOfferedAll(false);
        push('assistant', 'Okay, nothing was added from your file.');
        return;
      }
      setOfferedAll(false);
    }

    const now = new Date();
    const nowMinutes = now.getHours() * 60 + now.getMinutes();
    const result = planConverseTurn(text, dialogState, {
      todayStr,
      nowMinutes,
      persona: voiceSessionRef.current ? agentRef.current.name : 'Converse',
      isVoiceMode: Boolean(voiceSessionRef.current),
      tasks,
      calendarEvents,
      hasUploadedFile: Boolean(uploadedFile),
    });

    if (result.handled) {
      setDialogState(result.state);
      if (result.actions && result.actions.length > 0) {
        for (const action of result.actions) {
          if (action.type === 'create_task' && action.draft) {
            void saveDrafts([action.draft]);
          } else if (action.type === 'complete_task' && action.task) {
            onToggleTask?.(action.task);
          }
        }
      }
      if (result.reply) {
        push('assistant', result.reply, { quickReplies: result.quickReplies });
      }
      return;
    }

    if (result.delegateTo === 'edit_index') {
      const sourceList = lastShownTasks ?? (scope ? listFor(scope) : []);
      const idx = result.targetIndex ?? -1;
      const item = sourceList[idx];
      if (!item) {
        push('assistant', 'Please pick a number from your latest task list. Say "show all tasks" first if you need to see them.');
      } else {
        onEditTask?.(item);
        push('assistant', `Opened "${item.title}" so you can edit it comfortably.`);
      }
      return;
    }

    if (result.delegateTo === 'book_index') {
      const idx = result.targetIndex ?? -1;
      const item = uploadedFile?.items[idx];
      if (!item) {
        push('assistant', 'Please choose a task number from your uploaded file list.');
        return;
      }
      if (item.dueDate && item.dueTime) {
        const draft = fileItemToDraft(item);
        setDialogState((prev) => ({ ...prev, pendingDraft: draft }));
        push(
          'assistant',
          `Ready to save "${draft.title}" for ${draft.dueDate} at ${draft.dueTime}. Confirm whenever you are ready.`,
          { quickReplies: ['Confirm', 'Cancel'] },
        );
      } else {
        setDialogState((prev) => ({
          ...prev,
          partialSlot: { title: item.title, dueDate: item.dueDate || undefined, dueTime: item.dueTime },
        }));
        push(
          'assistant',
          `I have "${item.title}" from your file — could you share the ${!item.dueDate ? 'day' : ''}${!item.dueDate && !item.dueTime ? ' and ' : ''}${!item.dueTime ? 'time' : ''}?`,
          { quickReplies: ['Keep it unscheduled', 'Cancel'] },
        );
      }
      return;
    }

    if (result.delegateTo === 'book_all') {
      if (!uploadedFile || uploadedFile.items.length === 0) {
        push('assistant', 'Please upload a PDF or text file with tasks first.');
        return;
      }
      void saveDrafts(uploadedFile.items.filter((i) => i.dueDate && i.dueTime).map(fileItemToDraft));
      return;
    }

    if (result.delegateTo === 'date_query') {
      const query = parseTaskQuery(text, todayStr);
      if (query) {
        const answer = answerTaskQuery(dashboardTasks, text, todayStr);
        if (answer) {
          setLastShownTasks(answer.tasks);
          push('assistant', answer.text);
          return;
        }
      }
      const fallback = parseTaskQuery('today', todayStr);
      if (fallback) {
        const answer = answerTaskQuery(dashboardTasks, 'today', todayStr);
        if (answer) {
          setLastShownTasks(answer.tasks);
          push('assistant', answer.text);
          return;
        }
      }
    }

    if (result.delegateTo === 'list_tasks') {
      if (/\b(both|all|every)\b/.test(lower) && /\b(active|pending)\b/.test(lower) && /\b(completed|finished)\b/.test(lower)) {
        showList('all');
      } else if (/\b(active|pending)\b/.test(lower)) {
        showList('active');
      } else if (/\b(completed|finished)\b/.test(lower)) {
        showList('completed');
      } else if (scope) {
        showList(scope);
      } else {
        setChoosingScope(true);
        push('assistant', 'Would you like active tasks only, completed tasks, or both?', {
          quickReplies: ['Active', 'Completed', 'Both'],
        });
      }
      return;
    }

    if (result.delegateTo === 'doc_question' && uploadedFile) {
      push('assistant', answerFromFile(uploadedFile, text));
      return;
    }

    push(
      'assistant',
      "I'm happy to help plan your tasks. Ask about any date or month, say \"what should I do now?\", or tell me a task you'd like to add.",
    );
  };

  answerRef.current = handleAnswer;

  const resetVoiceBuffers = () => {
    voiceCommittedRef.current = '';
    voiceFinalRef.current = '';
    voiceInterimRef.current = '';
  };

  const finalizeVoice = () => {
    clearVoiceTimer();
    clearGreetingTimer();
    const transcript = refineEnglishTranscript(getCombinedVoiceTranscript());
    resetVoiceBuffers();
    stopRecognition();
    setListening(false);
    setInput('');
    if (transcript) {
      answerRef.current(transcript);
    } else if (voiceSessionRef.current && !speakingNowRef.current) {
      startVoiceRef.current();
    }
  };

  const scheduleVoiceFinalize = () => {
    clearVoiceTimer();
    voiceTimerRef.current = window.setTimeout(finalizeVoice, 2200);
  };

  const startVoice = (withGreeting = false) => {
    if (speakingNowRef.current) return;
    const win = window as WindowWithSpeech;
    const SR = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SR) {
      setVoiceMode(false);
      voiceSessionRef.current = null;
      push('assistant', 'Voice chat is not available on this device right now. You can still chat by typing.');
      return;
    }
    clearVoiceTimer();
    clearGreetingTimer();
    stopRecognition();

    const rec = new SR();
    recognitionRef.current = rec;
    resetVoiceBuffers();
    rec.lang = localeRef.current;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onresult = (event: SpeechRecognitionEventLike) => {
      clearGreetingTimer();
      let finals = '';
      let interims = '';
      for (let i = 0; i < event.results.length; i += 1) {
        const res = event.results[i];
        const piece = res?.[0]?.transcript || '';
        if (!piece) continue;
        if (res?.isFinal) finals += `${piece} `;
        else interims += `${piece} `;
      }
      voiceFinalRef.current = normalizeSpace(finals);
      voiceInterimRef.current = normalizeSpace(interims);
      const preview = refineEnglishTranscript(getCombinedVoiceTranscript());
      if (preview) {
        setInput(preview);
        scheduleVoiceFinalize();
      }
    };

    rec.onerror = (event: SpeechRecognitionErrorEventLike) => {
      clearVoiceTimer();
      clearGreetingTimer();
      if (event?.error === 'not-allowed' || event?.error === 'service-not-allowed') {
        setListening(false);
        voiceSessionRef.current = null;
        setVoiceMode(false);
        push('assistant', 'Microphone access was blocked. Allow mic access in your browser bar to talk with me.');
      }
    };

    rec.onend = () => {
      if (voiceSessionRef.current && !speakingNowRef.current && recognitionRef.current === rec) {
        voiceCommittedRef.current = getCombinedVoiceTranscript();
        voiceFinalRef.current = '';
        voiceInterimRef.current = '';
        clearVoiceRestartTimer();
        voiceRestartTimerRef.current = window.setTimeout(() => {
          if (voiceSessionRef.current && !speakingNowRef.current && recognitionRef.current === rec) {
            try {
              rec.start();
              setListening(true);
            } catch {
              setListening(false);
            }
          }
        }, 120);
      } else {
        setListening(false);
      }
    };

    try {
      rec.start();
      setListening(true);
    } catch {
      setListening(false);
    }

    if (withGreeting) {
      greetingTimerRef.current = window.setTimeout(() => {
        greetingTimerRef.current = null;
        if (voiceSessionRef.current && !getCombinedVoiceTranscript()) {
          push('assistant', softVoiceGreeting(agentRef.current), { sender: agentRef.current.name });
        }
      }, 2600);
    }
  };
  startVoiceRef.current = () => startVoice(false);

  const startVoiceSession = (id: AgentId = agentId) => {
    const next = VOICE_AGENTS.find((a) => a.id === id) ?? VOICE_AGENTS[0];
    setAgentId(id);
    agentRef.current = next;
    voiceSessionRef.current = id;
    setVoiceMode(true);
    speechTokenRef.current += 1;
    speakingNowRef.current = false;
    setSpeaking(false);
    if (speechFallbackRef.current !== null) {
      window.clearTimeout(speechFallbackRef.current);
      speechFallbackRef.current = null;
    }
    try {
      window.speechSynthesis?.cancel();
    } catch {
      // Ignore cancel errors.
    }
    startVoice(true);
  };

  const cancelVoiceSession = () => {
    voiceSessionRef.current = null;
    setVoiceMode(false);
    speechTokenRef.current += 1;
    speakingNowRef.current = false;
    setSpeaking(false);
    clearVoiceTimer();
    clearGreetingTimer();
    if (speechFallbackRef.current !== null) {
      window.clearTimeout(speechFallbackRef.current);
      speechFallbackRef.current = null;
    }
    resetVoiceBuffers();
    setInput('');
    stopRecognition();
    setListening(false);
    try {
      window.speechSynthesis?.cancel();
    } catch {
      // Ignore cancel errors.
    }
  };

  const stopAndSendVoice = () => {
    finalizeVoice();
  };

  const handleFileUpload = async (file: File | null) => {
    if (!file) return;
    const name = file.name || 'file';
    const lower = name.toLowerCase();
    const isPdf = lower.endsWith('.pdf') || file.type === 'application/pdf';
    const isText =
      /(\.txt|\.md|\.csv|\.log|\.json)$/i.test(lower) ||
      (file.type || '').startsWith('text/') ||
      file.type === 'application/json';
    if (!isPdf && !isText) {
      push('assistant', `Please choose a PDF or plain text file. "${name}" is not supported yet.`);
      return;
    }
    try {
      const text = isPdf ? await readPdfText(file) : await file.text();
      if (!normalizeSpace(text)) {
        push('assistant', `I opened "${name}", though it looks empty or has no readable text.`);
        return;
      }
      const info = parseUploadedFile(name, text.slice(0, 30000), todayStr);
      setUploadedFile(info);
      setDialogState((prev) => ({ ...prev, pendingDraft: null, partialSlot: null, pendingOptions: [] }));
      const readyCount = info.items.filter((i) => i.dueDate && i.dueTime).length;
      setOfferedAll(readyCount > 0);
      push(
        'assistant',
        info.items.length > 0
          ? `I found ${info.items.length} ${info.items.length === 1 ? 'task' : 'tasks'} in "${name}".\n${info.items
              .map((d, i) => `${i + 1}. ${d.title} — ${d.dueDate || 'day needed'}, ${d.dueTime || 'time needed'}`)
              .join('\n')}\nWould you like me to add all tasks that already have a day and time?`
          : `I read "${name}", though I did not spot clear tasks inside it. Feel free to ask about it or add a task directly.`,
        readyCount > 0 ? { quickReplies: ['Add all', 'Cancel'] } : undefined,
      );
    } catch {
      push('assistant', `I could not read "${name}". Please try another PDF or text file.`);
    }
  };

  const send = () => {
    const value = input;
    setInput('');
    handleAnswer(value);
  };

  const getCurrentNoteElapsedMs = () =>
    noteElapsedMsRef.current + (noteRecordingActiveRef.current && !notePausedRef.current ? Date.now() - noteSegmentStartRef.current : 0);

  const attachNoteSpeechRecognition = (delayMs = 0): Promise<boolean> =>
    new Promise((resolve) => {
      const win = window as WindowWithSpeech;
      const SR = win.SpeechRecognition || win.webkitSpeechRecognition;
      if (!SR) {
        resolve(false);
        return;
      }

      const rec = new SR();
      noteRecogRef.current = rec;
      noteRecStartedRef.current = false;
      rec.lang = localeRef.current;
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 1;

      let settled = false;
      const settle = (started: boolean) => {
        if (settled) return;
        settled = true;
        resolve(started);
      };

      const startTimeout = window.setTimeout(() => settle(noteRecStartedRef.current), delayMs + 450);

      rec.onstart = () => {
        noteRecStartedRef.current = true;
        window.clearTimeout(startTimeout);
        settle(true);
      };

      rec.onresult = (event: SpeechRecognitionEventLike) => {
        let finals = '';
        let interims = '';
        for (let i = 0; i < event.results.length; i += 1) {
          const res = event.results[i];
          const piece = res?.[0]?.transcript || '';
          if (!piece) continue;
          if (res?.isFinal) finals += `${piece} `;
          else interims += `${piece} `;
        }
        noteFinalTextRef.current = normalizeSpace(finals);
        noteInterimTextRef.current = normalizeSpace(interims);
        const combined = getCombinedNoteTranscript();
        const preview = refineEnglishTranscript(combined);
        if (preview) {
          noteGotSpeechResultRef.current = true;
          noteRecErrorRef.current = null;
          if (preview.length >= noteBestTranscriptRef.current.length || noteBestTranscriptRef.current === '') {
            noteBestTranscriptRef.current = preview;
          }
          setNoteLiveText(preview);
          if (noteWarningShownRef.current || noteSpeechWarningShownRef.current) {
            noteWarningShownRef.current = false;
            noteSpeechWarningShownRef.current = false;
            setNoteWarning(null);
          }
        }
      };

      rec.onend = () => {
        if (
          noteRecordingActiveRef.current &&
          !notePausedRef.current &&
          !noteCancelledRef.current &&
          noteRecogRef.current === rec
        ) {
          const latest = getCombinedNoteTranscript();
          if (latest) {
            noteCommittedTextRef.current = latest;
            const refined = refineEnglishTranscript(latest);
            if (refined.length >= noteBestTranscriptRef.current.length) {
              noteBestTranscriptRef.current = refined;
            }
          }
          noteFinalTextRef.current = '';
          noteInterimTextRef.current = '';
          clearNoteRestartTimer();
          noteRestartTimerRef.current = window.setTimeout(() => {
            if (
              noteRecordingActiveRef.current &&
              !notePausedRef.current &&
              !noteCancelledRef.current &&
              noteRecogRef.current === rec
            ) {
              try {
                rec.start();
              } catch {
                // Ignore transient restart errors; audio recording still continues.
              }
            }
          }, 120);
        }
      };

      rec.onerror = (event: SpeechRecognitionErrorEventLike) => {
        const code = event?.error || '';
        if (code && code !== 'no-speech') {
          noteRecErrorRef.current = code;
        }
        const hint = getSpeechRecognitionHint(code);
        if (hint && !noteCancelledRef.current && noteRecordingActiveRef.current) {
          noteWarningShownRef.current = true;
          setNoteWarning(hint);
        }
        if (code === 'not-allowed' || code === 'service-not-allowed' || code === 'audio-capture') {
          window.clearTimeout(startTimeout);
          settle(false);
        }
      };

      const launch = () => {
        if (noteRecogRef.current !== rec || noteCancelledRef.current || notePausedRef.current) {
          window.clearTimeout(startTimeout);
          settle(false);
          return;
        }
        try {
          rec.start();
        } catch {
          window.clearTimeout(startTimeout);
          settle(false);
        }
      };

      if (delayMs > 0) {
        window.setTimeout(launch, delayMs);
      } else {
        launch();
      }
    });

  const startAudioMeter = (stream: MediaStream) => {
    stopAudioMeter();
    const win = window as WindowWithSpeech;
    const AudioCtx = win.AudioContext || win.webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();
      noteAudioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.7;
      source.connect(analyser);

      const data = new Uint8Array(analyser.frequencyBinCount);
      noteLastSoundAtRef.current = Date.now();
      noteHeardAnySoundRef.current = false;
      noteWarningShownRef.current = false;

      const tick = (nowTs: number) => {
        if (!noteRecordingActiveRef.current) return;
        noteRafRef.current = requestAnimationFrame(tick);
        if (nowTs - noteLastMeterPaintRef.current < 70) return;
        noteLastMeterPaintRef.current = nowTs;

        if (notePausedRef.current) {
          setNoteBars(IDLE_BARS);
          return;
        }

        analyser.getByteFrequencyData(data);
        const sampleCount = Math.min(7, data.length);
        const nextBars: number[] = [];
        let maxLevel = 0;
        for (let i = 0; i < sampleCount; i += 1) {
          const val = data[i * 2] ?? data[i] ?? 0;
          if (val > maxLevel) maxLevel = val;
          nextBars.push(Math.max(18, Math.min(100, Math.round((val / 190) * 100))));
        }
        while (nextBars.length < 7) nextBars.push(20);
        setNoteBars(nextBars);

        if (maxLevel > 18) {
          noteHeardAnySoundRef.current = true;
          noteLastSoundAtRef.current = Date.now();
          if (noteWarningShownRef.current && !noteSpeechWarningShownRef.current) {
            noteWarningShownRef.current = false;
            setNoteWarning(null);
          }
          if (
            !noteGotSpeechResultRef.current &&
            !noteSpeechWarningShownRef.current &&
            getCurrentNoteElapsedMs() > 2800
          ) {
            noteSpeechWarningShownRef.current = true;
            setNoteWarning('Audio is recording, waiting for live English text — if your browser blocks both at once, try Live Voice.');
          }
        } else if (
          !noteHeardAnySoundRef.current &&
          !noteWarningShownRef.current &&
          Date.now() - noteLastSoundAtRef.current > 3500
        ) {
          noteWarningShownRef.current = true;
          setNoteWarning('No sound detected — check your microphone or speak closer.');
        }
      };

      noteRafRef.current = requestAnimationFrame(tick);
    } catch {
      // Fallback gracefully if AudioContext is unavailable in this browser.
    }
  };

  const resetNoteDraftRefs = () => {
    noteCommittedTextRef.current = '';
    noteFinalTextRef.current = '';
    noteInterimTextRef.current = '';
    noteBestTranscriptRef.current = '';
    noteGotSpeechResultRef.current = false;
    noteRecErrorRef.current = null;
    noteRecStartedRef.current = false;
    noteSpeechWarningShownRef.current = false;
    noteElapsedMsRef.current = 0;
    noteSegmentStartRef.current = 0;
    noteWarningShownRef.current = false;
    setNoteLiveText('');
    setNoteSeconds(0);
    setNoteWarning(null);
  };

  const startNoteElapsedTimer = () => {
    clearNoteTimer();
    noteSegmentStartRef.current = Date.now();
    noteTimerRef.current = window.setInterval(() => {
      const elapsedSec = Math.floor(getCurrentNoteElapsedMs() / 1000);
      setNoteSeconds(Math.min(MAX_VOICE_NOTE_SECONDS, elapsedSec));
      if (elapsedSec >= MAX_VOICE_NOTE_SECONDS) stopVoiceNoteRef.current();
    }, 200);
  };

  const togglePauseVoiceNote = () => {
    const recorder = noteRecorderRef.current;
    if (!recorder || recorder.state === 'inactive' || noteProcessing) return;

    if (!notePausedRef.current) {
      // Pause recording and commit captured English speech cleanly.
      noteElapsedMsRef.current = getCurrentNoteElapsedMs();
      notePausedRef.current = true;
      setNotePaused(true);
      clearNoteTimer();
      noteCommittedTextRef.current = getCombinedNoteTranscript();
      noteFinalTextRef.current = '';
      noteInterimTextRef.current = '';
      clearNoteRestartTimer();
      try {
        noteRecogRef.current?.stop();
      } catch {
        // Ignore stop errors.
      }
      noteRecogRef.current = null;
      if (recorder.state === 'recording' && typeof recorder.pause === 'function') {
        try {
          recorder.pause();
        } catch {
          // Ignore pause errors on browsers without MediaRecorder.pause.
        }
      }
      setNoteBars(IDLE_BARS);
    } else {
      // Resume recording seamlessly.
      notePausedRef.current = false;
      setNotePaused(false);
      noteLastSoundAtRef.current = Date.now();
      noteWarningShownRef.current = false;
      noteSpeechWarningShownRef.current = false;
      setNoteWarning(null);
      void attachNoteSpeechRecognition(0).then(() => {
        if (noteCancelledRef.current || notePausedRef.current) return;
        if (recorder.state === 'paused' && typeof recorder.resume === 'function') {
          try {
            recorder.resume();
          } catch {
            // Ignore resume errors.
          }
        }
      });
      startNoteElapsedTimer();
    }
  };

  const stopVoiceNote = () => {
    if (noteProcessing) return;
    if (!notePausedRef.current) {
      noteElapsedMsRef.current = getCurrentNoteElapsedMs();
    }
    noteRecordingActiveRef.current = false;
    notePausedRef.current = false;
    setNotePaused(false);
    clearNoteTimer();
    clearNoteRestartTimer();
    stopAudioMeter();

    const recorder = noteRecorderRef.current;
    const stopRecorderNow = () => {
      clearNoteWaitTimer();
      if (recorder && recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          setNoteProcessing(false);
          releaseNoteStream();
        }
      } else {
        setNoteProcessing(false);
        releaseNoteStream();
      }
    };

    // Stop speech recognition FIRST while the microphone stream is still active,
    // so the browser can flush the final spoken words before releasing the mic.
    const activeRec = noteRecogRef.current;
    if (activeRec) {
      setNoteProcessing(true);
      setNoteRecording(false);
      let flushed = false;
      const flushOnce = () => {
        if (flushed) return;
        flushed = true;
        clearNoteWaitTimer();
        stopRecorderNow();
      };
      activeRec.onend = flushOnce;
      stopNoteRecognition();
      noteWaitTimerRef.current = window.setTimeout(flushOnce, 1000);
      return;
    }

    if (recorder && recorder.state !== 'inactive') {
      setNoteProcessing(true);
      stopRecorderNow();
    } else {
      releaseNoteStream();
    }
    setNoteRecording(false);
  };
  stopVoiceNoteRef.current = stopVoiceNote;

  const cancelVoiceNote = () => {
    noteCancelledRef.current = true;
    noteRecordingActiveRef.current = false;
    notePausedRef.current = false;
    setNotePaused(false);
    setNoteProcessing(false);
    clearNoteTimer();
    clearNoteRestartTimer();
    clearNoteWaitTimer();
    stopAudioMeter();
    stopNoteRecognition();
    noteRecogRef.current = null;
    const recorder = noteRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        // Ignore stop errors.
      }
    }
    noteRecorderRef.current = null;
    releaseNoteStream();
    noteChunksRef.current = [];
    resetNoteDraftRefs();
    setNoteRecording(false);
  };

  useEffect(() => {
    if (!noteRecording) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        cancelVoiceNote();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const startVoiceNote = async () => {
    if (noteRecording || noteProcessing) return;
    const switchingFromVoiceCall = voiceMode;
    if (switchingFromVoiceCall) cancelVoiceSession();
    clearNoteWaitTimer();
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      push('assistant', 'Voice recording is not available on this device right now. You can still type your message.');
      return;
    }

    noteCancelledRef.current = false;
    noteRecordingActiveRef.current = true;
    notePausedRef.current = false;
    setNotePaused(false);
    resetNoteDraftRefs();

    // Start speech recognition FIRST (in the direct click gesture) before opening MediaRecorder,
    // avoiding microphone contention on Windows/Bluetooth headsets that starves live transcription.
    const speechReadyPromise = attachNoteSpeechRecognition(switchingFromVoiceCall ? 180 : 0);

    try {
      await speechReadyPromise;
      if (noteCancelledRef.current) {
        stopNoteRecognition();
        noteRecogRef.current = null;
        return;
      }

      // Use default audio constraints so the browser shares the already-active microphone
      // instead of reconfiguring sample rate/DSP drivers mid-session.
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (noteCancelledRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        stopNoteRecognition();
        noteRecogRef.current = null;
        return;
      }

      noteStreamRef.current = stream;
      noteChunksRef.current = [];

      const preferredMime = getSupportedAudioMimeType();
      notePreferredMimeRef.current = preferredMime;
      const recorderOptions: MediaRecorderOptions = preferredMime
        ? { mimeType: preferredMime, audioBitsPerSecond: AUDIO_RECORDING_BITRATE }
        : { audioBitsPerSecond: AUDIO_RECORDING_BITRATE };
      const recorder = new MediaRecorder(stream, recorderOptions);
      noteRecorderRef.current = recorder;

      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) noteChunksRef.current.push(event.data);
      };

      const sendCapturedNote = (clip: Blob, mimeType: string, elapsedMs: number) => {
        setNoteProcessing(false);
        if (noteCancelledRef.current || clip.size === 0) return;

        const combinedRefined = refineEnglishTranscript(getCombinedNoteTranscript());
        const transcript = combinedRefined || noteBestTranscriptRef.current;
        const heardAudio = noteHeardAnySoundRef.current;
        const recError = noteRecErrorRef.current;
        noteRecogRef.current = null;
        resetNoteDraftRefs();

        // Guard against accidental quick taps with no speech.
        if (elapsedMs < MIN_VOICE_NOTE_MS && !transcript) {
          suppressNextSpeakRef.current = true;
          push('assistant', 'That clip was very short. Hold on for a moment, speak your English request, then press Stop & Send.');
          return;
        }

        const durationSec = Math.max(1, Math.min(MAX_VOICE_NOTE_SECONDS, Math.round(elapsedMs / 1000)));
        const audioUrl = URL.createObjectURL(clip);
        noteUrlsRef.current.add(audioUrl);

        if (!transcript) {
          push('user', '(Voice note)', {
            audioUrl,
            audioDurationSec: durationSec,
            audioMimeType: mimeType,
          });
          suppressNextSpeakRef.current = true;
          if (heardAudio) {
            const detail =
              recError === 'audio-capture' || recError === 'aborted'
                ? 'Your browser paused live text while the recorder held the microphone.'
                : recError === 'network'
                  ? 'Live English text hit a brief connection hiccup while recording.'
                  : 'Your audio clip recorded clearly, though your browser did not return live English text during simultaneous recording.';
            push('assistant', `${detail} Use "Try Live Voice" for instant voice-to-text.`, {
              quickReplies: ['Try Live Voice'],
            });
          } else {
            push(
              'assistant',
              'I saved your clip here, though the microphone sounded very quiet. Check your mic input or try Live Voice.',
              { quickReplies: ['Try Live Voice'] },
            );
          }
          return;
        }

        answerRef.current(transcript, {
          audioUrl,
          audioDurationSec: durationSec,
          audioMimeType: mimeType,
          silentReply: true,
        });
      };

      recorder.onstop = () => {
        clearNoteTimer();
        clearNoteRestartTimer();
        stopAudioMeter();
        releaseNoteStream();
        noteRecorderRef.current = null;
        setNoteRecording(false);
        setNotePaused(false);

        if (noteCancelledRef.current) {
          noteChunksRef.current = [];
          noteCancelledRef.current = false;
          stopNoteRecognition();
          noteRecogRef.current = null;
          setNoteProcessing(false);
          resetNoteDraftRefs();
          return;
        }

        const mimeType = recorder.mimeType || notePreferredMimeRef.current || 'audio/webm';
        const clip = new Blob(noteChunksRef.current, { type: mimeType });
        noteChunksRef.current = [];
        const elapsedMs = noteElapsedMsRef.current || 0;
        sendCapturedNote(clip, mimeType, elapsedMs);
      };

      startAudioMeter(stream);

      noteElapsedMsRef.current = 0;
      setNoteSeconds(0);
      setNoteRecording(true);
      recorder.start(200);
      startNoteElapsedTimer();
    } catch (error) {
      stopNoteRecognition();
      noteRecogRef.current = null;
      releaseNoteStream();
      stopAudioMeter();
      setNoteRecording(false);
      setNotePaused(false);
      setNoteProcessing(false);
      resetNoteDraftRefs();
      push('assistant', getAudioRecordingErrorMessage(error));
    }
  };

  const removeMessageAudio = (messageId: string) => {
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== messageId || !m.audioUrl) return m;
        discardNoteUrl(m.audioUrl);
        return { ...m, audioUrl: undefined, audioRemoved: true };
      }),
    );
  };

  const statusText = listening
    ? `${activeAgent.name} is listening`
    : speaking
      ? `${activeAgent.name} is speaking`
      : voiceMode
        ? `${activeAgent.name} is ready`
        : noteRecording
          ? notePaused
            ? 'Recording paused'
            : 'Recording voice note'
          : noteProcessing
            ? 'Finishing transcript'
            : 'Converse · Typing mode';

  const statusDotClass =
    listening || (noteRecording && !notePaused)
      ? 'cv-status-dot cv-status-dot--listening'
      : speaking || voiceMode || noteProcessing
        ? 'cv-status-dot cv-status-dot--active'
        : 'cv-status-dot';

  const recordingBarClass = noteProcessing
    ? 'cv-recording-bar cv-recording-bar--processing'
    : notePaused
      ? 'cv-recording-bar cv-recording-bar--paused'
      : 'cv-recording-bar';

  return (
    <div className={`cv-shell${isPreview ? ' cv-shell--preview' : ''}`}>
      <div className="cv-main">
        <header className="cv-header">
          <div className="cv-header-top">
            <div className="cv-header-meta">
              <p className="cv-eyebrow">Workspace</p>
              <div className="cv-title-row">
                <h1 className="cv-title">Converse</h1>
                <span className="cv-status-pill" aria-live="polite">
                  <span className={statusDotClass} aria-hidden="true" />
                  {statusText}
                </span>
              </div>
              <p className="cv-subtitle">
                Chat warmly by typing with Converse, record a crisp English voice note, or start a live voice chat with Aarav or Ananya.
              </p>
            </div>
            {uploadedFile && (
              <Badge variant="accent">Attached: {uploadedFile.name}</Badge>
            )}
          </div>

          <div className="cv-voice-bar">
            <div className="cv-voice-left">
              <span className="cv-voice-label">Voice companion:</span>
              <div className="cv-persona-group" role="group" aria-label="Choose voice companion">
                {VOICE_AGENTS.map((agent) => {
                  const selected = agentId === agent.id;
                  return (
                    <button
                      key={agent.id}
                      type="button"
                      onClick={() => {
                        setAgentId(agent.id);
                        agentRef.current = agent;
                        if (voiceMode) startVoiceSession(agent.id);
                      }}
                      aria-pressed={selected}
                      title={`Talk with ${agent.name}`}
                      className={`cv-persona-btn${selected ? ' cv-persona-btn--active' : ''}`}
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                      {agent.name}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="cv-voice-actions">
              <select
                aria-label="English voice accent"
                value={englishLocale}
                onChange={(e) => {
                  const next = e.target.value as EnglishLocale;
                  setEnglishLocale(next);
                  localeRef.current = next;
                }}
                className="cv-locale-select"
              >
                {ENGLISH_LOCALE_OPTIONS.map((opt) => (
                  <option key={opt.code} value={opt.code}>
                    {opt.label}
                  </option>
                ))}
              </select>

              {!voiceMode ? (
                <button
                  type="button"
                  onClick={() => startVoiceSession(agentId)}
                  className="cv-voice-action cv-voice-action--start"
                >
                  <Mic className="w-3.5 h-3.5" />
                  <span>Start Voice</span>
                </button>
              ) : (
                <>
                  {listening && (
                    <button
                      type="button"
                      onClick={stopAndSendVoice}
                      className="cv-voice-action cv-voice-action--start"
                    >
                      <Square className="w-3 h-3 fill-current" />
                      <span>Send Voice</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={cancelVoiceSession}
                    className="cv-voice-action cv-voice-action--cancel"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Cancel Voice</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </header>

        <div ref={listRef} className="cv-stream">
          {messages.map((m, idx) => {
            const isLast = idx === messages.length - 1;
            const isUser = m.role === 'user';
            return (
              <div key={m.id} className={`cv-message ${isUser ? 'cv-message--user' : 'cv-message--assistant'}`}>
                <span className="cv-sender">{m.sender}</span>
                <div className={`cv-bubble ${isUser ? 'cv-bubble--user' : 'cv-bubble--assistant'}`}>
                  {m.audioUrl && (
                    <div className="cv-bubble-audio">
                      <ConverseVoiceNotePlayer
                        src={m.audioUrl}
                        durationSec={m.audioDurationSec ?? 1}
                        mimeType={m.audioMimeType}
                        onRemove={() => removeMessageAudio(m.id)}
                      />
                      <p className="cv-bubble-note">Voice note · stays on this device</p>
                    </div>
                  )}
                  {m.audioRemoved && <p className="cv-bubble-removed">Audio clip removed (text kept)</p>}
                  {m.liveTaskList ? liveListText : m.text}
                </div>
                {isLast && !isUser && m.quickReplies && m.quickReplies.length > 0 && (
                  <div className="cv-quick-replies">
                    {m.quickReplies.map((reply) => (
                      <button
                        key={reply}
                        type="button"
                        onClick={() => {
                          if (reply === 'Try Live Voice') {
                            startVoiceSession(agentId);
                          } else {
                            handleAnswer(reply);
                          }
                        }}
                        className="cv-chip"
                      >
                        {reply}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <footer className="cv-composer-dock">
          {dialogState.pendingDraft && (
            <div className="cv-preview-card">
              <div className="cv-preview-meta">
                <p className="cv-preview-label">Task preview</p>
                <p className="cv-preview-title">
                  {dialogState.pendingDraft.title}
                  <span className="cv-preview-when">
                    {' '}· {dialogState.pendingDraft.dueDate}
                    {dialogState.pendingDraft.dueTime ? ` at ${dialogState.pendingDraft.dueTime}` : ''}
                  </span>
                </p>
              </div>
              <div className="cv-preview-actions">
                <Button size="sm" variant="primary" onClick={() => void saveDrafts([dialogState.pendingDraft!])}>
                  <Check className="w-3.5 h-3.5" />
                  <span>Save Task</span>
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setDialogState((prev) => ({ ...prev, pendingDraft: null }));
                    push('assistant', 'No problem — cancelled that task preview.');
                  }}
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Cancel</span>
                </Button>
              </div>
            </div>
          )}

          {(noteRecording || noteProcessing) && (
            <div className={recordingBarClass} aria-live="polite">
              <div className="cv-recording-row">
                <div className="cv-recording-status">
                  <span className="cv-wave-live" aria-hidden="true">
                    {noteBars.map((height, idx) => (
                      <span
                        key={idx}
                        className="cv-wave-bar"
                        style={
                          noteProcessing
                            ? { height: '70%', animationDelay: `${idx * 90}ms` }
                            : { height: `${height}%` }
                        }
                      />
                    ))}
                  </span>
                  <span>
                    {noteProcessing
                      ? 'Finishing your English transcript...'
                      : notePaused
                        ? `Paused · ${formatClipDuration(noteSeconds)} / ${formatClipDuration(MAX_VOICE_NOTE_SECONDS)}`
                        : `Recording · ${formatClipDuration(noteSeconds)} / ${formatClipDuration(MAX_VOICE_NOTE_SECONDS)}`}
                  </span>
                </div>
                {!noteProcessing && (
                  <div className="cv-preview-actions">
                    <Button size="sm" variant="secondary" onClick={togglePauseVoiceNote}>
                      {notePaused ? <Play className="w-3 h-3 fill-current" /> : <Pause className="w-3 h-3 fill-current" />}
                      <span>{notePaused ? 'Resume' : 'Pause'}</span>
                    </Button>
                    <Button size="sm" variant="primary" onClick={stopVoiceNote}>
                      <Send className="w-3 h-3" />
                      <span>Stop &amp; Send</span>
                    </Button>
                    <Button size="sm" variant="ghost" onClick={cancelVoiceNote}>
                      <X className="w-3.5 h-3.5" />
                      <span>Cancel</span>
                    </Button>
                  </div>
                )}
              </div>
              {noteLiveText ? (
                <p className="cv-recording-heard">Heard: &ldquo;{noteLiveText}&rdquo;</p>
              ) : (
                !noteProcessing && (
                  <p className="cv-recording-hint">
                    {notePaused
                      ? 'Recording is paused. Click Resume to keep speaking or Stop & Send when ready.'
                      : 'Speak clearly in English. Press Pause to think, Escape to cancel, or Stop & Send when done.'}
                  </p>
                )
              )}
              {noteWarning && <p className="cv-recording-warning">{noteWarning}</p>}
            </div>
          )}

          <div className="cv-input-row">
            <label className="cv-tool-btn" title="Upload a PDF or text file">
              <FileText className="w-4 h-4" />
              <input
                type="file"
                hidden
                accept=".pdf,.txt,.md,.csv,.log,.json,text/plain,text/markdown,text/csv,application/json,application/pdf"
                onChange={(e) => {
                  const file = e.target.files?.[0] || null;
                  void handleFileUpload(file);
                  e.currentTarget.value = '';
                }}
              />
            </label>
            <button
              type="button"
              disabled={noteProcessing}
              onClick={noteRecording ? stopVoiceNote : () => void startVoiceNote()}
              aria-label={noteRecording ? 'Stop recording voice note' : 'Record a voice note'}
              title={noteRecording ? 'Stop and send voice note' : 'Record an English voice note'}
              className={`cv-tool-btn${noteRecording ? ' cv-tool-btn--recording' : ''}`}
            >
              {noteRecording ? <Square className="w-3.5 h-3.5 fill-current" /> : <Mic className="w-4 h-4" />}
            </button>
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
              }}
              placeholder={`Message ${activePersona}...`}
              rows={2}
              className="cv-textarea"
            />
            <Button variant="primary" size="md" onClick={send} aria-label="Send message" className="h-11 px-4 rounded-xl shrink-0">
              <Send className="w-4 h-4" />
              <span className="hidden sm:inline">Send</span>
            </Button>
          </div>
          <p className="cv-privacy-note">
            Typing, voice notes, and audio stay on your device while this page is open. Nothing is uploaded or saved.
          </p>
        </footer>
      </div>

      <aside className="cv-rail">
        <div className="cv-rail-section">
          <p className="cv-rail-eyebrow">Try asking</p>
          <div className="cv-rail-list">
            {SUGGESTIONS.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => setInput(q)}
                className="cv-suggestion-btn"
              >
                {q}
              </button>
            ))}
          </div>
        </div>

        {uploadedFile && (
          <div className="cv-rail-section">
            <div className="cv-rail-file-head">
              <div className="cv-rail-heading-row">
                <Sparkles className="w-4 h-4" />
                <h2 className="cv-rail-title">Attached File</h2>
              </div>
              <button
                type="button"
                aria-label="Remove attached file"
                title="Remove attached file"
                onClick={() => {
                  setUploadedFile(null);
                  setOfferedAll(false);
                }}
                className="cv-rail-detach"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <p className="cv-rail-copy">
              &ldquo;{uploadedFile.name}&rdquo; is open with {uploadedFile.items.length}{' '}
              {uploadedFile.items.length === 1 ? 'task' : 'tasks'} spotted.
            </p>
            {uploadedFile.items.length > 0 && (
              <div className="cv-rail-list cv-rail-tasks">
                <p className="cv-rail-eyebrow">Tasks found</p>
                {uploadedFile.items.map((item, i) => (
                  <button
                    key={`${item.title}-${i}`}
                    type="button"
                    onClick={() => handleAnswer(`book task ${i + 1}`)}
                    className="cv-rail-card"
                  >
                    <p className="cv-rail-card-title">
                      {i + 1}. {item.title}
                    </p>
                    <p className="cv-rail-card-meta">
                      <CalendarClock className="w-3 h-3" />
                      {item.dueDate || 'Day needed'}
                      {item.dueTime ? ` at ${item.dueTime}` : ''}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </aside>
    </div>
  );
};
