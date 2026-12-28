import patches from '../patches/patches.json';

export type SourceName = keyof typeof patches.features;

export interface Feature {
  id: string;
  group: 'Speed' | 'Rewards' | 'Encounters';
  name: string;
  description: string;
  note?: string;
  /** Parts of patches.json that this checkbox applies. */
  sources: SourceName[];
  /** Multipliers to choose from; without them the feature is only on or off. */
  multipliers?: number[];
  /** The value the enhanced hack uses. */
  defaultMultiplier?: number;
}

export const FEATURES: Feature[] = [
  {
    id: 'fast-battles',
    group: 'Speed',
    name: 'Faster battles',
    description:
      'HP and MP bars drain 8x faster. Move effects, status signs, damage numbers, turn plates and defeat fades play 2x faster, and fixed waits are halved. Digimon idle animations keep their speed.',
    sources: ['fast_hp_bars', 'fast_battle_moves', 'fast_battle_waits', 'fast_battle_ui', 'fast_death'],
  },
  {
    id: 'fast-walk',
    group: 'Speed',
    name: '2x overworld movement',
    description: 'You and the Digimon that follow you move twice as fast. Other characters and cutscenes keep their speed.',
    note: 'Encounters are counted by time, so you meet about half as many wild Digimon over the same distance.',
    sources: ['fast_walk'],
  },
  {
    id: 'instant-text',
    group: 'Speed',
    name: 'Instant text bubbles',
    description: 'Dialogue appears all at once instead of one letter at a time.',
    sources: ['instant_text'],
  },
  {
    id: 'exp',
    group: 'Rewards',
    name: 'More EXP',
    description: 'Defeated enemies give more EXP.',
    sources: ['exp_8x'],
    multipliers: [2, 4, 8],
    defaultMultiplier: 8,
  },
  {
    id: 'bits',
    group: 'Rewards',
    name: 'More Bits',
    description: 'Battles, quests and events pay more Bits. Shop prices and sales stay the same.',
    sources: ['double_bits'],
    multipliers: [2, 4, 8],
    defaultMultiplier: 2,
  },
  {
    id: 'scan',
    group: 'Rewards',
    name: 'More scan data',
    description: 'Every scan gives more scan data.',
    sources: ['scan_data_6x'],
    multipliers: [2, 4, 6],
    defaultMultiplier: 6,
  },
  {
    id: 'encounter-items',
    group: 'Encounters',
    name: 'Encounter control items',
    description:
      'Adds three Key Items: “increase” (8x as many wild encounters), “disable” (none) and “reset” (normal). Highlight one under Menu, Items, Key Items and press A.',
    note: 'You only receive the items when you start a new game.',
    sources: ['encounter_items'],
  },
];

/** Feature id -> chosen multiplier, or true for features without multipliers. Missing = off. */
export type Selection = Record<string, number | true>;

export const defaultSelection = (): Selection =>
  Object.fromEntries(FEATURES.map((f) => [f.id, f.defaultMultiplier ?? true]));

/** Drops everything that is not a valid choice, e.g. from old saved settings. */
export function cleanSelection(value: unknown): Selection {
  const out: Selection = {};
  if (typeof value !== 'object' || value === null) return out;
  for (const f of FEATURES) {
    const v = (value as Record<string, unknown>)[f.id];
    if (f.multipliers ? typeof v === 'number' && f.multipliers.includes(v) : v === true) out[f.id] = v as number | true;
  }
  return out;
}
