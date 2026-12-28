// Immutable submission snapshots and their request ids.
//
// A request id belongs to one exact snapshot of the submitted content:
// retrying the identical snapshot (including after a lost response)
// reuses the id so the server dedupes; re-recording, swapping the
// attachment or editing any field produces a different content hash
// and therefore a new id, so a genuinely new voice/gift is never
// swallowed as a duplicate of an earlier one. The fingerprint hashes
// attachment bytes, never just file name + size: two recordings with
// the same name and length but different content must differ.

const encoder = new TextEncoder();

async function digest(parts: Uint8Array[]): Promise<string> {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.length;
  }
  if (globalThis.crypto?.subtle) {
    const hash = await crypto.subtle.digest("SHA-256", joined);
    return [...new Uint8Array(hash)]
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  // Non-secure-context fallback: FNV-1a over the same bytes. Still a
  // content hash (name/size collisions cannot occur), just weaker.
  let hash = 0xcbf29ce484222325n;
  for (const byte of joined) {
    hash ^= BigInt(byte);
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return "fnv" + hash.toString(16) + ":" + total;
}

// Length-prefixed fields keep field boundaries unambiguous.
function field(value: string): Uint8Array {
  const bytes = encoder.encode(value);
  return encoder.encode(bytes.length + ":" + value);
}

export async function fingerprintFormData(
  path: string,
  data: FormData,
): Promise<string> {
  const parts: Uint8Array[] = [field(path)];
  for (const [name, value] of data.entries()) {
    if (name === "request_id") continue;
    parts.push(field(name));
    if (typeof value === "string") {
      parts.push(field("s:" + value));
    } else {
      // Attachment identity is its type + bytes. The file name is not
      // stored server-side and must not distinguish identical content
      // or mask different content behind a shared name/size.
      const bytes = new Uint8Array(await value.arrayBuffer());
      parts.push(field("f:" + value.type + ":" + value.size + ":" + (await digest([bytes]))));
    }
  }
  return digest(parts);
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== "object")
    return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([name, v]) => name !== "request_id" && v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return (
    "{" +
    entries.map(([name, v]) => JSON.stringify(name) + ":" + canonical(v)).join(",") +
    "}"
  );
}

export async function fingerprintJson(
  path: string,
  body: unknown,
): Promise<string> {
  return digest([field(path), field(canonical(body ?? {}))]);
}

// Maps content fingerprints to the request id of the unconfirmed
// snapshot. Entries survive failures (so a retry reuses the id) and
// are cleared on confirmed success (so deliberately sending the same
// content again is a new submission) or on a 409 conflict (so the
// kept draft can be resubmitted under a fresh id).
export class SubmissionIds {
  private byFingerprint = new Map<string, string>();
  private byId = new Map<string, string>();

  assign(fingerprint: string, explicitId?: string): string {
    const pending = this.byFingerprint.get(fingerprint);
    if (pending) return pending;
    if (
      explicitId &&
      (!this.byId.has(explicitId) || this.byId.get(explicitId) === fingerprint)
    ) {
      this.byFingerprint.set(fingerprint, explicitId);
      this.byId.set(explicitId, fingerprint);
      return explicitId;
    }
    // No id yet, or the caller's draft id was already bound to
    // different content (edited after a lost response): mint a new
    // one for this snapshot instead of reusing the stale id.
    const id = crypto.randomUUID();
    this.byFingerprint.set(fingerprint, id);
    this.byId.set(id, fingerprint);
    return id;
  }

  confirm(fingerprint: string, id: string): void {
    this.release(fingerprint, id);
  }

  release(fingerprint: string, id: string): void {
    if (this.byFingerprint.get(fingerprint) === id)
      this.byFingerprint.delete(fingerprint);
    if (this.byId.get(id) === fingerprint) this.byId.delete(id);
  }

  clear(): void {
    this.byFingerprint.clear();
    this.byId.clear();
  }
}
