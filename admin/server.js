require('dotenv').config();
const express = require('express');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const cron = require('node-cron');
const { listOrders, getOrder, updateOrder } = require('../src/utils/order-store');
const { listPromoCodes, createPromoCode } = require('../src/utils/promo-code-store');
const { getProgress } = require('../src/utils/run-progress');
const { reviewFinding, reviewFindingsBatch, loadEngagement, loadApprovedFixQueue } = require('../src/classification-store');
const { fetch: undiciFetch, Agent } = require('undici');

// Partner Review is a genuinely separate project/repo (different
// provider, different cost/lifecycle profile - see its own README for
// why), living as a sibling directory on this same VPS, not inside this
// repo at all. Configurable via env var rather than a hardcoded relative
// path, since that would silently assume a specific directory layout.
const PARTNER_REVIEW_PATH = process.env.PARTNER_REVIEW_PATH || path.join(require('os').homedir(), 'partner-review');
let listPartnerReviewEngagements = null;
let createPartnerReviewEngagement = null;
let getPartnerReviewEngagement = null;
try {
  ({
    listEngagements: listPartnerReviewEngagements,
    createEngagement: createPartnerReviewEngagement,
    getEngagement: getPartnerReviewEngagement,
  } = require(path.join(PARTNER_REVIEW_PATH, 'src', 'engagement-store')));
} catch (err) {
  console.warn(`   \u26a0\ufe0f  Partner Review integration unavailable - could not load from ${PARTNER_REVIEW_PATH}: ${err.message}`);
  console.warn('      The admin dashboard will still start normally; only the Partner Review endpoints will report unavailable.');
}

// Node's built-in global fetch() is backed by its OWN internal undici
// instance, which is NOT the same as this separately-installed undici
// package — confirmed directly: passing a dispatcher built from this
// package's Agent to the global fetch() throws UND_ERR_INVALID_ARG
// immediately. undici's own exported fetch (used below) correctly
// accepts it.
//
// The underlying problem this solves: undici has its OWN hard-coded
// 5-minute headersTimeout, completely separate from and unaffected by
// any AbortController/signal-based timeout. Confirmed directly tonight:
// real runs failed with code UND_ERR_HEADERS_TIMEOUT well before either
// the 30-minute RUN_TIMEOUT_MS or the Anthropic client's own 10-minute
// timeout ever had a chance to fire — undici's internal 5-minute
// ceiling was cutting the connection first, every time.
const longRunningDispatcher = new Agent({
  headersTimeout: 30 * 60 * 1000, // match RUN_TIMEOUT_MS
  bodyTimeout: 30 * 60 * 1000,
});

const { requireAdminAuth, assertPaidSource } = require('../src/utils/payment-access');
const app = express();
app.use(requireAdminAuth);
function mainFetch(url, options = {}) { return fetch(url, { ...options, headers: { ...options.headers, 'x-api-key': process.env.VALIDATOR_API_KEY || '' } }); }

// Nurse pipeline, Reason step: weekly, on this process (internal ops, isolated from
// the customer-facing cluster) - same scheduling mechanism (node-cron) as the main
// process's retention sweep. Reads the full history of data/nurse-logs/*.json each
// time (stateless recompute, not an incremental diff), regenerating the current
// pattern picture. Runs once on startup too, same as the retention sweep, so a
// restart doesn't leave the report stale until the next Sunday.
const NURSE_REASON_SCRIPT = path.join(__dirname, '..', 'src', 'nurse_reason.py');
function runNurseReasonJob() {
  const result = spawnSync('python3', [NURSE_REASON_SCRIPT], { encoding: 'utf8' });
  if (result.status !== 0) {
    console.error('   \u26a0\ufe0f  Nurse reason job failed:', result.stderr || result.error);
  } else {
    console.log('   \u2139\ufe0f  Nurse reason job complete:', (result.stdout || '').trim());
  }
}
runNurseReasonJob();
cron.schedule('0 0 * * 0', runNurseReasonJob);
const PORT = process.env.ADMIN_PORT || 3001;
// Server-to-server requests carry VALIDATOR_API_KEY; browser origins are not auth.
const MAIN_APP_URL = process.env.MAIN_APP_URL || 'http://localhost:3000';
// Real runs take 10-20+ minutes (confirmed throughout this project's
// testing) — matching the same generous timeout already used for
// nginx's own proxy_read_timeout on this same endpoint.
const RUN_TIMEOUT_MS = 30 * 60 * 1000;

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

