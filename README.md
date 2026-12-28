# Lost Evolution Patcher

A website that adds enhancements to your own copy of the English-patched *Digimon Story: Lost Evolution* (Nintendo DS). Choose the ROM, tick
the enhancements, and the browser downloads a patched ROM.

**The ROM is never uploaded.** There is no server part: a Web Worker in the page does all the work, and the Content-Security-Policy of the
built page makes the browser block every connection.

You need the ROM with SHA-1 `085f670ee12c7c20c06ba7930958f96d4b590690` (game code `BLEJ`). Others are refused.

## Enhancements

| Checkbox | Effect |
|---|---|
| Faster battles | HP/MP bars 8x; move effects, signs, damage numbers, turn plates and defeat fades 2x; fixed waits halved |
| 2x overworld movement | You and the Digimon that follow |
| Instant text bubbles | Dialogue appears at once |
| More EXP | 2x, 4x or 8x |
| More Bits | 2x, 4x or 8x, from battles, quests and events |
| More scan data | 2x, 4x or 6x |
| Encounter control items | Three Key Items: 8x encounters, none, normal. Needs a new game |

They come from [digimon-story-lost-evolution-enhanced](https://github.com/E-M-B-E-R/digimon-story-lost-evolution-enhanced). EXP 8x, Bits 2x
and scan data 6x are the values of that hack; the other multipliers were added here.

## Development
Needs Node 22.12 or newer and pnpm.

    pnpm install
    pnpm dev                          # local site
    pnpm test                         # tests that need no ROM
    ROM=/path/to/rom.nds pnpm test:rom   # compares patched ROMs with the Python tools' results
    pnpm build                        # the site -> dist/

## Hosting
The site is on GitHub Pages: https://e-m-b-e-r.github.io/digimon-story-lost-evolution-patcher/. Every push to `main` runs the tests that need
no ROM and then deploys (`.github/workflows/deploy.yml`). Run `test:rom` yourself before pushing a change to the patcher.

To host it elsewhere, upload the contents of `dist/` to any static host; it also works in a subfolder. The site must be served over **https** (or localhost),
because browsers only offer the SHA-1 check there.

## How it works
`src/patches/patches.json` lists the bytes each enhancement changes, with the bytes expected before. Every new routine has a fixed address
that no other enhancement uses, so any selection can be combined. `src/rom/` reads and writes the ROM the same way as the Python tools of the
[disassembly](https://github.com/E-M-B-E-R/digimon-lost-evolution-english-disassembly), so the recommended selection gives exactly the ROM
that `make` builds in the enhanced repository.

After changing features in the enhanced repository (set up there with `make setup` and `make init`, cloned next to this one):

    P=../digimon-story-lost-evolution-enhanced/.venv/bin/python
    $P -B scripts/gen_patches.py      # -> src/patches/patches.json
    $P -B scripts/gen_expected.py     # -> tests/expected.json, the SHA-1s for test:rom

A new feature file also needs an entry in `scripts/gen_patches.py` and in `src/patcher/features.ts`; the scripts and tests tell you if one is
missing.

## License
[MIT](LICENSE) for this project's own work. The game belongs to its owners; see [NOTICE.md](NOTICE.md).
