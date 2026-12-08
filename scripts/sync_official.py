#!/usr/bin/env python3
"""Collect first-party defence/security RSS and government travel-security updates.

Only allowlisted HTTPS publishers are fetched. This is a bounded supplemental feed:
it does not replace NOTAM/NAVWARN, and an article without explicit geometry is
kept as an official source item rather than assigned an invented map location.
"""
import argparse
import email.utils
import hashlib
import html
import json
import re
import time
import xml.etree.ElementTree as ET
from datetime import datetime, timezone, timedelta
from html.parser import HTMLParser
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit, urljoin
from urllib.request import Request, build_opener

from update_airspace import ROOT, NoRedirect, write_json, utcnow, date
from notam_text import extract, reference_points, refresh_shapes

CONFIG = ROOT / "config/official_sources.json"
STATE = ROOT / "state/official_updates.json"
OUTPUT = ROOT / "web/maritime/official_updates.json"
VERSION = "official-updates-v1"
MAX_BYTES = 5_000_000
MAX_ARTICLE_BYTES = 2_000_000
MAX_ITEMS_PER_FEED = 12
MAX_AGE_DAYS = 180
KEYWORDS = re.compile(
    r"\b(?:MILITARY|ARMED FORCES|DEFEN[CS]E|NAVAL|NAVY|ARMY|AIR FORCE|MARINES?|"
    r"WARSHIP|COMBAT|MISSILE|ROCKET|WEAPON|LIVE[ -]?FIRE|FIRING|GUNNERY|"
    r"MILITARY EXERCISE|EXERCISE|DEPLOY(?:MENT|ED)?|TROOPS?|AIR[ -]?RAID|"
    r"ARMED CONFLICT|HOSTILITIES|BORDER CLASH|SECURITY THREAT|SECURITY ALERT|"
    r"TRAVEL ADVISORY|TRAVEL WARNING|DO NOT TRAVEL|RECONSIDER YOUR NEED|"
    r"EVACUATION|TERROR(?:ISM|IST)|DRONE ATTACK|AIRSPACE CLOSURE|"
    r"MARITIME SECURITY|NAVIGATIONAL WARNING|NAVIGATION WARNING)\b|"
    r"軍事|防衛|国防|自衛隊|海軍|空軍|陸軍|ミサイル|ロケット|実弾|射撃|演習|"
    r"武力紛争|武力衝突|戦闘|攻撃|警戒|注意喚起|渡航中止|退避|避難|テロ|"
    r"导弹|火箭|军事|军演|实弹|射击|武装冲突|安全警告|航行警告",
    re.I,
)
MILITARY_ONLY = re.compile(
    r"\b(?:MILITARY|ARMED FORCES|DEFEN[CS]E|NAVAL|NAVY|ARMY|AIR FORCE|"
    r"MARINES?|WARSHIP|COMBAT|MISSILE|ROCKET|WEAPON|LIVE[ -]?FIRE|FIRING|"
    r"GUNNERY|MILITARY EXERCISE|EXERCISE|DEPLOY(?:MENT|ED)?|TROOPS?|"
    r"AIR[ -]?RAID|ARMED CONFLICT|HOSTILITIES|BORDER CLASH)\b|"
    r"軍事|防衛|国防|自衛隊|海軍|空軍|陸軍|ミサイル|ロケット|実弾|射撃|演習|"
    r"武力紛争|武力衝突|戦闘|导弹|火箭|军事|军演|实弹|射击|武装冲突",
    re.I,
)


