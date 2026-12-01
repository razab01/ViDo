import { describe, expect, it } from 'vitest';
import type { SampleTask } from '../../data/sampleTasks';
import type { PythonTaskInput } from '../ml-lab/pythonApi';
import {
  buildTaskContext,
  findTaskMutation,
  localTaskGuidanceAnswer,
  rememberUserLocation,
  resolveTaskReferenceQuestion,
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

  it('gives a sourced guide for a task title and still helps with completed tasks', () => {
    const backup = serializeTask({
      ...task,
      title: 'Software & Data Backup',
      description: undefined,
      state: 'completed',
      checkpoints: [],
      flowchart: { nodes: [], edges: [] },
    });
    const answer = localTaskGuidanceAnswer('tell me how to do it', [backup]);
    expect(answer).toContain('already marked complete');
    expect(answer).toContain('two backup copies');
    expect(answer).toContain('CISA: Data Backup Options');
    expect(answer).toContain('https://www.cisa.gov/sites/default/files/publications/data_backup_options.pdf');
  });

  it('asks for useful details instead of inventing generic steps for an unknown task', () => {
    const unknown = serializeTask({
      ...task,
      title: 'Prepare a specialized equipment report',
      description: undefined,
      checkpoints: [],
      flowchart: { nodes: [], edges: [] },
    });
    const answer = localTaskGuidanceAnswer('how do I do it', [unknown]);
    expect(answer).toContain('I don’t have a specific guide');
    expect(answer).toContain('what the task involves');
    expect(answer).not.toContain('Clarify what');
  });

  it('recognises conversational all-task wording without encyclopedia routing', () => {
    expect(wantsTaskGuidance('ok tell me all task I have', context)).toBe(true);
    const answer = localTaskGuidanceAnswer('ok tell me all task I have', context);
    expect(answer).toMatch(/All 1 task|1 active task/);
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

  it('completes a pending category clarification from a bare answer', () => {
    const mutation = findTaskMutation(
      'home',
      [task],
      [
        {
          question: 'change category',
          answer: 'What category should I set for “Draft spec” — personal, home, or work?',
        },
      ]
    );
    expect(mutation?.task?.id).toBe('t1');
    expect(mutation?.patch).toEqual({ category: 'home' });
    expect(mutation?.reply).toContain('category to home');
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

  it('renders every task as a numbered line without truncating the list', () => {
    const manyTasks: SampleTask[] = Array.from({ length: 15 }, (_, index) => ({
      ...task,
      id: `t${index + 1}`,
      title: `Task ${index + 1}`,
    }));
    const many: PythonTaskInput[] = manyTasks.map(serializeTask);
    expect(buildTaskContext(manyTasks)).toHaveLength(15);

    const answer = localTaskGuidanceAnswer('list all the tasks I have', many);
    expect(answer).toContain('All 15 tasks');
    for (let index = 1; index <= 15; index += 1) {
      expect(answer).toContain(`${index}. “Task ${index}” — active`);
    }
  });

  it('lists all tasks including archived when asked for all', () => {
    const archived: PythonTaskInput = {
      id: 't3',
      title: 'Old archived task',
      state: 'completed',
      category: 'work',
      isArchived: true,
    };
    const answer = localTaskGuidanceAnswer('list all tasks', [...context, archived]);
    expect(answer).toContain('All 2 tasks');
    expect(answer).toContain('Draft spec');
    expect(answer).toContain('Old archived task');
    expect(answer).toContain('archived');
  });

  it('resolves indexed follow-ups from the last numbered task list', () => {
    const second: SampleTask = {
      id: 't2',
      title: 'Call plumber',
      dueDate: '2030-12-03',
      state: 'active',
      category: 'home',
      createdAt: '2030-11-01',
    };
    const third: SampleTask = {
      id: 't3',
      title: 'Review budget',
      dueDate: '2030-12-05',
      state: 'active',
      category: 'work',
      createdAt: '2030-11-01',
    };
    const listAnswer = [
      'You have 3 active tasks:',
      '1. “Draft spec” — active; due 2030-12-01; priority high; category work.',
      '2. “Call plumber” — active; due 2030-12-03; category home.',
      '3. “Review budget” — active; category work.',
    ].join('\n');
    const history = [{ question: 'ok tell me all task I have', answer: listAnswer }];
    const tasks = [task, second, third];

    expect(
      resolveTaskReferenceQuestion('tell me about 2nd one', history, tasks)
    ).toBe('tell me about “Call plumber”');
    expect(resolveTaskReferenceQuestion('#3 please', history, tasks)).toContain('Review budget');
    expect(resolveTaskReferenceQuestion('mark last one complete', history, tasks)).toContain(
      'Review budget'
    );
    expect(
      resolveTaskReferenceQuestion('tell me about Draft spec', history, tasks)
    ).toBe('tell me about Draft spec');
  });

  it('resolves an unambiguous pronoun from the last task discussed', () => {
    const history = [
      { question: 'Tell me about Draft spec', answer: '“Draft spec” is active.' },
    ];
    expect(resolveTaskReferenceQuestion('how do I finish it?', history, [task])).toContain(
      'Draft spec'
    );
  });

  it('remembers a stated location for later completion follow-ups', () => {
    const history = [
      {
        question: 'I am from India so how do I do this?',
        answer: 'Tell me which task you mean.',
      },
    ];
    expect(rememberUserLocation('I am from India so how do it', [])).toContain('India');
    expect(rememberUserLocation('suppose if i am germant then', [])).toContain('germant');
    expect(rememberUserLocation('tell me how to do it', history)).toContain('India');
    expect(rememberUserLocation('tell me how to do it', [])).toBeNull();
  });
});
