"""Conservative explicit NOTAM text geometry; ambiguous arcs are never joined."""
import json, math, re
from functools import lru_cache
from update_airspace import ROOT, polygon_geometry, position

PAIR = re.compile(r'(?<![\d.])(\d{4}(?:\d{2})?(?:\.\d+)?)([NS])\s*[, /]?\s*(\d{5}(?:\d{2})?(?:\.\d+)?)([EW])(?![A-Z\d])')

def angle(raw, hemisphere, degrees):
    whole=raw.split('.')[0]
    if len(whole) not in (degrees+2,degrees+4):raise ValueError('coordinate format')
    d=int(raw[:degrees]); tail=raw[degrees:]
    if len(whole)==degrees+2:minutes=float(tail);seconds=0
    else:minutes=int(tail[:2]);seconds=float(tail[2:])
    if minutes>=60 or seconds>=60:raise ValueError('coordinate range')
    return (d+minutes/60+seconds/3600)*(-1 if hemisphere in 'SW' else 1)

def coord(match):
    a,b,c,d=match.groups()
    return position([angle(c,d,3),angle(a,b,2)])


@lru_cache(maxsize=1)
def _airport_index():
    """Offline, unique IATA/ICAO lookup. No browser or runtime network request."""
    path=ROOT/'config/airport-coordinates.json'
    if not path.exists():return {}
    data=json.loads(path.read_text())
    found={};ambiguous=set()
    for row in data.get('airports',[]):
        if not isinstance(row,list) or len(row)<4:continue
        iata,icao,lat,lon=row[:4]
        if not isinstance(lat,(int,float)) or not isinstance(lon,(int,float)):continue
        for code,kind in ((iata,'IATA'),(icao,'ICAO')):
            if not isinstance(code,str) or not re.fullmatch(r'[A-Z0-9]{3,4}',code):continue
            entry={'code':code,'kind':kind,'lat':float(lat),'lon':float(lon),
                   'country':row[4] if len(row)>4 else '',
                   'name':row[5] if len(row)>5 else ''}
            previous=found.get(code)
            if previous and (abs(previous['lat']-entry['lat'])>1e-7 or abs(previous['lon']-entry['lon'])>1e-7):
                ambiguous.add(code)
            elif not previous:found[code]=entry
    for code in ambiguous:found.pop(code,None)
    return found


def airport_reference(code):
    """Return a unique offline IATA/ICAO reference when code is explicit."""
    if not isinstance(code,str):return None
    return _airport_index().get(code.strip().upper())


def _coordinate_label(point):
    lon,lat=position([float(point[0]),float(point[1])])
    def component(value,width,pos,neg):
        hemi=pos if value>=0 else neg
        absolute=abs(value);degrees=int(absolute);minutes=(absolute-degrees)*60
        # PAIR accepts decimal minutes. Four decimals preserve airport coordinates
        # to roughly a tenth of a metre instead of rounding to whole seconds.
        return f'{degrees:0{width}d}{minutes:07.4f}{hemi}'
    return component(lat,2,'N','S')+component(lon,3,'E','W')


def _destination(center,bearing_deg,distance_m):
    """WGS-84-ish spherical forward point for an explicitly stated offset/arc."""
    earth=6371008.8
    lon1,lat1=map(math.radians,center)
    theta=math.radians(bearing_deg);delta=distance_m/earth
    lat2=math.asin(math.sin(lat1)*math.cos(delta)+math.cos(lat1)*math.sin(delta)*math.cos(theta))
    lon2=lon1+math.atan2(math.sin(theta)*math.sin(delta)*math.cos(lat1),
                         math.cos(delta)-math.sin(lat1)*math.sin(lat2))
    lon=(math.degrees(lon2)+540)%360-180
    return [lon,math.degrees(lat2)]


def _bearing(a,b):
    lon1,lat1=map(math.radians,a);lon2,lat2=map(math.radians,b);dlon=lon2-lon1
    y=math.sin(dlon)*math.cos(lat2)
    x=math.cos(lat1)*math.sin(lat2)-math.sin(lat1)*math.cos(lat2)*math.cos(dlon)
    return (math.degrees(math.atan2(y,x))+360)%360


