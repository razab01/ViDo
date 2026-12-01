import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  AudioLines,
  FileText,
  Globe,
  Loader2,
  Mic,
  Paperclip,
  Plus,
  Send,
  Sparkles,
  Square,
  Volume2,
  X,
} from 'lucide-react';
import { Button, Card } from '../../components/ui';
import { buildTaskFlowchart } from '../../data/flowchart';
import type { SampleTask } from '../../data/sampleTasks';
import { handleTaskDraftMessage } from '../../data/taskCreation';
import {
  loadChatDocument,
  wantsDocumentOverview,
  type ChatDocument,
} from './documentAnswer';
import { MessageText } from './MessageText';
import { FlowchartPreview } from '../workspace/FlowchartPreview';
import { profileData } from '../ml-lab/engine';
import type { Dataset, Profile } from '../ml-lab/engine';
import {
  answerWithPython,
  classifyConverseIntent,
  isPythonAvailable,
  transcribeAudioWithPython,
  type ConversePolicyResult,
  type PythonAnswerResult,
} from '../ml-lab/pythonApi';
import {
  buildTaskContext,
  findTaskMutation,
  rememberUserLocation,
  resolveTaskReferenceQuestion,
  wantsTaskGuidance,
} from './taskGuidance';
import {
  getActiveResult,
  readSnapshot,
  subscribeActiveResult,
} from '../ml-lab/mlStore';
import { answerLocally, resolveQuestion, type ChatTurn } from './chatBrain';
import { recordGreetingOutcome } from './smartAnswers';
import {
  applyOfflineFlowchartReply,
  bookingConfirmation,
  FLOWCHART_QUESTION,
  isGraphBookingRequest,
  localBookingTasks,
  plannedTaskToSampleTask,
} from './planBooking';
import {
  addMessage,
  createThread,
  ensureActiveThread,
  getActiveChatId,
  patchMessage,
  readThreads,
  setThreadBooking,
  setThreadDocument,
  setThreadLastTask,
  setThreadTaskDraft,
  subscribeThreads,
} from './chatStore';
import type { ChatMessage, ChatThread } from './chatStore';
import {
  robotSpeechAvailable,
  speakReply,
  speechAvailable,
  stopSpeaking,
  warmRobotVoice,
} from './speech';
import {
  getVoicePersona,
  readVoicePersonaId,
  saveVoicePersonaId,
  VOICE_PERSONAS,
  voiceIntroduction,
} from './voicePersonas';
import { startVoiceRecording } from './voiceRecorder';

export interface ChatLabPageProps {
  userId?: string;
  tasks?: SampleTask[];
  onCreateTask?: (task: SampleTask) => void;
  onUpdateTask?: (task: SampleTask) => void;
}

const SUGGESTIONS = [
  'Book a task for tomorrow at 9am',
  'Book the tasks in my attachment',
];

type VoiceChatPhase = 'introducing' | 'speaking' | 'transcribing' | 'hearing' | 'listening';

const VOICE_PHASE_LABEL: Record<VoiceChatPhase, string> = {
  introducing: 'Introducing',
  speaking: 'Speaking',
  transcribing: 'Transcribing',
  hearing: 'Hearing you',
  listening: 'Listening',
};

const VOICE_PHASE_HINT: Record<VoiceChatPhase, string> = {
  introducing: 'Your voice is saying hello before the microphone opens.',
  speaking: 'The reply is playing. Your microphone opens again when it ends.',
  transcribing: 'Turning your speech into text with offline transcription.',
  hearing: 'I can hear you — keep talking.',
  listening: 'Speak naturally, or tap “Speak now” if I miss you.',
};

/** A reply can be spoken by an installed browser voice or the offline robot voice. */
const voiceOutputAvailable = (): boolean => speechAvailable() || robotSpeechAvailable();

const id = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const turnsFrom = (messages: ChatMessage[]): ChatTurn[] => {
  const turns: ChatTurn[] = [];
  for (let index = 0; index < messages.length - 1; index += 1) {
    if (messages[index].role === 'user' && messages[index + 1].role === 'assistant') {
      turns.push({ question: messages[index].text, answer: messages[index + 1].text });
      index += 1;
    }
  }
  return turns;
};

const GRAPH_REQUEST_RE =
  /\b(?:process\s+graph|process\s+diagram|flowchart|flow\s*chart|workflow|diagram)\b/i;
const GRAPH_REFERENCE_RE = /\b(?:this|it|that|last|previous|current)\b|just\s+made/i;

const wantsLastTaskGraph = (text: string): boolean =>
  GRAPH_REQUEST_RE.test(text) && GRAPH_REFERENCE_RE.test(text);

const formatBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const documentTypeLabel = (name: string): string => {
  const extension = name.toLowerCase().split('.').pop() ?? '';
  const labels: Record<string, string> = {
    pdf: 'PDF',
    docx: 'Word',
    txt: 'Text',
    md: 'Markdown',
    markdown: 'Markdown',
    csv: 'CSV',
    json: 'JSON',
  };
  return labels[extension] ?? 'Document';
};

