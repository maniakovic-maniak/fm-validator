#!/usr/bin/env python3
"""build_client_report.py — fill the signed-off client template from the internal report's
outcomes, computing every Executive Summary + table value in Python (no formula recalc needed),
then flatten all formulas to static values so the file opens identically in any spreadsheet app.

Usage: python3 build_client_report.py <internal_report.xlsx> <template.xlsx> <output.xlsx>
Reads the internal _PROCESSED.xlsx (Issue Log is required; Remediation, Reasonableness Review,
Formula Inventory and Sheet Dependency are used when present and degrade gracefully if absent)."""
import sys, openpyxl
from openpyxl.worksheet.formula import ArrayFormula
if len(sys.argv) < 4:
    sys.stderr.write("usage: build_client_report.py <internal.xlsx> <template.xlsx> <output.xlsx>\n")
    sys.exit(2)
INTERNAL, TEMPLATE, OUT = sys.argv[1], sys.argv[2], sys.argv[3]

wi = openpyxl.load_workbook(INTERNAL, data_only=True)
if 'Issue Log' not in wi.sheetnames:
    sys.stderr.write("build_client_report: internal report has no 'Issue Log' tab; cannot build client report\n")
    sys.exit(3)
il = wi['Issue Log']
H={}
for c in range(1, il.max_column+1):
    v=il.cell(4,c).value
    if v: H[str(v).replace('\n',' ').strip()]=c
def g(r,name):
    c=H.get(name); v=il.cell(r,c).value if c else None
    return '' if v is None else str(v).strip()
findings=[]
for r in range(5, il.max_row+1):
    fid=g(r,'ID')
    if not fid or fid=='ID': continue
    findings.append(dict(id=fid, priority=g(r,'Priority'), status=g(r,'Status'), area=g(r,'Area'),
        sheet=g(r,'Sheet'), cell=g(r,'Cell'), finding=g(r,'Finding'), impact=g(r,'Model Impact'),
        fix=g(r,'Required Fix'), issue_type=g(r,'Issue Type'), workstream=g(r,'Workstream'),
        what_wrong=g(r,'What is wrong'), why=g(r,'Why it matters'), output_aff=g(r,'Output affected'),
        koi=g(r,'Key Output Impact'), fscore=g(r,'F-Score'), confidence=g(r,'Confidence'),
        root_cause=g(r,'Root Cause'), master=g(r,'Master Finding'), occ=g(r,'Occurrences'),
        inv_block=g(r,'Investment Blocker'), escalation=g(r,'Escalation Flag')))

# Remediation: authoritative open-finding root-cause group + whether open (optional tab)
rem_group={}; open_ids=set()
try:
    if 'Remediation' in wi.sheetnames:
        for row in list(wi['Remediation'].iter_rows(values_only=True))[5:]:
            fid=row[2] if len(row)>2 else None
            if not fid: continue
            fid=str(fid).strip(); open_ids.add(fid)
            rem_group[fid]=str(row[12]).strip() if len(row)>12 and row[12] else ''
except Exception as _e:
    sys.stderr.write(f"build_client_report: Remediation parse skipped ({_e})\n")
# Reasonableness key output values (optional tab)
kov={}
try:
    if 'Reasonableness Review' in wi.sheetnames:
        for row in wi['Reasonableness Review'].iter_rows(values_only=True):
            if row and len(row)>2 and isinstance(row[1],str):
                kov[row[1].strip()]=row[2]
except Exception as _e:
    sys.stderr.write(f"build_client_report: Reasonableness parse skipped ({_e})\n")

# Sheet-name-keyword routing: for findings the discipline rules don't place in a business
# area, route by the sheet's business domain; core statements / workbook-wide stay integrity.
SHEET_ROUTES=[
    ('Debt & covenants', ['DEBT','DSCR','COVENANT','LOAN','GEARING','SENIOR','FACILITY']),
    ('Tax / GST', ['GST','TAX','SETTLEMENT']),
    ('Valuation', ['VALUATION','SENSITIVIT','LAND REVAL','TERMINAL','EXIT VALUE']),
    ('Investor returns', ['INVESTOR','IRR','DISTRIBUTION','WATERFALL','OWNERSHP','RETURN']),
    ('Revenue & operations', ['REVENUE','LEASE','HOTEL','OPERATING','RENT','OCCUPANC','PROFIT & LOSS']),
    ('Funding', ['FUNDING','SOURCES','USES','CAPEX','COST TO COMPLETE','PROJECT CASH FLOW','DRAWDOWN']),
]
def sheet_area(sheet):
    s=(sheet or '').upper()
    for area,kws in SHEET_ROUTES:
        if any(k in s for k in kws): return area
    return None
