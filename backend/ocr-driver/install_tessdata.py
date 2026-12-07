#!/usr/bin/env python3
"""Install hash-pinned Tesseract language data for the Lexon OCR image.

The manifest pins the upstream repository commit, byte length, and SHA-256 of
every file. Downloads are written to a temporary sibling first and atomically
renamed only after their size and digest match, so a failed build never leaves
a partially installed language file. ``--base-url`` exists for hermetic tests;
it does not weaken verification because the committed pins still authenticate
every byte.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import tempfile
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

DEFAULT_BASE_URL = 'https://raw.githubusercontent.com/tesseract-ocr'
USER_AGENT = 'lexon-f71-ocr-image-build'


class TessdataPinError(RuntimeError):
    """A pinned tessdata download or manifest failed verification."""


def download_verified(url: str, pin: dict[str, Any], target: Path, label: str) -> None:
    """Download url to target and verify size plus SHA-256 before returning."""
    request = urllib.request.Request(url, headers={'User-Agent': USER_AGENT})
    digest = hashlib.sha256()
    bytes_written = 0
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            status = getattr(response, 'status', 200)
            if status != 200:
                raise TessdataPinError(
                    f'{label}: unexpected HTTP status {status}; expected 200'
                )
            with target.open('wb') as output:
                while True:
                    chunk = response.read(1024 * 1024)
                    if not chunk:
                        break
                    output.write(chunk)
                    digest.update(chunk)
                    bytes_written += len(chunk)
    except (OSError, urllib.error.URLError) as exc:
        raise TessdataPinError(f'{label}: download failed: {exc}') from exc

    expected_bytes = pin.get('bytes')
    if bytes_written != expected_bytes:
        raise TessdataPinError(
            f'{label}: size mismatch: expected {expected_bytes} bytes, '
            f'got {bytes_written}'
        )
    expected_sha256 = pin.get('sha256')
    actual_sha256 = digest.hexdigest()
    if actual_sha256 != expected_sha256:
        raise TessdataPinError(
            f'{label}: sha256 mismatch: expected {expected_sha256}, '
            f'got {actual_sha256}'
        )


def install_verified(url: str, pin: dict[str, Any], destination: Path, label: str) -> None:
    """Install one verified file atomically at destination."""
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary_name = None
    try:
        with tempfile.NamedTemporaryFile(
            mode='wb',
            dir=destination.parent,
            prefix=f'.{destination.name}.',
            delete=False,
        ) as temporary:
            temporary_name = temporary.name
        temporary_path = Path(temporary_name)
        download_verified(url, pin, temporary_path, label)
        temporary_path.chmod(0o644)
        os.replace(temporary_path, destination)
        temporary_name = None
    finally:
        if temporary_name is not None:
            try:
                Path(temporary_name).unlink()
            except FileNotFoundError:
                pass


def pinned_tier(manifest: dict[str, Any], tier_name: str) -> dict[str, Any]:
    tiers = manifest.get('tiers')
    if not isinstance(tiers, dict) or tier_name not in tiers:
        available = ', '.join(sorted(tiers)) if isinstance(tiers, dict) else 'none'
        raise TessdataPinError(
            f'unknown tessdata tier {tier_name!r}; manifest provides: {available}'
        )
    return tiers[tier_name]


def install_from_manifest(
    manifest_path: Path, tier_name: str, output: Path, base_url: str
) -> None:
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    tier = pinned_tier(manifest, tier_name)
    base = base_url.rstrip('/')

    languages = tier.get('files')
    if sorted(languages) != ['eng', 'ind']:
        raise TessdataPinError('tier files must be exactly eng and ind')
    for language in ['eng', 'ind']:
        filename = f'{language}.traineddata'
        url = f'{base}/{tier["repository"]}/{tier["commit"]}/{filename}'
        install_verified(
            url,
            languages[language],
            output / filename,
            f'{tier_name}/{filename}',
        )

    tessconfigs = manifest['tessconfigs']
    for config_path, pin in sorted(tessconfigs['files'].items()):
        if config_path not in {'configs/hocr', 'configs/txt'}:
            raise TessdataPinError(f'unexpected tessconfig path {config_path!r}')
        url = (
            f'{base}/{tessconfigs["repository"]}/{tessconfigs["commit"]}/'
            f'{config_path}'
        )
        install_verified(url, pin, output / config_path, config_path)


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--manifest', type=Path, required=True)
    parser.add_argument('--tier', default=None)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--base-url', default=DEFAULT_BASE_URL)
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(sys.argv[1:] if argv is None else argv)
    try:
        manifest = json.loads(args.manifest.read_text(encoding='utf-8'))
        tier = args.tier or manifest.get('defaultTier', 'fast')
        install_from_manifest(args.manifest, tier, args.output, args.base_url)
    except (TessdataPinError, KeyError, TypeError, json.JSONDecodeError) as exc:
        print(f'install_tessdata: error: {exc}', file=sys.stderr)
        return 1
    print(f'installed pinned tessdata tier {tier} at {args.output}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
