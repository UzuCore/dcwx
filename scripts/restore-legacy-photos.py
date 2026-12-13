"""Normalize original GNUBoard member photos without changing the source.
Input is an exact verified roster from the destination DB. Output contains
only target IDs and bounded derivatives, never original member IDs or paths.
"""
import base64
import io
import json
import os
import sys
import warnings
from pathlib import Path
from PIL import Image, ImageOps

Image.MAX_IMAGE_PIXELS = 16_777_216
warnings.simplefilter("error", Image.DecompressionBombWarning)
root = Path("/var/www/dcwx/data")
roster = json.load(sys.stdin)
if not isinstance(roster, list) or len(roster) > 5000:
    raise ValueError("invalid roster")
def index(directory):
    result = {}
    for folder in directory.iterdir():
        if folder.is_symlink() or not folder.is_dir():
            continue
        for f in folder.iterdir():
            if f.is_symlink() or not f.is_file() or f.suffix.lower() not in (".gif", ".jpg", ".jpeg", ".png", ".webp"):
                continue
            result.setdefault(f.stem, []).append(f)
    return result

def normalize(paths):
    if len(paths) != 1:
        return None
    f = paths[0]
    try:
        if f.stat().st_size > 5_000_000 or f.stat().st_size < 24:
            return None
        with Image.open(f) as original:
            if original.format not in ("GIF", "PNG", "JPEG", "WEBP") or max(original.size) > 4096:
                return None
            # GIF member icons were public on the original site. Use the
            # first still frame, discard all metadata and re-encode locally.
            image = ImageOps.exif_transpose(original).convert("RGBA")
            image = ImageOps.fit(image, (128, 128), method=Image.Resampling.LANCZOS)
            background = Image.new("RGB", image.size, (255, 253, 248))
            background.paste(image, mask=image.getchannel("A"))
            output = io.BytesIO()
            background.save(output, "WEBP", quality=82, method=4)
            data = output.getvalue()
            if 24 <= len(data) <= 32768:
                return {"data": base64.b64encode(data).decode("ascii"), "bytes": len(data)}
    except (OSError, ValueError, Image.DecompressionBombError, Image.DecompressionBombWarning):
        return None

icons = index(root / "member")
photos = index(root / "member_image")
out = []
seen = set()
for row in roster:
    uid, name = row["user_id"], row["source_id"]
    if type(uid) is not int or uid <= 0 or uid in seen or not isinstance(name, str) or not name:
        raise ValueError("invalid or duplicate roster mapping")
    seen.add(uid)
    icon = normalize(icons.get(name, []))
    full = normalize(photos.get(name, [])) or icon
    if full:
        out.append({"user_id": uid, "full": full, "icon": icon})
print(json.dumps({"rows": out, "counts": {"eligible": len(roster), "source_icons": sum(map(len, icons.values())), "source_photos": sum(map(len, photos.values())), "matched": len(out), "public_icons": sum(x["icon"] is not None for x in out), "bytes": sum(x["full"]["bytes"]+(x["icon"]["bytes"] if x["icon"] else 0) for x in out)}}))
