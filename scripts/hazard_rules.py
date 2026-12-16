"""Explainable military/security filter. Generic danger/restricted is insufficient."""
import re

PATTERNS = [
 ('missile/rocket',r'\b(?:MISSILE(?:S)?|ROCKET(?:S)?|SPACE\s+(?:LAUNCH|DEBRIS)|RE[ -]?ENTRY)\b'),
 ('live-fire/weapons',r'\b(?:LIVE[ -]FIR(?:E|ING)|GUNFIRE|GUNNERY|FRNG|FIRING|WEAPONS?\s+(?:EXERCISE|TRAINING|TEST)|BOMBING)\b'),
 ('military-exercise',r'\b(?:MILITARY|NAVAL|ARMED FORCES|DEFEN[CS]E)\s+(?:EXERCISE|EXER|TRAINING)\b|\b(?:EXERCISE|EXER|TRAINING)\s+(?:BY|OF)\s+(?:MILITARY|NAVAL|ARMED FORCES|DEFEN[CS]E)\b'),
 ('security-incident',r'\b(?:PIRACY|PIRATES|ARMED ATTACK|SECURITY INCIDENT|UNEXPLODED ORDNANCE|SEA MINES|DRIFTING MINES|CONFIRMED MINE|GPS JAMMING|GNSS (?:SIGNAL )?INTERFERENCE)\b'),
 ('cn-critical',r'军事训练|军事演习|实弹射击|导弹|火箭发射|军事实弹'),
 ('security-restriction',r'\b(?:TERRORIS[MT]|ANTI[ -]?TERROR|NATIONAL SECURITY|SECURITY THREAT|HOSTILITIES|ARMED CONFLICT|MILITARY CONFLICT)\b'),
 ('jp-critical',r'ミサイル|ロケット|実弾|射撃|射爆撃|武器訓練|軍事演習|テロ警戒')
]

def classify(text,qcode=''):
    text=re.sub(r'\s+',' ',str(text)).upper()
    q=str(qcode or '').upper().strip();q=q if q.startswith('Q') else 'Q'+q
    # Closed/finished exercises must not create an active hazard.
    if re.fullmatch(r'Q[A-Z]{4}',q) and q[-2:] in ('CN','CD','CC'):return []
    if re.search(r'\b(?:FIRING|EXERCISE|MILITARY ACTIVITY)\s+(?:IS\s+)?(?:CANCELLED|CANCELED|COMPLETED)\b',text):return []
    reasons=[]
    for label,pattern in PATTERNS:
        for m in re.finditer(pattern,text):
            before=text[max(0,m.start()-12):m.start()]
            if re.search(r'\b(?:NO|NOT|WITHOUT)\s+(?:LIVE\s+)?$',before):continue
            reasons.append(label);break
    # ICAO subject WM = missile, gun or rocket firing. WXX alone is not proof.
    if re.fullmatch(r'QWM[A-Z]{2}',q):
        if not reasons and re.search(r'\b(?:RWY|TWY|LIGHT|ILS|VOR|VOLCANIC|WEATHER|THUNDERSTORM)\b',text):return []
        reasons.append('ICAO-WM')
    return sorted(set(reasons))

def altitude(text,lower=None,upper=None,qline=''):
    text=str(text).upper()
    def value(raw):
        if raw is None:return None
        raw=str(raw).strip()
        if raw in ('SFC','GND','GROUND'):return {'label':'SFC / GND','reference':'surface','value':0,'unit':'FT'}
        if raw in ('UNL','UNLIMITED'):return {'label':'UNL','reference':'unlimited'}
        m=re.fullmatch(r'FL\s*(\d{2,3})',raw)
        if m:return {'label':'FL'+m[1],'reference':'pressure','value':int(m[1]),'unit':'FL'}
        m=re.fullmatch(r'(\d+(?:\.\d+)?)\s*(FT|FEET|M)\s*(AMSL|MSL|AGL)?',raw)
        if m:return {'label':raw,'reference':m[3] or 'unspecified','value':float(m[1]),'unit':m[2]}
        return {'label':raw,'reference':'unparsed'}
    f=re.search(r'(?:^|\s)F\)\s*(.+?)(?=\s+G\)|\n|$)',text)
    g=re.search(r'(?:^|\s)G\)\s*([^\n]+)',text)
    lo=value(f[1].strip() if f else lower);hi=value(g[1].strip() if g else upper)
    basis='F/G' if f or g else 'provider'
    fields=qline.split('/')
    if len(fields)>=8:
        if lo is None and re.fullmatch(r'\d{3}',fields[-3]):lo=value('FL'+fields[-3]);basis='Q-line envelope'
        if hi is None and re.fullmatch(r'\d{3}',fields[-2]):hi=value('FL'+fields[-2]);basis='Q-line envelope'
    return {'lower':lo,'upper':hi,'basis':basis,'label':(lo or {}).get('label','未提供')+' — '+(hi or {}).get('label','未提供')}