export const ChatLabPage: React.FC<ChatLabPageProps> = ({
  userId = 'demo-user-uid',
  tasks,
  onCreateTask,
  onUpdateTask,
}) => {
  const [initialSnapshot] = useState(() => readSnapshot(userId));
  const [active, setActive] = useState(() => getActiveResult(userId));
  const [threads, setThreads] = useState<ChatThread[]>(() => readThreads(userId));
  const [activeId, setActiveId] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [documentBusy, setDocumentBusy] = useState(false);
  const [documentError, setDocumentError] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [voiceChat, setVoiceChat] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [introducing, setIntroducing] = useState(false);
  const [voicePersonaId, setVoicePersonaId] = useState(readVoicePersonaId);
  const [micLevel, setMicLevel] = useState(0);
  /** Staged in the composer; it is posted only with the next chat message. */
  const [pendingDocument, setPendingDocument] = useState<ChatDocument | null>(null);
  const persona = getVoicePersona(voicePersonaId);
  const personaRef = useRef(persona);
  personaRef.current = persona;
  const endRef = useRef<HTMLDivElement | null>(null);
  const documentInputRef = useRef<HTMLInputElement | null>(null);
  const recorderRef = useRef<{ stop: (discard?: boolean) => void } | null>(null);
  const recordingPendingRef = useRef(false);
  const voiceChatRef = useRef(false);
  const voiceAvailableRef = useRef<boolean | null>(null);
  const speakingRef = useRef(false);
  const speechRunRef = useRef(0);
  const restartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const speechWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const introWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const introRunRef = useRef(0);
  const spokenRef = useRef<{ threadId: string | null; ids: Set<string> }>({
    threadId: null,
    ids: new Set(),
  });
  const speakNextRef = useRef(false);

  useEffect(() => {
    const unsubscribeChats = subscribeThreads(userId, () => {
      setThreads(readThreads(userId));
      setActiveId(getActiveChatId(userId));
    });
    const unsubscribeModel = subscribeActiveResult(userId, setActive);

    // Subscribe first so a thread created on this first render is reflected in
    // state even if someone types before the initial effect settles.
    ensureActiveThread(userId);
    setThreads(readThreads(userId));
    setActiveId(getActiveChatId(userId));

    return () => {
      unsubscribeChats();
      unsubscribeModel();
    };
  }, [userId]);

  useEffect(() => {
    setThreads(readThreads(userId));
    setActiveId(getActiveChatId(userId));
  }, [userId]);

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [threads, activeId]);

  useEffect(
    () => () => {
      voiceChatRef.current = false;
      if (restartTimerRef.current !== null) clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
      if (speechWatchdogRef.current !== null) clearTimeout(speechWatchdogRef.current);
      speechWatchdogRef.current = null;
      if (introWatchdogRef.current !== null) clearTimeout(introWatchdogRef.current);
      introWatchdogRef.current = null;
      recorderRef.current?.stop(true);
      recorderRef.current = null;
      stopSpeaking();
    },
    []
  );

  const thread = useMemo(
    () => threads.find((item) => item.id === (activeId ?? threads[0]?.id)) ?? null,
    [threads, activeId]
  );
  const messages = thread?.messages ?? [];

  const dataset: Dataset | null = active?.dataset ?? initialSnapshot?.dataset ?? null;
  const profile: Profile = active?.profile ?? initialSnapshot?.profile ?? profileData([], []);
  const suggestions = active?.suggestions ?? [];
  const voiceChatPhase: VoiceChatPhase | null = !voiceChat
    ? null
    : introducing
      ? 'introducing'
      : speaking
        ? 'speaking'
        : transcribing
          ? 'transcribing'
          : listening && micLevel > 0.18
            ? 'hearing'
            : 'listening';
  const voiceChatStatus = !voiceChat
    ? null
    : introducing
      ? `${persona.name} is saying hello…`
      : speaking
        ? `${persona.name} is speaking…`
        : transcribing
          ? 'Listening back…'
          : listening
            ? micLevel > 0.18
              ? 'I can hear you — keep talking.'
              : 'Listening… tap “Speak now” if I miss you.'
            : `${persona.name} is listening — speak naturally.`;
  const voiceMeterWidth =
    voiceChatPhase === 'introducing' || voiceChatPhase === 'speaking'
      ? 100
      : voiceChatPhase === 'transcribing'
        ? 68
        : Math.min(100, Math.round(micLevel * 100));

  const ask = async (raw: string) => {
    // Sending a staged document with no text is a request to tell the user
    // what is in it, not an empty message to discard.
    const question = raw.trim() || (pendingDocument ? 'Tell me about this document.' : '');
    if (!question || busy) return;
    // The turn after a greeting tells us whether that wording moved the chat
    // forward. Feed that signal to the shared greeting selector before the new
    // message is added, so the same reply is not immediately chosen again.
    const previousAssistantReply = [...messages]
      .reverse()
      .find((item) => item.role === 'assistant' && !item.pending)?.text;
    if (previousAssistantReply) recordGreetingOutcome(previousAssistantReply, question);
    const attachedDocument = pendingDocument;
    setPendingDocument(null);

    // A fast click can arrive before the thread effect has published state.
    // Never drop the message silently in that case.
    let currentThread = thread;
    if (!currentThread) {
      currentThread = ensureActiveThread(userId);
      setThreads(readThreads(userId));
      setActiveId(currentThread.id);
    }

    const history = turnsFrom(messages);
    const userLocation = rememberUserLocation(question, history);
    const pronounResolved = resolveQuestion(question, history);
    // The workspace owns the live task records. Send a compact snapshot so a
    // "what's the update" or "how do I finish it" question can be grounded in
    // the user's own tasks instead of a generic encyclopedia answer.
    const taskContext = buildTaskContext(tasks, currentThread.lastTask);
    const mutationTasks =
      currentThread.lastTask && !tasks?.some((task) => task.id === currentThread.lastTask?.id)
        ? [...(tasks ?? []), currentThread.lastTask]
        : tasks ?? [];
    // "2nd one" and "last one" refer to the latest numbered task list, so the
    // resolved title has to be in the question before any routing decision.
    const resolved = resolveTaskReferenceQuestion(
      pronounResolved,
      history,
      mutationTasks
    );
    const activeDocument = attachedDocument ?? currentThread.document;
    const hasDocument = Boolean(activeDocument);
    const graphBookingActive = Boolean(currentThread.booking);
    const taskMutation = findTaskMutation(resolved, mutationTasks, history);
    const documentOverviewRequest =
      Boolean(activeDocument) && wantsDocumentOverview(resolved);
    const taskQuestion =
      !taskMutation &&
      !documentOverviewRequest &&
      wantsTaskGuidance(resolved, taskContext);
    const pythonAvailable = await isPythonAvailable();

    // The DPO router only helps with task-request wording. Deterministic
    // routing stays a hard gate, and ordinary chat never pays for a policy call.
    const taskWording =
      /\b(?:task|tasks|todo|todos|to-?do|remind|reminder|remember|forget|schedule|book|plan|agenda|list|jot|note|ping|put|add|create|make|set\s+up|need\s+to|want\s+to)\b/i.test(
        resolved
      );
    let policy: ConversePolicyResult | null = null;
    if (pythonAvailable && taskWording && !graphBookingActive && !taskQuestion && !taskMutation) {
      try {
        policy = await classifyConverseIntent(resolved, hasDocument);
      } catch {
        policy = null;
      }
    }
    const policyCreateTask =
      policy?.action === 'create_task' && policy.confidence >= 0.55;
    const policyBookPlan =
      policy?.action === 'book_plan' && policy.confidence >= 0.55;
    const graphBookingRequest =
      isGraphBookingRequest(resolved, hasDocument) ||
      (policyBookPlan && !policyCreateTask);
    const dpoTaskPrompt =
      policyCreateTask && !graphBookingRequest && !graphBookingActive && policy
        ? policy.canonicalPrompt
        : null;

    const userMessage: ChatMessage = {
      id: id(),
      role: 'user',
      text: question,
      ...(attachedDocument ? { attachment: attachedDocument } : {}),
    };
    const pendingMessage: ChatMessage = { id: id(), role: 'assistant', text: '', pending: true };
    addMessage(userId, currentThread.id, userMessage);
    if (attachedDocument) {
      setThreadDocument(userId, currentThread.id, attachedDocument);
      // A booking turn should go straight to the plan; the "Loaded…" aside is
      // only useful when the user is asking about the document itself.
      if (!graphBookingRequest && !taskQuestion && !wantsDocumentOverview(resolved)) {
        addMessage(userId, currentThread.id, {
          id: id(),
          role: 'assistant',
          text: `Loaded "${attachedDocument.name}". Ask me anything about it.`,
        });
      }
    }
    addMessage(userId, currentThread.id, pendingMessage);
    setInput('');
    setBusy(true);

    try {
      // Explicit field edits are workspace mutations, not encyclopedia topics.
      // Resolve the task from the current wording or the task just discussed.
      if (taskMutation) {
        if (taskMutation.patch && taskMutation.task && onUpdateTask) {
          const updatedTask: SampleTask = { ...taskMutation.task, ...taskMutation.patch };
          onUpdateTask(updatedTask);
          setThreadLastTask(userId, currentThread.id, updatedTask);
        }
        patchMessage(userId, currentThread.id, pendingMessage.id, {
          text: taskMutation.patch && taskMutation.task && !onUpdateTask
            ? 'Task updates are not available in this workspace.'
            : taskMutation.reply,
          pending: false,
        });
        return;
      }

      if (
        onCreateTask &&
        currentThread.lastTask &&
        !currentThread.taskDraft &&
        wantsLastTaskGraph(question)
      ) {
        const flowchart = buildTaskFlowchart(currentThread.lastTask.title);
        const updatedTask: SampleTask = { ...currentThread.lastTask, flowchart };
        setThreadLastTask(userId, currentThread.id, updatedTask);
        onUpdateTask?.(updatedTask);
        patchMessage(userId, currentThread.id, pendingMessage.id, {
          text: `Here's a process graph for "${currentThread.lastTask.title}".`,
          pending: false,
          flowchart,
        });
        return;
      }

      // A booking request belongs to Graph RAG even when an attachment is
      // active. Clear any stale draft so follow-ups cannot be pulled back into
      // the old "what should I call it" loop.
      if ((graphBookingRequest || graphBookingActive) && currentThread.taskDraft) {
        setThreadTaskDraft(userId, currentThread.id, null);
      }

      if (onCreateTask && !graphBookingRequest && !graphBookingActive && !taskQuestion) {
        const taskResult = handleTaskDraftMessage(
          dpoTaskPrompt ?? question,
          currentThread.taskDraft ?? null
        );
        if (taskResult.handled) {
          setThreadTaskDraft(userId, currentThread.id, taskResult.draft);
          if (taskResult.task) {
            onCreateTask(taskResult.task);
            setThreadLastTask(userId, currentThread.id, taskResult.task);
          }
          patchMessage(userId, currentThread.id, pendingMessage.id, {
            text: taskResult.reply,
            pending: false,
            ...(taskResult.flowchart ? { flowchart: taskResult.flowchart } : {}),
          });
          return;
        }
      }

      let answer = '';
      // The callback can run inside answerWithPython; a plain `let` would be
      // narrowed to null by TypeScript because the assignment is indirect.
      const pythonResultRef: { current: PythonAnswerResult | null } = { current: null };

      // Offline flowchart answers resume a single-task booking without the
      // Python service, matching the same one-question-at-a-time flow.
      if (
        !pythonAvailable &&
        graphBookingActive &&
        currentThread.booking?.pending?.field === 'flowchart'
      ) {
        const result = applyOfflineFlowchartReply(
          currentThread.booking,
          resolved
        );
        if (result.question) {
          setThreadBooking(userId, currentThread.id, {
            ...currentThread.booking,
            tasks: result.tasks,
          });
          patchMessage(userId, currentThread.id, pendingMessage.id, {
            text: result.question,
            pending: false,
          });
          return;
        }
        if (!onCreateTask) {
          setThreadBooking(userId, currentThread.id, null);
          patchMessage(userId, currentThread.id, pendingMessage.id, {
            text: 'I found the task details, but task creation is not available in this workspace.',
            pending: false,
          });
          return;
        }
        const localCreated = result.tasks.map((task) =>
          plannedTaskToSampleTask(task)
        );
        localCreated.forEach((task) => {
          onCreateTask(task);
          setThreadLastTask(userId, currentThread.id, task);
        });
        setThreadBooking(userId, currentThread.id, null);
        patchMessage(userId, currentThread.id, pendingMessage.id, {
          text: bookingConfirmation(localCreated),
          pending: false,
        });
        return;
      }

      // Offline booking keeps the same friendly flow for a single described
      // task; document bookings still need the Python extractor.
      if (graphBookingRequest && !pythonAvailable && !graphBookingActive) {
        if (!onCreateTask) {
          patchMessage(userId, currentThread.id, pendingMessage.id, {
            text: 'I found the task details, but task creation is not available in this workspace.',
            pending: false,
          });
          return;
        }
        const localTasks = localBookingTasks(resolved);
        if (!localTasks) {
          patchMessage(userId, currentThread.id, pendingMessage.id, {
            text: 'What should I call the task?',
            pending: false,
          });
          return;
        }
        if (localTasks.length === 1 && !(localTasks[0].flowchartSteps ?? []).length) {
          setThreadBooking(userId, currentThread.id, {
            tasks: localTasks,
            pending: {
              taskIndex: 0,
              field: 'flowchart',
              question: FLOWCHART_QUESTION,
            },
          });
          patchMessage(userId, currentThread.id, pendingMessage.id, {
            text: FLOWCHART_QUESTION,
            pending: false,
          });
          return;
        }
        const localCreated = localTasks.map((task) => plannedTaskToSampleTask(task));
        localCreated.forEach((task) => {
          onCreateTask(task);
          setThreadLastTask(userId, currentThread.id, task);
        });
        setThreadBooking(userId, currentThread.id, null);
        patchMessage(userId, currentThread.id, pendingMessage.id, {
          text: bookingConfirmation(localCreated),
          pending: false,
        });
        return;
      }

      if (pythonAvailable) {
        try {
          answer = await answerWithPython(
            {
              question: resolved,
              rows: dataset?.rows ?? [],
              cols: dataset?.cols ?? [],
              profile,
              suggestions,
              trained: active
                ? {
                    best: active.best,
                    features: active.features,
                    target: active.target,
                    textCol: active.textCol,
                  }
                : null,
              documents: activeDocument
                ? [{ name: activeDocument.name, text: activeDocument.text }]
                : [],
              booking: currentThread.booking ?? null,
              tasks: taskContext,
              ...(userLocation ? { location: userLocation } : {}),
              ...(previousAssistantReply ? { last_reply: previousAssistantReply } : {}),
            },
            (result) => {
              pythonResultRef.current = result;
            }
          );
        } catch {
          answer = '';
          pythonResultRef.current = null;
        }
      }

      if (!answer) {
        answer =
          (await answerLocally(resolved, {
            dataset,
            profile,
            suggestions,
            document: activeDocument,
            tasks: taskContext,
          })) ??
          'I could not find a clear answer to that. Try asking about a task ID, your data, a loaded document, or a topic.';
      }

      const pythonResult = pythonResultRef.current;
      if (pythonResult?.booking) {
        setThreadBooking(userId, currentThread.id, pythonResult.booking);
      }

      // Graph RAG planned a booking. The UI owns the actual task creation, so
      // only report "booked" after every task has been created successfully.
      if (pythonResult?.actions?.type === 'book_plans') {
        const actions = pythonResult.actions;
        if (!onCreateTask) {
          setThreadBooking(userId, currentThread.id, null);
          patchMessage(userId, currentThread.id, pendingMessage.id, {
            text: 'I found the plan items, but task creation is not available in this workspace.',
            pending: false,
          });
          return;
        }
        try {
          const created = actions.tasks.map((task) =>
            plannedTaskToSampleTask(task)
          );
          created.forEach((task) => {
            onCreateTask?.(task);
            setThreadLastTask(userId, currentThread.id, task);
          });
          setThreadBooking(userId, currentThread.id, null);
          patchMessage(userId, currentThread.id, pendingMessage.id, {
            text: bookingConfirmation(created),
            pending: false,
          });
        } catch (error) {
          const retryTasks = actions.tasks;
          const detail =
            error instanceof Error && error.message
              ? error.message
              : 'One of those plan items has an invalid due date.';
          setThreadBooking(userId, currentThread.id, {
            tasks: retryTasks,
            pending: {
              taskIndex: 0,
              field: 'dueDate',
              question: 'Please give a valid due date for the first plan item.',
            },
          });
          patchMessage(userId, currentThread.id, pendingMessage.id, {
            text: `${detail} Please give a valid due date.`,
            pending: false,
          });
        }
        return;
      }

      patchMessage(userId, currentThread.id, pendingMessage.id, {
        text: answer.replace(/^Wikipedia:\s*/, '').trim(),
        pending: false,
      });
    } catch {
      patchMessage(userId, currentThread.id, pendingMessage.id, {
        text: 'Sorry, I could not answer that right now. Please try again.',
        pending: false,
      });
    } finally {
      setBusy(false);
    }
  };

  const stopVoiceChat = () => {
    voiceChatRef.current = false;
    setVoiceChat(false);
    if (restartTimerRef.current !== null) clearTimeout(restartTimerRef.current);
    restartTimerRef.current = null;
    if (speechWatchdogRef.current !== null) clearTimeout(speechWatchdogRef.current);
    speechWatchdogRef.current = null;
    if (introWatchdogRef.current !== null) clearTimeout(introWatchdogRef.current);
    introWatchdogRef.current = null;
    introRunRef.current += 1;
    recorderRef.current?.stop(true);
    recorderRef.current = null;
    stopSpeaking();
    speechRunRef.current += 1;
    speakingRef.current = false;
    setSpeaking(false);
    setIntroducing(false);
    speakNextRef.current = false;
    setListening(false);
    setMicLevel(0);
  };

  const startNewChat = () => {
    stopVoiceChat();
    createThread(userId);
    setInput('');
    setBusy(false);
    setDocumentError(null);
    setPendingDocument(null);
    setActiveId(null);
  };

  const handleDocumentFile = async (file: File | undefined) => {
    if (!file || !thread || documentBusy) return;
    setDocumentError(null);
    setDocumentBusy(true);
    try {
      const loaded = await loadChatDocument(file);
      setPendingDocument(loaded);
    } catch (error) {
      setDocumentError(
        error instanceof Error ? error.message : 'I could not load that document.'
      );
    } finally {
      setDocumentBusy(false);
      if (documentInputRef.current) documentInputRef.current.value = '';
    }
  };

  const removeDocument = () => {
    if (pendingDocument) {
      setPendingDocument(null);
      setDocumentError(null);
      return;
    }
    if (thread) setThreadDocument(userId, thread.id, null);
    setDocumentError(null);
  };

  const submitVoiceNote = async (blob: Blob, name: string) => {
    stopSpeaking();
    speechRunRef.current += 1;
    speakingRef.current = false;
    setSpeaking(false);
    setVoiceError(null);
    setTranscribing(true);
    try {
      const result = await transcribeAudioWithPython(blob, name);
      const transcript = result.text.trim();
      if (!transcript) {
        setVoiceError(voiceChatRef.current ? 'I did not catch that. Listening again…' : 'I did not catch that. Try your voice note again.');
        if (voiceChatRef.current) scheduleVoiceChatRestart();
        return;
      }
      setInput(transcript);
      speakNextRef.current = true;
      await ask(transcript);
    } catch (error) {
      const detail = error instanceof Error ? error.message : '';
      setVoiceError(
        detail.includes('not installed') || detail.includes('could not be started')
          ? 'Offline voice is not ready on this device yet.'
          : 'I could not transcribe that voice note. Try again.'
      );
      if (voiceChatRef.current) stopVoiceChat();
    } finally {
      setListening(false);
      setTranscribing(false);
    }
  };

  const beginRecording = async (continuous: boolean, bargeIn = false) => {
    if (busy || transcribing || recordingPendingRef.current) return;
    if (recorderRef.current) {
      if (!bargeIn) {
        recorderRef.current.stop(true);
        recorderRef.current = null;
      } else {
        // A barge-in mic is already open; never leak a second MediaRecorder.
        return;
      }
    }
    // A barge-in microphone is opened while a reply is being spoken, so it must
    // not cancel that reply until the person actually starts talking.
    if (!bargeIn) {
      stopSpeaking();
      speechRunRef.current += 1;
      speakingRef.current = false;
      setSpeaking(false);
    }
    setVoiceError(null);
    recordingPendingRef.current = true;

    try {
      let available = voiceAvailableRef.current;
      if (available === null) {
        available = await isPythonAvailable();
        voiceAvailableRef.current = available;
      }
      if (!available) {
        setVoiceError('Offline voice is not ready on this device yet.');
        if (continuous) stopVoiceChat();
        return;
      }

      const recorder = await startVoiceRecording({
        continuous,
        ...(bargeIn
          ? {
              // Let the assistant's last syllable fade before treating its own
              // output as a user interruption.
              ignoreVoiceMs: 500,
              onVoiceStart: () => {
                if (!speakingRef.current) return;
                stopSpeaking();
                speechRunRef.current += 1;
                speakingRef.current = false;
                setSpeaking(false);
                if (speechWatchdogRef.current !== null) {
                  clearTimeout(speechWatchdogRef.current);
                  speechWatchdogRef.current = null;
                }
              },
            }
          : {}),
        onLevel: (level) => setMicLevel(level),
        onNoSpeech: () => {
          recorderRef.current = null;
          setListening(false);
          setMicLevel(0);
          // Nothing was said, so do not spend an ASR call on six seconds of
          // room noise. Open the mic again almost immediately.
          if (voiceChatRef.current) scheduleVoiceChatRestart(150);
        },
        onReady: ({ blob, name }) => {
          recorderRef.current = null;
          void submitVoiceNote(blob, name);
        },
      });
      recorderRef.current = recorder;
      setListening(true);
    } catch (error) {
      const detail = error instanceof Error ? error.message : '';
      setListening(false);
      if (continuous) stopVoiceChat();
      setVoiceError(
        detail.includes('Voice capture') || detail.includes('Microphone')
          ? 'Microphone access was not granted.'
          : 'Voice capture is not available in this browser.'
      );
    } finally {
      recordingPendingRef.current = false;
    }
  };

  const scheduleVoiceChatRestart = (delay = 600) => {
    if (!voiceChatRef.current) return;
    if (restartTimerRef.current !== null) clearTimeout(restartTimerRef.current);
    restartTimerRef.current = setTimeout(() => {
      restartTimerRef.current = null;
      if (
        voiceChatRef.current &&
        !recorderRef.current &&
        !recordingPendingRef.current &&
        !speakingRef.current
      ) {
        void beginRecording(true);
      }
    }, delay);
  };

  const startVoiceChat = () => {
    if (voiceChatRef.current || busy || transcribing) return;
    if (!voiceOutputAvailable()) {
      setVoiceError('Spoken replies are not available in this browser.');
      return;
    }

    // Load the offline accent engine while the introduction plays, so a
    // persona without a matching installed voice still speaks on the first turn.
    void warmRobotVoice();
    const selected = personaRef.current;
    const run = introRunRef.current + 1;
    introRunRef.current = run;
    voiceChatRef.current = true;
    setVoiceChat(true);
    setVoiceError(null);
    setIntroducing(true);
    speakingRef.current = true;
    setSpeaking(true);

    let introDone = false;
    const finishIntro = () => {
      if (introDone || introRunRef.current !== run) return;
      introDone = true;
      if (introWatchdogRef.current !== null) {
        clearTimeout(introWatchdogRef.current);
        introWatchdogRef.current = null;
      }
      speakingRef.current = false;
      setSpeaking(false);
      setIntroducing(false);
      if (voiceChatRef.current) void beginRecording(true);
    };

    // The persona should say its name before the microphone opens, otherwise
    // the VAD would hear the introduction as user speech. Browsers sometimes
    // never fire onend, so a short watchdog still opens the mic.
    introWatchdogRef.current = setTimeout(finishIntro, 9000);
    const started = speakReply(
      voiceIntroduction(selected),
      { onEnd: finishIntro, onError: finishIntro },
      selected
    );
    if (!started) finishIntro();
  };

  const stopVoiceNote = () => {
    recorderRef.current?.stop();
  };

  const startVoiceNote = async () => {
    if (voiceChatRef.current) return;
    if (listening) {
      stopVoiceNote();
      return;
    }
    await beginRecording(false);
  };

  // Spoken replies are an output adapter: voice-initiated turns and hands-free
  // voice chat speak their final answer. The "Loaded…" aside is never read aloud.
  useEffect(() => {
    const threadId = thread?.id ?? null;
    const finalAssistant = messages.filter(
      (message) => message.role === 'assistant' && !message.pending,
    );
    if (spokenRef.current.threadId !== threadId) {
      spokenRef.current = {
        threadId,
        ids: new Set(finalAssistant.map((message) => message.id)),
      };
    }
    finalAssistant
      .filter((message) => message.text.startsWith('Loaded "'))
      .forEach((message) => spokenRef.current.ids.add(message.id));

    if (!speakNextRef.current && !voiceChatRef.current) {
      finalAssistant.forEach((message) => spokenRef.current.ids.add(message.id));
      return;
    }

    const next = [...finalAssistant]
      .reverse()
      .find((message) => !spokenRef.current.ids.has(message.id));
    if (!next) return;

    spokenRef.current.ids.add(next.id);
    speakNextRef.current = false;
    speakingRef.current = true;
    setSpeaking(true);
    const run = speechRunRef.current + 1;
    speechRunRef.current = run;

    if (speechWatchdogRef.current !== null) {
      clearTimeout(speechWatchdogRef.current);
      speechWatchdogRef.current = null;
    }
    let spokenDone = false;
    const finishSpeech = () => {
      if (spokenDone || speechRunRef.current !== run) return;
      spokenDone = true;
      if (speechWatchdogRef.current !== null) {
        clearTimeout(speechWatchdogRef.current);
        speechWatchdogRef.current = null;
      }
      speakingRef.current = false;
      setSpeaking(false);
      scheduleVoiceChatRestart();
    };
    const wordCount = next.text.trim().split(/\s+/).filter(Boolean).length;
    // Some browsers never fire onend after a cancelled utterance. This keeps
    // the hands-free loop alive even when speech synthesis goes quiet.
    speechWatchdogRef.current = setTimeout(
      finishSpeech,
      Math.min(24000, 2500 + wordCount * 420),
    );

    const started = speakReply(
      next.text,
      {
        onStart: () => {
          if (speechRunRef.current !== run) return;
          speakingRef.current = true;
          setSpeaking(true);
        },
        onEnd: finishSpeech,
        onError: finishSpeech,
      },
      personaRef.current
    );
    if (!started) {
      spokenDone = true;
      speechRunRef.current += 1;
      if (speechWatchdogRef.current !== null) {
        clearTimeout(speechWatchdogRef.current);
        speechWatchdogRef.current = null;
      }
      speakingRef.current = false;
      setSpeaking(false);
      if (voiceChatRef.current) {
        setVoiceError('Spoken replies are not available in this browser.');
        stopVoiceChat();
      }
      return;
    }

    // Hands-free listening stays open while the reply plays, so the person can
    // interrupt at any point instead of waiting for the agent to finish.
    if (voiceChatRef.current) void beginRecording(true, true);
  }, [messages, thread?.id]);

  return (
    <div className="vdb-chat-page p-4 sm:p-6 lg:p-8 max-w-[900px] mx-auto space-y-4">
      <Card className="vdb-chat-card flex flex-col h-[calc(100vh-136px)] min-h-[420px] overflow-hidden">
        <div className="vdb-chat-card-top">
          <div className="vdb-chat-card-heading">
            <span className="vdb-chat-card-label">Conversation</span>
            <span className="vdb-chat-card-hint">Private to this workspace</span>
          </div>
          <Button
            className="vdb-chat-new-btn"
            variant="ghost"
            size="sm"
            onClick={startNewChat}
            disabled={!messages.length && !input}
          >
            <Plus className="w-4 h-4" /> New chat
          </Button>
        </div>
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4" aria-label="Chat messages">
          {messages.length === 0 ? (
            <div className="vdb-chat-empty-state">
              <div className="vdb-chat-empty-mark" aria-hidden="true">
                <Sparkles className="w-7 h-7" />
              </div>
              <p className="vdb-chat-empty-eyebrow">A clear space to think</p>
              <p className="vdb-chat-empty-title">Start a conversation</p>
              <p className="vdb-chat-empty-copy">
                Pick one of these, or type your own.
              </p>
              <div className="vdb-chat-suggestions">
                {SUGGESTIONS.map((suggestion, index) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => void ask(suggestion)}
                    className="vdb-chat-prompt"
                  >
                    <span className="vdb-chat-prompt-icon" aria-hidden="true">
                      {index === 0 ? (
                        <Sparkles className="w-4 h-4" />
                      ) : (
                        <FileText className="w-4 h-4" />
                      )}
                    </span>
                    <span>{suggestion}</span>
                    <ArrowRight className="w-3.5 h-3.5 vdb-chat-prompt-arrow" aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((message) =>
              message.role === 'user' ? (
                <div key={message.id} className="flex justify-end">
                  <div className="vdb-chat-bubble-user max-w-[80%] rounded-2xl rounded-br-sm bg-[var(--accent-soft)] px-4 py-2.5 text-sm text-[var(--ink)]">
                    <span className="vdb-chat-bubble-label">You</span>
                    <p>{message.text}</p>
                    {message.attachment && (
                      <div className="mt-2 flex items-center gap-2.5 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 py-2">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[var(--accent)] text-[var(--on-accent)]">
                          <FileText className="w-4 h-4" />
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-[var(--ink)]" title={message.attachment.name}>
                            {message.attachment.name}
                          </p>
                          <p className="text-[10px] text-[var(--faint)]">
                            {documentTypeLabel(message.attachment.name)} · {formatBytes(message.attachment.size)} · text extracted
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div key={message.id} className="flex items-start gap-3">
                  <div className="vdb-chat-avatar w-8 h-8 rounded-full bg-[var(--accent)] text-[var(--on-accent)] flex items-center justify-center shrink-0">
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div className="vdb-chat-bubble-assistant max-w-[85%] rounded-2xl rounded-bl-sm border border-[var(--line)] bg-[var(--surface)] px-4 py-3">
                    <span className="vdb-chat-bubble-label">
                      {persona.name} · ViDo
                    </span>
                    {message.pending ? (
                      <span className="flex items-center gap-2 text-sm text-[var(--muted)]">
                        <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
                        Thinking…
                      </span>
                    ) : (
                      <>
                        <MessageText text={message.text} />
                        {message.flowchart && (
                          <FlowchartPreview
                            flowchart={message.flowchart}
                            className="mt-3 min-w-[320px]"
                          />
                        )}
                      </>
                    )}
                  </div>
                </div>
              )
            )
          )}
          <div ref={endRef} />
        </div>

        <div className="vdb-chat-composer border-t border-[var(--line)] p-3">
          <input
            ref={documentInputRef}
            type="file"
            accept=".txt,.md,.markdown,.csv,.json,.pdf,.docx"
            aria-label="Choose document"
            className="hidden"
            onChange={(event) => void handleDocumentFile(event.target.files?.[0])}
          />

          <div className="vdb-voice-persona-row">
            <span className="vdb-voice-persona-label" aria-hidden="true">
              Voice
            </span>
            <select
              aria-label="Voice persona"
              className="vdb-voice-persona-select bg-[var(--surface)] text-[var(--ink)] border border-[var(--line)]"
              value={voicePersonaId}
              onChange={(event) => {
                const nextId = saveVoicePersonaId(event.target.value);
                setVoicePersonaId(nextId);
              }}
            >
              {VOICE_PERSONAS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name} · {option.region} · {option.gender === 'girl' ? 'Girl voice' : 'Boy voice'}
                </option>
              ))}
            </select>
            <span className="vdb-voice-persona-region">{persona.continent}</span>
          </div>

          {documentError && (
            <p
              role="alert"
              className="mb-2 flex items-center gap-1.5 text-xs text-[var(--red)]"
            >
              <AlertCircle className="w-3.5 h-3.5 shrink-0" /> {documentError}
            </p>
          )}

          {voiceError && (
            <p
              role="alert"
              className="mb-2 flex items-center gap-1.5 text-xs text-[var(--red)]"
            >
              <AlertCircle className="w-3.5 h-3.5 shrink-0" /> {voiceError}
            </p>
          )}

          {voiceChat && voiceChatPhase && voiceChatStatus && (
            <section
              className={`vdb-voice-session is-${voiceChatPhase}`}
              aria-label="Voice conversation"
            >
              <div className="vdb-voice-session-header">
                <div className="vdb-voice-orb" aria-hidden="true">
                  <span className="vdb-voice-orb-glow" />
                  <span className="vdb-voice-orb-icon">
                    {voiceChatPhase === 'speaking' || voiceChatPhase === 'introducing' ? (
                      <Volume2 className="w-5 h-5" />
                    ) : (
                      <Mic className="w-5 h-5" />
                    )}
                  </span>
                </div>
                <div className="vdb-voice-session-body">
                  <div className="vdb-voice-session-kicker">
                    <span className="vdb-voice-session-live">
                      <span className="vdb-voice-live-dot" aria-hidden="true" />
                      Voice conversation
                    </span>
                    <span className="vdb-voice-phase">
                      {VOICE_PHASE_LABEL[voiceChatPhase]}
                    </span>
                  </div>
                  <p className="vdb-voice-session-name">
                    {persona.name} <span>· {persona.region}</span>
                  </p>
                  <p className="vdb-voice-session-meta">
                    <Globe className="w-3 h-3" aria-hidden="true" />
                    {persona.continent}
                    <span aria-hidden="true">·</span>
                    {persona.gender === 'girl' ? 'Girl voice' : 'Boy voice'}
                  </p>
                  <p role="status" className="vdb-voice-session-status">
                    {voiceChatStatus}
                  </p>
                  <div className="vdb-voice-meter vdb-voice-session-meter" aria-hidden="true">
                    <span style={{ width: `${voiceMeterWidth}%` }} />
                  </div>
                </div>
                <button
                  type="button"
                  className="vdb-voice-session-end"
                  onClick={stopVoiceChat}
                  aria-label="End voice conversation"
                  title="End voice conversation"
                >
                  <Square className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="vdb-voice-session-footer">
                <button
                  type="button"
                  className="vdb-voice-manual vdb-voice-session-manual"
                  onClick={() => void beginRecording(false)}
                  disabled={busy || introducing || speaking || transcribing}
                  aria-label="Speak now manually"
                >
                  <AudioLines className="w-3.5 h-3.5" aria-hidden="true" />
                  Speak now
                </button>
                <span>{VOICE_PHASE_HINT[voiceChatPhase]}</span>
              </div>
            </section>
          )}

          {(pendingDocument ?? thread?.document) && (
            <div className="mb-2 inline-flex max-w-full items-center gap-2 rounded-md border border-[var(--line)] bg-[var(--canvas)] px-2.5 py-1.5 text-xs text-[var(--muted)]">
              <FileText className="w-3.5 h-3.5 shrink-0 text-[var(--accent)]" />
              <span
                className="truncate max-w-[240px]"
                title={(pendingDocument ?? thread?.document)?.name}
              >
                {(pendingDocument ?? thread?.document)?.name}
              </span>
              {pendingDocument ? (
                <span className="text-[10px]">· ready to send</span>
              ) : (
                thread?.document?.truncated && <span className="text-[10px]">· shortened</span>
              )}
              <button
                type="button"
                aria-label={pendingDocument ? 'Remove staged document' : 'Remove document'}
                onClick={removeDocument}
                className="rounded p-0.5 hover:bg-[var(--surface)] text-[var(--faint)] hover:text-[var(--ink)]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <textarea
            rows={2}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                void ask(input);
              }
            }}
            placeholder="Chat, book a task, or plan one from an attachment…"
            className="w-full px-3.5 py-2 text-sm bg-[var(--surface)] border border-[var(--line)] rounded-lg resize-none"
          />
          <div className="flex items-center justify-between gap-2 mt-2">
            <div className="flex items-center gap-2 min-w-0">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className={`vdb-voice-btn ${listening ? 'is-listening' : ''}`}
                onClick={() => void startVoiceNote()}
                disabled={busy || transcribing || voiceChat}
                aria-label={listening ? 'Stop voice note' : 'Record voice note'}
                title={
                  listening
                    ? 'Tap to stop and send your voice note.'
                    : 'Record a voice note. Tap again to send it.'
                }
              >
                {transcribing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : listening ? (
                  <Square className="w-3.5 h-3.5" />
                ) : (
                  <Mic className="w-4 h-4" />
                )}
                <span className="hidden sm:inline">
                  {transcribing ? 'Listening back' : listening ? 'Stop' : 'Voice'}
                </span>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className={`vdb-voice-chat-btn ${voiceChat ? 'is-on' : ''}`}
                onClick={() => {
                  if (voiceChat) stopVoiceChat();
                  else void startVoiceChat();
                }}
                disabled={busy || transcribing || !voiceOutputAvailable()}
                aria-label={voiceChat ? 'Stop voice chat' : 'Start voice chat'}
                aria-pressed={voiceChat}
                title={
                  voiceOutputAvailable()
                    ? voiceChat
                      ? 'End the hands-free voice conversation.'
                      : 'Hands-free talking: speak, hear the reply, then speak again.'
                    : 'Voice chat is not available in this browser.'
                }
              >
                {voiceChat ? (
                  <Square className="w-3.5 h-3.5" />
                ) : (
                  <Volume2 className="w-4 h-4" />
                )}
                <span className="hidden sm:inline">{voiceChat ? 'End chat' : 'Voice chat'}</span>
              </Button>
              {speaking && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="vdb-voice-control-btn is-speaking"
                  onClick={() => {
                    if (voiceChat) stopVoiceChat();
                    else {
                      stopSpeaking();
                      speakingRef.current = false;
                      setSpeaking(false);
                    }
                  }}
                  aria-label="Stop speaking"
                  title="Stop speaking"
                >
                  <Square className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Speaking</span>
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => documentInputRef.current?.click()}
                disabled={documentBusy || busy}
                title="Attach a PDF, Word, TXT, MD, CSV or JSON file. Images are not allowed."
              >
                {documentBusy ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Paperclip className="w-4 h-4" />
                )}
                Attach document
              </Button>
              <span className="text-[10px] text-[var(--faint)] truncate hidden sm:inline">
                Enter to send · Shift+Enter for a new line
              </span>
            </div>
            <Button
              size="sm"
              onClick={() => void ask(input)}
              disabled={busy || (!input.trim() && !pendingDocument)}
            >
              <Send className="w-4 h-4" /> Send
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
};

export default ChatLabPage;
