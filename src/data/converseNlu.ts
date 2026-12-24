export type ConverseIntent =
  | 'safety'
  | 'greeting'
  | 'how_are_you'
  | 'identity'
  | 'thanks'
  | 'goodbye'
  | 'confirm'
  | 'decline'
  | 'choose_option'
  | 'book_all'
  | 'book_index'
  | 'edit_index'
  | 'complete_task'
  | 'reschedule_task'
  | 'delete_task'
  | 'postpone_or_avoid'
  | 'pace_check'
  | 'what_now'
  | 'list_tasks'
  | 'date_query'
  | 'cancel_occurrence'
  | 'missed_task'
  | 'habit_check'
  | 'stats_check'
  | 'start_timer'
  | 'modify_pending'
  | 'doc_question'
  | 'book_task'
  | 'unknown';

export type RecurrencePattern =
  | 'daily'
  | 'weekdays'
  | 'weekends'
  | 'weekly'
  | 'biweekly'
  | 'monthly';

export type TaskPriorityLevel = 'high' | 'medium' | 'low';
export type EnergyLevel = 'low' | 'medium' | 'high';
export type CancelScope = 'single' | 'series' | 'unspecified';

export interface TimeWindow {
  startMinutes: number;
  endMinutes: number;
  startLabel: string;
  endLabel: string;
}

export interface ParsedSlots {
  title?: string;
  date?: string;
  dateLabel?: string;
  startTime?: string;
  startMinutes?: number;
  deadlineTime?: string;
  deadlineMinutes?: number;
  durationMinutes?: number;
  prepMinutes?: number;
  travelMinutes?: number;
  freeWindows: TimeWindow[];
  recurrence?: RecurrencePattern;
  recurrenceLabel?: string;
  priority?: TaskPriorityLevel;
  isUrgent: boolean;
  isFlexible: boolean;
  cancelScope: CancelScope;
  energy?: EnergyLevel;
  place?: string;
  progressPercent?: number;
  spentMinutes?: number;
  actualMinutes?: number;
  attemptsCompleted?: number;
  attemptsTotal?: number;
  optionIndex?: number;
  optionHint?: 'earlier' | 'later';
  targetIndex?: number;
  preferredTime?: string;
  listScope?: 'active' | 'completed' | 'all';
  invalidDateRaw?: string;
  invalidTimeRaw?: string;
}

export interface ParsedMessage {
  raw: string;
  normalized: string;
  intent: ConverseIntent;
  addressedName?: 'aarav' | 'ananya' | 'converse';
  hasExplicitBookingVerb: boolean;
  isTimeOnlyChange: boolean;
  isDateOnlyChange: boolean;
  isPriorityChange: boolean;
  isTitleChange: boolean;
  isTaskRelated: boolean;
  isStressedOrTired: boolean;
  slots: ParsedSlots;
}

const MONTH_INDEX: Record<string, number> = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

const WEEKDAY_INDEX: Record<string, number> = {
  sunday: 0, sun: 0,
  monday: 1, mon: 1,
  tuesday: 2, tues: 2, tue: 2,
  wednesday: 3, wed: 3,
  thursday: 4, thurs: 4, thur: 4, thu: 4,
  friday: 5, fri: 5,
  saturday: 6, sat: 6,
};

const WORD_NUMBERS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18,
  nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60,
};

const TYPO_FIXES: Record<string, string> = {
  tommorow: 'tomorrow',
  tomorow: 'tomorrow',
  tommorrow: 'tomorrow',
  tmrw: 'tomorrow',
  tmr: 'tomorrow',
  yestrday: 'yesterday',
  yesterdy: 'yesterday',
  calender: 'calendar',
  shedule: 'schedule',
  schdule: 'schedule',
  reminde: 'remind',
  remider: 'reminder',
  meetng: 'meeting',
  urgnt: 'urgent',
  importnt: 'important',
  apointment: 'appointment',
  wednsday: 'wednesday',
  thursay: 'thursday',
  tuesay: 'tuesday',
  satruday: 'saturday',
  feburary: 'february',
  januray: 'january',
  mintues: 'minutes',
  minuts: 'minutes',
  pls: 'please',
  plz: 'please',
};

const MONTH_NAME =
  '(?:jan(?:uary)?\\.?|feb(?:ruary)?\\.?|mar(?:ch)?\\.?|apr(?:il)?\\.?|may\\.?|jun(?:e)?\\.?|jul(?:y)?\\.?|aug(?:ust)?\\.?|sep(?:t(?:ember)?)?\\.?|oct(?:ober)?\\.?|nov(?:ember)?\\.?|dec(?:ember)?)';
const WEEKDAY_NAME =
  '(?:sunday|sun|monday|mon|tuesday|tues|tue|wednesday|wed|thursday|thurs|thur|thu|friday|fri|saturday|sat)';
const NUM_WORD =
  '\\d{1,3}|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty';
const HOUR_WORD =
  '\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve';
const DAYPART_WORD = 'morning|afternoon|evening|night';
const ACTIVITY_NOUN =
  'walk|run|jog|workout|yoga|exercise|class|session|meeting|call|shift|routine|practice|study|swim|cycle|meditation|commute|tea|coffee|reading|standup|sync|review|journal|out|outing|dinner|lunch|breakfast|movie|party|drive|trip|plan|hangout|stay';
const MERIDIEM_WORD = `a\\.?m\\.?|p\\.?m\\.?|${DAYPART_WORD}`;