def _distance_m(a,b):
    earth=6371008.8
    lon1,lat1=map(math.radians,a);lon2,lat2=map(math.radians,b)
    dlat=lat2-lat1;dlon=lon2-lon1
    h=math.sin(dlat/2)**2+math.cos(lat1)*math.cos(lat2)*math.sin(dlon/2)**2
    return 2*earth*math.asin(min(1,math.sqrt(max(0,h))))


def _expand_airport_references(text):
    """Expand only explicitly referenced IATA/ICAO codes; never geocode bare words."""
    index=_airport_index();used=[]
    # Several valid three-letter IATA identifiers are ordinary English/aviation
    # words. Never treat these as locations even after a weak preposition.
    stop_codes={'THE','AND','FOR','NOT','BUT','ARE','WAS','HAS','CAN','YOU','ALL','ANY',
                'ONE','TWO','SIX','TEN','AIR','ATC','IFR','VFR','FIR','DME','NDB','GPS',
                'ILS','RWY','TWY','FLY','LOW','HIGH','NEW','OLD','OFF','OUT','DAY','END',
                'SEE','USE','NIL','UTC','EST','GMT','YES','WHO','HOW','WHY','NOW','WAY',
                'TOP','TOO','GET','GOT','SET','PUT','RED','BUS','CAR','BOX','MAP','PDF'}
    bearings={'N':0,'NNE':22.5,'NE':45,'ENE':67.5,'E':90,'ESE':112.5,'SE':135,'SSE':157.5,
              'S':180,'SSW':202.5,'SW':225,'WSW':247.5,'W':270,'WNW':292.5,'NW':315,'NNW':337.5,
              'NORTH':0,'NORTHEAST':45,'EAST':90,'SOUTHEAST':135,'SOUTH':180,'SOUTHWEST':225,
              'WEST':270,'NORTHWEST':315}
    units={'NM':1852,'N M':1852,'KM':1000,'M':1,'METER':1,'METERS':1,'METRE':1,'METRES':1}
    offset=re.compile(r'\b(?P<distance>\d+(?:\.\d+)?)\s*(?P<unit>N\s*M|NM|KM|METERS?|METRES?|M)\s*(?P<bearing>NNE|NE|ENE|ESE|SE|SSE|SSW|SW|WSW|WNW|NW|NNW|N|E|S|W|NORTH|NORTHEAST|EAST|SOUTHEAST|SOUTH|SOUTHWEST|WEST|NORTHWEST)\s*(?:OF\s+)?(?P<code>[A-Z0-9]{3,4})\b')
    def shifted(match):
        code=match.group('code');airport=index.get(code)
        if not airport or code in stop_codes:return match.group(0)
        unit=re.sub(r'\s+',' ',match.group('unit'))
        distance=float(match.group('distance'))*units[unit]
        if not 0<distance<=2000000:return match.group(0)
        point=_destination([airport['lon'],airport['lat']],bearings[match.group('bearing')],distance)
        used.append({**airport,'context':'offset','bearing':match.group('bearing'),'distance':float(match.group('distance')),'unit':unit})
        return _coordinate_label(point)
    text=offset.sub(shifted,text)
    direct=re.compile(r'\b(?:AIRPORT|AERODROME|PSN|POSITION|LOCATION|AT|FROM|NEAR|TO)\s+(?P<code>[A-Z0-9]{3,4})\b')
    def located(match):
        code=match.group('code');airport=index.get(code)
        if not airport or code in stop_codes:return match.group(0)
        used.append({**airport,'context':'named reference'})
        return match.group(0)[:-len(code)]+_coordinate_label([airport['lon'],airport['lat']])
    text=direct.sub(located,text)
    # Resolve explicit circle centres such as "5 NM RADIUS OF LHR".
    radius_ref=re.compile(r'\b(?P<prefix>(?:RADIUS(?:\s+OF)?|CENTERED\s+ON|CENTRED\s+ON)\s+)(?P<code>[A-Z0-9]{3,4})\b')
    def circle_centre(match):
        code=match.group('code');airport=index.get(code)
        if not airport or code in stop_codes:return match.group(0)
        used.append({**airport,'context':'circle centre'})
        return match.group('prefix')+_coordinate_label([airport['lon'],airport['lat']])
    text=radius_ref.sub(circle_centre,text)
    # A radius explicitly centred on a named airport is an actual stated circle.
    within_radius=re.compile(r'\b(?:WITHIN|WI)\s+(?P<distance>\d+(?:\.\d+)?)\s*(?P<unit>NM|N\s*M|KM|METERS?|METRES?)\s+OF\s+(?P<code>[A-Z0-9]{3,4})\b')
    def within_centre(match):
        code=match.group('code');airport=index.get(code)
        if not airport or code in stop_codes:return match.group(0)
        unit=re.sub(r'\s+','',match.group('unit').upper())
        used.append({**airport,'context':'within radius centre'})
        return f"WITHIN {match.group('distance')}{unit} RADIUS OF {_coordinate_label([airport['lon'],airport['lat']])}"
    text=within_radius.sub(within_centre,text)
    # Keep each resolution once; the code and source are retained with the shape.
    unique={}
    for item in used:unique[(item['code'],item['context'],item.get('bearing'),item.get('distance'))]=item
    return text,list(unique.values())


