import * as pdfjsLib from 'pdfjs-dist';
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  normalizeSpace,
  parseDateFromEnglish,
  parseTimeFromEnglish,
} from '../../../data/converseNlu';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker;

export interface UploadedTaskItem {
  title: string;
  dueDate: string;
  dueTime?: string;
  source: string;
}

export interface UploadedFileInfo {
  name: string;
  lines: string[];
  items: UploadedTaskItem[];
}

export async function readPdfText(file: File): Promise<string> {
  const data = new Uint8Array(await file.arrayBuffer());
  const pdf = await pdfjsLib.getDocument({ data }).promise;
  const parts: string[] = [];
  const maxPages = Math.min(pdf.numPages, 20);
  for (let pageNum = 1; pageNum <= maxPages; pageNum += 1) {
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();
    const cells = content.items
      .filter((item): item is typeof item & { str: string; transform: number[]; width: number } => 'str' in item)
      .filter((item) => item.str.trim());
    const column = (label: string) =>
      cells.find((item) => item.str.trim().toLowerCase() === label)?.transform[4];
    const dateX = column('date');
    const timeX = column('time');
    const titleX = column('task title');
    const detailsX = column('details');
    if (dateX !== undefined && timeX !== undefined && titleX !== undefined && detailsX !== undefined) {
      const dates = cells.filter(
        (item) =>
          Math.abs(item.transform[4] - dateX) < 3 &&
          /^(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+)?(?:\d{1,2}\s+[a-z]{3,9}|20\d\d-\d\d-\d\d)$/i.test(item.str.trim()),
      );
      if (dates.length) {
        for (const date of dates) {
          const nearby = cells.filter((item) => Math.abs(item.transform[5] - date.transform[5]) < 12);
          const time = nearby
            .find((item) => Math.abs(item.transform[4] - timeX) < 3)
            ?.str.match(/\b\d{1,2}:\d{2}(?:\s*[ap]m)?\b/i)?.[0];
          const title = nearby
            .filter((item) => item.transform[4] >= titleX - 2 && item.transform[4] < detailsX - 2)
            .sort((a, b) => b.transform[5] - a.transform[5] || a.transform[4] - b.transform[4])
            .map((item) => item.str.trim())
            .join(' ');
          if (time && title) parts.push([date.str.trim(), time, title].join('\t'));
        }
        continue;
      }
    }
    const rows: string[] = [];
    let previousY = Number.NaN;
    let right = 0;
    for (const item of content.items) {
      if (!('str' in item) || !item.str.trim()) continue;
      const x = item.transform[4];
      const y = item.transform[5];
      if (!rows.length || Math.abs(y - previousY) > 3) rows.push('');
      const row = rows.length - 1;
      rows[row] += (rows[row] ? (x - right > 8 ? '\t' : ' ') : '') + item.str.trim();
      previousY = y;
      right = x + item.width;
    }
    const text = rows.join('\n');
    if (text.trim()) parts.push(text);
  }
  return parts.join('\n');
}

export function parseUploadedFile(name: string, text: string, todayStr: string): UploadedFileInfo {
  const yearMatch = `${name} ${text.slice(0, 200)}`.match(/\b(20\d{2})\b|_(20\d{2})(?=\D|$)/);
  const calendarIso = yearMatch ? `${yearMatch[1] || yearMatch[2]}-01-01` : todayStr;
  const datedRow =
    /^(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+)?(\d{1,2}\s+[a-z]{3,9}(?:\s+20\d{2})?|20\d{2}-\d{2}-\d{2})\s+(\d{1,2}:\d{2}(?:\s*[ap]m)?)\s+(.+)$/i;

  const rawLines = text
    .split(/\n+|(?<=[.!?])\s+/)
    .map((line) => line.trim())
    .filter((line) => line.length > 6)
    .slice(0, 140);

  const items: UploadedTaskItem[] = [];
  for (const line of rawLines) {
    if (/^(?:week\s+\d+\s*[:\-]|monthly task planner\b|date\s+time\s+task\b)/i.test(line)) continue;
    const row = line.match(datedRow);
    const date = parseDateFromEnglish(row ? row[1] : line, calendarIso)?.date ?? '';
    const time = parseTimeFromEnglish(row ? row[2] : line, false).time;
    const looksLikeTask =
      Boolean(row) ||
      /^[-*•]\s+/.test(line) ||
      /\b(meet|meeting|submit|review|call|pay|send|prepare|finish|complete|deliver|exam|assignment|deadline|due|remind|book|schedule|task)\b/i.test(line);
    if (!looksLikeTask) continue;

    const rawTitle = row ? row[3].split(/\t+/)[0] : line;
    const title = normalizeSpace(
      rawTitle
        .replace(/^[-*•\d.)]+\s*/, '')
        .replace(/\b20\d{2}-\d{2}-\d{2}\b/g, ' ')
        .replace(/\b\d{1,2}:\d{2}(?:\s*[ap]m)?\b/gi, ' '),
    ).slice(0, 80);

    if (title.length >= 3) {
      items.push({ title, dueDate: date, dueTime: time, source: line });
    }
  }

  return { name, lines: rawLines, items };
}

export function answerFromFile(file: UploadedFileInfo, question: string): string {
  const words = question
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(
      (w) =>
        w.length > 2 &&
        !['what', 'when', 'which', 'task', 'tasks', 'from', 'file', 'doc', 'document', 'the', 'and', 'for', 'with', 'this', 'that'].includes(w),
    );

  const ranked = file.lines
    .map((line) => {
      const hay = line.toLowerCase();
      const score = words.reduce((acc, w) => acc + (hay.includes(w) ? 1 : 0), 0);
      return { line, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  if (ranked.length === 0) {
    if (file.items.length === 0) {
      return `I read "${file.name}", though I did not spot clear tasks with dates inside it. You can still ask me to add a task directly.`;
    }
    const top = file.items[0];
    return `I found ${file.items.length} ${file.items.length === 1 ? 'task' : 'tasks'} in "${file.name}". The first one is "${top.title}"${top.dueDate ? ` on ${top.dueDate}` : ''}${top.dueTime ? ` at ${top.dueTime}` : ''}. Say "book task 1" if you would like to add it.`;
  }

  return `Here is what I found in "${file.name}":\n${ranked.map((r, i) => `${i + 1}. ${r.line}`).join('\n')}`;
}
