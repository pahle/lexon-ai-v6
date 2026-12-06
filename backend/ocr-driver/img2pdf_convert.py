#!/usr/bin/env python3
"""Lexon img2pdf child boundary.

Sets img2pdf's module-level default DPI for images whose metadata carries no
DPI, while preserving native DPI when present. Emits only small structured
facts (frame count and whether the fallback was used); never image content,
names, or paths.
"""
import json
import sys

import img2pdf
from PIL import Image, ImageSequence, TiffImagePlugin


def frame_has_dpi(frame, image_format):
    dpi = frame.info.get("dpi")
    if dpi is not None:
        try:
            rounded = (int(round(float(dpi[0]))), int(round(float(dpi[1]))))
        except (TypeError, ValueError, IndexError):
            rounded = (0, 0)
        if rounded != (0, 0) and rounded != (1, 1):
            return True
    if image_format == "TIFF":
        try:
            xres = frame.tag_v2.get(TiffImagePlugin.X_RESOLUTION)
            yres = frame.tag_v2.get(TiffImagePlugin.Y_RESOLUTION)
            return xres is not None and yres is not None and float(xres) > 0 and float(yres) > 0
        except Exception:
            return False
    return False


def inspect_frames(path):
    frames = 0
    missing_dpi = False
    with Image.open(path) as image:
        image_format = image.format
        for frame in ImageSequence.Iterator(image):
            frames += 1
            if not frame_has_dpi(frame, image_format):
                missing_dpi = True
    return frames, missing_dpi


def main():
    if len(sys.argv) != 5:
        return 1
    source, output, metadata_path, default_dpi_raw = sys.argv[1:]
    try:
        default_dpi = float(default_dpi_raw)
        if default_dpi <= 0:
            return 1
        frames, missing_dpi = inspect_frames(source)
        # img2pdf 0.6.3 reads this module global when image metadata is absent;
        # native DPI metadata still wins inside pil_get_dpi.
        img2pdf.default_dpi = default_dpi
        with open(output, "wb") as target:
            img2pdf.convert(source, outputstream=target, nodate=True)
        with open(metadata_path, "w", encoding="utf-8") as metadata:
            json.dump(
                {
                    "schemaVersion": 1,
                    "frames": frames,
                    "dpiFallbackUsed": missing_dpi,
                    "dpiDefault": default_dpi,
                },
                metadata,
                separators=(",", ":"),
            )
        return 0
    except Exception:
        # Fixed failure shape: parser details can carry input-adjacent metadata.
        return 2


if __name__ == "__main__":
    sys.exit(main())
