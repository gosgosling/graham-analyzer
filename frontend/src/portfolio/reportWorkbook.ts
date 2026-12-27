import { strFromU8, unzipSync } from 'fflate';

const limit = 32 * 1024 * 1024;
export function workbookRows(bytes: Uint8Array): string[][] {
  let total = 0;
  let cells = 0;
  const files = unzipSync(bytes, {filter: file => {
    if (!/^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/.test(file.name)) return false;
    total += file.originalSize;
    if (total > limit) throw new Error('Слишком большая книга');
    return true;
  }});
  function xml(path: string) {
    const source = strFromU8(files[path]);
    if (/<!DOCTYPE/i.test(source)) throw new Error('Неверный XML');
    const doc = new DOMParser().parseFromString(source, 'application/xml');
    if (doc.querySelector('parsererror')) throw new Error('Неверный XML');
    return doc;
  }
  const strings = 'xl/sharedStrings.xml';
  const shared = files[strings] ? Array.from(xml(strings).getElementsByTagNameNS('*','si'), s => s.textContent ?? '') : [];
  const rows: string[][] = [];
  for (const path of Object.keys(files).filter(name => name !== strings)) {
    rows.push([]);
    for (const row of Array.from(xml(path).getElementsByTagNameNS('*','row'))) {
      const values: string[] = [];
      for (const cell of Array.from(row.getElementsByTagNameNS('*','c'))) {
        if (++cells > 300000) throw new Error('Слишком много ячеек');
        const col = cell.getAttribute('r')?.match(/^[A-Z]+/)?.[0];
        const index = col ? Array.from(col).reduce((n,c) => n*26+c.charCodeAt(0)-64,0)-1 : values.length;
        if (index > 255) continue;
        const type = cell.getAttribute('t');
        const value = cell.getElementsByTagNameNS('*','v')[0]?.textContent ?? '';
        values[index] = (type === 's' ? shared[Number(value)] ?? '' : type === 'inlineStr' ? cell.textContent ?? '' : value).trim();
      }
      if (values.some(Boolean)) rows.push(values);
    }
  }
  return rows;
}
