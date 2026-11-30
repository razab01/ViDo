import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  answerWithPython,
  classifyConverseIntent,
  trainConversePolicy,
  type PythonAnswerInput,
} from './pythonApi';

describe('Converse DPO client', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('asks the Python service for the routing decision', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        action: 'create_task',
        confidence: 0.94,
        scores: { create_task: 0.94, book_plan: 0.04, answer: 0.02 },
        canonicalPrompt: 'create a task for call Riya tomorrow at 5',
        source: 'dpo',
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await classifyConverseIntent('remind me to call Riya tomorrow at 5', false);

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/python/converse-policy',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          message: 'remind me to call Riya tomorrow at 5',
          hasDocuments: false,
        }),
      })
    );
    expect(result.action).toBe('create_task');
    expect(result.canonicalPrompt).toBe('create a task for call Riya tomorrow at 5');
  });

  it('sends compact workspace task context with an answer request', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ answer: '“Draft spec” is active. Due 2030-12-01.' }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const input: PythonAnswerInput = {
      question: "what's the update on Draft spec?",
      rows: [],
      cols: [],
      profile: {
        P: {},
        idLike: [],
        dates: [],
        texts: [],
        cats: [],
        outcome: null,
        textCol: null,
        primaryDate: null,
        target: '',
      },
      suggestions: [],
      trained: null,
      tasks: [
        {
          id: 't1',
          title: 'Draft spec',
          dueDate: '2030-12-01',
          state: 'active',
          category: 'work',
        },
      ],
    };

    const answer = await answerWithPython(input);

    expect(answer).toBe('“Draft spec” is active. Due 2030-12-01.');
    const body = JSON.parse(String(fetchMock.mock.calls[0][1].body));
    expect(body.tasks).toEqual(input.tasks);
  });

  it('surfaces readable offline training errors', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 400,
        json: async () => ({ detail: 'At least one preference pair is required.' }),
      })
    );

    await expect(trainConversePolicy([])).rejects.toThrow(
      'At least one preference pair is required.'
    );
  });
});