ARC_COORD=r'(?:\d{4}(?:\d{2})?(?:\.\d+)?[NS]\s*[, /]?\s*\d{5}(?:\d{2})?(?:\.\d+)?[EW])'
ARC_CLAUSE=re.compile(
    r'\b(?:THE\s+)?LINE\s+CONNECTING\s+(?P<start>'+ARC_COORD+r')\s+TO\s+(?P<end>'+ARC_COORD+r')'
    r'\s+IS\s+THE\s+(?P<kind>MINOR|MAJOR)\s+ARC\s+WITH\s+A\s+RADIUS\s+OF\s+'
    r'(?P<radius>\d+(?:\.\d+)?)\s*(?P<unit>NM|N\s*M|KM|METERS?|METRES?)\s+(?:FM|FROM)\s+(?P<center>'+ARC_COORD+r')'
    r'|'
    r'\bARC\s+FROM\s+(?P<start2>'+ARC_COORD+r')\s+TO\s+(?P<end2>'+ARC_COORD+r')\s+'
    r'(?P<kind2>MINOR|MAJOR)\s+ARC\s+(?:OF\s+)?(?P<radius2>\d+(?:\.\d+)?)\s*(?P<unit2>NM|N\s*M|KM|METERS?|METRES?)'
    r'\s+(?:RADIUS\s+)?(?:CENTERED|CENTRED)\s+(?:AT|ON)\s+(?P<center2>'+ARC_COORD+r')',
    re.I)


def _one_point(value):
    matches=list(PAIR.finditer(value))
    if len(matches)!=1:raise ValueError('arc coordinate must be one explicit point')
    return coord(matches[0])


