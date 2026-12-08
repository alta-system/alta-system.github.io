# ALTA SYSTEM

FAA NMS **production endpoint**, for research and flight simulation. A successful fetch is required before production data appears.

- Site: https://alta-system.github.io/
- User guide: https://alta-system.github.io/help.html
- Default feed: `web/production/index.json` and country JSON files.
- Fictional demo: `?demo=1`, isolated under `web/demo`.

## Data flow
GitHub Actions (`7,37 * * * *`) → Python → country snapshots → static hosting → Leaflet.
Browser refreshes published JSON only. Manual refresh resets its 30-minute timer; it never calls FAA or dispatches workflows.
Actions obtains OAuth credentials from Secrets `FAA_CLIENT_ID` and `FAA_CLIENT_SECRET`. Values and bearer tokens are never written to snapshots or logs.

`sync_global.py` retrieves INTERNATIONAL, DOMESTIC, FDC, MILITARY and LOCAL_MILITARY baselines at most once per classification per 24 hours. Requests are spaced by at least 181 seconds. Initial synchronization takes about 15 minutes. Between baselines the 30-minute workflow uses `lastUpdatedDate` to merge additions, changes, cancellations and loss of risk status, preserving unchanged records. FAA’s 24-hour delta window is checked; gaps remain explicitly marked until complete rebaseline.

Only normalized candidate records and checkpoints are persisted under `state/`; raw responses and temporary content URLs are never stored. Download links must be the documented relative FAA content endpoint; cross-origin redirects are refused. Compressed content and response size are bounded. Interrupted/partial baseline coverage is visible. This covers the records FAA supplies, not a guarantee of all world notices.

Country mapping uses exact airport codes, unambiguous two-letter prefixes in the reference dataset (explicitly marked as inferred), or the FAA domestic issuing classification. Unresolved locations remain unassigned. Text geometry supports only explicit one-centre circles with units and simple straight-line coordinate chains. Complex arcs, borders, exclusions and ambiguous chains stay flagged.

Region tabs add that region's countries to the selection; all regions selects all countries and unassigned records. Existing cross-region selections are preserved. Future-start notices are hidden by default with an opt-in checkbox. Daily operating schedules still require original-text review.

## Meaning and limits
- Production credentials/access approval may differ from staging. HTTP 401/403 is shown as an error; test data is never relabeled as production. Endpoint selection alone does not guarantee polygon availability.
- 250 country/territory options plus an unassigned group. Only data actually supplied by this query appears.
- Country means the reference location’s country via an exact code lookup in OurAirports; not polygon containment, sovereignty, or comprehensive FIR coverage.
- Classification baselines replace that classification. Deltas preserve unchanged records and remove canceled, expired or no-longer-matching items. Failures preserve acquired data with an error/coverage status.
- Provider polygons are validated, Q-line envelopes are dashed approximate circles, bare provider points are pixel markers with **unknown boundary**. A point does not become an invented area.
- Missing geometry is retained for text review and PDF export. Daily schedules are not evaluated automatically. Invalid times are flagged.
- Open client-side jsPDF reports are A4 raster pages; Japanese text is rendered with the device font. Print from your PDF viewer. Downloads may require the visible save link.
- Schedules can be delayed or suspended by GitHub or by sleeping/background browsers. This is periodic snapshot monitoring, not 100% real-time delivery.
- The connection/setup webpage has been removed from the deployed site. No authentication values were stored in it.

## Development
`python -m unittest discover -s tests -v`
`node tests/test_refresh.cjs`

## Cloudflare Pages deployment
The workflow supports Cloudflare **Direct Upload** using `cloudflare/wrangler-action@v4`.
It publishes the complete `web/` directory, including production JSON, after each scheduled update. Browser data requests stay on the site's own origin; users do not need access to GitHub to fetch the JSON. FAA calls still happen only in the backend workflow. No database, Worker function or paid domain is required. GitHub Pages remains available during migration.

To enable deployment, add these repository Secrets (never paste values into chat or code):
- `CLOUDFLARE_ACCOUNT_ID`: your Cloudflare account ID.
- `CLOUDFLARE_API_TOKEN`: a token scoped to that account with Account → Cloudflare Pages → Edit permission.

The next workflow run creates a Direct Upload project named `alta-system` if absent and deploys branch `main`. The final `pages.dev` URL is confirmed by the deployment; name availability is not guaranteed. Until both Secrets exist, the workflow explicitly reports Cloudflare deployment as pending and keeps the existing site working. Existing projects must use `main` as their production branch. Do not connect a second Git integration: direct uploading prebuilt assets avoids rebuilding on every JSON commit.

