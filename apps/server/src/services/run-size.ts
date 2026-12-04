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
  /** How many texts this save shortened; 0 when the record fits as it is. */
  shortenedTexts: number;
}

/** Ends every note added to a shortened text; counted to keep `shortenedTexts` right across saves. */
const CUT_NOTE = 'more characters were cut when this run was saved, to keep the file within the workspace save limit';

function byteLength(text: string): number {
  return Buffer.byteLength(text, 'utf-8');
}

function shortenText(text: string, maxLength: number): string {
  const cut = text.length - maxLength;
  return `${text.slice(0, maxLength)}\n[… ${cut} ${CUT_NOTE}]`;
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

interface Attempt {
  record: WorkflowRunRecord;
  text: string;
  shortenedTexts: number;
}

/**
 * Records `shortenedTexts` as the number of cut notes the saved text holds, so
 * a run restored from a shortened copy and saved again keeps its notice.
 */
function finish(record: WorkflowRunRecord, shortenedTexts: number): Attempt {
  const notes = JSON.stringify(record).split(CUT_NOTE).length - 1;
  const saved: WorkflowRunRecord = { ...record };
  if (notes > 0) saved.shortenedTexts = notes;
  return { record: saved, text: JSON.stringify(saved), shortenedTexts };
}

function shortenRecord(record: WorkflowRunRecord, maxLength: number, includePausedState: boolean): Attempt {
  const shortener: Shortener = { maxLength, count: 0 };
  const logs = record.logs.map((entry) => ({ ...entry, content: shortenLogContent(entry.content, shortener) }));
  // A paused run resumes from its state, so its state is shortened only when nothing else is enough.
  const keepState = record.state === undefined || (record.status === 'paused' && !includePausedState);
  const state = keepState ? record.state : (shortenValue(record.state, shortener) as Record<string, unknown>);
  return finish({ ...record, logs, state }, shortener.count);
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

/** The longest text length at which the record fits, or null if it does not fit even at the minimum. */
function search(record: WorkflowRunRecord, limitBytes: number, includePausedState: boolean): Attempt | null {
  let low = MIN_TEXT_LENGTH;
  let high = Math.max(low, longestText(record));
  let best = shortenRecord(record, low, includePausedState);
  if (byteLength(best.text) > limitBytes) return null;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    const attempt = shortenRecord(record, middle, includePausedState);
    if (byteLength(attempt.text) <= limitBytes) {
      low = middle;
      best = attempt;
    } else {
      high = middle - 1;
    }
  }
  return best;
}

/**
 * The record with only the first and last log entries, `keep` in all, and one
 * warning entry in place of those left out.
 */
function omitMiddleLogs(record: WorkflowRunRecord, keep: number): WorkflowRunRecord {
  const { logs } = record;
  if (keep >= logs.length) return record;
  const head = Math.floor(keep / 3);
  const tail = keep - head;
  const omitted = logs.length - keep;
  const marker = {
    timestamp: logs[head].timestamp,
    nodeId: 'system',
    type: 'warn',
    content: `${omitted} log ${omitted === 1 ? 'entry' : 'entries'} from the middle of this run ${omitted === 1 ? 'was' : 'were'} left out when it was saved, to keep the file within the workspace save limit.`
  };
  return { ...record, logs: [...logs.slice(0, head), marker, ...logs.slice(logs.length - tail)] };
}

/**
 * Every text at the minimum length and as many log entries as fit, keeping the
 * start and the end of the run; null if even no log entries do not fit.
 */
function searchLogCount(record: WorkflowRunRecord, limitBytes: number): Attempt | null {
  const attemptWith = (keep: number) => shortenRecord(omitMiddleLogs(record, keep), MIN_TEXT_LENGTH, true);
  let low = 0;
  let high = record.logs.length;
  let best = attemptWith(low);
  if (byteLength(best.text) > limitBytes) return null;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    const attempt = attemptWith(middle);
    if (byteLength(attempt.text) <= limitBytes) {
      low = middle;
      best = attempt;
    } else {
      high = middle - 1;
    }
  }
  return best;
}

/**
 * The record as JSON within `limitBytes`, so it never comes back empty after a
 * return visit. A record that is too big, in order of preference:
 *
 * 1. gets its longest texts (log contents and, unless the run is paused, its
 *    state) shortened to the longest length that fits, each with a note;
 * 2. also gets a paused run's state shortened: a resumable run with shortened
 *    texts beats a file that comes back empty;
 * 3. keeps every text at the minimum length and only the first and last log
 *    entries that fit, with a warning entry saying how many were left out (a
 *    run that looped up to the step limit).
 *
 * The workflow is never shortened. A record that does not fit even with no log
 * entries (a workflow of more than 90,000 bytes) is returned as small as it gets.
 */
export function fitRunRecord(record: WorkflowRunRecord, limitBytes = RUN_FILE_LIMIT_BYTES): FittedRunRecord {
  const original: WorkflowRunRecord = { ...record };
  delete original.shortenedTexts;
  const whole = finish(original, 0);
  const fitted =
    byteLength(whole.text) <= limitBytes
      ? whole
      : search(original, limitBytes, false) ??
        search(original, limitBytes, true) ??
        searchLogCount(original, limitBytes) ??
        shortenRecord(omitMiddleLogs(original, 0), MIN_TEXT_LENGTH, true);
  return { text: fitted.text, shortenedTexts: fitted.shortenedTexts };
}
