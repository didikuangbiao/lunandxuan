// Snapshot sync must not wipe history pages already loaded, must not
// keep records deleted on this or another device, and must not leak
// one account's cache into another.
//
// The server snapshot carries, per record kind, a page meta:
//   complete — the snapshot holds every visible record of the kind;
//   floor    — ordering key of the oldest record in the snapshot
//              window (records at/above it are inside the window);
//   cursor   — history paging cursor for records older than the
//              window, or null when there are none.
// It also carries deletion info ({kind, key} rows recorded when a
// diary/letter/keepsake is deleted), which is the only way to learn
// that a record older than the window was deleted elsewhere.
//
// A loaded record absent from the fresh snapshot is therefore:
//   deleted  — if deletion info names it, or the snapshot is
//              complete (incl. empty: the last record was deleted),
//              or it lies inside the window (order >= floor);
//   retained — only when it is older than an incomplete window and
//              no deletion info names it (a loaded earlier page).
// Cache keys are typed ("letters:7" vs "keepsakes:7") so kinds whose
// raw keys share a shape can never tombstone each other.

export type RecordKind =
  | "diaries"
  | "moods"
  | "questions"
  | "letters"
  | "keepsakes";

export type PageMeta = {
  complete: boolean;
  floor: string | null;
  cursor: string | null;
};

export type Deletion = { kind: string; key: string };

// Snapshot page size used by the server; only for inferring meta
// when talking to an older server that does not send it.
export const SNAPSHOT_PAGE = 300;

const pad = (n: number) => String(n).padStart(12, "0");

// Identity key within a kind (matches the server's deletion keys).
export const recordId: Record<RecordKind, (x: any) => string> = {
  diaries: (d) => d.day + "|" + d.uid,
  moods: (m) => m.day + "|" + m.uid,
  questions: (q) => String(q.id),
  letters: (l) => String(l.id),
  keepsakes: (k) => String(k.id),
};

// Ordering key: larger is newer (earlier in the snapshot list).
// Diaries/moods list by day desc, uid asc, so within a day uid 1
// sits above uid 2 and must order higher.
export const recordOrder: Record<RecordKind, (x: any) => string> = {
  diaries: (d) => d.day + "|" + String(99 - d.uid).padStart(2, "0"),
  moods: (m) => m.day + "|" + String(99 - m.uid).padStart(2, "0"),
  questions: (q) => pad(q.id),
  letters: (l) => pad(l.due) + "|" + pad(l.id),
  keepsakes: (k) => pad(k.id),
};

export const typedKey = (kind: string, id: string) => kind + ":" + id;

function inferMeta<T>(kind: RecordKind, fresh: T[]): PageMeta {
  const floor = fresh.length
    ? fresh.map(recordOrder[kind]).sort()[0]
    : null;
  return { complete: fresh.length < SNAPSHOT_PAGE, floor, cursor: null };
}

export function mergeSnapshot<T>(
  kind: RecordKind,
  fresh: T[],
  loaded: T[] | undefined,
  meta: PageMeta | undefined,
  deletions: ReadonlySet<string>,
): { items: T[]; deleted: string[] } {
  const page = meta ?? inferMeta(kind, fresh);
  const freshIds = new Set(fresh.map(recordId[kind]));
  const deleted: string[] = [];
  const retained = (loaded || []).filter((x) => {
    const id = recordId[kind](x);
    if (freshIds.has(id)) return false; // fresh copy wins
    const gone =
      deletions.has(typedKey(kind, id)) ||
      page.complete ||
      (page.floor !== null && recordOrder[kind](x) >= page.floor);
    if (gone) deleted.push(typedKey(kind, id));
    return !gone;
  });
  return { items: [...fresh, ...retained], deleted };
}

// Per-account cache bookkeeping for the five merged kinds: paging
// cursors, server deletion info, and active deletions made on this
// device that a sync has not confirmed yet.
export class SnapshotCache {
  private account: number | null = null;
  private cursors = new Map<RecordKind, string | null>();
  private earlierLoaded = new Set<RecordKind>();
  private serverDeletions = new Set<string>();
  private localDeletions = new Set<string>();

