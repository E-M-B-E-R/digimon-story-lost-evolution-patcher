import patches from '../patches/patches.json';
import { setU32, u32, type Bytes } from '../rom/bytes';
import { asciiBytes, decodePage, encodePage } from '../rom/messages';
import { Rom } from '../rom/rom';
import { FEATURES, type Selection, type SourceName } from './features';

export interface Patch {
  code: { module: string; addr: number; old: string; new: string }[];
  quests?: { file: string; entry: number; count: number; size: number; offset: number; factor: number };
  messages?: { file: string; entry: number; index: number; text: string }[];
}

export const ALL_PATCHES = patches.features as Record<SourceName, Record<string, Patch>>;

/** Part of patches.json -> its variant. */
export type SourceSelection = Partial<Record<SourceName, string>>;

export function toSources(selection: Selection): SourceSelection {
  const out: SourceSelection = {};
  for (const f of FEATURES) {
    const value = selection[f.id];
    if (value === undefined) continue;
    for (const s of f.sources) out[s] = value === true ? 'on' : String(value);
  }
  return out;
}

function applyPatch(rom: Rom, patch: Patch): void {
  for (const e of patch.code) {
    const overlay = /^overlay9_(\d+)$/.exec(e.module);
    (overlay ? rom.overlay(Number(overlay[1])) : rom.arm9).patch(e.addr, e.old, e.new);
  }
  if (patch.quests) {
    const q = patch.quests;
    const pak = rom.pak(q.file);
    const data = pak.get(q.entry);
    for (let i = 0; i < q.count; i++) {
      const o = i * q.size + q.offset;
      setU32(data, o, u32(data, o) * q.factor);
    }
    pak.set(q.entry, data);
  }
  for (const m of patch.messages ?? []) {
    const pak = rom.pak(m.file);
    const strings = decodePage(pak.get(m.entry));
    if (m.index >= strings.length) throw new Error(`${m.file} has no message ${m.index}`);
    strings[m.index] = asciiBytes(m.text);
    pak.set(m.entry, encodePage(strings));
  }
}

export function applySources(source: Bytes, selection: SourceSelection): Bytes {
  const rom = new Rom(source);
  for (const name of (Object.keys(selection) as SourceName[]).sort()) {
    const patch = ALL_PATCHES[name]?.[selection[name]!];
    if (!patch) throw new Error(`unknown option ${name}: ${selection[name]}`);
    applyPatch(rom, patch);
  }
  return rom.build();
}

export const applySelection = (source: Bytes, selection: Selection): Bytes => applySources(source, toSources(selection));