const SAFETY_RE =
  /\b(?:hurt myself|kill myself|end my life|suicid\w*|self[\s-]?harm|in danger|emergency right now|heart attack|can'?t breathe|chest pain|bleeding badly|overdose)\b/i;

const HOW_ARE_YOU_RE =
  /\b(?:how are you(?: doing)?|how'?s it going|how do you do|how are things|you doing okay|hope you'?re well|what'?s up)\b/i;

const IDENTITY_RE =
  /\b(?:who are you|what is your name|what'?s your name|tell me about yourself|who am i talking to|are you (?:a |an )?(?:bot|ai|assistant|person|human|real)|what can you do|how can you help)\b/i;

const GREETING_RE =
  /^(?:hey+|hi+|hello+|hlo|yo|greetings|good\s+(?:morning|afternoon|evening|day)|howdy)(?:\s+(?:there|aarav|ananya|converse|friend))?[!.,?\s]*$/i;

const THANKS_RE =
  /\b(?:thank(?:s|\s+you)(?:\s+(?:so much|a lot|very much))?|appreciate it|that helps|helpful)\b/i;

const GOODBYE_RE =
  /^(?:bye+|goodbye|see you(?: later| soon)?|talk (?:to you )?later|have a (?:good|great|nice) (?:day|evening|night)|take care|good night|goodnight)(?:[,!\s]+(?:talk (?:to you )?later|see you(?: later| soon)?|take care|aarav|ananya|converse))*[!.,?\s]*$/i;

const YES_RE =
  /^(?:yes|yeah|yep|yup|sure|confirm|ok(?:ay)?|book it|do it|save it|add it|go ahead|please do|sounds good|that works|correct|right|absolutely|perfect|y)(?:[,!\s]+(?:save it|book it|add it|do it|please))?[!.,\s]*$/i;

const NO_RE =
  /^(?:no|nope|cancel|stop|dont|don'?t|never mind|nevermind|nah|skip|forget it|drop it|not now|leave it|n)[!.,\s]*$/i;

const BOOKING_VERB_RE =
  /\b(?:set up|set (?:a |an )?(?:reminder|alarm)|make (?:a |an )?(?:task|booking|reminder|note|plan)|add (?:it |this )?to (?:my )?(?:to-?do|calendar|tasks?|list)|put (?:it |this )?(?:on|in) (?:my )?(?:calendar|to-?do|list)|note it|reserve|block(?: out)?|remind me|ping me|book(?:ing)?|schedul\w*|arrange|organi[sz]e|lock in|jot down|note down|write down|remember to|don'?t forget|don'?t let me forget|add|create)\b|\b(?:put|add|block)\b[^.!?]{0,45}\bon\s+(?:my\s+)?calendar\b/i;

const NATURAL_TASK_RE =
  /\b(?:i\s+need\s+to|i\s+have\s+to|i\s+must|i\s+should|i'?d\s+like\s+to|i\s+want(?:ed)?\s+to|i\s+want\s+you\s+to|gotta|need\s+to|have\s+to|ought\s+to|supposed\s+to|make\s+sure\s+(?:i|to)|please\s+add|kindly)\b/i;

const QUERY_WORDS_RE =
  /\b(?:show|list|what|which|how\s+many|count|total|summary|summarize|do\s+i\s+have|any\s+tasks?|am\s+i\s+having|tasks?\s+(?:for|on|in|from|this|next|last|tomorrow|today|yesterday))\b/i;

const URGENT_RE =
  /\b(?:(?:it\s+is\s+)?(?:really|very|super)\s+urgent|urgent|asap|critical|(?:really|very)\s+important|high\s+priority|priority\s*(?:is|to|as|:)?\s*high|immediately|right\s+away|top\s+priority)\b/i;
const MEDIUM_PRIORITY_RE =
  /\b(?:medium\s+priority|priority\s*(?:is|to|as|:)?\s*medium|normal\s+priority|priority\s*(?:is|to|as|:)?\s*normal)\b/i;
const FLEXIBLE_RE =
  /\b(?:flexible|no\s+rush|whenever|anytime|any\s+time|low\s+priority|priority\s*(?:is|to|as|:)?\s*low|not\s+urgent)\b/i;
const STRESSED_RE =
  /\b(?:tired|exhausted|stressed|overwhelmed|burn(?:ed|t)\s*out|low\s+energy|sleepy|drained|anxious|behind\s+on\s+everything)\b/i;

const NAMED_TITLE_RE =
  /\b(?:with\s+(?:(?:the|a|an)\s+)?(?:(?:topic|task)\s+)?(?:name|title)(?:\s+(?:of|as|is))?|(?:topic|task)\s+(?:name|title)\s*(?:is|as|of|:)|name\s+(?:it|this|the\s+task)(?:\s+as)?|call\s+(?:it|this|the\s+task)(?:\s+as)?|called|named|titled|title(?:\s+(?:is|as|of))?|label(?:l?ed)?(?:\s+as)?|subject)\s*:?\s*(.+)$/i;

const TASK_SIGNAL_WORDS = [
  'task', 'tasks', 'todo', 'to-do', 'book', 'booking', 'schedule', 'plan', 'remind',
  'reminder', 'deadline', 'due', 'meeting', 'appointment', 'follow up', 'follow-up',
  'today', 'tonight', 'tomorrow', 'yesterday', 'upcoming', 'overdue', 'complete',
  'completed', 'finished', 'pending', 'assign', 'calendar', 'week', 'weekend', 'month',
  'year', 'back', 'ago', 'minute', 'minutes', 'min', 'mins', 'hour', 'hours', 'free',
  'busy', 'timer', 'focus', 'done', 'postpone', 'move', 'reschedule', 'cancel', 'delete',
  'remove', 'repeat', 'daily', 'weekly', 'monthly', 'priority', 'urgent', 'missed', 'habit',
  'attempts', 'add', 'create',
  'january', 'february', 'march', 'april', 'june', 'july', 'august', 'september', 'october', 'november', 'december',
  'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec',
];

export function normalizeSpace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

export function normalizeEnglish(text: string): string {
  const cleaned = normalizeSpace(text).replace(/[’‘]/g, "'");
  return cleaned
    .split(' ')
    .map((word) => {
      const stripped = word.toLowerCase().replace(/[^a-z']/g, '');
      const replacement = TYPO_FIXES[stripped];
      if (!replacement) return word;
      return word.toLowerCase().replace(stripped, replacement);
    })
    .join(' ');
}

export function toIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  dt.setDate(dt.getDate() + days);
  return toIsoDate(dt);
}

export function minutesToTime(totalMinutes: number): string {
  const clamped = ((totalMinutes % 1440) + 1440) % 1440;
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function toNumber(raw?: string): number | undefined {
  if (!raw) return undefined;
  const key = raw.toLowerCase().replace(/\.$/, '');
  if (key in WORD_NUMBERS) return WORD_NUMBERS[key];
  const parsed = Number(key);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

function parseMeridiem(raw?: string): 'am' | 'pm' | undefined {
  if (!raw) return undefined;
  const v = raw.replace(/\./g, '').toLowerCase();
  if (v === 'am' || v === 'morning') return 'am';
  if (v === 'pm' || v === 'afternoon' || v === 'evening' || v === 'night') return 'pm';
  return undefined;
}

function normalizeHour(hour: number, meridiem?: 'am' | 'pm'): number | undefined {
  if (!Number.isFinite(hour) || hour < 0 || hour > 23) return undefined;
  let h = hour;
  if (meridiem === 'pm' && h < 12) h += 12;
  if (meridiem === 'am' && h === 12) h = 0;
  return h <= 23 ? h : undefined;
}

function inferDaypartHint(text: string): 'am' | 'pm' | undefined {
  const stripped = text.replace(NAMED_TITLE_RE, ' ').toLowerCase();
  if (/\b(?:afternoon|evening|night|tonight)\b/.test(stripped)) return 'pm';
  if (/\bmorning\b/.test(stripped)) return 'am';
  return undefined;
}

export function parseTimeToken(raw: string, contextHint?: 'am' | 'pm'): string | undefined {
  const text = raw.trim();
  const relPhrase = text.match(
    new RegExp(`^(half\\s+past|quarter\\s+past|quarter\\s+to)\\s+(${HOUR_WORD})(?:\\s+(?:in\\s+the\\s+)?(${MERIDIEM_WORD}))?$`, 'i'),
  );
  if (relPhrase) {
    const phrase = relPhrase[1].toLowerCase().replace(/\s+/g, ' ');
    const num = toNumber(relPhrase[2]);
    const meridiem = parseMeridiem(relPhrase[3]) ?? contextHint;
    const h = num === undefined ? undefined : normalizeHour(num, meridiem);
    if (h === undefined) return undefined;
    const min = phrase === 'half past' ? 30 : phrase === 'quarter to' ? 45 : 15;
    const adj = phrase === 'quarter to' ? (h + 23) % 24 : h;
    return minutesToTime(adj * 60 + min);
  }

  const mer = text.match(new RegExp(`^(${HOUR_WORD})(?:[:.\\s]+([0-5]\\d))?\\s*(${MERIDIEM_WORD})$`, 'i'));
  if (mer) {
    const num = toNumber(mer[1]);
    const h = num === undefined ? undefined : normalizeHour(num, parseMeridiem(mer[3]));
    if (h === undefined) return undefined;
    const min = mer[2] ? Number(mer[2]) : 0;
    return minutesToTime(h * 60 + min);
  }

  const hhmm = text.match(/^([01]?\d|2[0-3])[:.]([0-5]\d)$/);
  if (hhmm) {
    const num = Number(hhmm[1]);
    const h = contextHint && num <= 12 ? normalizeHour(num, contextHint) : num;
    if (h === undefined) return undefined;
    return minutesToTime(h * 60 + Number(hhmm[2]));
  }

  const oclock = text.match(new RegExp(`^(${HOUR_WORD})\\s*o[\\s']?clock(?:\\s*(${MERIDIEM_WORD}))?$`, 'i'));
  if (oclock) {
    const num = toNumber(oclock[1]);
    const h = num === undefined ? undefined : normalizeHour(num, parseMeridiem(oclock[2]) ?? contextHint);
    if (h === undefined) return undefined;
    return minutesToTime(h * 60);
  }

  const bareHour = text.match(new RegExp(`^(${HOUR_WORD})$`, 'i'));
  if (bareHour) {
    const num = toNumber(bareHour[1]);
    const h = num === undefined ? undefined : normalizeHour(num, contextHint);
    if (h === undefined) return undefined;
    return minutesToTime(h * 60);
  }

  return undefined;
}

export function parseDateFromEnglish(
  text: string,
  todayStr: string,
): { date?: string; label?: string; invalidRaw?: string } | undefined {
  const lower = text.toLowerCase();

  if (/\b(?:the\s+)?day\s+after\s+tomorrow\b/.test(lower)) {
    return { date: addDaysIso(todayStr, 2), label: 'day after tomorrow' };
  }
  if (/\btomorrow\b/.test(lower)) {
    return { date: addDaysIso(todayStr, 1), label: 'tomorrow' };
  }
  if (/\b(?:today|tonight|this\s+(?:morning|afternoon|evening|night))\b/.test(lower)) {
    return { date: todayStr, label: 'today' };
  }
  if (/\b(?:this|coming)\s+weekend\b/.test(lower)) {
    const [y, m, d] = todayStr.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    let diff = (6 - dt.getDay() + 7) % 7;
    if (diff === 0) diff = 7;
    return { date: addDaysIso(todayStr, diff), label: 'this weekend' };
  }
  if (/\b(?:next\s+week|a\s+week\s+from\s+now)\b/.test(lower)) {
    const [y, m, d] = todayStr.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    const diffToMonday = dt.getDay() === 0 ? 1 : 8 - dt.getDay();
    return { date: addDaysIso(todayStr, diffToMonday), label: 'next week' };
  }

  const relDays = lower.match(
    new RegExp(`\\b(?:in|after)\\s+(${NUM_WORD})\\s+(days?|weeks?)(?:\\s+(?:from\\s+now|later))?\\b|\\b(${NUM_WORD})\\s+(days?|weeks?)\\s+(?:from\\s+now|later)\\b`),
  );
  if (relDays) {
    const n = toNumber(relDays[1] || relDays[3]);
    const unit = (relDays[2] || relDays[4] || '').toLowerCase();
    if (n !== undefined) {
      const days = unit.startsWith('week') ? n * 7 : n;
      return { date: addDaysIso(todayStr, days), label: `in ${n} ${unit}` };
    }
  }

  const iso = text.match(/\b(20\d{2})[/\-.](\d{1,2})[/\-.](\d{1,2})\b/);
  if (iso) {
    const y = Number(iso[1]);
    const m = Number(iso[2]);
    const d = Number(iso[3]);
    const dt = new Date(y, m - 1, d);
    if (!Number.isNaN(dt.getTime()) && dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d) {
      return { date: toIsoDate(dt) };
    }
    return { invalidRaw: iso[0] };
  }

  const slash = text.match(/\b(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2}|20\d{2})\b/);
  if (slash) {
    const a = Number(slash[1]);
    const b = Number(slash[2]);
    const y = slash[3].length === 2 ? 2000 + Number(slash[3]) : Number(slash[3]);
    const mm = a > 12 ? b : a;
    const dd = a > 12 ? a : b;
    const dt = new Date(y, mm - 1, dd);
    if (!Number.isNaN(dt.getTime()) && dt.getFullYear() === y && dt.getMonth() === mm - 1 && dt.getDate() === dd) {
      return { date: toIsoDate(dt) };
    }
    return { invalidRaw: slash[0] };
  }

  // Check day-first first (e.g. "31st February 2027") and validate strictly so invalid dates never fall through.
  const dayFirst = text.match(
    new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH_NAME})\\.?\\s*(20\\d{2})?(?![a-z0-9])`, 'i'),
  );
  if (dayFirst) {
    const day = Number(dayFirst[1]);
    const month = MONTH_INDEX[dayFirst[2].toLowerCase().replace(/\.$/, '')];
    const year = dayFirst[3] ? Number(dayFirst[3]) : Number(todayStr.slice(0, 4));
    const dt = new Date(year, month, day);
    if (!Number.isNaN(dt.getTime()) && dt.getFullYear() === year && dt.getMonth() === month && dt.getDate() === day) {
      return { date: toIsoDate(dt) };
    }
    return { invalidRaw: dayFirst[0].trim() };
  }

  // Note: require (?!\d) after the day digits so "February 2027" NEVER matches "February 20"!
  const monthFirst = text.match(
    new RegExp(`\\b(${MONTH_NAME})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?!\\d)(?:,?\\s*(20\\d{2}))?(?![a-z0-9])`, 'i'),
  );
  if (monthFirst) {
    const month = MONTH_INDEX[monthFirst[1].toLowerCase().replace(/\.$/, '')];
    const day = Number(monthFirst[2]);
    const year = monthFirst[3] ? Number(monthFirst[3]) : Number(todayStr.slice(0, 4));
    const dt = new Date(year, month, day);
    if (!Number.isNaN(dt.getTime()) && dt.getFullYear() === year && dt.getMonth() === month && dt.getDate() === day) {
      return { date: toIsoDate(dt) };
    }
    return { invalidRaw: monthFirst[0].trim() };
  }

  const weekday = lower.match(new RegExp(`\\b(?:(next|this|coming|every(?:\\s+other)?)\\s+)?(${WEEKDAY_NAME})\\b`, 'i'));
  if (weekday) {
    const [y, m, d] = todayStr.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    const target = WEEKDAY_INDEX[weekday[2].toLowerCase()];
    let diff = (target - dt.getDay() + 7) % 7;
    if (diff === 0 && weekday[1]?.toLowerCase() !== 'this') diff = 7;
    return { date: addDaysIso(todayStr, diff) };
  }

  return undefined;
}

export function parseTimeFromEnglish(
  text: string,
  allowDaypart = false,
): { time?: string; invalidRaw?: string } {
  const hint = inferDaypartHint(text);

  // Guard against clearly invalid 24-hour clock times like "25:00" or "14:99".
  const invalidClock = text.match(/\b(2[4-9]|[3-9]\d):([0-5]\d)\b|\b([01]?\d|2[0-3]):([6-9]\d)\b/);
  if (invalidClock) {
    return { invalidRaw: invalidClock[0] };
  }

  const relPhrase = text.match(
    new RegExp(`\\b(half\\s+past|quarter\\s+past|quarter\\s+to)\\s+(${HOUR_WORD})(?:\\s*(?:in\\s+the\\s+)?(${MERIDIEM_WORD}))?\\b`, 'i'),
  );
  if (relPhrase) return { time: parseTimeToken(relPhrase[0], hint) };

  const withMeridiem = text.match(
    new RegExp(`\\b(${HOUR_WORD})(?:[:.\\s]+([0-5]\\d))?\\s*(a\\.?m\\.?|p\\.?m\\.?)\\b`, 'i'),
  );
  if (withMeridiem) return { time: parseTimeToken(withMeridiem[0], hint) };

  const withColon = text.match(/\b([01]?\d|2[0-3])[:.]([0-5]\d)\b/);
  if (withColon) return { time: parseTimeToken(withColon[0], hint) };

  const withOclock = text.match(
    new RegExp(`\\b(${HOUR_WORD})\\s*o[\\s']?clock(?:\\s*(${MERIDIEM_WORD}))?\\b`, 'i'),
  );
  if (withOclock) return { time: parseTimeToken(withOclock[0], hint) };

  const prepHour = text.match(
    new RegExp(`\\b(?:at|by|around|from|for)\\s+(${HOUR_WORD})(?:[:.]([0-5]\\d))?(?:\\s*(?:in\\s+the\\s+|this\\s+)?(${DAYPART_WORD}))?\\b`, 'i'),
  );
  if (prepHour) {
    const rawHour = prepHour[2] ? `${prepHour[1]}:${prepHour[2]}` : prepHour[1];
    const localHint = parseMeridiem(prepHour[3]) ?? hint;
    const after = text.slice((prepHour.index ?? 0) + prepHour[0].length).toLowerCase();
    if (!/^\s*(?:min|mins|minute|minutes|hr|hrs|hour|hours|day|days|week|weeks|percent|%|\$)/.test(after)) {
      const parsed = parseTimeToken(rawHour, localHint);
      if (parsed) return { time: parsed };
    }
  }

  if (allowDaypart) {
    // Preserve compound activity names like "morning walk" or "evening run".
    const masked = text.toLowerCase().replace(
      new RegExp(`\\b(${DAYPART_WORD})\\b(?=\\s+(?:${ACTIVITY_NOUN})\\b)`, 'gi'),
      ' ',
    );
    if (/\b(?:noon|midday)\b/.test(masked)) return { time: '12:00' };
    if (/\bmidnight\b/.test(masked)) return { time: '00:00' };
    if (/\bmorning\b/.test(masked)) return { time: '09:00' };
    if (/\bafternoon\b/.test(masked)) return { time: '15:00' };
    if (/\b(?:evening|tonight)\b/.test(masked)) return { time: '18:00' };
    if (/\bnight\b/.test(masked)) return { time: '21:00' };
  }

  return {};
}

function parseMinutesExpression(text: string): number | undefined {
  if (/\bhalf\s+(?:an\s+)?hour\b/i.test(text)) return 30;
  if (/\bquarter\s+(?:of\s+an\s+)?hour\b/i.test(text)) return 15;
  if (/\ban\s+hour\s+and\s+(?:a\s+)?half\b/i.test(text)) return 90;

  const combo = text.match(/\b(\d+)\s*(?:h|hr|hrs|hour|hours)\s*(?:and\s*)?(\d{1,2})\s*(?:min|mins|minute|minutes|m)\b/i);
  if (combo) return Number(combo[1]) * 60 + Number(combo[2]);

  // Require full minute unit words (or digit+m) so "10 am" never matches word "a" + "m" as 1 min!
  const hours = text.match(new RegExp(`\\b(${NUM_WORD})\\s*(?:hr|hrs|hour|hours)\\b|\\b(\\d{1,2})h\\b`, 'i'));
  const mins = text.match(new RegExp(`\\b(${NUM_WORD})\\s*(?:min|mins|minute|minutes)\\b|\\b(\\d{1,3})m\\b`, 'i'));

  const hVal = hours ? toNumber(hours[1] || hours[2]) : undefined;
  const mVal = mins ? toNumber(mins[1] || mins[2]) : undefined;

  if (hVal !== undefined && mVal !== undefined) return hVal * 60 + mVal;
  if (hVal !== undefined) return hVal * 60;
  if (mVal !== undefined) return mVal;
  return undefined;
}

function extractDurationPrepTravel(text: string): {
  durationMinutes?: number;
  prepMinutes?: number;
  travelMinutes?: number;
  spentMinutes?: number;
  actualMinutes?: number;
  relativeInMinutes?: number;
} {
  let durationMinutes: number | undefined;
  let prepMinutes: number | undefined;
  let travelMinutes: number | undefined;
  let spentMinutes: number | undefined;
  let actualMinutes: number | undefined;
  let relativeInMinutes: number | undefined;

  // "remind me in 30 minutes to stretch"
  const relInMatch = text.match(
    new RegExp(`\\bin\\s+(${NUM_WORD})\\s*(min|mins|minute|minutes|hr|hrs|hour|hours)\\b|\\bin\\s+(half\\s+(?:an\\s+)?hour)\\b`, 'i'),
  );
  if (relInMatch) {
    relativeInMinutes = parseMinutesExpression(relInMatch[3] || `${relInMatch[1]} ${relInMatch[2]}`);
  }

  const prepMatch = text.match(
    /\b(?:need|needs|allow|reserve|with)?\s*(\d{1,3}\s*(?:min|mins|minute|minutes|hr|hrs|hour|hours)|half\s+(?:an\s+)?hour)\s+(?:to\s+(?:gather|prepare|prep|get\s+ready|set\s+up)|of\s+prep|prep(?:aration)?)\b/i,
  );
  if (prepMatch) prepMinutes = parseMinutesExpression(prepMatch[1]);

  const travelMatch = text.match(
    /\b(\d{1,3}\s*(?:min|mins|minute|minutes|hr|hrs|hour|hours)|half\s+(?:an\s+)?hour)\s+(?:to\s+(?:reach|travel|commute|get\s+there|drive|walk)|of\s+travel|travel(?:\s+time)?|commute)\b/i,
  );
  if (travelMatch) travelMinutes = parseMinutesExpression(travelMatch[1]);

  const spentMatch = text.match(
    /\b(?:spent|worked(?:\s+for)?)\s+(\d{1,3}\s*(?:min|mins|minute|minutes|hr|hrs|hour|hours)|half\s+(?:an\s+)?hour)\b|\b(\d{1,3}\s*(?:min|mins|minute|minutes))\s+(?:spent|so\s+far)\b/i,
  );
  if (spentMatch) spentMinutes = parseMinutesExpression(spentMatch[1] || spentMatch[2]);

  const actualMatch = text.match(
    /\b(?:finished|completed|took\s+me)\s+(?:it\s+)?in\s+(\d{1,3}\s*(?:min|mins|minute|minutes|hr|hrs|hour|hours)|half\s+(?:an\s+)?hour)\b/i,
  );
  if (actualMatch) actualMinutes = parseMinutesExpression(actualMatch[1]);

  const estMatch = text.match(
    new RegExp(
      `\\b(?:takes?|lasts?|needs?|estimate(?:d)?(?:\\s+at)?|for|reserve|block|free\\s+(?:for)?|have)\\s+(?:a\\s+|an\\s+|quick\\s+)*((?:${NUM_WORD})\\s*(?:hr|hrs|hour|hours)(?:\\s+(?:and\\s+)?\\d{1,2}\\s*(?:min|mins|minute|minutes))?|(?:${NUM_WORD})\\s*(?:min|mins|minute|minutes)|half\\s+(?:an\\s+)?hour|an\\s+hour\\s+and\\s+(?:a\\s+)?half)\\b`,
      'i',
    ),
  );
  if (estMatch) {
    const candidate = parseMinutesExpression(estMatch[1]);
    if (
      candidate !== undefined &&
      candidate !== prepMinutes &&
      candidate !== travelMinutes &&
      candidate !== spentMinutes &&
      candidate !== actualMinutes &&
      candidate !== relativeInMinutes
    ) {
      durationMinutes = candidate;
    }
  }

  if (
    durationMinutes === undefined &&
    !prepMinutes &&
    !travelMinutes &&
    !spentMinutes &&
    !actualMinutes &&
    !relativeInMinutes
  ) {
    const fallback = parseMinutesExpression(text);
    if (fallback !== undefined && fallback >= 2 && fallback <= 480) {
      durationMinutes = fallback;
    }
  }

  return { durationMinutes, prepMinutes, travelMinutes, spentMinutes, actualMinutes, relativeInMinutes };
}

function extractFreeWindows(text: string): TimeWindow[] {
  // Mask out full dates so "2027-01-10" never looks like a "01 to 10" time range!
  const masked = text
    .replace(/\b20\d{2}[/\-.]\d{1,2}[/\-.]\d{1,2}\b/g, ' ')
    .replace(/\b\d{1,2}[/\-.]\d{1,2}[/\-.](?:\d{2}|20\d{2})\b/g, ' ');
  const hint = inferDaypartHint(masked);
  const pattern =
    /\b([01]?\d|2[0-3])(?:[:.]([0-5]\d))?\s*(a\.?m\.?|p\.?m\.?)?\s*(?:to|-|–|until|till)\s*([01]?\d|2[0-3])(?:[:.]([0-5]\d))?\s*(a\.?m\.?|p\.?m\.?)?\b/gi;
  const windows: TimeWindow[] = [];
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(masked)) !== null) {
    const startRaw = `${match[1]}${match[2] ? `:${match[2]}` : ''}${match[3] ? ` ${match[3]}` : ''}`;
    const endRaw = `${match[4]}${match[5] ? `:${match[5]}` : ''}${match[6] ? ` ${match[6]}` : ''}`;
    const endMer = parseMeridiem(match[6]) ?? hint;
    const startMer = parseMeridiem(match[3]) ?? endMer;
    const startLabel = parseTimeToken(startRaw, startMer);
    const endLabel = parseTimeToken(endRaw, endMer);
    if (!startLabel || !endLabel) continue;
    const startMinutes = timeToMinutes(startLabel);
    let endMinutes = timeToMinutes(endLabel);
    if (endMinutes <= startMinutes && !match[6] && endMinutes + 720 > startMinutes) {
      endMinutes += 720;
    }
    if (endMinutes > startMinutes && endMinutes - startMinutes <= 720) {
      windows.push({
        startMinutes,
        endMinutes,
        startLabel: minutesToTime(startMinutes),
        endLabel: minutesToTime(endMinutes),
      });
    }
  }
  return windows;
}

function extractDeadlineTime(text: string): string | undefined {
  const match = text.match(
    /\b(?:by|before|deadline(?:\s+is)?|must\s+(?:be\s+)?finish(?:ed)?\s+by|due\s+by)\s+(?:(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday|today|tomorrow)\s+)?([01]?\d|2[0-3])(?:[:.]([0-5]\d))?(?:\s*(a\.?m\.?|p\.?m\.?))?\b/i,
  );
  if (!match) return undefined;
  const raw = `${match[1]}${match[2] ? `:${match[2]}` : ''}${match[3] ? ` ${match[3]}` : ''}`;
  return parseTimeToken(raw, parseMeridiem(match[3]) ?? inferDaypartHint(text));
}

function extractRecurrence(text: string): { pattern?: RecurrencePattern; label?: string } {
  const lower = text.toLowerCase();
  if (/\bevery\s+other\s+(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday|week)\b/.test(lower)) {
    const m = lower.match(/\bevery\s+other\s+(sunday|monday|tuesday|wednesday|thursday|friday|saturday|week)\b/);
    return { pattern: 'biweekly', label: m ? m[0] : 'every other week' };
  }
  if (/\b(?:every\s+day|daily)\b/.test(lower)) return { pattern: 'daily', label: 'every day' };
  if (/\b(?:on\s+weekdays|every\s+weekday|weekdays)\b/.test(lower)) return { pattern: 'weekdays', label: 'on weekdays' };
  if (/\b(?:on\s+weekends|every\s+weekend)\b/.test(lower)) return { pattern: 'weekends', label: 'on weekends' };
  if (/\b(?:every\s+(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)|weekly)\b/.test(lower)) {
    const m = lower.match(/\bevery\s+(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/);
    return { pattern: 'weekly', label: m ? m[0] : 'every week' };
  }
  if (/\b(?:every\s+month|monthly)\b/.test(lower)) return { pattern: 'monthly', label: 'every month' };
  return {};
}

function extractAttempts(text: string): { completed?: number; total?: number } {
  const ofMatch = text.match(/\b(\d+)\s+(?:out\s+of|of)\s+(\d+)\b/i);
  if (ofMatch && /\b(attempt|completed|finished|tries|times|done|guarantee)\b/i.test(text)) {
    return { completed: Number(ofMatch[1]), total: Number(ofMatch[2]) };
  }
  const compMatch = text.match(/\bcompleted\s+(\d+)\b/i);
  const attMatch = text.match(/\b(\d+)\s+(?:recorded\s+)?attempts?\b/i);
  if (compMatch && attMatch) {
    return { completed: Number(compMatch[1]), total: Number(attMatch[1]) };
  }
  return {};
}

function extractEnergyAndPlace(text: string): { energy?: EnergyLevel; place?: string } {
  const lower = text.toLowerCase();
  let energy: EnergyLevel | undefined;
  if (/\b(?:low\s+energy|tired|exhausted|drained|sleepy)\b/.test(lower)) energy = 'low';
  else if (/\b(?:high\s+energy|energized|fresh|focused)\b/.test(lower)) energy = 'high';
  else if (/\b(?:medium\s+energy|okay\s+energy)\b/.test(lower)) energy = 'medium';

  let place: string | undefined;
  const placeMatch = lower.match(/\b(?:at|in)\s+(home|the\s+office|office|college|school|library|gym|the\s+bus|bus|train|cafe|outside)\b/);
  if (placeMatch) place = placeMatch[1].replace(/^the\s+/, '');
  return { energy, place };
}

function cleanTitlePhrase(raw: string, preserveDaypart = false, isExplicitName = false): string {
  let cleaned = normalizeSpace(raw);
  cleaned = cleaned.replace(/^(?:hey|hi|hello|ok|okay|please|kindly|thanks)\s+(?:aarav|ananya|converse)\b[\s,!.-]*/i, '');
  cleaned = cleaned.replace(/^(?:aarav|ananya|converse)\b[\s,!.-]*/i, '');
  cleaned = cleaned.replace(/\bput\b\s+([^.!?]{0,60}?)\s+on\s+(?:my\s+)?calendar\b/gi, '$1');
  cleaned = cleaned.replace(/^(?:please\s+|kindly\s+)?remind\s+me\s+(?:in\s+(?:\d{1,3}|a|an|half\s+an)\s+(?:min|mins|minute|minutes|hr|hrs|hour|hours)\s+)?(?:at\s+\S+\s+)?(?:to\s+)?/i, '');

  if (!isExplicitName) {
    // Also handle speech-to-text mishears right before a booking verb (e.g. "Hype book a task" for "Hi book a task").
    cleaned = cleaned.replace(
      /^(?:hype|high|aye|hy|hai|he|oh|ah|er|yeah|yep|alright|right)[\s,]+(?=(?:book|schedule|add|create|set|remind|plan|reserve|block)\b)/i,
      '',
    );

    for (let pass = 0; pass < 4; pass += 1) {
      cleaned = cleaned.replace(
        /^(?:(?:well|so|actually|basically|okay|ok|hey|hi|hello|please|kindly|thanks|um|uh|can\s+u|can\s+you|could\s+you|would\s+you|will\s+you|do\s+me\s+a\s+favo[u]?r)[\s,]+)+/i,
        '',
      );
      cleaned = cleaned.replace(
        /^(?:(?:can|could|would|will)\s+you(?:\s+please)?|you\s+(?:have|need)\s+to|i\s+just\s+want(?:ed)?\s+to|i\s+want(?:ed)?\s+you\s+to|i\s+would\s+like\s+you\s+to|i'?d\s+like\s+you\s+to|you\s+should|let'?s|lets|i\s+need(?:ed)?\s+to|i\s+have\s+to|i\s+want(?:ed)?\s+to|i'?d\s+like\s+to|i\s+must|i\s+gotta|gotta)\s+/i,
        '',
      );
      cleaned = cleaned.replace(
        /^(?:remind me to|remind me|ping me to|ping me|remember to|make sure to|make sure i|don'?t forget to|don'?t let me forget to|make a note to|note it[,:\s]+|make (?:a |an )?(?:task|reminder|booking) to|create (?:a |an )?(?:task|reminder) to|add (?:a |an )?(?:task|reminder) to|set (?:a |an )?(?:reminder|alarm) (?:to|for)|book a slot for|fix a meeting for|schedule a call for|set up|lock in|jot down|note down|write down|book|schedule|add|create|set|plan|reserve|block|arrange|organi[sz]e|log|fix|put|remind|start|done|finished|completed|tick\s+off|reschedule|delete|remove|move)\s+/i,
        '',
      );
    }

    // Require word boundary \b after (?:to|for|about) so "meeting tomorrow" NEVER becomes "morrow"!
    cleaned = cleaned.replace(/^(?:a|an|the)?\s*(?:new\s+)?(?:tasks?|bookings?|reminders?|meetings?|appointments?|events?)\b(?!\s+(?:with|about)\b)\s*[:\-]?\s*(?:(?:to|for|about)\b\s*)?/i, '');
  }
  cleaned = cleaned.replace(/^[:\-\s]+/, '');
  cleaned = cleaned.replace(/\b(?:a|an|the)\s+(?:new\s+)?(?:task|booking|reminder)\b\s*$/i, ' ');
  cleaned = cleaned.replace(/^(?:to|for|about)\b\s+/i, '');

  // Strip time ranges, dates, times, priority words, and duration phrases.
  cleaned = cleaned.replace(
    /\b(?:for\s+|from\s+)?[01]?\d(?::[0-5]\d)?\s*(?:a\.?m\.?|p\.?m\.?)?\s*(?:to|-|–|until|till)\s*[01]?\d(?::[0-5]\d)?\s*(?:a\.?m\.?|p\.?m\.?)?\b/gi,
    ' ',
  );
  cleaned = cleaned.replace(/\b(?:on\s+)?(?:the\s+)?day\s+after\s+tomorrow\b/gi, ' ');
  cleaned = cleaned.replace(/\b(?:on\s+|for\s+)?(?:today|tomorrow|tonight)\b/gi, ' ');
  if (!isExplicitName) {
    cleaned = cleaned.replace(
      /\b(?:every\s+(?:other\s+)?(?:day|week|weekday|weekend|month|sunday|monday|tuesday|wednesday|thursday|friday|saturday)|daily|weekly|monthly|on\s+weekdays|on\s+weekends)\b/gi,
      ' ',
    );
  }
  cleaned = cleaned.replace(/\b(?:next\s+week|(?:this|coming)\s+weekend|a\s+week\s+from\s+now)\b/gi, ' ');
  cleaned = cleaned.replace(new RegExp(`\\b(?:on\\s+|by\\s+)?(?:(?:next|this|coming)\\s+)?${WEEKDAY_NAME}\\b`, 'gi'), ' ');
  cleaned = cleaned.replace(
    new RegExp(`\\b(?:on\\s+)?(?:in|after)\\s+(?:${NUM_WORD})\\s+(?:min|mins|minute|minutes|hr|hrs|hour|hours|days?|weeks?)(?:\\s+(?:from\\s+now|later))?\\b`, 'gi'),
    ' ',
  );
  cleaned = cleaned.replace(
    new RegExp(`\\b(?:for\\s+|on\\s+)?(?:the\\s+)?\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_NAME}\\.?\\s*(?:20\\d{2})?(?![a-z0-9])`, 'gi'),
    ' ',
  );
  cleaned = cleaned.replace(
    new RegExp(`\\b(?:for\\s+|on\\s+)?(?:the\\s+)?${MONTH_NAME}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?!\\d)(?:,?\\s*20\\d{2})?(?![a-z0-9])`, 'gi'),
    ' ',
  );
  cleaned = cleaned.replace(/\b(?:on\s+)?\d{1,2}[/\-.]\d{1,2}[/\-.](?:\d{2}|20\d{2})\b/gi, ' ');
  cleaned = cleaned.replace(/\b(?:on\s+)?20\d{2}[/\-.]\d{1,2}[/\-.]\d{1,2}\b/gi, ' ');
  cleaned = cleaned.replace(
    new RegExp(`\\b(?:for\\s+|takes?\\s+|lasts?\\s+|needs?\\s+)?(?:${NUM_WORD})\\s*(?:min|mins|minute|minutes|hr|hrs|hour|hours)\\b`, 'gi'),
    ' ',
  );
  cleaned = cleaned.replace(/\b(?:by|before)\s+(?:end\s+of\s+day|eod|noon|midday|midnight)\b/gi, ' ');
  cleaned = cleaned.replace(/\b(?:at\s+)?(?:end\s+of\s+day|eod|noon|midday|midnight)\b/gi, ' ');
  cleaned = cleaned.replace(
    /\b(?:,?\s*it\s+is\s+(?:really|very|super)\s+(?:urgent|important)|(?:high|medium|low|normal)\s+priority|priority\s*(?:is|to|as|:)?\s*(?:high|medium|low|normal)|very\s+important|really\s+important|urgent|asap|soon|on\s+my\s+list)\b/gi,
    ' ',
  );
  cleaned = cleaned.replace(
    new RegExp(`\\b(?:at|by|around|from)?\\s*(?:half\\s+past|quarter\\s+past|quarter\\s+to)\\s+(?:${HOUR_WORD})(?:\\s*(?:in\\s+the\\s+)?(?:${MERIDIEM_WORD}))?\\b`, 'gi'),
    ' ',
  );
  cleaned = cleaned.replace(
    new RegExp(
      `\\b(?:at|by|around|from)\\s+(?:${HOUR_WORD})(?:[:.\\s]+[0-5]\\d)?(?:\\s*o['\\s]?clock)?(?:\\s*(?:${MERIDIEM_WORD}))?\\b|\\b(?:${HOUR_WORD})[:.][0-5]\\d(?:\\s*(?:${MERIDIEM_WORD}))?\\b|\\b(?:${HOUR_WORD})\\s*o['\\s]?clock(?:\\s*(?:${MERIDIEM_WORD}))?\\b|\\b(?:${HOUR_WORD})(?:\\s+[0-5]\\d)?\\s*(?:a\\.?m\\.?|p\\.?m\\.?)\\b`,
      'gi',
    ),
    ' ',
  );
  if (!preserveDaypart) {
    // Keep "morning walk", "evening run", "night shift", etc. intact!
    cleaned = cleaned.replace(
      new RegExp(`\\b(?:this|next|coming|in\\s+the)?\\s*(?:${DAYPART_WORD})\\b(?!\\s+(?:${ACTIVITY_NOUN})\\b)`, 'gi'),
      ' ',
    );
  }
  cleaned = cleaned.replace(/\b(?:i\s+have\s+only|i\s+am\s+free\s+from|no\s+longer\s+need\s+to|i\s+did\s+not\s+manage\s+to|i\s+keep\s+avoiding|cannot\s+move\s+it|without\s+title)\b.*$/gi, ' ');
  // Remove orphaned commas/punctuation and dangling trailing prepositions.
  cleaned = cleaned.replace(/(?:\s*,\s*)+/g, ', ').replace(/^[,.\s:;\-]+|[,.\s:;\-]+$/g, '');
  cleaned = normalizeSpace(cleaned);
  for (let pass = 0; pass < 2; pass += 1) {
    cleaned = cleaned
      .replace(/^(?:a|an|to|for|about|on|at|by|due|before|and|with|my|from|as|the)\b\s*/i, '')
      .replace(/\s+(?:to|for|on|at|by|due|and|in|each|time|soon|the|of|with|from)$/i, '')
      .replace(/^[,.\s:;\-]+|[,.\s:;\-]+$/g, '');
  }
  if (/^(?:it|this|that|tasks?|booking|reminder|something|nothing|yes|no|ok|tomorrow|today|later|earlier|option|make\s+it)$/i.test(cleaned)) {
    return '';
  }
  return cleaned.length >= 3 ? cleaned.slice(0, 80) : '';
}

export function extractEnglishTitle(text: string): string {
  const quoted = text.match(/["“]([^"”]{3,80})["”]/);
  if (quoted) {
    const title = cleanTitlePhrase(quoted[1], true, true);
    if (title) return title;
  }
  const named = text.match(NAMED_TITLE_RE);
  if (named) {
    const title = cleanTitlePhrase(named[1], true, true);
    if (title) return title;
  }
  return cleanTitlePhrase(text, false, false);
}

function detectAddressedName(lower: string): 'aarav' | 'ananya' | 'converse' | undefined {
  if (/\baarav\b/.test(lower)) return 'aarav';
  if (/\bananya\b/.test(lower)) return 'ananya';
  if (/\bconverse\b/.test(lower)) return 'converse';
  return undefined;
}

export function parseConverseMessage(raw: string, todayStr: string, nowMinutes?: number): ParsedMessage {
  const normalized = normalizeEnglish(raw);
  const lower = normalized.toLowerCase();
  const addressedName = detectAddressedName(lower);
  const hasExplicitBookingVerb = BOOKING_VERB_RE.test(lower);
  const isStressedOrTired = STRESSED_RE.test(lower);
  const isTaskRelated = TASK_SIGNAL_WORDS.some((word) => lower.includes(word)) || hasExplicitBookingVerb || NATURAL_TASK_RE.test(lower);

  const dateInfo = parseDateFromEnglish(normalized, todayStr);
  const freeWindows = extractFreeWindows(normalized);
  const deadlineTime = extractDeadlineTime(normalized);
  const timeInfo = parseTimeFromEnglish(normalized, true);
  const { durationMinutes, prepMinutes, travelMinutes, spentMinutes, actualMinutes, relativeInMinutes } =
    extractDurationPrepTravel(normalized);

  let resolvedDate = dateInfo?.date;
  let resolvedDateLabel = dateInfo?.label;
  let resolvedStartTime = timeInfo.time;
  let resolvedDuration = durationMinutes;

  // Handle "remind me in 30 minutes to stretch" using current time.
  if (relativeInMinutes !== undefined && !resolvedStartTime && nowMinutes !== undefined) {
    const targetTotal = nowMinutes + relativeInMinutes;
    const dayOffset = Math.floor(targetTotal / 1440);
    resolvedDate = addDaysIso(todayStr, dayOffset);
    resolvedDateLabel = dayOffset === 0 ? 'today' : dayOffset === 1 ? 'tomorrow' : undefined;
    resolvedStartTime = minutesToTime(targetTotal);
  }

  // If user gave a booking range like "book gym for tomorrow 6:30 to 7:30 pm", use its START time and duration!
  if (freeWindows.length === 1 && hasExplicitBookingVerb && !/\bfree\b/i.test(lower)) {
    resolvedStartTime = freeWindows[0].startLabel;
    if (resolvedDuration === undefined) {
      resolvedDuration = freeWindows[0].endMinutes - freeWindows[0].startMinutes;
    }
  }

  // Do not treat deadline time as start time when only "by <time>" was provided.
  if (resolvedStartTime && deadlineTime && resolvedStartTime === deadlineTime && !/\b(?:at|from|start(?:ing)?\s+at)\b/i.test(lower)) {
    resolvedStartTime = undefined;
  }

  const recurrenceInfo = extractRecurrence(normalized);
  const attempts = extractAttempts(normalized);
  const { energy, place } = extractEnergyAndPlace(normalized);

  const progressMatch = lower.match(/\b(\d{1,3})\s*(?:%|percent)\s*(?:done|complete|completed|finished)?\b/);
  const progressPercent = progressMatch ? Math.min(100, Math.max(0, Number(progressMatch[1]))) : undefined;

  const isUrgent = URGENT_RE.test(lower);
  const isFlexible = FLEXIBLE_RE.test(lower);
  const isMediumPriority = MEDIUM_PRIORITY_RE.test(lower);
  const priority: TaskPriorityLevel | undefined = isUrgent
    ? 'high'
    : isMediumPriority
      ? 'medium'
      : isFlexible
        ? 'low'
        : undefined;

  let cancelScope: CancelScope = 'unspecified';
  if (/\b(?:only\s+this|this\s+occurrence|just\s+today|just\s+this\s+one|only\s+today)\b/.test(lower)) cancelScope = 'single';
  else if (/\b(?:entire\s+series|all\s+occurrences|whole\s+series|remove\s+the\s+task\s+entirely|delete\s+(?:it\s+)?entirely|every\s+time)\b/.test(lower)) cancelScope = 'series';

  let optionIndex: number | undefined;
  let optionHint: 'earlier' | 'later' | undefined;
  if (/\b(?:earlier|first|option\s*1|slot\s*1|number\s*1)\b/.test(lower)) {
    optionIndex = 0;
    optionHint = 'earlier';
  } else if (/\b(?:later|second|option\s*2|slot\s*2|number\s*2)\b/.test(lower)) {
    optionIndex = 1;
    optionHint = 'later';
  }

  let listScope: ParsedSlots['listScope'];
  if (/\b(?:active|pending)\b/.test(lower) && /\b(?:completed|finished|done)\b/.test(lower)) listScope = 'all';
  else if (/\b(?:both|including\s+completed|all\s+tasks|every\s+task)\b/.test(lower)) listScope = 'all';
  else if (/\b(?:completed|finished|done)\b/.test(lower)) listScope = 'completed';
  else if (/\b(?:active|pending|open)\b/.test(lower)) listScope = 'active';

  const preferredMatch = lower.match(/\bprefer\b[^.!?]{0,20}\b(?:at\s+)?([01]?\d|2[0-3])(?:[:.]([0-5]\d))?(?:\s*(a\.?m\.?|p\.?m\.?))?\b/i);
  const preferredTime = preferredMatch
    ? parseTimeToken(
        `${preferredMatch[1]}${preferredMatch[2] ? `:${preferredMatch[2]}` : ''}${preferredMatch[3] ? ` ${preferredMatch[3]}` : ''}`,
        parseMeridiem(preferredMatch[3]) ?? inferDaypartHint(normalized),
      )
    : undefined;

  // Tight change verbs: bare "set reminder" MUST NOT match modify_pending!
  const isChangeVerb =
    /\b(?:make\s+it|keep\s+it|keep\s+the\s+(?:time|date|priority|name|title)|set\s+it|set\s+the\s+(?:time|date|priority|name|title)|change\s+(?:it|the\s+(?:time|date|priority|name|title))\s+to|move\s+it\s+to|actually|instead|push\s+it\s+to|shift\s+it\s+to|reschedule\s+it\s+to|postpone\s+it\s+to)\b/i.test(lower);
  const isTimeOnlyChange = Boolean(resolvedStartTime) && isChangeVerb;
  const isDateOnlyChange = Boolean(resolvedDate) && !resolvedStartTime && isChangeVerb;
  const isPriorityChange = Boolean(priority) && (isChangeVerb || /^(?:(?:keep|set|make|change)\s+)?priority\b/i.test(lower));
  const isTitleChange =
    /\b(?:rename(?:\s+it)?\s+to|(?:change|set|make|keep)\s+(?:the\s+)?(?:name|title|topic)(?:\s+to|\s+as)?)\b/i.test(lower);

  const editMatch = lower.match(/^edit\s+(?:(?:task|number|#)\s*)?(\d+)[.!]?$/);
  const bookIndexMatch = lower.match(/^book\s+(?:task\s+)?(\d+)[.!]?$/);
  const completeMatch =
    lower.match(/^(?:i\s+(?:just\s+)?|already\s+)?(?:done|finished|completed|tick\s+off|mark(?:\s+done)?)\s*[:\-]?\s+(.+)$/i) ||
    lower.match(/^mark\s+(.+?)\s+as\s+(?:done|complete|completed|finished)$/i) ||
    lower.match(/^(.+?)\s*[-–]\s*(?:done|finished|completed)$/i);
  const rescheduleExistingMatch = lower.match(/^(?:please\s+)?(?:reschedule|move|shift|postpone)\s+(?!it\b)(.+?)(?:\s+to\s+(.+))?$/i);
  const deleteExistingMatch = lower.match(/^(?:please\s+)?(?:delete|remove)\s+(?!it\b|the\s+task\s+entirely)(.+)$/i);
  const startTimerMatch = lower.match(/^start\s+(?:task\s+)?(.+)$/i);

  let extractedTitle = extractEnglishTitle(normalized) || undefined;
  if (completeMatch) {
    extractedTitle = cleanTitlePhrase(completeMatch[1].replace(/\s+as\s+(?:done|complete|completed|finished)$/i, ''), false, true) || undefined;
  } else if (rescheduleExistingMatch) {
    extractedTitle = cleanTitlePhrase(rescheduleExistingMatch[1], false, true) || undefined;
  } else if (deleteExistingMatch) {
    extractedTitle = cleanTitlePhrase(deleteExistingMatch[1], false, true) || undefined;
  } else if (startTimerMatch) {
    extractedTitle = cleanTitlePhrase(startTimerMatch[1], false, true) || undefined;
  } else if (isTitleChange) {
    const renameTarget = normalized.match(/\b(?:rename(?:\s+it)?\s+to|(?:change|set|make|keep)\s+(?:the\s+)?(?:name|title|topic)(?:\s+to|\s+as)?)\s+(.+)$/i);
    if (renameTarget) extractedTitle = cleanTitlePhrase(renameTarget[1], true, true) || undefined;
  }

  const slots: ParsedSlots = {
    title: extractedTitle,
    date: resolvedDate,
    dateLabel: resolvedDateLabel,
    startTime: resolvedStartTime,
    startMinutes: resolvedStartTime ? timeToMinutes(resolvedStartTime) : undefined,
    deadlineTime,
    deadlineMinutes: deadlineTime ? timeToMinutes(deadlineTime) : undefined,
    durationMinutes: resolvedDuration,
    prepMinutes,
    travelMinutes,
    freeWindows: freeWindows.length === 1 && hasExplicitBookingVerb && !/\bfree\b/i.test(lower) ? [] : freeWindows,
    recurrence: recurrenceInfo.pattern,
    recurrenceLabel: recurrenceInfo.label,
    priority,
    isUrgent,
    isFlexible,
    cancelScope,
    energy,
    place,
    progressPercent,
    spentMinutes,
    actualMinutes,
    attemptsCompleted: attempts.completed,
    attemptsTotal: attempts.total,
    optionIndex,
    optionHint,
    targetIndex: editMatch ? Number(editMatch[1]) - 1 : bookIndexMatch ? Number(bookIndexMatch[1]) - 1 : undefined,
    preferredTime,
    listScope,
    invalidDateRaw: dateInfo?.invalidRaw,
    invalidTimeRaw: timeInfo.invalidRaw,
  };

  const hasQueryLanguage = QUERY_WORDS_RE.test(lower);
  const looksLikeNoVerbBooking =
    !hasQueryLanguage && Boolean(extractedTitle && (resolvedDate || dateInfo?.invalidRaw) && (resolvedStartTime || timeInfo.invalidRaw));

  let intent: ConverseIntent = 'unknown';

  if (SAFETY_RE.test(lower)) intent = 'safety';
  else if (HOW_ARE_YOU_RE.test(lower)) intent = 'how_are_you';
  else if (IDENTITY_RE.test(lower)) intent = 'identity';
  else if (GREETING_RE.test(lower)) intent = 'greeting';
  else if (GOODBYE_RE.test(lower)) intent = 'goodbye';
  else if (THANKS_RE.test(lower) && !isTaskRelated) intent = 'thanks';
  else if (editMatch) intent = 'edit_index';
  else if (bookIndexMatch) intent = 'book_index';
  else if (/^(?:(?:yes|ok|okay)[, ]+)?(?:please\s+|kindly\s+)?(?:book|schedule|add)\s+(?:them\s+)?all(?:\s+(?:of\s+(?:them|these)|(?:the\s+)?tasks))?[.!]?$/i.test(lower)) {
    intent = 'book_all';
  } else if (YES_RE.test(lower)) intent = 'confirm';
  else if (NO_RE.test(lower)) intent = 'decline';
  else if (/\b(?:no\s+longer\s+need|don'?t\s+need|cancel\s+(?:my|the|this)|only\s+this\s+occurrence|entire\s+series)\b/.test(lower)) {
    intent = 'cancel_occurrence';
  } else if (/\b(?:did\s+not\s+manage|didn'?t\s+manage|couldn'?t\s+finish|missed\s+(?:my|the)|forgot\s+to\s+do)\b/.test(lower)) {
    intent = 'missed_task';
  } else if (/\b(?:keep\s+avoiding|keep\s+putting\s+off|avoiding\s+this|procrastinat\w*|keep\s+postponing)\b/.test(lower)) {
    intent = 'postpone_or_avoid';
  } else if (progressPercent !== undefined && (spentMinutes !== undefined || /\b(?:on\s+time|can\s+i\s+finish|how\s+am\s+i\s+doing|pace)\b/.test(lower))) {
    intent = 'pace_check';
  } else if (/\b(?:what\s+(?:should|can)\s+i\s+do(?:\s+now)?|what\s+is\s+best\s+to\s+do|give\s+me\s+one\s+task|i\s+have\s+some\s+time|what\s+to\s+do\s+now|what\s+next)\b/.test(lower)) {
    intent = 'what_now';
  } else if (attempts.total !== undefined && attempts.completed !== undefined) {
    intent = 'stats_check';
  } else if (/\b(?:best\s+time|when\s+do\s+i\s+usually|based\s+on\s+my\s+habit|pick\s+a\s+time\s+for\s+me)\b/.test(lower)) {
    intent = 'habit_check';
  } else if (completeMatch && !hasExplicitBookingVerb && !/\b(?:tomorrow|today|next\s+week)\b/.test(lower)) {
    intent = 'complete_task';
  } else if (rescheduleExistingMatch && !hasExplicitBookingVerb) {
    intent = 'reschedule_task';
  } else if (deleteExistingMatch && !hasExplicitBookingVerb) {
    intent = 'delete_task';
  } else if (startTimerMatch && !hasExplicitBookingVerb && !/\b(?:task\s+at|tomorrow|today|next\s+week)\b/.test(lower)) {
    intent = 'start_timer';
  } else if (isTimeOnlyChange || isDateOnlyChange || isPriorityChange || isTitleChange) {
    intent = 'modify_pending';
  } else if (optionHint && normalized.split(' ').length <= 8) {
    intent = 'choose_option';
  } else if (/\b(?:from\s+(?:the\s+)?(?:file|doc|document|pdf)|in\s+(?:the\s+)?(?:file|doc|document|pdf)|what\s+did\s+i\s+upload|summarize\s+(?:the\s+)?(?:file|doc|document|pdf))\b/.test(lower)) {
    intent = 'doc_question';
  } else if (
    hasExplicitBookingVerb ||
    actualMinutes !== undefined ||
    freeWindows.length > 0 ||
    prepMinutes !== undefined ||
    travelMinutes !== undefined ||
    looksLikeNoVerbBooking ||
    (NATURAL_TASK_RE.test(lower) && !hasQueryLanguage)
  ) {
    intent = 'book_task';
  } else if (
    /\btasks?\b/.test(lower) &&
    /\b(?:show|list|all|every|how\s+many|count|total|what|which)\b/.test(lower) &&
    !/\b(?:today|tonight|tomorrow|yesterday|overdue|upcoming|week|weekend|month|year|back|ago|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/.test(lower)
  ) {
    intent = 'list_tasks';
  } else if (/\b(?:today|tonight|tomorrow|yesterday|overdue|upcoming|week|weekend|month|year|back|ago|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/.test(lower)) {
    intent = 'date_query';
  }

  return {
    raw,
    normalized,
    intent,
    addressedName,
    hasExplicitBookingVerb,
    isTimeOnlyChange,
    isDateOnlyChange,
    isPriorityChange,
    isTitleChange,
    isTaskRelated,
    isStressedOrTired,
    slots,
  };
}
