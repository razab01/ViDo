import { describe, it, expect } from 'vitest';
import { EMPTY_DIALOG_STATE, planConverseTurn, type PlannerContext } from './conversePlanner';
import type { SampleTask } from './sampleTasks';
import type { CalendarEvent } from './calendar';

const TASKS: SampleTask[] = [
  {
    id: 't-1',
    title: 'Submit tax form',
    dueDate: '2026-12-23',
    dueTime: '09:00',
    priority: 'high',
    state: 'active',
    category: 'personal',
    createdAt: '2026-12-20T08:00:00Z',
  },
  {
    id: 't-2',
    title: 'Team standup',
    dueDate: '2026-12-25',
    dueTime: '10:00',
    priority: 'medium',
    state: 'active',
    category: 'work',
    createdAt: '2026-12-20T08:00:00Z',
  },
];

const EVENTS: CalendarEvent[] = [
  {
    id: 'ev-1',
    title: 'Doctor visit',
    date: '2026-12-25',
    startTime: '14:00',
    endTime: '15:00',
    category: 'personal',
    createdAt: '2026-12-20T08:00:00Z',
  },
];

function makeCtx(overrides: Partial<PlannerContext> = {}): PlannerContext {
  return {
    todayStr: '2026-12-24',
    nowMinutes: 9 * 60,
    persona: 'Converse',
    isVoiceMode: false,
    tasks: TASKS,
    calendarEvents: EVENTS,
    hasUploadedFile: false,
    ...overrides,
  };
}

describe('conversePlanner', () => {
  it('knows its own name in typing mode (Converse) and in voice mode (Aarav / Ananya)', () => {
    const typing = planConverseTurn('Hi, how are you?', EMPTY_DIALOG_STATE, makeCtx());
    expect(typing.reply).toContain('Converse');

    const aarav = planConverseTurn('Who are you?', EMPTY_DIALOG_STATE, makeCtx({ persona: 'Aarav', isVoiceMode: true }));
    expect(aarav.reply).toContain('Aarav');

    const ananya = planConverseTurn('Hi there!', EMPTY_DIALOG_STATE, makeCtx({ persona: 'Ananya', isVoiceMode: true }));
    expect(ananya.reply).toContain('Ananya');
  });

  it('supports multi-turn slot filling and patching ("make it 4:30")', () => {
    const step1 = planConverseTurn('Book dentist appointment', EMPTY_DIALOG_STATE, makeCtx());
    expect(step1.state.partialSlot?.title?.toLowerCase()).toContain('dentist');
    expect(step1.reply).toMatch(/which day|what time/i);

    const step2 = planConverseTurn('tomorrow at 4 pm', step1.state, makeCtx());
    expect(step2.state.pendingDraft).toMatchObject({
      dueDate: '2026-12-25',
      dueTime: '16:00',
    });

    const step3 = planConverseTurn('actually make it 4:30 pm', step2.state, makeCtx());
    expect(step3.state.pendingDraft?.dueTime).toBe('16:30');

    const step4 = planConverseTurn('keep priority high', step3.state, makeCtx());
    expect(step4.state.pendingDraft?.priority).toBe('high');
    expect(step4.state.pendingDraft?.dueTime).toBe('16:30');
  });

  it('presents two valid free windows neutrally and lets the user choose', () => {
    const out = planConverseTurn(
      'I need to review notes for 30 min. I have 10:15 to 10:50 and 11:30 to 12:05 free tomorrow.',
      EMPTY_DIALOG_STATE,
      makeCtx(),
    );
    expect(out.state.pendingOptions).toHaveLength(2);
    expect(out.reply).toContain('10:15 to 10:45');
    expect(out.reply).toContain('11:30 to 12:00');

    const pick = planConverseTurn('the later one', out.state, makeCtx());
    expect(pick.state.pendingDraft?.dueTime).toBe('11:30');
  });

  it('refuses a slot that is too short and reports the exact shortfall', () => {
    const out = planConverseTurn('Review report takes 20 min, I have only 10:00 to 10:10 free tomorrow', EMPTY_DIALOG_STATE, makeCtx());
    expect(out.state.pendingDraft).toBeNull();
    expect(out.reply).toContain('10 min too short');
  });

  it('backward-schedules from a deadline and computes travel + prep timing', () => {
    const dl = planConverseTurn('Need to finish slides by 10:15 tomorrow, takes 20 min', EMPTY_DIALOG_STATE, makeCtx());
    expect(dl.state.pendingDraft?.dueTime).toBe('09:45');
    expect(dl.reply).toContain('before your 10:15 deadline');

    const travel = planConverseTurn('Book appointment tomorrow at 10:20, 20 min travel and 10 min to prepare, lasts 25 min', EMPTY_DIALOG_STATE, makeCtx());
    expect(travel.reply).toContain('09:50');
    expect(travel.reply).toContain('10:45');
  });

  it('detects conflicts with real calendar events and suggests an open time', () => {
    const out = planConverseTurn('Book client call tomorrow at 2:15 pm for 30 min', EMPTY_DIALOG_STATE, makeCtx());
    expect(out.reply).toContain('Doctor visit');
    expect(out.reply).toContain('15:10');
  });

  it('calculates honest pace checks and what-to-do-now ranking', () => {
    const pace = planConverseTurn('I am 20% done, spent 10 min, estimate 40 min, due at 13:15 today. Can I finish?', EMPTY_DIALOG_STATE, makeCtx({ nowMinutes: 12 * 60 + 35 }));
    expect(pace.reply).toContain('50 min');
    expect(pace.reply).toContain('40 min');

    const now = planConverseTurn('What should I do now?', EMPTY_DIALOG_STATE, makeCtx());
    expect(now.reply).toContain('Submit tax form');
  });

  it('responds with safety guidance and zero technical jargon across replies', () => {
    const safety = planConverseTurn('I am in danger right now', EMPTY_DIALOG_STATE, makeCtx());
    expect(safety.reply.toLowerCase()).toContain('emergency');

    const intro = planConverseTurn('What can you do?', EMPTY_DIALOG_STATE, makeCtx());
    expect(intro.reply).not.toMatch(/\b(graph|node|edge|regex|api|json|csv|token|llm|schema)\b/i);
  });
});
