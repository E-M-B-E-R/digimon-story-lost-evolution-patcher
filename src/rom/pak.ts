import { equal, setU32, u32, type Bytes } from './bytes';

const RAW = 0x80000000;

/** Okumura LZSS: 4096-byte ring that starts at 0xFEE, flag bit 1 = literal. */
export function lzssDecode(src: Uint8Array, size: number): Bytes {
  const ring = new Uint8Array(4096);
  const out = new Uint8Array(size);
  let r = 0xfee;
  let i = 0;
  let o = 0;
  let flags = 0;
  const put = (c: number) => {
    if (o < size) out[o++] = c;
    ring[r] = c;
    r = (r + 1) & 4095;
  };
  while (o < size && i < src.length) {
    flags >>= 1;
    if (!(flags & 0x100)) {
      flags = src[i++] | 0xff00;
      if (i >= src.length) break;
    }
    if (flags & 1) {
      put(src[i++]);
    } else {
      if (i + 1 >= src.length) break;
      const lo = src[i++];
      const hi = src[i++];
      const pos = lo | ((hi & 0xf0) << 4);
      for (let k = 0; k < (hi & 0x0f) + 3; k++) put(ring[(pos + k) & 4095]);
    }
  }
  if (o !== size) throw new Error('a compressed archive entry is damaged');
  return out;
}

/** Makes the same choices as lzss_encode of tools/pak.py, so both give the same bytes. */
export function lzssEncode(data: Uint8Array): Bytes {
  const n = data.length;
  const out: number[] = [];
  const heads = new Map<number, number[]>();
  const key = (k: number) => data[k] | (data[k + 1] << 8) | (data[k + 2] << 16);
  let flagPos = 0;
  let bit = 8;
  for (let i = 0; i < n; ) {
    if (bit === 8) {
      flagPos = out.length;
      out.push(0);
      bit = 0;
    }
    let bestLength = 0;
    let best = 0;
    if (i + 3 <= n) {
      const candidates = heads.get(key(i)) ?? [];
      for (let c = candidates.length - 1; c >= Math.max(0, candidates.length - 64); c--) {
        const j = candidates[c];
        if (i - j > 4078) break;
        let k = 0;
        while (k < 18 && i + k < n && data[j + k] === data[i + k]) k++;
        if (k > bestLength) {
          bestLength = k;
          best = j;
          if (k === 18) break;
        }
      }
    }
    const step = bestLength >= 3 ? bestLength : 1;
    if (bestLength >= 3) {
      const pos = (0xfee + best) & 4095;
      out.push(pos & 0xff, ((pos >> 4) & 0xf0) | (bestLength - 3));
    } else {
      out[flagPos] |= 1 << bit;
      out.push(data[i]);
    }
    bit++;
    for (let k = i; k < Math.min(i + step, n - 2); k++) {
      const list = heads.get(key(k));
      if (list) list.push(k);
      else heads.set(key(k), [k]);
    }
    i += step;
  }
  return new Uint8Array(out);
}

interface Entry {
  offset: number;
  size: number;
  stored: number;
  flags: number;
}

/** A "2.01" PAK archive. Entries that are not changed keep their stored bytes. */
export class Pak {
  private readonly table: Entry[] = [];
  private readonly changed = new Map<number, Bytes>();

  constructor(private readonly raw: Uint8Array) {
    if (String.fromCharCode(...raw.subarray(4, 8)) !== '2.01') throw new Error('not a 2.01 PAK archive');
    for (let i = 0; i < u32(raw, 0); i++) {
      const o = 16 + i * 16;
      this.table.push({ offset: u32(raw, o), size: u32(raw, o + 4), stored: u32(raw, o + 8), flags: u32(raw, o + 12) });
    }
  }

  get length(): number {
    return this.table.length;
  }

  /** A copy of the current contents of an entry. */
  get(i: number): Bytes {
    return this.changed.get(i)?.slice() ?? this.original(i);
  }

  set(i: number, data: Bytes): void {
    if (equal(data, this.original(i))) this.changed.delete(i);
    else this.changed.set(i, data);
  }

  get dirty(): boolean {
    return this.changed.size > 0;
  }

  build(): Bytes {
    const parts = this.table.map((e, i) => {
      const data = this.changed.get(i);
      if (!data) return { size: e.size, flags: e.flags, bytes: this.raw.subarray(e.offset, e.offset + e.stored) };
      if (e.flags & RAW) return { size: data.length, flags: RAW, bytes: data };
      const packed = lzssEncode(data);
      const bytes = new Uint8Array(4 + packed.length);
      setU32(bytes, 0, packed.length);
      bytes.set(packed, 4);
      return { size: data.length, flags: 0, bytes };
    });
    const header = 16 + 16 * parts.length;
    const out = new Uint8Array(parts.reduce((sum, p) => sum + ((p.bytes.length + 3) & ~3), header));
    setU32(out, 0, parts.length);
    out.set([0x32, 0x2e, 0x30, 0x31], 4);
    let at = header;
    parts.forEach((p, i) => {
      [at, p.size, p.bytes.length, p.flags].forEach((v, k) => setU32(out, 16 + i * 16 + k * 4, v));
      out.set(p.bytes, at);
      at += (p.bytes.length + 3) & ~3;
    });
    return out;
  }

  private original(i: number): Bytes {
    const e = this.table[i];
    if (!e) throw new Error(`the archive has no entry ${i}`);
    const stored = this.raw.slice(e.offset, e.offset + e.stored);
    return e.flags & RAW ? stored : lzssDecode(stored.subarray(4), e.size);
  }
}
