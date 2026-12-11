import { createBookmarks } from './bookmarks';
import { createCollectionController, type CollectionMode } from './collection-controller';
import { createMessageAccess, type ReaderMessage } from './message-access';
import { createReaderView } from './reader-view';
import { createMessageRenderer } from './message-renderer';
import { contentTop as getContentTop, findCurrentFloor, viewportBounds } from './positioning';
import { createAssistantUi } from './ui';
import { createAutoReader } from './auto-reader';
import { bindDockDrag } from './dock-drag';
import { createNativeTheme } from './native-theme';
import { loadReadingPreferences, saveReadingPreferences, createUserMessageVisibility } from './reading-preferences';
import { createGenerationReturn } from './generation-return';
import { createMessageTopReturn } from './message-top';
import { createScrollDiagnostics, scrollGeometry } from './scroll-diagnostics';

const KEY = '__birdFloorNavigator_v1__';
const POSITION_KEY = 'bird-floor-position-v1';

export function startAssistant(): void {
  let page: any;
  try {
    page = window.parent;
    void page.document.body;
  } catch (error) {
    console.error('[喵喵消息助手] 无法访问酒馆主页面', error);
    return;
  }
  const doc: Document = page.document;
  page[KEY]?.destroy();
  const cleanups = [];
  let disposed = false;
  let history = [];
  let busy = false;
  let generation = 0;
  let frame = 0;
  let scanPending = false;
  let observedLast = -1;
  let readerState: { id: number; message: ReaderMessage; swipeId: number; raw: boolean; text: string; reference?: object } | null = null;
  let generating = false;
  let refreshTimer = 0;
  let archiveMode = false;
  let layoutFrame = 0;
  let chat = null;
  let messages = [];
  let identity = '';
  let bookmarkTitleFloor: number | null = null;
  let highlighted = null;
  let highlightTimer = 0;
  let position = null;
  try {
    position = JSON.parse(page.localStorage.getItem(POSITION_KEY));
  } catch (_) {
    /* 存储不可用时使用默认位置 */
  }

  const { host, shadow, $, ui, reader, archive } = createAssistantUi(doc);
  const readerTools = $('.reader-tools');
  const readerToolsToggle = $('.reader-tools-toggle');
  const readerHead = $('.reader-head');
  const readerActions = $('.reader-actions');
  let compactTools = false;
  const setReaderTools = (open: boolean) => {
    readerTools.hidden = archiveMode || (compactTools && !open);
    readerToolsToggle.setAttribute('aria-expanded', String(compactTools && open));
    if (!open) reader.settings.open = false;
  };
  let toastTimer = 0;
  const listen = (target, type, fn, options) => {
    target.addEventListener(type, fn, options);
    cleanups.push(() => target.removeEventListener(type, fn, options));
  };
  const preferences = loadReadingPreferences(page);
  const userVisibility = createUserMessageVisibility(doc);
  cleanups.push(() => userVisibility.destroy());
  shadow.querySelectorAll<HTMLInputElement>('.pref-hide-user').forEach(input => input.checked = preferences.hideUser);
  shadow.querySelectorAll<HTMLInputElement>('.pref-return-top').forEach(input => input.checked = preferences.returnTop);
  const nativeTheme = createNativeTheme(page, host, () => {
    try {
      const inside = reader.frame.contentDocument;
      if (inside) {
        nativeTheme.syncReader(inside);
        messageRenderer.syncDocumentTheme(inside);
      }
    } catch (_) {
      /* 等待正文载入 */
    }
  });
  const applyTheme = nativeTheme.update;
  cleanups.push(() => nativeTheme.destroy());
  const context = () => {
    try {
      return page.SillyTavern?.getContext?.() ?? (typeof SillyTavern !== 'undefined' ? SillyTavern : null);
    } catch (_) {
      return null;
    }
  };
  const chatKey = ctx => (ctx ? `${ctx.characterId ?? ''}|${ctx.groupId ?? ''}|${ctx.getCurrentChatId?.() ?? ''}` : '');
  const isBookmarked = (id: number) => bookmarks.has(id);
  const getBookmarkTitle = (id: number) => bookmarks.title(id);
  const findNeighborId = (from, delta) => {
    const last = lastId();
    for (let id = from + delta; id >= 0 && id <= last; id += delta)
      if (!isHiddenUser(id) && (!reader.skipBookmarks.checked || !isBookmarked(id))) return id;
    return null;
  };
  const floorId = el => Number(el.getAttribute('mesid'));
  const floorElement = id => chat?.querySelector(`.mes[mesid="${id}"]`);
  const isHiddenUser = id => {
    if (!preferences.hideUser) return false;
    const message = context()?.chat?.[id];
    if (message) return !!message.is_user;
    const element = floorElement(id);
    if (element) return element.getAttribute('is_user') === 'true' || element.dataset.role === 'user';
    try { return !!readMessage(id).is_user; } catch { return false; }
  };
  const readerDocument = () => readerView.document();
  let continueReading = false;
  const autoPause = $('.auto-float');
  const autoReader = createAutoReader({
    page,
    target: () => {
      if (disposed || archiveMode || !ui.panel.hidden) return null;
      if (!readerState) return chat;
      return readerView.loading ? undefined : readerDocument()?.scrollingElement as HTMLElement ?? null;
    },
    surface: () => readerState ? reader.frame : chat,
    onEnd: async signal => {
      if (!continueReading || !readerState || archiveMode || busy || disposed) return false;
      const nextId = findNeighborId(readerState.id, 1);
      if (nextId === null) return false;
      return new Promise<boolean>(resolve => {
        let readyTimer: number | undefined;
        const finish = (ok: boolean) => {
          page.clearTimeout(timeout);
          page.clearTimeout(readyTimer);
          reader.frame.removeEventListener('load', loaded);
          signal.removeEventListener('abort', cancel);
          resolve(ok && !disposed && readerState?.id === nextId);
        };
        const cancel = () => finish(false);
        const loaded = () => {
          page.clearTimeout(readyTimer);
          readyTimer = page.setTimeout(() => finish(!readerView.loading), 0);
        };
        const timeout = page.setTimeout(() => finish(false), 5000);
        signal.addEventListener('abort', cancel, { once: true });
        reader.frame.addEventListener('load', loaded);
        goTo(nextId, generation, true, 0, { focus: false }).catch(() => finish(false));
      });
    },
    onChange: (running, speed) => {
      shadow.querySelectorAll<HTMLButtonElement>('.auto-toggle').forEach(button => {
        button.textContent = running ? '暂停阅读' : '自动阅读';
        button.setAttribute('aria-pressed', String(running));
      });
      shadow.querySelectorAll<HTMLSelectElement>('.auto-speed').forEach(select => select.value = String(speed));
      const pauseParent = running && readerState ? reader.panel : ui.wrap;
      if (autoPause.parentElement !== pauseParent) pauseParent.append(autoPause);
      autoPause.hidden = !running;
      if (!running) schedule();
    },
  });
  const hideReader = () => {
    collections.clear();
    autoReader.pause();
    readerView.hide();
    readerState = null;
    archiveMode = false;
    reader.panel.hidden = reader.mask.hidden = true;
    setReaderTools(false);
  };
  const currentFloor = () => findCurrentFloor(page, doc, chat, messages);
  const contentTop = el => (chat ? getContentTop(chat, el) : 0);
  const showStatus = message => {
    ui.status.textContent = message;
    if (ui.panel.hidden) {
      ui.toast.textContent = message;
      ui.toast.hidden = false;
      page.clearTimeout(toastTimer);
      toastTimer = page.setTimeout(() => {
        ui.toast.hidden = true;
      }, 3500);
    }
  };
  const lastId = () => {
    const ctx = context();
    if (Array.isArray(ctx?.chat)) return ctx.chat.length - 1;
    try {
      if (typeof getLastMessageId === 'function') return getLastMessageId();
    } catch (_) {
      /* 暂无聊天 */
    }
    return messages.reduce((max, el) => Math.max(max, floorId(el)), -1);
  };
  const updateMessageBookmarkButton = (button, id) => {
    const saved = isBookmarked(id);
    button.classList.toggle('fa-solid', saved);
    button.classList.toggle('fa-regular', !saved);
    button.classList.toggle('meow-bookmarked', saved);
    button.style.color = saved ? 'var(--SmartThemeQuoteColor, #d8a13b)' : '';
    button.title = saved ? '取消收藏' : '收藏此楼';
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-pressed', String(saved));
  };
  const syncMessageBookmarkButton = message => {
    const menu = message?.querySelector('.extraMesButtons');
    const id = Number(message?.getAttribute('mesid'));
    if (!menu || !Number.isSafeInteger(id) || id < 0) return;
    let button = menu.querySelector('.meow-message-bookmark-action');
    if (!button) {
      button = doc.createElement('div');
      button.className = 'mes_button meow-message-bookmark-action fa-regular fa-bookmark';
      button.setAttribute('role', 'button');
      button.setAttribute('tabindex', '0');
      menu.prepend(button);
    }
    updateMessageBookmarkButton(button, id);
  };
  const syncMessageBookmarkButtons = (root = chat) => {
    if (!root) return;
    if (root.matches?.('.mes[mesid]')) syncMessageBookmarkButton(root);
    root.querySelectorAll('.mes[mesid]').forEach(syncMessageBookmarkButton);
  };
  const update = () => {
    if (disposed) return;
    const ctx = context(),
      nextKey = chatKey(ctx);
    if (nextKey !== identity) {
      identity = nextKey;
      bookmarks.load(identity);
      syncMessageBookmarkButtons();
      history = [];
      generation++;
      messageAccess.clear();
      readerView.clearCache();
      ui.status.textContent = '';
      hideReader();
    }
    const el = readerState ? null : currentFloor(),
      id = readerState ? readerState.id : el ? floorId(el) : null,
      last = lastId();
    observedLast = last;
    const setText = (el, value) => {
      if (el.textContent !== value) el.textContent = value;
    };
    setText(ui.floor, id === null ? '—' : `${id} 楼`);
    setText(
      ui.location,
      last < 0 ? '暂无聊天' : `${readerState ? '正在阅读' : '当前'} ${id === null ? '—' : id} 楼 · 共 ${last + 1} 层`,
    );
    ui.up.disabled =
      ui.down.disabled =
      ui.panelUp.disabled =
      ui.panelDown.disabled =
        busy || archiveMode || !(el || readerState);
    ui.go.disabled = busy || last < 0;
    ui.view.disabled = ui.swipes.disabled = busy || last < 0;
    ui.viewBookmarks.disabled = busy || last < 0;
    $('.view-search').disabled = busy || last < 0;
    $('.reader-search').disabled = busy;
    ui.back.disabled = ui.return.disabled = busy || !history.length;
    setText(ui.return.querySelector('span'), history.length ? `返回 ${history.at(-1).id} 楼` : '返回');
    if (ui.panel.getAttribute('aria-busy') !== String(busy)) ui.panel.setAttribute('aria-busy', String(busy));
    reader.previous.disabled = busy || archiveMode || !readerState || findNeighborId(readerState.id, -1) === null;
    reader.next.disabled = busy || archiveMode || !readerState || findNeighborId(readerState.id, 1) === null;
    reader.bookmark.disabled = busy || archiveMode || !readerState;
    reader.bookmark.setAttribute('aria-pressed', String(!!readerState && isBookmarked(readerState.id)));
    reader.bookmark.textContent = readerState && isBookmarked(readerState.id) ? '★ 已收藏' : '☆ 收藏';
    reader.bookmarkTitle.disabled = busy || archiveMode || !readerState;
    reader.bookmarks.disabled = busy || archiveMode || !readerState;
    const titleFloor = readerState?.id ?? null;
    if (titleFloor !== bookmarkTitleFloor) {
      bookmarkTitleFloor = titleFloor;
      reader.bookmarkTitle.value = titleFloor === null ? '' : getBookmarkTitle(titleFloor);
    } else if (readerState && shadow.activeElement !== reader.bookmarkTitle) {
      const savedTitle = isBookmarked(readerState.id) ? getBookmarkTitle(readerState.id) : '';
      if (reader.bookmarkTitle.value !== savedTitle) reader.bookmarkTitle.value = savedTitle;
    }
    updateSwipeControls();
  };
  const schedule = () => {
    if (!frame && !disposed)
      frame = page.requestAnimationFrame(() => {
        frame = 0;
        if (scanPending) {
          scanPending = false;
          messages = chat
            ? [...chat.querySelectorAll('.mes[mesid]')].filter(el => /^\d+$/.test(el.getAttribute('mesid')))
            : [];
        }
        update();
      });
  };
  const scan = () => {
    syncMessageBookmarkButton(floorElement(lastId()));
    scanPending = true;
    schedule();
  };
  const snapshot = () => {
    if (readerState)
      return {
        id: readerState.id,
        mode: 'reader',
        swipeId: readerState.swipeId,
        raw: readerState.raw,
        offset: readerDocument()?.scrollingElement?.scrollTop ?? 0,
        message: readerState.reference,
        key: identity,
      };
    const el = currentFloor();
    if (!el) return null;
    const id = floorId(el);
    return { id, mode: 'chat', offset: chat.scrollTop - contentTop(el), message: context()?.chat?.[id], key: identity };
  };
  const saveHistory = entry => {
    if (entry) {
      history.push(entry);
      if (history.length > 30) history.shift();
    }
  };
  const closePanel = (focus = false) => {
    ui.panel.hidden = true;
    ui.wrap.classList.add('shelved');
    ui.wrap.classList.remove('panel-open');
    ui.wrap.classList.remove('rail-expanded');
    reader.panel.inert = false;
    ui.rail.inert = viewportBounds(page).width <= 600;
    ui.dockHandle.inert = !reader.panel.hidden;
    ui.dockHandle.setAttribute('aria-expanded', 'false');
    ui.dockHandle.setAttribute('aria-label', '展开侧边按钮');
    ui.dockHandle.title = '展开侧边按钮';
    ui.bird.setAttribute('aria-expanded', 'false');
    requestPlace();
    if (focus) {
      if (viewportBounds(page).width <= 600) ui.dockHandle.focus({ preventScroll: true });
      else ui.bird.focus({ preventScroll: true });
    }
  };
  const togglePanel = () => {
    autoReader.pause();
    if (!ui.panel.hidden) {
      closePanel(true);
      return;
    }
    ui.panel.hidden = false;
    ui.wrap.classList.remove('shelved');
    ui.wrap.classList.add('panel-open');
    ui.wrap.classList.remove('rail-expanded');
    reader.panel.inert = true;
    ui.rail.inert = true;
    ui.dockHandle.inert = true;
    reader.settings.open = false;
    ui.toast.hidden = true;
    ui.status.textContent = '';
    ui.bird.setAttribute('aria-expanded', 'true');
    update();
    place();
    if (viewportBounds(page).width > 600) {
      ui.input.focus({ preventScroll: true });
      ui.input.select();
    } else ui.panel.focus({ preventScroll: true });
  };
  function requestPlace() {
    if (!layoutFrame && !disposed)
      layoutFrame = page.requestAnimationFrame(() => {
        layoutFrame = 0;
        place();
      });
  }
  function place() {
    const bounds = viewportBounds(page);
    const mobile = bounds.width <= 600;
    const short = bounds.height < 450;
    const compact = mobile || short;
    ui.wrap.classList.toggle('mobile', mobile);
    if (!mobile) ui.wrap.classList.remove('rail-expanded');
    const overlayOpen = !ui.panel.hidden || !reader.panel.hidden;
    ui.wrap.classList.toggle('panel-open', overlayOpen);
    const railExpanded = mobile && ui.wrap.classList.contains('rail-expanded') && !overlayOpen;
    ui.rail.inert = (mobile && !railExpanded) || overlayOpen;
    ui.dockHandle.hidden = !mobile;
    ui.dockHandle.inert = !mobile || overlayOpen;
    ui.dockHandle.setAttribute('aria-expanded', String(railExpanded));
    ui.dockHandle.setAttribute('aria-label', railExpanded ? '收起侧边按钮' : '展开侧边按钮');
    ui.dockHandle.title = railExpanded ? '收起侧边按钮' : '展开侧边按钮';
    ui.wrap.classList.toggle('shelved', ui.panel.hidden);
    ui.wrap.classList.toggle('compact', compact);
    ui.wrap.classList.toggle('short', short);
    const height = $('.rail').offsetHeight;
    const width = bounds.width,
      winHeight = bounds.height;
    const x = Number.isFinite(position?.x) ? position.x * width : width - 74;
    const y = Number.isFinite(position?.y) ? position.y * winHeight : winHeight * 0.42;
    const dockWidth = 48;
    const left = bounds.x + (mobile ? width - dockWidth : Math.max(8, Math.min(width - 66, x)));
    const top = bounds.y + Math.max(8, Math.min(Math.max(8, winHeight - height - 12), y));
    host.style.left = `${left}px`;
    host.style.top = `${top}px`;
    host.style.right = 'auto';
    const onLeft = left - bounds.x < width / 2;
    ui.wrap.classList.toggle('left', onLeft);
    $('.bottom').hidden = mobile;
    if (mobile) {
      ui.panel.style.left = `${bounds.x}px`;
      ui.panel.style.top = `${bounds.y}px`;
      ui.panel.style.width = `${width}px`;
      ui.panel.style.height = `${winHeight}px`;
      ui.panel.style.maxHeight = 'none';
    } else {
      const panelWidth = Math.min(360, width - 32);
      ui.panel.style.width = `${panelWidth}px`;
      ui.panel.style.height = 'auto';
      ui.panel.style.maxHeight = `${winHeight - 32}px`;
      const panelLeft = onLeft ? left + 70 : left - panelWidth - 12;
      ui.panel.style.left = `${Math.max(bounds.x + 16, Math.min(bounds.x + width - panelWidth - 16, panelLeft))}px`;
      ui.panel.style.top = `${Math.max(bounds.y + 16, Math.min(top, bounds.y + winHeight - ui.panel.offsetHeight - 16))}px`;
    }
    const toastWidth = ui.toast.offsetWidth || 220;
    ui.toast.style.left = `${Math.max(8, Math.min(width - toastWidth - 8, onLeft ? left + 70 : left - toastWidth - 12)) - left}px`;
    ui.toast.style.right = 'auto';
    ui.side.textContent = onLeft ? '移到右侧' : '移到左侧';
    if (readerState || archiveMode) {
      const readerWidth = mobile ? width : Math.min(1040, width - 64);
      const readerHeight = mobile ? winHeight : Math.min(900, winHeight - (short ? 24 : 64));
      reader.panel.style.left = `${bounds.x + (width - readerWidth) / 2}px`;
      reader.panel.style.top = `${bounds.y + (winHeight - readerHeight) / 2}px`;
      reader.panel.style.width = `${readerWidth}px`;
      reader.panel.style.height = `${readerHeight}px`;
      const nextCompactTools = compact && !archiveMode;
      if (nextCompactTools !== compactTools) {
        compactTools = nextCompactTools;
        readerToolsToggle.hidden = !compactTools;
        if (compactTools) readerActions.prepend(reader.latest);
        else readerHead.insertBefore(reader.latest, readerToolsToggle);
        setReaderTools(false);
      }
      if (!compactTools) readerTools.hidden = archiveMode;
      readerTools.style.setProperty(
        '--tools-room',
        `${Math.max(0, reader.panel.clientHeight - readerHead.offsetHeight - $('.reader-swipes').offsetHeight - 8)}px`,
      );
      $('.reader-options').style.setProperty(
        '--settings-room',
        `${Math.max(44, reader.panel.clientHeight - readerActions.offsetTop - readerActions.offsetHeight - 14)}px`,
      );
    }
  }
  const persistPosition = () => {
    const r = host.getBoundingClientRect();
    const bounds = viewportBounds(page);
    position = { x: (r.left - bounds.x) / bounds.width, y: (r.top - bounds.y) / bounds.height };
    try {
      page.localStorage.setItem(POSITION_KEY, JSON.stringify(position));
    } catch (_) {
      /* 非必要设置 */
    }
  };
  const scrollTo = top => {
    // 即时定位避免长距离动画经过很多楼层，也避免“返回”保存动画中途的位置。
    if (typeof page.jQuery === 'function') page.jQuery(chat).stop(true);
    chat.scrollTo({ top: Math.max(0, Math.min(chat.scrollHeight - chat.clientHeight, top)), behavior: 'instant' });
    schedule();
  };
  const flash = el => {
    clearHighlight();
    const value = el.style.getPropertyValue('outline'),
      priority = el.style.getPropertyPriority('outline');
    el.style.setProperty('outline', '2px solid #83b3a2', 'important');
    highlighted = { el, value, priority };
    highlightTimer = page.setTimeout(clearHighlight, 1100);
  };
  function clearHighlight() {
    if (highlighted) {
      const { el, value, priority } = highlighted;
      if (value) el.style.setProperty('outline', value, priority);
      else el.style.removeProperty('outline');
      highlighted = null;
    }
    page.clearTimeout(highlightTimer);
  }
  const messageAccess = createMessageAccess({ page, context, lastId });
  const { readMessage, nearestAssistant } = messageAccess;
  const bookmarks = createBookmarks(() => page.localStorage, messageAccess.bookmarkIdentity,
    () => Array.from({ length: lastId() + 1 }, (_, id) => id), () => {
      const chat = context()?.chat;
      return Array.isArray(chat) ? chat : undefined;
    });
  const collections = createCollectionController({ page, doc, ui: archive, messages: messageAccess, bookmarks,
    hideUser: () => preferences.hideUser, visible: () => archiveMode && !disposed, status: showStatus });
  const reconcileBookmarks = () => {
    for (const id of bookmarks.reconcile()) syncMessageBookmarkButton(floorElement(id));
  };
  function updateSwipeControls() {
    if (!readerState) return;
    const { message, swipeId } = readerState;
    reader.swipePrevious.disabled = busy || swipeId <= 0;
    reader.swipeNext.disabled = busy || swipeId >= message.swipes.length - 1;
    reader.swipeCurrent.disabled = busy;
    reader.raw.disabled = reader.refresh.disabled = busy;
    const state =
      (generating ? ' · 生成中' : '') + (message.cached ? ' · 缓存' : swipeId === message.swipe_id ? ' · 已选' : '');
    const count = `${swipeId + 1} / ${message.swipes.length}${state}`;
    if (reader.swipeCount.textContent !== count) reader.swipeCount.textContent = count;
    reader.raw.setAttribute('aria-pressed', String(readerState.raw));
    reader.raw.textContent = readerState.raw ? '预览' : '原文';
  }
  const messageRenderer = createMessageRenderer({ page, doc, host, reader, context, lastId });
  const readerView = createReaderView({
    doc, host, frame: reader.frame, renderer: messageRenderer,
    depthKey: id => JSON.stringify([reader.ignoreDepth.checked, reader.bodyOnly.checked,
      reader.start.value, reader.end.value, reader.ignoreDepth.checked ? 0 : messageRenderer.depthAfter(id)]),
    themeCss: nativeTheme.readerCss,
    onError: showStatus,
    onLoad(inside) {
      nativeTheme.syncReader(inside);
      messageRenderer.mountDocuments(inside, {
        onInteraction: () => {
          reader.settings.open = false;
          if (compactTools) setReaderTools(false);
          autoReader.pause();
        },
        onEscape: () => {
          if (reader.settings.open) closeSettings();
          else if (!closeReaderTools()) exitReader();
        },
      });
      inside.addEventListener('pointerdown', autoReader.pause, { passive: true });
      inside.addEventListener('wheel', autoReader.pause, { passive: true });
      inside.addEventListener('keydown', event => {
        if ([' ', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)) autoReader.pause();
      });
      // 在阅读窗口内点击链接不会替换消息，避免丢失返回锚点。
      inside.addEventListener('click', event => {
        reader.settings.open = false;
        if (compactTools) setReaderTools(false);
        if (event.composedPath().some(el => el.tagName === 'A')) event.preventDefault();
      });
      inside.addEventListener('keydown', event => {
        if (event.key === 'Escape') {
          event.preventDefault();
          if (reader.settings.open) closeSettings();
          else if (!closeReaderTools()) exitReader();
        }
      });
    },
  });
  applyTheme();
  const showReader = (id: number, message: ReaderMessage, offset = 0,
    options: { swipeId?: number; raw?: boolean; focus?: boolean } = {}) => {
    const swipeId = Math.max(
      0,
      Math.min(
        message.swipes.length - 1,
        options.swipeId ?? (readerState?.id === id ? readerState.swipeId : message.swipe_id),
      ),
    );
    const raw = options.raw ?? (readerState?.id === id ? readerState.raw : false);
    const text = message.swipes[swipeId] ?? '';
    const html = readerView.compose(id, message, swipeId, raw);
    readerState = { id, message, swipeId, raw, text, reference: context()?.chat?.[id] };
    archiveMode = false;
    collections.clear();
    archive.panel.hidden = true;
    reader.frame.hidden = false;
    $('.reader-swipes').hidden = $('.reader-actions').hidden = false;
    $('.reader-auto').hidden = false;
    reader.panel.hidden = reader.mask.hidden = false;
    reader.title.textContent = `第 ${id} 楼${message.name ? ` · ${message.name}` : ''}`;
    readerView.show(html, offset);
    closePanel();
    ui.toast.hidden = true;
    if (options.focus !== false) reader.panel.focus({ preventScroll: true });
    schedule();
  };
  const goTo = async (id, token, preferReader = false, offset = 0, options = {}) => {
    if (disposed || token !== generation) throw new Error('聊天已切换，本次跳转已取消。');
    let el = !preferReader && !isHiddenUser(id) && floorElement(id);
    // 只有明确开启原生虚拟聊天的 TauriTavern 才允许宿主跳转，普通酒馆不批量加载。
    const virtual = page.__TAURITAVERN__?.api?.chatSurface?.isManagedOwnershipRequired?.() === true;
    if (!el && !preferReader && virtual && !isHiddenUser(id)) {
      const helper = page.TavernHelper;
      const jump = typeof triggerSlash === 'function' ? triggerSlash : helper?.triggerSlash?.bind(helper);
      if (jump) {
        await jump(`/chat-jump ${id}`);
        el = floorElement(id);
      }
    }
    if (disposed || token !== generation) throw new Error('聊天已切换，本次跳转已取消。');
    if (el) {
      if (!el.getClientRects().length || el.getBoundingClientRect().height <= 0)
        throw new Error(`${id} 楼当前被隐藏，请先在酒馆中显示该楼层。`);
      hideReader();
      closePanel(true);
      scrollTo(contentTop(el) + offset);
      flash(el);
      return;
    }
    showReader(id, readMessage(id), preferReader ? offset : 0, options);
  };
  const runNavigation = async action => {
    if (busy || disposed) return;
    update();
    const token = generation;
    busy = true;
    update();
    try {
      await action(token);
    } catch (error) {
      if (!disposed) showStatus(error.message || '跳转失败，请重试。');
    } finally {
      busy = false;
      if (!disposed) {
        schedule();
        update();
        place();
      }
    }
  };
  const go = () =>
    runNavigation(async token => {
      const raw = ui.input.value.trim().replace(/[０-９]/g, char => String.fromCharCode(char.charCodeAt(0) - 0xfee0));
      const match = /^(?:第\s*)?(\d+)\s*(?:楼|层)?$/.exec(raw);
      const id = match ? Number(match[1]) : NaN;
      if (!Number.isSafeInteger(id) || id < 0 || id > lastId()) {
        ui.input.setAttribute('aria-invalid', 'true');
        showStatus(`请输入 0～${Math.max(0, lastId())} 之间的楼层号。`);
        ui.input.focus({ preventScroll: true });
        return;
      }
      ui.input.removeAttribute('aria-invalid');
      const before = snapshot();
      showStatus(`正在前往 ${id} 楼…`);
      await goTo(id, token);
      if (disposed || token !== generation) return;
      saveHistory(before);
      showStatus(`已到 ${id} 楼`);
    });
  const back = () =>
    runNavigation(async token => {
      const entry = history.at(-1);
      if (!entry || entry.key !== identity) return;
      let id = entry.id;
      if (entry.message) {
        id = context()?.chat?.indexOf(entry.message) ?? -1;
        if (id < 0) {
          history.pop();
          throw new Error('原来的楼层已被删除，无法恢复该位置。');
        }
      }
      showStatus(`正在返回 ${id} 楼…`);
      await goTo(id, token, entry.mode === 'reader', entry.offset, { swipeId: entry.swipeId, raw: entry.raw });
      if (disposed || token !== generation) return;
      history.pop();
    });
  const edge = bottom => {
    if (busy) return;
    update();
    if (readerState) {
      const scrolling = readerDocument()?.scrollingElement;
      if (!scrolling) return;
      const target = bottom ? Math.max(0, scrolling.scrollHeight - scrolling.clientHeight) : 0;
      if (Math.abs(scrolling.scrollTop - target) < 2) return;
      saveHistory(snapshot());
      scrolling.scrollTop = target;
      update();
      return;
    }
    const el = currentFloor();
    if (!el) {
      showStatus('请先打开一个聊天。');
      return;
    }
    const before = snapshot();
    const top = getContentTop(chat, el, bottom);
    if (Math.abs(chat.scrollTop - Math.max(0, Math.min(chat.scrollHeight - chat.clientHeight, top))) < 2) return;
    saveHistory(before);
    scrollTo(top);
    update();
  };
  listen(ui.bird, 'click', () => {
    togglePanel();
  });
  listen(ui.dockHandle, 'click', () => {
    if (!ui.panel.hidden) return;
    const expanded = !ui.wrap.classList.contains('rail-expanded');
    ui.wrap.classList.toggle('rail-expanded', expanded);
    ui.rail.inert = !expanded;
    ui.dockHandle.setAttribute('aria-expanded', String(expanded));
    ui.dockHandle.setAttribute('aria-label', expanded ? '收起侧边按钮' : '展开侧边按钮');
    ui.dockHandle.title = expanded ? '收起侧边按钮' : '展开侧边按钮';
  });
  listen(ui.up, 'click', () => edge(false));
  listen(ui.down, 'click', () => edge(true));
  listen(ui.panelUp, 'click', () => {
    closePanel(true);
    edge(false);
  });
  listen(ui.panelDown, 'click', () => {
    closePanel(true);
    edge(true);
  });
  listen(ui.back, 'click', back);
  listen(ui.return, 'click', back);
  const readerNeighbor = delta =>
    runNavigation(async token => {
      if (!readerState) return;
      const before = snapshot(), id = findNeighborId(readerState.id, delta);
      if (id === null) return;
      await goTo(id, token, true);
      saveHistory(before);
    });
  const exitReader = () => {
    if (busy) return;
    while (history.at(-1)?.mode === 'reader') history.pop();
    if (history.length) back();
    else {
      hideReader();
      update();
      place();
    }
    ui.bird.focus({ preventScroll: true });
  };
  listen(reader.previous, 'click', () => readerNeighbor(-1));
  listen(reader.next, 'click', () => readerNeighbor(1));
  listen(reader.exit, 'click', exitReader);
  listen(reader.mask, 'click', exitReader);
  const changeReaderSettings = () =>
    runNavigation(async token => {
      if (readerState && !archiveMode)
        await goTo(readerState.id, token, true, readerDocument()?.scrollingElement?.scrollTop ?? 0);
    });
  for (const field of [reader.ignoreDepth, reader.bodyOnly, reader.skipBookmarks, reader.start, reader.end])
    listen(field, 'change', changeReaderSettings);
  listen(reader.bookmark, 'click', () => {
    if (!readerState || archiveMode) return;
    const id = readerState.id;
    bookmarks.toggle(id, reader.bookmarkTitle.value.trim());
    collections.invalidate();
    syncMessageBookmarkButton(floorElement(id));
    update();
  });
  listen(reader.bookmarkTitle, 'input', () => {
    if (!readerState || !isBookmarked(readerState.id)) return;
    bookmarks.rename(readerState.id, reader.bookmarkTitle.value.trim());
    collections.invalidate();
  });
  listen(doc, 'click', event => {
    const action = event.target?.closest?.('.meow-message-bookmark-action');
    if (!action || !chat?.contains(action)) return;
    event.preventDefault();
    event.stopPropagation();
    const message = action.closest('.mes[mesid]');
    const id = Number(message?.getAttribute('mesid'));
    if (!Number.isSafeInteger(id) || id < 0) return;
    bookmarks.toggle(id, '');
    collections.invalidate();
    updateMessageBookmarkButton(action, id);
    update();
    showStatus(isBookmarked(id) ? `已收藏第 ${id} 楼，可在喵喵助手的收藏夹中添加备注。` : `已取消第 ${id} 楼的收藏。`);
  });
  listen(doc, 'keydown', event => {
    const action = event.target?.closest?.('.meow-message-bookmark-action');
    if (!action || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    action.click();
  });
  const chooseSwipe = value =>
    runNavigation(async token => {
      if (!readerState || archiveMode) return;
      const before = snapshot();
      await goTo(readerState.id, token, true, 0, { swipeId: value, raw: readerState.raw });
      saveHistory(before);
    });
  listen(reader.swipePrevious, 'click', () => chooseSwipe(readerState.swipeId - 1));
  listen(reader.swipeNext, 'click', () => chooseSwipe(readerState.swipeId + 1));
  listen(reader.swipeCurrent, 'click', () => chooseSwipe(readMessage(readerState.id).swipe_id));
  listen(reader.raw, 'click', () =>
    runNavigation(async token => {
      if (readerState) await goTo(readerState.id, token, true, 0, { raw: !readerState.raw });
    }),
  );
  const refreshReader = () => {
    if (busy || disposed || !readerState || archiveMode) return;
    try {
      const native = context()?.chat;
      const id = readerState.reference && Array.isArray(native) ? native.indexOf(readerState.reference) : readerState.id;
      if (id < 0) {
        exitReader();
        showStatus('正在阅读的消息已删除。');
        return;
      }
      const message = readMessage(id);
      const swipeId = Math.min(readerState.swipeId, message.swipes.length - 1);
      if (id !== readerState.id || message.swipes[swipeId] !== readerState.text)
        showReader(id, message, readerDocument()?.scrollingElement?.scrollTop ?? 0, { swipeId, raw: readerState.raw, focus: false });
      else {
        readerState = { ...readerState, message, swipeId };
        updateSwipeControls();
      }
    } catch (error) {
      showStatus(error.message);
    }
  };
  const scheduleRefresh = () => {
    if (refreshTimer || disposed) return;
    refreshTimer = page.setTimeout(
      () => {
        refreshTimer = 0;
        refreshReader();
      },
      generating ? 400 : 120,
    );
  };
  listen(reader.refresh, 'click', () =>
    runNavigation(async token => {
      if (!readerState || archiveMode) return;
      readerView.clearCache();
      await goTo(readerState.id, token, true, readerDocument()?.scrollingElement?.scrollTop ?? 0, { focus: false });
    }),
  );
  const openMessage = (previous = false, latest = false) =>
    runNavigation(async token => {
      const visible = readerState?.id ?? (currentFloor() ? floorId(currentFloor()) : lastId());
      const id = previous || latest ? nearestAssistant(generating || latest ? lastId() : visible) : visible;
      if (id === null || id < 0) throw new Error('当前没有可查看的消息。');
      const before = snapshot(),
        message = readMessage(id);
      const options = previous ? { swipeId: Math.max(0, message.swipe_id - 1), raw: false } : { raw: false };
      await goTo(id, token, true, 0, options);
      saveHistory(before);
    });
  listen(ui.view, 'click', () => openMessage());
  listen(ui.swipes, 'click', () => openMessage(true));
  listen(reader.latest, 'click', () => openMessage(false, true));
  const openCollection = (mode: CollectionMode) => {
    if (busy) return;
    autoReader.pause();
    setReaderTools(false);
    $('.reader-auto').hidden = true;
    update();
    if (!readerState && !archiveMode) saveHistory(snapshot());
    archiveMode = true;
    reader.panel.hidden = reader.mask.hidden = false;
    archive.panel.hidden = false;
    reader.frame.hidden = true;
    $('.reader-swipes').hidden = $('.reader-actions').hidden = true;
    reader.title.textContent = collections.open(mode);
    closePanel();
    update();
    place();
    archive.search.focus({ preventScroll: true });
  };
  const openArchive = () => openCollection('replies');
  const openBookmarks = () => openCollection('bookmarks');
  const openSearch = () => openCollection('search');
  listen($('.view-search'), 'click', openSearch);
  listen($('.reader-search'), 'click', openSearch);
  listen($('.copy-scroll-diagnostics'), 'click', async () => {
    const report = scrollDiagnostics.report();
    const text = $('.scroll-diagnostics-text');
    text.value = report;
    try {
      await page.navigator.clipboard.writeText(report);
      showStatus('回顶诊断已复制，仅含楼层编号和页面尺寸。');
    } catch {
      text.hidden = false;
      text.focus({ preventScroll: true });
      text.select();
      let copied = false;
      try { copied = doc.execCommand('copy'); } catch { /* Manual copy remains available. */ }
      showStatus(copied ? '回顶诊断已复制。' : '请长按下方诊断文字，选择全部并复制。');
    }
  });
  for (const [selector, key] of [['.pref-hide-user', 'hideUser'], ['.pref-return-top', 'returnTop']] as const)
    shadow.querySelectorAll<HTMLInputElement>(selector).forEach(input => listen(input, 'change', () => {
      const anchor = currentFloor();
      const offset = anchor && chat ? chat.scrollTop - contentTop(anchor) : 0;
      preferences[key] = input.checked;
      if (key === 'returnTop' && !input.checked) generationReturn.cancel();
      shadow.querySelectorAll<HTMLInputElement>(selector).forEach(other => other.checked = input.checked);
      saveReadingPreferences(page, preferences);
      if (key === 'hideUser') {
        userVisibility.apply(chat, preferences.hideUser);
        if (anchor?.getClientRects().length) scrollTo(contentTop(anchor) + offset);
        collections.filter();
        scan();
      }
      update();
    }));
  listen($('.view-archive'), 'click', openArchive);
  listen($('.reader-archive'), 'click', openArchive);
  listen(reader.bookmarks, 'click', openBookmarks);
  listen(ui.viewBookmarks, 'click', openBookmarks);
  listen(archive.search, 'input', collections.input);
  listen(archive.hideBookmarks, 'change', collections.filter);
  listen(archive.previous, 'click', () => collections.move(-1));
  listen(archive.next, 'click', () => collections.move(1));
  listen(archive.list, 'click', event => {
    const card = event.target.closest('.history-card');
    if (!card || !collections.current) return;
    if (card.dataset.bookmarkReview !== undefined) {
      const floor = collections.review(Number(card.dataset.bookmarkReview));
      if (floor !== undefined) { syncMessageBookmarkButton(floorElement(floor)); update(); }
      return;
    }
    if (!/^\d+$/.test(card.dataset.floor ?? '')) return;
    runNavigation(async token => {
      const before = readerState ? snapshot() : null;
      await goTo(Number(card.dataset.floor), token, true, 0, { raw: false });
      saveHistory(before);
    });
  });
  const menu = doc.querySelector('#extensionsMenu');
  if (menu) {
    const item = doc.createElement('div');
    item.id = 'bird-message-history-menu';
    item.className = 'extension_container';
    const button = doc.createElement('div');
    button.className = 'list-group-item flex-container flexGap5';
    button.setAttribute('role', 'button');
    button.tabIndex = 0;
    button.setAttribute('aria-label', '打开喵喵回复目录');
    const icon = doc.createElement('div');
    icon.className = 'fa-fw fa-solid fa-list extensionsMenuExtensionButton';
    icon.setAttribute('aria-hidden', 'true');
    const label = doc.createElement('span');
    label.textContent = '喵喵回复目录';
    button.append(icon, label);
    item.appendChild(button);
    menu.appendChild(item);
    listen(button, 'click', openArchive);
    cleanups.push(() => item.remove());
  }
  listen($('form'), 'submit', event => {
    event.preventDefault();
    go();
  });
  listen(ui.input, 'input', () => ui.input.removeAttribute('aria-invalid'));
  listen($('.close'), 'click', () => closePanel(true));
  listen(ui.side, 'click', () => {
    position = {
      x: ui.wrap.classList.contains('left') ? 1 : 0,
      y: host.getBoundingClientRect().top / page.innerHeight,
    };
    place();
    persistPosition();
  });
  function closeSettings() {
    reader.settings.open = false;
    reader.settings.querySelector('summary').focus({ preventScroll: true });
  }
  function closeReaderTools() {
    if (!compactTools || readerTools.hidden || reader.panel.hidden) return false;
    setReaderTools(false);
    readerToolsToggle.focus({ preventScroll: true });
    return true;
  }
  listen(readerToolsToggle, 'click', () => setReaderTools(readerTools.hidden));
  listen(doc, 'pointerdown', event => {
    const path = event.composedPath();
    if (reader.settings.open && !path.includes(reader.settings)) reader.settings.open = false;
    if (compactTools && !readerTools.hidden && !path.includes(readerTools) && !path.includes(readerToolsToggle)) setReaderTools(false);
    if (!path.includes(host)) {
      if (!ui.panel.hidden) closePanel();
      if (ui.wrap.classList.contains('rail-expanded')) {
        ui.wrap.classList.remove('rail-expanded');
        place();
      }
    }
    if (!path.some(el => el instanceof page.Element && (el.classList.contains('auto-controls') || el.classList.contains('auto-float')))) autoReader.pause();
  }, { capture: true, passive: true });
  listen(doc, 'wheel', autoReader.pause, { passive: true });
  listen(doc, 'visibilitychange', () => { if (doc.hidden) autoReader.pause(); });
  listen(page, 'blur', () => {
    autoReader.pause();
    page.setTimeout(() => {
      if (doc.activeElement?.tagName === 'IFRAME' && !host.contains(doc.activeElement)) {
        ui.wrap.classList.remove('rail-expanded');
        requestPlace();
      }
    }, 0);
  });
  shadow.querySelectorAll('.auto-toggle').forEach(button => listen(button, 'click', () => {
    if (autoReader.running) { autoReader.pause(); return; }
    if (archiveMode) return;
    closePanel();
    if (compactTools) setReaderTools(false);
    autoReader.start();
  }));
  shadow.querySelectorAll('.auto-speed').forEach(select => {
    (select as HTMLSelectElement).value = String(autoReader.speed);
    listen(select, 'change', () => autoReader.setSpeed(Number((select as HTMLSelectElement).value)));
  });
  shadow.querySelectorAll('.auto-continue').forEach(input => listen(input, 'change', () => {
    continueReading = (input as HTMLInputElement).checked;
    shadow.querySelectorAll<HTMLInputElement>('.auto-continue').forEach(other => other.checked = continueReading);
  }));
  listen(autoPause, 'click', autoReader.pause);
  listen(doc, 'keydown', event => {
    if (event.key === 'Escape' || ([' ', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key) &&
      !event.composedPath().some(el => el instanceof page.Element && el.classList.contains('auto-controls')))) autoReader.pause();
    if (event.key === 'Tab' && !ui.panel.hidden) {
      const controls = [...ui.panel.querySelectorAll('button:not(:disabled),input:not(:disabled),select,summary,textarea')].filter(
        el => el.getClientRects().length,
      );
      const first = controls[0],
        last = controls.at(-1),
        active = shadow.activeElement;
      if (
        controls.length &&
        (!ui.panel.contains(active) || active === ui.panel || (event.shiftKey ? active === first : active === last))
      ) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus({ preventScroll: true });
      }
    }
    if (event.key === 'Escape') {
      if (reader.settings.open) {
        event.preventDefault();
        closeSettings();
      } else if (!ui.panel.hidden) {
        event.preventDefault();
        closePanel(true);
      } else if (closeReaderTools()) {
        event.preventDefault();
      } else if (readerState || archiveMode) {
        event.preventDefault();
        exitReader();
      }
    }
  });
  cleanups.push(bindDockDrag({
    controls: [ui.bird, ui.dockHandle], host,
    enabled: () => !busy && ui.panel.hidden && reader.panel.hidden,
    verticalOnly: () => viewportBounds(page).width <= 600,
    touchHoldMs: control => control === ui.dockHandle && viewportBounds(page).width <= 600 ? 180 : 0,
    onMove: (dx, dy, origin) => {
      const bounds = viewportBounds(page);
      position = { x: (origin.left + dx - bounds.x) / bounds.width, y: (origin.top + dy - bounds.y) / bounds.height };
      requestPlace();
    },
    onEnd: () => { place(); persistPosition(); },
  }));
  listen(page, 'resize', () => {
    requestPlace();
    schedule();
  });
  if (typeof page.ResizeObserver === 'function') {
    const panelObserver = new page.ResizeObserver(requestPlace);
    panelObserver.observe(ui.panel);
    cleanups.push(() => panelObserver.disconnect());
  }
  if (page.visualViewport) {
    listen(page.visualViewport, 'resize', requestPlace);
    listen(page.visualViewport, 'scroll', requestPlace);
  }
  const scrollDiagnostics = createScrollDiagnostics((id?: number) => {
    const visible = currentFloor();
    return {
      enabled: preferences.returnTop, busy, archiveMode, readerOpen: !!readerState,
      latestStoredId: lastId(), visibleId: visible ? floorId(visible) : null,
      ...scrollGeometry(page, chat, id === undefined ? null : floorElement(id)),
    };
  });
  const messageTopReturn = createMessageTopReturn(page, (phase, message) =>
    scrollDiagnostics.record(phase, floorId(message)));
  cleanups.push(() => messageTopReturn.destroy());
  const generationReturn = createGenerationReturn({
    page,
    identity: () => chatKey(context()),
    enabled: () => !disposed && preferences.returnTop,
    cancelReturn: () => messageTopReturn.cancel(),
    output: (requestedId?: number) => {
      const id = requestedId ?? nearestAssistant();
      if (id === null) return null;
      try {
        const message = readMessage(id);
        if (message.is_user || message.is_system || message.extra?.type === 'narrator') return null;
        return { id, text: message.mes, swipe: message.swipe_id };
      } catch { return null; }
    },
    returnTo: id => {
      scrollDiagnostics.record('return-request', id);
      if (disposed || busy || archiveMode) return true;
      if (readerState) {
        if (readerState.id !== id) return true;
        page.clearTimeout(refreshTimer);
        refreshTimer = 0;
        goTo(id, generation, true, 0, { focus: false }).catch(() => {});
      } else {
        const element = floorElement(id);
        if (element?.getClientRects().length) {
          autoReader.pause();
          saveHistory(snapshot());
          const key = chatKey(context());
          const scrolled = messageTopReturn.align(chat, element, () =>
            !disposed && preferences.returnTop && !busy && !archiveMode && !readerState && chatKey(context()) === key);
          update();
          return scrolled;
        }
        return false;
      }
      return true;
    },
  });
  cleanups.push(() => generationReturn.cancel());
  for (const name of ['wheel', 'touchstart', 'pointerdown'])
    listen(doc, name, generationReturn.interrupt, { capture: true, passive: true });
  listen(doc, 'keydown', event => {
    if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ', 'Escape'].includes(event.key))
      generationReturn.interrupt();
  }, { capture: true });
  let lastAutoScrollUpdate = -Infinity;
  const onChatScroll = () => {
    if (autoReader.running) {
      const now = page.performance.now();
      if (now - lastAutoScrollUpdate < 120) return;
      lastAutoScrollUpdate = now;
    }
    schedule();
  };
  let chatObserver = null;
  const bindChat = () => {
    const next = doc.querySelector('#chat');
    if (next === chat) return;
    if (chat) chat.removeEventListener('scroll', onChatScroll);
    chatObserver?.disconnect();
    chat = next;
    userVisibility.apply(chat, preferences.hideUser);
    generationReturn.cancel();
    generation++;
    history = [];
    messageAccess.clear();
    readerView.clearCache();
    hideReader();
    if (chat) {
      chat.addEventListener('scroll', onChatScroll, { passive: true });
      chatObserver = new page.MutationObserver(records => {
        for (const record of records)
          for (const node of record.addedNodes)
            if (node.nodeType === 1) syncMessageBookmarkButtons(node);
        scan();
      });
      chatObserver.observe(chat, { childList: true });
    }
    scan();
  };
  // 只检查容器/聊天是否变化，不观察整页和每层内部 DOM，也不闲置扫描全部消息。
  const interval = page.setInterval(() => {
    bindChat();
    if (chatKey(context()) !== identity || lastId() !== observedLast) schedule();
    if (generating && readerState && !archiveMode) scheduleRefresh();
  }, 1000);
  if (typeof eventOn === 'function' && typeof tavern_events !== 'undefined') {
    if (tavern_events.MESSAGE_RECEIVED) {
      const sub = eventOn(tavern_events.MESSAGE_RECEIVED, (id, type) => {
        scan();
        collections.invalidate();
        if (preferences.returnTop) scrollDiagnostics.record('message-received', typeof id === 'number' ? id : undefined);
        generationReturn.received(id, type);
      });
      cleanups.push(() => sub.stop());
    }
    if (tavern_events.CHARACTER_MESSAGE_RENDERED) {
      const sub = eventOn(tavern_events.CHARACTER_MESSAGE_RENDERED, id => {
        scan();
        collections.invalidate();
        scheduleRefresh();
        if (preferences.returnTop) scrollDiagnostics.record('message-rendered', typeof id === 'number' ? id : undefined);
        generationReturn.rendered(id);
      });
      cleanups.push(() => sub.stop());
    }
    const onChanged = eventOn(tavern_events.CHAT_CHANGED, () => {
      generationReturn.cancel();
      generation++;
      history = [];
      messageAccess.clear();
      readerView.clearCache();
      identity = chatKey(context());
      bookmarks.load(identity);
      syncMessageBookmarkButtons();
      generating = false;
      ui.status.textContent = '';
      hideReader();
      bindChat();
      scan();
    });
    cleanups.push(() => onChanged.stop());
    if (tavern_events.SETTINGS_UPDATED) {
      const sub = eventOn(tavern_events.SETTINGS_UPDATED, () => readerView.clearCache());
      cleanups.push(() => sub.stop());
    }
    if (tavern_events.USER_MESSAGE_RENDERED) {
      const sub = eventOn(tavern_events.USER_MESSAGE_RENDERED, () => { scan(); collections.invalidate(); });
      cleanups.push(() => sub.stop());
    }
    for (const name of ['MESSAGE_DELETED', 'MESSAGE_SWIPED', 'MESSAGE_EDITED', 'MESSAGE_UPDATED', 'MESSAGE_SWIPE_DELETED']) {
      if (tavern_events[name]) {
        const sub = eventOn(tavern_events[name], data => {
          messageAccess.clear();
          if (name === 'MESSAGE_DELETED') reconcileBookmarks();
          else {
            const floor = typeof data === 'number' ? data : data?.messageId;
            if (Number.isSafeInteger(floor)) {
              for (const id of bookmarks.refresh(floor)) syncMessageBookmarkButton(floorElement(id));
              if (name === 'MESSAGE_SWIPE_DELETED' && readerState?.id === floor &&
                  Number.isSafeInteger(data?.swipeId) && data.swipeId >= 0 && data.swipeId < readerState.swipeId) {
                readerState.swipeId--;
              }
            }
          }
          collections.invalidate();
          if (name === 'MESSAGE_DELETED') scan();
          scheduleRefresh();
        });
        cleanups.push(() => sub.stop());
      }
    }
    if (tavern_events.GENERATION_STARTED) {
      const sub = eventOn(tavern_events.GENERATION_STARTED, (type, options, dryRun) => {
        scrollDiagnostics.reset();
        if (preferences.returnTop) scrollDiagnostics.record('generation-started');
        generationReturn.start(type, options, dryRun);
        generating = true;
        try {
          const id = nearestAssistant();
          if (id !== null) readMessage(id);
        } catch (_) {
          /* 等待下一次可读快照 */
        }
        updateSwipeControls();
        scheduleRefresh();
      });
      cleanups.push(() => sub.stop());
    }
    for (const name of ['GENERATION_ENDED', 'GENERATION_STOPPED']) {
      if (tavern_events[name]) {
        const sub = eventOn(tavern_events[name], () => {
          if (preferences.returnTop) scrollDiagnostics.record(name === 'GENERATION_ENDED' ? 'generation-ended' : 'generation-stopped');
          if (name === 'GENERATION_ENDED') generationReturn.complete();
          else generationReturn.stop();
          generating = false;
          updateSwipeControls();
          scheduleRefresh();
        });
        cleanups.push(() => sub.stop());
      }
    }
  }
  const destroy = () => {
    if (disposed) return;
    disposed = true;
    autoReader.pause();
    generation++;
    hideReader();
    page.cancelAnimationFrame(frame);
    page.cancelAnimationFrame(layoutFrame);
    page.clearInterval(interval);
    page.clearTimeout(toastTimer);
    page.clearTimeout(refreshTimer);
    clearHighlight();
    readerView.clearCache();
    messageAccess.clear();
    chat?.removeEventListener('scroll', onChatScroll);
    chatObserver?.disconnect();
    cleanups.forEach(fn => fn());
    doc.querySelectorAll('.meow-message-bookmark-action').forEach(button => button.remove());
    host.remove();
    if (page[KEY]?.destroy === destroy) delete page[KEY];
  };
  page[KEY] = { destroy };
  listen(window, 'pagehide', destroy, { once: true });
  identity = chatKey(context());
  bookmarks.load(identity);
  bindChat();
  syncMessageBookmarkButtons();
  update();
  place();
}
