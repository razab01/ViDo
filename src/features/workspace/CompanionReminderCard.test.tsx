import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { SampleTask } from '../../data/sampleTasks';
import type { CalendarEvent } from '../../data/calendar';
import {
  CompanionGuardCard,
  CompanionMissedCard,
  CompanionReminderCard,
  buildFreeSlotPlan,
  findMissedTaskCheckIn,
  findUpcomingReminder,
  formatCompanionReminderMessage,
  formatMissedTaskMessage,
  getMissedSlotKey,
  getReminderSlotKey,
} from './CompanionReminderCard';
import {
  checkTaskCreationConflict,
  findNextOpenSlotOnDate,
} from '../../data/taskIntelligence';

function makeTask(overrides: Partial<SampleTask> = {}): SampleTask {
  return {
    id: 'task-1',
    title: 'Design review',
    dueDate: '2026-12-24',
    dueTime: '10:05',
    priority: 'medium',
    state: 'active',
    category: 'work',
    createdAt: '2026-12-20T09:00:00Z',
    ...overrides,
  };
}

describe('CompanionReminderCard helpers', () => {
  const now = new Date(2026, 11, 24, 10, 0, 0, 0);

  it('finds the soonest active task within 5 minutes and skips ineligible ones', () => {
    const tasks: SampleTask[] = [
      makeTask({ id: 'too-far', dueTime: '10:08' }),
      makeTask({ id: 'done', dueTime: '10:02', state: 'completed' }),
      makeTask({ id: 'archived', dueTime: '10:01', isArchived: true }),
      makeTask({ id: 'no-time', dueTime: undefined }),
      makeTask({ id: 'soon-2', dueTime: '10:05' }),
      makeTask({ id: 'soon-1', dueTime: '10:03' }),
    ];

    const result = findUpcomingReminder(tasks, now, new Set());
    expect(result?.task.id).toBe('soon-1');
    expect(result?.minutesLeft).toBe(3);

    const next = findUpcomingReminder(tasks, now, new Set([getReminderSlotKey(tasks[5])]));
    expect(next?.task.id).toBe('soon-2');
    expect(next?.minutesLeft).toBe(5);
  });

  it('finds the most recently missed task within 24 hours and ignores ancient tasks', () => {
    const tasks: SampleTask[] = [
      makeTask({ id: 'very-old', dueDate: '2026-11-17', dueTime: '09:00' }),
      makeTask({ id: 'older-today', dueTime: '08:00' }),
      makeTask({ id: 'just-missed', dueTime: '09:45' }),
      makeTask({ id: 'completed', dueTime: '09:50', state: 'completed' }),
    ];

    const missed = findMissedTaskCheckIn(tasks, now, new Set());
    expect(missed?.task.id).toBe('just-missed');
    expect(missed?.minutesPast).toBe(15);

    const dismissed = findMissedTaskCheckIn(tasks, now, new Set([getMissedSlotKey(tasks[2])]));
    expect(dismissed?.task.id).toBe('older-today');
  });

  it('asks Morning / Afternoon / Night when many open slots exist across windows', () => {
    const missed = makeTask({ id: 'missed-1', dueTime: '09:30' });
    const plan = buildFreeSlotPlan([missed], [], now, missed);
    expect(plan.dayLabel).toBe('Today');
    expect(plan.shouldAskWindow).toBe(true);
    expect(plan.byWindow.morning.length).toBeGreaterThan(0);
    expect(plan.byWindow.afternoon.length).toBeGreaterThan(0);
    expect(plan.byWindow.night.length).toBeGreaterThan(0);
  });

  it('suggests exact free slots directly when only a few openings remain', () => {
    const lateNow = new Date(2026, 11, 24, 22, 0, 0, 0);
    const missed = makeTask({ id: 'missed-late', dueTime: '21:30' });
    const busyEvent: CalendarEvent = {
      id: 'ev-1',
      title: 'Wrap-up call',
      date: '2026-12-24',
      time: '22:00',
      endTime: '22:30',
      source: 'calendar',
    };

    const plan = buildFreeSlotPlan([missed], [busyEvent], lateNow, missed);
    expect(plan.dayLabel).toBe('Today');
    expect(plan.shouldAskWindow).toBe(false);
    expect(plan.allSlots.map((s) => s.time)).toEqual(['22:30', '23:00']);
  });

  it('formats distinct classy messages for Aarav and Ananya', () => {
    expect(formatCompanionReminderMessage('aarav', 'Standup', 4, '10:04')).toContain('Pardon the gentle nudge');
    expect(formatCompanionReminderMessage('ananya', 'Standup', 4, '10:04')).toContain('Just a quiet reminder');
    expect(formatCompanionReminderMessage('aarav', 'Standup', 1, '10:01')).toContain('in a minute');
    expect(formatCompanionReminderMessage('ananya', 'Standup', 0, '10:00')).toContain('scheduled for now');
    expect(formatMissedTaskMessage('aarav', 'Standup', true, 'Today', '09:30')).toContain('When are you free');
    expect(formatMissedTaskMessage('ananya', 'Standup', false, 'Today', '09:30')).toContain('No worries at all');
  });
});