def _explicit_arc_polygon(text,matches,clauses):
    """Build a polygon only when every stated circular arc has an explicit centre/radius and matches a listed edge."""
    try:
        first=clauses[0].start()
        boundary=[m for m in matches if m.start()<first]
        if len(boundary)<3:raise ValueError('円弧より前に区域頂点が3点以上ありません')
        pieces=[text[a.end():b.start()] for a,b in zip(boundary,boundary[1:])]
        if any(not re.fullmatch(r'\s*(?:-|TO|,|AND)\s*',part) for part in pieces):
            raise ValueError('円弧より前の座標列が連続した境界として読めません')
        ring=[coord(m) for m in boundary]
        explicitly_bounded=bool(re.search(r'\b(?:AREA|ZONE|BOUND(?:ED)? BY|LATERAL LIMIT)\b|区域|範囲',text[:boundary[0].start()]))
        if ring[0]!=ring[-1]:
            if not explicitly_bounded:raise ValueError('閉じた区域を示す原文がありません')
            ring.append(ring[0])
        if len(set(map(tuple,ring[:-1])))<3:raise ValueError('区域頂点が不足しています')
        specs=[]
        covered=[]
        for clause in clauses:
            start_text=clause.group('start') or clause.group('start2')
            end_text=clause.group('end') or clause.group('end2')
            centre_text=clause.group('center') or clause.group('center2')
            kind=(clause.group('kind') or clause.group('kind2')).upper()
            radius=float(clause.group('radius') or clause.group('radius2'))
            unit=re.sub(r'\s+','',(clause.group('unit') or clause.group('unit2')).upper())
            metres=radius*({'NM':1852,'KM':1000,'M':1,'METERS':1,'METRES':1}[unit])
            start=_one_point(start_text);end=_one_point(end_text);centre=_one_point(centre_text)
            if not 0<metres<=2000000:raise ValueError('円弧半径が許容範囲外です')
            tolerance=max(100,min(750,metres*0.015))
            if abs(_distance_m(centre,start)-metres)>tolerance or abs(_distance_m(centre,end)-metres)>tolerance:
                raise ValueError('円弧端点と指定中心・半径が一致しません')
            start_bearing=_bearing(centre,start);end_bearing=_bearing(centre,end)
            delta=(end_bearing-start_bearing+180)%360-180
            if abs(abs(delta)-180)<1e-6 or abs(delta)<1e-6:raise ValueError('円弧の向きを一意に決められません')
            if kind=='MAJOR':delta=delta-360 if delta>0 else delta+360
            segments=max(2,min(1440,math.ceil(abs(delta)/0.5)))
            path=[start]
            for i in range(1,segments):
                path.append(_destination(centre,start_bearing+delta*i/segments,metres))
            path.append(end)
            edge=None
            for i,(a,b) in enumerate(zip(ring,ring[1:])):
                if _distance_m(a,start)<30 and _distance_m(b,end)<30:
                    edge=(i,False);break
                if _distance_m(a,end)<30 and _distance_m(b,start)<30:
                    edge=(i,True);break
            if edge is None:raise ValueError('円弧の端点が区域境界の隣接2頂点に一致しません')
            if any(i==edge[0] for i,_ in specs):raise ValueError('同じ境界辺に複数の円弧が指定されています')
            specs.append((edge[0],edge[1],path,kind,radius,unit,centre))
            covered.append(clause.span())
        tail=[m for m in matches if m.start()>=first]
        if any(not any(a<=m.start() and m.end()<=b for a,b in covered) for m in tail):
            raise ValueError('円弧指定以外の追加座標が続くため境界を確定できません')
        by_edge={i:(reverse,path,kind,radius,unit,centre) for i,reverse,path,kind,radius,unit,centre in specs}
        expanded=[]
        for i,point in enumerate(ring[:-1]):
            expanded.append(point)
            if i in by_edge:
                reverse,path,kind,radius,unit,centre=by_edge[i]
                sequence=list(reversed(path)) if reverse else path
                expanded.extend(sequence[1:-1])
        expanded.append(ring[-1])
        polygon=polygon_geometry({'type':'Polygon','coordinates':[expanded]})
        details=[]
        for _,_,_,kind,radius,unit,centre in specs:
            details.append(f'{kind} ARC {radius:g}{unit} RADIUS FROM {_coordinate_label(centre)}')
        return {'geometry':polygon,'accuracy':'text-arc-boundary',
                'geometryNote':'原文で中心点・半径が指定された円弧を0.5度間隔で多角形近似：'+' / '.join(details)},None
    except (ValueError,KeyError,TypeError,OverflowError) as exc:
        return None,'円弧境界を安全に再現できません：'+str(exc)


def circle_metres(c):
    return {'center':c['center'],'radius_m':c['radius']*{'NM':1852,'KM':1000,'M':1}[c['unit']]}

