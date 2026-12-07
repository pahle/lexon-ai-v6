"""Whitespace-normalized character and word error-rate primitives.

The OCR measurement corpus uses plain Levenshtein edit distance. Whitespace
layout is not meaningful OCR content (scan line wrapping differs by renderer),
so whitespace runs are collapsed before comparison; letter case, punctuation,
digits, and accents remain significant.
"""

from __future__ import annotations


def normalize_text(text: str) -> str:
    return ' '.join(text.split())


def levenshtein(reference: list[str] | str, hypothesis: list[str] | str) -> int:
    if reference == hypothesis:
        return 0
    if len(reference) == 0:
        return len(hypothesis)
    if len(hypothesis) == 0:
        return len(reference)

    previous = list(range(len(hypothesis) + 1))
    for row_index, reference_item in enumerate(reference, start=1):
        current = [row_index]
        for column_index, hypothesis_item in enumerate(hypothesis, start=1):
            substitution = previous[column_index - 1] + (
                0 if reference_item == hypothesis_item else 1
            )
            current.append(
                min(
                    previous[column_index] + 1,
                    current[column_index - 1] + 1,
                    substitution,
                )
            )
        previous = current
    return previous[-1]


def character_error_rate(reference: str, hypothesis: str) -> tuple[int, int, float]:
    normalized_reference = normalize_text(reference)
    normalized_hypothesis = normalize_text(hypothesis)
    distance = levenshtein(normalized_reference, normalized_hypothesis)
    length = len(normalized_reference)
    rate = 0.0 if length == 0 and distance == 0 else (1.0 if length == 0 else distance / length)
    return distance, length, rate


def word_error_rate(reference: str, hypothesis: str) -> tuple[int, int, float]:
    reference_words = normalize_text(reference).split()
    hypothesis_words = normalize_text(hypothesis).split()
    distance = levenshtein(reference_words, hypothesis_words)
    length = len(reference_words)
    rate = 0.0 if length == 0 and distance == 0 else (1.0 if length == 0 else distance / length)
    return distance, length, rate


def summarize_error_rates(rows: list[dict[str, str]]) -> dict[str, float | int]:
    character_distance = 0
    reference_characters = 0
    word_distance = 0
    reference_words = 0
    for row in rows:
        char_distance, char_length, _ = character_error_rate(
            row['reference'], row['hypothesis']
        )
        word_dist, word_length, _ = word_error_rate(
            row['reference'], row['hypothesis']
        )
        character_distance += char_distance
        reference_characters += char_length
        word_distance += word_dist
        reference_words += word_length
    return {
        'characterDistance': character_distance,
        'referenceCharacters': reference_characters,
        'cer': 0.0
        if reference_characters == 0
        else character_distance / reference_characters,
        'wordDistance': word_distance,
        'referenceWords': reference_words,
        'wer': 0.0 if reference_words == 0 else word_distance / reference_words,
    }
