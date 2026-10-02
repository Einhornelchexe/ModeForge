#!/usr/bin/env python3
"""
Generate high-precision reference corpus using mpmath with 60 decimal places.
"""
import json
import struct
import mpmath

mpmath.mp.dps = 60

def hex_to_double(h: str) -> float:
    return struct.unpack('>d', bytes.fromhex(h))[0]

def double_to_hex(d: float) -> str:
    return struct.pack('>d', d).hex()

def mpf_to_hex(m: mpmath.mpf) -> str:
    return double_to_hex(float(m))

def main():
    fixtures_dir = "tests/fixtures/deterministic-math"
    reference = {}

    # Unary functions
    unary_fns = [
        ("log", mpmath.log),
        ("exp", mpmath.exp),
        ("sin", mpmath.sin),
        ("cos", mpmath.cos),
        ("atan", mpmath.atan),
    ]

    for name, fn in unary_fns:
        with open(f"{fixtures_dir}/corpus-{name}.json", "r") as f:
            corpus = json.load(f)
        sub = corpus[:500]
        ref_entries = []
        for x_hex, _ in sub:
            x_val = hex_to_double(x_hex)
            res_mpf = fn(x_val)
            ref_entries.append([x_hex, mpf_to_hex(res_mpf)])
        reference[name] = ref_entries
        print(f"Generated mpmath reference for {name}: {len(ref_entries)} cases")

    # Binary functions
    # atan2: [y_hex, x_hex, out_hex]
    with open(f"{fixtures_dir}/corpus-atan2.json", "r") as f:
        corpus = json.load(f)
    sub = corpus[:500]
    ref_entries = []
    for y_hex, x_hex, _ in sub:
        y_val = hex_to_double(y_hex)
        x_val = hex_to_double(x_hex)
        res_mpf = mpmath.atan2(y_val, x_val)
        ref_entries.append([y_hex, x_hex, mpf_to_hex(res_mpf)])
    reference["atan2"] = ref_entries
    print(f"Generated mpmath reference for atan2: {len(ref_entries)} cases")

    # pow: [x_hex, y_hex, out_hex]
    with open(f"{fixtures_dir}/corpus-pow.json", "r") as f:
        corpus = json.load(f)
    sub = corpus[:500]
    ref_entries = []
    for x_hex, y_hex, _ in sub:
        x_val = hex_to_double(x_hex)
        y_val = hex_to_double(y_hex)
        res_mpf = mpmath.power(x_val, y_val)
        ref_entries.append([x_hex, y_hex, mpf_to_hex(res_mpf)])
    reference["pow"] = ref_entries
    print(f"Generated mpmath reference for pow: {len(ref_entries)} cases")

    # hypot: [x_hex, y_hex, out_hex]
    with open(f"{fixtures_dir}/corpus-hypot.json", "r") as f:
        corpus = json.load(f)
    sub = corpus[:500]
    ref_entries = []
    for x_hex, y_hex, _ in sub:
        x_val = hex_to_double(x_hex)
        y_val = hex_to_double(y_hex)
        res_mpf = mpmath.hypot(x_val, y_val)
        ref_entries.append([x_hex, y_hex, mpf_to_hex(res_mpf)])
    reference["hypot"] = ref_entries
    print(f"Generated mpmath reference for hypot: {len(ref_entries)} cases")

    out_path = f"{fixtures_dir}/mpmath-reference.json"
    with open(out_path, "w") as f:
        json.dump(reference, f)
    print(f"Wrote all mpmath references to {out_path}")

if __name__ == "__main__":
    main()
