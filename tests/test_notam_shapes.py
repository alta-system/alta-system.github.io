import sys
from pathlib import Path
import math
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from notam_text import extract, _airport_index


def distance_nm(a, b):
    r = 6371008.8
    lon1, lat1 = map(math.radians, a)
    lon2, lat2 = map(math.radians, b)
    dlat, dlon = lat2 - lat1, lon2 - lon1
    h = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h)) / 1852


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

    def test_user_supplied_minor_arc_notam_is_a_polygon_with_a_sampled_arc(self):
        text = (
            "AREA BOUNDED BY "
            "253107N1280953E - 242328N1292737E - 234201N1285647E - "
            "242247N1271822E - 252745N1280336E - 253107N1280953E, "
            "THE LINE CONNECTING 252745N1280336E TO 253107N1280953E "
            "IS THE MINOR ARC WITH A RADIUS OF 50NM FM 261230N1273834E."
        )
        shape, warning = extract(text)
        self.assertIsNone(warning)
        self.assertEqual(shape["geometry"]["type"], "Polygon")
        self.assertEqual(shape["accuracy"], "text-arc-boundary")
        self.assertIn("MINOR ARC 50NM", shape["geometryNote"])
        ring = shape["geometry"]["coordinates"][0]
        self.assertGreater(len(ring), 15)
        self.assertEqual(ring[0], ring[-1])
        centre = [127 + 38 / 60 + 34 / 3600, 26 + 12 / 60 + 30 / 3600]
        start = [128 + 3 / 60 + 36 / 3600, 25 + 27 / 60 + 45 / 3600]
        end = [128 + 9 / 60 + 53 / 3600, 25 + 31 / 60 + 7 / 3600]
        self.assertAlmostEqual(ring[4][0], start[0], places=6)
        self.assertAlmostEqual(ring[4][1], start[1], places=6)
        self.assertAlmostEqual(ring[-1][0], end[0], places=6)
        self.assertAlmostEqual(ring[-1][1], end[1], places=6)
        for point in ring[5:-1]:
            self.assertAlmostEqual(distance_nm(centre, point), 50, delta=0.15)

    def test_arc_is_rejected_if_radius_does_not_match_its_endpoints(self):
        text = (
            "AREA BOUNDED BY 253107N1280953E - 242328N1292737E - "
            "234201N1285647E - 242247N1271822E - 252745N1280336E - "
            "253107N1280953E. THE LINE CONNECTING 252745N1280336E TO "
            "253107N1280953E IS THE MINOR ARC WITH A RADIUS OF 10NM "
            "FM 261230N1273834E."
        )
        shape, warning = extract(text)
        self.assertIsNone(shape)
        self.assertIn("中心・半径が一致", warning)

    def test_iata_three_letter_offset_becomes_a_reference_coordinate(self):
        self.assertIn("LHR", _airport_index())
        shape, warning = extract("MILITARY ACTIVITY REPORTED 3NM W LHR")
        self.assertIsNotNone(shape)
        self.assertEqual(shape["geometry"]["type"], "MultiPoint")
        self.assertEqual(shape["accuracy"], "reference-point")
        self.assertEqual(shape["airportReferences"][0]["code"], "LHR")
        airport = _airport_index()["LHR"]
        point = shape["geometry"]["coordinates"][0]
        self.assertAlmostEqual(distance_nm([airport["lon"], airport["lat"]], point), 3, delta=0.03)
        self.assertIn("LHR（IATA）", shape["geometryNote"])

    def test_icao_four_letter_reference_and_radius_use_airport_position(self):
        shape, warning = extract("DRONE ACTIVITY WITHIN 5NM RADIUS OF EGLL")
        self.assertIsNone(warning)
        self.assertEqual(shape["circle"]["unit"], "NM")
        self.assertEqual(shape["airportReferences"][0]["code"], "EGLL")
        self.assertEqual(shape["airportReferences"][0]["kind"], "ICAO")
        airport = _airport_index()["EGLL"]
        self.assertAlmostEqual(shape["circle"]["center"][0], airport["lon"], places=5)
        self.assertAlmostEqual(shape["circle"]["center"][1], airport["lat"], places=5)

    def test_within_radius_of_iata_code_resolves_as_circle(self):
        shape, warning = extract("MILITARY ACTIVITY WITHIN 5NM OF LHR")
        self.assertIsNone(warning)
        self.assertEqual(shape["circle"]["unit"], "NM")
        self.assertEqual(shape["circle"]["radius"], 5)
        self.assertEqual(shape["airportReferences"][0]["code"], "LHR")
        airport = _airport_index()["LHR"]
        self.assertAlmostEqual(shape["circle"]["center"][0], airport["lon"], places=6)
        self.assertAlmostEqual(shape["circle"]["center"][1], airport["lat"], places=6)

    def test_bare_airport_code_is_not_guessed_as_a_position(self):
        shape, warning = extract("LHR LONDON HEATHROW")
        self.assertIsNone(shape)
        self.assertIsNone(warning)


if __name__ == "__main__":
    unittest.main()
