// Herdr's localStorage is synchronous and survives a mod reload. Save the edit
// in its own event, not in a timer or close(): those can be cancelled on reload.
// Storage belongs to this mod + props, and the key is also specific to this chat.
const empty = () => ({ text: "", images: [], tokens: [] });
const snapshot = (d) => ({
  text: typeof d?.text === "string" ? d.text : "",
  images: Array.isArray(d?.images) ? d.images.filter((c) => typeof c?.path === "string" && c.path) : [],
  tokens: Array.isArray(d?.tokens) ? d.tokens : [],
});

export class DraftJournal {
  constructor(storage, chat) {
    this.storage = storage;
    this.key = `composer-draft.v1:${chat}`;
  }

  read() {
    const raw = this.storage.getItem(this.key);
    if (!raw) return { draft: empty(), sending: [] };
    const { draft, sending } = JSON.parse(raw);
    return { draft: snapshot(draft), sending: Array.isArray(sending) ? sending : [] };
  }

  update(change) {
    const doc = this.read();
    change(doc);
    if (doc.draft.text || doc.draft.images.length || doc.sending.length) this.storage.setItem(this.key, JSON.stringify(doc));
    else this.storage.removeItem(this.key);
  }

  save(draft) { this.update((doc) => { doc.draft = snapshot(draft); }); }
  sending(id, draft) { this.update((doc) => { doc.sending.push({ id, ...snapshot(draft) }); }); }
  sent(id) { this.update((doc) => { doc.sending = doc.sending.filter((d) => d.id !== id); }); }

  // If a reload interrupted submission, return the text for editing. Don't
  // resend automatically: the old host may already have accepted it.
  recover() {
    const { draft, sending } = this.read();
    if (!sending.length) return { ...draft, interrupted: false };
    const merged = { ...draft, images: [...draft.images], tokens: [...draft.tokens] };
    for (const item of sending) {
      const next = snapshot(item);
      if (next.text) {
        const offset = merged.text.length + (merged.text ? 2 : 0);
        merged.text += (merged.text ? "\n\n" : "") + next.text;
        merged.tokens.push(...next.tokens.map(({ token, range }) => ({ token, range: { start: offset + range.start, end: offset + range.end } })));
      }
      merged.images.push(...next.images);
    }
    this.update((doc) => { doc.draft = merged; doc.sending = []; });
    return { ...merged, interrupted: true };
  }
}