This does not promise unlimited free service forever. Provider quotas, terms, outages and scheduled-run delays apply. The viewer still uses OpenStreetMap tiles and the Leaflet/jsPDF CDNs, which must be reachable on the viewer's network.

Official setup reference: https://developers.cloudflare.com/pages/how-to/use-direct-upload-with-continuous-integration/

## Reference data and licenses
`web/countries.json`: derived from mledoze/countries, ODbL 1.0, with license in `web/countries-LICENSE.txt`.
`config/airport-countries.json.gz.b64`: compressed exact-code country reference derived from https://ourairports.com/data/ (public domain, no accuracy warranty), snapshot 2026-10-04. No runtime reference-data service requests are required.
Leaflet: BSD-2-Clause. jsPDF: MIT. Basemap: OpenStreetMap attribution remains visible.

Production API base: `https://api-nms.aim.faa.gov/nmsapi`

OAuth endpoint: `https://api-nms.aim.faa.gov/v1/auth/token`

Staging smoke tests remain explicitly named and separate from the production schedule.

## Monitor v3 (2026-10-10)
Military/security filtering is enforced by `hazard_rules.py`, including a migration of saved FAA records. Generic Restricted/Danger or WXX alone no longer qualifies. Text parsing supports compact and degree/minute/second coordinates, separated straight-line zones, and explicit circles. Ambiguous arcs/borders remain flagged. Altitude labels preserve FL/AGL/AMSL/surface semantics and Q-line envelope provenance.

`sync_maritime.py` fetches the official NGA active-warning JSON once per 30 minutes, retains the prior snapshot on failure, and publishes only critical activity candidates. Source: https://msi.nga.mil/api/publications/broadcast-warn?output=json . This is NGA-supplied coverage, not all worldwide NAVAREA coordinators. Maritime times/schedules remain original-text review fields.

The six region tabs are now display scopes and camera presets. Country checkboxes persist independently; editing one switches to custom selection. The bell compares successful snapshot IDs, suppresses initial-load notices, and reports new, visible, viewport-intersecting alerts. Same-ID edits are not new alerts. Browser refresh never calls FAA or NGA.