def decision_area(f):
    a,w,t=f['area'],f['workstream'],f['issue_type']
    def has(*v): return a in v or w in v or t in v
    # A specific business signal from EITHER the area or the workstream wins first,
    # so a finding tagged with a generic area (e.g. ProjectFinance) is placed by what
    # it is actually about (its workstream) rather than dumped wholesale into Funding.
    # This stops a governance-heavy, non-property model collapsing most findings into
    # one area; it stays deterministic and model-agnostic (no per-model-type taxonomy).
    if has('Tax'): return 'Tax / GST'
    if has('Debt') or a=='Stress': return 'Debt & covenants'
    if has('Valuation'): return 'Valuation'
    if has('Equity'): return 'Investor returns'
    if has('Capex'): return 'Funding'
    if has('Revenue','Opex'): return 'Revenue & operations'
    # Governance / documentation / structure / integration / linkage are model-integrity
    # concerns, not a business-output area — this is where the bulk of a governance-heavy
    # model (e.g. a regulated utility) correctly lands rather than inflating Funding.
    if has('Governance','Documentation','Structure','Integration','Linkage','Reasonableness'):
        return 'Model integrity'
    if a=='Outputs': return 'Revenue & operations'
    # generic funding/inputs with no business signal: route by sheet, else Funding
    if a in ('ProjectFinance','Inputs'): return sheet_area(f['sheet']) or 'Funding'
    return sheet_area(f['sheet']) or 'Model integrity'
def reliance_blocker(f):
    # Deterministic pipeline flag (Mik, 8 Dec): an escalated issue that undermines a key output.
    return f['escalation']=='Yes' and f['koi']=='Yes'
def review_tier(f):
    if f['rb']: return 'Reliance blocker'
    if f['priority'] in ('Critical Query','P1'): return 'Significant'
    if f['priority']=='P2': return 'Review item'
    return 'Informational'
TIER_RANK={'Reliance blocker':3,'Significant':2,'Review item':1,'Informational':0}
PRIO_RANK={'Critical Query':4,'Query':3,'P1':3,'P2':2,'P3':1,'Observation':0}
def fnum(f):
    try: return float(f['fscore'])
    except: return 0.0
def is_open(f): return f['status'] not in ('Closed','Resolved','Retired')

for f in findings:
    f['da']=decision_area(f); f['rb']=reliance_blocker(f); f['tier']=review_tier(f); f['open']=is_open(f)
    k=rem_group.get(f['id']) or f['root_cause'] or f['master'] or f['id']
    f['rckey']=k

# ---- build RC groups ----
rc_order=[]; rc_members={}
for f in findings:
    k=f['rckey']
    if k not in rc_members: rc_members[k]=[]; rc_order.append(k)
    rc_members[k].append(f)
rc_id={k:f'RC-{i+1:02d}' for i,k in enumerate(rc_order)}
AREAS=['Funding','Valuation','Debt & covenants','Investor returns','Revenue & operations','Tax / GST','Model integrity']
AREA_ORDER={a:i for i,a in enumerate(AREAS)}
RC=[]
for k in rc_order:
    ms=rc_members[k]
    top=max(ms, key=lambda f:(TIER_RANK[f['tier']], PRIO_RANK.get(f['priority'],0), fnum(f)))
    rb_members=[m for m in ms if m['rb']]
    RC.append(dict(id=rc_id[k], text=(k if isinstance(k,str) else str(k)), key=k,
        da=top['da'], tier=top['tier'], records=len(ms),
        open_records=sum(1 for f in ms if f['open']),
        primary=top['id'], primary_f=top, is_rb=bool(rb_members),
        rank=(AREA_ORDER.get(top['da'],9), -PRIO_RANK.get(top['priority'],0), -fnum(top)),
        outcome='Open' if any(f['open'] for f in ms) else 'Closed'))
print(f'{len(findings)} findings -> {len(RC)} root-cause groups')
rb_group_list=sorted([r for r in RC if r['is_rb'] and r['open_records']>0], key=lambda r:r['rank'])
print(f'reliance-blocker groups: {len(rb_group_list)}')
def area_stats(area):
    rcs=[r for r in RC if r['da']==area]
    openrcs=[r for r in rcs if r['open_records']>0]
    cnt=lambda tier:sum(1 for r in openrcs if r['tier']==tier)
    rb,sig,ri_,inf=cnt('Reliance blocker'),cnt('Significant'),cnt('Review item'),cnt('Informational')
    if rb>0: use='Restricted'
    elif sig>0: use='Conditional'
    elif openrcs: use='Conditional'
    else: use='Established for stated purpose'
    # main issue = top open RC's primary finding text (real pipeline text, per Mik's decision)
    topopen=sorted(openrcs,key=lambda r:(-TIER_RANK[r['tier']], r['rank']))
    if topopen:
        pf=topopen[0]['primary_f']
        main=(pf['impact'] or pf['what_wrong'] or pf['finding'] or topopen[0]['text']).strip()
    else:
        main='No significant matter open'
    return dict(open=len(openrcs),rb=rb,sig=sig,ri=ri_,inf=inf,use=use,main=main)
