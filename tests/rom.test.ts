import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applySelection, applySources, toSources, type SourceSelection } from '../src/patcher/apply';
import { defaultSelection } from '../src/patcher/features';
import { findProblem } from '../src/patcher/verify';
import expected from './expected.json';

const path = process.env.ROM;
const cases = expected as { selection: SourceSelection; sha1: string }[];
const hash = (b: Uint8Array) => createHash('sha1').update(b).digest('hex');

if (!path) console.warn('ROM tests skipped: set ROM=/path/to/rom.nds');

describe.skipIf(!path)('patched ROMs equal those of the Python tools', () => {
  const rom = path ? new Uint8Array(readFileSync(path)) : new Uint8Array(0);

  it.each(cases.map((c) => [JSON.stringify(c.selection), c] as const))('%s', (_, c) => {
    expect(hash(applySources(rom, c.selection))).toBe(c.sha1);
  });

  it('the default checkboxes are the enhanced hack', () => {
    expect(toSources(defaultSelection())).toEqual(cases[0].selection);
    expect(hash(applySelection(rom, defaultSelection()))).toBe(cases[0].sha1);
  });

  it('accepts the original and refuses changed ROMs, and leaves the input alone', async () => {
    expect(await findProblem(rom)).toBeUndefined();
    expect(await findProblem(applySources(rom, { exp_8x: '8' }))).toMatch(/not the version/);
    expect(await findProblem(rom.slice(0, -4))).toMatch(/not the version/);
    expect(hash(applySources(rom, {}))).toBe(hash(rom));
  });
});
