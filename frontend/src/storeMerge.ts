// Snapshot sync must not wipe history pages already loaded, and must
// not leak one account's cache into another. Fresh snapshot wins for
// records it contains (edits/deletes of recent records propagate);
// older loaded records absent from the snapshot are retained. A
// tombstone set remembers ids deleted while loaded so they do not
// resurrect from the retained cache.
export function mergeList<T>(fresh: T[], loaded: T[] | undefined, key: (x: T) => string, tombstones: Set<string>): T[] {
  const freshKeys = new Set(fresh.map(key));
  const retained = (loaded || []).filter((x) => !freshKeys.has(key(x)) && !tombstones.has(key(x)));
  return [...fresh, ...retained];
}
export function noteDeletions<T>(before: T[] | undefined, fresh: T[], key: (x: T) => string, snapshotFloor: string | null, tombstones: Set<string>): void {
  // Only records at/above the snapshot floor can be judged deleted;
  // older ones may simply have fallen out of the snapshot window.
  if (!before || snapshotFloor === null) return;
  const freshKeys = new Set(fresh.map(key));
  for (const x of before) {
    const k = key(x);
    if (k >= snapshotFloor && !freshKeys.has(k)) tombstones.add(k);
  }
}
