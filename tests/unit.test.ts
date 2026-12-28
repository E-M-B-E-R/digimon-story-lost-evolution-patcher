import { describe, expect, it } from 'vitest';
import { ALL_PATCHES, applySources, toSources } from '../src/patcher/apply';
import { cleanSelection, defaultSelection, FEATURES } from '../src/patcher/features';
import { findProblem } from '../src/patcher/verify';
import { blzDecompress } from '../src/rom/blz';
import { setU32 } from '../src/rom/bytes';
import { asciiBytes, decodePage, encodePage } from '../src/rom/messages';
import { lzssDecode, lzssEncode, Pak } from '../src/rom/pak';
import { crc16, Module } from '../src/rom/rom';

const pattern = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * i) % 97 ^ (i % 13 < 6 ? 0 : i >> 5));

function makePak(entries: { data: Uint8Array; raw: boolean }[]) {
  const stored = entries.map(({ data, raw }) => {
    if (raw) return data;
    const z = lzssEncode(data);
    const out = new Uint8Array(z.length + 4);
    setU32(out, 0, z.length);
    out.set(z, 4);
    return out;
  });
  const out = new Uint8Array(16 + 16 * entries.length + stored.reduce((s, b) => s + ((b.length + 3) & ~3), 0));
  setU32(out, 0, entries.length);
  out.set(asciiBytes('2.01'), 4);
  let at = 16 + 16 * entries.length;
  stored.forEach((b, i) => {
    [at, entries[i].data.length, b.length, entries[i].raw ? 0x80000000 : 0].forEach((v, k) => setU32(out, 16 + i * 16 + k * 4, v));
    out.set(b, at);
    at += (b.length + 3) & ~3;
  });
  return out;
}

describe('formats', () => {
  it('LZSS round trip', () => {
    for (const data of [new Uint8Array(0), pattern(2), pattern(20000), new Uint8Array(9000).fill(7)]) {
      expect(lzssDecode(lzssEncode(data), data.length)).toEqual(data);
    }
    expect(lzssEncode(new Uint8Array(9000).fill(7)).length).toBeLessThan(1200);
  });

  it('LZSS refuses a stream that is too short', () => {
    expect(() => lzssDecode(lzssEncode(pattern(100)).slice(0, 20), 100)).toThrow();
  });

  it('BLZ: literals and a back reference, behind a part that is not compressed', () => {
    // Read from the end: flags 0x10 = 3 literals (C, B, A), then a copy of 3 bytes from 3 bytes ahead.
    const body = [0x00, 0x00, 0x41, 0x42, 0x43, 0x10];
    const data = Uint8Array.from([0x99, 0x98, ...body, body.length + 8, 0, 0, 8, 0, 0, 0, 0]);
    const extra = 6 - (body.length + 8) + 8;
    setU32(data, data.length - 4, extra);
    const out = blzDecompress(data);
    expect(out.length).toBe(data.length + extra);
    expect([...out.slice(-6)]).toEqual([0x41, 0x42, 0x43, 0x41, 0x42, 0x43]);
    expect([...out.slice(0, 2)]).toEqual([0x99, 0x98]);
  });

  it('CRC16 of the DS header', () => {
    expect(crc16(asciiBytes('123456789'))).toBe(0x4b37);
  });

  it('message pages', () => {
    const strings = ['', 'abc', 'four', 'two\nlines'].map(asciiBytes);
    expect(decodePage(encodePage(strings))).toEqual(strings);
    expect(encodePage(strings).length % 4).toBe(0);
    expect(() => asciiBytes('é')).toThrow();
  });

  it('PAK: changes one entry and keeps the others', () => {
    const [a, b, c] = [pattern(50), pattern(3000), pattern(10)];
    const raw = makePak([{ data: a, raw: true }, { data: b, raw: false }, { data: c, raw: true }]);
    const pak = new Pak(raw);
    expect(pak.build()).toEqual(raw);
    pak.set(1, pak.get(1));
    expect(pak.dirty).toBe(false);
    const changed = pak.get(1);
    changed[5] ^= 1;
    pak.set(1, changed);
    pak.set(2, pattern(11));
    const again = new Pak(pak.build());
    expect([again.get(0), again.get(1), again.get(2)]).toEqual([a, changed, pattern(11)]);
  });

  it('a module refuses edits of unexpected bytes', () => {
    const m = new Module('m', Uint8Array.from([1, 2, 3, 4]), 0x100);
    expect(() => m.patch(0x101, '0909', '0000')).toThrow(/unexpected/);
    expect(() => m.patch(0x103, '0400', '0000')).toThrow(/invalid/);
    m.patch(0x101, '0203', '0a0b');
    expect([...m.data]).toEqual([1, 10, 11, 4]);
  });
});

describe('patches.json', () => {
  it('no two sources write to the same place', () => {
    const spans = Object.values(ALL_PATCHES).flatMap((variants) =>
      Object.values(variants)[0].code.map((e) => ({ module: e.module, start: e.addr, end: e.addr + e.new.length / 2 })),
    );
    spans.sort((a, b) => a.module.localeCompare(b.module) || a.start - b.start);
    for (let i = 1; i < spans.length; i++) {
      if (spans[i].module === spans[i - 1].module) expect(spans[i].start).toBeGreaterThanOrEqual(spans[i - 1].end);
    }
  });

  it('every source belongs to one feature and every choice exists', () => {
    expect(FEATURES.flatMap((f) => f.sources).sort()).toEqual(Object.keys(ALL_PATCHES).sort());
    for (const f of FEATURES) {
      const variants = (f.multipliers ?? ['on']).map(String).sort();
      for (const s of f.sources) expect(Object.keys(ALL_PATCHES[s]).sort()).toEqual(variants);
      if (f.multipliers) expect(f.multipliers).toContain(f.defaultMultiplier);
    }
  });
});

describe('selection', () => {
  it('one checkbox applies all battle speed parts', () => {
    expect(toSources({ 'fast-battles': true })).toEqual({
      fast_hp_bars: 'on', fast_battle_moves: 'on', fast_battle_waits: 'on', fast_battle_ui: 'on', fast_death: 'on',
    });
  });

  it('drops invalid saved values', () => {
    expect(cleanSelection({ exp: 3, bits: 4, scan: true, 'fast-walk': true, 'instant-text': 1, other: true })).toEqual({
      bits: 4, 'fast-walk': true,
    });
    expect(cleanSelection(null)).toEqual({});
    expect(cleanSelection(defaultSelection())).toEqual(defaultSelection());
  });

  it('refuses unknown variants', () => {
    expect(() => applySources(new Uint8Array(0x4000), { exp_8x: '3' })).toThrow(/unknown option/);
  });
});

describe('ROM check', () => {
  const header = (code: string) => {
    const b = new Uint8Array(0x200);
    b.set(asciiBytes(code), 0x0c);
    return b;
  };
  it('explains wrong files', async () => {
    expect(await findProblem(new Uint8Array(10))).toMatch(/not a Nintendo DS ROM/);
    expect(await findProblem(new Uint8Array(0))).toMatch(/not a Nintendo DS ROM/);
    expect(await findProblem(asciiBytes('PK zip'))).toMatch(/ZIP/);
    expect(await findProblem(header('ADAE'))).toMatch(/another game/);
    expect(await findProblem(header('BLEJ'))).toMatch(/not the version/);
  });
});
