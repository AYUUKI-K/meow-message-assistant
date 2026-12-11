import { bookmarkSignature } from './bookmarks';

type HostMessage = {
  name?: string; mes?: string; send_date?: string; swipes?: unknown[];
  swipe_id?: number; is_user?: boolean; is_system?: boolean;
  role?: string; extra?: { type?: string };
};
type HelperMessage = {
  message_id: number; name?: string; message?: string; swipes?: unknown[]; swipe_id?: number;
  role?: string; is_hidden?: boolean; extra?: HostMessage['extra'];
};
type GetMessages = (range: string | number, options?: { role?: string; include_swipes?: boolean }) => HelperMessage[];
declare const getChatMessages: GetMessages | undefined;
type MessageAccessOptions = {
  page: Window & typeof globalThis;
  context: () => { chat?: HostMessage[] } | null;
  lastId: () => number;
};

export function roleOf(message: HostMessage) {
  if (message.is_user || message.role === 'user') return '用户';
  if (message.role === 'system' || message.extra?.type === 'narrator' || (!message.role && message.is_system)) return '系统';
  return '助手';
}

function helperMessage(item: HelperMessage): HostMessage {
  const swipe = item.swipes?.[item.swipe_id ?? 0];
  return {
    name: item.name, mes: typeof swipe === 'string' ? swipe : item.message ?? '',
    swipes: item.swipes, swipe_id: item.swipe_id, role: item.role,
    is_user: item.role === 'user', is_system: item.is_hidden || item.role === 'system', extra: item.extra,
  };
}

function normalize(message: HostMessage) {
  const swipes = message.swipes?.length ? message.swipes.map(text => typeof text === 'string' ? text : '') : [message.mes ?? ''];
  const swipe_id = Math.max(0, Math.min(swipes.length - 1, Math.trunc(Number(message.swipe_id) || 0)));
  if (typeof message.mes === 'string' && message.mes) swipes[swipe_id] = message.mes;
  return { ...message, swipes, swipe_id, mes: swipes[swipe_id], cached: false };
}
export type ReaderMessage = ReturnType<typeof normalize>;

/** Reads stored swipes without changing the selected swipe or loading more chat floors. */
export function createMessageAccess({ page, context, lastId }: MessageAccessOptions) {
  const cache = new Map<number, ReturnType<typeof normalize>>();
  const getMessages: GetMessages = (id, options) => {
    if (typeof getChatMessages === 'function') return getChatMessages(id, options);
    return (page as any).TavernHelper?.getChatMessages?.(id, options) ?? [];
  };
  const native = () => context()?.chat;

  const readMessage = (id: number) => {
    const messages = native();
    let message = messages?.[id];
    if (Array.isArray(messages) && !message) throw new Error(`无法读取 ${id} 楼的数据。`);
    const cached = cache.get(id);
    if (!message) {
      let item: HelperMessage | undefined;
      try {
        item = getMessages(id, { include_swipes: true })[0];
      } catch (error) {
        if (cached) return { ...cached, cached: true };
        throw error;
      }
      if (item?.message_id === id) message = helperMessage(item);
    }
    if (!message) throw new Error(`无法读取 ${id} 楼的数据。`);
    const result = normalize(message);
    cache.delete(id);
    cache.set(id, result);
    if (cache.size > 12) cache.delete(cache.keys().next().value!);
    return result;
  };

  const nearestAssistant = (limit = lastId()) => {
    const items = native();
    if (Array.isArray(items)) {
      for (let id = Math.min(limit, items.length - 1); id >= 0; id--) {
        if (items[id] && roleOf(items[id]) === '助手' && !items[id].is_system) return id;
      }
    } else {
      if (limit < 0) return null;
      const messages = getMessages(`0-${limit}`, { role: 'assistant' });
      for (let index = messages.length - 1; index >= 0; index--) {
        if (!messages[index].is_hidden) return messages[index].message_id;
      }
    }
    return null;
  };

  const list = (withSwipes = false) => {
    const messages = native();
    const last = lastId();
    const project = (message: HostMessage, id: number) => ({
      id, name: message.name ?? '', role: roleOf(message),
      text: message.mes ?? String(message.swipes?.[message.swipe_id ?? 0] ?? ''),
      swipes: withSwipes ? normalize(message).swipes : [],
      current: Math.max(0, Math.min((message.swipes?.length ?? 1) - 1, Math.trunc(Number(message.swipe_id) || 0))),
    });
    if (Array.isArray(messages)) return messages.flatMap((message, id) =>
      message && (!withSwipes || (message.swipes?.length ?? 0) > 1) ? [project(message, id)] : []);
    return last < 0 ? [] : getMessages(`0-${last}`, { include_swipes: withSwipes })
      .filter(message => !withSwipes || (message.swipes?.length ?? 0) > 1)
      .map(message => project(helperMessage(message), message.message_id));
  };
  const bookmarkIdentity = (id: number) => {
    const message = native()?.[id];
    if (message) return { signature: bookmarkSignature(message), reference: message };
    try {
      const result = readMessage(id);
      return result.cached ? null : { signature: bookmarkSignature(result) };
    } catch { return null; }
  };
  return { readMessage, list, nearestAssistant, bookmarkIdentity, clear: () => cache.clear() };
}
