import { describe, expect, it } from 'vitest';
import type { SampleTask } from '../../data/sampleTasks';
import type { PythonTaskInput } from '../ml-lab/pythonApi';
import {
  buildTaskContext,
  findTaskMutation,
  localTaskGuidanceAnswer,
  selectTaskForQuestion,
  serializeTask,
  wantsTaskGuidance,
} from './taskGuidance';

const task: SampleTask = {
  id: 't1',
  title: 'Draft spec',
  description: 'Write the outline and review it.',
  dueDate: '2030-12-01',
  dueTime: '09:00',
  priority: 'high',
  state: 'active',
  category: 'work',
  createdAt: '2030-11-01',
  checkpoints: [{ id: 'c1', timestamp: '2030-11-20T09:00:00Z', note: 'Outline started' }],
  flowchart: {
    nodes: [
      { id: 'n1', label: 'Write the outline' },
      { id: 'n2', label: 'Review the outline' },
    ],
    edges: [],
  },
};

const context: PythonTaskInput[] = [serializeTask(task)];

describe('taskGuidance', () => {
  it('serialises task evidence and keeps the last touched task in context', () => {
    const built = buildTaskContext([task], task);
    expect(built).toHaveLength(1);
    expect(built[0]).toEqual(
      expect.objectContaining({
        title: 'Draft spec',
        dueDate: '2030-12-01',
        checkpointNotes: ['Outline started'],
        steps: ['Write the outline', 'Review the outline'],
      })
    );
  });

  it('detects status and completion reads but not booking requests', () => {
    expect(wantsTaskGuidance("what's the update on Draft spec?", context)).toBe(true);
    expect(wantsTaskGuidance('how do I finish Draft spec?', context)).toBe(true);
    expect(wantsTaskGuidance('book a task for Draft spec tomorrow', context)).toBe(false);
  });

  it('selects the named task without matching generic task words', () => {
    expect(selectTaskForQuestion('status of Draft spec', context)?.id).toBe('t1');
    expect(selectTaskForQuestion('how many tasks do I have?', context)).toBeNull();
  });

  it('answers status reads locally with task fields', () => {
    const answer = localTaskGuidanceAnswer("what's the update on Draft spec?", context);
    expect(answer).toContain('Draft spec');
    expect(answer).toContain('active');
    expect(answer).toContain('2030-12-01');
    expect(answer).toContain('Outline started');
  });

  it('answers completion reads locally with flowchart steps', () => {
    const answer = localTaskGuidanceAnswer('how can I complete Draft spec?', context);
    expect(answer).toContain('Write the outline');
    expect(answer).toContain('Review the outline');
    expect(answer).not.toMatch(/Wikipedia|arXiv|Source:|Engine:|Local:|Python:/i);
  });

  it('recognises conversational all-task wording without encyclopedia routing', () => {
    expect(wantsTaskGuidance('ok tell me all task I have', context)).toBe(true);
    const answer = localTaskGuidanceAnswer('ok tell me all task I have', context);
    expect(answer).toContain('1 active task');
    expect(answer).toContain('Draft spec');
    expect(answer).not.toMatch(/Wikipedia|Secrets/i);
  });

  it('resolves a field change from the task just discussed', () => {
    const mutation = findTaskMutation(
      'ok change Priority to high',
      [task],
      [{ question: 'Tell me about Draft spec', answer: '“Draft spec” is active.' }]
    );
    expect(mutation?.task?.id).toBe('t1');
    expect(mutation?.patch).toEqual({ priority: 'high' });
    expect(mutation?.reply).toContain('priority to high');
  });

  it('does not treat a field value as a task-name match', () => {
    const other: SampleTask = {
      id: 't2',
      title: 'Pay Monthly High-Speed Internet Bill',
      dueDate: '2030-12-05',
      state: 'active',
      category: 'home',
      createdAt: '2030-11-01',
    };
    const mutation = findTaskMutation(
      'ok change Priority to high',
      [task, other],
      [{ question: 'Tell me about Draft spec', answer: '“Draft spec” is active.' }]
    );
    expect(mutation?.task?.id).toBe('t1');
    expect(mutation?.patch).toEqual({ priority: 'high' });
  });

  it('supports explicit task names and ignores booking wording', () => {
    const mutation = findTaskMutation('change priority of Draft spec to low', [task], []);
    expect(mutation?.patch).toEqual({ priority: 'low' });
    expect(findTaskMutation('book a task for Draft spec tomorrow', [task], [])).toBeNull();
  });
});