def combine_polygons(results):
    """Keep separate source-order polygons, traces, arc provenance and explicit circles."""
    polygons=[];lines=[];circles=[];extra=[];notes=[];geometry_notes=[];airport_refs=[];accuracies=[]
    for i,(shape,warning) in enumerate(results,1):
        if shape and 'geometry' in shape:
            g=shape['geometry']
            if g['type'] in ('Polygon','MultiPolygon'):polygons.extend([g['coordinates']] if g['type']=='Polygon' else g['coordinates'])
        if shape:
            lines.extend(shape.get('referenceLines',[]));extra.extend(shape.get('additionalCircles',[]))
            if 'circle' in shape:circles.append(shape['circle'])
            if shape.get('geometryNote'):geometry_notes.append(shape['geometryNote'])
            if shape.get('airportReferences'):airport_refs.extend(shape['airportReferences'])
            if shape.get('accuracy'):accuracies.append(shape['accuracy'])
        if warning:notes.append(f'区域{i}: {warning}')
    if polygons:result={'geometry':{'type':'MultiPolygon','coordinates':polygons}};extra=[circle_metres(c) for c in circles]+extra
    elif circles:result={'circle':circles[0]};extra=[circle_metres(c) for c in circles[1:]]+extra
    elif lines:result={'geometry':{'type':'MultiPoint','coordinates':[list(p) for p in dict.fromkeys(tuple(p) for line in lines for p in line)]}}
    else:return None,' / '.join(notes) or '多角形を確定できません。'
    if lines:result['referenceLines']=lines
    if extra:result['additionalCircles']=extra
    if 'text-arc-boundary' in accuracies:result['accuracy']='text-arc-boundary'
    if geometry_notes:result['geometryNote']=' / '.join(dict.fromkeys(geometry_notes))
    if airport_refs:
        unique={(p['code'],p.get('context'),p.get('bearing'),p.get('distance')):p for p in airport_refs}
        result['airportReferences']=list(unique.values())
    return result,(' / '.join(notes) or None)

