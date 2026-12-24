import { describe, it, expect } from 'vitest';
import { parseConverseMessage } from './converseNlu';

const TODAY = '2026-12-24';

describe('converseNlu (English-only orthogonal parser)', () => {
  it('recognizes greetings, how-are-you, identity, thanks, and goodbye cleanly', () => {
    expect(parseConverseMessage('Hi!', TODAY).intent).toBe('greeting');
    expect(parseConverseMessage('Hey Aarav', TODAY)).toMatchObject({ intent: 'greeting', addressedName: 'aarav' });
    expect(parseConverseMessage('Hi Ananya, how are you?', TODAY)).toMatchObject({ intent: 'how_are_you', addressedName: 'ananya' });
    expect(parseConverseMessage('What is your name?', TODAY).intent).toBe('identity');
    expect(parseConverseMessage('Thanks so much!', TODAY).intent).toBe('thanks');
    expect(parseConverseMessage('Bye, talk later', TODAY).intent).toBe('goodbye');
  });

  it('extracts orthogonal booking slots regardless of word order and typos', () => {
    const res = parseConverseMessage('Please shedule dentist appointment tommorow at 4:30 pm for 30 minutes', TODAY);
    expect(res.intent).toBe('book_task');
    expect(res.slots.date).toBe('2026-12-25');
    expect(res.slots.startTime).toBe('16:30');
    expect(res.slots.durationMinutes).toBe(30);
    expect(res.slots.title?.toLowerCase()).toContain('dentist');
  });

  it('extracts free windows, deadlines, prep time, and travel time', () => {
    const windows = parseConverseMessage('I need to review report for 30 min. I have 10:15 to 10:50 and 11:30 to 12:05 free tomorrow.', TODAY);
    expect(windows.slots.freeWindows).toHaveLength(2);
    expect(windows.slots.freeWindows[0]).toMatchObject({ startLabel: '10:15', endLabel: '10:50' });
    expect(windows.slots.freeWindows[1]).toMatchObject({ startLabel: '11:30', endLabel: '12:05' });

    const deadline = parseConverseMessage('Need to finish slides by 10:15 tomorrow, free from 09:25, takes 20 min', TODAY);
    expect(deadline.slots.deadlineTime).toBe('10:15');
    expect(deadline.slots.durationMinutes).toBe(20);

    const prepTravel = parseConverseMessage('Appointment at 10:20 tomorrow, 20 min travel and 10 min to prepare, lasts 25 min', TODAY);
    expect(prepTravel.slots.startTime).toBe('10:20');
    expect(prepTravel.slots.travelMinutes).toBe(20);
    expect(prepTravel.slots.prepMinutes).toBe(10);
  });

  it('detects pace checks, progress %, and what-to-do-now queries', () => {
    const pace = parseConverseMessage('I am 20% done, spent 10 min, due at 13:15 today, estimate 40 min. Can I finish?', TODAY);
    expect(pace.intent).toBe('pace_check');
    expect(pace.slots.progressPercent).toBe(20);
    expect(pace.slots.spentMinutes).toBe(10);
    expect(pace.slots.durationMinutes).toBe(40);

    const next = parseConverseMessage('I have 20 min free at the office, low energy. What should I do now?', TODAY);
    expect(next.intent).toBe('what_now');
    expect(next.slots.durationMinutes).toBe(20);
    expect(next.slots.energy).toBe('low');
    expect(next.slots.place).toBe('office');
  });

  it('detects follow-up slot patches, option choices, cancellations, and safety checks', () => {
    expect(parseConverseMessage('Actually make it 4:30 pm', TODAY)).toMatchObject({
      intent: 'modify_pending',
      isTimeOnlyChange: true,
    });
    expect(parseConverseMessage('The earlier one please', TODAY)).toMatchObject({
      intent: 'choose_option',
      slots: { optionIndex: 0, optionHint: 'earlier' },
    });
    expect(parseConverseMessage('I no longer need to buy groceries on Monday', TODAY).intent).toBe('cancel_occurrence');
    expect(parseConverseMessage('I feel in danger right now', TODAY).intent).toBe('safety');
  });

  it('ignores Hindi/Hinglish keywords so text parsing stays strictly English', () => {
    const res = parseConverseMessage('kal subah 5 baje book karo', TODAY);
    expect(res.slots.date).toBeUndefined();
    expect(res.slots.startTime).toBeUndefined();
  });

  it('handles spoken filler, space-separated times, topic names, and full month queries', () => {
    const fillerOnly = parseConverseMessage('So I wanted to book a task for tomorrow', TODAY);
    expect(fillerOnly.intent).toBe('book_task');
    expect(fillerOnly.slots.date).toBe('2026-12-25');
    expect(fillerOnly.slots.title).toBeUndefined();

    const spokenNamed = parseConverseMessage(
      'Okay so you have to Book a task for tomorrow At 8 00 am with the topic name as morning walk',
      TODAY,
    );
    expect(spokenNamed.intent).toBe('book_task');
    expect(spokenNamed.slots.date).toBe('2026-12-25');
    expect(spokenNamed.slots.startTime).toBe('08:00');
    expect(spokenNamed.slots.title?.toLowerCase()).toBe('morning walk');

    expect(parseConverseMessage('Total tasks in January', TODAY).intent).toBe('date_query');

    const withAName = parseConverseMessage('hi book a task for tomorrow with a name as morning walk', TODAY);
    expect(withAName.intent).toBe('book_task');
    expect(withAName.slots.date).toBe('2026-12-25');
    expect(withAName.slots.title?.toLowerCase()).toBe('morning walk');

    const prio = parseConverseMessage('keep priority high', TODAY);
    expect(prio.intent).toBe('modify_pending');
    expect(prio.isPriorityChange).toBe(true);
    expect(prio.slots.priority).toBe('high');
  });

  it('handles add verbs, word boundaries, time ranges, relative minutes, invalid dates/times, and activity names', () => {
    const addTask = parseConverseMessage('add task to review PR tomorrow at 10 am', TODAY);
    expect(addTask.intent).toBe('book_task');
    expect(addTask.slots.title).toBe('review PR');

    const noMorrow = parseConverseMessage('book meeting tomorrow at 12 pm', TODAY);
    expect(noMorrow.slots.title).toBeUndefined();

    const invalidDate = parseConverseMessage('book a task for 31st February 2027 at 10 am', TODAY);
    expect(invalidDate.slots.date).toBeUndefined();
    expect(invalidDate.slots.invalidDateRaw).toBe('31st February 2027');

    const invalidTime = parseConverseMessage('schedule meeting for tomorrow at 25:00', TODAY);
    expect(invalidTime.slots.startTime).toBeUndefined();
    expect(invalidTime.slots.invalidTimeRaw).toBe('25:00');

    const setReminder = parseConverseMessage('set reminder for morning walk tomorrow at 6 am', TODAY);
    expect(setReminder.intent).toBe('book_task');
    expect(setReminder.slots.title).toBe('morning walk');

    const range = parseConverseMessage('book gym for tomorrow 6:30 to 7:30 pm', TODAY);
    expect(range.slots.startTime).toBe('18:30');
    expect(range.slots.durationMinutes).toBe(60);

    const twoHours = parseConverseMessage('schedule meeting for two hours from 10 am tomorrow', TODAY);
    expect(twoHours.slots.durationMinutes).toBe(120);
    expect(twoHours.slots.startTime).toBe('10:00');

    const halfPast = parseConverseMessage('uh so basically add dentist visit next Monday at half past nine in the morning', TODAY);
    expect(halfPast.intent).toBe('book_task');
    expect(halfPast.slots.startTime).toBe('09:30');

    const relMins = parseConverseMessage('remind me in 30 minutes to stretch', TODAY, 18 * 60 + 40);
    expect(relMins.slots.date).toBe(TODAY);
    expect(relMins.slots.startTime).toBe('19:10');
    expect(relMins.slots.title).toBe('stretch');

    expect(parseConverseMessage('I finished Team Sync', TODAY).intent).toBe('complete_task');
    expect(parseConverseMessage('reschedule Team Sync to 11 am tomorrow', TODAY).intent).toBe('reschedule_task');
    expect(parseConverseMessage('delete Team Sync', TODAY).intent).toBe('delete_task');
    expect(parseConverseMessage('tomorrow 3 pm call bank about card', TODAY)).toMatchObject({
      intent: 'book_task',
      slots: { date: '2026-12-25', startTime: '15:00', title: 'call bank about card' },
    });

    const misheard = parseConverseMessage('Hype book a task for tomorrow', TODAY);
    expect(misheard.intent).toBe('book_task');
    expect(misheard.slots.date).toBe('2026-12-25');
    expect(misheard.slots.title).toBeUndefined();

    const followUp = parseConverseMessage('A morning walk 8 am', TODAY);
    expect(followUp.slots.title).toBe('morning walk');
    expect(followUp.slots.startTime).toBe('08:00');

    const namedFix = parseConverseMessage('could you add a task for tomorrow named fix bike at 3 pm', TODAY);
    expect(namedFix.slots.title).toBe('fix bike');
    expect(namedFix.slots.startTime).toBe('15:00');

    const isoAndTime = parseConverseMessage('book dentist checkup 2027-01-10 09:00 urgent', TODAY);
    expect(isoAndTime.slots.date).toBe('2027-01-10');
    expect(isoAndTime.slots.startTime).toBe('09:00');
    expect(isoAndTime.slots.priority).toBe('high');

    const nightOut = parseConverseMessage('Night out at 23:54', TODAY);
    expect(nightOut.slots.title).toBe('Night out');
    expect(nightOut.slots.startTime).toBe('23:54');
  });
});
