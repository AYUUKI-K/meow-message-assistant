import type { ReaderMessage } from './message-access';
import type { createMessageRenderer } from './message-renderer';

type ViewOptions = {
  doc: Document;
  frame: HTMLIFrameElement;
  host: HTMLElement;
  renderer: ReturnType<typeof createMessageRenderer>;
  depthKey: (id: number) => string;
  themeCss: () => string;
  onLoad: (inside: Document) => void;
  onError: (message: string) => void;
};

const readerStyle = `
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
const policy = "default-src 'none'; img-src https: http: data: blob:; style-src 'unsafe-inline' https: http:; font-src https: http: data:; script-src 'unsafe-inline' https: http: blob:; frame-src 'self' about: data: blob:; form-action 'none'; base-uri 'none'";

export function createReaderView({ doc, frame, host, renderer, depthKey, themeCss, onLoad, onError }: ViewOptions) {
  let load = 0;
  let loading = false;
  let pipeline: unknown[] = [];
  const cache = new Map<string, { text: string; html: string }>();
  const frameDocument = () => {
    try { return frame.contentDocument; } catch { return null; }
  };
  const compose = (id: number, message: ReaderMessage, swipe: number, raw: boolean) => {
    const text = message.swipes[swipe] ?? '';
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
      template = doc.createElement('template');
      const pre = doc.createElement('pre');
      pre.textContent = text || '（此回复暂为空）';
      template.content.append(pre);
    } else {
      template = renderer.renderContent(id, { ...message, mes: renderer.extractBody(text) || '（此回复暂为空）' });
    }
    renderer.sanitizeContent(template.content);
    renderer.prepareDocuments(template.content);
    const html = template.innerHTML;
    cache.delete(key);
    cache.set(key, { text, html });
    let size = [...cache.values()].reduce((sum, entry) => sum + entry.text.length + entry.html.length, 0);
    while (cache.size > 6 || size > 2_000_000) {
      const oldest = cache.entries().next().value!;
      size -= oldest[1].text.length + oldest[1].html.length;
      cache.delete(oldest[0]);
    }
    return html;
  };
  return {
    compose,
    document: frameDocument,
    get loading() { return loading; },
    clearCache: () => cache.clear(),
    hide() {
      load++;
      loading = false;
      renderer.unmountDocuments();
      frame.onload = null;
      frame.removeAttribute('srcdoc');
    },
    show(html: string, offset: number) {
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
          onError('这层的美化未能全部加载，可以切换到原文阅读。');
        }
      };
      const theme = host.dataset.theme === 'dark' ? 'dark' : 'light';
      frame.srcdoc = `<!doctype html><html data-theme="${theme}" data-meow-read="${serial}"><head>
        <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <meta http-equiv="Content-Security-Policy" content="${policy}">
        <style>${themeCss()}${readerStyle}</style></head><body class="mes_text">${html}</body></html>`;
    },
  };
}
