import { describe, expect, it, beforeEach } from 'vitest';
import {
  DEFAULT_VOICE_PERSONA_ID,
  getVoicePersona,
  readVoicePersonaId,
  saveVoicePersonaId,
  VOICE_PERSONAS,
  VOICE_PERSONA_STORAGE_KEY,
  voiceIntroduction,
} from './voicePersonas';

describe('voice personas', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('provides 16 distinct regional personas with both girl and boy voices', () => {
    expect(VOICE_PERSONAS).toHaveLength(16);
    expect(new Set(VOICE_PERSONAS.map((persona) => persona.id)).size).toBe(16);
    expect(new Set(VOICE_PERSONAS.map((persona) => persona.name)).size).toBe(16);

    const girls = VOICE_PERSONAS.filter((persona) => persona.gender === 'girl');
    const boys = VOICE_PERSONAS.filter((persona) => persona.gender === 'boy');
    expect(girls).toHaveLength(8);
    expect(boys).toHaveLength(8);

    const continents = [...new Set(VOICE_PERSONAS.map((persona) => persona.continent))].sort();
    expect(continents).toEqual(
      ['Africa', 'Asia', 'Europe', 'North America', 'Oceania', 'South America'].sort()
    );
  });

  it('gives every persona a distinct offline accent and gendered robot prosody', () => {
    const validAccents = new Set([
      'en-029',
      'en-gb',
      'en-gb-scotland',
      'en-gb-x-gbclan',
      'en-gb-x-gbcwmd',
      'en-gb-x-rp',
      'en-us',
      'en-us-nyc',
    ]);

    for (const persona of VOICE_PERSONAS) {
      expect(validAccents.has(persona.accentVoice)).toBe(true);
      expect(persona.robotPitch).toBeGreaterThan(25);
      expect(persona.robotPitch).toBeLessThan(65);
      expect(persona.robotRange).toBeGreaterThan(0);
      expect(persona.robotRate).toBeGreaterThan(100);
    }

    const girlPitches = VOICE_PERSONAS.filter((persona) => persona.gender === 'girl').map(
      (persona) => persona.robotPitch
    );
    const boyPitches = VOICE_PERSONAS.filter((persona) => persona.gender === 'boy').map(
      (persona) => persona.robotPitch
    );
    expect(Math.min(...girlPitches)).toBeGreaterThan(Math.max(...boyPitches));
    expect(new Set(VOICE_PERSONAS.map((persona) => persona.accentVoice)).size).toBeGreaterThanOrEqual(6);
  });

  it('introduces the assistant conversationally without speaking its region', () => {
    const persona = getVoicePersona('amara');
    expect(voiceIntroduction(persona)).toBe(
      "Hi, I'm Amara. How are you? I'm here to chat, and I will book a task for you whenever you're ready."
    );

    const kenji = getVoicePersona('kenji');
    const introduction = voiceIntroduction(kenji);
    expect(introduction).toContain("I'm Kenji");
    expect(introduction).toContain('How are you?');
    expect(introduction).toContain('I will book a task');
    expect(introduction).not.toContain(kenji.region);
    expect(introduction).not.toContain(kenji.continent);
    expect(introduction.toLowerCase()).not.toMatch(/\bgirl|boy|female|male\b/);
  });

  it('falls back to the default persona for unknown ids and remembers valid ones', () => {
    expect(getVoicePersona('not-a-persona').id).toBe(DEFAULT_VOICE_PERSONA_ID);
    expect(readVoicePersonaId()).toBe(DEFAULT_VOICE_PERSONA_ID);

    expect(saveVoicePersonaId('talia')).toBe('talia');
    expect(localStorage.getItem(VOICE_PERSONA_STORAGE_KEY)).toBe('talia');
    expect(readVoicePersonaId()).toBe('talia');

    localStorage.setItem(VOICE_PERSONA_STORAGE_KEY, 'not-a-persona');
    expect(readVoicePersonaId()).toBe(DEFAULT_VOICE_PERSONA_ID);
  });
});
