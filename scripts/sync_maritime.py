"""Official NGA active navigational warnings, independent of FAA limits.
Five bounded requests per 30 minutes; failed fetch retains the last valid snapshot.
NGA's supplied areas are not a guarantee of global NAVAREA coverage.
"""
import json,re
from pathlib import Path
from urllib.request import Request,build_opener
from update_airspace import ROOT,NoRedirect,write_json,utcnow,date
from hazard_rules import classify,altitude
from maritime_time import times
from notam_text import reference_points,extract,refresh_shapes
URL='https://msi.nga.mil/api/publications/smaps'
# China MSA has a separate hourly, bounded public-page collector.
AREAS=('4','12','A','P','C')
VERSION='smaps-v1'
SOURCE='NGA Maritime Safety Information — Navigational Warnings'

def build(payload,stamp):
    rows=payload.get('smaps') if isinstance(payload,dict) else None
    if not isinstance(rows,list):raise ValueError('schema')
    features=[];unplotted=[];ids=set()
    for r in rows:
        if not isinstance(r,dict) or not all(k in r for k in ('msgText','msgSqncNumber','msgType','status')):raise ValueError('row schema')
        if r['status']!='INFORCE' or r.get('cancelledOn'):continue
        text=r['msgText'].replace('\\n','\n');reasons=classify(text)
        if not reasons:continue
        year=re.search(r'\b(20\d{2})\b',r.get('createdOn') or '')
        if not year:raise ValueError('missing issue year')
        ident='NGA:'+str(r['msgType'])+':'+year[1]+':'+str(r['msgSqncNumber'])
        if ident in ids:continue
        ids.add(ident);shape,warning=extract(text);geometry=None
        props=dict(id=ident,country='ZZ',countryBasis='航行警報海域・国への帰属は未判定',layer='NAVWARN',type='Danger',name=str(r['msgType'])+' '+str(r['msgSqncNumber'])+'/'+year[1],source=SOURCE,sourceURL='https://msi.nga.mil/NavWarnings',authority='NGA',navArea=r.get('navArea'),series=r['msgType'],text=text,originalText=text,issued=r.get('createdOn'),validFrom=None,validTo=None,timeStatus='source-active-schedule-unparsed',schedule='公式フィードの有効警報。個別の実施日時・取消は原文を確認',criticalReasons=reasons,altitude=altitude(''),fetchedAt=stamp)
        props.update(times(text,props.get('issued')))
        if props.get('validTo') and date(props['validTo'])<=date(stamp):continue
        if shape and 'geometry' in shape:geometry=shape['geometry'];props['accuracy']='text-trace' if shape['geometry']['type']=='MultiPoint' else 'text-boundary'
        elif shape and 'circle' in shape:
            c=shape['circle'];geometry={'type':'Point','coordinates':c['center']};props.update(accuracy='text-circle',radius_m=c['radius']*{'NM':1852,'KM':1000,'M':1}[c['unit']])
        if geometry is None:
            points=reference_points(text)
            if points:geometry={'type':'MultiPoint','coordinates':points};props.update(accuracy='reference-point',geometryNote='本文の参照座標のみ。境界・半径は未確定。')
        if shape and shape.get('additionalCircles'):props['additionalCircles']=shape['additionalCircles']
        if shape and shape.get('referenceLines'):props['referenceLines']=shape['referenceLines']
        if warning:props['textGeometryWarning']=warning
        if geometry:features.append(dict(type='Feature',id=ident,geometry=geometry,properties=props))
        else:unplotted.append(dict(props,featureId=ident,unplottedReason=warning or '本文から境界を確定できません'))
    return dict(type='FeatureCollection',features=features,unplotted=unplotted,metadata=dict(status='ok',parserVersion=VERSION,source=SOURCE,sourceURL=URL,lastAttempt=stamp,lastSuccess=stamp,received=len(rows),retained=len(features)+len(unplotted),series=list(AREAS),coverage='NGA現行5系列（NAVAREA IV/XII、HYDROLANT/HYDROPAC/HYDROARC）。全21 NAVAREAの完全収録ではありません。'))

