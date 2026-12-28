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