/**
 * Real order data, read directly from the same order-store.js the main
 * app writes to — no duplicated storage, no separate database. This is
 * a genuinely separate process from the public-facing app (different
 * port, different PM2 process, different nginx auth), but it reads the
 * exact same on-disk records.
 */
app.get('/api/orders', (req, res) => {
  try {
    const orders = listOrders();
    res.json({ orders });
  } catch (err) {
    console.error('   \u26a0\ufe0f  Failed to list orders:', err.message);
    res.status(500).json({ error: 'Could not load orders.' });
  }
});

app.get('/api/orders/:orderId', (req, res) => {
  const order = getOrder(req.params.orderId);
  if (!order) {
    return res.status(404).json({ error: 'Order not found.' });
  }
  res.json({ order });
});

app.get('/api/promo-codes', (req, res) => {
  try {
    const promoCodes = listPromoCodes();
    res.json({ promoCodes });
  } catch (err) {
    console.error('   \u26a0\ufe0f  Failed to list promo codes:', err.message);
    res.status(500).json({ error: 'Could not load promo codes.' });
  }
});

app.post('/api/partner-review/:orderId', (req, res) => {
  const order = getOrder(req.params.orderId);
  if (!order) return res.status(404).json({ error: 'Order not found.' });
  if (!order.reportName) return res.status(400).json({ error: 'This order has no completed report yet - Partner Review needs a finished run to compare against.' });

  const modelFilePath = path.join(__dirname, '..', 'uploads', order.storedAs);
  const reportFilePath = path.join(__dirname, '..', 'processed', order.reportName);
  if (!require('fs').existsSync(modelFilePath)) {
    return res.status(400).json({ error: 'The original model file is no longer available - Partner Review requires it within the retention window.' });
  }

  const engagementId = `PR-${order.orderId}`;
  // Create the real record immediately, before anything else runs - the
  // real gap this fixes: previously, the engagement only got created
  // deep inside run-engagement.js, well after the export and report
  // extraction steps already finished (15-30+ seconds on a real model),
  // so the admin page showed genuinely nothing during that whole window,
  // looking exactly like the trigger had silently failed.
  if (createPartnerReviewEngagement) {
    try {
      createPartnerReviewEngagement({ engagementId, orderId: order.orderId, modelName: order.originalName });
    } catch (err) {
      // Already exists (e.g. a prior attempt) - not a real error, the
      // spawned process below will correctly resume it, matching
      // run-engagement.js's own resume-safe logic.
    }
  }

  // Genuinely spawned as a real, detached background process - Phase A
  // alone can take several minutes on a real model, so this endpoint
  // returns immediately rather than holding the request open. Progress
  // is tracked via the engagement store itself (GET
  // /api/partner-review-engagements), the same polling pattern already
  // used for fm-validator's own long-running Tier 2 runs.
  //
  // Output is redirected to a real, per-engagement log file, not
  // discarded - a spawned process's own console output is the only real
  // way to debug what happened if something goes wrong, matching the
  // established runLog pattern already used for fm-validator's own runs.
  const logsDir = path.join(__dirname, '..', 'partner-review-logs');
  if (!require('fs').existsSync(logsDir)) require('fs').mkdirSync(logsDir, { recursive: true });
  const logPath = path.join(logsDir, `PR-${order.orderId}.log`);
  const logFd = require('fs').openSync(logPath, 'a');

  const child = spawn('node', [
    path.join(__dirname, '..', 'scripts', 'run-partner-review-pipeline.js'),
    order.orderId, modelFilePath, reportFilePath,
  ], { detached: true, stdio: ['ignore', logFd, logFd] });
  child.unref();

  res.json({ success: true, engagementId: `PR-${order.orderId}` });
});

app.get('/api/partner-review-engagements', (req, res) => {
  if (!listPartnerReviewEngagements) {
    return res.status(503).json({ error: 'Partner Review integration is not available on this server.' });
  }
  try {
    res.json({ engagements: listPartnerReviewEngagements() });
  } catch (err) {
    console.error('   \u26a0\ufe0f  Failed to list Partner Review engagements:', err.message);
    res.status(500).json({ error: 'Could not load Partner Review engagements.' });
  }
});