STATS={a:area_stats(a) for a in AREAS}

# ======== WRITE ========
wb=openpyxl.load_workbook(TEMPLATE, data_only=False)
wv=openpyxl.load_workbook(TEMPLATE, data_only=True)
es=wb['Executive Summary']
def S(coord,val): es[coord]=val

# ---- per-model identity (model name / version / date) -------------------------------
# The template carries the worked example's identity (title "The Bend", version "V1111",
# filename, "five blockers", dates) as STATIC cached text on every tab. None of it is
# model-specific unless we overwrite it, so a non-Bend report would otherwise be titled
# "The Bend" and quote V1111. Derive the real identity from the internal report's
# Audit Output B3 ("<model name>-<timestamp>") and compute the counts from this run.
import re as _re, datetime as _dt
def _derive_name(wkb):
    nm = wkb['Audit Output'].cell(3, 2).value if 'Audit Output' in wkb.sheetnames else None
    if not nm: return 'Financial model', None
    raw = str(nm).strip()
    _m = _re.search(r'[ _.-](V\d+)(?:[ _.-]|$)', raw, _re.I)
    ver = _m.group(1).upper() if _m else None
    s = _re.sub(r'-\d{6,}$', '', raw)                      # trailing -<upload timestamp>
    s = _re.sub(r'\.(xlsx|xlsm|xls)$', '', s, flags=_re.I) # extension if present
    s = _re.sub(r'_PROCESSED$', '', s, flags=_re.I)
    s = _re.sub(r'^\d{6,8}[ _-]', '', s)                   # leading YYYYMMDD_
    s = _re.sub(r'\s+', ' ', s.replace('_', ' ')).strip()
    return (s or 'Financial model'), ver
MNAME, MVER = _derive_name(wi)
VER_DISP = MVER or 'Not separately labelled'
_t = _dt.date.today(); TODAY = f"{_t.day} {_t:%b %Y}"
def _numword(n):
    w = ['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve']
    return w[n] if 0 <= n < len(w) else str(n)

rb_rcs=[r for r in RC if r['is_rb']]
rb_open=rb_group_list  # open reliance-blocker groups, rank-sorted
# Section 1
S('B11','Not yet' if rb_open else 'With conditions')
S('G11', f"{len(rb_open)} of {len(rb_rcs)}")
# B12 verdict — computed, neutral (no cached version/"five"; no model-specific identity)
if rb_open:
    S('B12', "The model cannot be relied on yet. Its funding, valuation, debt and "
             "investor return figures should not be used until the issues below are fixed and "
             "checked again. No one has been asked to fix them yet.")
else:
    S('B12', "The model can be used with care. The matters below should still be confirmed.")
# Section 2 (rows 16-19 are Funding, Valuation, Debt & covenants, Investor returns)
sec2map={16:'Funding',17:'Valuation',18:'Debt & covenants',19:'Investor returns'}
usemap={'Restricted':'No','Conditional':'With care','Established for stated purpose':'Yes'}
for row,area in sec2map.items():
    st=STATS[area]
    S(f'D{row}', usemap.get(st['use'],st['use']))
    S(f'E{row}', st['main'])
# Section 4 - Key figures: driven by THE MODEL'S OWN Reasonableness "OUTPUT REASONABLENESS"
# block (Metric / Value / Status), so a non-Bend model never inherits the template's cached
# figures. Rows beyond the model's output count are blanked. (Per-output blocking cause/issue is
# the larger generic follow-up; shown as "-" for now, never the template's cached Bend text.)
def model_outputs(wkb):
    outs = []
    if 'Reasonableness Review' not in wkb.sheetnames: return outs
    rows = list(wkb['Reasonableness Review'].iter_rows(values_only=True))
    _start = next((i for i, r in enumerate(rows)
                   if r and any(isinstance(c, str) and 'OUTPUT REASONABLENESS' in c.upper() for c in r)), None)
    if _start is None: return outs
    _hdr = next((j for j in range(_start + 1, min(_start + 4, len(rows)))
                 if rows[j] and any(isinstance(c, str) and c.strip() == 'Metric' for c in rows[j])), None)
    if _hdr is None: return outs
    for r in rows[_hdr + 1:]:
        if not r or len(r) < 3: break
        nm, val = r[1], r[2]
        status = r[4] if len(r) > 4 else None
        if nm is None or val is None or str(val).strip() == '': break  # note / blank / next section
        outs.append((str(nm).strip(), val, (str(status).strip() if status else '')))
        if len(outs) >= 6: break
    return outs
