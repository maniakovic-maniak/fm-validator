#!/usr/bin/env python3
"""test-client-report-contract.py — D3 contract test for build_client_report.py.

Builds a client report from a SYNTHETIC non-Bend internal report (generated here,
so no fixture file is needed and no real client data is committed) against the
signed-off template, then asserts the invariants that must never regress:

  1. Zero formula cells        — the client file must open in any spreadsheet app
                                 (no LET/dynamic-array #NAME?), so every formula is
                                 flattened to a static value.
  2. Zero worked-example leak  — none of the template's cached "The Bend" identity
                                 (name, V1111, filename, timestamp) survives into a
                                 report built from a different model. This is the
                                 regression that the per-model identity + Evidence &
                                 Testing work closed; it is easy to silently reopen
                                 by adding a tab whose cells are left cached.
  3. No dropped findings        — every Issue Log finding appears in the Action
                                 Register (the client's actionable list).

Exit 0 = contract holds. Exit 1 = a regression — do not deploy.
Run standalone:  python3 scripts/test-client-report-contract.py
"""
import sys, os, tempfile, subprocess
import openpyxl
from openpyxl.worksheet.formula import ArrayFormula

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
BUILD = os.path.join(ROOT, 'src', 'build_client_report.py')
TEMPLATE = os.path.join(ROOT, 'src', 'templates', 'client_report_template.xlsx')

# Tokens from the template's worked example. None may appear in a report built
# from a different model. (Lower-cased; matched case-insensitively.)
LEAK_TOKENS = ['the bend', 'v1111', '1795252530591', 'native_charts', 'native charts']

MODEL_NAME_RAW = 'Contract Test Model-9999999999'   # name-<timestamp>, no "Bend"
MODEL_NAME_CLEAN = 'Contract Test Model'            # what build_client_report should derive

ISSUE_COLS = ['ID', 'Priority', 'Status', 'Area', 'Sheet', 'Cell', 'Finding',
              'Model Impact', 'Required Fix', 'Issue Type', 'Workstream',
              'What is wrong', 'Why it matters', 'Output affected',
              'Key Output Impact', 'F-Score', 'Confidence', 'Root Cause',
              'Master Finding', 'Occurrences', 'Investment Blocker', 'Escalation Flag']

def _finding(**kw):
    row = {c: '' for c in ISSUE_COLS}
    row.update(kw); return row

# A small but representative set: a reliance blocker, a reconciliation-type
# finding, a scenario/stress finding, and ordinary items — enough to exercise
# every Evidence & Testing section and the identity path.
FINDINGS = [
    _finding(ID='T2-S8-001', Priority='Critical Query', Status='Open', Area='Equity',
             Sheet='RETURNS', Cell='B10', Finding='Equity IRR wiring looks unsafe',
             **{'Model Impact': 'Investor returns may be overstated',
                'Required Fix': 'Trace the equity cash flows feeding the IRR',
                'What is wrong': 'IRR references a value block, not discounted flows',
                'Why it matters': 'Reliance on the headline return', 'Output affected': 'Equity IRR',
                'Key Output Impact': 'Yes', 'Escalation Flag': 'Yes', 'F-Score': '0.9'}),
    _finding(ID='T2-S5-002', Priority='P1', Status='Open', Area='Funding',
             Sheet='SOURCES', Cell='C5', Finding='Funding total does not reconcile to uses',
             **{'Model Impact': 'Sources and uses may not agree',
                'Required Fix': 'Reconcile the funding total to the uses block',
                'What is wrong': 'Funding total must equal uses but does not',
                'Why it matters': 'Funding sufficiency', 'Output affected': 'Funding requirement',
                'Key Output Impact': 'Yes', 'Escalation Flag': 'Yes', 'F-Score': '0.8'}),
    _finding(ID='T2-S8-003', Priority='P1', Status='Open', Area='Stress',
             Sheet='SCENARIO', Cell='D20', Finding='Downside scenario not demonstrated',
             **{'Model Impact': 'Covenant headroom untested under stress',
                'Required Fix': 'Run the combined downside through the scenario controls',
                'What is wrong': 'No evidence the downside has been run',
                'Why it matters': 'Resilience', 'Output affected': 'Covenant headroom',
                'Key Output Impact': 'No', 'Escalation Flag': 'No', 'F-Score': '0.6'}),
    _finding(ID='T1-004', Priority='P2', Status='Open', Area='Outputs', Sheet='DASHBOARD',
             Cell='E8', Finding='Minor formatting inconsistency',
             **{'Required Fix': 'Tidy the number format', 'What is wrong': 'Mixed decimals'}),
    _finding(ID='T0-005', Priority='Observation', Status='Open', Area='Model integrity',
             Sheet='WORKINGS', Cell='A1', Finding='A hardcoded constant observed',
             **{'Required Fix': 'Confirm the constant is intended'}),
]

