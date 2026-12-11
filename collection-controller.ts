import { messagePreview, renderCollectionPage } from './archive';
import { renderSearchPage, searchFloors, type SearchRow } from './floor-search';
import { roleOf, type createMessageAccess } from './message-access';
import type { createBookmarks } from './bookmarks';

export type CollectionMode = 'replies' | 'bookmarks' | 'search';
const settings = {
  replies: { title: '回复目录', placeholder: '搜索楼层、角色或内容' },
  bookmarks: { title: '收藏夹', placeholder: '搜索备注、楼层或正文' },
  search: { title: '搜索楼层', placeholder: '输入楼层号、角色名或正文关键词' },
};

export function createCollectionController({ page, doc, ui, messages, bookmarks, hideUser, visible, status }: {
  page: Window; doc: Document; ui: Record<string, any>;
  messages: ReturnType<typeof createMessageAccess>;
  bookmarks: ReturnType<typeof createBookmarks>;
  hideUser: () => boolean; visible: () => boolean; status: (message: string) => void;
}) {
  let mode: CollectionMode = 'replies';
  let current = false;
  let pageIndex = 0, request = 0, timer = 0;
  let rows: ReturnType<typeof messages.list> | null = null;
  let search: { key: string; rows: SearchRow[] } | null = null;
  const candidates = new Map<number, string>();
  const allow = (role: string) => !hideUser() || role !== '用户';
  const include = (row: SearchRow) =>
    allow(row.role) && (!ui.hideBookmarks.checked || !bookmarks.has(row.id));

  const render = async () => {
    if (!visible()) return;
    const run = ++request;
    current = false;
    candidates.clear();
    const query = ui.search.value;
    const needle = query.trim().toLocaleLowerCase();
    try {
      if (mode === 'search') {
        const key = JSON.stringify([query, hideUser(), ui.hideBookmarks.checked]);
        if (search?.key !== key) {
          ui.previous.disabled = ui.next.disabled = true;
          ui.page.textContent = '正在搜索…';
          ui.list.replaceChildren();
          const matches = await searchFloors(rows ??= messages.list(), query, include,
            () => run !== request || !visible(),
            () => new Promise(resolve => page.setTimeout(resolve, 0)));
          if (!matches || run !== request || !visible()) return;
          search = { key, rows: matches };
        }
        pageIndex = renderSearchPage(doc, ui, search.rows, pageIndex, query);
        current = true;
        return;
      }
      if (mode === 'replies') {
        rows ??= messages.list(true);
        const filtered = rows.filter(row => include(row) && (!needle ||
          `${row.id} ${row.name} ${row.role}`.toLocaleLowerCase().includes(needle) ||
          row.swipes.some(text => text.toLocaleLowerCase().includes(needle))));
        pageIndex = renderCollectionPage(doc, ui, filtered, pageIndex, '层', rows.length ? '没有匹配的楼层' : '没有多版本回复', row => ({
          id: row.id, title: `${bookmarks.has(row.id) ? '★ ' : ''}${row.id} 楼 · ${row.name || row.role}`,
          meta: `${row.role} · ${row.swipes.length} 个版本`,
          preview: messagePreview(row.swipes[row.current] ?? row.text),
        }));
        current = true;
        return;
      }
      const saved = bookmarks.list().sort((a, b) => a.entry.floor - b.entry.floor).flatMap(item => {
        const { entry, linked } = item;
        try {
          const message = messages.readMessage(entry.floor);
          const role = roleOf(message);
          const text = message.mes ?? '';
          if (linked && !allow(role)) return [];
          return [{ ...item, role, text }];
        } catch {
          return [{ ...item, linked: false, role: '消息暂不可读', text: '' }];
        }
      });
      const filtered = saved.filter(({ entry, linked, role, text }) => !needle ||
        `${entry.floor} ${entry.title} ${role}`.toLocaleLowerCase().includes(needle) ||
        (linked && text.toLocaleLowerCase().includes(needle)));
      pageIndex = renderCollectionPage(doc, ui, filtered, pageIndex, '条收藏', saved.length ? '没有匹配的收藏' : '还没有收藏消息',
        ({ entry, index, linked, role, text }) => {
          const candidate = !linked && !entry.signature && allow(role) && messages.bookmarkIdentity(entry.floor);
          if (candidate) candidates.set(index, candidate.signature);
          return {
            id: linked ? entry.floor : undefined,
            reviewIndex: candidate ? index : undefined,
            title: entry.title || `${entry.floor} 楼`,
            meta: linked ? `第 ${entry.floor} 楼 · ${role}` : candidate ? `旧收藏 · 点此确认关联第 ${entry.floor} 楼` : '收藏楼层待确认',
            preview: linked || candidate ? messagePreview(text) : '',
          };
        });
      current = true;
    } catch {
      if (run !== request || !visible()) return;
      renderCollectionPage(doc, ui, [], 0, '层', '暂时无法读取楼层', () => ({ title: '', meta: '', preview: '' }));
    }
  };
  const defer = (delay: number) => {
    request++;
    page.clearTimeout(timer);
    if (visible()) timer = page.setTimeout(() => void render(), delay);
  };
  const clear = () => {
    request++;
    current = false;
    page.clearTimeout(timer);
    rows = search = null;
    candidates.clear();
  };
  return {
    open(next: CollectionMode) {
      clear();
      mode = next;
      pageIndex = 0;
      ui.search.value = '';
      ui.search.placeholder = settings[next].placeholder;
      ui.hideBookmarks.closest('label').hidden = next === 'bookmarks';
      void render();
      return settings[next].title;
    },
    clear,
    invalidate() { rows = search = null; current = false; defer(100); },
    get current() { return current; },
    input() { pageIndex = 0; defer(150); },
    filter() { pageIndex = 0; defer(0); },
    move(delta: number) { pageIndex += delta; void render(); },
    review(index: number) {
      const item = bookmarks.list().find(row => row.index === index);
      const signature = candidates.get(index);
      if (!item || !signature || item.linked || item.entry.signature) return;
      if (!page.confirm(`把这条旧收藏关联到当前第 ${item.entry.floor} 楼？请先核对卡片显示的正文。`)) return;
      if (bookmarks.relink(index, signature)) { void render(); return item.entry.floor; }
      status('楼层已变化，请重新确认收藏。');
      void render();
    },
  };
}