_outs = model_outputs(wi)
KO_AREA = {'Unlevered IRR': 'Investor returns', 'Equity IRR': 'Investor returns',
           'Yield on cost (exit)': 'Investor returns', 'EBITDA margin': 'Revenue & operations',
           'Project XNPV': 'Valuation', 'Stage-based NPV': 'Valuation',
           'Debt service cover (DSCR)': 'Debt & covenants'}
def short_f(s, n=90):
    s = (s or '').strip(); return s if len(s) <= n else s[:n-1].rsplit(' ', 1)[0] + '…'
# Exec Summary Section 4 (B31:F36)
for _idx in range(6):
    _row = 31 + _idx
    if _idx < len(_outs):
        _nm, _val, _st = _outs[_idx]
        S(f'B{_row}', _nm); S(f'D{_row}', _val); S(f'E{_row}', 'Not yet')
        _area = STATS.get(KO_AREA.get(_nm, ''), {})
        S(f'F{_row}', short_f(_area.get('main', '')) if _area.get('main') else '—')
    else:
        for _c in 'BDEF': S(f'{_c}{_row}', None)
# Output & Risk Map "Headline outputs": the VISIBLE table the client sees is B23:G28 (print
# area B1:G29), fed by the hidden M22:U28 data table. Write BOTH from the per-model block so
# neither renders the template's cached Bend figures (source/blocking shown as "-" until the
# generic per-output blocking-link is built).
_omko = wb['Output & Risk Map']
for _idx in range(6):
    _r = 23 + _idx
    if _idx < len(_outs):
        _nm, _val, _st = _outs[_idx]
        # visible table B..G (Output, Reported value, Source location, Blocking matter, Confidence, Reviewer conclusion)
        _omko.cell(_r, 2).value = _nm;  _omko.cell(_r, 3).value = _val
        _omko.cell(_r, 4).value = '—';  _omko.cell(_r, 5).value = '—'
        _omko.cell(_r, 6).value = 'Not established'; _omko.cell(_r, 7).value = '—'
        # hidden data table M..U
        _omko.cell(_r, 13).value = _nm; _omko.cell(_r, 16).value = _val
        _omko.cell(_r, 18).value = KO_AREA.get(_nm, '—'); _omko.cell(_r, 21).value = 'Not established'
        for _c in (14, 15, 17, 19, 20): _omko.cell(_r, _c).value = '—'
    else:
        for _c in list(range(2, 8)) + list(range(13, 22)): _omko.cell(_r, _c).value = None
# Section 3 "Issues to fix first" — deterministic top-5 reliance-blocker shortlist (rows 23-27)
def short(s,n=70):
    s=(s or '').strip(); return s if len(s)<=n else s[:n-1].rsplit(' ',1)[0]+'…'
# shortlist: best reliance-blocker per decision area first (coverage), then fill by rank
_by_area={}
for r in rb_group_list: _by_area.setdefault(r['da'],[]).append(r)  # already rank-sorted
_picked=sorted((_by_area[a][0] for a in AREAS if a in _by_area), key=lambda r:r['rank'])
_rest=[r for r in rb_group_list if r not in _picked]
top5=(_picked+_rest)[:5]
for i in range(5):
    row=23+i
    if i<len(top5):
        pf=top5[i]['primary_f']
        S(f'B{row}', short(pf['impact'] or pf['what_wrong'] or pf['finding'], 60))
        S(f'D{row}', short(pf['output_aff'] or pf['why'] or top5[i]['da'], 60))
        S(f'E{row}', short(pf['fix'] or pf['finding'], 130))
        S(f'G{row}','Not assigned'); S(f'H{row}','Waiting for an owner')
    else:
        for col in 'BDEGH': S(f'{col}{row}', None)
# B7 subtitle + F11 version strip — derived per-model (never the template's cached "V1111 …")
S('B7', (f"Model version {MVER}. " if MVER else "") + "Independent review issued for management response.")
S('F11', VER_DISP)

# ---- populate RootCauses, RiskMap tables in Output & Risk Map ----
om=wb['Output & Risk Map']
# RootCauses B34:K118 header row34, data 35+  cols B..K = 2..11
RCCOL=dict(id=2,text=3,da=4,tier=5,records=6,openrec=7,primary=8,owner=9,astatus=10,outcome=11)
for i,r in enumerate(RC[:84]):
    rr_=35+i
    om.cell(rr_,RCCOL['id']).value=r['id']; om.cell(rr_,RCCOL['text']).value=r['text'][:200]
    om.cell(rr_,RCCOL['da']).value=r['da']; om.cell(rr_,RCCOL['tier']).value=r['tier']
    om.cell(rr_,RCCOL['records']).value=r['records']; om.cell(rr_,RCCOL['openrec']).value=r['open_records']
    om.cell(rr_,RCCOL['primary']).value=r['primary']; om.cell(rr_,RCCOL['owner']).value='Unassigned'
    om.cell(rr_,RCCOL['astatus']).value='Not started'; om.cell(rr_,RCCOL['outcome']).value='Unassigned'
