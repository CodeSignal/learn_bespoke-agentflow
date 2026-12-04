import type { WorkflowRunRecord } from '@agentflow/types';

/**
 * A CodeSignal session saves the learner's workspace within a budget: 1 MB in
 * all, and a file over 100 KB comes back empty when the learner returns. Run
 * files stay under both, with room left for `data/workflow.json`.
 */
export const RUN_FILE_LIMIT_BYTES = 90_000;
export const RUNS_TOTAL_LIMIT_BYTES = 800_000;

/** Texts are never shortened below this many characters, even if the file stays too big. */
const MIN_TEXT_LENGTH = 200;

export interface FittedRunRecord {
  /** The JSON to save. */
  text: string;
  /** How many texts were shortened to fit; 0 when the record fits as it is. */
  shortenedTexts: number;
}

function byteLength(text: string): number {
  return Buffer.byteLength(text, 'utf-8');
}

function shortenText(text: string, maxLength: number): string {
  const cut = text.length - maxLength;
  return `${text.slice(0, maxLength)}\n[… ${cut} more characters were cut when this run was saved, to keep the file within the workspace save limit]`;
}

interface Shortener {
  maxLength: number;
  count: number;
}

function shortenValue(value: unknown, shortener: Shortener): unknown {
  if (typeof value === 'string') {
    if (value.length <= shortener.maxLength) return value;
    shortener.count += 1;
    return shortenText(value, shortener.maxLength);
  }
  if (Array.isArray(value)) return value.map((item) => shortenValue(item, shortener));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shortenValue(item, shortener)]));
  }
  return value;
}

/** Log contents that are JSON events (subagent calls, web searches) keep their structure. */
function shortenLogContent(content: string, shortener: Shortener): string {
  if (content.length <= shortener.maxLength) return content;
  if (content.startsWith('{')) {
    try {
      const parsed: unknown = JSON.parse(content);
      if (parsed && typeof parsed === 'object') return JSON.stringify(shortenValue(parsed, shortener));
    } catch {
      // plain text that happens to start with a brace
    }
  }
  return shortenValue(content, shortener) as string;
}

function shortenRecord(record: WorkflowRunRecord, maxLength: number): FittedRunRecord {
  const shortener: Shortener = { maxLength, count: 0 };
  const logs = record.logs.map((entry) => ({ ...entry, content: shortenLogContent(entry.content, shortener) }));
  // A paused run resumes from its state, so its state is never shortened.
  const state =
    record.status === 'paused' || record.state === undefined
      ? record.state
      : (shortenValue(record.state, shortener) as Record<string, unknown>);
  const shortened: WorkflowRunRecord = { ...record, logs, state };
  if (shortener.count > 0) shortened.shortenedTexts = shortener.count;
  return { text: JSON.stringify(shortened), shortenedTexts: shortener.count };
}

function longestText(record: WorkflowRunRecord): number {
  let longest = 0;
  const visit = (value: unknown): void => {
    if (typeof value === 'string') longest = Math.max(longest, value.length);
    else if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === 'object') Object.values(value).forEach(visit);
  };
  visit(record.logs);
  visit(record.state);
  return longest;
}

/**
 * The record as JSON within `limitBytes`. A record that is too big gets its
 * longest texts (log contents and, unless the run is paused, its state)
 * shortened to the longest length that fits, each with a note saying so. The
 * workflow itself is never shortened. If the record cannot fit even with every
 * text at the minimum length, that best effort is returned.
 */
export function fitRunRecord(record: WorkflowRunRecord, limitBytes = RUN_FILE_LIMIT_BYTES): FittedRunRecord {
  const original: WorkflowRunRecord = { ...record };
  delete original.shortenedTexts;
  const text = JSON.stringify(original);
  if (byteLength(text) <= limitBytes) return { text, shortenedTexts: 0 };

  let low = MIN_TEXT_LENGTH;
  let high = longestText(original);
  let best = shortenRecord(original, low);
  if (byteLength(best.text) > limitBytes) return best;
  // The longest length at which the record still fits.
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    const attempt = shortenRecord(original, middle);
    if (byteLength(attempt.text) <= limitBytes) {
      low = middle;
      best = attempt;
    } else {
      high = middle - 1;
    }
  }
  return best;
}