class PlainText(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = []
        self.skip = 0

    def handle_starttag(self, tag, attrs):
        if tag.lower() in ("script", "style", "noscript", "svg", "nav", "footer"):
            self.skip += 1
        elif not self.skip and tag.lower() in ("p", "br", "div", "li", "h1", "h2", "h3"):
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if tag.lower() in ("script", "style", "noscript", "svg", "nav", "footer") and self.skip:
            self.skip -= 1
        elif not self.skip and tag.lower() in ("p", "div", "li", "h1", "h2", "h3"):
            self.parts.append("\n")

    def handle_data(self, data):
        if not self.skip:
            self.parts.append(data)


def plain_html(raw):
    parser = PlainText()
    parser.feed(raw.decode("utf-8-sig", "replace"))
    text = html.unescape("".join(parser.parts))
    return re.sub(r"[ \t]+\n", "\n", re.sub(r"\n{3,}", "\n\n", text)).strip()


def checked_url(url, allowed_hosts):
    parsed = urlsplit(str(url or ""))
    if (parsed.scheme != "https" or parsed.hostname not in allowed_hosts
            or parsed.username or parsed.password or parsed.port not in (None, 443)
            or not parsed.path.startswith("/")):
        raise ValueError("publisher_url_not_allowlisted")
    return url


def fetch(url, allowed_hosts, limit=MAX_BYTES):
    checked_url(url, allowed_hosts)
    req = Request(url, headers={
        "User-Agent": "ALTA-SYSTEM-Official-Source-Monitor/1.0",
        "Accept": "application/atom+xml, application/rss+xml, application/xml, application/json, text/html",
    })
    with build_opener(NoRedirect()).open(req, timeout=25) as response:
        raw = response.read(limit + 1)
        if len(raw) > limit:
            raise ValueError("official_source_response_too_large")
        if urlsplit(response.geturl()).hostname not in allowed_hosts:
            raise ValueError("publisher_redirect_rejected")
    return raw


def local_name(tag):
    return tag.rsplit("}", 1)[-1].lower()


def child_text(element, names):
    for child in element.iter():
        if local_name(child.tag) in names and child.text and child.text.strip():
            return child.text.strip()
    return ""


def parse_published(value):
    if not value:
        return None
    try:
        parsed = email.utils.parsedate_to_datetime(value)
    except (TypeError, ValueError, OverflowError):
        try:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except (TypeError, ValueError):
            return None
    if parsed.tzinfo is None:
        return None
    return parsed.astimezone(timezone.utc)


def feed_rows(raw, fmt):
    root = ET.fromstring(raw)
    entries = [e for e in root.iter() if local_name(e.tag) in ("item", "entry")]
    rows = []
    for entry in entries:
        title = child_text(entry, {"title"})
        link = ""
        for child in entry.iter():
            if local_name(child.tag) == "link":
                link = child.attrib.get("href") or (child.text or "").strip()
                if link:
                    break
        summary = child_text(entry, {"description", "summary", "encoded", "content"})
        published = child_text(entry, {"pubdate", "published", "updated", "date"})
        guid = child_text(entry, {"guid", "id"}) or link or title
        if title and link:
            rows.append({"title": title, "link": link, "summary": summary,
                         "published": published, "guid": guid})
    return rows


def item_date_label(value, parsed):
    return parsed.isoformat().replace("+00:00", "Z") if parsed else (value or "発表日時は配信元で確認")


def make_entry(source, title, link, body, summary, issued, fetched_at,
               target_country=None, target_country_code=None):
    text = (body or summary or title).strip()
    if not text:
        text = title
    if not KEYWORDS.search(title + "\n" + text):
        return None

    ident = "OFFICIAL:" + source["id"] + ":" + hashlib.sha256(link.encode()).hexdigest()[:18]
    shape, warning = extract(text)
    geometry = None
    props = dict(
        id=ident,
        name=title[:300],
        country="ZZ",
        countryBasis="公式発表・注意情報。発信元と対象国の帰属は別管理",
        issuerCountry=source.get("country"),
        targetCountry=target_country,
        targetCountryCode=target_country_code,
        layer="OFFICIAL",
        type="Danger",
        officialUpdate=True,
        officialCategory="military" if MILITARY_ONLY.search(title + "\n" + text) else "security-advisory",
        authority=source["authority"],
        source=source["authority"],
        sourceURL=link,
        sourcePortal=source.get("portal") or source.get("url"),
        issued=item_date_label(issued, parse_published(issued) if issued else None),
        originalText=text[:60000],
        text=text[:60000],
        summary=(summary or text)[:1000],
        validFrom=None,
        validTo=None,
        fetchedAt=fetched_at,
        criticalReasons=["official-government-update"],
        unplottedReason="公式発表・注意情報。区域座標が確認できないため地図上の位置は推定していません",
    )
    if issued:
        parsed = parse_published(issued)
        if parsed:
            props["issuedISO"] = parsed.isoformat().replace("+00:00", "Z")

    if shape and "geometry" in shape:
        geometry = shape["geometry"]
        props["accuracy"] = "text-trace" if geometry["type"] == "MultiPoint" else "text-boundary"
    elif shape and "circle" in shape:
        circle = shape["circle"]
        geometry = {"type": "Point", "coordinates": circle["center"]}
        props.update(
            accuracy="text-circle",
            radius_m=circle["radius"] * {"NM": 1852, "KM": 1000, "M": 1}[circle["unit"]],
        )
    elif not shape:
        points = reference_points(text)
        if points:
            geometry = {"type": "MultiPoint", "coordinates": points}
            props.update(accuracy="reference-point", geometryNote="原文の参照座標のみ。区域境界ではありません")

    if shape and shape.get("referenceLines"):
        props["referenceLines"] = shape["referenceLines"]
    if shape and shape.get("additionalCircles"):
        props["additionalCircles"] = shape["additionalCircles"]
    if warning:
        props["textGeometryWarning"] = warning

    if geometry is not None:
        props.pop("unplottedReason", None)
        return {"type": "Feature", "id": ident, "geometry": geometry, "properties": props}
    return dict(props, featureId=ident)


def rss_source(source, now, old_entries):
    raw = fetch(source["url"], source["allowed_hosts"])
    rows = feed_rows(raw, source["format"])
    cutoff = now - timedelta(days=MAX_AGE_DAYS)
    selected = []
    for row in rows:
        if not KEYWORDS.search(row["title"] + "\n" + row["summary"]):
            continue
        published = parse_published(row["published"])
        if published and published < cutoff:
            continue
        link = checked_url(urljoin(source["url"], row["link"]), source["allowed_hosts"])
        selected.append((row, published))
    selected = selected[:MAX_ITEMS_PER_FEED]
    entries = []
    for row, published in selected:
        link = row["link"]
        prior = old_entries.get("OFFICIAL:" + source["id"] + ":" + hashlib.sha256(link.encode()).hexdigest()[:18])
        if prior and prior.get("fetchedAt") and published and prior.get("issuedISO") == published.isoformat().replace("+00:00", "Z"):
            entries.append(prior)
            continue
        summary = plain_html(row["summary"].encode("utf-8", "replace")) if "<" in row["summary"] else html.unescape(row["summary"])
        try:
            article = plain_html(fetch(link, source["allowed_hosts"], MAX_ARTICLE_BYTES))
        except Exception:
            article = summary
        entry = make_entry(source, row["title"], link, article, summary,
                           row["published"], now.isoformat().replace("+00:00", "Z"))
        if entry:
            entries.append(entry)
        time.sleep(0.15)
    return entries


def smartraveller_source(source, now):
    raw = fetch(source["url"], source["allowed_hosts"], 12_000_000)
    payload = json.loads(raw)
    if not isinstance(payload, list):
        raise ValueError("smartraveller_schema")
    entries = []
    for row in payload:
        if not isinstance(row, dict):
            continue
        title = str(row.get("title") or row.get("field_seo_title") or "").strip()
        link = str(row.get("field_url") or "").strip()
        body = str(row.get("field_last_update") or "").strip()
        notes = str(row.get("field_last_update_notes") or "").strip()
        if not title or not link or not KEYWORDS.search(title + "\n" + body + "\n" + notes):
            continue
        checked_url(link, source["allowed_hosts"])
        changed = str(row.get("changed") or "")
        # The publisher's API timestamp does not include a timezone; preserve it
        # as displayed text instead of inventing UTC or parsing it as local time.
        issued = changed or str(row.get("field_last_update_date") or "")
        entry = make_entry(
            source, title + " — " + str(row.get("field_overall_advice_level") or "Travel advice"),
            link, body, notes, issued, now.isoformat().replace("+00:00", "Z"),
            target_country=title, target_country_code=None,
        )
        if entry:
            props = entry["properties"] if entry.get("type") == "Feature" else entry
            props["issued"] = issued or "発表日時は配信元で確認"
            props["officialCategory"] = "security-advisory"
            entries.append(entry)
    return entries


def feature_properties(entry):
    return entry["properties"] if entry.get("type") == "Feature" else entry


def sync(state_path=STATE, output=OUTPUT, config_path=CONFIG, stamp=None):
    state_path = Path(state_path)
    output = Path(output)
    config = json.loads(Path(config_path).read_text())
    stamp = stamp or utcnow()
    current = date(stamp)
    old_state = json.loads(state_path.read_text()) if state_path.exists() else {
        "version": 1, "sources": {}, "lastAttempt": None
    }
    if old_state.get("lastAttempt"):
        try:
            if (current - date(old_state["lastAttempt"])).total_seconds() < 1800:
                return int(old_state.get("status") not in ("ok", "partial"))
        except (ValueError, TypeError):
            pass

    source_state = old_state.get("sources", {})
    all_entries = {}
    failures = []
    statuses = []
    for source in config.get("feeds", []) + config.get("apis", []):
        sid = source["id"]
        previous = source_state.get(sid, {})
        try:
            old_entries = previous.get("entries", {})
            if source.get("kind") == "travel-advisory":
                new_entries = smartraveller_source(source, current)
            else:
                new_entries = rss_source(source, current, old_entries)
            as_map = {}
            for entry in new_entries:
                props = feature_properties(entry)
                as_map[props["id"]] = entry
            source_state[sid] = {
                "status": "ok",
                "lastAttempt": stamp,
                "lastSuccess": stamp,
                "entries": as_map,
                "count": len(as_map),
            }
        except Exception as exc:
            failures.append(sid)
            source_state[sid] = dict(
                previous,
                status="error",
                lastAttempt=stamp,
                errorCode=("http_" + str(exc.code)) if isinstance(exc, HTTPError) else type(exc).__name__,
            )
        statuses.append({
            "id": sid, "name": source["name"], "authority": source["authority"],
            "status": source_state[sid].get("status", "unknown"),
            "lastSuccess": source_state[sid].get("lastSuccess"),
            "count": source_state[sid].get("count", len(source_state[sid].get("entries", {}))),
            "portal": source.get("portal") or source.get("url"),
        })
        all_entries.update(source_state[sid].get("entries", {}))

    # Keep only recent entries from successful snapshots; source failures retain their
    # last successful records, but stale items older than a year are not kept forever.
    keep = {}
    for ident, entry in all_entries.items():
        props = feature_properties(entry)
        fetched = props.get("fetchedAt")
        if fetched:
            try:
                if (current - date(fetched)).total_seconds() > 365 * 86400:
                    continue
            except (ValueError, TypeError):
                pass
        keep[ident] = entry

    features = [e for e in keep.values() if e.get("type") == "Feature"]
    unplotted = [e for e in keep.values() if e.get("type") != "Feature"]
    previous_feed = json.loads(output.read_text()) if output.exists() else None
    feed = {
        "type": "FeatureCollection",
        "features": features,
        "unplotted": unplotted,
        "metadata": {
            "status": "partial" if failures else "ok",
            "parserVersion": VERSION,
            "source": "Official government / defence RSS and security advisories",
            "sourceURL": "https://www.mod.go.jp/j/rss/index.html",
            "lastAttempt": stamp,
            "lastSuccess": stamp if not failures else (previous_feed or {}).get("metadata", {}).get("lastSuccess"),
            "received": len(keep),
            "retained": len(keep),
            "plotted": len(features),
            "unplotted": len(unplotted),
            "sources": statuses,
            "portals": config.get("portals", []),
            "coverage": "検証済みの公式RSS・API配信分のみ。全世界の全政府機関を網羅するものではありません。",
        },
    }
    write_json(state_path, {
        "version": 1, "lastAttempt": stamp, "status": feed["metadata"]["status"],
        "sources": source_state,
    })
    write_json(output, feed)
    print("OFFICIAL_UPDATES=" + json.dumps({
        "status": feed["metadata"]["status"], "received": len(keep),
        "plotted": len(features), "unplotted": len(unplotted), "failed": failures,
    }, ensure_ascii=False))
    return int(bool(failures))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--state", default=str(STATE))
    parser.add_argument("--output", default=str(OUTPUT))
    parser.add_argument("--config", default=str(CONFIG))
    args = parser.parse_args()
    raise SystemExit(sync(args.state, args.output, args.config))
