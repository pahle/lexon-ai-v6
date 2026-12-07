import unittest

from ocr_metrics import (
    character_error_rate,
    normalize_text,
    summarize_error_rates,
    word_error_rate,
)


class OcrMetricsTest(unittest.TestCase):
    def test_normalize_text_collapses_whitespace_without_changing_characters(self):
        self.assertEqual(
            normalize_text('  Republik\tIndonesia\nmerdeka,\n\nbersatu  '),
            'Republik Indonesia merdeka, bersatu',
        )

    def test_character_error_rate_is_levenshtein_over_reference_length(self):
        self.assertEqual(character_error_rate('kitten', 'sitting'), (3, 6, 0.5))

    def test_character_error_rate_ignores_only_whitespace_layout(self):
        self.assertEqual(character_error_rate('one\ntwo', 'one two'), (0, 7, 0.0))

    def test_word_error_rate_is_word_levenshtein_over_reference_word_count(self):
        self.assertEqual(
            word_error_rate('the quick brown fox', 'the quick fox'),
            (1, 4, 0.25),
        )

    def test_summary_is_reference_weighted_not_a_mean_of_row_rates(self):
        rows = [
            {'reference': 'a b c d', 'hypothesis': 'a b c d'},
            {'reference': 'x', 'hypothesis': 'y'},
        ]
        summary = summarize_error_rates(rows)
        self.assertEqual(summary['characterDistance'], 1)
        self.assertEqual(summary['referenceCharacters'], 8)
        self.assertAlmostEqual(summary['cer'], 1 / 8)
        self.assertEqual(summary['wordDistance'], 1)
        self.assertEqual(summary['referenceWords'], 5)
        self.assertAlmostEqual(summary['wer'], 1 / 5)

    def test_empty_reference_and_hypothesis_is_zero_not_a_division_error(self):
        self.assertEqual(character_error_rate('', ''), (0, 0, 0.0))
        self.assertEqual(word_error_rate('', ''), (0, 0, 0.0))


if __name__ == '__main__':
    unittest.main()