def build_synthetic_internal(path):
    wb = openpyxl.Workbook()
    ao = wb.active; ao.title = 'Audit Output'
    ao['B1'] = 'FINANCIAL MODEL AUDIT REPORT'
    ao['B3'] = MODEL_NAME_RAW
    ao['B4'] = 'test — synthetic contract fixture'
    il = wb.create_sheet('Issue Log')
    for c, name in enumerate(ISSUE_COLS, start=1):
        il.cell(4, c).value = name
    for i, f in enumerate(FINDINGS):
        for c, name in enumerate(ISSUE_COLS, start=1):
            il.cell(5 + i, c).value = f[name]
    # Reasonableness Review with an OUTPUT REASONABLENESS block (drives Key figures)
    rr = wb.create_sheet('Reasonableness Review')
    rr['B1'] = 'OUTPUT REASONABLENESS'
    rr['B2'] = 'Metric'; rr['C2'] = 'Value'; rr['D2'] = 'Review Trigger'; rr['E2'] = 'Status'
    for i, (nm, val, st) in enumerate([('Equity IRR', '18.0%', 'Check'),
                                       ('Funding requirement', 'A$120.0m', 'Check')]):
        rr.cell(3 + i, 2).value = nm; rr.cell(3 + i, 3).value = val; rr.cell(3 + i, 5).value = st
    wb.save(path)

def main():
    if not os.path.exists(BUILD):
        print(f'   contract: build script missing: {BUILD}'); return 1
    if not os.path.exists(TEMPLATE):
        print(f'   contract: template missing: {TEMPLATE}'); return 1
    tmp = tempfile.mkdtemp(prefix='client-contract-')
    internal = os.path.join(tmp, 'internal.xlsx')
    out = os.path.join(tmp, 'client.xlsx')
    build_synthetic_internal(internal)
    r = subprocess.run([sys.executable, BUILD, internal, TEMPLATE, out],
                       capture_output=True, text=True)
    if r.returncode != 0 or not os.path.exists(out):
        print(f'   contract: build_client_report.py failed (exit {r.returncode})')
        print((r.stderr or r.stdout or '').strip()[:800]); return 1

    wb = openpyxl.load_workbook(out, data_only=True)
    problems = []

    # 1. zero formula cells
    nf = 0
    for ws in wb.worksheets:
        for row in ws.iter_rows():
            for c in row:
                if isinstance(c.value, ArrayFormula) or (isinstance(c.value, str) and c.value.startswith('=')):
                    nf += 1
    if nf: problems.append(f'{nf} formula cell(s) survived flattening (file will not open cleanly everywhere)')

    # 2. zero worked-example leakage (cells + headers/footers)
    leaks = []
    for ws in wb.worksheets:
        for row in ws.iter_rows():
            for c in row:
                if isinstance(c.value, str):
                    lv = c.value.lower()
                    for t in LEAK_TOKENS:
                        if t in lv:
                            leaks.append(f'{ws.title}!{c.coordinate} [{t!r}]'); break
        for part in ('oddHeader', 'oddFooter', 'evenHeader', 'evenFooter'):
            o = getattr(ws, part, None)
            if o is None: continue
            for pos in ('left', 'center', 'right'):
                p = getattr(o, pos, None)
                tx = (p.text or '').lower() if p is not None else ''
                for t in LEAK_TOKENS:
                    if t in tx: leaks.append(f'{ws.title}.{part}.{pos} [{t!r}]'); break
    if leaks:
        problems.append(f'{len(leaks)} worked-example (Bend) token(s) leaked: ' + '; '.join(leaks[:8]))

    # 2b. identity actually wired: the derived model name is on the title
    b2 = wb['Executive Summary']['B2'].value if 'Executive Summary' in wb.sheetnames else None
    if b2 != MODEL_NAME_CLEAN:
        problems.append(f'Executive Summary title B2 is {b2!r}, expected {MODEL_NAME_CLEAN!r} (per-model identity not wired)')

    # 3. no dropped findings — every ID appears in the Action Register
    want = {f['ID'] for f in FINDINGS}
    got = set()
    if 'Action Register' in wb.sheetnames:
        ar = wb['Action Register']
        for r_ in range(10, ar.max_row + 1):
            v = ar.cell(r_, 12).value  # Issue ID column
            if v: got.add(str(v))
    missing = want - got
    if missing: problems.append(f'{len(missing)} finding(s) missing from Action Register: {sorted(missing)}')

    if problems:
        print('   ❌ client-report contract FAILED:')
        for p in problems: print(f'      - {p}')
        return 1
    print(f'   ✅ client-report contract: 0 formulas, 0 worked-example leaks, '
          f'all {len(want)} findings present, title derived per-model.')
    return 0

if __name__ == '__main__':
    sys.exit(main())
