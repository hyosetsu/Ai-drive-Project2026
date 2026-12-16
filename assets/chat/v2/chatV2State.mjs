const storageKey = 'chatV2.seat';

export function createChatState() {
  let credential;
  try {
    const stored = JSON.parse(sessionStorage.getItem(storageKey));
    if (stored && /^[1-9][0-9]{0,18}$/.test(stored.roomId) && /^[\w-]{43}$/.test(stored.token)) {
      credential = { roomId: stored.roomId, token: stored.token, leaving: stored.leaving === true };
    }
  } catch { /* Invalid or unavailable storage has no recoverable seat. */ }

  const messages = new Map();
  return {
    credential,
    admission: undefined,
    deadline: undefined,
    cursor: '0',
    messages,
    store(value) {
      if (value) sessionStorage.setItem(storageKey, JSON.stringify(value));
      else {
        try { sessionStorage.removeItem(storageKey); } catch { /* Storage became unavailable. */ }
      }
      this.credential = value;
    },
    begin(roomId) {
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      const token = btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
      this.store({ roomId, token, leaving: false });
    },
    admit(data) {
      this.admission = data;
      this.deadline = performance.now() + Math.max(0, Date.parse(data.endsAt) - Date.parse(data.serverNow));
      this.snapshot(data);
    },
    snapshot(data) {
      messages.clear();
      this.cursor = data.cursor;
      this.merge(data.messages);
    },
    merge(entries) {
      for (const entry of entries) messages.set(entry.id, entry);
      const sorted = [...messages.values()].sort((a, b) => BigInt(a.seq) < BigInt(b.seq) ? -1 : a.seq === b.seq ? 0 : 1);
      for (const entry of sorted.slice(0, Math.max(0, sorted.length - 200))) messages.delete(entry.id);
    },
    apply(batch) {
      if (!this.admission || batch.roomId !== this.admission.roomId || batch.generation !== this.admission.generation) return false;
      const entries = batch.messages.filter(entry => BigInt(entry.seq) > BigInt(this.cursor));
      let cursor = BigInt(this.cursor);
      for (const entry of entries) if (BigInt(entry.seq) !== ++cursor) return false;
      if (entries.length && batch.cursor !== String(cursor)) return false;
      this.merge(entries);
      this.cursor = String(cursor);
      return true;
    },
  };
}
