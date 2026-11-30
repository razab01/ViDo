import { describe, expect, it } from 'vitest';
import type { SampleTask } from '../../data/sampleTasks';
import type { PythonTaskInput } from '../ml-lab/pythonApi';
import {
  buildTaskContext,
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
});
