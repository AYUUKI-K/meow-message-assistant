export type CollectionCard = {
  id?: number;
  reviewIndex?: number;
  title: string;
  meta: string;
  preview: string;
};

export function messagePreview(text: unknown): string {
  return String(text || '')
    .slice(0, 4000)
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}

export function renderCollectionPage<T>(
  doc: Document,
  archive: Record<string, any>,
  rows: readonly T[],
  requested: number,
  unit: string,
  emptyText: string,
  project: (row: T) => CollectionCard,
) {
  const pageSize = 10;
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const page = Math.max(0, Math.min(pages - 1, requested));
  archive.page.textContent = `${page + 1} / ${pages} · ${rows.length} ${unit}`;
  archive.previous.disabled = page === 0;
  archive.next.disabled = page === pages - 1;
  const list = doc.createDocumentFragment();
  for (const row of rows.slice(page * pageSize, (page + 1) * pageSize)) {
    const item = project(row);
    const card = doc.createElement(item.id !== undefined || item.reviewIndex !== undefined ? 'button' : 'div');
    card.className = 'history-card';
    if (card instanceof doc.defaultView!.HTMLButtonElement) {
      card.type = 'button';
      if (item.id !== undefined) card.dataset.floor = String(item.id);
      else card.dataset.bookmarkReview = String(item.reviewIndex);
    }
    const title = doc.createElement('strong');
    title.textContent = item.title;
    const meta = doc.createElement('span');
    meta.textContent = item.meta;
    const preview = doc.createElement('p');
    preview.textContent = item.preview;
    card.append(title, meta, preview);
    list.appendChild(card);
  }
  if (!rows.length) {
    const empty = doc.createElement('p');
    empty.className = 'history-empty';
    empty.textContent = emptyText;
    list.appendChild(empty);
  }
  archive.list.replaceChildren(list);
  archive.list.scrollTop = 0;
  return page;
}
