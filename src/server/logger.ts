export interface SafeLogEntry {
  timestamp: string;
  event: string;
  method?: string;
  path?: string;
  status?: number;
  durationMs?: number;
  model?: string;
  backend?: string;
  refBytes?: number;
  trialBytes?: number;
  refSize?: string;
  trialSize?: string;
  matched?: boolean;
  errorCode?: string;
  note?: string;
}

/**
 * Formats a structured single-line JSON log entry containing strictly non-sensitive
 * operational metadata—never image bytes, base64 strings, request bodies, or credentials.
 */
export function formatSafeLog(entry: Omit<SafeLogEntry, 'timestamp'>): string {
  const safe: SafeLogEntry = {
    timestamp: new Date().toISOString(),
    event: entry.event,
    ...(entry.method ? { method: entry.method } : {}),
    ...(entry.path ? { path: entry.path } : {}),
    ...(entry.status !== undefined ? { status: entry.status } : {}),
    ...(entry.durationMs !== undefined ? { durationMs: Math.round(entry.durationMs) } : {}),
    ...(entry.model ? { model: entry.model } : {}),
    ...(entry.backend ? { backend: entry.backend } : {}),
    ...(entry.refBytes !== undefined ? { refBytes: entry.refBytes } : {}),
    ...(entry.trialBytes !== undefined ? { trialBytes: entry.trialBytes } : {}),
    ...(entry.refSize ? { refSize: entry.refSize } : {}),
    ...(entry.trialSize ? { trialSize: entry.trialSize } : {}),
    ...(entry.matched !== undefined ? { matched: entry.matched } : {}),
    ...(entry.errorCode ? { errorCode: entry.errorCode } : {}),
    ...(entry.note ? { note: entry.note.slice(0, 240) } : {}),
  };
  return JSON.stringify(safe);
}

export function logSafe(
  entry: Omit<SafeLogEntry, 'timestamp'>,
  sink: (line: string) => void = console.log
): void {
  sink(formatSafeLog(entry));
}