describe('CompanionReminderCard', () => {
  it('renders companion reminder details and triggers open, done, and dismiss actions', () => {
    const task = makeTask({ priority: 'high' });
    const onOpenTask = vi.fn();
    const onMarkDone = vi.fn();
    const onDismiss = vi.fn();

    render(
      <CompanionReminderCard
        reminder={{ kind: 'upcoming', task, slotKey: getReminderSlotKey(task), minutesLeft: 5 }}
        agentId="ananya"
        onOpenTask={onOpenTask}
        onMarkDone={onMarkDone}
        onDismiss={onDismiss}
      />,
    );

    expect(screen.getByText('Ananya')).toBeInTheDocument();
    expect(screen.getByText('In 5 min')).toBeInTheDocument();
    expect(screen.getByText(/High priority/i)).toBeInTheDocument();
    expect(screen.getByText(/Design review/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /open task/i }));
    expect(onOpenTask).toHaveBeenCalledWith(task);

    fireEvent.click(screen.getByRole('button', { name: /mark done/i }));
    expect(onMarkDone).toHaveBeenCalledWith(task);

    fireEvent.click(screen.getByRole('button', { name: /dismiss reminder/i }));
    expect(onDismiss).toHaveBeenCalledWith(getReminderSlotKey(task));
  });
});