Prototype gate: set repository Secret `ALTA_VIEW_PASSWORD` to your own password (do not reuse the reference site's password). A salted PBKDF2 verifier is generated into the deployment only. Without this Secret, the prototype remains public and displays a setup-pending label. This client-side gate is bypassable and does not protect public JSON or repository content. Cloudflare Access/server-side authentication is required for actual data access control.

Tests: `python -m unittest discover -s tests -v`, `node tests/test_refresh.cjs`, `node tests/test_monitor.cjs`.


## Military-first view and official government alerts (2026-12-08)

The initial alert view ranks military/security-relevant items first: missile and rocket activity, firing/weapons, military exercises, security incidents and military-related unmanned systems. Generic aviation categories such as birds, airport works, weather and miscellaneous activity are excluded from the initial view; the existing filters can still be enabled manually. Existing region tabs, country selection, saved map state, archive, notification, PDF and GIS workflows are retained.

The map also has a separate official-government / defence advisory layer. The bounded supplemental collector in `scripts/sync_official.py` is configured in `config/official_sources.json` and is called by the existing `scripts/sync_maritime.py` job. Automatically collected sources currently include:

- Japan Ministry of Defense official RSS: `https://www.mod.go.jp/j/rss/news.xml`
- UK Ministry of Defence Atom feed: `https://www.gov.uk/government/organisations/ministry-of-defence.atom`
- Government of India Press Information Bureau RSS: `https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=3`
- Australian DFAT Smartraveller public country-advice API: `https://www.smartraveller.gov.au/destinations-export`

The source directory also links to verified official information pages for U.S. MARAD and Department of State advisories, Canadian National Defence, China's Ministry of National Defense, NGA, Japan Coast Guard, and existing NAVAREA warning authorities. A portal link is not described as an automated feed. More national feeds may be added when their official endpoint and format can be verified.

Official entries preserve the issuing institution and issuer country separately from the advisory's target country. Original text and publisher URLs are retained. If no explicit geographic boundary can be extracted, the entry stays in the official-update list and is not assigned a fabricated map location. Official updates with published coordinate chains are parsed using the same conservative geometry rules.

The collector uses bounded HTTPS requests, allowlisted publisher hosts, the existing scheduled GitHub Actions job and static JSON deployment. It adds no paid API, database, always-on server, new runtime service, or browser-to-provider requests. It follows the existing 30-minute publication cycle. Provider outages preserve the last successful source snapshot and expose the source status.

This is an expanding set of verified official feeds and portals, not comprehensive coverage of every country's government or every warning. The absence of an item does not mean no warning has been issued. Official release filtering is keyword-based and can miss wording outside its current rules; source links should be checked for operational decisions.

Text geometry now recognizes explicit rectangle/four-point and additional straight-line boundary phrases in English and Japanese. It preserves coordinate order and closes an area only when the source explicitly defines it as a bounded area. Ambiguous chains, routes, arcs, exclusions, self-crossings and other complex geometries remain flagged rather than being converted to invented circles. Explicit center-and-radius statements remain circles. Q-line envelopes remain approximate circles and are labeled as such.

Regression coverage includes `tests/test_notam_shapes.py` and `tests/test_official_updates.py`, in addition to the existing Python and Node test suites.


## Military-first filtering and active-notice visibility (follow-up, 2026-12-08)

The default filter now excludes currently active NOTAM / navigational-warning records when their explicit validity interval and interpreted schedule identify them as active. The separate **"show active notices"** checkbox enables them. Future notices and notices whose timing is unknown are not silently treated as currently active; uncertain or unparsed schedules remain subject to original-text review. This is a display filter only: source records remain in snapshots and archives.

The initial activity filter also defaults unrelated weather, bird, airport-works, generic drone, and miscellaneous activity categories to off. They remain available through their individual checkboxes. Military feed classifications and explicit military context are used to keep military activity, exercises, weapons/firing, missiles, and military-related UAS in the default view; security-relevant terrorism, armed-conflict and GNSS-jamming notices remain in the security category. Generic civil UAS / drone activity and generic airport/weather records do not become military alerts solely because they are restricted or dangerous.

### Source-defined arcs and airport references

The text parser now supports explicit source wording for minor / major circular arcs when the message supplies both arc endpoints and a centre and radius. It checks both endpoints against the stated radius, checks that they match an adjacent pair of polygon vertices, then samples the stated arc at 0.5-degree bearing intervals to construct that boundary edge. If the centre/radius does not agree with the endpoints, the arc is not drawn as an invented straight edge or circle; the record remains flagged for review. The screenshot example (50 NM minor arc from 261230N1273834E, connecting 252745N1280336E to 253107N1280953E) has a dedicated regression test.

An offline airport reference table is bundled at `config/airport-coordinates.json`. It contains 4,008 unique three-letter IATA / four-letter ICAO airport codes with coordinates, country and name from the `tine-current/airport-codes` CC0 data snapshot dated 2026-10-13. Explicitly named references (for example `AT LHR`, `POSITION EGLL`, `5NM RADIUS OF EGLL`, `WITHIN 5NM OF LHR`), offset references (for example `3NM W LHR`), and the structured FAA `icaoLocation` / `location` field are resolved locally without a runtime network request. Offsets use a spherical forward-geodesic calculation. A resolved airport location is shown as a reference point unless the source also defines an area boundary; a single airport code does not create an area. Codes not present in the offline dataset, ambiguous references, small / military-only fields absent from the dataset, and code mentions without an explicit location context are not guessed. The coordinates are a fixed reference snapshot, not an authoritative aeronautical navigation database.

Existing stored FAA records are reparsed locally under parser version `inclusive-notam-v12`, without adding a new API call or changing the 30-minute refresh interval. New geometry fields preserve the source's arc / airport provenance in each alert's details panel.


## Display, notification and access defaults (2026-12-08 follow-up)

A one-time saved-view migration (view state version 4) forces unrelated categories `other`, birds, airport/facility work, weather, and the general official-updates layer off, even if an earlier saved view had enabled them. The category checkboxes remain available so the viewer can opt in manually. New sessions already start with these unrelated categories unchecked. Military/security, missile, firing, exercise and military-UAS categories remain enabled.

Bell notifications remain visible for 24 hours after receipt and are pruned from both the badge and list after that period. The initial-sync lookback remains one hour to avoid presenting a large backlog as new.

The prototype password gate records the successful-login time in session storage and requires password re-entry after 12 hours even if the tab remains open. A session without a timestamp (including a legacy saved hash) is not accepted. Returning to a suspended/background tab also checks expiry. This is still a client-side prototype gate: public static JSON and assets are not protected by it; server-side authentication / Cloudflare Access is needed for real access control.
