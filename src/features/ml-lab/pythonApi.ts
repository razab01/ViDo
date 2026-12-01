/**
 * Client for the optional Python ML/Graph-RAG service.
 *
 * The React app still works without it: every exported helper throws when the
 * service is unavailable, and callers fall back to the browser-only engine.
 */
import type {
  Artifact,
  Dataset,
  Profile,
  Row,
  TrainingOptions,
  TrainingResult,
  PythonModelContext,
} from './engine';
import { pct } from './engine';

const BASE = '/api/python';
const predictionCache = new Map<string, number[]>();
let availability: { ok: boolean; at: number } | null = null;

const cacheKey = (context: PythonModelContext, model: string, row: Row): string =>
  JSON.stringify([
    context.run_id,
    model,
    context.cols.map((column) => String(row[column] ?? '')),
  ]);

/** Stable key for the React layer to know when an async inference has arrived. */
export const pythonPredictionKey = cacheKey;

async function post<T>(path: string, body: unknown, timeoutMs = 60000): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${BASE}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!response.ok) {
      const detail = await response.json().catch(() => ({}));
      throw new Error(String(detail.detail || `Python service returned ${response.status}`));
    }
    return (await response.json()) as T;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function isPythonAvailable(): Promise<boolean> {
  // Positive checks stay cached for 30s. A failed check is retried quickly so
  // a slow-starting Python service does not force the browser fallback for
  // half a minute.
  const cacheMs = availability?.ok === false ? 2000 : 30000;
  if (availability && Date.now() - availability.at < cacheMs) return availability.ok;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(`${BASE}/health`, { signal: controller.signal });
    availability = { ok: response.ok, at: Date.now() };
    return response.ok;
  } catch {
    availability = { ok: false, at: Date.now() };
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

export function createPythonArtifact(context: PythonModelContext, model: string): Artifact {
  const uniform = Array.from({ length: context.labels.length }, () => 1 / Math.max(1, context.labels.length));
  return {
    name: model,
    proba: (row) => predictionCache.get(cacheKey(context, model, row)) ?? uniform,
    predict: (row) => {
      const values = predictionCache.get(cacheKey(context, model, row)) ?? uniform;
      let best = 0;
      for (let index = 1; index < values.length; index++) {
        if (values[index] > values[best]) best = index;
      }
      return best;
    },
  };
}

/** Fetch fresh probabilities for a model/row so the synchronous artifact stays correct. */
export async function warmPythonPrediction(
  result: TrainingResult,
  model: string,
  row: Row
): Promise<number[]> {
  const context = result.python;
  if (!context) return [];
  const response = await post<{ probabilities: number[] }>('/predict', { context, model, row }, 15000);
  predictionCache.set(cacheKey(context, model, row), response.probabilities);
  return response.probabilities;
}

interface PythonTrainResponse {
  labels: string[];
  features: string[];
  history: TrainingResult['history'];
  metrics: TrainingResult['metrics'];
  best: TrainingResult['best'];
  suggestions: TrainingResult['suggestions'];
  sample: Row;
  trainSize: number;
  testSize: number;
  splitNote: string;
  capped: boolean;
  tokenizerNote: string;
  tokenizerWarning: string;
  tokenizer: TrainingResult['tokenizer'];
  baseline: number;
  binned: boolean;
  context: PythonModelContext;
  sample_probs: number[];
}

export async function trainWithPython(
  dataset: Dataset,
  profile: Profile,
  options: TrainingOptions,
  onStatus: (message: string) => void,
  onProgress: (done: number, total: number, label: string) => void
): Promise<TrainingResult> {
  onStatus('Starting PyTorch training…');
  onProgress(0, 10, 'Preparing tensors');
  const response = await post<PythonTrainResponse>(
    '/train',
    {
      rows: dataset.rows,
      cols: dataset.cols,
      profile,
      target: options.target,
      textCol: options.textCol,
      epochs: options.epochs,
      // Fast deterministic embeddings keep the preview responsive; the Python
      // service still uses Transformers MiniLM when called with usePretrained.
      usePretrained: false,
    },
    180000
  );

  const context = response.context;
  predictionCache.set(cacheKey(context, context.best_model, response.sample), response.sample_probs);
  onProgress(10, 10, 'PyTorch models ready');
  onStatus('PyTorch models ready.');

  return {
    dataset,
    profile,
    target: options.target,
    textCol: options.textCol,
    labels: response.labels,
    features: response.features,
    history: response.history,
    metrics: response.metrics,
    models: response.metrics.map((metric) => ({
      metric,
      artifact: createPythonArtifact(context, metric.n),
    })),
    python: context,
    best: response.best,
    artifact: createPythonArtifact(context, context.best_model),
    suggestions: response.suggestions,
    sample: response.sample,
    trainSize: response.trainSize,
    testSize: response.testSize,
    tokenizerNote: response.tokenizerNote,
    tokenizerWarning: response.tokenizerWarning,
    tokenizer: response.tokenizer,
    baseline: response.baseline,
    binned: response.binned,
    splitNote: response.splitNote,
    capped: response.capped,
  };
}

export interface PythonDocumentInput {
  name: string;
  text: string;
}

/** A compact workspace task record sent for status and completion guidance. */
export interface PythonTaskInput {
  id?: string;
  title: string;
  description?: string;
  startDate?: string;
  dueDate?: string;
  dueTime?: string;
  priority?: string;
  state?: string;
  category?: string;
  completedAt?: string;
  isArchived?: boolean;
  checkpointNotes?: string[];
  steps?: string[];
}

/** A plan item Graph RAG extracted from the active document or message. */
export interface PythonPlanTask {
  title: string;
  description?: string;
  startDate?: string;
  dueDate?: string;
  dueTime?: string;
  priority?: 'high' | 'medium' | 'low';
  category?: 'personal' | 'home' | 'work';
  flowchartSteps?: string[];
}

/** Thread-local booking state returned while Graph RAG asks a clarification. */
export interface PythonBookingState {
  tasks: PythonPlanTask[];
  pending?: {
    taskIndex: number;
    field: 'title' | 'dueDate' | 'startDate' | 'dueTime' | 'flowchart';
    question: string;
  };
}

export interface PythonAnswerResult {
  actions: { type: 'book_plans'; tasks: PythonPlanTask[] } | null;
  booking: PythonBookingState | null;
}

export interface PythonAnswerInput {
  question: string;
  rows: Row[];
  cols: string[];
  profile: Profile;
  suggestions: TrainingResult['suggestions'];
  trained: {
    best: { n: string };
    features: string[];
    target: string;
    textCol: string;
  } | null;
  documents?: PythonDocumentInput[];
  booking?: PythonBookingState | null;
  tasks?: PythonTaskInput[];
  /** Location stated earlier in the thread, used for local rules and law lookup. */
  location?: string;
  /** Previous assistant reply, used only to learn which greeting wording worked. */
  last_reply?: string;
}

interface PythonAnswerResponse {
  answer: string;
  actions?: PythonAnswerResult['actions'];
  booking?: PythonBookingState | null;
}

export interface PythonDocumentResponse {
  name: string;
  text: string;
  truncated: boolean;
}

export interface PythonTranscription {
  text: string;
  language?: string | null;
  duration?: number | null;
  model?: string;
}

export type ConversePolicyAction = 'create_task' | 'book_plan' | 'answer';

export interface ConversePolicyResult {
  action: ConversePolicyAction;
  confidence: number;
  scores: Record<ConversePolicyAction, number>;
  canonicalPrompt: string;
  source: 'dpo';
}

export interface ConversePolicyPair {
  prompt: string;
  chosen: ConversePolicyAction;
  rejected: ConversePolicyAction;
  hasDocuments?: boolean;
}

export interface ConversePolicyTrainingResult {
  ok: boolean;
  pairs: number;
  epochs: number;
  beta: number;
  learningRate: number;
  sftWeight: number;
  loss: number;
  preferenceAccuracy: number;
}

const toBase64 = (bytes: Uint8Array): string => {
  let binary = '';
  const chunkSize = 0x8000;
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }
  return btoa(binary);
};

