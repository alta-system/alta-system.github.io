import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from sync_official import (
    checked_url, feed_rows, make_entry, rss_source, smartraveller_source, sync
)


class OfficialUpdatesTests(unittest.TestCase):
    def test_rss_and_atom_parsing(self):
        rss = b"""<rss version="2.0"><channel><item>
          <title>Naval exercise announcement</title>
          <link>https://www.mod.go.jp/j/news/1.html</link>
          <description>Live firing training notice</description>
          <pubDate>Tue, 08 Dec 2026 08:00:00 GMT</pubDate>
          <guid>1</guid></item></channel></rss>"""
        rows = feed_rows(rss, "rss")
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["title"], "Naval exercise announcement")
        self.assertEqual(rows[0]["link"], "https://www.mod.go.jp/j/news/1.html")

        atom = b"""<feed xmlns="http://www.w3.org/2005/Atom"><entry>
          <title>Ministry update: defence exercise</title>
          <link href="https://www.gov.uk/news/defence-exercise"/>
          <updated>2026-12-08T08:00:00Z</updated><id>abc</id>
          <summary>Military training details</summary></entry></feed>"""
        rows = feed_rows(atom, "atom")
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["link"], "https://www.gov.uk/news/defence-exercise")

    def test_allowlisted_https_only(self):
        self.assertEqual(
            checked_url("https://www.mod.go.jp/j/rss/news.xml", ["www.mod.go.jp"]),
            "https://www.mod.go.jp/j/rss/news.xml",
        )
        for url in (
            "http://www.mod.go.jp/j/rss/news.xml",
            "https://evil.example/news.xml",
            "https://user@www.mod.go.jp/news.xml",
            "https://www.mod.go.jp:444/news.xml",
        ):
            with self.subTest(url=url), self.assertRaises(ValueError):
                checked_url(url, ["www.mod.go.jp"])

    def test_official_military_notice_uses_source_geometry(self):
        source = {
            "id": "jp-mod", "authority": "Japan Ministry of Defense",
            "country": "JP", "portal": "https://www.mod.go.jp/j/rss/index.html",
        }
        body = (
            "MILITARY RESTRICTED AREA BOUNDED BY FOUR POINTS "
            "350000N 1400000E, 351000N 1400000E, "
            "351000N 1401000E, 350000N 1401000E"
        )
        entry = make_entry(
            source, "Military firing exercise", "https://www.mod.go.jp/j/alert/1",
            body, "Military firing exercise", "Tue, 08 Dec 2026 08:00:00 GMT",
            "2026-12-08T08:01:00Z",
        )
        self.assertEqual(entry["geometry"]["type"], "Polygon")
        props = entry["properties"]
        self.assertEqual(props["layer"], "OFFICIAL")
        self.assertTrue(props["officialUpdate"])
        self.assertEqual(props["issuerCountry"], "JP")
        self.assertEqual(props["officialCategory"], "military")
        self.assertIn("FOUR POINTS", props["originalText"])

    def test_smartraveller_advisory_preserves_issuer_and_target(self):
        source = {
            "id": "au-advisory", "authority": "Australia DFAT",
            "country": "AU", "url": "https://www.smartraveller.gov.au/destinations-export",
            "allowed_hosts": ["www.smartraveller.gov.au"],
        }
        payload = [{
            "title": "Country X",
            "field_url": "https://www.smartraveller.gov.au/destinations/asia/country-x",
            "field_last_update": "Armed conflict creates a serious security risk.",
            "field_last_update_notes": "Avoid the affected region.",
            "field_overall_advice_level": "Do not travel",
            "changed": "2026-12-08 08:00",
        }]
        with patch("sync_official.fetch", return_value=json.dumps(payload).encode()):
            entries = smartraveller_source(source, __import__("datetime").datetime.now(__import__("datetime").timezone.utc))
        self.assertEqual(len(entries), 1)
        p = entries[0].get("properties", entries[0])
        self.assertEqual(p["issuerCountry"], "AU")
        self.assertEqual(p["targetCountry"], "Country X")
        self.assertEqual(p["officialCategory"], "security-advisory")
        self.assertNotIn("issuedISO", p)  # API timestamp has no timezone; do not invent one.

    def test_feed_failure_retains_previous_official_items(self):
        source = {
            "id": "jp-mod", "name": "Japan MOD",
            "authority": "Japan MOD", "country": "JP",
            "url": "https://www.mod.go.jp/j/rss/news.xml",
            "format": "rss", "portal": "https://www.mod.go.jp/j/rss/index.html",
            "allowed_hosts": ["www.mod.go.jp"],
        }
        prior = {
            "id": "OFFICIAL:jp-mod:kept", "name": "Older military exercise",
            "issuerCountry": "JP", "officialUpdate": True, "layer": "OFFICIAL",
            "type": "Danger", "fetchedAt": "2026-12-07T00:00:00Z",
            "sourceURL": "https://www.mod.go.jp/j/news/old.html",
        }
        with tempfile.TemporaryDirectory() as folder:
            state = Path(folder) / "state.json"
            output = Path(folder) / "output.json"
            config = Path(folder) / "sources.json"
            state.write_text(json.dumps({
                "version": 1, "sources": {"jp-mod": {
                    "status": "ok", "lastSuccess": "2026-12-07T00:00:00Z",
                    "entries": {prior["id"]: prior}, "count": 1,
                }}
            }))
            config.write_text(json.dumps({"feeds": [source], "apis": [], "portals": []}))
            with patch("sync_official.rss_source", side_effect=ValueError("source unavailable")):
                result = sync(state, output, config, "2026-12-08T08:00:00Z")
            saved = json.loads(output.read_text())
            self.assertEqual(result, 1)
            self.assertEqual(saved["metadata"]["status"], "partial")
            self.assertEqual(saved["unplotted"][0]["id"], prior["id"])


if __name__ == "__main__":
    unittest.main()
