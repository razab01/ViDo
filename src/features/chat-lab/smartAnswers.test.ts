import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  greetingAnswer,
  recordGreetingOutcome,
  resetGreetingLearning,
} from './smartAnswers';
import {
  findGreetingResponseId,
  greetingScore,
  greetingTexts,
} from './greetings';

describe('greetingAnswer', () => {
  beforeEach(() => resetGreetingLearning());
  afterEach(() => resetGreetingLearning());

  it('answers a bare greeting from the shared catalog with variety', () => {
    const first = greetingAnswer('hi');
    expect(first).not.toBeNull();
    expect(greetingTexts('greeting')).toContain(first);

    const seen = new Set(
      Array.from({ length: 5 }, () => greetingAnswer('hi'))
    );
    expect(seen.size).toBeGreaterThanOrEqual(4);
    for (const answer of seen) {
      expect(greetingTexts('greeting')).toContain(answer);
    }
    expect(greetingTexts('greeting')).toContain(greetingAnswer('hello there'));
  });

  it('answers greeting plus small talk conversationally', () => {
    const catalog = greetingTexts('how_are_you');
    for (const phrase of ['hi how are you', 'how are you', "how's it going", 'how do you do']) {
      expect(catalog).toContain(greetingAnswer(phrase));
    }
    expect(greetingTexts('greeting')).toContain(greetingAnswer("what's up"));
    expect(greetingTexts('small_talk')).toContain(greetingAnswer('I just want to chat'));
    expect(greetingTexts('small_talk')).toContain(greetingAnswer('I wanna talk'));
    expect(greetingTexts('welcome_back')).toContain(greetingAnswer("I'm back"));
  });

  it('answers slightly misspelled greetings politely', () => {
    for (const phrase of ['hii', 'helo', 'heyyyya', 'gud morning', 'how r u']) {
      expect(greetingAnswer(phrase)).toBeTruthy();
    }
    expect(greetingTexts('how_are_you')).toContain(greetingAnswer('how r u'));
  });

  it('learns from the next turn instead of repeating a wording forever', () => {
    const reply = greetingAnswer('hi') as string;
    const responseId = findGreetingResponseId(reply) as string;
    const before = greetingScore(responseId);

    expect(recordGreetingOutcome(reply, 'what is federalism')).toBe(true);
    const rewarded = greetingScore(responseId);
    expect(rewarded).toBeGreaterThan(before);

    expect(recordGreetingOutcome(reply, 'hi again')).toBe(true);
    expect(greetingScore(responseId)).toBeLessThan(rewarded);

    const acknowledged = greetingScore(responseId);
    expect(recordGreetingOutcome(reply, 'thanks')).toBe(true);
    expect(greetingScore(responseId)).toBe(acknowledged);
  });

  it('does not swallow a real question after a greeting', () => {
    expect(greetingAnswer('hi what is federalism')).toBeNull();
    expect(greetingAnswer('hey book this plan')).toBeNull();
  });
});
