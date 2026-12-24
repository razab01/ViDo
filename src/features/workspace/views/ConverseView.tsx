import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarClock,
  Check,
  ChevronDown,
  FileText,
  MessageSquare,
  Mic,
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
import {
  checkTaskCreationConflict,
  findNextOpenSlotOnDate,
} from '../../../data/taskIntelligence';
import { getTodayDateString } from '../../../utils/dateUtils';
import {
  answerFromFile,
  parseUploadedFile,
  readPdfText,
  type UploadedFileInfo,
  type UploadedTaskItem,
} from './converseFileHelper';
import {
  ENGLISH_LOCALE_OPTIONS,
  VOICE_AGENTS,
  formatForSpeech,
  getDefaultEnglishLocale,
  getSpeechRecognitionHint,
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
import './ConverseView.css';

type Role = 'user' | 'assistant';

interface ChatMessage {
  id: string;
  role: Role;
  sender: string;
  liveTaskList?: boolean;
  text: string;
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
  selectedAgentId?: AgentId;
  onSelectAgent?: (agentId: AgentId) => void;
}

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

function readSpeechResults(event: SpeechRecognitionEventLike): { finals: string; interims: string } {
  let finals = '';
  let interims = '';
  for (let i = 0; i < event.results.length; i += 1) {
    const res = event.results[i];
    const piece = res?.[0]?.transcript || '';
    if (!piece) continue;
    if (res?.isFinal) finals += `${piece} `;
    else interims += `${piece} `;
  }
  return {
    finals: normalizeSpace(finals),
    interims: normalizeSpace(interims),
  };
}

export const ConverseView: React.FC<ConverseViewProps> = ({
  tasks,
  dashboardTasks = tasks,
  calendarEvents = [],
  onEditTask,
  onToggleTask,
  onCreateTask,
  isPreview = false,
  selectedAgentId,
  onSelectAgent,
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
  const [dictating, setDictating] = useState(false);
  const [dictationWarning, setDictationWarning] = useState<string | null>(null);
  const [internalAgentId, setInternalAgentId] = useState<AgentId>(selectedAgentId ?? 'aarav');
  const agentId = selectedAgentId ?? internalAgentId;
  const setAgentId = (nextId: AgentId) => {
    setInternalAgentId(nextId);
    onSelectAgent?.(nextId);
  };
  const [englishLocale, setEnglishLocale] = useState<EnglishLocale>(() => getDefaultEnglishLocale());
  const [companionMenuOpen, setCompanionMenuOpen] = useState(false);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [uploadedFile, setUploadedFile] = useState<UploadedFileInfo | null>(null);
  const [dialogState, setDialogState] = useState<DialogState>(EMPTY_DIALOG_STATE);
  const [offeredAll, setOfferedAll] = useState(false);
  const [scope, setScope] = useState<'active' | 'completed' | 'all' | null>(null);
  const [choosingScope, setChoosingScope] = useState(false);
  const [lastShownTasks, setLastShownTasks] = useState<SampleTask[] | null>(null);

  const listRef = useRef<HTMLDivElement>(null);
  const companionMenuRef = useRef<HTMLDivElement>(null);
  const savingRef = useRef(false);

  // Live voice companion refs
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

  // Direct voice-to-text dictation refs (no MediaRecorder, no mic contention)
  const dictationRecogRef = useRef<SpeechRecognitionLike | null>(null);
  const dictationActiveRef = useRef(false);
  const dictationBaseInputRef = useRef('');
  const dictationCommittedRef = useRef('');
  const dictationFinalRef = useRef('');
  const dictationInterimRef = useRef('');
  const dictationRestartTimerRef = useRef<number | null>(null);

  const answerRef = useRef<(text: string) => void>(() => {});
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

  const clearDictationRestartTimer = () => {
    if (dictationRestartTimerRef.current !== null) {
      window.clearTimeout(dictationRestartTimerRef.current);
      dictationRestartTimerRef.current = null;
    }
  };

  const clearGreetingTimer = () => {
    if (greetingTimerRef.current !== null) {
      window.clearTimeout(greetingTimerRef.current);
      greetingTimerRef.current = null;
    }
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

  const getCombinedDictationTranscript = () => {
    const withFinal = mergeTranscriptOverlap(dictationCommittedRef.current, dictationFinalRef.current);
    return normalizeSpace(mergeTranscriptOverlap(withFinal, dictationInterimRef.current));
  };

  const buildDictationInputValue = () => {
    const spoken = refineEnglishTranscript(getCombinedDictationTranscript());
    const base = dictationBaseInputRef.current.trim();
    if (!spoken) return dictationBaseInputRef.current;
    return base ? `${base} ${spoken}` : spoken;
  };

  const stopDictation = () => {
    dictationActiveRef.current = false;
    clearDictationRestartTimer();
    const rec = dictationRecogRef.current;
    dictationRecogRef.current = null;
    if (rec) {
      try {
        rec.stop();
      } catch {
        // Ignore stop errors when recognition already ended.
      }
    }
    setDictating(false);
    setDictationWarning(null);
  };

  const cancelDictation = () => {
    const original = dictationBaseInputRef.current;
    stopDictation();
    dictationCommittedRef.current = '';
    dictationFinalRef.current = '';
    dictationInterimRef.current = '';
    setInput(original);
  };

  useEffect(
    () => () => {
      voiceSessionRef.current = null;
      speechTokenRef.current += 1;
      clearVoiceTimer();
      clearVoiceRestartTimer();
      clearDictationRestartTimer();
      clearGreetingTimer();
      if (speechFallbackRef.current !== null) window.clearTimeout(speechFallbackRef.current);
      stopRecognition();
      dictationActiveRef.current = false;
      try {
        dictationRecogRef.current?.stop();
      } catch {
        // Ignore cleanup errors.
      }
      try {
        window.speechSynthesis?.cancel();
      } catch {
        // Ignore cleanup errors.
      }
    },
    [],
  );

  useEffect(() => {
    if (!dictating) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        cancelDictation();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  useEffect(() => {
    if (!companionMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (companionMenuRef.current && !companionMenuRef.current.contains(event.target as Node)) {
        setCompanionMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setCompanionMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [companionMenuOpen]);

  const speakText = (text: string) => {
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

    const workingTasks: SampleTask[] = [...tasks];
    let added = 0;
    let incomplete = 0;
    let failed = 0;
    const duplicateNotes: string[] = [];
    const conflictNotes: string[] = [];
    let retryDraft: TaskBookingDraft | null = null;
    let retrySuggestedTime: string | null = null;

    try {
      for (const draft of selection) {
        if (!draft.dueDate) {
          incomplete += 1;
          continue;
        }
        const conflict = checkTaskCreationConflict(draft, workingTasks);
        if (conflict) {
          const existing = conflict.existingTask;
          const when = existing.dueTime ? `${existing.dueDate} at ${existing.dueTime}` : existing.dueDate;
          if (conflict.kind === 'duplicate') {
            duplicateNotes.push(`"${existing.title}" is already scheduled for ${when} (same title, day, and time).`);
          } else {
            const suggested = draft.dueTime
              ? findNextOpenSlotOnDate(draft.dueDate, draft.dueTime, workingTasks)
              : null;
            if (suggested && selection.length === 1) {
              retryDraft = { ...draft, dueTime: suggested };
              retrySuggestedTime = suggested;
              conflictNotes.push(
                `"${existing.title}" is already using ${when}. No two tasks can share the same time — would you like "${draft.title}" at ${suggested} instead?`,
              );
            } else {
              conflictNotes.push(
                `"${existing.title}" is already using ${when}. Please pick a different time for "${draft.title}".`,
              );
            }
          }
          continue;
        }
        try {
          const created = makeTaskFromDraft(draft);
          await onCreateTask(created);
          workingTasks.push(created);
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
      if (duplicateNotes.length > 0) parts.push(...duplicateNotes);
      if (conflictNotes.length > 0) parts.push(...conflictNotes);
      if (incomplete > 0) parts.push(`${incomplete} still needed a day before saving.`);
      if (failed > 0) parts.push(`${failed} could not be saved — please try again.`);

      if (retryDraft && retrySuggestedTime) {
        setDialogState((prev) => ({ ...prev, pendingDraft: retryDraft }));
        push('assistant', parts.join(' '), { quickReplies: ['Confirm', 'Cancel'] });
      } else {
        push('assistant', parts.join(' ') || 'Nothing new was added.');
      }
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

  const handleAnswer = (raw: string) => {
    const text = normalizeSpace(raw);
    if (!text) return;
    push('user', text);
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
      const { finals, interims } = readSpeechResults(event);
      voiceFinalRef.current = finals;
      voiceInterimRef.current = interims;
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
    if (dictating) stopDictation();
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

  const startDictation = () => {
    if (dictating) {
      stopDictation();
      return;
    }
    if (voiceMode) cancelVoiceSession();

    const win = window as WindowWithSpeech;
    const SR = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SR) {
      push('assistant', 'Voice input is not available on this device right now. You can still type your message.');
      return;
    }

    dictationBaseInputRef.current = input;
    dictationCommittedRef.current = '';
    dictationFinalRef.current = '';
    dictationInterimRef.current = '';
    dictationActiveRef.current = true;
    setDictationWarning(null);

    const rec = new SR();
    dictationRecogRef.current = rec;
    rec.lang = localeRef.current;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onresult = (event: SpeechRecognitionEventLike) => {
      const { finals, interims } = readSpeechResults(event);
      dictationFinalRef.current = finals;
      dictationInterimRef.current = interims;
      setInput(buildDictationInputValue());
      setDictationWarning(null);
    };

    rec.onerror = (event: SpeechRecognitionErrorEventLike) => {
      const code = event?.error || '';
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        stopDictation();
        push('assistant', 'Microphone access was blocked. Allow mic access in your browser bar to use voice to text.');
        return;
      }
      const hint = getSpeechRecognitionHint(code);
      if (hint && dictationActiveRef.current) {
        setDictationWarning(hint);
      }
    };

    rec.onend = () => {
      if (dictationActiveRef.current && dictationRecogRef.current === rec) {
        dictationCommittedRef.current = getCombinedDictationTranscript();
        dictationFinalRef.current = '';
        dictationInterimRef.current = '';
        clearDictationRestartTimer();
        dictationRestartTimerRef.current = window.setTimeout(() => {
          if (dictationActiveRef.current && dictationRecogRef.current === rec) {
            try {
              rec.start();
            } catch {
              stopDictation();
            }
          }
        }, 120);
      } else {
        setDictating(false);
      }
    };

    try {
      rec.start();
      setDictating(true);
    } catch {
      stopDictation();
      push('assistant', 'Could not start voice to text right now. Please try again or type your message.');
    }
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
    const value = dictating ? buildDictationInputValue() : input;
    if (dictating) stopDictation();
    setInput('');
    handleAnswer(value);
  };

  const statusText = listening
    ? `${activeAgent.name} · Listening`
    : speaking
      ? `${activeAgent.name} · Speaking`
      : voiceMode
        ? `${activeAgent.name} · Ready`
        : dictating
          ? 'Listening'
          : '';

  const isStatusActive = listening || speaking || voiceMode || dictating;

  const statusDotClass =
    listening || dictating
      ? 'cv-status-dot cv-status-dot--listening'
      : speaking || voiceMode
        ? 'cv-status-dot cv-status-dot--active'
        : 'cv-status-dot';

  return (
    <div className={`cv-shell${isPreview ? ' cv-shell--preview' : ''}`}>
      <div className="cv-main">
        <header className="cv-header">
          <div className="cv-header-brand">
            <span className="cv-logo" aria-hidden="true">
              <MessageSquare className="w-4 h-4" />
            </span>
            <h1 className="cv-title">Converse</h1>
            {isStatusActive ? (
              <span className="cv-status-pill" aria-live="polite">
                <span className={statusDotClass} aria-hidden="true" />
                {statusText}
              </span>
            ) : (
              <span
                className={statusDotClass}
                title="Typing mode"
                aria-label="Typing mode"
              />
            )}
            {uploadedFile && (
              <Badge variant="accent">Attached: {uploadedFile.name}</Badge>
            )}
          </div>

          <div className="cv-header-controls">
            <div className="cv-companion-wrap" ref={companionMenuRef}>
              <button
                type="button"
                aria-label="Voice companion and accent settings"
                aria-haspopup="menu"
                aria-expanded={companionMenuOpen}
                onClick={() => setCompanionMenuOpen((open) => !open)}
                className={`cv-companion-trigger${companionMenuOpen ? ' cv-companion-trigger--open' : ''}`}
              >
                <Volume2 className="w-3.5 h-3.5" />
                <span>{activeAgent.name}</span>
                <ChevronDown className="w-3.5 h-3.5 cv-companion-caret" />
              </button>

              {companionMenuOpen && (
                <div className="cv-companion-menu" role="menu" aria-label="Voice settings">
                  <p className="cv-companion-section-label">Voice companion</p>
                  {VOICE_AGENTS.map((agent) => {
                    const selected = agentId === agent.id;
                    return (
                      <button
                        key={agent.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={selected}
                        onClick={() => {
                          setAgentId(agent.id);
                          agentRef.current = agent;
                          setCompanionMenuOpen(false);
                          if (voiceMode) startVoiceSession(agent.id);
                        }}
                        className={`cv-companion-item${selected ? ' cv-companion-item--active' : ''}`}
                      >
                        <span>{agent.name}</span>
                        {selected && <Check className="w-3.5 h-3.5" />}
                      </button>
                    );
                  })}

                  <div className="cv-companion-divider" />

                  <p className="cv-companion-section-label">English accent</p>
                  {ENGLISH_LOCALE_OPTIONS.map((opt) => {
                    const selected = englishLocale === opt.code;
                    return (
                      <button
                        key={opt.code}
                        type="button"
                        role="menuitemradio"
                        aria-checked={selected}
                        onClick={() => {
                          setEnglishLocale(opt.code);
                          localeRef.current = opt.code;
                          setCompanionMenuOpen(false);
                        }}
                        className={`cv-companion-item${selected ? ' cv-companion-item--active' : ''}`}
                      >
                        <span>{opt.label}</span>
                        {selected && <Check className="w-3.5 h-3.5" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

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
                  <span>Cancel</span>
                </button>
              </>
            )}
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
                  {m.liveTaskList ? liveListText : m.text}
                </div>
                {isLast && !isUser && m.quickReplies && m.quickReplies.length > 0 && (
                  <div className="cv-quick-replies">
                    {m.quickReplies.map((reply) => (
                      <button
                        key={reply}
                        type="button"
                        onClick={() => handleAnswer(reply)}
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

          {dictating && (
            <div className="cv-recording-bar" aria-live="polite">
              <div className="cv-recording-row">
                <div className="cv-recording-status">
                  <span className="cv-status-dot cv-status-dot--listening" aria-hidden="true" />
                  <span>Listening in English — speak naturally and watch your text appear below</span>
                </div>
                <div className="cv-preview-actions">
                  <Button size="sm" variant="secondary" onClick={stopDictation}>
                    <Check className="w-3.5 h-3.5" />
                    <span>Done</span>
                  </Button>
                  <Button size="sm" variant="primary" onClick={send}>
                    <Send className="w-3 h-3" />
                    <span>Send</span>
                  </Button>
                  <Button size="sm" variant="ghost" onClick={cancelDictation}>
                    <X className="w-3.5 h-3.5" />
                    <span>Cancel</span>
                  </Button>
                </div>
              </div>
              {dictationWarning && <p className="cv-recording-warning">{dictationWarning}</p>}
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
              onClick={startDictation}
              aria-label={dictating ? 'Stop voice to text' : 'Voice to text'}
              title={dictating ? 'Stop voice to text' : 'Dictate English text note'}
              className={`cv-tool-btn${dictating ? ' cv-tool-btn--recording' : ''}`}
            >
              {dictating ? <Square className="w-3.5 h-3.5 fill-current" /> : <Mic className="w-4 h-4" />}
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
            Your chat and voice input stay on this device while this page is open. Nothing is uploaded or saved.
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
