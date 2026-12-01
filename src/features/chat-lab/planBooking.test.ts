import { describe, expect, it } from 'vitest';
import { getTodayDateString } from '../../utils/dateUtils';
import type { PythonBookingState, PythonPlanTask } from '../ml-lab/pythonApi';
import {
  applyOfflineFlowchartReply,
  bookingConfirmation,
  FLOWCHART_QUESTION,
  isDocumentBookingRequest,
  isGraphBookingRequest,
  localBookingTasks,
  plannedTaskToSampleTask,
} from './planBooking';

const dueDate = (): string => {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  return getTodayDateString(date);
};

describe('planBooking', () => {
  it('turns a Graph RAG plan item into a canonical task', () => {
    const planned = {
      title: 'Draft spec',
      dueDate: dueDate(),
      dueTime: '09:30',
      priority: '',
      category: '',
      flowchartSteps: ['Draft', 'Review', 'Ship'],
    } as unknown as PythonPlanTask;

    const task = plannedTaskToSampleTask(planned);

    expect(task.title).toBe('Draft spec');
    expect(task.dueDate).toBe(planned.dueDate);
    expect(task.dueTime).toBe('09:30');
    expect(task.priority).toBeUndefined();
    expect(task.category).toBe('personal');
    expect(task.state).toBe('active');
    expect(task.flowchart).toEqual(
      expect.objectContaining({
        nodes: [
          expect.objectContaining({ label: 'Draft' }),
          expect.objectContaining({ label: 'Review' }),
          expect.objectContaining({ label: 'Ship' }),
        ],
      })
    );
    expect(bookingConfirmation([task])).toContain('All set — I booked "Draft spec"');
  });

  it('shifts stale plan dates forward dynamically', () => {
    const now = new Date('2026-12-01T16:09:00');
    const planned = {
      title: 'Monthly Goal Setting & Planning',
      dueDate: '2026-12-01',
      dueTime: '09:00',
      priority: 'high',
      category: 'work',
    } as unknown as PythonPlanTask;

    const task = plannedTaskToSampleTask(planned, now);

    expect(task.dueDate).toBe('2026-12-01');
    expect(task.dueTime).toBe('23:59');
  });

  it('moves past plan dates to today dynamically', () => {
    const now = new Date('2026-12-15T10:00:00');
    const planned = {
      title: 'Old plan item',
      dueDate: '2026-12-01',
      dueTime: '09:00',
      priority: 'medium',
      category: 'work',
    } as unknown as PythonPlanTask;

    const task = plannedTaskToSampleTask(planned, now);

    expect(task.dueDate).toBe('2026-12-15');
    expect(task.dueTime).toBe('23:59');
  });

  it.each([
    'book the task',
    'schedule task',
    'shedule the todo list',
    'create tasks according to this document',
  ])('recognises "%s" as document booking when a file is attached', (question) => {
    expect(isDocumentBookingRequest(question, true)).toBe(true);
  });

  it('leaves ordinary personal task creation with the local draft flow', () => {
    expect(isDocumentBookingRequest('create a task to review payroll tomorrow', true)).toBe(
      false
    );
    expect(isDocumentBookingRequest('book the task', false)).toBe(false);
  });

  it.each([
    'hey wanted to book todo task for tomorrow',
    'hey book a task for morning walk for tomorrow at 4am',
    'book a plan',
    'book a plan for tomorrow 4am as meet with US investors',
    'do task tomorrow',
    'bok a task for morning walk tomorrow',
  ])('recognises "%s" as a graph booking request', (question) => {
    expect(isGraphBookingRequest(question, true)).toBe(true);
    expect(isGraphBookingRequest(question, false)).toBe(true);
  });

  it('does not mistake ordinary creation for a graph booking', () => {
    expect(
      isGraphBookingRequest('create a task to review payroll tomorrow', true)
    ).toBe(false);
  });

  it('books a single described task offline', () => {
    const date = new Date();
    const tasks = localBookingTasks(
      'hey book a task for morning walk for tomorrow at 4am',
      date
    );
    expect(tasks).toHaveLength(1);
    expect(tasks?.[0]).toEqual(
      expect.objectContaining({
        title: 'morning walk',
        dueDate: dueDate(),
        dueTime: '04:00',
      })
    );
  });

  it('books a described plan offline without leaking connector words', () => {
    const date = new Date();
    const tasks = localBookingTasks(
      'book a plan for tomorrow 4am as meet with US investors',
      date
    );
    expect(tasks).toHaveLength(1);
    expect(tasks?.[0]).toEqual(
      expect.objectContaining({
        title: 'meet with US investors',
        dueDate: dueDate(),
        dueTime: '04:00',
      })
    );
  });

  it('asks for a flowchart before completing an offline booking', () => {
    const booking: PythonBookingState = {
      tasks: [{ title: 'morning walk', dueDate: dueDate(), dueTime: '04:00' }],
      pending: {
        taskIndex: 0,
        field: 'flowchart',
        question: FLOWCHART_QUESTION,
      },
    };

    const declined = applyOfflineFlowchartReply(booking, 'no');
    expect(declined.question).toBeNull();
    expect(declined.tasks[0].flowchartSteps).toEqual([]);

    const accepted = applyOfflineFlowchartReply(booking, 'yes Plan -> Build -> Review');
    expect(accepted.question).toBeNull();
    expect(accepted.tasks[0].flowchartSteps).toEqual(['Plan', 'Build', 'Review']);

    const needsSteps = applyOfflineFlowchartReply(booking, 'yes');
    expect(needsSteps.question).toMatch(/send the flowchart steps/i);
    expect(booking.tasks[0].flowchartSteps).toBeUndefined();
  });
});
