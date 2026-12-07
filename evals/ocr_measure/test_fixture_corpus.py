import unittest
from pathlib import Path

from fixture_corpus import validate_corpus


CORPUS_ROOT = Path(__file__).resolve().parent.parent / 'ocr-fixtures'


class FixtureCorpusTest(unittest.TestCase):
    def test_committed_corpus_matches_its_sha256_manifest(self):
        self.assertEqual(validate_corpus(CORPUS_ROOT), [])

    def test_corpus_covers_the_required_scan_shapes(self):
        self.assertEqual(validate_corpus(CORPUS_ROOT), [])
        manifest = __import__('json').loads(
            (CORPUS_ROOT / 'corpus-manifest.json').read_text(encoding='utf-8')
        )
        fixtures = manifest['fixtures']
        covered = {(item['language'], item['dpi'], item['style']) for item in fixtures}
        self.assertIn(('ind', 300, 'scan-skew-noise'), covered)
        self.assertIn(('ind', 200, 'scan-skew-noise'), covered)
        self.assertIn(('eng', 300, 'scan-skew-noise'), covered)
        self.assertIn(('eng', 200, 'scan-skew-noise'), covered)
        self.assertTrue(
            any(item['style'] == 'phone-photo' for item in fixtures),
            'corpus must include a phone-photo style page',
        )

    def test_every_fixture_has_nonempty_ground_truth_alongside_it(self):
        manifest = __import__('json').loads(
            (CORPUS_ROOT / 'corpus-manifest.json').read_text(encoding='utf-8')
        )
        for item in manifest['fixtures']:
            ground_truth = CORPUS_ROOT / item['groundTruth']
            self.assertTrue(ground_truth.is_file(), item['groundTruth'])
            self.assertGreater(len(ground_truth.read_text(encoding='utf-8').split()), 30)


if __name__ == '__main__':
    unittest.main()
