// Chat sync state: incremental cursor, history paging and read position
// are three separate things. Sending a message (which may jump the
// visible max id past unseen peer messages) must never advance the
// incremental cursor, and an incremental poll must never overwrite
// history paging state.
export type ChatMsg = { id: number; uid: number; kind: string; body: string; created: number; duration_ms?: number | null };

export class ChatSync {
  msgs: ChatMsg[] = [];
  syncCursor = 0; // highest id delivered by incremental/initial sync
  historyHasMore = false;
  historyCursor = 0; // oldest loaded id, for before= paging
  readUpTo = 0; // highest id actually seen by the user

  private merge(list: ChatMsg[]): ChatMsg[] {
    const byId = new Map(this.msgs.map((m) => [m.id, m]));
    // A re-delivered row may carry the stored duration the first copy
    // lacked: fill it in place, never insert a duplicate.
    for (const m of list) {
      const old = byId.get(m.id);
      if (old && old.duration_ms == null && m.duration_ms != null)
        old.duration_ms = m.duration_ms;
    }
    const fresh = list.filter((m) => !byId.has(m.id));
    if (fresh.length) this.msgs = [...this.msgs, ...fresh].sort((a, b) => a.id - b.id);
    if (this.msgs.length) this.historyCursor = this.msgs[0].id;
    return fresh;
  }
  // Initial latest page.
  applyInitial(list: ChatMsg[], hasMore: boolean): ChatMsg[] {
    const fresh = this.merge(list);
    this.historyHasMore = hasMore;
    if (list.length) this.syncCursor = Math.max(this.syncCursor, list[list.length - 1].id);
    return fresh;
  }
  // Incremental poll after syncCursor; has_more here is irrelevant to history.
  applyIncremental(list: ChatMsg[]): ChatMsg[] {
    const fresh = this.merge(list);
    if (list.length) this.syncCursor = Math.max(this.syncCursor, list[list.length - 1].id);
    return fresh;
  }
  // Own send response: visible, but does not move syncCursor, so peer
  // messages with lower ids are still fetched by the next poll.
  applySent(msg: ChatMsg): void {
    this.merge([msg]);
  }
  applyHistory(list: ChatMsg[], hasMore: boolean): ChatMsg[] {
    const fresh = this.merge(list);
    this.historyHasMore = hasMore;
    return fresh;
  }
  // Legacy voice backfill: update one bubble's seconds in place.
  // Deliberately touches neither cursors nor read position.
  setDuration(id: number, durationMs: number): boolean {
    const msg = this.msgs.find((m) => m.id === id);
    if (!msg || msg.duration_ms != null) return false;
    msg.duration_ms = durationMs;
    return true;
  }
  // Append more rows inside an already open day without touching historyHasMore.
  applyMore(list: ChatMsg[]): ChatMsg[] {
    return this.merge(list);
  }
  // Jump to a specific day: replace visible rows, keep syncCursor/readUpTo intact.
  applyDay(list: ChatMsg[], hasMore: boolean): ChatMsg[] {
    const uniq = new Map<number, ChatMsg>();
    for (const m of list) uniq.set(m.id, m);
    this.msgs = [...uniq.values()].sort((a, b) => a.id - b.id);
    this.historyCursor = this.msgs.length ? this.msgs[0].id : 0;
    this.historyHasMore = hasMore;
    return list;
  }
  // Clear visible rows before loading the latest page again; keep cursors monotonic.
  reset(): void {
    this.msgs = [];
    this.historyHasMore = false;
    this.historyCursor = 0;
  }
  // Only messages actually on screen (contiguous from syncCursor down
  // is guaranteed by polling) may be marked read.
  // Cap a DOM-visible id by the contiguous sync position: an own
  // sent message rendered past an unsynced peer message must not
  // mark that peer message read.
  readCap(visibleId: number): number {
    return Math.min(visibleId, this.syncCursor);
  }
  visibleReadId(atBottom: boolean, hidden: boolean): number {
    if (hidden || !atBottom) return this.readUpTo;
    this.readUpTo = Math.max(this.readUpTo, this.syncCursor);
    return this.readUpTo;
  }
}
