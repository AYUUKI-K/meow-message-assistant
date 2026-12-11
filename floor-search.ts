import { messagePreview, renderCollectionPage } from './archive';
export type SearchRow = { id: number; name: string; role: string; text: string };

export async function searchFloors(rows: SearchRow[], keyword: string, include: (row: SearchRow) => boolean,
  cancelled: () => boolean, yieldWork: () => Promise<void>): Promise<SearchRow[] | null> {
  const query = keyword.trim().replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).toLocaleLowerCase();
  const floor = /^(?:#|第\s*)?(\d+)\s*(?:楼|层)?$/.exec(query);
  const result: SearchRow[] = [];
  let started = performance.now();
  for (let i = 0; i < rows.length; i++) {
    if (cancelled()) return null;
    const row = rows[i];
    if (include(row) && (!query || (floor ? row.id === Number(floor[1]) :
      `${row.name} ${row.role}`.toLocaleLowerCase().includes(query) || row.text.toLocaleLowerCase().includes(query)))) result.push(row);
    if (i % 32 === 31 && performance.now() - started >= 6) { await yieldWork(); started = performance.now(); }
  }
  return cancelled() ? null : result;
}

export function renderSearchPage(doc: Document, archive: Record<string, any>, rows: SearchRow[], requested: number, keyword: string) {
  const query = keyword.trim().toLocaleLowerCase();
  return renderCollectionPage(doc, archive, rows, requested, '层', '没有匹配的楼层', row => {
    const index = query ? row.text.toLocaleLowerCase().indexOf(query) : 0;
    const start = Math.max(0, index - 45);
    return {
      id: row.id,
      title: `${row.id} 楼 · ${row.name || row.role}`,
      meta: row.role,
      preview: (start ? '…' : '') + messagePreview(row.text.slice(start)),
    };
  });
}