for i in range(len(RC),84):
    for cc in RCCOL.values(): om.cell(35+i,cc).value=None
# RiskMap M11:V18 header11 data12-18 cols M..V=13..22; keep M,N,O static; fill P..U
RMCOL=dict(openrc=16,rb=17,sig=18,ri=19,inf=20,use=21)
for i,area in enumerate(AREAS):
    rr_=12+i; st=STATS[area]
    om.cell(rr_,RMCOL['openrc']).value=st['open']; om.cell(rr_,RMCOL['rb']).value=st['rb']
    om.cell(rr_,RMCOL['sig']).value=st['sig']; om.cell(rr_,RMCOL['ri']).value=st['ri']
    om.cell(rr_,RMCOL['inf']).value=st['inf']; om.cell(rr_,RMCOL['use']).value=st['use']
# chart-data block B11:F18 (feeds Section-5 bar chart): B=area, D=use, E=reliance blockers, F=other open
for rr_ in range(12,19):
    area=wv['Output & Risk Map'].cell(rr_,2).value  # cached area name in template's chart order
    if area in STATS:
        st=STATS[area]
        om.cell(rr_,2).value=area; om.cell(rr_,4).value=st['use']
        om.cell(rr_,5).value=st['rb']; om.cell(rr_,6).value=st['sig']  # F = Significant-tier (template semantics)
# update the Section-5 chart headline to the real top-2 areas by (reliance blockers + significant)
_tot={a:STATS[a]['rb']+STATS[a]['sig'] for a in AREAS}
_top2=sorted(AREAS,key=lambda a:(-_tot[a],AREA_ORDER[a]))[:2]
_head=f"Most open issues relate to {_top2[0].lower()} and {_top2[1].lower()}"
try:
    for ch in es._charts:
        p=ch.title.tx.rich.p[0]
        if p.r: p.r[0].t=_head+"\n"
except Exception as _e:
    print("chart title update skipped:",_e)

# ---- SheetDirectory (B138:J200) ----
import collections as _col
sd_open=_col.Counter(); sd_find=_col.Counter(); sd_q=_col.Counter(); sheets_seen=set()
def _is_q(f): return 'Query' in f['priority']
for f in findings:
    sh=(f['sheet'] or '').strip()
    if not sh or sh in ('None','Workbook'): continue
    sheets_seen.add(sh)
    if f['open']: sd_open[sh]+=1
    if _is_q(f): sd_q[sh]+=1
    else: sd_find[sh]+=1
sd_inv=_col.Counter(); sd_cx=_col.Counter()
try:
    if 'Formula Inventory' in wi.sheetnames:
        _it=wi['Formula Inventory'].iter_rows(values_only=True); next(_it,None)
        for row in _it:
            if not row or not row[1]: continue
            sh=str(row[1]).strip(); sheets_seen.add(sh); sd_inv[sh]+=1
            if (str(row[4]).strip() if len(row)>4 and row[4] else '')=='Critical': sd_cx[sh]+=1
except Exception as _e:
    sys.stderr.write(f"build_client_report: Formula Inventory parse skipped ({_e})\n")
def _role(sh):
    u=sh.upper()
    if any(k in u for k in ('DASHBOARD','SUMMARY','OUTPUT','BALANCE SHEET','PROFIT','CASH FLOW','INVESTOR','VALUATION')): return 'Outputs'
    if any(k in u for k in ('INPUT','ASSUMPTION')): return 'Inputs'
    return 'Workings'
_all_sheets=sorted(sheets_seen, key=lambda s:(-sd_open[s], -(sd_find[s]+sd_q[s]), -sd_inv[s], s))
SD0=139
for i,sh in enumerate(_all_sheets[:62]):
    r=SD0+i
    om.cell(r,2).value=sh; om.cell(r,3).value=_role(sh)
    om.cell(r,4).value=sd_open[sh]; om.cell(r,5).value=sd_find[sh]; om.cell(r,6).value=sd_q[sh]
    om.cell(r,7).value=sd_inv[sh]; om.cell(r,8).value=sd_cx[sh]; om.cell(r,9).value=0
    om.cell(r,10).value='Open first record' if sd_open[sh]>0 else '—'
for i in range(len(_all_sheets),62):
    for c in range(2,11): om.cell(SD0+i,c).value=None

