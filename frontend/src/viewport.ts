// Pure helpers for chat visible-area sizing, unit-tested in
// frontend/tests/viewport.mjs. Keyboard state comes from visual-viewport
// shrink, never from focus alone.

export const KEYBOARD_SHRINK_PX = 120;

export function keyboardOpen(maxVvHeight: number, vvHeight: number): boolean {
  return maxVvHeight - vvHeight > KEYBOARD_SHRINK_PX;
}

// Nav occupation measured from its top edge to the layout-viewport bottom.
// The nav's own bottom offset already includes the safe-area inset, so
// callers must not add env(safe-area-inset-bottom) again.
export function navReserve(innerHeight: number, navTop: number | null): number {
  if (navTop === null) return 0;
  return Math.max(0, Math.round(innerHeight - navTop));
}

export function chatReserve(
  maxVvHeight: number,
  vvHeight: number,
  innerHeight: number,
  navTop: number | null,
): number {
  return keyboardOpen(maxVvHeight, vvHeight) ? 0 : navReserve(innerHeight, navTop);
}

// Scroll restoration across a visual-viewport resize (keyboard open/
// close, candidate bar, sticker/voice panel, rotation). Capture the
// pre-layout state, then compute the post-layout scrollTop: stuck to
// bottom stays stuck; history reading keeps the same anchor gap.
export type ScrollAnchor = { wasBottom: boolean; gap: number };
export function captureAnchor(scrollHeight: number, scrollTop: number, clientHeight: number): ScrollAnchor {
  return { wasBottom: scrollHeight - scrollTop - clientHeight < 120, gap: scrollHeight - scrollTop };
}
export function restoredScrollTop(anchor: ScrollAnchor, scrollHeight: number): number {
  return anchor.wasBottom ? scrollHeight : Math.max(0, scrollHeight - anchor.gap);
}
