export type ImageItem = { id: number; created: number; [k: string]: any };

export function beijingDay(nowMs = Date.now()): string {
  return new Date(nowMs + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

export type ImageListState = {
  items: ImageItem[];
  hasMore: boolean;
  cursor: { created: number; id: number } | null;
};

// Keyset paging by (created DESC, id DESC): never duplicate ids, and advance
// cursor to the oldest loaded row only (never beyond the page boundary).
export function mergeImagePage(
  current: Pick<ImageListState, "items" | "cursor">,
  incoming: ImageItem[],
  hasMore: boolean,
  append: boolean,
): ImageListState {
  const seen = new Set<number>(append ? current.items.map((m) => m.id) : []);
  const merged: ImageItem[] = append ? [...current.items] : [];
  for (const m of incoming) {
    if (seen.has(m.id)) continue;
    seen.add(m.id);
    merged.push(m);
  }
  merged.sort((a, b) => b.created - a.created || b.id - a.id);
  const last = merged[merged.length - 1];
  return {
    items: merged,
    hasMore: !!hasMore && incoming.length > 0,
    cursor: last ? { created: last.created, id: last.id } : null,
  };
}