/** Extract text from PDF/Word files through the optional Python bridge. */
export async function extractDocumentWithPython(file: File): Promise<PythonDocumentResponse> {
  return post<PythonDocumentResponse>(
    '/document',
    { name: file.name, content: toBase64(new Uint8Array(await file.arrayBuffer())) },
    60000
  );
}

/** Transcribe a recorded voice note locally for the normal chat pipeline. */
export async function transcribeAudioWithPython(
  blob: Blob,
  name: string
): Promise<PythonTranscription> {
  return post<PythonTranscription>(
    '/transcribe',
    { name, content: toBase64(new Uint8Array(await blob.arrayBuffer())) },
    180000
  );
}

/**
 * Ask the server-side offline DPO policy which action a reworded request wants.
 * The caller keeps deterministic routing as a hard gate if this is unavailable.
 */
export async function classifyConverseIntent(
  message: string,
  hasDocuments = false
): Promise<ConversePolicyResult> {
  return post<ConversePolicyResult>(
    '/converse-policy',
    { message, hasDocuments },
    5000
  );
}

/** Optional offline preference training; no browser-side numeric inference. */
export async function trainConversePolicy(
  pairs: ConversePolicyPair[],
  options: {
    epochs?: number;
    learningRate?: number;
    beta?: number;
    sftWeight?: number;
    persist?: boolean;
  } = {}
): Promise<ConversePolicyTrainingResult> {
  return post<ConversePolicyTrainingResult>('/converse-policy/train', { pairs, ...options }, 180000);
}

export async function answerWithPython(
  input: PythonAnswerInput,
  onResult?: (result: PythonAnswerResult) => void
): Promise<string> {
  // The Python endpoint expects a dict for `trained`; normalize a missing
  // model to {} so a fresh chat session never gets a 422 and falls back.
  const response = await post<PythonAnswerResponse>(
    '/answer',
    { ...input, trained: input.trained ?? {} },
    30000
  );
  if (onResult) {
    onResult({ actions: response.actions ?? null, booking: response.booking ?? null });
  }
  // Wikipedia is a source, not an engine badge; keep the reply conversational.
  return response.answer.replace(/^Wikipedia:\s*/, '').trim();
}

/** Display helper so the UI can say which backend produced the numbers. */
export const pythonBackendLabel = (context?: PythonModelContext): string =>
  context ? `PyTorch · ${context.device}` : 'browser engine';

export const pythonAccuracyLabel = (value: number): string => pct(value);