def classify_notam(text, qcode='', classification=''):
    """Conservative, explainable NOTAM candidate rules.

    Confirmed activity phrases are separated from generic references to military
    flights, restricted airspace, and FAA source classification. The latter are
    metadata/candidates, not proof of a military operation.
    """
    body = re.sub(r'\s+', ' ', str(text)).upper()
    q = str(qcode or '').upper().strip()
    q = q if q.startswith('Q') else 'Q' + q
    if re.fullmatch(r'Q[A-Z]{4}', q) and q[-2:] in ('CN', 'CD', 'CC'):
        return []
    if re.search(r'\b(?:FIRING|EXERCISE|MILITARY ACTIVITY)\s+(?:IS\s+)?(?:CANCELLED|CANCELED|COMPLETED)\b', body):
        return []

    reasons = classify(body, q)

    # Restricted / danger / prohibited areas are relevant airspace restrictions,
    # but their existence alone does not establish military activity.
    restriction = re.compile(
        r'\b(?:DANGER AREA|RESTRICTED AREA|PROHIBITED AREA|'
        r'TEMPORARY RESERVED AIRSPACE|TEMPORARY SEGREGATED AREA)\b'
    )
    for match in restriction.finditer(body):
        before = body[max(0, match.start() - 18):match.start()]
        if not re.search(r'\b(?:NO|NOT|WITHOUT|CANCELLED|CANCELED)\s+$', before):
            reasons.append('restricted-area-candidate')
            break

    # Only an actor tied closely to an operational action creates a military
    # activity candidate. A standalone word such as MILITARY in an exemption,
    # airport name, or operating instruction does not.
    actor = r'(?:MILITARY|NAVAL|ARMED FORCES|DEFEN[CS]E FORCES|(?:ROYAL )?NAVY|ARMY|AIR FORCE|SELF[ -]DEFEN[CS]E FORCE)'
    action = r'(?:EXERCISE|EXER|TRAINING|FIRING|GUNNERY|DEPLOYMENT|PATROL|MANOEUVRES?|MANEUVERS?|AIR REFUELL?ING)'
    positive_activity = re.compile(
        r'\b' + actor + r'\b.{0,42}\b' + action + r'\b|'
        r'\b' + action + r'\b.{0,42}\b' + actor + r'\b'
    )
    if positive_activity.search(body) and not re.search(
        r'\b(?:CANCELLED|CANCELED|COMPLETED|NOT CONDUCTED|NO FIRING)\b', body
    ):
        reasons.append('military-word-candidate')

    # Preserve the legacy broad candidate watchlist without promoting these
    # phrases to confirmed military activity. These are deliberately low-confidence.
    broad_candidate = re.compile(
        r'\bEXERCISE\b|\bMIL\s+ACTIVITY\b|\bUAV\s+OPERATIONS?\b|'
        r'\bGPS JAMMING\b|\bMILITARY OPS?\b|\bMIL ACTIVITY\b',
        re.I
    )
    if broad_candidate.search(body):
        reasons.append('military-word-candidate')

    # FAA classification is useful provenance but can be broad or inherited.
    # Keep it as a low-confidence candidate so the UI can hide it by default.
    if str(classification).upper() in ('MIL', 'MILITARY', 'LMIL', 'LOCAL_MILITARY'):
        reasons.append('military-feed-candidate')

    # ICAO warning / restriction subjects are not automatically military.
    # WM is specifically a weapon/missile firing subject; WXX or R?? only
    # identifies a warning/restriction and remains a general candidate.
    q = q.replace(' ', '')
    if re.fullmatch(r'QWM[A-Z]{2}', q):
        # QWM is a strong weapon-activity subject, but legacy FAA Q-codes can
        # coexist with airport maintenance records. Do not label those as firing.
        nonmilitary_context = re.search(r'\b(?:RWY|TWY|LIGHT|ILS|VOR|VOLCANIC|WEATHER|THUNDERSTORM|RUNWAY|TAXIWAY)\b', body)
        if not nonmilitary_context:
            reasons.append('ICAO-WM')
    elif re.fullmatch(r'Q(?:W[MEX]|R[DPR])[A-Z]{2}', q):
        if not re.search(r'\b(?:RWY|TWY|ILS|VOR|VOLCANIC|WEATHER|THUNDERSTORM)\b', body):
            reasons.append('warning-or-restricted-qcode-candidate')
    return sorted(set(reasons))
