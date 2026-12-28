import { blzDecompress } from './blz';
import { equal, fromHex, setU32, toHex, u32, type Bytes } from './bytes';
import { Pak } from './pak';

const ARM9_BASE = 0x02000000;
const FOOTER = 12; // behind the ARM9, not counted in its size
/** The Python tools move the neighbours of files from this size on. None of our edits needs that. */
const BIG_FILE = 0x400000;

export function crc16(data: Uint8Array): number {
  let crc = 0xffff;
  for (const b of data) {
    crc ^= b;
    for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >> 1) ^ 0xa001 : crc >> 1;
  }
  return crc;
}

/** A decompressed code module. Addresses are RAM addresses. */
export class Module {
  readonly data: Bytes;

  constructor(
    readonly name: string,
    private readonly original: Bytes,
    readonly base: number,
  ) {
    this.data = original.slice();
  }

  /** Replace bytes; refuses if the present ones are not the expected ones. */
  patch(addr: number, oldHex: string, newHex: string): void {
    const o = addr - this.base;
    const size = oldHex.length / 2;
    if (newHex.length !== oldHex.length || o < 0 || o + size > this.data.length) {
      throw new Error(`${this.name}: invalid edit at 0x${addr.toString(16)}`);
    }
    if (toHex(this.data.subarray(o, o + size)) !== oldHex) {
      throw new Error(`${this.name}: unexpected contents at 0x${addr.toString(16)}`);
    }
    this.data.set(fromHex(newHex), o);
  }

  get dirty(): boolean {
    return !equal(this.data, this.original);
  }
}

function moduleParams(body: Uint8Array): number {
  for (let i = 0x1c; i + 4 <= body.length; i++) {
    if (body[i] === 0xde && body[i + 1] === 0xc0 && body[i + 2] === 0x06 && body[i + 3] === 0x21) return i - 0x1c;
  }
  throw new Error('the ARM9 has no module parameters');
}

/** Reads a DS ROM and writes a changed copy, laid out exactly as tools/rompatch.py of the disassembly does it. */
export class Rom {
  private readonly fat: number;
  private readonly overlayTable: number;
  private readonly files: Map<string, number>;
  private arm9Module?: Module;
  private readonly overlays = new Map<number, { module: Module; index: number; file: number }>();
  private readonly paks = new Map<string, Pak>();

  constructor(private readonly source: Bytes) {
    this.fat = u32(source, 0x48);
    this.overlayTable = u32(source, 0x50);
    this.files = this.readFileNames();
  }

  get arm9(): Module {
    if (!this.arm9Module) {
      const start = u32(this.source, 0x20);
      const stored = this.source.slice(start, start + u32(this.source, 0x2c));
      const compressed = u32(stored, moduleParams(stored) + 0x10) !== 0;
      this.arm9Module = new Module('arm9', compressed ? blzDecompress(stored) : stored, ARM9_BASE);
    }
    return this.arm9Module;
  }

  overlay(id: number): Module {
    const known = this.overlays.get(id);
    if (known) return known.module;
    for (let index = 0; index < u32(this.source, 0x54) / 32; index++) {
      const o = this.overlayTable + index * 32;
      if (u32(this.source, o) !== id) continue;
      const file = u32(this.source, o + 24);
      const stored = this.fileBytes(file);
      const compressed = this.source[o + 31] !== 0;
      const module = new Module(`overlay ${id}`, compressed ? blzDecompress(stored) : stored, u32(this.source, o + 4));
      this.overlays.set(id, { module, index, file });
      return module;
    }
    throw new Error(`the ROM has no overlay ${id}`);
  }

  pak(path: string): Pak {
    let pak = this.paks.get(path);
    if (!pak) {
      pak = new Pak(this.fileBytes(this.fileId(path)));
      this.paks.set(path, pak);
    }
    return pak;
  }

