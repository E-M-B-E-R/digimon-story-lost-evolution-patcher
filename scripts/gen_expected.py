#!/usr/bin/env python3
"""Write tests/expected.json: the SHA-1 the patched ROM must have for many selections of features.

    <enhanced>/.venv/bin/python -B scripts/gen_expected.py [enhanced_dir]

The edits of patches.json are applied by the ROM tools of the enhanced repository, not by this project's own code. The
selection "defaults" is not computed from patches.json at all: it is the ROM that the enhanced repository builds.
"""
import concurrent.futures
import hashlib
import json
import os
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ENHANCED = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else
                           os.path.join(ROOT, "..", "digimon-story-lost-evolution-enhanced"))
sys.path.insert(0, os.path.join(ENHANCED, "tools"))
import tables  # noqa: E402
from rompatch import Rom  # noqa: E402

ROM = os.path.join(ENHANCED, "Digimon Story - Lost Evolution Patched.nds")
PATCHES = json.load(open(os.path.join(ROOT, "src", "patches", "patches.json")))["features"]
DEFAULTS = {n: {"exp_8x": "8", "double_bits": "2", "scan_data_6x": "6"}.get(n, "on") for n in PATCHES}


def sha1_file(path):
    with open(path, "rb") as f:
        return hashlib.sha1(f.read()).hexdigest()


def patched(selection):
    rom = Rom(ROM)
    ovl2 = next(i for i, o in enumerate(rom.ovl) if o["id"] == 2)
    for name, variant in sorted(selection.items()):
        p = PATCHES[name][variant]
        for e in p["code"]:
            blob = rom.arm9 if e["module"] == "arm9" else rom.overlay(ovl2)
            blob.patch(e["addr"], bytes.fromhex(e["new"]), bytes.fromhex(e["old"]))
        if "quests" in p:
            q = p["quests"]
            ent = rom.pak(q["file"]).entries[q["entry"]]
            for i in range(q["count"]):
                o = i * q["size"] + q["offset"]
                ent[o:o + 4] = (int.from_bytes(ent[o:o + 4], "little") * q["factor"]).to_bytes(4, "little")
        for m in p.get("messages", []):
            ent = rom.pak(m["file"]).entries[m["entry"]]
            page = tables.decode_msg_page(ent)
            page[m["index"]] = m["text"]
            ent[:] = tables.encode_msg_page(page)
    with tempfile.TemporaryDirectory() as d:
        out = os.path.join(d, "out.nds")
        rom.finish(out)
        return sha1_file(out)


def real_build():
    with tempfile.TemporaryDirectory() as d:
        out = os.path.join(d, "out.nds")
        subprocess.run([sys.executable, "-B", "tools/build_asm.py", ROM, out], cwd=ENHANCED, check=True, stdout=subprocess.DEVNULL)
        return sha1_file(out)


def main():
    cases = [{}] + [{n: v} for n, vs in PATCHES.items() for v in vs]
    cases += [{n: v for n, v in DEFAULTS.items() if n != gone} for gone in DEFAULTS]
    battle = {n: "on" for n in PATCHES if n.startswith("fast_") and n != "fast_walk"}
    cases += [battle, {**battle, "exp_8x": "2", "double_bits": "8"}, {"fast_walk": "on", "instant_text": "on"},
              {"encounter_items": "on", "double_bits": "4", "scan_data_6x": "4"},
              {**DEFAULTS, "exp_8x": "4", "double_bits": "8", "scan_data_6x": "2"}]
    with concurrent.futures.ProcessPoolExecutor(min(8, os.cpu_count() or 1)) as pool:
        build = pool.submit(real_build)
        same = pool.submit(patched, DEFAULTS)
        hashes = list(pool.map(patched, cases))
        if build.result() != same.result():
            sys.exit("patches.json with all defaults gives %s, the build of the enhanced repository %s" % (same.result(), build.result()))
        rows = [dict(selection=DEFAULTS, sha1=build.result())] + [dict(selection=c, sha1=h) for c, h in zip(cases, hashes)]
    with open(os.path.join(ROOT, "tests", "expected.json"), "w") as f:
        f.write("[\n" + ",\n".join(" " + json.dumps(r) for r in rows) + "\n]\n")
    print("wrote %d selections; the defaults equal the build of the enhanced repository (%s)" % (len(rows), rows[0]["sha1"]))


if __name__ == "__main__":
    main()