# ---- Dependencies (B206:E306) ----
DEP0=207; _w=0
try:
    if 'Sheet Dependency' in wi.sheetnames:
        _drows=list(wi['Sheet Dependency'].iter_rows(values_only=True))
        _hdr=next((i for i,row in enumerate(_drows) if row and any(c=='Target Sheet' for c in row if isinstance(c,str))), None)
        if _hdr is not None:
            for row in _drows[_hdr+1:]:
                if _w>=100: break
                if not row or len(row)<4 or not row[1] or not row[2]: continue
                target=str(row[1]).strip(); prec=str(row[2]).strip()
                if not target or target=='None': continue
                r=DEP0+_w
                om.cell(r,2).value=prec; om.cell(r,3).value=target; om.cell(r,4).value=row[3]; om.cell(r,5).value=11+_w
                _w+=1
except Exception as _e:
    sys.stderr.write(f"build_client_report: Sheet Dependency parse skipped ({_e})\n")
for i in range(_w,100):
    for c in range(2,6): om.cell(DEP0+i,c).value=None
print(f'SheetDirectory: {min(len(_all_sheets),62)} sheets | Dependencies: {_w} pairs')

# ---- Overflow safeguard ----------------------------------------------------------
# The template's tables are fixed-size (Action Register 141 rows, RootCauses 84,
# SheetDirectory 62, Dependencies 100). The Action Register is the client's actionable
# findings list - it must NEVER silently drop findings. If a model has more findings than
# the table can hold, fail loudly: report-tab.js's try/catch then falls back to sending the
# complete internal report rather than a truncated client one. (The summary tables below
# truncate gracefully to their top N - a warning only, not a hard fail - matching the
# existing behaviour; a fuller dynamic-sizing fix is the proper follow-up.)
AR_CAP, RC_CAP, SD_CAP, DEP_CAP = 141, 84, 62, 100
MAX_FINDINGS = 1000  # hard ceiling; the Action Register grows to fit up to here (below)
if len(findings) > MAX_FINDINGS:
    sys.stderr.write(
        f"build_client_report: {len(findings)} findings exceed the maximum of {MAX_FINDINGS}; "
        f"refusing to build. The complete internal report will be sent instead.\n")
    sys.exit(5)
for _label, _n, _cap in (("root-cause groups", len(RC), RC_CAP),
                         ("model sheets", len(_all_sheets), SD_CAP)):
    if _n > _cap:
        sys.stderr.write(f"build_client_report: note - {_n} {_label} exceed the {_cap}-row "
                         f"summary table; showing the top {_cap}.\n")
if _w >= DEP_CAP:
    sys.stderr.write(f"build_client_report: note - dependency list capped at {DEP_CAP} pairs.\n")

# ---- ActionRegister (reuse v1 logic) ----
ar=wb['Action Register']; AR0=10
ARCOL=dict(review_tier=2,issue=3,decision=4,action=5,owner=6,target=7,astatus=8,vstatus=9,
    outcome=10,evlink=11,issue_id=12,rc_id=13,root_cause=14,prim_dup=15,prim_issue=16,
    related=17,crit=18,type=19,src_prio=20,location=21,tech=22,srckey=23,
    cresp=24,revev=25,recheck=26,beforeafter=27,closed=28,open=29)
# Dynamic sizing: grow the Action Register to fit all findings. The template holds 141 rows
# (10-150); beyond that, extend the table range, the print area and the row styling so no
# finding is ever dropped. (Summary tables on Output & Risk Map keep their top-N design.)
import copy as _copy
from openpyxl.utils import range_boundaries as _rb, get_column_letter as _CL
_need_last = AR0 + len(findings) - 1
if _need_last > 150:
    _ref = 11  # a styled mid-table data row to copy formatting from
    for _r in range(151, _need_last + 1):
        ar.row_dimensions[_r].height = ar.row_dimensions[_ref].height
        for _c in range(2, 30):  # columns B..AC
            ar.cell(_r, _c)._style = _copy.copy(ar.cell(_ref, _c)._style)
    _tbl = ar.tables.get('ActionRegister')
    if _tbl is not None:
        _mc, _mr, _xc, _xr = _rb(_tbl.ref)
        _tbl.ref = f"{_CL(_mc)}{_mr}:{_CL(_xc)}{_need_last}"
    ar.print_area = f"$B$1:$L${_need_last}"
