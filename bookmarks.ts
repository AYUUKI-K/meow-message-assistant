export type BookmarkRecord = { floor: number; title: string; signature?: string; detached?: boolean };
type Entry = BookmarkRecord & { reference?: object };
type MessageRef = { reference?: object; signature: string };

function validFloor(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** Use all of the initial text without persisting a second copy of the message. */
export function bookmarkSignature(message: { name?: string; send_date?: string; is_user?: boolean; mes?: string; swipes?: unknown[] }) {
  const text = typeof message.swipes?.[0] === 'string' ? message.swipes[0] : message.mes ?? '';
  let first = 2166136261, second = 0x9e3779b9;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    first = Math.imul(first ^ code, 16777619);
    second = Math.imul(second ^ code, 0x85ebca6b);
  }
  return JSON.stringify([message.send_date ?? '', message.name ?? '', !!message.is_user, text.length, first, second]);
}

export function createBookmarks(
  storage: () => Storage,
  read: (floor: number) => MessageRef | null,
  floors: () => readonly number[],
  nativeMessages?: () => readonly object[] | undefined,
) {
  let chat = '';
  let entries: Entry[] = [];
  let resolved = new Map<number, Entry>();
  const key = () => `meow-message-bookmarks-v2:${chat}`;
  const save = () => {
    try {
      storage().setItem(key(), JSON.stringify(entries.map(({ floor, title, signature, detached }) => ({ floor, title, signature, detached }))));
    } catch { /* Keep the current session usable when storage is unavailable. */ }
  };
  const match = () => {
    const previously = [...resolved.keys()];
    resolved = new Map();
    const identifiable = entries.filter(entry => entry.signature && !entry.detached);
    const refs = new Map<object, number>();
    const matches = new Map<string, number[]>();
    const native = nativeMessages?.();
    const signatures = new Set(identifiable.filter(entry => !entry.reference).map(entry => entry.signature));
    if (native && identifiable.some(entry => entry.reference)) {
      native.forEach((message, floor) => { if (message) refs.set(message, floor); });
    }
    if (signatures.size || (!native && identifiable.length)) {
      for (const floor of floors()) {
        const item = read(floor);
        if (!item) continue;
        if (item.reference) refs.set(item.reference, floor);
        if (!signatures.has(item.signature)) continue;
        const hits = matches.get(item.signature) ?? [];
        hits.push(floor);
        matches.set(item.signature, hits);
      }
    }
    let changed = false;
    for (const entry of identifiable) {
      const candidates = matches.get(entry.signature!);
      // Once tracked in this session, a missing object means the old floor may have been deleted.
      const floor = entry.reference ? refs.get(entry.reference) : candidates?.length === 1 ? candidates[0] : undefined;
      if (floor === undefined) {
        if (entry.reference) {
          entry.detached = true;
          entry.reference = undefined;
          changed = true;
        }
        continue;
      }
      if (resolved.has(floor)) continue;
      const item = read(floor)!;
      changed ||= entry.floor !== floor || entry.signature !== item.signature;
      entry.floor = floor;
      entry.signature = item.signature;
      entry.reference = item.reference;
      resolved.set(floor, entry);
    }
    if (changed) save();
    return [...new Set([...previously, ...resolved.keys()])];
  };

  return {
    load(identity: string) {
      chat = identity;
      entries = [];
      resolved.clear();
      try {
        const store = storage();
        const saved = store.getItem(key());
        if (saved !== null) {
          const list = JSON.parse(saved);
          if (Array.isArray(list)) entries = list.filter(item => item && validFloor(item.floor) &&
            typeof item.title === 'string' && (item.signature === undefined || typeof item.signature === 'string'));
        } else {
          const legacy = JSON.parse(store.getItem(`meow-message-bookmarks-v1:${chat}`) ?? '[]');
          entries = Array.isArray(legacy)
            ? legacy.filter(validFloor).map(floor => ({ floor, title: '' }))
            : Object.entries(legacy ?? {}).flatMap(([floor, title]) =>
              /^\d+$/.test(floor) && validFloor(Number(floor)) ? [{ floor: Number(floor), title: typeof title === 'string' ? title : '' }] : []);
        }
      } catch { /* A malformed store does not affect the chat. */ }
      match();
    },
    reconcile: match,
    refresh(floor: number) {
      const entry = resolved.get(floor);
      if (!entry) return [];
      const item = read(floor);
      if (!item || (entry.reference ? item.reference !== entry.reference : item.signature !== entry.signature)) return match();
      if (item.signature !== entry.signature) {
        entry.signature = item.signature;
        save();
      }
      return [floor];
    },
    has: (floor: number) => resolved.has(floor),
    title: (floor: number) => resolved.get(floor)?.title ?? '',
    list: () => entries.map((entry, index) => ({ entry, index, linked: resolved.get(entry.floor) === entry })),
    toggle(floor: number, title: string) {
      const existing = resolved.get(floor);
      if (existing) {
        entries.splice(entries.indexOf(existing), 1);
        resolved.delete(floor);
      } else {
        const item = read(floor);
        if (!item) return;
        const entry = { floor, title, ...item };
        entries.push(entry);
        resolved.set(floor, entry);
      }
      save();
    },
    rename(floor: number, title: string) {
      const entry = resolved.get(floor);
      if (!entry) return;
      entry.title = title;
      save();
    },
    relink(index: number, candidate: string) {
      const entry = entries[index];
      if (!entry || resolved.has(entry.floor)) return false;
      const item = read(entry.floor);
      if (!item || item.signature !== candidate) return false;
      Object.assign(entry, item);
      delete entry.detached;
      resolved.set(entry.floor, entry);
      save();
      return true;
    },
  };
}
