#!/usr/bin/env python3
"""Turn the features of digimon-story-lost-evolution-enhanced into src/patches/patches.json.

    <enhanced>/.venv/bin/python -B scripts/gen_patches.py [enhanced_dir]

The enhanced repository is only read. Every routine gets one fixed address, the one it has in the build with all features,
so any selection of features can be combined by writing only their bytes.
"""
import json
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ENHANCED = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else
                           os.path.join(ROOT, "..", "digimon-story-lost-evolution-enhanced"))
OUT = os.path.join(ROOT, "src", "patches", "patches.json")
sys.path.insert(0, os.path.join(ENHANCED, "tools"))
os.chdir(ENHANCED)
import build_asm  # noqa: E402
import checks  # noqa: E402
import hooks  # noqa: E402
import item_effect_data  # noqa: E402
import quest_data  # noqa: E402
import tables  # noqa: E402
import text_data  # noqa: E402
from rompatch import Rom  # noqa: E402

ROM = os.path.join(ENHANCED, "Digimon Story - Lost Evolution Patched.nds")
PLAIN = ["fast_battle_moves", "fast_battle_ui", "fast_battle_waits", "fast_death", "fast_hp_bars", "fast_walk",
         "instant_text", "encounter_items"]
# source file -> (variant of the original text, {variant: [(line, replacement)]})
SCALED = {
    "exp_8x": ("8", {
        "2": [("lsl r4, r4, #3", "lsl r4, r4, #1")],
        "4": [("lsl r4, r4, #3", "lsl r4, r4, #2")]}),
    "double_bits": ("2", {
        "4": [("addne r4, r4, r1, lsl #1", "addne r4, r4, r1, lsl #2"), ("addgt r0, r0, r0", "lslgt r0, r0, #2")],
        "8": [("addne r4, r4, r1, lsl #1", "addne r4, r4, r1, lsl #3"), ("addgt r0, r0, r0", "lslgt r0, r0, #3")]}),
    "scan_data_6x": ("6", {
        "2": [("add r0, r5, r5, lsl #1", "mov r0, r5")],
        "4": [("add r0, r5, r5, lsl #1", "mov r0, r5"), ("lsl r0, r0, #1", "lsl r0, r0, #2")]}),
}


def replace_lines(blocks, changes):
    """Copies of the blocks with some lines replaced; every line must occur exactly once."""
    blocks = [dict(b) for b in blocks]
    for old, new in changes:
        hits = [b for b in blocks for ln in b["text"].split("\n") if ln.strip() == old]
        if len(hits) != 1:
            sys.exit("the line '%s' was found %d times: the feature source changed" % (old, len(hits)))
        hits[0]["text"] = re.sub(r"(?m)^(\s*)%s\s*$" % re.escape(old), lambda m: m.group(1) + new, hits[0]["text"])
    return blocks