def extract(value, bounded_chain=False):
    text=re.sub(r'\s+',' ',str(value).upper()).translate(str.maketrans({'–':'-','—':'-','−':'-'})).replace('、',',').replace('，',',').replace('；',';')
    # Restrict interpretation to E) when a full ICAO message is supplied.
    section=re.search(r'(?:^|\s)E\)\s*',text)
    if section and (section.start()==0 or re.search(r'\bNOTAM[NRC]\b|\bQ\)',text[:section.start()])):
        text=re.split(r'\s+F\)\s*(?!\d{4,6}(?:\.\d+)?[NS])',text[section.end():],maxsplit=1)[0]
    # Normalize explicit hemisphere-qualified degrees/minutes/seconds only.
    def packed(m):
        d,mi,se,h=m.groups();width=2 if h in 'NS' else 3
        return d.zfill(width)+mi.zfill(2)+(se.zfill(2) if se else '')+h
    text=re.sub(r"(?<![\d.])(\d{1,3})[°:\- ](\d{2}(?:\.\d+)?)(?:[':\- ](\d{2}(?:\.\d+)?))?[\"' ]*([NSEW])\b",packed,text)
    text=re.sub(r'\b([NS])\s*(\d{4}(?:\d{2})?(?:\.\d+)?)\s*([EW])\s*(\d{5}(?:\d{2})?(?:\.\d+)?)\b',lambda m:m[2]+m[1]+' '+m[4]+m[3],text)
    text,airport_refs=_expand_airport_references(text)
    text=re.sub(r'\((?:APRX\s+)?\d+(?:\.\d+)?\s*(?:NM|KM)\s+[^()]*\)', lambda m:m[0] if PAIR.search(m[0]) or 'RADIUS' in m[0] else '', text)
    def attach(shape):
        if not shape:return shape
        if airport_refs:
            shape['airportReferences']=airport_refs
            note='空港コードをオフライン参照表から座標化：'+', '.join(f"{p['code']}（{p['kind']}）" for p in airport_refs)
            shape['geometryNote']=' / '.join(x for x in (shape.get('geometryNote'),note) if x)
        return shape
    # Independent repeated definitions include FAA's 'WI AN AREA DEFINED AS'.
    definitions=re.split(r'\b(?:WI\s+AN\s+)?AREA\s+DEFINED\s+AS\b',text)
    if len(definitions)>2 and not PAIR.search(definitions[0]):
        return combine_polygons([extract('AREA DEFINED AS '+part) for part in definitions[1:]])
    circle_parts=re.split(r'\s+AND\s+',text)
    if len(circle_parts)>1 and all(re.search(r'\bRADIUS\b',part) and PAIR.search(part) for part in circle_parts):
        return combine_polygons([extract(part) for part in circle_parts])
    # Numbered AIRSPACE boundaries and lettered maritime areas are separate polygons.
    parts=re.split(r'\(\d+\)\s*AIRSPACE\s*:',text)
    if len(parts)>2:
        shapes=[extract(b.split('RMK:',1)[0]) for b in parts[1:]]
        return combine_polygons(shapes)
    if re.search(r'\bAREAS? BOUND(?:ED)? BY\s*:',text):
        parts=re.split(r'\b[A-Z]\.\s*(?=\d{4,6}(?:\.\d+)?[NS])',text)
        if len(parts)>2:
            shapes=[extract('AREA BOUNDED BY '+b) for b in parts[1:]]
            return combine_polygons(shapes)
    # Separate repeated explicitly bounded areas, even when schedules precede each.
    parts=re.split(r'\b(?:AREA\s+)?BOUND(?:ED)? BY\b',text)
    if len(parts)>2 and not PAIR.search(parts[0]):
        shapes=[extract('AREA BOUNDED BY '+b) for b in parts[1:]]
        return combine_polygons(shapes)
    # Explicit AREA 1/AREA 2 chains stay separate. Never bridge disjoint zones.
    blocks=re.split(r'\b(?:AREA|ZONE)\s+[A-Z0-9]+\s*(?:[:.)]\s*|(?=\d{4,6}(?:\.\d+)?[NS]))',text)
    if len(blocks)>2:
        shapes=[extract('AREA BOUNDED BY '+b) for b in blocks[1:]]
        return combine_polygons(shapes)
    matches=list(PAIR.finditer(text))
    if not matches:
        return None,('航空コード参照は見つかりましたが、座標列として解釈できません。' if airport_refs else None)
    try:points=[coord(m) for m in matches]
    except ValueError:return None,'本文の座標形式・値を解釈できません。'
    arc_clauses=list(ARC_CLAUSE.finditer(text))
    if arc_clauses:
        shape,warning=_explicit_arc_polygon(text,matches,arc_clauses)
        return attach(shape),warning
    geometry_text=re.sub(r'\(APRX\s+[^()]*\)', '', text[:matches[-1].end()])
    complex_path=re.search(r'\b(ARC|SECTOR|FAN[ -]?SHAPED|SEMICIRCLE|SEMI[ -]CIRCLE|CLOCKWISE|ANTICLOCKWISE|COUNTERCLOCKWISE|BORDER|COASTLINE|ALONG|EXCLUDING|EXCEPT)\b|\b\d{1,3}\s*(?:DEG|DEGREES)\b',geometry_text)
    if complex_path:return None,'円弧・沿岸・除外区域等を含む本文は自動で境界を確定しません。'
    # Explicit hyphen-connected vertices define separate straight-line areas.
    # Never bridge prose, dates, labels, or separate chains; routes are not areas.
    if not re.search(r'\b(?:ROUTE|TRACK|CORRIDOR|CENTERLINE|CENTRELINE)\b',text):
        chains=[];chain=[matches[0]]
        for a,b in zip(matches,matches[1:]):
            if re.fullmatch(r'\s*-\s*',text[a.end():b.start()]):chain.append(b)
            else:
                chains.append(chain);chain=[b]
        chains.append(chain)
        if not bounded_chain and any(len(c)>=3 for c in chains):
            results=[]
            for c in chains:
                # A trailing hyphen signals an incomplete continuation; don't invent a closing edge.
                incomplete=bool(re.match(r'\s*-',text[c[-1].end():]))
                shape,warning=(None,'末尾が途中で切れた座標列です。') if incomplete else extract('AREA BOUNDED BY '+ ' TO '.join(m.group() for m in c), bounded_chain=True)
                if not shape and len(c)>=2:
                    shape={'referenceLines':[[coord(m) for m in c]]}
                    warning=(warning or '境界未確定')+' 記載順の座標線のみ表示（塗りつぶしなし）。'
                results.append((shape,warning))
            merged,warning=combine_polygons(results)
            if merged:
                if merged.get('geometry',{}).get('type')=='MultiPolygon' and len(merged['geometry']['coordinates'])==1:
                    merged['geometry']={'type':'Polygon','coordinates':merged['geometry']['coordinates'][0]}
                return attach(merged),warning
    # One unambiguous centre and one radius with an explicit unit.
    radius=re.search(r'\b(?:WI|WITHIN)\s+(\d+(?:\.\d+)?)\s*(NM|N M|KM|METERS?|M)\s+(?:RADIUS\s+)?(?:OF|CENT(?:ER|RE)(?:D)?\s+(?:ON|AT))\s*',text)
    if not radius:radius=re.search(r'\b(?:RADIUS\s+(?:OF\s+)?)(\d+(?:\.\d+)?)\s*(NM|N M|KM|METERS?|M)\b',text)
    if not radius:radius=re.search(r'\b(\d+(?:\.\d+)?)\s*(NM|N M|KM|METERS?|M)\s+RADIUS\s+(?:OF|CENT(?:ER|RE)(?:D)?\s+(?:ON|AT))',text)
    if not radius:radius=re.search(r'\bRADIUS(?:\s+OF)?\s*[:=]?\s*(\d+(?:\.\d+)?)\s*(NM|N M|KM|METERS?|M)\b',text)
    if radius and len(points)>1 and re.search(r'\b(?:EACH|FOLLOWING (?:POINTS|POSITIONS|LOCATIONS)|CENTRES|CENTERS)\b',text):
        unit=radius[2].replace(' ','');unit='M' if unit.startswith('METER') else unit
        if 0<float(radius[1])*{'NM':1852,'KM':1000,'M':1}[unit]<=2000000:
            circles=[{'circle':{'center':point,'radius':float(radius[1]),'unit':unit}} for point in points]
            return combine_polygons([(c,None) for c in circles])
    if radius and len(points)==1 and 0<float(radius[1]):
        unit=radius[2].replace(' ','');unit='M' if unit.startswith('METER') else unit
        if float(radius[1])*{'NM':1852,'KM':1000,'M':1}[unit]<=2000000:return attach({'circle':{'center':points[0],'radius':float(radius[1]),'unit':unit}}),None
    # Only a stated, straight-line boundary with a contiguous coordinate chain.
    bounded=re.search(r'\b(?:BOUNDED BY|BOUND BY|BOUNDARY DEFINED BY|AREA DEFINED BY|AREA DEFINED AS|AREA FORMED BY|WI AREA|WITHIN AREA|ENCLOSED BY|ENCLOSED WITHIN|DELIMITED BY|JOINING THE POINTS|JOINING THE FOLLOWING POINTS|CONNECTED BY STRAIGHT LINES|POINTS CONNECTED IN ORDER|RECTANGULAR AREA|FOUR POINTS|4 POINTS|FOUR CORNERS|4 CORNERS|FOLLOWING COORDINATES|FLW COORDS?|LATERAL LIMIT AREA FORMED BY THE UNION OF THE (?:FLW|FOLLOWING) POINTS)\b|四点連線|四点を結ぶ|四点で囲まれる|四角形で囲まれる|四点を順に結ぶ',text)
    if bounded and len(points)>=3:
        # Preserve the coordinate order exactly as published. Accept only explicit
        # point-to-point separators; never bridge dates, prose, bearings or arcs.
        separator=r'[\s,;:/\-]*(?:(?:TO|AND|PSN|THEN|FOLLOWED BY|JOINED TO|CONNECTED TO|POSITION|POINT|COORDINATE)\s*)*(?:[A-Z]\s*\)\s*)?'
        if any(not re.fullmatch(separator,text[a.end():b.start()]) for a,b in zip(matches,matches[1:])):
            return None,'複数の区域または接続が不明な座標列です。'
        if re.search(r'\b(?:RECTANGULAR AREA|FOUR POINTS|4 POINTS|FOUR CORNERS|4 CORNERS)\b|四点|四角形',text) and len(points)!=4 and points[-1]!=points[0]:
            return None,'四角形の原文に4地点を特定できません。'
        if points[-1]!=points[0]:points.append(points[0])
        try:
            g=polygon_geometry({'type':'Polygon','coordinates':[points]})
            if abs(sum(a[0]*b[1]-b[0]*a[1] for a,b in zip(points,points[1:])))<1e-12:raise ValueError('zero area')
            # Reject self-crossings instead of creating a misleading boundary.
            def cross(a,b,c):return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])
            edges=list(zip(points,points[1:]))
            for i,(a,b) in enumerate(edges):
                for j,(c,d) in enumerate(edges):
                    if j<=i+1 or (i==0 and j==len(edges)-1):continue
                    if cross(a,b,c)*cross(a,b,d)<0 and cross(c,d,a)*cross(c,d,b)<0:raise ValueError('crossing')
            return attach({'geometry':g}),None
        except ValueError:return attach({'geometry':{'type':'MultiPoint','coordinates':points},'referenceLines':[points]}),'原文の座標を記載順に結線（交差を含むため塗りつぶしなし）。'
    if airport_refs:
        unique_points=list(dict.fromkeys(tuple(p) for p in points))
        return attach({'geometry':{'type':'MultiPoint','coordinates':[list(p) for p in unique_points]},
                       'accuracy':'reference-point'}),'空港コード由来の参照点です。危険区域の境界・半径は示していません。'
    return None,'本文に座標はありますが、境界・半径を一意に確定できません。'