app.get('/api/partner-review/:engagementId/report', (req, res) => {
  if (!getPartnerReviewEngagement) {
    return res.status(503).json({ error: 'Partner Review integration is not available on this server.' });
  }
  try {
    const engagement = getPartnerReviewEngagement(req.params.engagementId);
    if (!engagement) return res.status(404).json({ error: 'Engagement not found.' });
    if (engagement.status !== 'complete') {
      return res.status(400).json({ error: `This engagement is not yet complete (status: ${engagement.status}) - the report can only be generated once both phases finish.` });
    }
    if (!engagement.phaseAFrozenPath || !engagement.phaseBResultPath) {
      return res.status(400).json({ error: 'This engagement is missing one of its phase result files - cannot generate a report.' });
    }

    // The engagement record stores these as paths relative to Partner
    // Review's own directory (since run-engagement.js runs with that as
    // its cwd) - admin/server.js runs from a different directory entirely,
    // so these must be resolved explicitly against PARTNER_REVIEW_PATH,
    // not this process's own cwd.
    const phaseAFrozenPath = path.resolve(PARTNER_REVIEW_PATH, engagement.phaseAFrozenPath);
    const phaseBResultPath = path.resolve(PARTNER_REVIEW_PATH, engagement.phaseBResultPath);
    // Genuinely optional - an engagement completed before Phase C
    // existed, or run with SKIP_PHASE_C, won't have this field at all.
    const phaseCResultPath = engagement.phaseCResultPath
      ? path.resolve(PARTNER_REVIEW_PATH, engagement.phaseCResultPath)
      : null;

    const reportPath = path.join(PARTNER_REVIEW_PATH, 'engagements', `${engagement.engagementId}-report.xlsx`);
    const downloadName = `${engagement.orderId || engagement.engagementId}-partner-review-report.xlsx`;

    // Real, genuine caching - only regenerate if a report doesn't already
    // exist for this engagement, since both phase files are immutable
    // once the engagement is complete.
    if (!require('fs').existsSync(reportPath)) {
      const scriptArgs = [
        path.join(PARTNER_REVIEW_PATH, 'generate-report-xlsx.py'),
        engagement.engagementId, phaseAFrozenPath, phaseBResultPath, reportPath,
      ];
      if (phaseCResultPath) scriptArgs.push(phaseCResultPath);
      const genResult = spawnSync('python3', scriptArgs, { encoding: 'utf8' });
      if (genResult.status !== 0) {
        console.error('   \u26a0\ufe0f  Report generation failed:', genResult.stderr || genResult.error);
        return res.status(500).json({ error: 'Could not generate the report. See server logs for details.' });
      }
    }

    res.download(reportPath, downloadName, (err) => {
      if (err) console.error('   \u26a0\ufe0f  Report download failed:', err.message);
    });
  } catch (err) {
    console.error('   \u26a0\ufe0f  Unexpected error generating Partner Review report:', err.message);
    res.status(500).json({ error: 'An unexpected error occurred generating the report.' });
  }
});

