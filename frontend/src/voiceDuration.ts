// Voice duration display + legacy backfill state.
//
// New recordings store duration_ms server-side. Legacy voice rows have
// NULL: when one becomes visible the client reads its seconds locally
// (media metadata first, silent decode as fallback) and caches the
// result per account+message. Nothing here plays audio, uploads
// anything, or touches read position.

export function voiceSeconds(durationMs?: number | null): number | null {
  if (!durationMs || !Number.isFinite(durationMs) || durationMs <= 0) return null;
  return Math.max(1, Math.ceil(durationMs / 1000));
}

export function voiceLabel(durationMs?: number | null): string {
  const s = voiceSeconds(durationMs);
  return s === null ? "—″" : `${s}″`;
}

// Deterministic pseudo-waveform; bar count tiers with duration so a
// 3s and a 12s voice read differently at a glance. No audio download
// is needed to draw it.
const BAR_PATTERN = [8, 14, 6, 17, 10, 19, 7, 13, 16, 9, 18, 6, 12, 15];
export function voiceBars(durationMs?: number | null): number[] {
  const s = voiceSeconds(durationMs);
  const n = s === null ? 5 : s <= 3 ? 5 : s <= 10 ? 8 : s <= 30 ? 11 : 14;
  return BAR_PATTERN.slice(0, n);
}

// Bubble content width: grows with duration, hard bounds so a 60s
// voice still fits a narrow phone (CSS also caps at a vw share).
export function voiceWidth(durationMs?: number | null): number {
  const s = voiceSeconds(durationMs);
  if (s === null) return 104;
  return Math.round(Math.min(196, Math.max(96, 88 + Math.sqrt(s) * 14)));
}

// Recording clock: starts when MediaRecorder actually starts (its
// onstart, after any permission wait) and freezes at stop, so upload
// and retry time never inflates the stored duration.
export class VoiceTimer {
  private startedAt: number | null = null;
  private frozen: number | null = null;
  start(now: number): void {
    this.startedAt = now;
    this.frozen = null;
  }
  freeze(now: number): number | null {
    if (this.frozen !== null) return this.frozen;
    if (this.startedAt === null) return null;
    this.frozen = Math.min(60000, Math.max(1, Math.round(now - this.startedAt)));
    return this.frozen;
  }
}

// Metadata first; only when it is missing/zero/infinite (some WebM
// recordings report Infinity) fall back to fetching and silently
// decoding that one message. Returns null rather than fabricating.
export async function resolveDurationMs(opts: {
  metadata: () => Promise<number | null>;
  decode: () => Promise<number | null>;
}): Promise<number | null> {
  const sane = (v: number | null) =>
    v !== null && Number.isFinite(v) && v > 0 ? Math.round(v) : null;
  try {
    const fromMeta = sane(await opts.metadata());
    if (fromMeta !== null) return fromMeta;
  } catch { /* fall through to decode */ }
  try {
    return sane(await opts.decode());
  } catch {
    return null;
  }
}

type Loader = (id: number, signal: AbortSignal) => Promise<number | null>;

// Resolved seconds survive leaving/re-entering chat, keyed by account
// so the two identities never share entries.
const resolvedCache = new Map<string, number>();

const MAX_CONCURRENT = 2;
const MAX_ATTEMPTS = 3;
const RETRY_COOLDOWN_MS = 10000;

// Visible legacy voices are resolved at most two at a time. Queued
// work can be cancelled when its row scrolls offscreen; dispose()
// (exit / account switch) aborts in-flight loads and discards any
// late result. Failures retry only on a later enqueue after a
// cooldown, at most MAX_ATTEMPTS times, then keep the placeholder.
export class HistoryDurations {
  private queue: number[] = [];
  private active = new Map<number, AbortController>();
  private attempts = new Map<number, number>();
  private failedAt = new Map<number, number>();
  private disposed = false;

  private uid: number;
  private load: Loader;
  private onResult: (id: number, durationMs: number) => void;
  private now: () => number;
  constructor(
    uid: number,
    load: Loader,
    onResult: (id: number, durationMs: number) => void,
    now: () => number = () => Date.now(),
  ) {
    this.uid = uid;
    this.load = load;
    this.onResult = onResult;
    this.now = now;
  }

  private key(id: number): string {
    return `${this.uid}:${id}`;
  }

  cached(id: number): number | null {
    return resolvedCache.get(this.key(id)) ?? null;
  }

  enqueue(id: number): boolean {
    if (this.disposed) return false;
    if (this.cached(id) !== null) return false;
    if (this.active.has(id) || this.queue.includes(id)) return false;
    if ((this.attempts.get(id) ?? 0) >= MAX_ATTEMPTS) return false;
    const failed = this.failedAt.get(id);
    if (failed !== undefined && this.now() - failed < RETRY_COOLDOWN_MS) return false;
    this.queue.push(id);
    this.pump();
    return true;
  }

  cancelQueued(id: number): void {
    this.queue = this.queue.filter((q) => q !== id);
  }

  dispose(): void {
    this.disposed = true;
    this.queue = [];
    for (const ctrl of this.active.values()) ctrl.abort();
    this.active.clear();
  }

  private pump(): void {
    while (!this.disposed && this.active.size < MAX_CONCURRENT && this.queue.length) {
      const id = this.queue.shift()!;
      const ctrl = new AbortController();
      this.active.set(id, ctrl);
      this.attempts.set(id, (this.attempts.get(id) ?? 0) + 1);
      this.load(id, ctrl.signal).then(
        (ms) => this.settle(id, ctrl, ms),
        () => this.settle(id, ctrl, null),
      );
    }
  }

  private settle(id: number, ctrl: AbortController, ms: number | null): void {
    if (this.active.get(id) === ctrl) this.active.delete(id);
    if (this.disposed || ctrl.signal.aborted) return; // late result: discard
    if (ms !== null && Number.isFinite(ms) && ms > 0) {
      const value = Math.round(ms);
      resolvedCache.set(this.key(id), value);
      this.onResult(id, value);
    } else {
      this.failedAt.set(id, this.now());
    }
    this.pump();
  }
}
