// Each press creates a session; release/cancel/hide/mode-switch/unmount
// invalidates it, so a late getUserMedia resolution releases its stream
// immediately and never starts recording or sends.
export class RecorderSession {
  private seq = 0;
  private active = 0;
  begin(): number { this.active = ++this.seq; return this.active; }
  invalidate(): void { this.active = 0; }
  isLive(id: number): boolean { return id !== 0 && id === this.active; }
  // Resolve a pending permission request: live -> keep stream,
  // stale -> stop every track right away.
  settle<T extends { getTracks(): { stop(): void }[] }>(id: number, stream: T): T | null {
    if (this.isLive(id)) return stream;
    stream.getTracks().forEach((t) => t.stop());
    return null;
  }
}