def reference_points(value):
    """Only reported coordinates; no boundary or radius is inferred."""
    text=re.sub(r'\s+',' ',str(value).upper()).translate(str.maketrans({'–':'-','—':'-','−':'-'})).replace('、',',').replace('，',',').replace('；',';')
    # Restrict interpretation to E) when a full ICAO message is supplied.
    section=re.search(r'(?:^|\s)E\)\s*',text)
    if section and (section.start()==0 or re.search(r'\bNOTAM[NRC]\b|\bQ\)',text[:section.start()])):
        text=re.split(r'\s+F\)\s*(?!\d{4,6}(?:\.\d+)?[NS])',text[section.end():],maxsplit=1)[0]
    # Normalize explicit hemisphere-qualified degrees/minutes/seconds only.
    def packed(m):
        d,mi,se,h=m.groups();width=2 if h in 'NS' else 3
        return d.zfill(width)+mi.zfill(2)+(se.zfill(2) if se else '')+h
    text=re.sub(r"(?<![\d.])(\d{1,3})[°:\- ](\d{2}(?:\.\d+)?)(?:[':\- ](\d{2}(?:\.\d+)?))?[\"' ]*([NSEW])\b",packed,text)
    text=re.sub(r'\b([NS])\s*(\d{4}(?:\d{2})?(?:\.\d+)?)\s*([EW])\s*(\d{5}(?:\d{2})?(?:\.\d+)?)\b',lambda m:m[2]+m[1]+' '+m[4]+m[3],text)
    text,_=_expand_airport_references(text)
    points=[]
    for m in PAIR.finditer(text):
        try:
            p=coord(m)
            if p not in points:points.append(p)
        except ValueError:continue
    return points