def typ(f): return 'Important question' if 'Query' in f['priority'] else ('Issue' if f['priority'] in ('P1','P2') else 'Observation')
for i,f in enumerate(findings):
    row=AR0+i
    def s(fld,v): ar.cell(row,ARCOL[fld]).value=v
    s('review_tier',f['tier']); s('issue',f['impact'] or f['what_wrong'] or f['finding'][:120])
    s('decision',f['da']); s('action',f['fix']); s('owner',None); s('target',None); s('astatus','Not started')
    s('vstatus','Not reviewed'); s('outcome','Open question' if typ(f)=='Important question' else 'Open issue')
    s('evlink',None); s('issue_id',f['id']); s('rc_id',rc_id[f['rckey']])
    s('root_cause',(f['rckey'] if isinstance(f['rckey'],str) else '—')[:200])
    grp=rc_members[f['rckey']]; prim=max(grp,key=lambda x:(TIER_RANK[x['tier']],x['fscore'] or '0'))['id']
    s('prim_dup','Primary' if prim==f['id'] else 'Duplicate'); s('prim_issue',prim)
    s('related',len(grp)); s('crit','Yes' if f['tier']=='Reliance blocker' else 'No'); s('type',typ(f))
    s('src_prio',f['priority'] or 'Unrated'); s('location',f"{f['sheet']}!{f['cell']}" if f['cell'] else (f['sheet'] or 'None'))
    s('tech',f['finding'] or f['what_wrong']); s('srckey',(f['output_aff']+' / ' if f['output_aff'] else '')+f['impact'])
    s('cresp',None); s('revev',None); s('recheck',None); s('beforeafter',None); s('closed','No' if f['open'] else 'Yes'); s('open','Yes' if f['open'] else 'No')
for row in range(AR0+len(findings),151):
    for cc in ARCOL.values(): ar.cell(row,cc).value=None

# ---- Titles + footers (every tab shows the worked example's name until overwritten) ----
for ws in wb.worksheets:
    if isinstance(ws['B2'].value, str):     # B2 = the report title on all five tabs
        ws['B2'] = MNAME
    if isinstance(ws['F3'].value, str) and 'Issued' in ws['F3'].value:  # cached issue date
        ws['F3'] = f"Issued {TODAY} for management response"
    for _hf in ('oddHeader','oddFooter','evenHeader','evenFooter'):
        _obj = getattr(ws, _hf, None)
        if _obj is None: continue
        for _pos in ('left','center','right'):
            _p = getattr(_obj, _pos, None)
            if _p is not None and isinstance(_p.text, str) and 'The Bend' in _p.text:
                _p.text = _p.text.replace('The Bend', MNAME)

# ---- Scope, Method & Definitions: per-model identity (version / blockers / files / dates) ----
sc = wb['Scope, Method & Definitions']
_nb = len(rb_group_list)
sc['F13'] = (f"The {_numword(_nb)} reliance blocker{'' if _nb==1 else 's'} identified on the Executive Summary"
             if _nb else "No reliance blockers were identified on the Executive Summary")
sc['F14'] = VER_DISP
_focus = [a for a in sorted(AREAS, key=lambda a:(-STATS[a]['open'], AREA_ORDER[a])) if STATS[a]['open'] > 0][:3]
if _focus:
    _fl = [a.lower() for a in _focus]
    _fj = _fl[0] if len(_fl)==1 else ', '.join(_fl[:-1]) + ' and ' + _fl[-1]
    sc['F16'] = f"{_fj[0].upper()+_fj[1:]}, subject to the scope and limitations stated in this report."
sc['F17'] = MNAME
sc['F18'] = f"{MNAME} (processed copy)"
sc['F19'] = f"Client report prepared {TODAY}."
sc['D51'] = TODAY
sc['F29'] = (f"On the critical path to reliance: one of the {_numword(_nb)} blockers, or a record related to one."
             if _nb else "On the critical path to reliance: a record related to a reliance matter.")
sc['D52'] = TODAY

# ---- Evidence & Testing: the three leaky sections, computed from THIS model's findings ----
ev = wb['Evidence & Testing']
def _sf(s, n=160):
    s=(s or '').strip(); return s if len(s)<=n else s[:n-1].rsplit(' ',1)[0]+'…'
def _idtxt(f):
    loc=f"{f['sheet']}!{f['cell']}" if f['cell'] else (f['sheet'] or '')
    return f['id'] + ((', '+loc) if loc and loc not in ('None','') else '')
# (a) Priority evidence gaps — rows 12/14/16/18/20/22 from top open reliance-blocker groups
for i, rr in enumerate([12,14,16,18,20,22]):
    if i < len(rb_group_list):
        pf = rb_group_list[i]['primary_f']
        _lbl = _sf(pf['impact'] or pf['what_wrong'] or pf['finding'], 70)
        ev.cell(rr,2).value  = f"{_lbl}\n{_idtxt(pf)}"                                        # B:D Matter
        ev.cell(rr,5).value  = _sf(pf['what_wrong'] or pf['finding'])                         # E:H Evidence available
        ev.cell(rr,9).value  = _sf(pf['why'] or 'Dated support showing the matter is resolved in the reviewed version.')  # I:M Evidence missing
        ev.cell(rr,14).value = _sf(pf['fix'] or pf['finding'])                                # N:Q Next test
    else:
        for _c in (2,5,9,14): ev.cell(rr,_c).value=None
# (b) Required reconciliations — rows 28-36 from reconciliation-type open findings (one per group)
_rec_kw=('reconcil','cross-cast','cross cast','cross-check','ties to','tie to','agree to',
         'agrees to','agree with','sum to','sums to','must equal','should equal','should agree',
         'balance to','foots','footing','cross cast')
