import os
import unittest
from io import BytesIO
from pathlib import Path

from studio import PROJECT, allowed_remote, build, check_remote


class StudioTests(unittest.TestCase):
    def test_owner_remotes(self):
        for name in ('tanmark', 'tanuj-hand'):
            for base in ('https://github.com/Tanujp106/', 'git@github.com:Tanujp106/'):
                for suffix in ('', '.git'):
                    self.assertTrue(allowed_remote(base + name + suffix))
        for url in ('https://github.com/other/tanmark', 'https://github.com/Tanujp106/tanmark.git/x',
                    'git@github.com:Tanujp106/hand-studio', 'file:///tmp/tanmark'):
            self.assertFalse(allowed_remote(url))

    @unittest.skipUnless(os.getenv('TANMARK'), 'Set TANMARK to a trusted Tanmark checkout')
    def test_release(self):
        from fontTools.ttLib import TTFont
        repo = Path(os.environ['TANMARK'])
        check_remote(repo)
        files = [repo / name for name in ('glyphs.json', PROJECT, 'Tanuj-Hand.ttf', 'Tanuj-Hand.woff2')]
        before = [f.read_bytes() for f in files]
        outputs = build(repo, before[1])
        self.assertEqual([f.read_bytes() for f in files], before)
        ref = TTFont(BytesIO(before[2]))
        for data in outputs.values():
            font = TTFont(BytesIO(data))
            self.assertEqual(font.getBestCmap(), ref.getBestCmap())
            self.assertEqual(font['hmtx'].metrics, ref['hmtx'].metrics)
            for name in ref.getGlyphOrder():
                self.assertEqual(font['glyf'][name].getCoordinates(font['glyf']),
                                 ref['glyf'][name].getCoordinates(ref['glyf']), name)
