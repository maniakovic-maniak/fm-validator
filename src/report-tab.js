// report-tab.js — FM Validator Report Builder
// Builds a 9-tab _PROCESSED.xlsx using the Python report builder.
// Passes all pipeline data as JSON to the Python script.

const { execFile } = require('child_process');
const { pathCheckRows } = require('./utils/path-checks');
const path = require('path');
const fs   = require('fs');

const PYTHON_SCRIPT = path.join(__dirname, 'build_report.py');
// Client-facing report: built from the internal report just produced (the internal
// _PROCESSED.xlsx is the richer single artifact — Issue Log, Remediation, Formula
// Inventory, Sheet Dependency, Reasonableness — so the client builder reads it directly).
const CLIENT_SCRIPT   = path.join(__dirname, 'build_client_report.py');
const CLIENT_TEMPLATE = path.join(__dirname, 'templates', 'client_report_template.xlsx');

async function buildReportFile(reportPath, allFlagged, allFixes, meta) {
  const {
    originalName, modelType, modelIndustry, modelPurpose,
    modelSummary, tier0, auditLog, overallAssessment,
    igReadiness, igCommentary, domainSkill, ruleResults, errorScan, redundantInputs, orphanSheets, namedRangeAudit, formulaDeepDive, reasonableness, duplicateSheets, vbaReview,
    deepAccountingResolvedSheets, crossRunStats, batchFailures, partialCoverage, recalcCheckResult, pathChecks, excludedRuleIds, scopeSummary, tier2Evidence
  } = meta;

  // Enrich findings with F-score using the cell-level index built by Tier 0.
  // This indexes EVERY formula cell (not just one representative cell per
  // unique pattern), so lookups by a finding's exact sheet+cell succeed
  // even when that cell isn't the first-seen instance of its formula pattern.
  const cellScoreIndex = (tier0 && tier0.cellScoreIndex) ? tier0.cellScoreIndex : {};

  // Extracts the first single-cell reference from a cell field that may
  // contain a range (M8:M10), multiple cells (P35/O39), or a composite
  // reference (D14 / D28). Falls back to the raw value if no clean
  // single-cell pattern is found.
  function firstCellRef(cellStr) {
    if (!cellStr) return cellStr;
    // Match the first Excel-style cell reference (e.g. J45, AB123)
    const match = String(cellStr).match(/[A-Z]{1,3}\d{1,7}/);
    return match ? match[0] : cellStr;
  }

  const enrichedFindings = allFlagged.map(f => {
    const cleanCell = firstCellRef(f.cell);
    const key = `${f.sheet || ''}!${cleanCell || ''}`;
    const cs  = cellScoreIndex[key];
    return {
      ...f,
      fscore:        cs ? cs.fscore : null,
      formulaText:   cs ? cs.formulaText : null,
      formulaClass:  null,
    };
  });

  // Source file name (relative — for hyperlinks)
  const sourceFile = originalName || 'model.xlsm';

  // Build data payload
  const payload = {
    modelName:       path.parse(originalName || 'Model').name,
    modelType:       modelType || 'unknown',
    modelIndustry:   modelIndustry || '',
    currency:        modelSummary ? (modelSummary.currency || '') : '',
    periodicity:     modelSummary ? (modelSummary.periodicity || '') : '',
    domainSkill:     domainSkill || 'skill-generic.md',
    sourceFile,
    findings:        enrichedFindings,
    tier0:           tier0 || { stats: {}, uniqueFormulas: [], edgeList: [] },
    overallAssessment: overallAssessment || 'not_fit_for_purpose',
    igReadiness:     igReadiness || 0,
    igCommentary:    igCommentary || '',
    modelTier:       meta.modelTier || 'Tier 1',
    reviewMode:      meta.reviewMode || 'llm_only',
    ruleResults:     ruleResults || [],
    batchFailures:   batchFailures || [],
    partialCoverage: partialCoverage || [],
    tier2Evidence:   tier2Evidence || null,
    errorScan:       errorScan || [],
    redundantInputs: redundantInputs || { applicable:false, totalInputs:0, redundantCount:0, redundant:[], inputSheets:[] },
    orphanSheets: orphanSheets || { applicable:false, orphanSheets:[], financialStatementSheets:[], reachableSheets:[], totalSheets:0 },
    namedRangeAudit: namedRangeAudit || { applicable:false, unused:[], poorlyNamed:[], broken:[], totalNamedRanges:0 },
    formulaDeepDive: formulaDeepDive || { applicable:false, reviewed:0, findings:[] },
    reasonableness: reasonableness || { waccOverride:{applicable:false}, terminalValue:{applicable:false}, outputs:{applicable:false} },
    duplicateSheets: duplicateSheets || { applicable:false, flaggedCount:0, flagged:[] },
    vbaReview:       vbaReview || { applicable:false, hasVbaProject:false, moduleCount:0, note:'', findings:[] },
    // FIX: server.js passes recalcCheckResult in meta, but it was never destructured or
    // added to this explicit payload, so build_report.py always fell back to its
    // 'not run for this session' default and Scope and Reliance said 'Not performed'
    // even when the recalculation succeeded. Same default as build_report.py so
    // callers that do not pass it behave exactly as before.
    recalcCheckResult: recalcCheckResult || { status:'unavailable', reason:'not run for this session' },
    // Patch 31: every tested path criterion with its verdict (passed ones included), for the Path Checks tab
    pathChecks: pathCheckRows(pathChecks),
    // Rule ids out of scope for this model type (decided in server.js, logged and stored there).
    excludedRuleIds: excludedRuleIds || [],
    scopeSummary:    scopeSummary || null,
    // Real resolved sheet names for the deep-accounting subset (Batch 2) —
    // used by the "Evidence Reviewed" column in the Validation Matrix,
    // replacing a static string that always said "AFS/IFS/Cons/Debt/
    // Equity/D&T/Leases" regardless of what sheets a given run actually
    // used. Falls back to an empty resolution if not supplied, so older
    // callers that don't pass this yet don't break.
    deepAccountingResolvedSheets: deepAccountingResolvedSheets || { resolvedMap: {}, unresolvedCategories: [] },
    // P1/P2/P3 framework renewal, Tier 2 item 2 — cross-run Closed/New/
    // Regressed tracking. Only the counts and a small sample are needed
    // for dashboard display; the full fingerprint detail stays in the
    // local history file, not round-tripped through the report itself.
    crossRunStats: crossRunStats || { closed: [], new: [], regressed: [], stillOpen: [], isFirstRun: true },
    // FIX: found via a multi-session investigation — this field was
    // correctly computed in server.js and correctly passed into this
    // function's meta parameter, but was never added to this explicit
    // payload object, so it never reached build_report.py at all.
    // Confirmed the JS side always had the right data (via a temporary
    // debug line); confirmed build_report.py's rendering logic was
    // always correct given the right input (via direct testing at both
    // minimal and realistic scale); the actual gap was this one missing
    // line, silently dropping the field between the two.
    ownerDecisionChecklist: meta.ownerDecisionChecklist || null,
    // Patch 27: what was audited and by what (input hash, code commit, rule set), shown in Scope and Reliance.
    runProvenance:   meta.runProvenance || null,
    // Patch 33: remedy check result, applicability record and the state of the approved priority-output list.
    remedyChecks:    meta.remedyChecks ? { checked: meta.remedyChecks.checked, verified: meta.remedyChecks.verified, withheld: meta.remedyChecks.withheld, unverified: meta.remedyChecks.unverified, details: (meta.remedyChecks.details || []).slice(0, 50) } : null,
    applicabilityRecord: meta.applicabilityRecord || [],
    outputRegistry:  meta.outputRegistry || null,
    // Patch 40: the automated assessment record (evidence and gaps). Replaces the old reviewerApproved flag.
    runRecord:       meta.runRecord || null,
    auditLog:        auditLog || []
  };

  // Write payload to temp file
  const dataPath = reportPath.replace('.xlsx', '_data.json');
  fs.writeFileSync(dataPath, JSON.stringify(payload, null, 2));

  let clientReportName = null;
  try {
    // Call Python report builder. execFile (not execSync) so this doesn't
    // block Node's event loop for the whole subprocess duration —
    // execSync fully suspends the event loop until the child process
    // exits, so no timer or cron callback can run in the meantime,
    // however long the Python subprocess takes. Confirmed in production:
    // a node-cron warning ("missed execution... possible blocking IO or
    // high CPU") and six identical back-to-back retention-sweep re-fires
    // immediately after a pipeline run completed, consistent with the
    // event loop having been frozen for an extended stretch and every
    // timer whose scheduled time had already passed firing in a burst
    // the moment it was freed. execFile also passes arguments directly
    // instead of building a shell command string, removing a latent
    // shell-interpolation surface as a side benefit.
    const result = await new Promise((resolve, reject) => {
      execFile(
        'python3',
        [PYTHON_SCRIPT, dataPath, reportPath],
        { timeout: 120000, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 },
        (err, stdout, stderr) => {
          if (err) {
            if (stderr) err.message += `\nstderr: ${stderr}`;
            return reject(err);
          }
          // FIX: found via direct investigation — stderr was silently
          // discarded on the success path, meaning any debug output
          // written there (the correct place to write it, since stdout
          // must stay pure JSON for the parse below) was genuinely
          // executing every time but never visible in the console.
          // Surfaced here too, clearly labelled, so it's distinguishable
          // from a genuine error.
          if (stderr && stderr.trim()) {
            console.log(`   [build_report.py stderr]: ${stderr.trim()}`);
          }
          resolve(stdout);
        }
      );
    });
    const parsed = JSON.parse(result.trim());
    console.log(`   ✅ Report file built: ${path.basename(reportPath)} (${parsed.tabs} tabs, ${parsed.findings} findings)`);

    // Build the client-facing report from the internal report just produced.
    // Non-fatal: a failure here must never block delivery of the internal report —
    // the client report simply won't be produced, and the send falls back to the
    // internal report (notifier.js attaches clientReportName || reportName).
    try {
      const clientReportPath = reportPath.replace(/_PROCESSED\.xlsx$/, '_CLIENT.xlsx');
      await new Promise((resolve, reject) => {
        execFile(
          'python3',
          [CLIENT_SCRIPT, reportPath, CLIENT_TEMPLATE, clientReportPath],
          { timeout: 120000, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 },
          (err, stdout, stderr) => {
            if (err) {
              if (stderr) err.message += `\nstderr: ${stderr}`;
              return reject(err);
            }
            if (stderr && stderr.trim()) {
              console.log(`   [build_client_report.py stderr]: ${stderr.trim()}`);
            }
            resolve(stdout);
          }
        );
      });
      if (fs.existsSync(clientReportPath)) {
        clientReportName = path.basename(clientReportPath);
        console.log(`   ✅ Client report built: ${clientReportName}`);
      } else {
        console.error('   ⚠️  Client report builder produced no file — internal report will be sent instead.');
      }
    } catch (clientErr) {
      console.error('   ⚠️  Client report build failed (non-fatal, internal report still sent):', clientErr.message);
    }
  } catch (err) {
    console.error('   ❌ Report build error:', err.message);
    throw err;
  } finally {
    // Clean up temp data file
    if (fs.existsSync(dataPath)) fs.unlinkSync(dataPath);
  }
  return clientReportName;
}

module.exports = { buildReportFile };