  /** The changed ROM as a new array, or a plain copy if nothing was changed. */
  build(): Bytes {
    const files: { id: number; data: Bytes }[] = [];
    const arm9 = this.arm9Module?.dirty ? this.arm9Module.data.slice() : undefined;
    const overlays = [...this.overlays.values()].filter((o) => o.module.dirty);
    for (const o of overlays) files.push({ id: o.file, data: o.module.data });
    for (const [path, pak] of this.paks) if (pak.dirty) files.push({ id: this.fileId(path), data: pak.build() });
    if (!arm9 && !files.length) return this.source.slice();

    // First decide where everything goes, then allocate the result once.
    const writes: { at: number; data: Uint8Array }[] = [];
    const cleared: [number, number][] = [];
    let free: [number, number][] = []; // places that moved files left
    let end = this.source.length;
    const align = (n: number, to: number) => Math.ceil(n / to) * to;
    /** Gives up the place of a file, joined with free neighbours. */
    const release = ([start, stop]: [number, number]) => {
      cleared.push([start, stop]);
      let [s, e] = [start, align(stop, 4)];
      free = free.filter(([a, b]) => {
        if (a > e || b < s) return true;
        [s, e] = [Math.min(a, s), Math.max(b, e)];
        return false;
      });
      free.push([s, e]);
    };
    /** Puts data into the smallest free place that is large enough, else at the end of the ROM. */
    const append = (data: Uint8Array) => {
      const gap = [...free]
        .sort((a, b) => a[1] - a[0] - (b[1] - b[0]))
        .find(([a, b]) => align(a, 0x200) + data.length <= b);
      const at = align(gap ? gap[0] : end, 0x200);
      if (gap) {
        const rest: [number, number][] = [[gap[0], at], [align(at + data.length, 4), gap[1]]];
        free = [...free.filter((g) => g !== gap), ...rest.filter(([a, b]) => b > a)];
      } else {
        end = at + data.length;
      }
      writes.push({ at, data });
      return at;
    };

    let arm9At = 0;
    if (arm9) {
      setU32(arm9, moduleParams(arm9) + 0x10, 0); // stored uncompressed
      const footer = u32(this.source, 0x20) + u32(this.source, 0x2c);
      const stored = new Uint8Array(arm9.length + FOOTER);
      stored.set(arm9);
      stored.set(this.source.subarray(footer, footer + FOOTER), arm9.length);
      arm9At = append(stored);
    }
    const places = new Map<number, [number, number]>();
    const moved: typeof files = [];
    for (const f of files.sort((a, b) => a.data.length - b.data.length)) {
      const [s, e] = this.place(f.id);
      if (f.data.length <= e - s) {
        writes.push({ at: s, data: f.data });
        places.set(f.id, [s, s + f.data.length]);
      } else if (f.data.length < BIG_FILE) {
        release([s, e]);
        moved.push(f);
      } else {
        throw new Error('a large file grew, which this patcher does not support');
      }
    }
    for (const f of moved.sort((a, b) => b.data.length - a.data.length)) {
      const at = append(f.data);
      places.set(f.id, [at, at + f.data.length]);
    }

    const grown = end !== this.source.length;
    const out = new Uint8Array(grown ? (end + 3) & ~3 : end).fill(0xff, this.source.length);
    out.set(this.source);
    for (const [s, e] of cleared) out.fill(0xff, s, e);
    for (const w of writes) out.set(w.data, w.at);
    for (const [id, [s, e]] of places) {
      setU32(out, this.fat + id * 8, s);
      setU32(out, this.fat + id * 8 + 4, e);
    }
    for (const o of overlays) setU32(out, this.overlayTable + o.index * 32 + 28, 0);
    if (arm9) {
      setU32(out, 0x20, arm9At);
      setU32(out, 0x2c, arm9.length);
    }
    if (grown) {
      setU32(out, 0x80, out.length);
      let capacity = 0;
      while (0x20000 * 2 ** capacity < out.length) capacity++;
      out[0x14] = Math.max(out[0x14], capacity);
    }
    const crc = crc16(out.subarray(0, 0x15e));
    out[0x15e] = crc;
    out[0x15f] = crc >> 8;
    return out;
  }

  private place(id: number): [number, number] {
    return [u32(this.source, this.fat + id * 8), u32(this.source, this.fat + id * 8 + 4)];
  }

  private fileBytes(id: number): Bytes {
    return this.source.slice(...this.place(id));
  }

  private fileId(path: string): number {
    const id = this.files.get(path);
    if (id === undefined) throw new Error(`the ROM has no file ${path}`);
    return id;
  }

  private readFileNames(): Map<string, number> {
    const names = new Map<string, number>();
    const fnt = u32(this.source, 0x40);
    const decoder = new TextDecoder('latin1');
    const walk = (dir: number, prefix: string) => {
      const entry = fnt + (dir & 0xfff) * 8;
      let at = fnt + u32(this.source, entry);
      let id = this.source[entry + 4] | (this.source[entry + 5] << 8);
      for (;;) {
        const type = this.source[at++];
        if (!type) return;
        const length = type & 0x7f;
        const name = decoder.decode(this.source.subarray(at, at + length));
        at += length;
        if (type & 0x80) {
          walk(this.source[at] | (this.source[at + 1] << 8), `${prefix}${name}/`);
          at += 2;
        } else {
          names.set(prefix + name, id++);
        }
      }
    };
    walk(0xf000, '');
    return names;
  }
}
