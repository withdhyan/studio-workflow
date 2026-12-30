#!/usr/bin/env python3
"""sheet.py - a labelled contact sheet, from a frame folder or from a run's manifest (needs Pillow).

  python3 capture/sheet.py --frames DIR --out sheet.png [--crop x,y,w,h] [--scale S] [--cols 6] [--zoom 1]
      a frame sequence (web.mjs --frames or ios.sh --frames): each tile labelled t=ms from frames.json.
  python3 capture/sheet.py --manifest RUN/manifest.json --out sheet.png [--cols 4] [--tile-width 360]
      every captured cell of a run, each tile labelled with its cell id (the overview the eye opens first).

Extracted from K's scripts/parity/compare.py (its sheet mode). The mock-vs-build compare modes are plan B2.
--scale is px per point of the input (default 1, or the device @S in a manifest cell); crops are in points.
"""
import argparse
import json
import os
import sys

from PIL import Image, ImageDraw, ImageFont


def box(s):
    v = [float(x) for x in s.split(",")]
    if len(v) != 4:
        raise argparse.ArgumentTypeError("crop is x,y,w,h in points")
    return v


def font(size):
    for f in ("/System/Library/Fonts/SFNSMono.ttf", "/System/Library/Fonts/Menlo.ttc"):
        if os.path.exists(f):
            try:
                return ImageFont.truetype(f, size)
            except OSError:
                pass
    return ImageFont.load_default()


def to_points(im, scale, crop, zoom):
    im = im.convert("RGB")
    if crop:
        x, y, w, h = crop
        im = im.crop((round(x * scale), round(y * scale), round((x + w) * scale), round((y + h) * scale)))
    if scale != zoom:
        im = im.resize((max(1, round(im.width * zoom / scale)), max(1, round(im.height * zoom / scale))), Image.LANCZOS)
    return im


def label(im, text):
    pad = 28
    out = Image.new("RGB", (im.width, im.height + pad), (40, 40, 40))
    out.paste(im, (0, pad))
    ImageDraw.Draw(out).text((8, 6), text, fill=(230, 230, 230), font=font(14))
    return out


def grid(tiles, cols):
    cols = min(cols, len(tiles))
    rows = (len(tiles) + cols - 1) // cols
    w = max(t.width for t in tiles)
    h = max(t.height for t in tiles)
    out = Image.new("RGB", (cols * (w + 8), rows * (h + 8)), (24, 24, 24))
    for i, t in enumerate(tiles):
        out.paste(t, ((i % cols) * (w + 8), (i // cols) * (h + 8)))
    return out


def frames_sheet(a):
    meta = os.path.join(a.frames, "frames.json")
    frames = []
    if os.path.exists(meta):
        for f in json.load(open(meta))["frames"]:
            frames.append((os.path.join(a.frames, os.path.basename(f["file"])), f"t={f['t_ms']}ms"))
    else:
        for f in sorted(x for x in os.listdir(a.frames) if x.endswith(".png")):
            frames.append((os.path.join(a.frames, f), f))
    if not frames:
        sys.exit("sheet: no frames")
    tiles = [label(to_points(Image.open(p), a.scale or 1, a.crop, a.zoom), t) for p, t in frames]
    grid(tiles, a.cols).save(a.out)
    print(json.dumps({"sheet": a.out, "tiles": len(tiles)}))


def manifest_sheet(a):
    m = json.load(open(a.manifest))
    base = os.path.dirname(os.path.abspath(a.manifest))
    tiles = []
    for c in m["cells"]:
        if c.get("status") != "captured":
            continue
        im = Image.open(os.path.join(base, c["file"])).convert("RGB")
        im.thumbnail((a.tile_width, a.tile_width * 3))   # width-limited, tall pages stay readable
        tiles.append(label(im, c["id"]))
    if not tiles:
        sys.exit("sheet: no captured cells")
    grid(tiles, a.cols).save(a.out)
    print(json.dumps({"sheet": a.out, "tiles": len(tiles)}))


def main():
    ap = argparse.ArgumentParser(prog="sheet.py")
    src = ap.add_mutually_exclusive_group(required=True)
    src.add_argument("--frames")
    src.add_argument("--manifest")
    ap.add_argument("--out", required=True)
    ap.add_argument("--crop", type=box)
    ap.add_argument("--scale", type=float)
    ap.add_argument("--zoom", type=float, default=1)
    ap.add_argument("--cols", type=int, default=6)
    ap.add_argument("--tile-width", type=int, default=360)
    a = ap.parse_args()
    (frames_sheet if a.frames else manifest_sheet)(a)


if __name__ == "__main__":
    main()