_recs=[f for f in findings if f['open'] and any(k in
        (f['finding']+' '+f['what_wrong']+' '+f['fix']+' '+f['impact']).lower() for k in _rec_kw)]
_seen=set(); _recu=[]
for f in sorted(_recs, key=lambda x:(-TIER_RANK[x['tier']], -fnum(x))):
    if f['rckey'] in _seen: continue
    _seen.add(f['rckey']); _recu.append(f)
for i, rr in enumerate(range(28,37)):
    if i < len(_recu):
        f=_recu[i]
        # rows 28-36 are single-height - keep each cell to ~1 line so it never collides with the next
        ev.cell(rr,2).value  = _sf(f['what_wrong'] or f['finding'], 40)   # B:C Reconciliation
        ev.cell(rr,5).value  = _sf(f['finding'] or f['impact'], 70)       # E:I Required agreement
        ev.cell(rr,11).value = _sf(f['output_aff'] or f['da'], 22)        # K:L Output affected
        ev.cell(rr,13).value = 'Unassigned'                              # M:N Owner (overwrites LET)
        ev.cell(rr,15).value = 'Not started'                             # O:Q Outcome (overwrites LET)
    else:
        for _c in (2,5,11,13,15): ev.cell(rr,_c).value=None
# (c) Scenario tests — rows 44/46/48 from stress/scenario open findings (one per group)
def _is_scn(f):
    return f['area']=='Stress' or '-S8-' in f['id'] or any(k in
        (f['issue_type']+' '+f['workstream']+' '+f['finding']).lower()
        for k in ('scenario','stress','sensitivit','downside','break-even','breakeven'))
_scn=[f for f in findings if _is_scn(f)]
_seen2=set(); _scnu=[]
for f in sorted(_scn, key=lambda x:(-TIER_RANK[x['tier']], -fnum(x))):
    if f['rckey'] in _seen2: continue
    _seen2.add(f['rckey']); _scnu.append(f)
for i, rr in enumerate([44,46,48]):
    if i < len(_scnu):
        f=_scnu[i]
        _lbl=_sf(f['impact'] or f['what_wrong'] or f['finding'], 60)
        ev.cell(rr,2).value  = f"{_lbl}\n{f['id']}"                                           # B:E Test
        ev.cell(rr,6).value  = _sf(f['fix'] or f['finding'])                                  # F:I Input change
        ev.cell(rr,10).value = _sf(f['output_aff'] or f['why'] or 'Key outputs affected by the scenario.')  # J:M Outputs to record
        ev.cell(rr,14).value = 'Not run'                                                      # N:Q Result
    else:
        for _c in (2,6,10,14): ev.cell(rr,_c).value=None
# off-page scaffolding: blank orphaned helper cells below the print area (rows 68+) that still
# name the worked-example workbook, so a client scrolling the xlsx never sees it.
for _row in ev.iter_rows(min_row=68):
    for _cell in _row:
        if isinstance(_cell.value, str) and 'bend' in _cell.value.lower():
            _cell.value=None

# ---- FLATTEN remaining formulas ----
for ws in wb.worksheets:
    wsv=wv[ws.title]
    for r_ in ws.iter_rows():
        for cell in r_:
            v=cell.value
            if isinstance(v,ArrayFormula) or (isinstance(v,str) and v.startswith('=')):
                cell.value=wsv[cell.coordinate].value
wb.save(OUT)

# openpyxl writes drawing relationship targets as ABSOLUTE paths (/xl/media/...,
# /xl/charts/...). Excel silently refuses to render a drawing whose image/chart
# target is absolute, so the PlsFx logo and the Executive Summary chart vanish in
# Excel (LibreOffice tolerates it). The signed-off template uses relative targets
# (../media/..., ../charts/...), which Excel renders - so rewrite the drawing rels
# back to that form. Drawing rels live at xl/drawings/_rels/, so /xl/ -> ../ .
def _fix_drawing_rels(xlsx_path):
    import zipfile, re, os
    tmp = xlsx_path + '.relfix'
    with zipfile.ZipFile(xlsx_path, 'r') as zin:
        infos = zin.infolist()
        with zipfile.ZipFile(tmp, 'w', zipfile.ZIP_DEFLATED) as zout:
            for info in infos:
                data = zin.read(info.filename)
                if info.filename.startswith('xl/drawings/_rels/') and info.filename.endswith('.rels'):
                    data = re.sub(rb'Target="/xl/', b'Target="../', data)
                zout.writestr(info, data)
    os.replace(tmp, xlsx_path)
_fix_drawing_rels(OUT)
print('saved',OUT)
print('Section2:',{a:(STATS[a]['use'],STATS[a]['rb'],STATS[a]['sig']) for a in AREAS})
