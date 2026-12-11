(() => {
  // bookmarks.ts
  function validFloor(value) {
    return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
  }
  function bookmarkSignature(message) {
    const text = typeof message.swipes?.[0] === "string" ? message.swipes[0] : message.mes ?? "";
    let first = 2166136261, second = 2654435769;
    for (let index = 0; index < text.length; index++) {
      const code = text.charCodeAt(index);
      first = Math.imul(first ^ code, 16777619);
      second = Math.imul(second ^ code, 2246822507);
    }
    return JSON.stringify([message.send_date ?? "", message.name ?? "", !!message.is_user, text.length, first, second]);
  }
  function createBookmarks(storage, read, floors, nativeMessages) {
    let chat = "";
    let entries = [];
    let resolved = /* @__PURE__ */ new Map();
    const key = () => `meow-message-bookmarks-v2:${chat}`;
    const save = () => {
      try {
        storage().setItem(key(), JSON.stringify(entries.map(({ floor: floor2, title, signature, detached }) => ({ floor: floor2, title, signature, detached }))));
      } catch {
      }
    };
    const match = () => {
      const previously = [...resolved.keys()];
      resolved = /* @__PURE__ */ new Map();
      const identifiable = entries.filter((entry) => entry.signature && !entry.detached);
      const refs = /* @__PURE__ */ new Map();
      const matches = /* @__PURE__ */ new Map();
      const native = nativeMessages?.();
      const signatures = new Set(identifiable.filter((entry) => !entry.reference).map((entry) => entry.signature));
      if (native && identifiable.some((entry) => entry.reference)) {
        native.forEach((message, floor2) => {
          if (message) refs.set(message, floor2);
        });
      }
      if (signatures.size || !native && identifiable.length) {
        for (const floor2 of floors()) {
          const item = read(floor2);
          if (!item) continue;
          if (item.reference) refs.set(item.reference, floor2);
          if (!signatures.has(item.signature)) continue;
          const hits = matches.get(item.signature) ?? [];
          hits.push(floor2);
          matches.set(item.signature, hits);
        }
      }
      let changed = false;
      for (const entry of identifiable) {
        const candidates = matches.get(entry.signature);
        const floor2 = entry.reference ? refs.get(entry.reference) : candidates?.length === 1 ? candidates[0] : void 0;
        if (floor2 === void 0) {
          if (entry.reference) {
            entry.detached = true;
            entry.reference = void 0;
            changed = true;
          }
          continue;
        }
        if (resolved.has(floor2)) continue;
        const item = read(floor2);
        changed || (changed = entry.floor !== floor2 || entry.signature !== item.signature);
        entry.floor = floor2;
        entry.signature = item.signature;
        entry.reference = item.reference;
        resolved.set(floor2, entry);
      }
      if (changed) save();
      return [.../* @__PURE__ */ new Set([...previously, ...resolved.keys()])];
    };
    return {
      load(identity) {
        chat = identity;
        entries = [];
        resolved.clear();
        try {
          const store = storage();
          const saved = store.getItem(key());
          if (saved !== null) {
            const list = JSON.parse(saved);
            if (Array.isArray(list)) entries = list.filter((item) => item && validFloor(item.floor) && typeof item.title === "string" && (item.signature === void 0 || typeof item.signature === "string"));
          } else {
            const legacy = JSON.parse(store.getItem(`meow-message-bookmarks-v1:${chat}`) ?? "[]");
            entries = Array.isArray(legacy) ? legacy.filter(validFloor).map((floor2) => ({ floor: floor2, title: "" })) : Object.entries(legacy ?? {}).flatMap(([floor2, title]) => /^\d+$/.test(floor2) && validFloor(Number(floor2)) ? [{ floor: Number(floor2), title: typeof title === "string" ? title : "" }] : []);
          }
        } catch {
        }
        match();
      },
      reconcile: match,
      refresh(floor2) {
        const entry = resolved.get(floor2);
        if (!entry) return [];
        const item = read(floor2);
        if (!item || (entry.reference ? item.reference !== entry.reference : item.signature !== entry.signature)) return match();
        if (item.signature !== entry.signature) {
          entry.signature = item.signature;
          save();
        }
        return [floor2];
      },
      has: (floor2) => resolved.has(floor2),
      title: (floor2) => resolved.get(floor2)?.title ?? "",
      list: () => entries.map((entry, index) => ({ entry, index, linked: resolved.get(entry.floor) === entry })),
      toggle(floor2, title) {
        const existing = resolved.get(floor2);
        if (existing) {
          entries.splice(entries.indexOf(existing), 1);
          resolved.delete(floor2);
        } else {
          const item = read(floor2);
          if (!item) return;
          const entry = { floor: floor2, title, ...item };
          entries.push(entry);
          resolved.set(floor2, entry);
        }
        save();
      },
      rename(floor2, title) {
        const entry = resolved.get(floor2);
        if (!entry) return;
        entry.title = title;
        save();
      },
      relink(index, candidate) {
        const entry = entries[index];
        if (!entry || resolved.has(entry.floor)) return false;
        const item = read(entry.floor);
        if (!item || item.signature !== candidate) return false;
        Object.assign(entry, item);
        delete entry.detached;
        resolved.set(entry.floor, entry);
        save();
        return true;
      }
    };
  }

  // archive.ts
  function messagePreview(text) {
    return String(text || "").slice(0, 4e3).replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 180);
  }
  function renderCollectionPage(doc, archive, rows, requested, unit, emptyText, project) {
    const pageSize = 10;
    const pages = Math.max(1, Math.ceil(rows.length / pageSize));
    const page = Math.max(0, Math.min(pages - 1, requested));
    archive.page.textContent = `${page + 1} / ${pages} · ${rows.length} ${unit}`;
    archive.previous.disabled = page === 0;
    archive.next.disabled = page === pages - 1;
    const list = doc.createDocumentFragment();
    for (const row of rows.slice(page * pageSize, (page + 1) * pageSize)) {
      const item = project(row);
      const card = doc.createElement(item.id !== void 0 || item.reviewIndex !== void 0 ? "button" : "div");
      card.className = "history-card";
      if (card instanceof doc.defaultView.HTMLButtonElement) {
        card.type = "button";
        if (item.id !== void 0) card.dataset.floor = String(item.id);
        else card.dataset.bookmarkReview = String(item.reviewIndex);
      }
      const title = doc.createElement("strong");
      title.textContent = item.title;
      const meta = doc.createElement("span");
      meta.textContent = item.meta;
      const preview = doc.createElement("p");
      preview.textContent = item.preview;
      card.append(title, meta, preview);
      list.appendChild(card);
    }
    if (!rows.length) {
      const empty = doc.createElement("p");
      empty.className = "history-empty";
      empty.textContent = emptyText;
      list.appendChild(empty);
    }
    archive.list.replaceChildren(list);
    archive.list.scrollTop = 0;
    return page;
  }

  // floor-search.ts
  async function searchFloors(rows, keyword, include, cancelled, yieldWork) {
    const query = keyword.trim().replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 65248)).toLocaleLowerCase();
    const floor2 = /^(?:#|第\s*)?(\d+)\s*(?:楼|层)?$/.exec(query);
    const result = [];
    let started = performance.now();
    for (let i = 0; i < rows.length; i++) {
      if (cancelled()) return null;
      const row = rows[i];
      if (include(row) && (!query || (floor2 ? row.id === Number(floor2[1]) : `${row.name} ${row.role}`.toLocaleLowerCase().includes(query) || row.text.toLocaleLowerCase().includes(query)))) result.push(row);
      if (i % 32 === 31 && performance.now() - started >= 6) {
        await yieldWork();
        started = performance.now();
      }
    }
    return cancelled() ? null : result;
  }
  function renderSearchPage(doc, archive, rows, requested, keyword) {
    const query = keyword.trim().toLocaleLowerCase();
    return renderCollectionPage(doc, archive, rows, requested, "层", "没有匹配的楼层", (row) => {
      const index = query ? row.text.toLocaleLowerCase().indexOf(query) : 0;
      const start = Math.max(0, index - 45);
      return {
        id: row.id,
        title: `${row.id} 楼 · ${row.name || row.role}`,
        meta: row.role,
        preview: (start ? "…" : "") + messagePreview(row.text.slice(start))
      };
    });
  }

  // message-access.ts
  function roleOf(message) {
    if (message.is_user || message.role === "user") return "用户";
    if (message.role === "system" || message.extra?.type === "narrator" || !message.role && message.is_system) return "系统";
    return "助手";
  }
  function helperMessage(item) {
    const swipe = item.swipes?.[item.swipe_id ?? 0];
    return {
      name: item.name,
      mes: typeof swipe === "string" ? swipe : item.message ?? "",
      swipes: item.swipes,
      swipe_id: item.swipe_id,
      role: item.role,
      is_user: item.role === "user",
      is_system: item.is_hidden || item.role === "system",
      extra: item.extra
    };
  }
  function normalize(message) {
    const swipes = message.swipes?.length ? message.swipes.map((text) => typeof text === "string" ? text : "") : [message.mes ?? ""];
    const swipe_id = Math.max(0, Math.min(swipes.length - 1, Math.trunc(Number(message.swipe_id) || 0)));
    if (typeof message.mes === "string" && message.mes) swipes[swipe_id] = message.mes;
    return { ...message, swipes, swipe_id, mes: swipes[swipe_id], cached: false };
  }
  function createMessageAccess({ page, context, lastId }) {
    const cache = /* @__PURE__ */ new Map();
    const getMessages = (id, options) => {
      if (typeof getChatMessages === "function") return getChatMessages(id, options);
      return page.TavernHelper?.getChatMessages?.(id, options) ?? [];
    };
    const native = () => context()?.chat;
    const readMessage = (id) => {
      const messages = native();
      let message = messages?.[id];
      if (Array.isArray(messages) && !message) throw new Error(`无法读取 ${id} 楼的数据。`);
      const cached = cache.get(id);
      if (!message) {
        let item;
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
      if (cache.size > 12) cache.delete(cache.keys().next().value);
      return result;
    };
    const nearestAssistant = (limit = lastId()) => {
      const items = native();
      if (Array.isArray(items)) {
        for (let id = Math.min(limit, items.length - 1); id >= 0; id--) {
          if (items[id] && roleOf(items[id]) === "助手" && !items[id].is_system) return id;
        }
      } else {
        if (limit < 0) return null;
        const messages = getMessages(`0-${limit}`, { role: "assistant" });
        for (let index = messages.length - 1; index >= 0; index--) {
          if (!messages[index].is_hidden) return messages[index].message_id;
        }
      }
      return null;
    };
    const list = (withSwipes = false) => {
      const messages = native();
      const last = lastId();
      const project = (message, id) => ({
        id,
        name: message.name ?? "",
        role: roleOf(message),
        text: message.mes ?? String(message.swipes?.[message.swipe_id ?? 0] ?? ""),
        swipes: withSwipes ? normalize(message).swipes : [],
        current: Math.max(0, Math.min((message.swipes?.length ?? 1) - 1, Math.trunc(Number(message.swipe_id) || 0)))
      });
      if (Array.isArray(messages)) return messages.flatMap((message, id) => message && (!withSwipes || (message.swipes?.length ?? 0) > 1) ? [project(message, id)] : []);
      return last < 0 ? [] : getMessages(`0-${last}`, { include_swipes: withSwipes }).filter((message) => !withSwipes || (message.swipes?.length ?? 0) > 1).map((message) => project(helperMessage(message), message.message_id));
    };
    const bookmarkIdentity = (id) => {
      const message = native()?.[id];
      if (message) return { signature: bookmarkSignature(message), reference: message };
      try {
        const result = readMessage(id);
        return result.cached ? null : { signature: bookmarkSignature(result) };
      } catch {
        return null;
      }
    };
    return { readMessage, list, nearestAssistant, bookmarkIdentity, clear: () => cache.clear() };
  }

  // collection-controller.ts
  var settings = {
    replies: { title: "回复目录", placeholder: "搜索楼层、角色或内容" },
    bookmarks: { title: "收藏夹", placeholder: "搜索备注、楼层或正文" },
    search: { title: "搜索楼层", placeholder: "输入楼层号、角色名或正文关键词" }
  };
  function createCollectionController({ page, doc, ui, messages, bookmarks, hideUser, visible, status }) {
    let mode = "replies";
    let current = false;
    let pageIndex = 0, request = 0, timer = 0;
    let rows = null;
    let search = null;
    const candidates = /* @__PURE__ */ new Map();
    const allow = (role) => !hideUser() || role !== "用户";
    const include = (row) => allow(row.role) && (!ui.hideBookmarks.checked || !bookmarks.has(row.id));
    const render = async () => {
      if (!visible()) return;
      const run = ++request;
      current = false;
      candidates.clear();
      const query = ui.search.value;
      const needle = query.trim().toLocaleLowerCase();
      try {
        if (mode === "search") {
          const key = JSON.stringify([query, hideUser(), ui.hideBookmarks.checked]);
          if (search?.key !== key) {
            ui.previous.disabled = ui.next.disabled = true;
            ui.page.textContent = "正在搜索…";
            ui.list.replaceChildren();
            const matches = await searchFloors(
              rows ?? (rows = messages.list()),
              query,
              include,
              () => run !== request || !visible(),
              () => new Promise((resolve) => page.setTimeout(resolve, 0))
            );
            if (!matches || run !== request || !visible()) return;
            search = { key, rows: matches };
          }
          pageIndex = renderSearchPage(doc, ui, search.rows, pageIndex, query);
          current = true;
          return;
        }
        if (mode === "replies") {
          rows ?? (rows = messages.list(true));
          const filtered2 = rows.filter((row) => include(row) && (!needle || `${row.id} ${row.name} ${row.role}`.toLocaleLowerCase().includes(needle) || row.swipes.some((text) => text.toLocaleLowerCase().includes(needle))));
          pageIndex = renderCollectionPage(doc, ui, filtered2, pageIndex, "层", rows.length ? "没有匹配的楼层" : "没有多版本回复", (row) => ({
            id: row.id,
            title: `${bookmarks.has(row.id) ? "★ " : ""}${row.id} 楼 · ${row.name || row.role}`,
            meta: `${row.role} · ${row.swipes.length} 个版本`,
            preview: messagePreview(row.swipes[row.current] ?? row.text)
          }));
          current = true;
          return;
        }
        const saved = bookmarks.list().sort((a, b) => a.entry.floor - b.entry.floor).flatMap((item) => {
          const { entry, linked } = item;
          try {
            const message = messages.readMessage(entry.floor);
            const role = roleOf(message);
            const text = message.mes ?? "";
            if (linked && !allow(role)) return [];
            return [{ ...item, role, text }];
          } catch {
            return [{ ...item, linked: false, role: "消息暂不可读", text: "" }];
          }
        });
        const filtered = saved.filter(({ entry, linked, role, text }) => !needle || `${entry.floor} ${entry.title} ${role}`.toLocaleLowerCase().includes(needle) || linked && text.toLocaleLowerCase().includes(needle));
        pageIndex = renderCollectionPage(
          doc,
          ui,
          filtered,
          pageIndex,
          "条收藏",
          saved.length ? "没有匹配的收藏" : "还没有收藏消息",
          ({ entry, index, linked, role, text }) => {
            const candidate = !linked && !entry.signature && allow(role) && messages.bookmarkIdentity(entry.floor);
            if (candidate) candidates.set(index, candidate.signature);
            return {
              id: linked ? entry.floor : void 0,
              reviewIndex: candidate ? index : void 0,
              title: entry.title || `${entry.floor} 楼`,
              meta: linked ? `第 ${entry.floor} 楼 · ${role}` : candidate ? `旧收藏 · 点此确认关联第 ${entry.floor} 楼` : "收藏楼层待确认",
              preview: linked || candidate ? messagePreview(text) : ""
            };
          }
        );
        current = true;
      } catch {
        if (run !== request || !visible()) return;
        renderCollectionPage(doc, ui, [], 0, "层", "暂时无法读取楼层", () => ({ title: "", meta: "", preview: "" }));
      }
    };
    const defer = (delay) => {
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
      open(next) {
        clear();
        mode = next;
        pageIndex = 0;
        ui.search.value = "";
        ui.search.placeholder = settings[next].placeholder;
        ui.hideBookmarks.closest("label").hidden = next === "bookmarks";
        void render();
        return settings[next].title;
      },
      clear,
      invalidate() {
        rows = search = null;
        current = false;
        defer(100);
      },
      get current() {
        return current;
      },
      input() {
        pageIndex = 0;
        defer(150);
      },
      filter() {
        pageIndex = 0;
        defer(0);
      },
      move(delta) {
        pageIndex += delta;
        void render();
      },
      review(index) {
        const item = bookmarks.list().find((row) => row.index === index);
        const signature = candidates.get(index);
        if (!item || !signature || item.linked || item.entry.signature) return;
        if (!page.confirm(`把这条旧收藏关联到当前第 ${item.entry.floor} 楼？请先核对卡片显示的正文。`)) return;
        if (bookmarks.relink(index, signature)) {
          void render();
          return item.entry.floor;
        }
        status("楼层已变化，请重新确认收藏。");
        void render();
      }
    };
  }

  // reader-view.ts
  var readerStyle = `
  body{margin:0 auto;max-width:1100px;padding:20px;color:var(--text);background:var(--bg);font:16px/1.85 system-ui,-apple-system,'Microsoft YaHei',sans-serif;overflow-wrap:anywhere}
  img,svg,video{max-width:100%;height:auto}
  pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}
  table{max-width:100%;display:block;overflow:auto}
  a{color:var(--link)}em{color:var(--em)}
  blockquote{margin:12px 0;padding-left:16px;border-left:3px solid var(--border)}
  *{box-sizing:border-box}
  content,meow_fm,snow{display:block}
  @media(max-width:600px){body{padding:14px 16px;line-height:1.8}}
`;
  var policy = "default-src 'none'; img-src https: http: data: blob:; style-src 'unsafe-inline' https: http:; font-src https: http: data:; script-src 'unsafe-inline' https: http: blob:; frame-src 'self' about: data: blob:; form-action 'none'; base-uri 'none'";
  function createReaderView({ doc, frame, host, renderer, depthKey, themeCss, onLoad, onError }) {
    let load = 0;
    let loading = false;
    let pipeline = [];
    const cache = /* @__PURE__ */ new Map();
    const frameDocument = () => {
      try {
        return frame.contentDocument;
      } catch {
        return null;
      }
    };
    const compose = (id, message, swipe, raw) => {
      const text = message.swipes[swipe] ?? "";
      const current = renderer.pipeline();
      if (current.some((value, index) => value !== pipeline[index])) cache.clear();
      pipeline = current;
      const key = JSON.stringify([id, swipe, raw, message.name, message.is_user, message.is_system, message.extra?.type, depthKey(id)]);
      const hit = cache.get(key);
      if (hit?.text === text) {
        cache.delete(key);
        cache.set(key, hit);
        return hit.html;
      }
      let template;
      if (raw) {
        template = doc.createElement("template");
        const pre = doc.createElement("pre");
        pre.textContent = text || "（此回复暂为空）";
        template.content.append(pre);
      } else {
        template = renderer.renderContent(id, { ...message, mes: renderer.extractBody(text) || "（此回复暂为空）" });
      }
      renderer.sanitizeContent(template.content);
      renderer.prepareDocuments(template.content);
      const html = template.innerHTML;
      cache.delete(key);
      cache.set(key, { text, html });
      let size = [...cache.values()].reduce((sum, entry) => sum + entry.text.length + entry.html.length, 0);
      while (cache.size > 6 || size > 2e6) {
        const oldest = cache.entries().next().value;
        size -= oldest[1].text.length + oldest[1].html.length;
        cache.delete(oldest[0]);
      }
      return html;
    };
    return {
      compose,
      document: frameDocument,
      get loading() {
        return loading;
      },
      clearCache: () => cache.clear(),
      hide() {
        load++;
        loading = false;
        renderer.unmountDocuments();
        frame.onload = null;
        frame.removeAttribute("srcdoc");
      },
      show(html, offset) {
        renderer.unmountDocuments();
        const serial = String(++load);
        loading = true;
        frame.onload = () => {
          if (serial !== String(load)) return;
          const inside = frameDocument();
          if (!inside || inside.documentElement.dataset.meowRead !== serial) return;
          loading = false;
          try {
            onLoad(inside);
            if (inside.scrollingElement) inside.scrollingElement.scrollTop = offset;
          } catch {
            onError("这层的美化未能全部加载，可以切换到原文阅读。");
          }
        };
        const theme = host.dataset.theme === "dark" ? "dark" : "light";
        frame.srcdoc = `<!doctype html><html data-theme="${theme}" data-meow-read="${serial}"><head>
        <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <meta http-equiv="Content-Security-Policy" content="${policy}">
        <style>${themeCss()}${readerStyle}</style></head><body class="mes_text">${html}</body></html>`;
      }
    };
  }

  // html-document.ts
  function documentBridge({ token, theme }) {
    const send = (type, extra = {}) => window.parent.postMessage({ type, token, ...extra }, "*");
    const setTheme = (value) => {
      document.documentElement.dataset.theme = value;
      document.documentElement.style.colorScheme = value;
    };
    setTheme(theme);
    for (const name of ["localStorage", "sessionStorage"]) {
      const values = /* @__PURE__ */ new Map();
      const storage = {
        get length() {
          return values.size;
        },
        clear: () => values.clear(),
        getItem: (key) => values.get(String(key)) ?? null,
        key: (index) => [...values.keys()][index] ?? null,
        removeItem: (key) => values.delete(String(key)),
        setItem: (key, value) => values.set(String(key), String(value))
      };
      Object.defineProperty(window, name, { configurable: true, value: storage });
    }
    let pending = false;
    let previousHeight = 0;
    const resize = () => {
      if (pending) return;
      pending = true;
      setTimeout(() => {
        pending = false;
        const body = document.body;
        if (!body) return;
        const bounds = body.getBoundingClientRect();
        const style = getComputedStyle(body);
        let contentHeight = bounds.height;
        for (const child of body.children) {
          if (/^(SCRIPT|STYLE|LINK|META)$/.test(child.tagName) || getComputedStyle(child).position === "fixed") continue;
          contentHeight = Math.max(contentHeight, child.getBoundingClientRect().bottom - bounds.top);
        }
        const height = Math.max(
          1,
          Math.ceil(contentHeight + (parseFloat(style.marginTop) || 0) + (parseFloat(style.marginBottom) || 0))
        );
        if (height !== previousHeight) {
          previousHeight = height;
          send("meow-html-height", { height });
        }
      }, 0);
    };
    const observeBody = () => {
      if (!document.body) return false;
      new ResizeObserver(resize).observe(document.body);
      new MutationObserver(resize).observe(document.body, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true
      });
      resize();
      return true;
    };
    if (!observeBody()) {
      const bodyObserver = new MutationObserver(() => {
        if (observeBody()) bodyObserver.disconnect();
      });
      bodyObserver.observe(document.documentElement, { childList: true });
    }
    window.addEventListener("load", () => {
      for (const delay of [0, 100, 500]) setTimeout(resize, delay);
    });
    window.addEventListener("resize", resize);
    document.fonts.ready.then(resize);
    document.addEventListener("toggle", resize, true);
    document.addEventListener("transitionend", resize, true);
    document.addEventListener("animationend", resize, true);
    document.addEventListener("submit", (event) => event.preventDefault(), true);
    const notifyInteraction = () => send("meow-html-interaction");
    document.addEventListener("pointerdown", notifyInteraction, { capture: true, passive: true });
    document.addEventListener("wheel", notifyInteraction, { capture: true, passive: true });
    document.addEventListener("click", (event) => {
      const link = event.target.closest?.("a[href]");
      if (link && !link.getAttribute("href")?.startsWith("#")) event.preventDefault();
      if (event.detail === 0) notifyInteraction();
      resize();
    });
    window.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        setTimeout(() => {
          if (!event.defaultPrevented) send("meow-html-escape");
        }, 0);
      }
    });
    window.addEventListener("message", (event) => {
      if (event.source !== window.parent || event.data?.token !== token || event.data?.type !== "meow-html-theme") return;
      setTheme(event.data.theme === "dark" ? "dark" : "light");
      resize();
    });
  }
  function createHtmlDocumentRenderer({ page, doc, host, preserveLineBreaks }) {
    const frames = /* @__PURE__ */ new Map();
    let stopListening = null;
    const createFragment = (markup) => {
      const container = doc.createElement("div");
      container.className = "bird-html-fragment";
      const storage = doc.createElement("template");
      storage.dataset.birdDocument = "";
      storage.content.appendChild(doc.createTextNode(markup));
      container.appendChild(storage);
      return container.outerHTML;
    };
    const prepareDocuments = (root) => {
      for (const storage of root.querySelectorAll("template[data-bird-document]")) {
        const parsed = new page.DOMParser().parseFromString(storage.content.textContent ?? "", "text/html");
        parsed.querySelectorAll("base,meta[http-equiv]").forEach((element) => element.remove());
        preserveLineBreaks(parsed.body);
        storage.content.replaceChildren(doc.createTextNode("<!doctype html>" + parsed.documentElement.outerHTML));
      }
    };
    const unmountDocuments = () => {
      stopListening?.();
      stopListening = null;
      for (const frame of frames.values()) {
        frame.onload = null;
        frame.remove();
      }
      frames.clear();
    };
    const syncDocumentTheme = (inside) => {
      for (const [token, frame] of frames) {
        if (frame.ownerDocument === inside)
          frame.contentWindow?.postMessage({ type: "meow-html-theme", token, theme: host.dataset.theme ?? "light" }, "*");
      }
    };
    const mountDocuments = (inside, callbacks = {}) => {
      unmountDocuments();
      const view = inside.defaultView;
      const onMessage = (event) => {
        const data = event.data;
        if (!data || typeof data.token !== "string") return;
        const frame = frames.get(data.token);
        if (!frame || event.source !== frame.contentWindow) return;
        if (data.type === "meow-html-height" && Number.isFinite(data.height)) {
          frame.style.height = `${Math.max(1, Math.min(2e5, Math.ceil(data.height)))}px`;
          frame.dataset.birdReady = "true";
        } else if (data.type === "meow-html-interaction") callbacks.onInteraction?.();
        else if (data.type === "meow-html-escape") callbacks.onEscape?.();
      };
      view.addEventListener("message", onMessage);
      stopListening = () => view.removeEventListener("message", onMessage);
      for (const storage of inside.querySelectorAll("template[data-bird-document]")) {
        const parsed = new page.DOMParser().parseFromString(storage.content.textContent ?? "", "text/html");
        const token = Array.from(
          page.crypto.getRandomValues(new Uint8Array(16)),
          (value) => value.toString(16).padStart(2, "0")
        ).join("");
        const charset = parsed.createElement("meta");
        charset.setAttribute("charset", "utf-8");
        const viewport = parsed.createElement("meta");
        viewport.name = "viewport";
        viewport.content = "width=device-width,initial-scale=1";
        const policy2 = parsed.createElement("meta");
        policy2.httpEquiv = "Content-Security-Policy";
        policy2.content = "default-src 'none'; img-src https: http: data: blob:; style-src 'unsafe-inline' https: http:; font-src https: http: data:; script-src 'unsafe-inline' https: http: blob:; connect-src 'none'; frame-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'";
        const style = parsed.createElement("style");
        style.textContent = "html,body{height:auto!important;min-height:0!important}body{margin:0;overflow-wrap:anywhere;font:16px/1.8 system-ui,-apple-system,sans-serif}img,svg,video{max-width:100%;height:auto}content,meow_fm,snow{display:block}";
        const bootstrap = parsed.createElement("script");
        bootstrap.textContent = `(${documentBridge.toString()})(${JSON.stringify({ token, theme: host.dataset.theme ?? "light" })});`;
        parsed.head.prepend(charset, viewport, policy2, style, bootstrap);
        const frame = inside.createElement("iframe");
        frame.className = "bird-html-frame";
        frame.title = parsed.title || "消息 HTML 状态栏";
        frame.setAttribute("sandbox", "allow-scripts");
        frame.referrerPolicy = "no-referrer";
        frame.style.cssText = "display:block;width:100%;height:1px;border:0;background:transparent";
        frame.onload = () => syncDocumentTheme(inside);
        frames.set(token, frame);
        storage.replaceWith(frame);
        frame.srcdoc = "<!doctype html>" + parsed.documentElement.outerHTML;
      }
    };
    return { createFragment, prepareDocuments, mountDocuments, unmountDocuments, syncDocumentTheme };
  }

  // message-renderer.ts
  function createMessageRenderer({ page, doc, host, reader, context, lastId }) {
    const displayRegex = () => typeof formatAsTavernRegexedString === "function" ? formatAsTavernRegexedString : page.TavernHelper?.formatAsTavernRegexedString?.bind(page.TavernHelper);
    const messageFormatter = () => typeof formatAsDisplayedMessage === "function" ? formatAsDisplayedMessage : page.TavernHelper?.formatAsDisplayedMessage?.bind(page.TavernHelper);
    const markdownRenderer = () => typeof builtin !== "undefined" ? builtin.renderMarkdown : page.TavernHelper?.builtin?.renderMarkdown;
    const preserveTextLineBreaks = (root) => {
      const blocks = /* @__PURE__ */ new Set([
        "DIV",
        "P",
        "SECTION",
        "ARTICLE",
        "ASIDE",
        "MAIN",
        "HEADER",
        "FOOTER",
        "NAV",
        "DETAILS",
        "SUMMARY",
        "TABLE",
        "THEAD",
        "TBODY",
        "TFOOT",
        "TR",
        "TD",
        "TH",
        "UL",
        "OL",
        "LI",
        "H1",
        "H2",
        "H3",
        "H4",
        "H5",
        "H6",
        "BLOCKQUOTE",
        "HR",
        "PRE",
        "FIGURE",
        "FIGCAPTION",
        "CONTENT",
        "MEOW_FM",
        "SNOW"
      ]);
      const inline = (node) => node && (node.nodeType === 3 ? !!node.nodeValue?.trim() : node.nodeType === 1 && node.tagName !== "BR" && !blocks.has(node.tagName));
      const neighbor = (node, direction) => {
        let next = node[direction];
        while (next?.nodeType === 8) next = next[direction];
        return next;
      };
      const walker = doc.createTreeWalker(root, page.NodeFilter.SHOW_TEXT);
      const nodes = [];
      while (walker.nextNode()) nodes.push(walker.currentNode);
      for (const node of nodes) {
        if (!/[\r\n]/.test(node.nodeValue ?? "") || node.parentElement?.closest("style,script,pre,code,textarea,svg,math,template"))
          continue;
        let parent = node.parentElement;
        let preformatted = false;
        while (parent) {
          if (/^(pre|pre-wrap|pre-line|break-spaces)$/.test(parent.style.whiteSpace)) {
            preformatted = true;
            break;
          }
          parent = parent.parentElement;
        }
        if (preformatted) continue;
        let value = (node.nodeValue ?? "").replace(/\r\n?/g, "\n");
        const previous = neighbor(node, "previousSibling");
        const next = neighbor(node, "nextSibling");
        if (!value.trim()) {
          if (!/^\n+$/.test(value) || !inline(previous) || !inline(next)) continue;
        } else {
          if (!inline(previous)) value = value.replace(/^[ \t]*\n[ \t\n]*/, "");
          if (!inline(next)) value = value.replace(/[ \t\n]*\n[ \t]*$/, "");
        }
        if (!value.includes("\n")) continue;
        const replacement = doc.createDocumentFragment();
        value.split("\n").forEach((line, index) => {
          if (index) replacement.appendChild(doc.createElement("br"));
          if (line) replacement.appendChild(doc.createTextNode(line));
        });
        node.replaceWith(replacement);
      }
    };
    const htmlDocuments = createHtmlDocumentRenderer({ page, doc, host, preserveLineBreaks: preserveTextLineBreaks });
    const htmlFragment = htmlDocuments.createFragment;
    const depthAfter = (id) => {
      const messages = context()?.chat;
      if (!Array.isArray(messages)) return Math.max(0, lastId() - id);
      let depth = 0;
      for (let next = id + 1; next < messages.length; next++) if (!messages[next]?.is_system) depth++;
      return depth;
    };
    const sanitizeContent = (root) => {
      root.querySelectorAll('script,iframe,object,embed,meta,base,form,link:not([rel="stylesheet"])').forEach((element) => element.remove());
      for (const element of root.querySelectorAll("*")) {
        for (const attribute of Array.from(element.attributes)) {
          if (/^on/i.test(attribute.name)) element.removeAttribute(attribute.name);
          else if (/^(?:href|src|xlink:href|action|formaction|to|from|values)$/i.test(attribute.name) && /(?:javascript|vbscript):|data:text\/html/i.test(attribute.value.replace(/\s/g, "")))
            element.removeAttribute(attribute.name);
        }
        if (element.tagName === "IMG") {
          element.loading = "lazy";
          element.decoding = "async";
        }
        if (element.tagName === "TEMPLATE") sanitizeContent(element.content);
      }
    };
    const renderContent = (id, message) => {
      const ctx = context();
      const regex = displayRegex();
      const render = markdownRenderer();
      const template = doc.createElement("template");
      reader.ignoreDepth.disabled = !regex;
      if (regex) {
        const source = message.extra?.type === "narrator" && !message.is_user ? "slash_command" : message.is_user ? "user_input" : "ai_output";
        const options = { character_name: message.name || void 0 };
        if (!reader.ignoreDepth.checked) {
          options.depth = depthAfter(id);
        }
        let text = regex(message.mes, source, "display", options);
        if (/^\s*(?:<!doctype\s+html\b|<html\b|<body\b)/i.test(text)) text = `\`\`\`html
${text}
\`\`\``;
        const fragments = [];
        let nonce;
        do {
          nonce = `BIRDFLOORHTML${Math.random().toString(36).slice(2).toUpperCase()}`;
        } while (text.includes(nonce));
        const markdown = text.replace(
          /(^|\n)[ \t]*(`{3,}|~{3,})[ \t]*(html?|xhtml)[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*\2[ \t]*(?=\r?\n|$)/gi,
          (_match, prefix, fence, _language, code) => {
            const token = `${nonce}${fragments.length}END`;
            fragments.push(htmlFragment(code));
            return `${prefix}

${token}

`;
          }
        );
        if (render) {
          let output = render(markdown);
          fragments.forEach((fragment, index) => {
            const token = `${nonce}${index}END`;
            output = output.replace(new RegExp(`<p>\\s*${token}\\s*</p>`, "g"), () => fragment);
            output = output.replaceAll(token, () => fragment);
          });
          template.innerHTML = output;
        } else {
          let output = markdown;
          fragments.forEach((fragment, index) => {
            output = output.replaceAll(`${nonce}${index}END`, () => fragment);
          });
          if (/<(?:div|p|section|article|style|html|body|table|h[1-6])\b/i.test(output)) template.innerHTML = output;
          else {
            const pre = doc.createElement("pre");
            pre.textContent = output;
            template.content.appendChild(pre);
          }
        }
      } else {
        const displayed = messageFormatter();
        if (displayed) template.innerHTML = displayed(message.mes, { message_id: id });
        else if (typeof ctx?.messageFormatting === "function")
          template.innerHTML = ctx.messageFormatting(
            message.mes,
            message.name || "",
            !!message.is_system,
            !!message.is_user,
            id
          );
        else if (render) template.innerHTML = render(message.mes);
        else {
          const pre = doc.createElement("pre");
          pre.textContent = message.mes;
          template.content.appendChild(pre);
        }
      }
      for (const code of template.content.querySelectorAll("pre > code")) {
        const markup = code.textContent ?? "";
        if (!/(?:language|lang)-(?:html|xhtml)\b|(?:^|\s)custom-html(?:\s|$)/i.test(code.className) && !/^\s*(?:<!doctype\s+html|<html\b)/i.test(markup))
          continue;
        const fragment = doc.createElement("template");
        fragment.innerHTML = htmlFragment(markup);
        code.parentElement.replaceWith(fragment.content);
      }
      preserveTextLineBreaks(template.content);
      return template;
    };
    const extractBody = (text) => {
      if (!reader.bodyOnly.checked) return text;
      const start = reader.start.value.trim();
      const end = reader.end.value.trim();
      if (!start || !end) throw new Error("请填写正文的起始和结束标签。");
      const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const matches = [...text.matchAll(new RegExp(`${escape(start)}([\\s\\S]*?)${escape(end)}`, "g"))];
      return matches.length ? matches.map((match) => match[1]).join("\n\n") : text;
    };
    const pipeline = () => {
      const helper = page.TavernHelper;
      const ctx = context();
      return [
        typeof formatAsTavernRegexedString === "function" ? formatAsTavernRegexedString : helper?.formatAsTavernRegexedString,
        typeof formatAsDisplayedMessage === "function" ? formatAsDisplayedMessage : helper?.formatAsDisplayedMessage,
        ctx?.messageFormatting,
        markdownRenderer(),
        helper
      ];
    };
    return { renderContent, extractBody, sanitizeContent, ...htmlDocuments, pipeline, depthAfter };
  }

  // positioning.ts
  function findCurrentFloor(page, doc, chat, messages) {
    if (!chat || !chat.getClientRects().length) return null;
    const bounds = chat.getBoundingClientRect();
    const viewport = viewportBounds(page);
    const scale = blockScale(chat, bounds);
    const clientTop = bounds.top + chat.clientTop * scale;
    const top = Math.max(clientTop, viewport.y);
    const bottom = Math.min(clientTop + chat.clientHeight * scale, viewport.y + viewport.height);
    const left = Math.max(bounds.left, viewport.x);
    const right = Math.min(bounds.right, viewport.x + viewport.width);
    if (bottom <= top || right <= left) return null;
    const line = top + Math.min(72, (bottom - top) * 0.2);
    for (const ratio of [0.5, 0.25, 0.75]) {
      const x = left + (right - left) * ratio;
      for (const hit of doc.elementsFromPoint(x, line)) {
        const element = hit.closest(".mes[mesid]");
        if (element && chat.contains(element) && /^\d+$/.test(element.getAttribute("mesid") ?? "")) return element;
      }
    }
    let nearest = null;
    let distance = Infinity;
    let low = 0;
    let high = messages.length - 1;
    while (low <= high) {
      const middle = low + high >>> 1;
      let index = middle;
      while (index <= high && (!messages[index].isConnected || messages[index].getBoundingClientRect().height <= 0))
        index++;
      if (index > high) {
        high = middle - 1;
        continue;
      }
      const element = messages[index];
      const rect = element.getBoundingClientRect();
      if (rect.top <= line && rect.bottom > line) return element;
      const gap = Math.min(Math.abs(rect.top - line), Math.abs(rect.bottom - line));
      if (rect.bottom > top && rect.top < bottom && gap < distance) {
        distance = gap;
        nearest = element;
      }
      if (rect.bottom <= line) low = index + 1;
      else high = index - 1;
    }
    return nearest;
  }
  function blockScale(chat, rect) {
    const scale = chat.offsetHeight > 0 ? rect.height / chat.offsetHeight : 1;
    return Number.isFinite(scale) && scale > 0 ? scale : 1;
  }
  function contentTop(chat, element, bottom = false) {
    const rect = chat.getBoundingClientRect();
    const message = element.getBoundingClientRect();
    const scale = blockScale(chat, rect);
    const top = chat.scrollTop + (message.top - rect.top) / scale - chat.clientTop;
    return top + (bottom ? Math.max(0, message.height / scale - chat.clientHeight) : 0);
  }
  function viewportBounds(page) {
    const visual = page.visualViewport;
    return {
      x: visual?.offsetLeft ?? 0,
      y: visual?.offsetTop ?? 0,
      width: visual?.width ?? page.innerWidth,
      height: visual?.height ?? page.innerHeight
    };
  }
  function scrollMessageToTop(page, chat, message) {
    if (!chat.isConnected || !message.isConnected || !chat.contains(message) || !message.getClientRects().length) return false;
    const target = contentTop(chat, message);
    const max = Math.max(0, chat.scrollHeight - chat.clientHeight);
    const jquery = page.jQuery;
    if (typeof jquery === "function") jquery(chat).stop(true);
    chat.scrollTo({ top: Math.max(0, Math.min(target, max)), behavior: "instant" });
    return true;
  }

  // cat-icons.ts
  var svg = (title, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none" role="img"><title>${title}</title><g stroke-linecap="round" stroke-linejoin="round">${body}</g></svg>`;
  var CAT_ICON = /* @__PURE__ */ svg("来信喵", `
      <path d="M18 31V13q0-3 3-1l8 6h8l7-6q3-2 3 1v18" fill="var(--cat-face,#7296be)"/>
      <path d="m23 26 3 1 2-1m9 0 3 1 2-1" stroke="var(--cat-ear,#f1f6ff)" stroke-width="2"/>
      <path d="m31 30 2 1 2-1" stroke="var(--cat-ear,#f1f6ff)" stroke-width="1.8"/>
      <rect x="9" y="33" width="46" height="23" rx="5" fill="var(--cat-paper,var(--cat-ear,#f1f6ff))" stroke="var(--cat-line,#345577)" stroke-width="2"/>
      <path d="m11 37 17 11q4 3 8 0l17-11" stroke="var(--cat-line,#345577)" stroke-width="1.8"/>
      <path d="M21 33v5m23-5v5" stroke="var(--cat-face,#7296be)" stroke-width="6"/>
      <path d="m53 11 1.2 3.8L58 16l-3.8 1.2L53 21l-1.2-3.8L48 16l3.8-1.2Z" fill="var(--cat-face,#7296be)"/>
    `);

  // inline-css:/home/runner/work/meow-message-assistant/meow-message-assistant/assistant.css
  var assistant_default = `:host {
  all: initial;
  position: fixed;
  right: max(16px, env(safe-area-inset-right));
  top: 42%;
  z-index: 2147483000;
  font-family:
    system-ui,
    -apple-system,
    'Microsoft YaHei',
    sans-serif;
  color: var(--ink, CanvasText);
  color-scheme: inherit;
  pointer-events: none;
}
*,
*::before,
*::after {
  box-sizing: border-box;
}
.wrap {
  position: relative;
}
.rail, .dock-handle, .panel, .reader, .reader-mask, .auto-float {
  pointer-events: auto;
}
button,
input {
  font: inherit;
}
button {
  cursor: pointer;
  touch-action: manipulation;
}
button:disabled {
  cursor: default;
  opacity: 0.42;
}
svg {
  display: block;
  width: 22px;
  height: 22px;
  pointer-events: none;
}
.rail {
  width: 58px;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 5px;
  gap: 4px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 32px;
  box-shadow: 0 6px 24px var(--shadow);
}
.dock-handle {
  display: none;
  position: absolute;
  z-index: 5;
  top: 50%;
  right: 0;
  width: 16px;
  height: 72px;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 0;
  appearance: none;
  background: transparent;
  transform: translateY(-50%);
  touch-action: none;
}
.dock-handle::before {
  content: '';
  position: absolute;
  top: 50%;
  right: 0;
  width: 4px;
  height: 58px;
  border-radius: 4px 0 0 4px;
  background: var(--muted);
  opacity: 0.7;
  transform: translateY(-50%);
  pointer-events: none;
  transition:
    width 160ms,
    opacity 160ms;
}
.dock-handle:active::before {
  width: 7px;
  opacity: 1;
}
.rail button {
  display: grid;
  place-items: center;
  width: 46px;
  height: 44px;
  padding: 0;
  color: var(--ink);
  border: 0;
  border-radius: 24px;
  background: transparent;
  transition:
    background 150ms,
    transform 150ms;
}
.rail button:hover:not(:disabled) {
  background: var(--accent);
}
/* The edge handle's hit area must stay still while a pointer is pressed. */
button:active:not(:disabled):not(.dock-handle) {
  transform: scale(0.94);
}
.rail .bird {
  height: 54px;
  background: var(--accent);
  touch-action: none;
  user-select: none;
}
.bird svg {
  width: 48px;
  height: 48px;
}
.floor {
  font-size: 11px;
  line-height: 18px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
  max-width: 48px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rail .back {
  border-top: 1px solid var(--line);
  border-radius: 8px 8px 22px 22px;
}
.panel {
  position: fixed;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  overscroll-behavior: contain;
  padding: clamp(18px, 4vw, 48px);
  background: var(--surface);
  border: 0;
  border-radius: 0;
}
.wrap.panel-open .rail {
  visibility: hidden;
}
.wrap.panel-open .dock-handle {
  visibility: hidden;
  pointer-events: none;
}
[hidden] {
  display: none !important;
}
.heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 18px;
}
h2 {
  font-size: 18px;
  letter-spacing: 0.03em;
  margin: 0;
  font-weight: 650;
}
.close {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  margin: -10px -10px -10px 0;
  border: 0;
  border-radius: 14px;
  background: transparent;
  color: var(--muted);
}
.close:hover {
  background: var(--accent);
}
.location {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--muted);
}
label {
  display: block;
  font-size: 13px;
  margin-bottom: 8px;
}
.row {
  display: flex;
  gap: 8px;
}
input {
  width: 0;
  min-width: 0;
  flex: 1;
  height: 46px;
  padding: 0 12px;
  color: var(--ink);
  background: var(--control);
  border: 1px solid var(--line);
  border-radius: 12px;
  font-size: 16px;
}
.go {
  min-width: 64px;
  height: 46px;
  border: 1px solid var(--primary);
  border-radius: 12px;
  background: var(--primary);
  color: var(--on-primary);
  font-size: 14px;
}
.return {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  height: 44px;
  background: var(--accent);
  border: 1px solid var(--line);
  border-radius: 12px;
  color: var(--ink);
  font-size: 13px;
}
.bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 14px;
}
.side {
  height: 44px;
  padding: 0 10px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--ink);
  font-size: 12px;
  white-space: nowrap;
}
.side:hover {
  background: var(--accent);
}
.status {
  margin: 12px 0 0;
  font-size: 12px;
  line-height: 1.6;
  overflow-wrap: anywhere;
  color: var(--ink);
}
.status:empty {
  display: none;
}
.toast {
  position: absolute;
  right: 70px;
  top: 0;
  width: 220px;
  padding: 12px 16px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--surface);
  box-shadow: 0 6px 24px var(--shadow);
  font-size: 13px;
  line-height: 1.6;
}
.wrap.left .toast {
  right: auto;
  left: 70px;
}
.rail,
.panel,
.toast {
  z-index: 3;
}
.rail {
  position: relative;
}
.reader-mask {
  position: fixed;
  inset: 0;
  background: var(--shadow);
  z-index: 1;
}
.reader {
  position: fixed;
  display: flex;
  flex-direction: column;
  border: 0;
  border-radius: 0;
  overflow: hidden;
  background: var(--surface);
  z-index: 2;
}
.reader-head {
  padding: 14px 18px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  border-bottom: 1px solid var(--line);
}
.reader-heading {
  flex: 1;
  min-width: 110px;
}
.reader-heading h2 {
  font-size: 16px;
}
.reader-head button {
  height: 44px;
  min-width: 44px;
  display: grid;
  place-items: center;
  border: 1px solid var(--line);
  background: var(--accent);
  color: var(--ink);
  border-radius: 10px;
  padding: 0 10px;
  font-size: 13px;
}
.reader-frame {
  display: block;
  border: 0;
  width: 100%;
  flex: 1;
  min-height: 0;
  background: var(--surface);
}
.reader-options {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 18px;
  min-height: 44px;
  border-bottom: 1px solid var(--line);
}
.reader-options label {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  margin: 0;
  font-size: 12px;
  cursor: pointer;
}
.reader-options input {
  width: 18px;
  height: 18px;
  flex: none;
  padding: 0;
  margin: 0;
  accent-color: var(--primary);
}
.reader-options input:disabled {
  opacity: 0.45;
}
.wrap {
  color: var(--ink, CanvasText);
}
.rail,
.panel,
.reader,
.toast {
  box-shadow: 0 8px 28px var(--shadow);
}
button:focus-visible,
input:focus-visible,
summary:focus-visible {
  outline: 3px solid var(--focus);
  outline-offset: 2px;
}
.rail .bird {
  background: var(--accent);
}
.rail .back {
  border-color: var(--line);
}
input {
  color: var(--ink);
  background: var(--control);
  border-color: var(--line);
}
.go {
  background: var(--primary);
  border-color: var(--primary);
  color: var(--on-primary);
}
.panel {
  z-index: 6;
  box-shadow: none;
  padding-top: max(18px, env(safe-area-inset-top));
  padding-bottom: max(18px, env(safe-area-inset-bottom));
}
.panel .heading {
  flex: none;
  margin: 0;
}
.panel .close {
  margin: 0;
  flex: none;
}
.panel-heading-text { flex: 1; min-width: 0; }
.panel-mark { display: none; }
.panel-main {
  width: min(620px, 100%);
  margin: auto;
  padding: 28px 0;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
}
.panel > .status { flex: none; }
.panel-emblem {
  display: grid;
  place-items: center;
  margin: 0 auto 28px;
  width: 120px;
  height: 120px;
  border-radius: 50%;
  background: var(--accent);
}
.panel-emblem svg {
  width: 100px;
  height: 100px;
}
.panel form > label {
  font-size: 14px;
  margin-bottom: 12px;
}
.panel .row input {
  height: 64px;
  font-size: 24px;
  padding: 0 18px;
  border-radius: 16px;
}
.panel .go {
  height: 64px;
  min-width: 88px;
  font-size: 16px;
  border-radius: 16px;
}
.panel-edges {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  margin: 16px 0;
}
.panel-edges button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 52px;
  padding: 10px;
  border: 1px solid var(--line);
  border-radius: 14px;
  color: var(--ink);
  background: var(--control);
  font-size: 14px;
}
.panel .return {
  height: 52px;
  font-size: 14px;
}
.panel-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  margin: 16px 0;
}
.panel-actions button,
.reader-actions button {
  min-height: 44px;
  padding: 0 12px;
  border: 1px solid var(--line);
  border-radius: 12px;
  color: var(--ink);
  background: var(--control);
  font-size: 13px;
}
.bottom {
  justify-content: flex-end;
  margin-top: 6px;
}
.reader-head {
  padding: 12px 16px;
}
.reader-heading {
  min-width: 100px;
}
.reader-heading h2 {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.reader-swipes {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr) 44px auto;
  align-items: center;
  gap: 8px;
  padding: 8px 16px;
  border-bottom: 1px solid var(--line);
}
.reader-swipes button {
  min-width: 44px;
  height: 44px;
  display: grid;
  place-items: center;
  padding: 0 10px;
  border: 1px solid var(--line);
  border-radius: 10px;
  color: var(--ink);
  background: var(--control);
  font-size: 13px;
}
.swipe-count {
  text-align: center;
  font-size: 13px;
  line-height: 1.4;
  font-variant-numeric: tabular-nums;
}
.reader-actions {
  position: relative;
  flex: none;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 0 16px 8px;
  border-bottom: 1px solid var(--line);
}
.reader-actions button[aria-pressed='true'] {
  background: var(--accent);
  border-color: var(--primary);
}
.bookmark-title-wrap {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 44px;
  color: var(--muted);
  font-size: 12px;
}
.bookmark-title {
  width: min(220px, 32vw);
  min-width: 110px;
  height: 44px;
  padding: 0 10px;
  border: 1px solid var(--line);
  border-radius: 12px;
  color: var(--ink);
  background: var(--control);
  font-size: 13px;
}
.reader-settings {
  min-width: 0;
}
.reader-settings summary {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding: 0 12px;
  border: 1px solid var(--line);
  border-radius: 12px;
  color: var(--ink);
  background: var(--control);
  font-size: 13px;
  cursor: pointer;
  list-style: none;
}
.reader-settings summary::-webkit-details-marker {
  display: none;
}
.reader-settings[open] summary {
  background: var(--accent);
  border-color: var(--primary);
}
.reader-options {
  position: absolute;
  left: 12px;
  top: calc(100% + 6px);
  z-index: 4;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  width: min(460px, calc(100% - 24px));
  gap: 8px 12px;
  padding: 12px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--surface);
  box-shadow: 0 8px 28px var(--shadow);
  max-height: min(260px, 35dvh, var(--settings-room, 260px));
  overflow: auto;
  overscroll-behavior: contain;
}
.reader-options .tag-field {
  display: block;
  min-width: 0;
  font-size: 12px;
}
.reader-options .tag-field span {
  display: block;
  margin-bottom: 4px;
}
.reader-options .tag-field input {
  display: block;
  width: 100%;
  height: 44px;
  padding: 0 10px;
  font-size: 16px;
}
.reader-frame {
  background: var(--surface);
}
.panel-actions button {
  min-height: 52px;
}
.history-browser {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  padding: 10px 16px;
  gap: 10px;
}
.history-search {
  width: 100%;
  min-height: 44px;
  flex: none;
}
.history-filters {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
}
.history-filters .history-search {
  flex: 1 1 220px;
  min-width: 0;
}
.history-filters label {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 44px;
  font-size: 12px;
  white-space: nowrap;
}
.history-filters input[type='checkbox'] {
  flex: none;
  width: 18px;
  height: 18px;
  margin: 0;
  padding: 0;
}
.history-list {
  overflow: auto;
  min-height: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.history-card {
  display: block;
  width: 100%;
  flex: none;
  text-align: left;
  padding: 14px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--control);
  color: var(--ink);
}
.history-card:hover {
  background: var(--accent);
}
.history-card strong {
  font-size: 14px;
}
.history-card span {
  display: block;
  margin-top: 5px;
  font-size: 12px;
  color: var(--muted);
}
.history-card p {
  margin: 8px 0 0;
  font-size: 13px;
  line-height: 1.6;
  max-height: 4.8em;
  overflow: hidden;
  overflow-wrap: anywhere;
}
.history-pagination {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  font-size: 13px;
}
.history-pagination button {
  min-height: 44px;
  padding: 0 12px;
  background: var(--control);
  color: var(--ink);
  border: 1px solid var(--line);
  border-radius: 10px;
}
.history-empty {
  padding: 24px 8px;
  font-size: 14px;
  color: var(--muted);
  text-align: center;
}
.version { color: var(--muted); font-size: 11px; font-weight: 400; white-space: nowrap; }
.auto-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 12px; }
.auto-controls button,.auto-controls select { min-height: 44px; padding: 0 10px; border: 1px solid var(--line); border-radius: 10px; background: var(--control); color: var(--ink); font-size: 13px; }
.auto-controls button[aria-pressed="true"] { background: var(--accent); border-color: var(--primary); }
.auto-controls .auto-next { display: flex; align-items: center; gap: 6px; min-height: 44px; margin: 0; font-size: 12px; }
.auto-next input { flex: none; width: 18px; height: 18px; margin: 0; padding: 0; }
.reader-auto { flex: none; padding: 0 12px 6px; border-bottom: 1px solid var(--line); }
.reader-auto .auto-controls { margin-top: 4px; }
.auto-float { position: fixed; z-index: 8; left: max(12px, env(safe-area-inset-left)); bottom: max(12px, env(safe-area-inset-bottom)); min-height: 44px; padding: 0 16px; border: 1px solid var(--line); border-radius: 24px; background: var(--surface); color: var(--ink); box-shadow: 0 4px 20px var(--shadow); font-size: 13px; }
.reader > .auto-float { position: absolute; left: auto; right: max(12px, env(safe-area-inset-right)); }
.bird,.dock-handle { -webkit-touch-callout: none; user-select: none; }
.wrap:not(.mobile) .panel {
  padding: 20px;
  border: 1px solid var(--line);
  border-radius: 20px;
  box-shadow: 0 12px 40px var(--shadow);
}
.wrap:not(.mobile) .panel h2 { font-size: 16px; }
.wrap:not(.mobile) .panel-main { margin: 16px auto 0; padding: 0; }
.wrap:not(.mobile) .panel-emblem { width: 56px; height: 56px; margin-bottom: 16px; }
.wrap:not(.mobile) .panel-emblem svg { width: 48px; height: 48px; }
.wrap:not(.mobile) .panel form > label { margin-bottom: 8px; }
.wrap:not(.mobile) .panel .row input { height: 48px; font-size: 18px; padding: 0 12px; border-radius: 12px; }
.wrap:not(.mobile) .panel .go { height: 48px; min-width: 64px; font-size: 14px; border-radius: 12px; }
.wrap:not(.mobile) .panel-edges { gap: 8px; margin: 12px 0; }
.wrap:not(.mobile) .panel-edges button { min-height: 44px; padding: 8px; font-size: 13px; }
.wrap:not(.mobile) .panel-actions { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin: 12px 0; }
.wrap:not(.mobile) .panel-actions button { min-height: 44px; }
.wrap:not(.mobile) .panel .return { height: 44px; }
.wrap:not(.mobile) .reader { border: 1px solid var(--line); border-radius: 18px; }
.wrap.mobile .rail {
  width: 48px;
  padding: 2px;
  border-radius: 24px 0 0 24px;
  gap: 2px;
  transition: transform 180ms ease;
}
.wrap.mobile:not(.rail-expanded) .rail {
  transform: translateX(100%);
  visibility: hidden;
  pointer-events: none;
}
.wrap.mobile.rail-expanded .rail {
  transform: translateX(0);
}
.wrap.mobile .dock-handle {
  display: block;
}
.wrap.mobile.rail-expanded .dock-handle {
  right: 100%;
}
.wrap.mobile .dock-handle:focus-visible {
  outline: none;
}
.wrap.mobile .dock-handle:focus-visible::before {
  width: 7px;
  opacity: 1;
}
.wrap.mobile.left .rail {
  border-radius: 0 24px 24px 0;
}
.wrap.mobile .rail button {
  width: 44px;
  height: 44px;
}
.wrap.mobile .rail .bird {
  height: 48px;
}
.wrap.mobile .bird svg {
  width: 40px;
  height: 40px;
}
.wrap.mobile.shelved .rail {
  flex-direction: column;
  width: 48px;
  padding: 3px;
  border-radius: 24px 0 0 24px;
  gap: 2px;
}
.wrap.mobile.shelved .rail > .floor,
.wrap.mobile.shelved .rail > .back {
  display: none;
}
.wrap.mobile.shelved .rail > .up,
.wrap.mobile.shelved .rail > .down {
  display: grid;
}
.wrap.mobile.shelved .rail {
  opacity: 0.8;
}
.wrap.mobile.shelved .rail:hover,
.wrap.mobile.shelved .rail:focus-within {
  opacity: 1;
}
input[type='checkbox'] {
  accent-color: var(--primary);
}
@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    transition: none !important;
  }
}

.panel-actions .view-search { grid-column: 1 / -1; }
.panel-preferences { display: grid; gap: 2px; margin: 10px 0; }
.panel-preferences label { display: flex; align-items: center; gap: 8px; min-height: 36px; margin: 0; font-size: 12px; cursor: pointer; }
.panel-preferences input { flex: none; width: 18px; height: 18px; margin: 0; padding: 0; accent-color: var(--primary); }
.scroll-diagnostics { margin-top: 8px; font-size: 12px; }
.scroll-diagnostics summary { min-height: 44px; display: flex; align-items: center; cursor: pointer; }
.scroll-diagnostics-text { width: 100%; min-height: 140px; box-sizing: border-box; margin-top: 8px; font: 12px/1.5 monospace; color: inherit; background: var(--surface); border: 1px solid var(--line); }
.panel-settings { margin-top: 8px; border: 1px solid var(--line); border-radius: 12px; padding: 0 10px; }
.panel-settings > summary { min-height: 44px; padding: 12px 0; font-size: 14px; cursor: pointer; }
.panel-settings[open] { padding-bottom: 8px; }
.panel-settings .auto-controls { margin-top: 8px; }
.reader-tools { display: contents; }

/* These classes follow the visual viewport, including a resized Android floating window. */
.wrap.compact .panel { overflow: hidden; padding: 0; }
.wrap.compact .panel .heading {
  padding: max(4px, env(safe-area-inset-top)) 10px 4px;
  border-bottom: 1px solid var(--line);
}
.wrap.compact .panel .location { margin: 0; }
.wrap.compact .panel h2 { font-size: 15px; }
.wrap.compact .panel-mark { display: grid; place-items: center; flex: none; width: 36px; height: 36px; border-radius: 50%; background: var(--accent); }
.wrap.compact .panel-mark svg { width: 32px; height: 32px; }
.wrap.compact .panel-emblem { display: none; }
.wrap.compact .panel-main {
  flex: 1 1 auto;
  min-height: 0;
  width: 100%;
  margin: 0;
  padding: 8px 12px max(8px, env(safe-area-inset-bottom));
  overflow: auto;
  overscroll-behavior: contain;
  container-type: inline-size;
}
.wrap.compact .panel form > label { margin-bottom: 4px; }
.wrap.compact .panel .row input,
.wrap.compact .panel .go { height: 44px; font-size: 16px; border-radius: 12px; }
.wrap.compact .panel .go { min-width: 64px; font-size: 14px; }
.wrap.compact .panel-edges,
.wrap.compact .panel-actions { gap: 6px; margin: 8px 0; }
.wrap.compact .panel-edges button,
.wrap.compact .panel-actions button { min-height: 44px; padding: 6px 4px; font-size: 13px; }
.wrap.compact .panel .return { height: 44px; }
.wrap.compact .panel .status { flex: none; margin: 0; padding: 4px 12px max(4px, env(safe-area-inset-bottom)); border-top: 1px solid var(--line); }
@container (min-width: 270px) {
  .wrap.compact .panel-actions { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .wrap.compact .panel-actions .view-search { grid-column: auto; }
}
.wrap.compact .reader-head {
  flex: none;
  flex-wrap: nowrap;
  gap: 4px;
  padding: max(4px, env(safe-area-inset-top)) 8px 4px;
}
.wrap.compact .reader-heading { min-width: 0; }
.wrap.compact .reader-heading h2 { font-size: 14px; }
.wrap.compact .reader-head button { flex: none; padding: 0 6px; font-size: 12px; }
.wrap.compact .reader-swipes { flex: none; gap: 4px; padding: 2px 8px; }
.wrap.compact .reader-tools {
  position: relative;
  display: flow-root;
  flex: none;
  height: 0;
  align-self: flex-end;
  width: min(350px, calc(100% - 16px));
  margin-inline: 8px;
  z-index: 3;
}
.wrap.compact .reader-tools-content {
  max-height: var(--tools-room, 200px);
  margin-top: 4px;
  overflow: auto;
  overscroll-behavior: contain;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 12px;
  box-shadow: 0 8px 24px var(--shadow);
}
.wrap:not(.compact) .reader-tools-content { display: contents; }
.wrap.compact .reader-actions { padding: 8px; }
.wrap.compact .reader-actions .bookmark-title-wrap { flex: 1 1 160px; min-width: 0; margin-bottom: 0; }
.wrap.compact .reader-actions .bookmark-title { width: 0; min-width: 0; }
.wrap.compact .reader-settings[open] { flex-basis: 100%; }
.wrap.compact .reader-options { position: static; width: 100%; max-height: none; margin-top: 8px; box-shadow: none; }
.wrap.compact .reader-auto { padding: 0 8px 8px; border-bottom: 0; }
.wrap.compact .reader-head button:disabled { opacity: 0.5; }
.wrap.compact .reader-tools-toggle[aria-expanded='true'] { background: var(--control); border-color: var(--primary); }
.wrap.compact .history-browser { padding: 6px 8px max(6px, env(safe-area-inset-bottom)); gap: 6px; }
.wrap.compact .history-filters { gap: 0 8px; }
.wrap.compact .history-filters label { margin: 0; }
.wrap.compact .history-pagination { gap: 8px; }
`;

  // version.ts
  var SCRIPT_VERSION = "2.10.0";

  // ui.ts
  function createAssistantUi(doc) {
    const icon = (body) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
    const cat = CAT_ICON;
    const autoControls = () => `<div class="auto-controls"><button class="auto-toggle" type="button" aria-pressed="false">自动阅读</button><select class="auto-speed" aria-label="自动阅读速度"><option value="16">慢速</option><option value="24" selected>舒适</option><option value="40">较快</option><option value="64">快速</option></select><label class="auto-next"><input class="auto-continue" type="checkbox">读完续楼</label></div>`;
    const host = doc.createElement("div");
    host.id = "bird-floor-navigator";
    host.dataset.version = SCRIPT_VERSION;
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>${assistant_default}</style>
      <div class="wrap">
        <button class="dock-handle" type="button" aria-label="展开侧边按钮" aria-description="轻点展开，长按后上下拖动调整位置" aria-expanded="false" title="轻点展开，长按上下拖动"></button>
        <div class="rail" role="group" aria-label="喵喵消息助手">
          <button class="up" type="button" title="当前楼层顶部" aria-label="回到当前楼层顶部">${icon('<path d="m6 14 6-6 6 6"/><path d="M6 4h12"/>')}</button>
          <button class="bird" type="button" title="喵喵消息助手 · 拖动挪位置" aria-label="展开楼层跳转，亦可拖动调整位置" aria-expanded="false" aria-controls="bird-panel">${cat}</button>
          <span class="floor" aria-hidden="true">—</span>
          <button class="down" type="button" title="当前楼层底部" aria-label="前往当前楼层底部">${icon('<path d="m6 10 6 6 6-6"/><path d="M6 20h12"/>')}</button>
          <button class="back" type="button" title="返回跳转前的位置" aria-label="返回跳转前的阅读位置" disabled>${icon('<path d="m9 5-5 5 5 5"/><path d="M4 10h10a6 6 0 0 1 0 12"/>')}</button>
        </div>
        <section class="panel" id="bird-panel" role="dialog" aria-modal="true" aria-labelledby="bird-title" tabindex="-1" hidden>
          <div class="heading"><span class="panel-mark" aria-hidden="true">${cat}</span><div class="panel-heading-text"><h2 id="bird-title">喵喵消息助手 <span class="version">v${SCRIPT_VERSION}</span></h2><p class="location"></p></div><button class="close" type="button" aria-label="收起面板">${icon('<path d="m6 6 12 12M6 18 18 6"/>')}</button></div>
          <div class="panel-main"><div class="panel-emblem">${cat}</div>
          <form novalidate><label for="bird-floor-input">楼层</label><div class="row"><input id="bird-floor-input" inputmode="numeric" autocomplete="off" aria-describedby="bird-status"><button class="go" type="submit">跳转</button></div></form>
          <div class="panel-edges"><button class="panel-up" type="button">${icon('<path d="m6 14 6-6 6 6"/><path d="M6 4h12"/>')}本层顶部</button><button class="panel-down" type="button">${icon('<path d="m6 10 6 6 6-6"/><path d="M6 20h12"/>')}本层底部</button></div>
          <div class="panel-actions"><button class="view-message" type="button">查看消息</button><button class="view-swipes" type="button">历史回复</button><button class="view-archive" type="button">回复目录</button><button class="view-bookmarks" type="button">收藏夹</button><button class="view-search" type="button">搜索楼层</button></div>
          <button class="return" type="button" disabled>${icon('<path d="m9 5-5 5 5 5"/><path d="M4 10h10a6 6 0 0 1 0 12"/>')}<span>还没有需要返回的位置</span></button>
          <details class="panel-settings">
            <summary>阅读设置</summary>
            <div class="panel-preferences"><label><input class="pref-hide-user" type="checkbox">隐藏用户输入楼层</label><label><input class="pref-return-top" type="checkbox">输出完成后回到本楼顶部</label></div>
            ${autoControls()}
            <details class="scroll-diagnostics"><summary>回顶排查</summary><button class="copy-scroll-diagnostics" type="button">复制回顶诊断</button><textarea class="scroll-diagnostics-text" readonly hidden aria-label="回顶诊断，可长按复制"></textarea></details>
          </details>
          <div class="bottom"><button class="side" type="button">移到左侧</button></div>
          </div>
          <p class="status" id="bird-status" role="status" aria-live="polite" aria-atomic="true"></p>
        </section>
        <div class="toast" role="status" aria-live="polite" hidden></div>
        <button class="auto-float" type="button" hidden>暂停自动阅读</button>
        <div class="reader-mask" hidden></div>
        <section class="reader" role="dialog" aria-labelledby="bird-reader-title" tabindex="-1" hidden>
          <div class="reader-head"><div class="reader-heading"><h2 id="bird-reader-title">消息</h2></div>
            <button class="reader-prev" type="button" title="上一楼" aria-label="阅读上一楼">${icon('<path d="m14 6-6 6 6 6"/>')}</button>
            <button class="reader-next" type="button" title="下一楼" aria-label="阅读下一楼">${icon('<path d="m10 6 6 6-6 6"/>')}</button>
            <button class="reader-latest" type="button">最新</button>
            <button class="reader-tools-toggle" type="button" aria-controls="bird-reader-tools" aria-expanded="false" hidden>工具</button>
            <button class="reader-exit" type="button">返回聊天</button>
          </div>
          <div class="reader-swipes"><button class="swipe-prev" type="button" aria-label="查看上一版本回复">${icon('<path d="m14 6-6 6 6 6"/>')}</button><span class="swipe-count"></span><button class="swipe-next" type="button" aria-label="查看下一版本回复">${icon('<path d="m10 6 6 6-6 6"/>')}</button><button class="swipe-current" type="button">当前</button></div>
          <div class="reader-tools" id="bird-reader-tools"><div class="reader-tools-content">
          <div class="reader-actions"><button class="reader-bookmark" type="button" aria-pressed="false">☆ 收藏</button><label class="bookmark-title-wrap"><span>备注</span><input class="bookmark-title" type="text" maxlength="80" placeholder="番外·xx小剧场" aria-label="当前楼层的收藏备注标题"></label><button class="reader-bookmarks" type="button">收藏夹</button><button class="reader-raw" type="button" aria-pressed="false">原文</button><button class="reader-refresh" type="button">刷新</button><button class="reader-archive" type="button">回复目录</button><button class="reader-search" type="button">搜索楼层</button><details class="reader-settings"><summary>显示设置</summary><div class="reader-options"><label><input class="reader-ignore-depth" type="checkbox" checked>忽略深度限制</label><label><input class="reader-body-only" type="checkbox">仅正文</label><label><input class="reader-skip-bookmarks" type="checkbox" checked>跳过收藏楼层</label><label><input class="pref-hide-user" type="checkbox">隐藏用户输入楼层</label><label><input class="pref-return-top" type="checkbox">输出完成后回到本楼顶部</label><label class="tag-field"><span>起始标签</span><input class="reader-start-tag" value="&lt;content&gt;" autocomplete="off"></label><label class="tag-field"><span>结束标签</span><input class="reader-end-tag" value="&lt;/content&gt;" autocomplete="off"></label></div></details></div>
          <div class="reader-auto">${autoControls()}</div>
          </div></div>
          <section class="history-browser" aria-label="消息目录" hidden><div class="history-filters"><input class="history-search" type="search" aria-label="搜索楼层、标题、角色或内容" placeholder="搜索楼层、标题、角色或内容"><label><input class="history-hide-bookmarks" type="checkbox">隐藏收藏楼层</label><label><input class="pref-hide-user" type="checkbox">隐藏用户输入楼层</label></div><div class="history-list"></div><div class="history-pagination"><button class="history-previous" type="button">上一页</button><span class="history-page" aria-live="polite"></span><button class="history-next" type="button">下一页</button></div></section>
          <iframe class="reader-frame" title="历史楼层正文" sandbox="allow-same-origin allow-scripts" referrerpolicy="no-referrer"></iframe>
        </section>
      </div>`;
    doc.body.appendChild(host);
    const $2 = (selector) => shadow.querySelector(selector);
    const ui = {
      wrap: $2(".wrap"),
      rail: $2(".rail"),
      dockHandle: $2(".dock-handle"),
      panel: $2(".panel"),
      bird: $2(".bird"),
      input: $2("#bird-floor-input"),
      status: $2(".status"),
      toast: $2(".toast"),
      up: $2(".up"),
      down: $2(".down"),
      panelUp: $2(".panel-up"),
      panelDown: $2(".panel-down"),
      back: $2(".back"),
      return: $2(".return"),
      go: $2(".go"),
      floor: $2(".floor"),
      location: $2(".location"),
      side: $2(".side"),
      view: $2(".view-message"),
      swipes: $2(".view-swipes"),
      viewBookmarks: $2(".view-bookmarks")
    };
    const reader = {
      panel: $2(".reader"),
      mask: $2(".reader-mask"),
      frame: $2(".reader-frame"),
      title: $2("#bird-reader-title"),
      previous: $2(".reader-prev"),
      next: $2(".reader-next"),
      exit: $2(".reader-exit"),
      latest: $2(".reader-latest"),
      ignoreDepth: $2(".reader-ignore-depth"),
      bodyOnly: $2(".reader-body-only"),
      start: $2(".reader-start-tag"),
      end: $2(".reader-end-tag"),
      raw: $2(".reader-raw"),
      bookmark: $2(".reader-bookmark"),
      bookmarkTitle: $2(".bookmark-title"),
      bookmarks: $2(".reader-bookmarks"),
      skipBookmarks: $2(".reader-skip-bookmarks"),
      refresh: $2(".reader-refresh"),
      settings: $2(".reader-settings"),
      swipePrevious: $2(".swipe-prev"),
      swipeNext: $2(".swipe-next"),
      swipeCurrent: $2(".swipe-current"),
      swipeCount: $2(".swipe-count")
    };
    const archive = {
      panel: $2(".history-browser"),
      search: $2(".history-search"),
      hideBookmarks: $2(".history-hide-bookmarks"),
      list: $2(".history-list"),
      previous: $2(".history-previous"),
      next: $2(".history-next"),
      page: $2(".history-page")
    };
    return { host, shadow, $: $2, ui, reader, archive };
  }

  // auto-reader.ts
  function createAutoReader({ page, target, surface, onEnd, onChange }) {
    let running = false;
    let speed = 24;
    let frame = null;
    let previous = null;
    let lastTarget = null;
    let position = 0;
    let actual = 0;
    let bottom = 0;
    let measuredAt = -Infinity;
    let endSince = null;
    let correction = null;
    let canCorrect = true;
    let endRequest = null;
    try {
      const saved = Number(page.localStorage.getItem("meow-reading-speed"));
      if ([16, 24, 40, 64].includes(saved)) speed = saved;
    } catch (_) {
    }
    const resetPosition = () => {
      correction?.cancel();
      correction = null;
      previous = lastTarget = endSince = null;
      measuredAt = -Infinity;
    };
    const pause = () => {
      const wasActive = running;
      running = false;
      if (frame !== null) page.cancelAnimationFrame(frame);
      frame = null;
      endRequest?.abort();
      endRequest = null;
      resetPosition();
      if (wasActive) onChange(running, speed);
    };
    const correctRounding = (offset) => {
      if (!canCorrect) return;
      if (correction) {
        correction.currentTime = offset + 2;
        return;
      }
      if (Math.abs(offset) < 0.01) return;
      try {
        correction = surface()?.animate(
          [{ translate: "0 -2px" }, { translate: "0 2px" }],
          { duration: 4, fill: "both", composite: "add" }
        ) ?? null;
        correction?.pause();
        if (correction) correction.currentTime = offset + 2;
      } catch {
        correction?.cancel();
        correction = null;
        canCorrect = false;
      }
    };
    const advance = async () => {
      resetPosition();
      const request = endRequest = new AbortController();
      let next = false;
      try {
        next = await onEnd(request.signal);
      } catch {
      }
      if (!running || endRequest !== request) return;
      endRequest = null;
      if (!next) pause();
      else frame = page.requestAnimationFrame(tick);
    };
    const tick = (time) => {
      frame = null;
      if (!running) return;
      const element = target();
      if (element === void 0 && !page.document.hidden) {
        if (lastTarget) resetPosition();
        frame = page.requestAnimationFrame(tick);
        return;
      }
      if (!element || !element.isConnected || page.document.hidden) {
        pause();
        return;
      }
      const observed = element.scrollTop;
      if (element !== lastTarget || Math.abs(observed - actual) > 0.01) {
        resetPosition();
        lastTarget = element;
        position = actual = observed;
      }
      const elapsed = previous === null ? 0 : Math.min(50, Math.max(0, time - previous));
      previous = time;
      if (time - measuredAt >= 120 || position >= bottom) {
        bottom = Math.max(0, element.scrollHeight - element.clientHeight);
        measuredAt = time;
      }
      const nextPosition = Math.min(bottom, position + speed * elapsed / 1e3);
      if (nextPosition !== position) {
        position = nextPosition;
        element.scrollTo({ top: position, behavior: "instant" });
        actual = element.scrollTop;
        const offset = actual - position;
        correctRounding(Math.abs(offset) <= 2 ? offset : 0);
      }
      if (position >= bottom) {
        endSince ?? (endSince = time);
        if (time - endSince >= 220) {
          void advance();
          return;
        }
      } else {
        endSince = null;
      }
      frame = page.requestAnimationFrame(tick);
    };
    return {
      pause,
      get running() {
        return running;
      },
      get speed() {
        return speed;
      },
      start() {
        const element = target();
        if (running || element !== void 0 && !element?.isConnected || page.document.hidden) return;
        running = true;
        onChange(running, speed);
        frame = page.requestAnimationFrame(tick);
      },
      setSpeed(value) {
        if (![16, 24, 40, 64].includes(value)) return;
        speed = value;
        try {
          page.localStorage.setItem("meow-reading-speed", String(speed));
        } catch (_) {
        }
        onChange(running, speed);
      }
    };
  }

  // dock-drag.ts
  function bindDockDrag({ controls, enabled, onMove, onEnd, host, verticalOnly = () => false, touchHoldMs = () => 0 }) {
    const removers = [];
    let active = null;
    const suppressed = /* @__PURE__ */ new WeakMap();
    for (const control of controls) {
      const listen = (type, handler, options) => {
        control.addEventListener(type, handler, options);
        removers.push(() => control.removeEventListener(type, handler, options));
      };
      listen("pointerdown", ((event) => {
        if (!enabled() || active || !event.isPrimary || event.button !== 0) return;
        suppressed.delete(control);
        active = {
          control,
          id: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          rect: host.getBoundingClientRect(),
          hitRect: control.getBoundingClientRect(),
          moved: false,
          cancelled: false,
          threshold: event.pointerType === "touch" ? 12 : 7,
          started: Date.now(),
          hold: event.pointerType === "touch" ? touchHoldMs(control) : 0
        };
        control.setPointerCapture(event.pointerId);
      }));
      listen("pointermove", ((event) => {
        if (!active || event.pointerId !== active.id || active.cancelled) return;
        const dx = event.clientX - active.x, dy = event.clientY - active.y;
        if (!active.moved && Math.hypot(dx, dy) < active.threshold) return;
        if (!active.moved && (verticalOnly() && Math.abs(dx) > Math.abs(dy) || Date.now() - active.started < active.hold)) {
          active.cancelled = true;
          return;
        }
        active.moved = true;
        onMove(dx, dy, active.rect);
      }));
      const finish = ((event) => {
        if (!active || event.pointerId !== active.id) return;
        const gesture = active;
        active = null;
        const rect = gesture.hitRect;
        const outside = event.clientX < rect.left - 4 || event.clientX > rect.right + 4 || event.clientY < rect.top - 4 || event.clientY > rect.bottom + 4;
        if (gesture.moved || gesture.cancelled || event.type !== "pointerup" || outside) {
          suppressed.set(control, Date.now() + 500);
        }
        if (gesture.moved) onEnd();
        if (control.hasPointerCapture(event.pointerId)) control.releasePointerCapture(event.pointerId);
      });
      listen("pointerup", finish);
      listen("pointercancel", finish);
      listen("lostpointercapture", finish);
      listen("click", ((event) => {
        if (Date.now() < (suppressed.get(control) ?? 0)) {
          event.preventDefault();
          event.stopImmediatePropagation();
          suppressed.delete(control);
        }
      }), { capture: true });
      listen("keydown", ((event) => {
        if (event.key === "Enter" || event.key === " ") suppressed.delete(control);
      }));
    }
    return () => {
      const gesture = active;
      active = null;
      if (gesture?.control.hasPointerCapture(gesture.id)) gesture.control.releasePointerCapture(gesture.id);
      removers.forEach((remove) => remove());
    };
  }

  // native-theme.ts
  var luminance = (c) => c.slice(0, 3).map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  var mix = (a, b, weight) => [
    ...a.slice(0, 3).map((v, i) => Math.round(v * weight + b[i] * (1 - weight))),
    1
  ];
  var opaque = (a, b) => mix(a, b, a[3]);
  var css = (c) => `rgba(${c[0]},${c[1]},${c[2]},${c[3]})`;
  function createNativeTheme(page, host, onChange) {
    const doc = page.document;
    const probe = doc.createElement("span");
    probe.setAttribute("aria-hidden", "true");
    probe.style.cssText = "all:initial;position:fixed;visibility:hidden;pointer-events:none;width:0;height:0;overflow:hidden";
    doc.body.appendChild(probe);
    const canvas = doc.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const media = page.matchMedia("(prefers-color-scheme: dark)");
    let palette = {};
    let signature = "";
    let frame = 0;
    let stopped = false;
    const sample = (value, fallback) => {
      if (!value) return fallback;
      probe.style.removeProperty("color");
      probe.style.setProperty("color", value, "important");
      if (!probe.style.color) return fallback;
      const resolved = page.getComputedStyle(probe).color;
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = resolved;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, alpha] = ctx.getImageData(0, 0, 1, 1).data;
      return [r, g, b, alpha / 255];
    };
    const update = () => {
      frame = 0;
      if (stopped) return;
      const body = page.getComputedStyle(doc.body);
      const read = (name, fallback) => sample(body.getPropertyValue(name).trim(), fallback);
      const text = read("--SmartThemeBodyColor", sample(body.color, media.matches ? [230, 230, 230, 1] : [35, 35, 35, 1]));
      const base = luminance(text) > 0.4 ? [24, 24, 24, 1] : [248, 248, 248, 1];
      const surface = opaque(read("--SmartThemeBlurTintColor", sample(body.backgroundColor, base)), base);
      const ink = opaque(text, surface);
      const primary = opaque(read("--SmartThemeQuoteColor", ink), surface);
      const black = [0, 0, 0, 1], white = [255, 255, 255, 1];
      const contrast = (a, b) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);
      const onPrimary = contrast(primary, black) >= contrast(primary, white) ? black : white;
      const catFace = contrast(primary, surface) >= 3 ? primary : ink;
      const catDetails = contrast(catFace, black) >= contrast(catFace, white) ? black : white;
      const mode = luminance(surface) < 0.35 ? "dark" : "light";
      const native = ["Body", "Em", "Underline", "Quote", "BlurTint", "ChatTint", "Border", "Shadow"];
      palette = {
        "--ink": css(ink),
        "--surface": css(surface),
        "--muted": css(mix(ink, surface, 0.72)),
        "--control": css(mix(ink, surface, 0.06)),
        "--line": css(opaque(read("--SmartThemeBorderColor", mix(ink, surface, 0.25)), surface)),
        "--accent": css(mix(primary, surface, 0.16)),
        "--primary": css(primary),
        "--on-primary": css(onPrimary),
        "--focus": css(primary),
        "--shadow": css(read("--SmartThemeShadowColor", [0, 0, 0, 0.25])),
        "--cat-face": css(catFace),
        "--cat-ear": css(catDetails),
        "--cat-line": css(ink),
        "--cat-paper": css(mix(ink, surface, 0.06)),
        "--bg": css(surface),
        "--text": css(ink),
        "--link": css(primary),
        "--border": css(mix(ink, surface, 0.25)),
        "--quote": css(primary),
        "--em": css(opaque(read("--SmartThemeEmColor", mix(ink, surface, 0.8)), surface))
      };
      for (const name of native) {
        const key = `--SmartTheme${name}Color`;
        const value = body.getPropertyValue(key).trim();
        if (value) palette[key] = css(sample(value, ink));
      }
      const next = JSON.stringify([mode, palette]);
      if (next === signature) return;
      signature = next;
      host.dataset.theme = mode;
      host.style.colorScheme = mode;
      for (const [name, value] of Object.entries(palette)) host.style.setProperty(name, value);
      onChange();
    };
    const schedule = () => {
      if (!stopped && !frame) frame = page.requestAnimationFrame(update);
    };
    const observer = new MutationObserver(schedule);
    for (const target of [doc.documentElement, doc.body])
      observer.observe(target, { attributes: true, attributeFilter: ["style", "class", "data-theme"] });
    observer.observe(doc.head, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["href", "media", "disabled"] });
    const customStyle = doc.getElementById("custom-style");
    if (customStyle && !doc.head.contains(customStyle)) observer.observe(customStyle, { subtree: true, childList: true, characterData: true });
    const onLoad = (event) => {
      if (event.target?.matches?.('link[rel="stylesheet"]')) schedule();
    };
    media.addEventListener("change", schedule);
    page.addEventListener("resize", schedule, { passive: true });
    doc.addEventListener("load", onLoad, true);
    return {
      update,
      readerCss: () => `:root{${Object.entries(palette).map(([k, v]) => `${k}:${v}`).join(";")};color-scheme:${host.dataset.theme || "light"}}`,
      syncReader(inside) {
        const mode = host.dataset.theme || "light";
        inside.documentElement.dataset.theme = mode;
        inside.documentElement.style.colorScheme = mode;
        for (const [name, value] of Object.entries(palette)) inside.documentElement.style.setProperty(name, value);
      },
      destroy() {
        stopped = true;
        observer.disconnect();
        if (frame) page.cancelAnimationFrame(frame);
        media.removeEventListener("change", schedule);
        page.removeEventListener("resize", schedule);
        doc.removeEventListener("load", onLoad, true);
        probe.remove();
      }
    };
  }

  // reading-preferences.ts
  var KEY = "meow-reading-preferences-v1";
  function loadReadingPreferences(page) {
    try {
      const saved = JSON.parse(page.localStorage.getItem(KEY) || "{}");
      return { hideUser: saved?.hideUser === true, returnTop: saved?.returnTop === true };
    } catch {
      return { hideUser: false, returnTop: false };
    }
  }
  function saveReadingPreferences(page, value) {
    try {
      page.localStorage.setItem(KEY, JSON.stringify(value));
    } catch {
    }
  }
  function createUserMessageVisibility(doc) {
    const style = doc.createElement("style");
    style.textContent = '#chat[data-meow-hide-user="true"] .mes[is_user="true"],#chat[data-meow-hide-user="true"] .mes[data-role="user"]{display:none!important}';
    doc.head.appendChild(style);
    let chat = null;
    return {
      apply(next, enabled) {
        if (chat !== next) chat?.removeAttribute("data-meow-hide-user");
        chat = next;
        if (enabled) chat?.setAttribute("data-meow-hide-user", "true");
        else chat?.removeAttribute("data-meow-hide-user");
      },
      destroy() {
        chat?.removeAttribute("data-meow-hide-user");
        style.remove();
      }
    };
  }

  // generation-return.ts
  function createGenerationReturn({ page, identity, enabled, output, returnTo, cancelReturn }) {
    let active = null;
    let pending = null;
    let delivered = null;
    let blocked = false;
    let timer = 0;
    const sameOutput = (a, b) => a?.id === b.id && a.text === b.text && a.swipe === b.swipe;
    const cancel = () => {
      cancelReturn?.();
      active = pending = null;
      blocked = false;
      page.clearTimeout(timer);
      timer = 0;
    };
    const execute = () => {
      timer = 0;
      const request = pending;
      if (!request) return;
      if (blocked || !enabled() || request.key !== identity()) {
        pending = null;
        return;
      }
      const message = output(request.id);
      if (message?.text.trim()) {
        if (delivered?.key === request.key && sameOutput(delivered.message, message)) {
          pending = null;
          return;
        }
        if (returnTo(message.id)) {
          delivered = { key: request.key, message };
          pending = null;
          return;
        }
      }
      if (++request.attempts < 4) timer = page.setTimeout(execute, 100);
      else timer = page.setTimeout(() => {
        pending = null;
        timer = 0;
      }, 5e3);
    };
    const queue = (id) => {
      if (!enabled() || blocked || !Number.isSafeInteger(id) || id < 0) return;
      page.clearTimeout(timer);
      pending = { key: identity(), id, attempts: 0 };
      timer = page.setTimeout(execute, 100);
    };
    return {
      start(type, _options, dryRun) {
        cancel();
        delivered = null;
        blocked = !!dryRun || type === "quiet" || type === "impersonate";
        if (!blocked) active = { key: identity(), before: output() };
      },
      received(id, type) {
        if (type === "first_message" || type === "quiet" || type === "impersonate") return;
        const target = typeof id === "number" ? id : output()?.id;
        if (target !== void 0) queue(target);
      },
      rendered(id) {
        if (pending?.id === id && pending.key === identity()) queue(id);
      },
      complete() {
        const run = active;
        active = null;
        if (pending || !run || blocked || !enabled() || run.key !== identity()) return;
        const after = output();
        if (!after?.text.trim() || sameOutput(run.before, after)) return;
        if (delivered?.key !== run.key || !sameOutput(delivered.message, after)) queue(after.id);
      },
      interrupt() {
        if (pending) {
          cancel();
          blocked = true;
        }
      },
      stop() {
        cancel();
        blocked = true;
      },
      cancel
    };
  }

  // message-top.ts
  function createMessageTopReturn(page, trace) {
    let timers = [];
    const cancel = () => {
      timers.forEach((timer) => page.clearTimeout(timer));
      timers = [];
    };
    const onKey = (event) => {
      if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " ", "Escape"].includes(event.key)) cancel();
    };
    const passive = { capture: true, passive: true };
    for (const name of ["wheel", "touchstart", "pointerdown"]) page.addEventListener(name, cancel, passive);
    page.addEventListener("keydown", onKey, true);
    return {
      align(chat, message, valid) {
        cancel();
        trace?.("before-align", message);
        if (!valid() || !scrollMessageToTop(page, chat, message)) return false;
        trace?.("after-align", message);
        for (const delay of [120, 350, 800, 1500]) timers.push(page.setTimeout(() => {
          if (!valid() || !chat.isConnected || !message.isConnected || !chat.contains(message) || !message.getClientRects().length) {
            cancel();
            return;
          }
          const target = Math.max(0, Math.min(contentTop(chat, message), chat.scrollHeight - chat.clientHeight));
          if (Math.abs(chat.scrollTop - target) > 1) scrollMessageToTop(page, chat, message);
          trace?.(`after-${delay}ms`, message);
        }, delay));
        return true;
      },
      cancel,
      destroy() {
        cancel();
        for (const name of ["wheel", "touchstart", "pointerdown"]) page.removeEventListener(name, cancel, true);
        page.removeEventListener("keydown", onKey, true);
      }
    };
  }

  // scroll-diagnostics.ts
  var number = (value) => typeof value === "number" && Number.isFinite(value) ? Math.round(value * 100) / 100 : null;
  var floor = (value) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
  var domFloor = (element) => {
    const value = element?.getAttribute("mesid");
    return value && /^\d+$/.test(value) ? floor(Number(value)) : null;
  };
  function scrollGeometry(page, chat, message) {
    const measure = (element) => {
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      const style = page.getComputedStyle(element);
      return {
        top: number(rect.top),
        height: number(rect.height),
        width: number(rect.width),
        scrollTop: number(element.scrollTop),
        scrollHeight: number(element.scrollHeight),
        clientHeight: number(element.clientHeight),
        clientTop: number(element.clientTop),
        offsetHeight: number(element.offsetHeight),
        offsetTop: number(element.offsetTop),
        zoom: number(Number(style.getPropertyValue("zoom"))),
        transform: /^matrix(?:3d)?\([-\d.,\se+]+\)$/i.test(style.transform) ? style.transform : "none",
        overflowY: style.overflowY,
        flexDirection: style.flexDirection,
        overflowAnchor: style.getPropertyValue("overflow-anchor"),
        position: style.position,
        scrollSnapType: style.scrollSnapType,
        contentVisibility: style.getPropertyValue("content-visibility")
      };
    };
    const ancestors = [];
    let parent = chat?.parentElement ?? null;
    for (let depth = 0; parent && depth < 6; depth++, parent = parent.parentElement) ancestors.push(measure(parent));
    const visual = page.visualViewport;
    return {
      viewport: {
        width: number(page.innerWidth),
        height: number(page.innerHeight),
        visualWidth: number(visual?.width),
        visualHeight: number(visual?.height),
        visualTop: number(visual?.offsetTop),
        visualScale: number(visual?.scale)
      },
      targetDomId: domFloor(message),
      targetOffsetParentIsChat: message ? message.offsetParent === chat : null,
      lastRenderedId: domFloor(chat?.querySelector(".mes.last_mes[mesid]") ?? null),
      target: measure(message),
      chat: measure(chat),
      ancestors,
      document: measure(page.document.scrollingElement)
    };
  }
  function createScrollDiagnostics(snapshot, now = () => Date.now()) {
    let start = now();
    let events = [];
    let target;
    return {
      reset() {
        start = now();
        events = [];
        target = void 0;
      },
      record(phase, id) {
        try {
          if (floor(id) !== null) target = id;
          events.push({ phase, ms: number(now() - start), requestedId: floor(id), ...snapshot(id) });
          if (events.length > 18) events.shift();
        } catch {
        }
      },
      report() {
        let current;
        try {
          current = snapshot(target);
        } catch {
          current = { unavailable: true };
        }
        return JSON.stringify({ tool: "meow-scroll-diagnostics", version: SCRIPT_VERSION, events, current }, null, 2);
      }
    };
  }

  // assistant.ts
  var KEY2 = "__birdFloorNavigator_v1__";
  var POSITION_KEY = "bird-floor-position-v1";
  function startAssistant() {
    let page;
    try {
      page = window.parent;
      void page.document.body;
    } catch (error) {
      console.error("[喵喵消息助手] 无法访问酒馆主页面", error);
      return;
    }
    const doc = page.document;
    page[KEY2]?.destroy();
    const cleanups = [];
    let disposed = false;
    let history = [];
    let busy = false;
    let generation = 0;
    let frame = 0;
    let scanPending = false;
    let observedLast = -1;
    let readerState = null;
    let generating = false;
    let refreshTimer = 0;
    let archiveMode = false;
    let layoutFrame = 0;
    let chat = null;
    let messages = [];
    let identity = "";
    let bookmarkTitleFloor = null;
    let highlighted = null;
    let highlightTimer = 0;
    let position = null;
    try {
      position = JSON.parse(page.localStorage.getItem(POSITION_KEY));
    } catch (_) {
    }
    const { host, shadow, $: $2, ui, reader, archive } = createAssistantUi(doc);
    const readerTools = $2(".reader-tools");
    const readerToolsToggle = $2(".reader-tools-toggle");
    const readerHead = $2(".reader-head");
    const readerActions = $2(".reader-actions");
    let compactTools = false;
    const setReaderTools = (open) => {
      readerTools.hidden = archiveMode || compactTools && !open;
      readerToolsToggle.setAttribute("aria-expanded", String(compactTools && open));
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
    shadow.querySelectorAll(".pref-hide-user").forEach((input) => input.checked = preferences.hideUser);
    shadow.querySelectorAll(".pref-return-top").forEach((input) => input.checked = preferences.returnTop);
    const nativeTheme = createNativeTheme(page, host, () => {
      try {
        const inside = reader.frame.contentDocument;
        if (inside) {
          nativeTheme.syncReader(inside);
          messageRenderer.syncDocumentTheme(inside);
        }
      } catch (_) {
      }
    });
    const applyTheme = nativeTheme.update;
    cleanups.push(() => nativeTheme.destroy());
    const context = () => {
      try {
        return page.SillyTavern?.getContext?.() ?? (typeof SillyTavern !== "undefined" ? SillyTavern : null);
      } catch (_) {
        return null;
      }
    };
    const chatKey = (ctx) => ctx ? `${ctx.characterId ?? ""}|${ctx.groupId ?? ""}|${ctx.getCurrentChatId?.() ?? ""}` : "";
    const isBookmarked = (id) => bookmarks.has(id);
    const getBookmarkTitle = (id) => bookmarks.title(id);
    const findNeighborId = (from, delta) => {
      const last = lastId();
      for (let id = from + delta; id >= 0 && id <= last; id += delta)
        if (!isHiddenUser(id) && (!reader.skipBookmarks.checked || !isBookmarked(id))) return id;
      return null;
    };
    const floorId = (el) => Number(el.getAttribute("mesid"));
    const floorElement = (id) => chat?.querySelector(`.mes[mesid="${id}"]`);
    const isHiddenUser = (id) => {
      if (!preferences.hideUser) return false;
      const message = context()?.chat?.[id];
      if (message) return !!message.is_user;
      const element = floorElement(id);
      if (element) return element.getAttribute("is_user") === "true" || element.dataset.role === "user";
      try {
        return !!readMessage(id).is_user;
      } catch {
        return false;
      }
    };
    const readerDocument = () => readerView.document();
    let continueReading = false;
    const autoPause = $2(".auto-float");
    const autoReader = createAutoReader({
      page,
      target: () => {
        if (disposed || archiveMode || !ui.panel.hidden) return null;
        if (!readerState) return chat;
        return readerView.loading ? void 0 : readerDocument()?.scrollingElement ?? null;
      },
      surface: () => readerState ? reader.frame : chat,
      onEnd: async (signal) => {
        if (!continueReading || !readerState || archiveMode || busy || disposed) return false;
        const nextId = findNeighborId(readerState.id, 1);
        if (nextId === null) return false;
        return new Promise((resolve) => {
          let readyTimer;
          const finish = (ok) => {
            page.clearTimeout(timeout);
            page.clearTimeout(readyTimer);
            reader.frame.removeEventListener("load", loaded);
            signal.removeEventListener("abort", cancel);
            resolve(ok && !disposed && readerState?.id === nextId);
          };
          const cancel = () => finish(false);
          const loaded = () => {
            page.clearTimeout(readyTimer);
            readyTimer = page.setTimeout(() => finish(!readerView.loading), 0);
          };
          const timeout = page.setTimeout(() => finish(false), 5e3);
          signal.addEventListener("abort", cancel, { once: true });
          reader.frame.addEventListener("load", loaded);
          goTo(nextId, generation, true, 0, { focus: false }).catch(() => finish(false));
        });
      },
      onChange: (running, speed) => {
        shadow.querySelectorAll(".auto-toggle").forEach((button) => {
          button.textContent = running ? "暂停阅读" : "自动阅读";
          button.setAttribute("aria-pressed", String(running));
        });
        shadow.querySelectorAll(".auto-speed").forEach((select) => select.value = String(speed));
        const pauseParent = running && readerState ? reader.panel : ui.wrap;
        if (autoPause.parentElement !== pauseParent) pauseParent.append(autoPause);
        autoPause.hidden = !running;
        if (!running) schedule();
      }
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
    const contentTop2 = (el) => chat ? contentTop(chat, el) : 0;
    const showStatus = (message) => {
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
        if (typeof getLastMessageId === "function") return getLastMessageId();
      } catch (_) {
      }
      return messages.reduce((max, el) => Math.max(max, floorId(el)), -1);
    };
    const updateMessageBookmarkButton = (button, id) => {
      const saved = isBookmarked(id);
      button.classList.toggle("fa-solid", saved);
      button.classList.toggle("fa-regular", !saved);
      button.classList.toggle("meow-bookmarked", saved);
      button.style.color = saved ? "var(--SmartThemeQuoteColor, #d8a13b)" : "";
      button.title = saved ? "取消收藏" : "收藏此楼";
      button.setAttribute("aria-label", button.title);
      button.setAttribute("aria-pressed", String(saved));
    };
    const syncMessageBookmarkButton = (message) => {
      const menu2 = message?.querySelector(".extraMesButtons");
      const id = Number(message?.getAttribute("mesid"));
      if (!menu2 || !Number.isSafeInteger(id) || id < 0) return;
      let button = menu2.querySelector(".meow-message-bookmark-action");
      if (!button) {
        button = doc.createElement("div");
        button.className = "mes_button meow-message-bookmark-action fa-regular fa-bookmark";
        button.setAttribute("role", "button");
        button.setAttribute("tabindex", "0");
        menu2.prepend(button);
      }
      updateMessageBookmarkButton(button, id);
    };
    const syncMessageBookmarkButtons = (root = chat) => {
      if (!root) return;
      if (root.matches?.(".mes[mesid]")) syncMessageBookmarkButton(root);
      root.querySelectorAll(".mes[mesid]").forEach(syncMessageBookmarkButton);
    };
    const update = () => {
      if (disposed) return;
      const ctx = context(), nextKey = chatKey(ctx);
      if (nextKey !== identity) {
        identity = nextKey;
        bookmarks.load(identity);
        syncMessageBookmarkButtons();
        history = [];
        generation++;
        messageAccess.clear();
        readerView.clearCache();
        ui.status.textContent = "";
        hideReader();
      }
      const el = readerState ? null : currentFloor(), id = readerState ? readerState.id : el ? floorId(el) : null, last = lastId();
      observedLast = last;
      const setText = (el2, value) => {
        if (el2.textContent !== value) el2.textContent = value;
      };
      setText(ui.floor, id === null ? "—" : `${id} 楼`);
      setText(
        ui.location,
        last < 0 ? "暂无聊天" : `${readerState ? "正在阅读" : "当前"} ${id === null ? "—" : id} 楼 · 共 ${last + 1} 层`
      );
      ui.up.disabled = ui.down.disabled = ui.panelUp.disabled = ui.panelDown.disabled = busy || archiveMode || !(el || readerState);
      ui.go.disabled = busy || last < 0;
      ui.view.disabled = ui.swipes.disabled = busy || last < 0;
      ui.viewBookmarks.disabled = busy || last < 0;
      $2(".view-search").disabled = busy || last < 0;
      $2(".reader-search").disabled = busy;
      ui.back.disabled = ui.return.disabled = busy || !history.length;
      setText(ui.return.querySelector("span"), history.length ? `返回 ${history.at(-1).id} 楼` : "返回");
      if (ui.panel.getAttribute("aria-busy") !== String(busy)) ui.panel.setAttribute("aria-busy", String(busy));
      reader.previous.disabled = busy || archiveMode || !readerState || findNeighborId(readerState.id, -1) === null;
      reader.next.disabled = busy || archiveMode || !readerState || findNeighborId(readerState.id, 1) === null;
      reader.bookmark.disabled = busy || archiveMode || !readerState;
      reader.bookmark.setAttribute("aria-pressed", String(!!readerState && isBookmarked(readerState.id)));
      reader.bookmark.textContent = readerState && isBookmarked(readerState.id) ? "★ 已收藏" : "☆ 收藏";
      reader.bookmarkTitle.disabled = busy || archiveMode || !readerState;
      reader.bookmarks.disabled = busy || archiveMode || !readerState;
      const titleFloor = readerState?.id ?? null;
      if (titleFloor !== bookmarkTitleFloor) {
        bookmarkTitleFloor = titleFloor;
        reader.bookmarkTitle.value = titleFloor === null ? "" : getBookmarkTitle(titleFloor);
      } else if (readerState && shadow.activeElement !== reader.bookmarkTitle) {
        const savedTitle = isBookmarked(readerState.id) ? getBookmarkTitle(readerState.id) : "";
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
            messages = chat ? [...chat.querySelectorAll(".mes[mesid]")].filter((el) => /^\d+$/.test(el.getAttribute("mesid"))) : [];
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
          mode: "reader",
          swipeId: readerState.swipeId,
          raw: readerState.raw,
          offset: readerDocument()?.scrollingElement?.scrollTop ?? 0,
          message: readerState.reference,
          key: identity
        };
      const el = currentFloor();
      if (!el) return null;
      const id = floorId(el);
      return { id, mode: "chat", offset: chat.scrollTop - contentTop2(el), message: context()?.chat?.[id], key: identity };
    };
    const saveHistory = (entry) => {
      if (entry) {
        history.push(entry);
        if (history.length > 30) history.shift();
      }
    };
    const closePanel = (focus = false) => {
      ui.panel.hidden = true;
      ui.wrap.classList.add("shelved");
      ui.wrap.classList.remove("panel-open");
      ui.wrap.classList.remove("rail-expanded");
      reader.panel.inert = false;
      ui.rail.inert = viewportBounds(page).width <= 600;
      ui.dockHandle.inert = !reader.panel.hidden;
      ui.dockHandle.setAttribute("aria-expanded", "false");
      ui.dockHandle.setAttribute("aria-label", "展开侧边按钮");
      ui.dockHandle.title = "展开侧边按钮";
      ui.bird.setAttribute("aria-expanded", "false");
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
      ui.wrap.classList.remove("shelved");
      ui.wrap.classList.add("panel-open");
      ui.wrap.classList.remove("rail-expanded");
      reader.panel.inert = true;
      ui.rail.inert = true;
      ui.dockHandle.inert = true;
      reader.settings.open = false;
      ui.toast.hidden = true;
      ui.status.textContent = "";
      ui.bird.setAttribute("aria-expanded", "true");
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
      ui.wrap.classList.toggle("mobile", mobile);
      if (!mobile) ui.wrap.classList.remove("rail-expanded");
      const overlayOpen = !ui.panel.hidden || !reader.panel.hidden;
      ui.wrap.classList.toggle("panel-open", overlayOpen);
      const railExpanded = mobile && ui.wrap.classList.contains("rail-expanded") && !overlayOpen;
      ui.rail.inert = mobile && !railExpanded || overlayOpen;
      ui.dockHandle.hidden = !mobile;
      ui.dockHandle.inert = !mobile || overlayOpen;
      ui.dockHandle.setAttribute("aria-expanded", String(railExpanded));
      ui.dockHandle.setAttribute("aria-label", railExpanded ? "收起侧边按钮" : "展开侧边按钮");
      ui.dockHandle.title = railExpanded ? "收起侧边按钮" : "展开侧边按钮";
      ui.wrap.classList.toggle("shelved", ui.panel.hidden);
      ui.wrap.classList.toggle("compact", compact);
      ui.wrap.classList.toggle("short", short);
      const height = $2(".rail").offsetHeight;
      const width = bounds.width, winHeight = bounds.height;
      const x = Number.isFinite(position?.x) ? position.x * width : width - 74;
      const y = Number.isFinite(position?.y) ? position.y * winHeight : winHeight * 0.42;
      const dockWidth = 48;
      const left = bounds.x + (mobile ? width - dockWidth : Math.max(8, Math.min(width - 66, x)));
      const top = bounds.y + Math.max(8, Math.min(Math.max(8, winHeight - height - 12), y));
      host.style.left = `${left}px`;
      host.style.top = `${top}px`;
      host.style.right = "auto";
      const onLeft = left - bounds.x < width / 2;
      ui.wrap.classList.toggle("left", onLeft);
      $2(".bottom").hidden = mobile;
      if (mobile) {
        ui.panel.style.left = `${bounds.x}px`;
        ui.panel.style.top = `${bounds.y}px`;
        ui.panel.style.width = `${width}px`;
        ui.panel.style.height = `${winHeight}px`;
        ui.panel.style.maxHeight = "none";
      } else {
        const panelWidth = Math.min(360, width - 32);
        ui.panel.style.width = `${panelWidth}px`;
        ui.panel.style.height = "auto";
        ui.panel.style.maxHeight = `${winHeight - 32}px`;
        const panelLeft = onLeft ? left + 70 : left - panelWidth - 12;
        ui.panel.style.left = `${Math.max(bounds.x + 16, Math.min(bounds.x + width - panelWidth - 16, panelLeft))}px`;
        ui.panel.style.top = `${Math.max(bounds.y + 16, Math.min(top, bounds.y + winHeight - ui.panel.offsetHeight - 16))}px`;
      }
      const toastWidth = ui.toast.offsetWidth || 220;
      ui.toast.style.left = `${Math.max(8, Math.min(width - toastWidth - 8, onLeft ? left + 70 : left - toastWidth - 12)) - left}px`;
      ui.toast.style.right = "auto";
      ui.side.textContent = onLeft ? "移到右侧" : "移到左侧";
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
          "--tools-room",
          `${Math.max(0, reader.panel.clientHeight - readerHead.offsetHeight - $2(".reader-swipes").offsetHeight - 8)}px`
        );
        $2(".reader-options").style.setProperty(
          "--settings-room",
          `${Math.max(44, reader.panel.clientHeight - readerActions.offsetTop - readerActions.offsetHeight - 14)}px`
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
      }
    };
    const scrollTo = (top) => {
      if (typeof page.jQuery === "function") page.jQuery(chat).stop(true);
      chat.scrollTo({ top: Math.max(0, Math.min(chat.scrollHeight - chat.clientHeight, top)), behavior: "instant" });
      schedule();
    };
    const flash = (el) => {
      clearHighlight();
      const value = el.style.getPropertyValue("outline"), priority = el.style.getPropertyPriority("outline");
      el.style.setProperty("outline", "2px solid #83b3a2", "important");
      highlighted = { el, value, priority };
      highlightTimer = page.setTimeout(clearHighlight, 1100);
    };
    function clearHighlight() {
      if (highlighted) {
        const { el, value, priority } = highlighted;
        if (value) el.style.setProperty("outline", value, priority);
        else el.style.removeProperty("outline");
        highlighted = null;
      }
      page.clearTimeout(highlightTimer);
    }
    const messageAccess = createMessageAccess({ page, context, lastId });
    const { readMessage, nearestAssistant } = messageAccess;
    const bookmarks = createBookmarks(
      () => page.localStorage,
      messageAccess.bookmarkIdentity,
      () => Array.from({ length: lastId() + 1 }, (_, id) => id),
      () => {
        const chat2 = context()?.chat;
        return Array.isArray(chat2) ? chat2 : void 0;
      }
    );
    const collections = createCollectionController({
      page,
      doc,
      ui: archive,
      messages: messageAccess,
      bookmarks,
      hideUser: () => preferences.hideUser,
      visible: () => archiveMode && !disposed,
      status: showStatus
    });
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
      const state = (generating ? " · 生成中" : "") + (message.cached ? " · 缓存" : swipeId === message.swipe_id ? " · 已选" : "");
      const count = `${swipeId + 1} / ${message.swipes.length}${state}`;
      if (reader.swipeCount.textContent !== count) reader.swipeCount.textContent = count;
      reader.raw.setAttribute("aria-pressed", String(readerState.raw));
      reader.raw.textContent = readerState.raw ? "预览" : "原文";
    }
    const messageRenderer = createMessageRenderer({ page, doc, host, reader, context, lastId });
    const readerView = createReaderView({
      doc,
      host,
      frame: reader.frame,
      renderer: messageRenderer,
      depthKey: (id) => JSON.stringify([
        reader.ignoreDepth.checked,
        reader.bodyOnly.checked,
        reader.start.value,
        reader.end.value,
        reader.ignoreDepth.checked ? 0 : messageRenderer.depthAfter(id)
      ]),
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
          }
        });
        inside.addEventListener("pointerdown", autoReader.pause, { passive: true });
        inside.addEventListener("wheel", autoReader.pause, { passive: true });
        inside.addEventListener("keydown", (event) => {
          if ([" ", "ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"].includes(event.key)) autoReader.pause();
        });
        inside.addEventListener("click", (event) => {
          reader.settings.open = false;
          if (compactTools) setReaderTools(false);
          if (event.composedPath().some((el) => el.tagName === "A")) event.preventDefault();
        });
        inside.addEventListener("keydown", (event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            if (reader.settings.open) closeSettings();
            else if (!closeReaderTools()) exitReader();
          }
        });
      }
    });
    applyTheme();
    const showReader = (id, message, offset = 0, options = {}) => {
      const swipeId = Math.max(
        0,
        Math.min(
          message.swipes.length - 1,
          options.swipeId ?? (readerState?.id === id ? readerState.swipeId : message.swipe_id)
        )
      );
      const raw = options.raw ?? (readerState?.id === id ? readerState.raw : false);
      const text = message.swipes[swipeId] ?? "";
      const html = readerView.compose(id, message, swipeId, raw);
      readerState = { id, message, swipeId, raw, text, reference: context()?.chat?.[id] };
      archiveMode = false;
      collections.clear();
      archive.panel.hidden = true;
      reader.frame.hidden = false;
      $2(".reader-swipes").hidden = $2(".reader-actions").hidden = false;
      $2(".reader-auto").hidden = false;
      reader.panel.hidden = reader.mask.hidden = false;
      reader.title.textContent = `第 ${id} 楼${message.name ? ` · ${message.name}` : ""}`;
      readerView.show(html, offset);
      closePanel();
      ui.toast.hidden = true;
      if (options.focus !== false) reader.panel.focus({ preventScroll: true });
      schedule();
    };
    const goTo = async (id, token, preferReader = false, offset = 0, options = {}) => {
      if (disposed || token !== generation) throw new Error("聊天已切换，本次跳转已取消。");
      let el = !preferReader && !isHiddenUser(id) && floorElement(id);
      const virtual = page.__TAURITAVERN__?.api?.chatSurface?.isManagedOwnershipRequired?.() === true;
      if (!el && !preferReader && virtual && !isHiddenUser(id)) {
        const helper = page.TavernHelper;
        const jump = typeof triggerSlash === "function" ? triggerSlash : helper?.triggerSlash?.bind(helper);
        if (jump) {
          await jump(`/chat-jump ${id}`);
          el = floorElement(id);
        }
      }
      if (disposed || token !== generation) throw new Error("聊天已切换，本次跳转已取消。");
      if (el) {
        if (!el.getClientRects().length || el.getBoundingClientRect().height <= 0)
          throw new Error(`${id} 楼当前被隐藏，请先在酒馆中显示该楼层。`);
        hideReader();
        closePanel(true);
        scrollTo(contentTop2(el) + offset);
        flash(el);
        return;
      }
      showReader(id, readMessage(id), preferReader ? offset : 0, options);
    };
    const runNavigation = async (action) => {
      if (busy || disposed) return;
      update();
      const token = generation;
      busy = true;
      update();
      try {
        await action(token);
      } catch (error) {
        if (!disposed) showStatus(error.message || "跳转失败，请重试。");
      } finally {
        busy = false;
        if (!disposed) {
          schedule();
          update();
          place();
        }
      }
    };
    const go = () => runNavigation(async (token) => {
      const raw = ui.input.value.trim().replace(/[０-９]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 65248));
      const match = /^(?:第\s*)?(\d+)\s*(?:楼|层)?$/.exec(raw);
      const id = match ? Number(match[1]) : NaN;
      if (!Number.isSafeInteger(id) || id < 0 || id > lastId()) {
        ui.input.setAttribute("aria-invalid", "true");
        showStatus(`请输入 0～${Math.max(0, lastId())} 之间的楼层号。`);
        ui.input.focus({ preventScroll: true });
        return;
      }
      ui.input.removeAttribute("aria-invalid");
      const before = snapshot();
      showStatus(`正在前往 ${id} 楼…`);
      await goTo(id, token);
      if (disposed || token !== generation) return;
      saveHistory(before);
      showStatus(`已到 ${id} 楼`);
    });
    const back = () => runNavigation(async (token) => {
      const entry = history.at(-1);
      if (!entry || entry.key !== identity) return;
      let id = entry.id;
      if (entry.message) {
        id = context()?.chat?.indexOf(entry.message) ?? -1;
        if (id < 0) {
          history.pop();
          throw new Error("原来的楼层已被删除，无法恢复该位置。");
        }
      }
      showStatus(`正在返回 ${id} 楼…`);
      await goTo(id, token, entry.mode === "reader", entry.offset, { swipeId: entry.swipeId, raw: entry.raw });
      if (disposed || token !== generation) return;
      history.pop();
    });
    const edge = (bottom) => {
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
        showStatus("请先打开一个聊天。");
        return;
      }
      const before = snapshot();
      const top = contentTop(chat, el, bottom);
      if (Math.abs(chat.scrollTop - Math.max(0, Math.min(chat.scrollHeight - chat.clientHeight, top))) < 2) return;
      saveHistory(before);
      scrollTo(top);
      update();
    };
    listen(ui.bird, "click", () => {
      togglePanel();
    });
    listen(ui.dockHandle, "click", () => {
      if (!ui.panel.hidden) return;
      const expanded = !ui.wrap.classList.contains("rail-expanded");
      ui.wrap.classList.toggle("rail-expanded", expanded);
      ui.rail.inert = !expanded;
      ui.dockHandle.setAttribute("aria-expanded", String(expanded));
      ui.dockHandle.setAttribute("aria-label", expanded ? "收起侧边按钮" : "展开侧边按钮");
      ui.dockHandle.title = expanded ? "收起侧边按钮" : "展开侧边按钮";
    });
    listen(ui.up, "click", () => edge(false));
    listen(ui.down, "click", () => edge(true));
    listen(ui.panelUp, "click", () => {
      closePanel(true);
      edge(false);
    });
    listen(ui.panelDown, "click", () => {
      closePanel(true);
      edge(true);
    });
    listen(ui.back, "click", back);
    listen(ui.return, "click", back);
    const readerNeighbor = (delta) => runNavigation(async (token) => {
      if (!readerState) return;
      const before = snapshot(), id = findNeighborId(readerState.id, delta);
      if (id === null) return;
      await goTo(id, token, true);
      saveHistory(before);
    });
    const exitReader = () => {
      if (busy) return;
      while (history.at(-1)?.mode === "reader") history.pop();
      if (history.length) back();
      else {
        hideReader();
        update();
        place();
      }
      ui.bird.focus({ preventScroll: true });
    };
    listen(reader.previous, "click", () => readerNeighbor(-1));
    listen(reader.next, "click", () => readerNeighbor(1));
    listen(reader.exit, "click", exitReader);
    listen(reader.mask, "click", exitReader);
    const changeReaderSettings = () => runNavigation(async (token) => {
      if (readerState && !archiveMode)
        await goTo(readerState.id, token, true, readerDocument()?.scrollingElement?.scrollTop ?? 0);
    });
    for (const field of [reader.ignoreDepth, reader.bodyOnly, reader.skipBookmarks, reader.start, reader.end])
      listen(field, "change", changeReaderSettings);
    listen(reader.bookmark, "click", () => {
      if (!readerState || archiveMode) return;
      const id = readerState.id;
      bookmarks.toggle(id, reader.bookmarkTitle.value.trim());
      collections.invalidate();
      syncMessageBookmarkButton(floorElement(id));
      update();
    });
    listen(reader.bookmarkTitle, "input", () => {
      if (!readerState || !isBookmarked(readerState.id)) return;
      bookmarks.rename(readerState.id, reader.bookmarkTitle.value.trim());
      collections.invalidate();
    });
    listen(doc, "click", (event) => {
      const action = event.target?.closest?.(".meow-message-bookmark-action");
      if (!action || !chat?.contains(action)) return;
      event.preventDefault();
      event.stopPropagation();
      const message = action.closest(".mes[mesid]");
      const id = Number(message?.getAttribute("mesid"));
      if (!Number.isSafeInteger(id) || id < 0) return;
      bookmarks.toggle(id, "");
      collections.invalidate();
      updateMessageBookmarkButton(action, id);
      update();
      showStatus(isBookmarked(id) ? `已收藏第 ${id} 楼，可在喵喵助手的收藏夹中添加备注。` : `已取消第 ${id} 楼的收藏。`);
    });
    listen(doc, "keydown", (event) => {
      const action = event.target?.closest?.(".meow-message-bookmark-action");
      if (!action || event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      action.click();
    });
    const chooseSwipe = (value) => runNavigation(async (token) => {
      if (!readerState || archiveMode) return;
      const before = snapshot();
      await goTo(readerState.id, token, true, 0, { swipeId: value, raw: readerState.raw });
      saveHistory(before);
    });
    listen(reader.swipePrevious, "click", () => chooseSwipe(readerState.swipeId - 1));
    listen(reader.swipeNext, "click", () => chooseSwipe(readerState.swipeId + 1));
    listen(reader.swipeCurrent, "click", () => chooseSwipe(readMessage(readerState.id).swipe_id));
    listen(
      reader.raw,
      "click",
      () => runNavigation(async (token) => {
        if (readerState) await goTo(readerState.id, token, true, 0, { raw: !readerState.raw });
      })
    );
    const refreshReader = () => {
      if (busy || disposed || !readerState || archiveMode) return;
      try {
        const native = context()?.chat;
        const id = readerState.reference && Array.isArray(native) ? native.indexOf(readerState.reference) : readerState.id;
        if (id < 0) {
          exitReader();
          showStatus("正在阅读的消息已删除。");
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
        generating ? 400 : 120
      );
    };
    listen(
      reader.refresh,
      "click",
      () => runNavigation(async (token) => {
        if (!readerState || archiveMode) return;
        readerView.clearCache();
        await goTo(readerState.id, token, true, readerDocument()?.scrollingElement?.scrollTop ?? 0, { focus: false });
      })
    );
    const openMessage = (previous = false, latest = false) => runNavigation(async (token) => {
      const visible = readerState?.id ?? (currentFloor() ? floorId(currentFloor()) : lastId());
      const id = previous || latest ? nearestAssistant(generating || latest ? lastId() : visible) : visible;
      if (id === null || id < 0) throw new Error("当前没有可查看的消息。");
      const before = snapshot(), message = readMessage(id);
      const options = previous ? { swipeId: Math.max(0, message.swipe_id - 1), raw: false } : { raw: false };
      await goTo(id, token, true, 0, options);
      saveHistory(before);
    });
    listen(ui.view, "click", () => openMessage());
    listen(ui.swipes, "click", () => openMessage(true));
    listen(reader.latest, "click", () => openMessage(false, true));
    const openCollection = (mode) => {
      if (busy) return;
      autoReader.pause();
      setReaderTools(false);
      $2(".reader-auto").hidden = true;
      update();
      if (!readerState && !archiveMode) saveHistory(snapshot());
      archiveMode = true;
      reader.panel.hidden = reader.mask.hidden = false;
      archive.panel.hidden = false;
      reader.frame.hidden = true;
      $2(".reader-swipes").hidden = $2(".reader-actions").hidden = true;
      reader.title.textContent = collections.open(mode);
      closePanel();
      update();
      place();
      archive.search.focus({ preventScroll: true });
    };
    const openArchive = () => openCollection("replies");
    const openBookmarks = () => openCollection("bookmarks");
    const openSearch = () => openCollection("search");
    listen($2(".view-search"), "click", openSearch);
    listen($2(".reader-search"), "click", openSearch);
    listen($2(".copy-scroll-diagnostics"), "click", async () => {
      const report = scrollDiagnostics.report();
      const text = $2(".scroll-diagnostics-text");
      text.value = report;
      try {
        await page.navigator.clipboard.writeText(report);
        showStatus("回顶诊断已复制，仅含楼层编号和页面尺寸。");
      } catch {
        text.hidden = false;
        text.focus({ preventScroll: true });
        text.select();
        let copied = false;
        try {
          copied = doc.execCommand("copy");
        } catch {
        }
        showStatus(copied ? "回顶诊断已复制。" : "请长按下方诊断文字，选择全部并复制。");
      }
    });
    for (const [selector, key] of [[".pref-hide-user", "hideUser"], [".pref-return-top", "returnTop"]])
      shadow.querySelectorAll(selector).forEach((input) => listen(input, "change", () => {
        const anchor = currentFloor();
        const offset = anchor && chat ? chat.scrollTop - contentTop2(anchor) : 0;
        preferences[key] = input.checked;
        if (key === "returnTop" && !input.checked) generationReturn.cancel();
        shadow.querySelectorAll(selector).forEach((other) => other.checked = input.checked);
        saveReadingPreferences(page, preferences);
        if (key === "hideUser") {
          userVisibility.apply(chat, preferences.hideUser);
          if (anchor?.getClientRects().length) scrollTo(contentTop2(anchor) + offset);
          collections.filter();
          scan();
        }
        update();
      }));
    listen($2(".view-archive"), "click", openArchive);
    listen($2(".reader-archive"), "click", openArchive);
    listen(reader.bookmarks, "click", openBookmarks);
    listen(ui.viewBookmarks, "click", openBookmarks);
    listen(archive.search, "input", collections.input);
    listen(archive.hideBookmarks, "change", collections.filter);
    listen(archive.previous, "click", () => collections.move(-1));
    listen(archive.next, "click", () => collections.move(1));
    listen(archive.list, "click", (event) => {
      const card = event.target.closest(".history-card");
      if (!card || !collections.current) return;
      if (card.dataset.bookmarkReview !== void 0) {
        const floor2 = collections.review(Number(card.dataset.bookmarkReview));
        if (floor2 !== void 0) {
          syncMessageBookmarkButton(floorElement(floor2));
          update();
        }
        return;
      }
      if (!/^\d+$/.test(card.dataset.floor ?? "")) return;
      runNavigation(async (token) => {
        const before = readerState ? snapshot() : null;
        await goTo(Number(card.dataset.floor), token, true, 0, { raw: false });
        saveHistory(before);
      });
    });
    const menu = doc.querySelector("#extensionsMenu");
    if (menu) {
      const item = doc.createElement("div");
      item.id = "bird-message-history-menu";
      item.className = "extension_container";
      const button = doc.createElement("div");
      button.className = "list-group-item flex-container flexGap5";
      button.setAttribute("role", "button");
      button.tabIndex = 0;
      button.setAttribute("aria-label", "打开喵喵回复目录");
      const icon = doc.createElement("div");
      icon.className = "fa-fw fa-solid fa-list extensionsMenuExtensionButton";
      icon.setAttribute("aria-hidden", "true");
      const label = doc.createElement("span");
      label.textContent = "喵喵回复目录";
      button.append(icon, label);
      item.appendChild(button);
      menu.appendChild(item);
      listen(button, "click", openArchive);
      cleanups.push(() => item.remove());
    }
    listen($2("form"), "submit", (event) => {
      event.preventDefault();
      go();
    });
    listen(ui.input, "input", () => ui.input.removeAttribute("aria-invalid"));
    listen($2(".close"), "click", () => closePanel(true));
    listen(ui.side, "click", () => {
      position = {
        x: ui.wrap.classList.contains("left") ? 1 : 0,
        y: host.getBoundingClientRect().top / page.innerHeight
      };
      place();
      persistPosition();
    });
    function closeSettings() {
      reader.settings.open = false;
      reader.settings.querySelector("summary").focus({ preventScroll: true });
    }
    function closeReaderTools() {
      if (!compactTools || readerTools.hidden || reader.panel.hidden) return false;
      setReaderTools(false);
      readerToolsToggle.focus({ preventScroll: true });
      return true;
    }
    listen(readerToolsToggle, "click", () => setReaderTools(readerTools.hidden));
    listen(doc, "pointerdown", (event) => {
      const path = event.composedPath();
      if (reader.settings.open && !path.includes(reader.settings)) reader.settings.open = false;
      if (compactTools && !readerTools.hidden && !path.includes(readerTools) && !path.includes(readerToolsToggle)) setReaderTools(false);
      if (!path.includes(host)) {
        if (!ui.panel.hidden) closePanel();
        if (ui.wrap.classList.contains("rail-expanded")) {
          ui.wrap.classList.remove("rail-expanded");
          place();
        }
      }
      if (!path.some((el) => el instanceof page.Element && (el.classList.contains("auto-controls") || el.classList.contains("auto-float")))) autoReader.pause();
    }, { capture: true, passive: true });
    listen(doc, "wheel", autoReader.pause, { passive: true });
    listen(doc, "visibilitychange", () => {
      if (doc.hidden) autoReader.pause();
    });
    listen(page, "blur", () => {
      autoReader.pause();
      page.setTimeout(() => {
        if (doc.activeElement?.tagName === "IFRAME" && !host.contains(doc.activeElement)) {
          ui.wrap.classList.remove("rail-expanded");
          requestPlace();
        }
      }, 0);
    });
    shadow.querySelectorAll(".auto-toggle").forEach((button) => listen(button, "click", () => {
      if (autoReader.running) {
        autoReader.pause();
        return;
      }
      if (archiveMode) return;
      closePanel();
      if (compactTools) setReaderTools(false);
      autoReader.start();
    }));
    shadow.querySelectorAll(".auto-speed").forEach((select) => {
      select.value = String(autoReader.speed);
      listen(select, "change", () => autoReader.setSpeed(Number(select.value)));
    });
    shadow.querySelectorAll(".auto-continue").forEach((input) => listen(input, "change", () => {
      continueReading = input.checked;
      shadow.querySelectorAll(".auto-continue").forEach((other) => other.checked = continueReading);
    }));
    listen(autoPause, "click", autoReader.pause);
    listen(doc, "keydown", (event) => {
      if (event.key === "Escape" || [" ", "ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"].includes(event.key) && !event.composedPath().some((el) => el instanceof page.Element && el.classList.contains("auto-controls"))) autoReader.pause();
      if (event.key === "Tab" && !ui.panel.hidden) {
        const controls = [...ui.panel.querySelectorAll("button:not(:disabled),input:not(:disabled),select,summary,textarea")].filter(
          (el) => el.getClientRects().length
        );
        const first = controls[0], last = controls.at(-1), active = shadow.activeElement;
        if (controls.length && (!ui.panel.contains(active) || active === ui.panel || (event.shiftKey ? active === first : active === last))) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus({ preventScroll: true });
        }
      }
      if (event.key === "Escape") {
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
      controls: [ui.bird, ui.dockHandle],
      host,
      enabled: () => !busy && ui.panel.hidden && reader.panel.hidden,
      verticalOnly: () => viewportBounds(page).width <= 600,
      touchHoldMs: (control) => control === ui.dockHandle && viewportBounds(page).width <= 600 ? 180 : 0,
      onMove: (dx, dy, origin) => {
        const bounds = viewportBounds(page);
        position = { x: (origin.left + dx - bounds.x) / bounds.width, y: (origin.top + dy - bounds.y) / bounds.height };
        requestPlace();
      },
      onEnd: () => {
        place();
        persistPosition();
      }
    }));
    listen(page, "resize", () => {
      requestPlace();
      schedule();
    });
    if (typeof page.ResizeObserver === "function") {
      const panelObserver = new page.ResizeObserver(requestPlace);
      panelObserver.observe(ui.panel);
      cleanups.push(() => panelObserver.disconnect());
    }
    if (page.visualViewport) {
      listen(page.visualViewport, "resize", requestPlace);
      listen(page.visualViewport, "scroll", requestPlace);
    }
    const scrollDiagnostics = createScrollDiagnostics((id) => {
      const visible = currentFloor();
      return {
        enabled: preferences.returnTop,
        busy,
        archiveMode,
        readerOpen: !!readerState,
        latestStoredId: lastId(),
        visibleId: visible ? floorId(visible) : null,
        ...scrollGeometry(page, chat, id === void 0 ? null : floorElement(id))
      };
    });
    const messageTopReturn = createMessageTopReturn(page, (phase, message) => scrollDiagnostics.record(phase, floorId(message)));
    cleanups.push(() => messageTopReturn.destroy());
    const generationReturn = createGenerationReturn({
      page,
      identity: () => chatKey(context()),
      enabled: () => !disposed && preferences.returnTop,
      cancelReturn: () => messageTopReturn.cancel(),
      output: (requestedId) => {
        const id = requestedId ?? nearestAssistant();
        if (id === null) return null;
        try {
          const message = readMessage(id);
          if (message.is_user || message.is_system || message.extra?.type === "narrator") return null;
          return { id, text: message.mes, swipe: message.swipe_id };
        } catch {
          return null;
        }
      },
      returnTo: (id) => {
        scrollDiagnostics.record("return-request", id);
        if (disposed || busy || archiveMode) return true;
        if (readerState) {
          if (readerState.id !== id) return true;
          page.clearTimeout(refreshTimer);
          refreshTimer = 0;
          goTo(id, generation, true, 0, { focus: false }).catch(() => {
          });
        } else {
          const element = floorElement(id);
          if (element?.getClientRects().length) {
            autoReader.pause();
            saveHistory(snapshot());
            const key = chatKey(context());
            const scrolled = messageTopReturn.align(chat, element, () => !disposed && preferences.returnTop && !busy && !archiveMode && !readerState && chatKey(context()) === key);
            update();
            return scrolled;
          }
          return false;
        }
        return true;
      }
    });
    cleanups.push(() => generationReturn.cancel());
    for (const name of ["wheel", "touchstart", "pointerdown"])
      listen(doc, name, generationReturn.interrupt, { capture: true, passive: true });
    listen(doc, "keydown", (event) => {
      if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " ", "Escape"].includes(event.key))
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
      const next = doc.querySelector("#chat");
      if (next === chat) return;
      if (chat) chat.removeEventListener("scroll", onChatScroll);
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
        chat.addEventListener("scroll", onChatScroll, { passive: true });
        chatObserver = new page.MutationObserver((records) => {
          for (const record of records)
            for (const node of record.addedNodes)
              if (node.nodeType === 1) syncMessageBookmarkButtons(node);
          scan();
        });
        chatObserver.observe(chat, { childList: true });
      }
      scan();
    };
    const interval = page.setInterval(() => {
      bindChat();
      if (chatKey(context()) !== identity || lastId() !== observedLast) schedule();
      if (generating && readerState && !archiveMode) scheduleRefresh();
    }, 1e3);
    if (typeof eventOn === "function" && typeof tavern_events !== "undefined") {
      if (tavern_events.MESSAGE_RECEIVED) {
        const sub = eventOn(tavern_events.MESSAGE_RECEIVED, (id, type) => {
          scan();
          collections.invalidate();
          if (preferences.returnTop) scrollDiagnostics.record("message-received", typeof id === "number" ? id : void 0);
          generationReturn.received(id, type);
        });
        cleanups.push(() => sub.stop());
      }
      if (tavern_events.CHARACTER_MESSAGE_RENDERED) {
        const sub = eventOn(tavern_events.CHARACTER_MESSAGE_RENDERED, (id) => {
          scan();
          collections.invalidate();
          scheduleRefresh();
          if (preferences.returnTop) scrollDiagnostics.record("message-rendered", typeof id === "number" ? id : void 0);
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
        ui.status.textContent = "";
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
        const sub = eventOn(tavern_events.USER_MESSAGE_RENDERED, () => {
          scan();
          collections.invalidate();
        });
        cleanups.push(() => sub.stop());
      }
      for (const name of ["MESSAGE_DELETED", "MESSAGE_SWIPED", "MESSAGE_EDITED", "MESSAGE_UPDATED", "MESSAGE_SWIPE_DELETED"]) {
        if (tavern_events[name]) {
          const sub = eventOn(tavern_events[name], (data) => {
            messageAccess.clear();
            if (name === "MESSAGE_DELETED") reconcileBookmarks();
            else {
              const floor2 = typeof data === "number" ? data : data?.messageId;
              if (Number.isSafeInteger(floor2)) {
                for (const id of bookmarks.refresh(floor2)) syncMessageBookmarkButton(floorElement(id));
                if (name === "MESSAGE_SWIPE_DELETED" && readerState?.id === floor2 && Number.isSafeInteger(data?.swipeId) && data.swipeId >= 0 && data.swipeId < readerState.swipeId) {
                  readerState.swipeId--;
                }
              }
            }
            collections.invalidate();
            if (name === "MESSAGE_DELETED") scan();
            scheduleRefresh();
          });
          cleanups.push(() => sub.stop());
        }
      }
      if (tavern_events.GENERATION_STARTED) {
        const sub = eventOn(tavern_events.GENERATION_STARTED, (type, options, dryRun) => {
          scrollDiagnostics.reset();
          if (preferences.returnTop) scrollDiagnostics.record("generation-started");
          generationReturn.start(type, options, dryRun);
          generating = true;
          try {
            const id = nearestAssistant();
            if (id !== null) readMessage(id);
          } catch (_) {
          }
          updateSwipeControls();
          scheduleRefresh();
        });
        cleanups.push(() => sub.stop());
      }
      for (const name of ["GENERATION_ENDED", "GENERATION_STOPPED"]) {
        if (tavern_events[name]) {
          const sub = eventOn(tavern_events[name], () => {
            if (preferences.returnTop) scrollDiagnostics.record(name === "GENERATION_ENDED" ? "generation-ended" : "generation-stopped");
            if (name === "GENERATION_ENDED") generationReturn.complete();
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
      chat?.removeEventListener("scroll", onChatScroll);
      chatObserver?.disconnect();
      cleanups.forEach((fn) => fn());
      doc.querySelectorAll(".meow-message-bookmark-action").forEach((button) => button.remove());
      host.remove();
      if (page[KEY2]?.destroy === destroy) delete page[KEY2];
    };
    page[KEY2] = { destroy };
    listen(window, "pagehide", destroy, { once: true });
    identity = chatKey(context());
    bookmarks.load(identity);
    bindChat();
    syncMessageBookmarkButtons();
    update();
    place();
  }

  // script-metadata.ts
  function syncScriptMetadata() {
    try {
      if (typeof getScriptId !== "function") return;
      const helper = window.parent?.TavernHelper;
      const getTrees = typeof getScriptTrees === "function" ? getScriptTrees : helper?.getScriptTrees;
      const updateTrees = typeof updateScriptTreesWith === "function" ? updateScriptTreesWith : helper?.updateScriptTreesWith;
      if (!getTrees || !updateTrees) return;
      const id = getScriptId();
      const name = `喵喵消息助手 v${SCRIPT_VERSION}`;
      const find = (trees) => {
        for (const item of trees) {
          if (item.type === "script" && item.id === id) return item;
          if (item.type === "folder") {
            const found = find(item.scripts ?? []);
            if (found) return found;
          }
        }
        return null;
      };
      for (const type of ["global", "preset", "character"]) {
        const own = find(getTrees({ type }));
        if (!own) continue;
        if (own.name !== name && /^喵喵消息助手(?:\s+v[\d.]+)?$/.test(own.name)) {
          updateTrees((trees) => {
            const current = find(trees);
            if (current) current.name = name;
            return trees;
          }, { type });
        }
        return;
      }
    } catch (error) {
      console.warn("[喵喵消息助手] 列表版本名称同步失败", error);
    }
  }

  // index.ts
  $(() => {
    errorCatched(startAssistant)();
    syncScriptMetadata();
  });
})();