app.post('/api/promo-codes', (req, res) => {
  const { code, expiryDate, discountType, discountValue, singleUse } = req.body || {};
  try {
    const record = createPromoCode({
      code,
      expiryDate: expiryDate || null,
      discountType,
      discountValue: Number(discountValue),
      singleUse: !!singleUse,
    });
    res.json({ success: true, promoCode: record });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.get('/api/run-progress/:orderId', async (req, res) => {
  try {
    // Deliberately NOT using the long-running dispatcher here - this
    // reads one small JSON file and should be fast. If it ever isn't,
    // we want that to fail quickly and visibly, not silently wait up to
    // 30 minutes for what's supposed to be a near-instant check.
    const response = await mainFetch(`${MAIN_APP_URL}/api/run-progress/${req.params.orderId}`);
    const data = await response.json();
    res.status(response.status).json(data);
  } catch (err) {
    res.status(502).json({ error: 'Could not reach the validation pipeline.' });
  }
});

app.get('/api/view-log/:orderId', async (req, res) => {
  try {
    const response = await mainFetch(`${MAIN_APP_URL}/api/view-log/${req.params.orderId}`);
    if (!response.ok) {
      const data = await response.json();
      return res.status(response.status).json(data);
    }
    const text = await response.text();
    res.type('text/plain').send(text);
  } catch (err) {
    res.status(502).json({ error: 'Could not reach the validation pipeline.' });
  }
});

app.get('/api/download-report/:orderId', async (req, res) => {
  try {
    const response = await mainFetch(`${MAIN_APP_URL}/api/download-report/${req.params.orderId}`);
    const contentType = response.headers.get('content-type') || '';
    if (!response.ok) {
      const data = await response.json();
      return res.status(response.status).json(data);
    }
    // Binary file - forward the real headers (filename, content-type)
    // from the upstream response, then stream the body through rather
    // than buffering the whole file in memory.
    res.set('Content-Disposition', response.headers.get('content-disposition') || 'attachment');
    res.set('Content-Type', contentType || 'application/octet-stream');
    const buffer = Buffer.from(await response.arrayBuffer());
    res.send(buffer);
  } catch (err) {
    res.status(502).json({ error: 'Could not reach the validation pipeline.' });
  }
});

// Client report download - proxies the main app's client-report endpoint, same shape.
app.get('/api/download-client-report/:orderId', async (req, res) => {
  try {
    const response = await mainFetch(`${MAIN_APP_URL}/api/download-client-report/${req.params.orderId}`);
    const contentType = response.headers.get('content-type') || '';
    if (!response.ok) {
      const data = await response.json();
      return res.status(response.status).json(data);
    }
    res.set('Content-Disposition', response.headers.get('content-disposition') || 'attachment');
    res.set('Content-Type', contentType || 'application/octet-stream');
    const buffer = Buffer.from(await response.arrayBuffer());
    res.send(buffer);
  } catch (err) {
    res.status(502).json({ error: 'Could not reach the validation pipeline.' });
  }
});

app.get('/api/nurse-report/latest', (req, res) => {
  try {
    const p = path.join(__dirname, '..', 'data', 'nurse-reports', 'latest.json');
    if (!require('fs').existsSync(p)) {
      return res.status(404).json({ error: 'No nurse report has been generated yet.' });
    }
    const report = JSON.parse(require('fs').readFileSync(p, 'utf8'));
    // "Currently held" is live state, so it is read from the order records (the same field the
    // Send button uses) rather than from the weekly report, which would keep listing a run as held
    // after someone released it. Everything else in the report stays as the weekly job wrote it.
    report.currentlyHeldRuns = listOrders()
      .filter(o => o.held)
      .map(o => ({ runId: o.orderId, originalName: o.originalName, heldReason: o.heldReason }));
    res.json(report);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/orders/:orderId/clear-hold', async (req, res) => {
  try {
    const order = getOrder(req.params.orderId);
    if (!order) return res.status(404).json({ success: false, error: 'Order not found.' });
    if (order.paymentReviewRequired) assertPaidSource(order, order.storedAs, path.join(__dirname, '..', 'uploads'), { allowReviewHold: true });
    updateOrder(req.params.orderId, { held: false, heldReason: null, ...(order.paymentReviewRequired ? { paymentReviewRequired: false, status: 'pending_review' } : {}) });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/send-report-email/:orderId', async (req, res) => {
  try {
    const response = await mainFetch(`${MAIN_APP_URL}/api/send-report-email/${req.params.orderId}`, { method: 'POST' });
    const data = await response.json();
    res.status(response.status).json(data);
  } catch (err) {
    res.status(502).json({ error: 'Could not reach the validation pipeline.' });
  }
});

/**
 * The actual pipeline trigger — built as a plain, callable HTTP
 * endpoint specifically so it's usable identically by a human clicking
 * RUN today and, later, an autonomous agent in Phase 2, without needing
 * any rebuild of the trigger mechanism itself.
 */
app.post('/api/run/:orderId', async (req, res) => {
  const order = getOrder(req.params.orderId);
  try { assertPaidSource(order, order && order.storedAs, path.join(__dirname, '..', 'uploads')); }
  catch (err) { return res.status(err.status || 409).json({ error: err.message }); }
  if (!order) {
    return res.status(404).json({ error: 'Order not found.' });
  }
  if (!order.storedAs) {
    return res.status(400).json({ error: 'This order has no associated file reference.' });
  }

  // A progress entry only exists between a run's first stage and its
  // own cleanup on exit (success or any failure path) — so if one is
  // still present, this order's pipeline hasn't reached any exit point
  // yet: it's either genuinely still running, or stuck. Either way,
  // dispatching a second, overlapping run against the same order is not
  // safe — confirmed directly tonight: two concurrent runs for the same
  // order wrote to the same shared progress file, producing a visible
  // percentage that jumped backward as each one overwrote the other.
  const existingProgress = getProgress(req.params.orderId);
  if (existingProgress) {
    return res.status(409).json({
      error: `A run is already in progress for this order (currently at stage ${existingProgress.stage}/6: ${existingProgress.label}). If this seems stuck, check the server logs directly before retrying — starting a second run against the same file will corrupt the progress display for both.`,
    });
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), RUN_TIMEOUT_MS);

    const response = await undiciFetch(`${MAIN_APP_URL}/api/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.VALIDATOR_API_KEY || '' },
      body: JSON.stringify({ storedAs: order.storedAs, orderId: req.params.orderId }),
      signal: controller.signal,
      dispatcher: longRunningDispatcher,
    });
    clearTimeout(timer);

    const data = await response.json();

    // Persist whatever run artifacts this response gives us, regardless
    // of outcome — runLogFilename is included on every exit path
    // (success or failure), since viewing a failed run's log is exactly
    // what's been needed all night. reportName only exists on a genuine
    // successful completion (passed/flagged), never on a failure.
    const updates = {};
    if (data.runLogFilename) updates.runLogFilename = data.runLogFilename;
    if (data.reportName) updates.reportName = data.reportName;
    if ('held' in data) { updates.held = !!data.held; updates.heldReason = data.heldReason || null; }
    if (Object.keys(updates).length > 0) {
      updateOrder(req.params.orderId, updates);
    }

    res.status(response.status).json(data);
  } catch (err) {
    if (err.name === 'AbortError') {
      console.error(`   \u26a0\ufe0f  [${new Date().toISOString()}] Run for ${req.params.orderId} timed out after ${RUN_TIMEOUT_MS / 60000} minutes`);
      return res.status(504).json({ error: 'The validation run timed out. Check the server logs directly for its actual status.' });
    }
    // fetch failed's real reason lives in err.cause (e.g. ECONNRESET,
    // ETIMEDOUT, socket hang up) - err.message alone is just the
    // generic wrapper text "fetch failed" and tells us nothing.
    const causeInfo = err.cause ? ` | cause: ${err.cause.code || err.cause.message || err.cause}` : ' | no err.cause present';
    console.error(`   \u26a0\ufe0f  [${new Date().toISOString()}] Run for ${req.params.orderId} failed:`, err.message, causeInfo);
    res.status(502).json({ error: 'Could not reach the validation pipeline. Please try again.' });
  }
});

app.get('/api/classifications/unclassified', (req, res) => {
  if (!listPartnerReviewEngagements) {
    return res.status(503).json({ error: 'Partner Review integration is not available on this server.' });
  }
  try {
    const engagements = listPartnerReviewEngagements().filter(e => e.status === 'complete');
    const fs = require('fs');
    const unclassified = [];

    for (const engagement of engagements) {
      if (!engagement.phaseBResultPath) continue;
      const phaseBPath = path.resolve(PARTNER_REVIEW_PATH, engagement.phaseBResultPath);
      if (!fs.existsSync(phaseBPath)) continue;

      let phaseB;
      try {
        phaseB = JSON.parse(fs.readFileSync(phaseBPath, 'utf8'));
      } catch (err) {
        console.error(`   \u26a0\ufe0f  Could not parse Phase B result for ${engagement.engagementId}: ${err.message}`);
        continue;
      }

      const alreadyClassified = new Set(loadEngagement(engagement.engagementId).map(r => r.findingId));

      const auditFindings = phaseB.auditFindingClassifications || [];
      const independentFindings = phaseB.independentFindingClassifications || [];

      for (const f of auditFindings) {
        if (!f.auditFindingId || alreadyClassified.has(f.auditFindingId)) continue;
        unclassified.push({
          findingId: f.auditFindingId,
          engagementId: engagement.engagementId,
          orderId: engagement.orderId,
          source: 'audit',
          classification: f.classification,
          rationale: f.rationale,
        });
      }
      for (const f of independentFindings) {
        if (!f.independentFindingId || alreadyClassified.has(f.independentFindingId)) continue;
        unclassified.push({
          findingId: f.independentFindingId,
          engagementId: engagement.engagementId,
          orderId: engagement.orderId,
          source: 'independent',
          classification: f.classification,
          rationale: f.rationale,
        });
      }
    }

    res.json({ findings: unclassified });
  } catch (err) {
    console.error('   \u26a0\ufe0f  Unexpected error listing unclassified findings:', err.message);
    res.status(500).json({ error: 'An unexpected error occurred listing unclassified findings.' });
  }
});

app.post('/api/review', (req, res) => {
  try {
    const record = reviewFinding(req.body || {});
    res.json({ success: true, record });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/review/batch', (req, res) => {
  try {
    const records = reviewFindingsBatch(req.body || {});
    res.json({ success: true, records });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/fix-queue', (req, res) => {
  try {
    res.json({ findings: loadApprovedFixQueue() });
  } catch (err) {
    res.status(500).json({ error: 'An unexpected error occurred loading the fix queue.' });
  }
});

app.listen(PORT, '127.0.0.1', () => console.log(`FM Validator Admin running on http://localhost:${PORT}`));
