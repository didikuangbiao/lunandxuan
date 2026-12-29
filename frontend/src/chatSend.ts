export type Snap = { kind: string; body: string; file?: File; id: string; duration_ms?: number };

export function buildChatForm(snap: Snap): FormData {
  const fd = new FormData();
  fd.append("kind", snap.kind);
  fd.append("body", snap.body);
  fd.append("request_id", snap.id);
  if (snap.file) fd.append("file", snap.file);
  if (snap.duration_ms) fd.append("duration_ms", String(snap.duration_ms));
  return fd;
}

export type SubmitResult = "sent" | "busy" | "failed";

// Client-side idempotency guard: concurrent submits of the same request_id only
// run one POST; once POST succeeds, that id never POSTs again on this page.
export class ChatSender {
  private inflight = new Set<string>();
  private done = new Set<string>();
  private postFn: (snap: Snap) => Promise<boolean>;
  constructor(postFn: (snap: Snap) => Promise<boolean>) { this.postFn = postFn; }
  async submit(snap: Snap): Promise<SubmitResult> {
    if (this.done.has(snap.id)) return "sent";
    if (this.inflight.has(snap.id)) return "busy";
    this.inflight.add(snap.id);
    try {
      const ok = await this.postFn(snap);
      if (ok) {
        this.done.add(snap.id);
        if (this.done.size > 2000) {
          const oldest = this.done.values().next().value;
          if (oldest !== undefined) this.done.delete(oldest);
        }
        return "sent";
      }
      return "failed";
    } finally {
      this.inflight.delete(snap.id);
    }
  }
}