  // Returns true when the previous cache belongs to this account and
  // may be merged; false on first sync / account switch (cache and
  // cursors cleared, caller merges against an empty loaded list).
  beginSync(me: number, deletions: Deletion[] | undefined): boolean {
    const same = this.account === me;
    if (!same) {
      this.cursors.clear();
      this.earlierLoaded.clear();
      this.localDeletions.clear();
      this.account = me;
    }
    this.serverDeletions = new Set(
      (deletions || []).map((d) => typedKey(d.kind, d.key)),
    );
    return same;
  }

  reset(): void {
    this.account = null;
    this.cursors.clear();
    this.earlierLoaded.clear();
    this.serverDeletions.clear();
    this.localDeletions.clear();
  }

  noteActiveDelete(kind: RecordKind, id: string): void {
    this.localDeletions.add(typedKey(kind, id));
  }

  isDeleted(kind: RecordKind, id: string): boolean {
    const key = typedKey(kind, id);
    return this.serverDeletions.has(key) || this.localDeletions.has(key);
  }

  private deletions(): Set<string> {
    return new Set([...this.serverDeletions, ...this.localDeletions]);
  }

  merge<T>(
    kind: RecordKind,
    fresh: T[],
    loaded: T[] | undefined,
    meta: PageMeta | undefined,
  ): T[] {
    const { items } = mergeSnapshot(
      kind, fresh, loaded, meta, this.deletions(),
    );
    // Local deletions for this kind have now been through a sync:
    // server deletion info (replaced every sync, and cleared there
    // when a diary is recreated) is authoritative from here on.
    for (const key of [...this.localDeletions])
      if (key.startsWith(kind + ":")) this.localDeletions.delete(key);
    if (!this.earlierLoaded.has(kind)) {
      // No earlier page loaded yet: paging starts at the snapshot
      // boundary, wherever it currently sits.
      this.cursors.set(kind, meta ? meta.cursor : inferMeta(kind, fresh).cursor);
    } else if (
      meta && !meta.complete && meta.cursor !== null &&
      fresh.length && loaded?.length &&
      !fresh.some((x) => loaded.some((y) => recordId[kind](y) === recordId[kind](x))) &&
      (meta.floor ?? "") > loaded.map(recordOrder[kind]).sort().at(-1)!
    ) {
      // The window jumped past everything loaded (a burst of new
      // records): reopen paging at the boundary so the gap between
      // the window and the loaded pages can be fetched. Retained
      // pages stay; mergeEarlier dedupes the overlap.
      this.earlierLoaded.delete(kind);
      this.cursors.set(kind, meta.cursor);
    }
    return items;
  }

  cursor(kind: RecordKind): string | null | undefined {
    return this.cursors.get(kind);
  }

  setCursor(kind: RecordKind, cursor: string | null): void {
    this.earlierLoaded.add(kind);
    this.cursors.set(kind, cursor);
  }

  // Advance every staged cursor together, after the caller has
  // merged the staged items into state in the same synchronous step.
  commitEarlier(staged: Map<RecordKind, StagedPage>): void {
    for (const [kind, page] of staged) this.setCursor(kind, page.next_cursor);
  }

  // Append an older history page (or an exact-day fetch) without
  // duplicating loaded records or resurrecting deleted ones.
  mergeEarlier<T>(
    kind: RecordKind,
    loaded: T[],
    items: T[],
  ): { items: T[]; added: number } {
    const seen = new Set(loaded.map(recordId[kind]));
    const extra = items.filter((x) => {
      const id = recordId[kind](x);
      return !seen.has(id) && !this.isDeleted(kind, id);
    });
    return { items: [...loaded, ...extra], added: extra.length };
  }
}

// One staged earlier page per kind. Fetching never mutates cursors
// or lists: if any kind fails mid-batch, nothing is committed and a
// retry refetches the whole batch, so no page can be skipped by a
// cursor that advanced past data that was never merged.
export type StagedPage = { items: any[]; next_cursor: string | null };

export async function stageEarlierPages(
  cache: SnapshotCache,
  kinds: RecordKind[],
  fetchPage: (kind: RecordKind, cursor: string) => Promise<StagedPage>,
): Promise<Map<RecordKind, StagedPage>> {
  const staged = new Map<RecordKind, StagedPage>();
  for (const kind of kinds) {
    const cursor = cache.cursor(kind);
    if (cursor === undefined) continue; // kind not in snapshot yet
    if (cursor === null) {
      staged.set(kind, { items: [], next_cursor: null });
      continue;
    }
    staged.set(kind, await fetchPage(kind, cursor));
  }
  return staged;
}