def sync(path):
    path=Path(path);stamp=utcnow();old=json.loads(path.read_text()) if path.exists() else None
    if old and refresh_shapes(old):write_json(path,old)
    if old and old['metadata'].get('parserVersion')==VERSION and old['metadata'].get('lastAttempt') and (date(stamp)-date(old['metadata']['lastAttempt'])).total_seconds()<1800:return 0
    try:
        rows=[]
        for area in AREAS:
            req=Request(URL+'?navArea='+area+'&status=active&category=14&output=json',headers={'Accept':'application/json','User-Agent':'ALTA-SYSTEM-Research/2.0'})
            with build_opener(NoRedirect()).open(req,timeout=60) as r:
                raw=r.read(20_000_001)
                if len(raw)>20_000_000:raise ValueError('size')
            payload=json.loads(raw)
            if not isinstance(payload.get('smaps'),list):raise ValueError('schema')
            rows.extend(payload['smaps'])
        result=build({'smaps':rows},stamp);write_json(path,result)
        print('NAVWARN_PUBLISHED='+str(result['metadata']['retained']));return 0
    except Exception as e:
        old=old or dict(type='FeatureCollection',features=[],unplotted=[],metadata={})
        old['metadata'].update(status='error',lastAttempt=stamp,error='公式航行警報の取得・検証に失敗。前回の成功分を保持。',errorCode=('http_'+str(e.code)) if hasattr(e,'code') else type(e).__name__,source=SOURCE,sourceURL=URL)
        write_json(path,old);print('NAVWARN_FAILED');return 1
def combine(paths,output):
    feeds=[json.loads(Path(p).read_text()) for p in paths]
    metadata=[f['metadata'] for f in feeds]
    features=[f for feed in feeds for f in feed['features']]
    unplotted=[p for feed in feeds for p in feed['unplotted']]
    ok=all(m.get('status')=='ok' for m in metadata)
    stamps=[m.get('lastSuccess') for m in metadata if m.get('lastSuccess')]
    official=next((f['metadata'] for f in feeds if f['metadata'].get('parserVersion')=='official-updates-v1'),{})
    meta=dict(status='ok' if ok else 'error',source='Official maritime warnings + government / defence alerts: NGA + JCG + Pakistan NHO + India NHO + China MSA + official RSS/API',sources=metadata,lastAttempt=utcnow(),lastSuccess=min(stamps) if len(stamps)==len(feeds) else None,received=sum(m.get('received',0) for m in metadata),retained=len(features)+len(unplotted),plotted=len(features),unplotted=len(unplotted),officialPortals=official.get('portals',[]),officialFeedSources=official.get('sources',[]),coverage='NGA、JCG、Pakistan NAVAREA IX、India NAVAREA VIII、China MSAと、検証済み公式RSS・APIの取得成功分。各ソースの状態を参照。全世界網羅ではありません。')
    if not ok:meta['error']='海域の一部ソースで取得失敗。各ソースの最終成功分を表示。'
    write_json(Path(output),dict(type='FeatureCollection',features=features,unplotted=unplotted,metadata=meta))

if __name__=='__main__':
    from sync_jcg import sync as sync_jcg
    from sync_navarea9 import sync as sync_navarea9
    from sync_navarea8 import sync as sync_navarea8
    from sync_china_msa import sync as sync_china_msa
    from sync_official import sync as sync_official
    folder=ROOT/'web/maritime'
    result=sync(folder/'nga.json')
    result+=sync_jcg('NAVAREA11',folder/'jcg_navarea11.json')
    result+=sync_jcg('JAPANNW',folder/'jcg_japannw.json')
    result+=sync_jcg('NAVTEX',folder/'jcg_navtex.json')
    result+=sync_navarea9(folder/'pk_navarea9.json')
    result+=sync_navarea8(folder/'in_navarea8.json')
    result+=sync_china_msa(folder/'china_msa.json')
    result+=sync_official(ROOT/'state/official_updates.json',folder/'official_updates.json')
    combine([folder/'nga.json',folder/'jcg_navarea11.json',folder/'jcg_japannw.json',folder/'jcg_navtex.json',folder/'pk_navarea9.json',folder/'in_navarea8.json',folder/'china_msa.json',folder/'official_updates.json'],folder/'index.json')
    Path('/tmp/maritime-errors').write_text(str(result))