describe('CompanionMissedCard', () => {
  it('asks for Morning/Afternoon/Night when wide open and reschedules on slot click', () => {
    const now = new Date(2026, 11, 24, 10, 0, 0, 0);
    const task = makeTask({ id: 'missed-task', dueTime: '09:30' });
    const onReschedule = vi.fn();

    render(
      <CompanionMissedCard
        checkIn={{ kind: 'missed', task, slotKey: getMissedSlotKey(task), minutesPast: 30 }}
        agentId="aarav"
        tasks={[task]}
        now={now}
        onReschedule={onReschedule}
        onOpenTask={vi.fn()}
        onMarkDone={vi.fn()}
        onDismiss={vi.fn()}
      />,
    );

    expect(screen.getByText('Aarav')).toBeInTheDocument();
    expect(screen.getByText(/It's okay/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Morning' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Afternoon' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Night' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Afternoon' }));
    const afternoonSlots = screen.getAllByRole('button', { name: /Today · / });
    expect(afternoonSlots.length).toBeGreaterThan(0);

    fireEvent.click(afternoonSlots[0]);
    expect(onReschedule).toHaveBeenCalledWith(task, '2026-12-24', expect.stringMatching(/^1[2-7]:\d{2}$/));
  });

  it('shows exact free slots directly when only a few remain', () => {
    const lateNow = new Date(2026, 11, 24, 22, 0, 0, 0);
    const task = makeTask({ id: 'missed-late', dueTime: '21:30' });
    const onReschedule = vi.fn();

    render(
      <CompanionMissedCard
        checkIn={{ kind: 'missed', task, slotKey: getMissedSlotKey(task), minutesPast: 30 }}
        agentId="ananya"
        tasks={[task]}
        now={lateNow}
        onReschedule={onReschedule}
        onOpenTask={vi.fn()}
        onMarkDone={vi.fn()}
        onDismiss={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Morning' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Today · 22:30' }));
    expect(onReschedule).toHaveBeenCalledWith(task, '2026-12-24', '22:30');
  });
});

describe('Task creation guard (duplicate & same-time conflict)', () => {
  it('blocks exact duplicates and same-time conflicts while ignoring completed/archived tasks', () => {
    const existing: SampleTask[] = [
      makeTask({ id: 't1', title: 'Night out', dueDate: '2026-12-24', dueTime: '23:00' }),
      makeTask({ id: 't2', title: 'Done task', dueDate: '2026-12-24', dueTime: '20:00', state: 'completed' }),
      makeTask({ id: 't3', title: 'Archived task', dueDate: '2026-12-24', dueTime: '21:00', isArchived: true }),
    ];

    // Exact duplicate (case-insensitive)
    expect(
      checkTaskCreationConflict({ title: '  night   out ', dueDate: '2026-12-24', dueTime: '23:00' }, existing),
    ).toMatchObject({ kind: 'duplicate', existingTask: { id: 't1' } });

    // Different title, same date & same time -> blocked as time conflict
    expect(
      checkTaskCreationConflict({ title: 'Read book', dueDate: '2026-12-24', dueTime: '23:00' }, existing),
    ).toMatchObject({ kind: 'time_conflict', existingTask: { id: 't1' } });

    // Completed / archived tasks do not block new creation
    expect(
      checkTaskCreationConflict({ title: 'Evening walk', dueDate: '2026-12-24', dueTime: '20:00' }, existing),
    ).toBeNull();
    expect(
      checkTaskCreationConflict({ title: 'Evening tea', dueDate: '2026-12-24', dueTime: '21:00' }, existing),
    ).toBeNull();

    // Unscheduled tasks with different titles are allowed
    expect(
      checkTaskCreationConflict({ title: 'Call Alex', dueDate: '2026-12-24' }, existing),
    ).toBeNull();

    // Next open slot skips occupied 23:00
    expect(findNextOpenSlotOnDate('2026-12-24', '23:00', existing)).toBe('23:30');
  });

  it('renders CompanionGuardCard for duplicate and time conflict actions', () => {
    const existing = makeTask({ id: 't1', title: 'Night out', dueDate: '2026-12-24', dueTime: '18:00' });
    const candidate = makeTask({ id: 't2', title: 'Team call', dueDate: '2026-12-24', dueTime: '18:00' });
    const onUseSuggested = vi.fn();
    const onOpenExisting = vi.fn();
    const onDismiss = vi.fn();

    render(
      <CompanionGuardCard
        conflict={{ kind: 'time_conflict', existingTask: existing }}
        candidate={candidate}
        suggestedTime="18:30"
        agentId="aarav"
        onUseSuggestedTime={onUseSuggested}
        onOpenExisting={onOpenExisting}
        onDismiss={onDismiss}
      />,
    );

    expect(screen.getByText('Time slot taken')).toBeInTheDocument();
    expect(screen.getByText(/Night out/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Use 18:30' }));
    expect(onUseSuggested).toHaveBeenCalledWith(candidate, '18:30');

    fireEvent.click(screen.getByRole('button', { name: /open existing/i }));
    expect(onOpenExisting).toHaveBeenCalledWith(existing);

    fireEvent.click(screen.getByRole('button', { name: /dismiss alert/i }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
