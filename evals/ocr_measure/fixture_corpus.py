"""Validation for the committed OCR fixture corpus manifest."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def validate_corpus(root: Path) -> list[str]:
    errors: list[str] = []
    manifest_path = root / 'corpus-manifest.json'
    if not manifest_path.is_file():
        return ['corpus-manifest.json is missing']
    try:
        manifest: dict[str, Any] = json.loads(
            manifest_path.read_text(encoding='utf-8')
        )
    except (OSError, json.JSONDecodeError) as exc:
        return [f'corpus-manifest.json is unreadable: {exc}']

    fixtures = manifest.get('fixtures')
    if not isinstance(fixtures, list) or not fixtures:
        return ['corpus-manifest.json has no fixtures list']

    seen: set[str] = set()
    for index, item in enumerate(fixtures):
        label = f'fixtures[{index}]'
        if not isinstance(item, dict):
            errors.append(f'{label} is not an object')
            continue
        filename = item.get('file')
        ground_truth_name = item.get('groundTruth')
        if not isinstance(filename, str) or not filename:
            errors.append(f'{label}.file is missing')
            continue
        if filename in seen:
            errors.append(f'{filename}: duplicate manifest entry')
        seen.add(filename)

        image_path = root / filename
        if not image_path.is_file():
            errors.append(f'{filename}: missing')
        else:
            if item.get('sha256') != sha256_file(image_path):
                errors.append(f'{filename}: sha256 mismatch')
            if item.get('bytes') != image_path.stat().st_size:
                errors.append(f'{filename}: byte length mismatch')

        if not isinstance(ground_truth_name, str) or not ground_truth_name:
            errors.append(f'{filename}: groundTruth is missing')
        else:
            ground_truth_path = root / ground_truth_name
            if not ground_truth_path.is_file():
                errors.append(f'{ground_truth_name}: missing')
            elif item.get('groundTruthSha256') != sha256_file(ground_truth_path):
                errors.append(f'{ground_truth_name}: sha256 mismatch')

        if item.get('language') not in {'eng', 'ind', 'mixed'}:
            errors.append(f'{filename}: language must be eng, ind, or mixed')
        if item.get('dpi') not in {200, 300, None}:
            errors.append(f'{filename}: dpi must be 200 or 300 when present')
        if not isinstance(item.get('style'), str):
            errors.append(f'{filename}: style is missing')
    return errors