def refresh_shapes(feed, parser=extract):
    """Reparse cached official messages without changing source freshness or making HTTP calls."""
    changed=False;features=list(feed.get('features',[]));pending=[]
    for props in feed.get('unplotted',[]):
        pending.append({'type':'Feature','id':props.get('featureId') or props['id'],'geometry':None,'properties':props})
    remaining=[]
    for feature in features+pending:
        p=feature['properties'];shape,warning=parser(p.get('originalText') or p.get('text',''))
        if not shape:
            if feature['geometry'] is None:remaining.append(p)
            continue
        before=(feature['geometry'],dict(p))
        if 'circle' in shape:
            c=shape['circle'];feature['geometry']={'type':'Point','coordinates':c['center']};p['radius_m']=circle_metres(c)['radius_m'];p['accuracy']='text-circle'
        elif 'geometry' in shape:
            feature['geometry']=shape['geometry'];p.pop('radius_m',None);p['accuracy']=shape.get('accuracy') or ('text-trace' if shape['geometry']['type']=='MultiPoint' else 'text-boundary')
        else:
            if feature['geometry'] is None:remaining.append(p)
            continue
        for key in ('unplottedReason','geometryNote','textGeometryWarning','referenceLines','additionalCircles','airportReferences'):p.pop(key,None)
        for key in ('referenceLines','additionalCircles','airportReferences'):
            if shape.get(key):p[key]=shape[key]
        if shape.get('geometryNote'):p['geometryNote']=shape['geometryNote']
        if shape.get('accuracy'):p['accuracy']=shape['accuracy']
        if warning:p['textGeometryWarning']=warning
        if before!=(feature['geometry'],p):changed=True
        if feature not in features:features.append(feature);changed=True
    if changed:
        feed['features']=features;feed['unplotted']=remaining
        feed['metadata'].update(plotted=len(features),unplotted=len(remaining),retained=len(features)+len(remaining))
    return changed
