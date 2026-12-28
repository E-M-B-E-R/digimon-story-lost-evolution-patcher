import { setU32, u32, type Bytes } from './bytes';

/** The strings of a message page as raw Shift-JIS bytes: u32 0, u32 count, count x u32 offset, strings that end with 0. */
export function decodePage(page: Uint8Array): Bytes[] {
  return Array.from({ length: u32(page, 4) }, (_, i) => {
    const start = u32(page, 8 + i * 4);
    const end = page.indexOf(0, start);
    if (start >= page.length || end < 0) throw new Error('a message page is damaged');
    return page.slice(start, end);
  });
}

export function encodePage(strings: Uint8Array[]): Bytes {
  const header = 8 + 4 * strings.length;
  const space = (s: Uint8Array) => (s.length + 4) & ~3; // with the 0, rounded up to 4
  const out = new Uint8Array(strings.reduce((sum, s) => sum + space(s), header));
  setU32(out, 4, strings.length);
  let at = header;
  strings.forEach((s, i) => {
    setU32(out, 8 + i * 4, at);
    out.set(s, at);
    at += space(s);
  });
  return out;
}

export function asciiBytes(text: string): Bytes {
  if (!/^[\n\x20-\x7e]*$/.test(text)) throw new Error('only ASCII text can be written');
  return Uint8Array.from(text, (c) => c.charCodeAt(0));
}