def main():
    checks.read_rom(ROM)
    src = os.path.join("src", "enhanced")
    found = {f[:-2] for f in os.listdir(src) if f.endswith(".s")}
    if found != set(PLAIN) | set(SCALED):
        sys.exit("src/enhanced/ holds other files than expected: %s" % sorted(found ^ (set(PLAIN) | set(SCALED))))
    rom = Rom(ROM)
    ovl2 = next(i for i, o in enumerate(rom.ovl) if o["id"] == 2)
    blobs = {"arm9": rom.arm9, "overlay9_0002": rom.overlay(ovl2)}

    # one address for every routine, in the order of hooks.apply
    syms = dict(build_asm.all_labels(os.path.join(ENHANCED, "asm")))
    sources = {n: hooks.parse_sources([os.path.join(src, n + ".s")]) for n in sorted(found)}
    free = [b for bs in sources.values() for b in bs if b["kind"] == "free"]
    pools = hooks.load_freespace(os.path.join("src", "freespace.txt"))
    zero = {b["name"]: 0 for b in free}
    for b in free:
        b["size"] = len(hooks.assemble(b, 0, {**zero, **syms}))
        pool = next((p for p in pools[b["module"]] if p[1] >= b["size"]), None)
        if pool is None:
            sys.exit("%s: does not fit the free ranges" % b["where"])
        b["addr"] = pool[0]
        pool[0] += (b["size"] + 3) & ~3
        pool[1] -= (b["size"] + 3) & ~3
    syms.update({b["name"]: b["addr"] for b in free})

    def code(blocks):
        out = []
        for b in blocks:
            if b["kind"] not in ("free", "org") or b["module"] not in blobs:
                sys.exit("%s: unexpected kind of block" % b["where"])
            new = hooks.assemble(b, b["addr"], syms)
            if b["kind"] == "free" and len(new) != b["size"]:
                sys.exit("%s: a variant has another length" % b["where"])
            old = blobs[b["module"]].read(b["addr"], len(new))
            if b["kind"] == "free" and any(old):
                sys.exit("%s: the free range is not empty" % b["where"])
            if old != new:
                out.append(dict(module=b["module"], addr=b["addr"], old=old.hex(), new=new.hex()))
        return out

    features = {n: {"on": dict(code=code(sources[n]))} for n in PLAIN}
    for n, (own, variants) in SCALED.items():
        features[n] = {own: dict(code=code(sources[n]))}
        for v, changes in variants.items():
            features[n][v] = dict(code=code(replace_lines(sources[n], changes)))

    # data edits: quest Bits
    pak = rom.pak(quest_data.PAK_NAME)
    if not quest_data.apply(rom):
        sys.exit("data/quests.txt is not edited")
    want = bytearray(pak.orig[0])
    for q in range(quest_data.COUNT):
        o = q * quest_data.REC + 0x28
        want[o:o + 4] = (2 * int.from_bytes(want[o:o + 4], "little")).to_bytes(4, "little")
    if want != pak.entries[0]:
        sys.exit("data/quests.txt does more than double the Bits")
    for v, f in features["double_bits"].items():
        f["quests"] = dict(file=quest_data.PAK_NAME, entry=0, count=quest_data.COUNT, size=quest_data.REC, offset=0x28, factor=int(v))

    # data edits: event flags and texts of the encounter items
    item_effect_data.apply(rom, warnings=[])
    items = features["encounter_items"]["on"]
    arm9 = rom.arm9
    for a in build_asm.diff_words(arm9.orig, bytes(arm9.data), arm9.base):
        o = a - arm9.base
        items["code"].append(dict(module="arm9", addr=a, old=arm9.orig[o:o + 4].hex(), new=arm9.read(a, 4).hex()))
    if sum(e["addr"] >= 0x02120000 and e["addr"] < 0x02130000 for e in items["code"]) != 3:
        sys.exit("data/item_effects.txt holds other edits than the three flags")
    text_data.apply(rom, warnings=[])
    items["messages"] = []
    for name, p in sorted(rom._paks.items()):
        if name == quest_data.PAK_NAME:
            continue
        for i in sorted(p.entries.loaded):
            if p.changed(i):
                old, new = tables.decode_msg_page(p.orig[i]), tables.decode_msg_page(p.entries[i])
                if len(old) != len(new):
                    sys.exit("%s: new messages are not supported" % name)
                items["messages"] += [dict(file=name, entry=i, index=k, text=new[k])
                                      for k in range(len(new)) if old[k] != new[k]]
    if len(items["messages"]) != 6 or not all(m["text"].isascii() for m in items["messages"]):
        sys.exit("text/ holds other edits than the six ASCII messages of the encounter items")

    # different features never write to the same place; the variants of one feature write to the same places
    spans = []
    for n, variants in features.items():
        places = [[(e["module"], e["addr"], e["addr"] + len(e["new"]) // 2) for e in v["code"]] for v in variants.values()]
        if any(p != places[0] for p in places):
            sys.exit("%s: the variants differ in the places they write" % n)
        spans += places[0]
    spans.sort()
    for a, b in zip(spans, spans[1:]):
        if a[0] == b[0] and b[1] < a[2]:
            sys.exit("two edits overlap at %s 0x%08X" % (b[0], b[1]))

    def git(*args):
        return subprocess.run(["git", *args], capture_output=True, text=True, check=True).stdout.strip()
    if git("status", "--porcelain"):
        print("WARNING: the enhanced repository has uncommitted changes", file=sys.stderr)
    with open("rom.sha1") as f:
        sha1 = f.read().split()[0]
    result = dict(source=dict(repository="https://github.com/E-M-B-E-R/digimon-story-lost-evolution-enhanced",
                              commit=git("rev-parse", "HEAD")),
                  rom=dict(sha1=sha1, size=os.path.getsize(ROM), gameCode="BLEJ"),
                  features=dict(sorted(features.items())))
    with open(OUT, "w") as f:
        json.dump(result, f, indent=1)
        f.write("\n")
    print("wrote %s: %d features, %d places" % (OUT, len(features), len(spans)))


if __name__ == "__main__":
    main()
