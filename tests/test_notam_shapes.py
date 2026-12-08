import sys
from pathlib import Path
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from notam_text import extract


class SourceGeometryTests(unittest.TestCase):
    def test_four_point_rectangle_is_polygon_in_original_order(self):
        text = (
            "MILITARY RESTRICTED AREA: RECTANGULAR AREA BOUNDED BY FOUR POINTS "
            "CONNECTED BY STRAIGHT LINES: "
            "350000N 1400000E, 351000N 1400000E, "
            "351000N 1401000E, 350000N 1401000E."
        )
        shape, warning = extract(text)
        self.assertIsNone(warning)
        self.assertEqual(shape["geometry"]["type"], "Polygon")
        ring = shape["geometry"]["coordinates"][0]
        self.assertEqual(len(ring), 5)
        self.assertEqual(ring[0], [140.0, 35.0])
        self.assertEqual(ring[1], [140.0, 35.166666666666664])
        self.assertEqual(ring[2], [140.16666666666666, 35.166666666666664])
        self.assertEqual(ring[3], [140.16666666666666, 35.0])
        self.assertEqual(ring[4], ring[0])

    def test_japanese_four_point_area_and_fullwidth_commas(self):
        text = (
            "軍事訓練区域は四点を順に結ぶ区域。"
            "3500N、14000E、3510N、14000E、"
            "3510N、14010E、3500N、14010E。"
        )
        shape, warning = extract(text)
        self.assertIsNone(warning)
        self.assertEqual(shape["geometry"]["type"], "Polygon")
        ring = shape["geometry"]["coordinates"][0]
        self.assertEqual(len(ring), 5)
        self.assertAlmostEqual(ring[0][0], 140)
        self.assertAlmostEqual(ring[0][1], 35)
        self.assertAlmostEqual(ring[2][0], 140 + 10 / 60)
        self.assertAlmostEqual(ring[2][1], 35 + 10 / 60)

    def test_unbounded_points_do_not_become_an_area(self):
        text = (
            "MILITARY ACTIVITY POSITIONS: "
            "350000N 1400000E, 351000N 1400000E, "
            "351000N 1401000E, 350000N 1401000E."
        )
        shape, warning = extract(text)
        self.assertIsNone(shape)
        self.assertIsNotNone(warning)
        self.assertIn("境界", warning)

    def test_explicit_circle_remains_a_circle(self):
        shape, warning = extract("MILITARY FIRING WITHIN 5 NM RADIUS OF 3500N14000E")
        self.assertIsNone(warning)
        self.assertIn("circle", shape)
        self.assertEqual(shape["circle"]["unit"], "NM")


if __name__ == "__main__":
    unittest.main()
