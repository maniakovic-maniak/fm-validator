const { Resend } = require('resend');
const fs = require('fs');
const path = require('path');

function escHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// FIX: found via a real run — new Resend(process.env.RESEND_API_KEY) used
// to run unconditionally at module-load time (top-level code), so simply
// require()-ing this file crashed the entire process the instant
// RESEND_API_KEY wasn't set, before any actual validation work ran at
// all — notification is an ancillary feature that fires only after the
// real work is already done, and its absence should never be able to
// block the core pipeline. Constructed lazily instead, only when a
// notification is actually about to be sent.
let _resend = null;
function getResendClient() {
  if (!_resend) _resend = new Resend(process.env.RESEND_API_KEY);
  return _resend;
}

async function sendNotification(outcome) {
  // FIX: graceful skip instead of a crash when notifications aren't
  // configured — logs a clear, one-line reason rather than an
  // unhandled exception with a stack trace pointing into node_modules.
  if (!process.env.RESEND_API_KEY) {
    console.log('   (Skipping email notification — RESEND_API_KEY not set in .env. The report itself was still built and saved normally.)');
    return;
  }
  const {
    originalName,
    outputName,
    totalIssues,
    needsAttention
  } = outcome;

  const isClean = needsAttention === 0;

  const subject = isClean
    ? `✅ Validated — no issues: ${escHtml(originalName)}`
    : `⚠️  Validated — ${needsAttention} item${needsAttention > 1 ? 's' : ''} need attention: ${escHtml(originalName)}`;

  // Wording matters here: this product never modifies the client's file —
  // it only flags, attributes root causes, and proposes actions. Earlier
  // copy said "auto-fixed", left over from a pre-v4 architecture that was
  // deliberately abandoned. Client-facing text claiming automatic fixes
  // that never actually happen is a real accuracy problem, not just stale
  // wording — fixed to describe what the product actually does.
  const attentionBlock = needsAttention > 0
    ? `<p style="color:#F5A623"><strong>⚠️ ${needsAttention} item${needsAttention > 1 ? 's' : ''} flagged for your review — nothing in your file has been changed.</strong><br>Open the Processed Report tab in the file for exact cell locations and suggested actions.</p>`
    : `<p style="color:#5DCAA5"><strong>✅ No issues were flagged. Your file has not been modified.</strong></p>`;

  const html = `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="color-scheme" content="dark only">
<meta name="supported-color-schemes" content="dark only">
<title>Processed complete</title>
<!--[if mso]>
<noscript>
<xml>
<o:OfficeDocumentSettings>
<o:PixelsPerInch>96</o:PixelsPerInch>
</o:OfficeDocumentSettings>
</xml>
</noscript>
<style>table {border-collapse: collapse;}</style>
<![endif]-->
<style>
  body, table, td { margin: 0; padding: 0; }
  img { border: 0; line-height: 100%; outline: none; text-decoration: none; }
  table { border-collapse: collapse !important; }
  body { height: 100% !important; width: 100% !important; }

  .body-bg { background-color: #05070d; }
  .card-bg { background-color: #0d1018; }
  .text-primary { color: #eef1f8; }
  .text-secondary { color: #a9b1c4; }
  .text-muted { color: #7d8598; }
  .border-hair { border-color: rgba(233,237,245,0.14); }
  .footer-bg { background-color: #0a0c12; }
  .accent { color: #5DCAA5; }

  @media screen and (max-width: 600px) {
    .email-container { width: 100% !important; }
    .fluid-padding { padding-left: 24px !important; padding-right: 24px !important; }
  }
</style>
</head>
<body class="body-bg" style="margin:0; padding:0; background-color:#05070d; font-family: Arial, Helvetica, sans-serif;">

<center class="body-bg" style="width:100%; background-color:#05070d;">
  <!--[if mso]>
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" align="center">
  <tr><td>
  <![endif]-->

  <table role="presentation" class="email-container" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:600px; margin:0 auto;">

    <tr>
      <td class="fluid-padding" style="padding:36px 32px 24px 32px; text-align:left;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0">
          <tr>
            <td style="background-color:#3d8b85; padding:8px 12px; font-family: Georgia, 'Times New Roman', serif; font-style:italic; font-size:16px; color:#ffffff;">fx</td>
            <td style="background-color:#16171A; padding:8px 16px; font-family: Arial, Helvetica, sans-serif; font-weight:bold; font-size:16px; color:#ffffff; letter-spacing:0.5px;">PlsFx</td>
          </tr>
        </table>
      </td>
    </tr>

    <tr>
      <td class="fluid-padding" style="padding:0 32px 32px 32px;">
        <table role="presentation" class="card-bg" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color:#0d1018; border-radius:12px;">
          <tr>
            <td class="fluid-padding" style="padding:36px 40px 40px 40px;">
              <p class="accent" style="margin:0 0 18px 0; font-family: 'Courier New', Courier, monospace; font-size:12px; font-weight:bold; letter-spacing:1px; text-transform:uppercase; color:#5DCAA5;">PROCESSED COMPLETE</p>
              <p class="text-secondary" style="margin:0 0 8px 0; font-family: Arial, Helvetica, sans-serif; font-size:15px; line-height:1.6; color:#a9b1c4;"><strong class="text-primary" style="color:#eef1f8;">File:</strong> ${escHtml(originalName)}</p>
              <p class="text-secondary" style="margin:0 0 18px 0; font-family: Arial, Helvetica, sans-serif; font-size:15px; line-height:1.6; color:#a9b1c4;"><strong class="text-primary" style="color:#eef1f8;">Output:</strong> ${escHtml(outputName)}</p>
              <hr class="border-hair" style="border:none;border-top:1px solid rgba(233,237,245,0.14);margin:18px 0">
              <p class="text-secondary" style="margin:0 0 8px 0; font-family: Arial, Helvetica, sans-serif; font-size:15px; line-height:1.6; color:#a9b1c4;"><strong class="text-primary" style="color:#eef1f8;">Total issues found:</strong> ${totalIssues}</p>
              <p class="text-secondary" style="margin:0 0 18px 0; font-family: Arial, Helvetica, sans-serif; font-size:15px; line-height:1.6; color:#a9b1c4;"><strong class="text-primary" style="color:#eef1f8;">Needs attention:</strong> ${needsAttention}</p>
              <hr class="border-hair" style="border:none;border-top:1px solid rgba(233,237,245,0.14);margin:18px 0">
              <div style="font-family: Arial, Helvetica, sans-serif; font-size:15px; line-height:1.6;">${attentionBlock}</div>
              <p class="text-secondary" style="margin:20px 0 0 0; font-family: Arial, Helvetica, sans-serif; font-size:14px; line-height:1.6; color:#a9b1c4;">The report is stored on the server. Download it from the admin dashboard.</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>

    <tr>
      <td class="footer-bg fluid-padding" style="background-color:#0a0c12; padding:24px 32px;">
        <p class="text-muted" style="margin:0; font-family: 'Courier New', Courier, monospace; font-size:11px; line-height:1.6; color:#7d8598;">&copy; Copyright 2026 BIRDHOUSE TRADING PTY LTD. - All Rights Reserved / ABN: 61692125616</p>
      </td>
    </tr>

  </table>

  <!--[if mso]>
  </td></tr>
  </table>
  <![endif]-->
</center>

</body>
</html>
  `;

  // FIX: found via investigating a report that email notifications had
  // stopped arriving despite the console always logging "Notification
  // sent" afterward. That log line only ever confirmed this call
  // didn't throw — it never confirmed Resend genuinely delivered the
  // email. Wrapped in a try/catch (there was none anywhere in this
  // chain before) so a real send failure is visible with Resend's
  // actual error detail, instead of either crashing the whole pipeline
  // (this call has no wrapper at its own call site either) or being
  // indistinguishable from genuine success. Also logs Resend's own
  // response id on success. Now sending from a verified custom domain
  // (plsfx.ai) — the earlier sandbox-sender delivery restriction
  // ('onboarding@resend.dev' could only reach the account's own
  // verified email) no longer applies.
  let sendResult;
  try {
    sendResult = await getResendClient().emails.send({
      from: 'PLSFX model review <no-reply@report.plsfx.ai>',
      to: process.env.NOTIFY_EMAIL,
      subject,
      html
    });
  } catch (e) {
    console.error(`   ⚠️  Email notification failed to send: ${e.message}`);
    console.error(`   ⚠️  (Notification failure does not affect the report itself — it was already built and uploaded. If this keeps happening, check: NOTIFY_EMAIL is set to a real address, and the plsfx.ai domain is still showing Verified in the Resend dashboard.)`);
    return;
  }

  if (sendResult && sendResult.error) {
    // The Resend SDK can also return an error object in the response
    // body rather than throwing — confirmed worth checking separately
    // from the try/catch above, since not every failure mode raises.
    console.error(`   ⚠️  Email notification was not accepted by Resend: ${JSON.stringify(sendResult.error)}`);
    return;
  }

  console.log(`Notification sent: ${subject}${sendResult && sendResult.data && sendResult.data.id ? ` (Resend id: ${sendResult.data.id})` : ''}`);
}

/**
 * Order confirmation email (template 1, drafted in the implementation
 * plan) — sent to the customer immediately after a successful order.
 * Reuses the exact same resilience pattern as sendNotification() above:
 * graceful skip if unconfigured, and checking both a thrown exception
 * and the response's own .error field, since Resend can fail either way.
 */
async function sendOrderConfirmation(order, idempotencyKey) {
  if (!process.env.RESEND_API_KEY) {
    console.log('   (Skipping order confirmation email — RESEND_API_KEY not set.)');
    return { error: 'Email delivery unavailable' };
  }
  const { orderId, fullName, originalName, grandTotal } = order;
  const subject = `Your order ${escHtml(orderId)} has been received`;
  const totalDisplay = `AU$${grandTotal.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const html = `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="color-scheme" content="dark only">
<meta name="supported-color-schemes" content="dark only">
<title>Order confirmed</title>
<!--[if mso]>
<noscript>
<xml>
<o:OfficeDocumentSettings>
<o:PixelsPerInch>96</o:PixelsPerInch>
</o:OfficeDocumentSettings>
</xml>
</noscript>
<style>table {border-collapse: collapse;}</style>
<![endif]-->
<style>
  body, table, td { margin: 0; padding: 0; }
  img { border: 0; line-height: 100%; outline: none; text-decoration: none; }
  table { border-collapse: collapse !important; }
  body { height: 100% !important; width: 100% !important; }

  .body-bg { background-color: #05070d; }
  .card-bg { background-color: #0d1018; }
  .text-primary { color: #eef1f8; }
  .text-secondary { color: #a9b1c4; }
  .text-muted { color: #7d8598; }
  .border-hair { border-color: rgba(233,237,245,0.14); }
  .footer-bg { background-color: #0a0c12; }
  .accent { color: #5DCAA5; }

  @media screen and (max-width: 600px) {
    .email-container { width: 100% !important; }
    .fluid-padding { padding-left: 24px !important; padding-right: 24px !important; }
  }
</style>
</head>
<body class="body-bg" style="margin:0; padding:0; background-color:#05070d; font-family: Arial, Helvetica, sans-serif;">

<center class="body-bg" style="width:100%; background-color:#05070d;">
  <!--[if mso]>
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" align="center">
  <tr><td>
  <![endif]-->

  <table role="presentation" class="email-container" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:600px; margin:0 auto;">

    <tr>
      <td class="fluid-padding" style="padding:36px 32px 24px 32px; text-align:left;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0">
          <tr>
            <td style="background-color:#3d8b85; padding:8px 12px; font-family: Georgia, 'Times New Roman', serif; font-style:italic; font-size:16px; color:#ffffff;">fx</td>
            <td style="background-color:#16171A; padding:8px 16px; font-family: Arial, Helvetica, sans-serif; font-weight:bold; font-size:16px; color:#ffffff; letter-spacing:0.5px;">PlsFx</td>
          </tr>
        </table>
      </td>
    </tr>

    <tr>
      <td class="fluid-padding" style="padding:0 32px 32px 32px;">
        <table role="presentation" class="card-bg" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color:#0d1018; border-radius:12px;">
          <tr>
            <td class="fluid-padding" style="padding:36px 40px 40px 40px;">
              <p class="accent" style="margin:0 0 18px 0; font-family: 'Courier New', Courier, monospace; font-size:12px; font-weight:bold; letter-spacing:1px; text-transform:uppercase; color:#5DCAA5;">ORDER CONFIRMED</p>
              <p class="text-primary" style="margin:0 0 18px 0; font-family: Arial, Helvetica, sans-serif; font-size:16px; line-height:1.6; color:#eef1f8;">Hi ${escHtml(fullName)},</p>
              <p class="text-secondary" style="margin:0 0 18px 0; font-family: Arial, Helvetica, sans-serif; font-size:15px; line-height:1.6; color:#a9b1c4;">Thanks for submitting <strong>${escHtml(originalName)}</strong> for review. Your order ID is <strong>${escHtml(orderId)}</strong> - keep this for reference.</p>
              <p class="text-primary" style="margin:0 0 18px 0; font-family: Arial, Helvetica, sans-serif; font-size:15px; line-height:1.6; color:#eef1f8;">Total charged: ${totalDisplay}</p>
              <p class="text-secondary" style="margin:0 0 18px 0; font-family: Arial, Helvetica, sans-serif; font-size:15px; line-height:1.6; color:#a9b1c4;">Your model is now queued for automated processing. We will check the generated report before emailing it to you. Estimated report delivery is 1–2 business days, depending on the file. Timing can vary.</p>
              <p class="text-secondary" style="margin:0 0 18px 0; font-family: Arial, Helvetica, sans-serif; font-size:15px; line-height:1.6; color:#a9b1c4;">If you have a deadline or need an update, email <a href="mailto:support@plsfx.ai">support@plsfx.ai</a> or reply to this email.</p>

              <p class="text-secondary" style="margin:28px 0 0 0; font-family: Arial, Helvetica, sans-serif; font-size:15px; line-height:1.6; color:#a9b1c4;">- The PlsFx team</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>

    <tr>
      <td class="footer-bg fluid-padding" style="background-color:#0a0c12; padding:24px 32px;">
        <p class="text-muted" style="margin:0; font-family: 'Courier New', Courier, monospace; font-size:11px; line-height:1.6; color:#7d8598;">&copy; Copyright 2026 BIRDHOUSE TRADING PTY LTD. - All Rights Reserved / ABN: 61692125616</p>
      </td>
    </tr>

  </table>

  <!--[if mso]>
  </td></tr>
  </table>
  <![endif]-->
</center>

</body>
</html>
  `;

  let sendResult;
  try {
    sendResult = await getResendClient().emails.send({
      from: 'PLSFX model review <no-reply@report.plsfx.ai>',
      to: order.email,
      replyTo: 'support@plsfx.ai',
      subject,
      html
    }, idempotencyKey ? { idempotencyKey } : undefined);
  } catch (e) {
    console.error(`   ⚠️  Order confirmation email failed to send: ${e.message}`);
    return { error: 'Email delivery unavailable' };
  }
  if (sendResult && sendResult.error) {
    console.error(`   ⚠️  Order confirmation email was not accepted by Resend: ${JSON.stringify(sendResult.error)}`);
    return { error: 'Email delivery unavailable' };
  }
  console.log(`Order confirmation sent: ${subject}${sendResult && sendResult.data && sendResult.data.id ? ` (Resend id: ${sendResult.data.id})` : ''}`);
  return { success: true };
}

/**
 * Report-ready email (template 2, drafted in the implementation plan) —
 * sent manually from the admin dashboard once a run completes, with the
 * actual generated report attached. Reuses the same resilience pattern
 * as every other email function here.
 */
async function sendReportReadyEmail(order) {
  if (!process.env.RESEND_API_KEY) {
    console.log('   (Skipping report-ready email — RESEND_API_KEY not set.)');
    return { skipped: true };
  }
  if (!order.reportName) {
    console.error('   \u26a0\ufe0f  Cannot send report-ready email — order has no reportName.');
    return { error: 'No report available for this order yet.' };
  }
  // Dual-report: send the client-facing report when this order has one; fall back to the
  // internal report so orders built before the dual-report change (no clientReportName) and
  // runs where the client builder failed still send the internal report.
  const sendName = order.clientReportName || order.reportName;
  const reportPath = path.join(__dirname, '..', 'processed', path.basename(sendName));
  if (!fs.existsSync(reportPath)) {
    console.error(`   \u26a0\ufe0f  Cannot send report-ready email — report file not found on disk: ${reportPath}`);
    return { error: 'Report file no longer exists on disk.' };
  }

  const { orderId, fullName, originalName } = order;
  const subject = `Your report for ${escHtml(originalName)} is ready`;
  const html = `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="color-scheme" content="dark only">
<meta name="supported-color-schemes" content="dark only">
<title>Your report is ready</title>
<!--[if mso]>
<noscript>
<xml>
<o:OfficeDocumentSettings>
<o:PixelsPerInch>96</o:PixelsPerInch>
</o:OfficeDocumentSettings>
</xml>
</noscript>
<style>table {border-collapse: collapse;}</style>
<![endif]-->
<style>
  body, table, td { margin: 0; padding: 0; }
  img { border: 0; line-height: 100%; outline: none; text-decoration: none; }
  table { border-collapse: collapse !important; }
  body { height: 100% !important; width: 100% !important; }

  .body-bg { background-color: #05070d; }
  .card-bg { background-color: #0d1018; }
  .text-primary { color: #eef1f8; }
  .text-secondary { color: #a9b1c4; }
  .text-muted { color: #7d8598; }
  .border-hair { border-color: rgba(233,237,245,0.14); }
  .footer-bg { background-color: #0a0c12; }
  .accent { color: #5DCAA5; }

  @media screen and (max-width: 600px) {
    .email-container { width: 100% !important; }
    .fluid-padding { padding-left: 24px !important; padding-right: 24px !important; }
  }
</style>
</head>
<body class="body-bg" style="margin:0; padding:0; background-color:#05070d; font-family: Arial, Helvetica, sans-serif;">

<center class="body-bg" style="width:100%; background-color:#05070d;">
  <!--[if mso]>
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" align="center">
  <tr><td>
  <![endif]-->

  <table role="presentation" class="email-container" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:600px; margin:0 auto;">

    <tr>
      <td class="fluid-padding" style="padding:36px 32px 24px 32px; text-align:left;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0">
          <tr>
            <td style="background-color:#3d8b85; padding:8px 12px; font-family: Georgia, 'Times New Roman', serif; font-style:italic; font-size:16px; color:#ffffff;">fx</td>
            <td style="background-color:#16171A; padding:8px 16px; font-family: Arial, Helvetica, sans-serif; font-weight:bold; font-size:16px; color:#ffffff; letter-spacing:0.5px;">PlsFx</td>
          </tr>
        </table>
      </td>
    </tr>

    <tr>
      <td class="fluid-padding" style="padding:0 32px 32px 32px;">
        <table role="presentation" class="card-bg" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color:#0d1018; border-radius:12px;">
          <tr>
            <td class="fluid-padding" style="padding:36px 40px 40px 40px;">
              <p class="accent" style="margin:0 0 18px 0; font-family: 'Courier New', Courier, monospace; font-size:12px; font-weight:bold; letter-spacing:1px; text-transform:uppercase; color:#5DCAA5;">REPORT READY</p>
              <p class="text-primary" style="margin:0 0 18px 0; font-family: Arial, Helvetica, sans-serif; font-size:16px; line-height:1.6; color:#eef1f8;">Hi ${escHtml(fullName)},</p>
              <p class="text-secondary" style="margin:0 0 18px 0; font-family: Arial, Helvetica, sans-serif; font-size:15px; line-height:1.6; color:#a9b1c4;">Your review for <strong>${escHtml(originalName)}</strong> (order ${escHtml(orderId)}) is complete - the full report is attached.</p>
              <p class="text-secondary" style="margin:0 0 18px 0; font-family: Arial, Helvetica, sans-serif; font-size:15px; line-height:1.6; color:#a9b1c4;">Inside you'll find a structured review across five sections - Executive Summary, Action Register, Output &amp; Risk Map, Evidence &amp; Testing, and Scope, Method &amp; Definitions - covering everything found during formula-level review.</p>
              <p class="text-secondary" style="margin:0 0 18px 0; font-family: Arial, Helvetica, sans-serif; font-size:15px; line-height:1.6; color:#a9b1c4;">If you have any questions about a specific finding, just reply to this email.</p>

              <p class="text-secondary" style="margin:28px 0 0 0; font-family: Arial, Helvetica, sans-serif; font-size:15px; line-height:1.6; color:#a9b1c4;">- The PlsFx team</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>

    <tr>
      <td class="footer-bg fluid-padding" style="background-color:#0a0c12; padding:24px 32px;">
        <p class="text-muted" style="margin:0; font-family: 'Courier New', Courier, monospace; font-size:11px; line-height:1.6; color:#7d8598;">&copy; Copyright 2026 BIRDHOUSE TRADING PTY LTD. - All Rights Reserved / ABN: 61692125616</p>
      </td>
    </tr>

  </table>

  <!--[if mso]>
  </td></tr>
  </table>
  <![endif]-->
</center>

</body>
</html>
  `;

  let sendResult;
  try {
    sendResult = await getResendClient().emails.send({
      from: 'PLSFX model review <no-reply@report.plsfx.ai>',
      to: order.email,
      replyTo: 'support@plsfx.ai',
      subject,
      html,
      attachments: [{
        filename: path.basename(sendName),
        content: fs.readFileSync(reportPath),
      }],
    });
  } catch (e) {
    console.error(`   \u26a0\ufe0f  Report-ready email failed to send: ${e.message}`);
    return { error: e.message };
  }
  if (sendResult && sendResult.error) {
    console.error(`   \u26a0\ufe0f  Report-ready email was not accepted by Resend: ${JSON.stringify(sendResult.error)}`);
    return { error: JSON.stringify(sendResult.error) };
  }
  console.log(`Report-ready email sent: ${subject}${sendResult && sendResult.data && sendResult.data.id ? ` (Resend id: ${sendResult.data.id})` : ''}`);
  return { success: true };
}

/**
 * Admin new-order notification — same pattern as the existing new-run
 * notifications, sent to NOTIFY_EMAIL rather than the customer.
 */
async function sendAdminOrderNotification(order, idempotencyKey) {
  if (!process.env.RESEND_API_KEY) {
    console.log('   (Skipping admin order notification — RESEND_API_KEY not set.)');
    return { error: 'Email delivery unavailable' };
  }
  const { orderId, fullName, company, originalName, grandTotal } = order;
  const subject = `New order: ${escHtml(orderId)} — ${escHtml(originalName)}`;
  const totalDisplay = `AU$${grandTotal.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const html = `
    <div style="font-family:Arial,sans-serif;max-width:520px">
      <h2 style="color:#1A2B4A">${order.paymentReviewRequired ? 'PAID ORDER HELD — source needs attention' : 'New submission form order'}</h2>
      ${order.paymentReviewRequired ? `<p>${escHtml(order.heldReason)}</p>` : ''}
      <p><strong>Order ID:</strong> ${escHtml(orderId)}</p>
      <p><strong>Customer:</strong> ${escHtml(fullName)} (${escHtml(company)})</p>
      <p><strong>File:</strong> ${escHtml(originalName)}</p>
      <p><strong>Total:</strong> ${totalDisplay}</p>
    </div>
  `;

  let sendResult;
  try {
    sendResult = await getResendClient().emails.send({
      from: 'PLSFX model review <no-reply@report.plsfx.ai>',
      to: process.env.NOTIFY_EMAIL,
      subject,
      html
    }, idempotencyKey ? { idempotencyKey } : undefined);
  } catch (e) {
    console.error(`   ⚠️  Admin order notification failed to send: ${e.message}`);
    return { error: 'Email delivery unavailable' };
  }
  if (sendResult && sendResult.error) {
    console.error(`   ⚠️  Admin order notification was not accepted by Resend: ${JSON.stringify(sendResult.error)}`);
    return { error: 'Email delivery unavailable' };
  }
  console.log(`Admin order notification sent: ${subject}${sendResult && sendResult.data && sendResult.data.id ? ` (Resend id: ${sendResult.data.id})` : ''}`);
  return { success: true };
}

/**
 * Demo request email — sends the sample report (a swappable, fixed-path
 * file, not tied to any real customer order) to whoever requested a demo
 * via the website's "Request a Demo" form.
 */
async function sendDemoRequestEmail(demoRequest) {
  if (!process.env.RESEND_API_KEY) {
    console.log('   (Skipping demo request email — RESEND_API_KEY not set.)');
    return { skipped: true };
  }
  // Fixed path, deliberately - swap this one file for a new sample report
  // whenever it's refreshed, no code change needed (keep the .pdf extension).
  const samplePath = path.join(__dirname, '..', 'assets', 'demo-report.pdf');
  if (!fs.existsSync(samplePath)) {
    console.error(`   \u26a0\ufe0f  Cannot send demo request email — sample report not found: ${samplePath}`);
    return { error: 'Sample report file not found on disk.' };
  }

  const { name, email } = demoRequest;
  const subject = `Your PlsFx sample model review`;
  const html = `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="color-scheme" content="dark only">
<meta name="supported-color-schemes" content="dark only">
<title>Your sample report</title>
<!--[if mso]>
<noscript>
<xml>
<o:OfficeDocumentSettings>
<o:PixelsPerInch>96</o:PixelsPerInch>
</o:OfficeDocumentSettings>
</xml>
</noscript>
<style>table {border-collapse: collapse;}</style>
<![endif]-->
<style>
  body, table, td { margin: 0; padding: 0; }
  img { border: 0; line-height: 100%; outline: none; text-decoration: none; }
  table { border-collapse: collapse !important; }
  body { height: 100% !important; width: 100% !important; }

  .body-bg { background-color: #05070d; }
  .card-bg { background-color: #0d1018; }
  .text-primary { color: #eef1f8; }
  .text-secondary { color: #a9b1c4; }
  .text-muted { color: #7d8598; }
  .border-hair { border-color: rgba(233,237,245,0.14); }
  .footer-bg { background-color: #0a0c12; }
  .accent { color: #5DCAA5; }

  @media screen and (max-width: 600px) {
    .email-container { width: 100% !important; }
    .fluid-padding { padding-left: 24px !important; padding-right: 24px !important; }
  }
</style>
</head>
<body class="body-bg" style="margin:0; padding:0; background-color:#05070d; font-family: Arial, Helvetica, sans-serif;">

<center class="body-bg" style="width:100%; background-color:#05070d;">
  <!--[if mso]>
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" align="center">
  <tr><td>
  <![endif]-->

  <table role="presentation" class="email-container" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:600px; margin:0 auto;">

    <tr>
      <td class="fluid-padding" style="padding:36px 32px 24px 32px; text-align:left;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0">
          <tr>
            <td style="background-color:#3d8b85; padding:8px 12px; font-family: Georgia, 'Times New Roman', serif; font-style:italic; font-size:16px; color:#ffffff;">fx</td>
            <td style="background-color:#16171A; padding:8px 16px; font-family: Arial, Helvetica, sans-serif; font-weight:bold; font-size:16px; color:#ffffff; letter-spacing:0.5px;">PlsFx</td>
          </tr>
        </table>
      </td>
    </tr>

    <tr>
      <td class="fluid-padding" style="padding:0 32px 32px 32px;">
        <table role="presentation" class="card-bg" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color:#0d1018; border-radius:12px;">
          <tr>
            <td class="fluid-padding" style="padding:36px 40px 40px 40px;">
              <p class="accent" style="margin:0 0 18px 0; font-family: 'Courier New', Courier, monospace; font-size:12px; font-weight:bold; letter-spacing:1px; text-transform:uppercase; color:#5DCAA5;">SAMPLE REPORT</p>
              <p class="text-primary" style="margin:0 0 18px 0; font-family: Arial, Helvetica, sans-serif; font-size:16px; line-height:1.6; color:#eef1f8;">Hi ${escHtml(name)},</p>
              <p class="text-secondary" style="margin:0 0 18px 0; font-family: Arial, Helvetica, sans-serif; font-size:15px; line-height:1.6; color:#a9b1c4;">Thanks for your interest in PlsFx. Attached is a sample model review report, showing the kind of structured, formula-level review our pipeline produces.</p>
              <p class="text-secondary" style="margin:0 0 18px 0; font-family: Arial, Helvetica, sans-serif; font-size:15px; line-height:1.6; color:#a9b1c4;">Inside you'll find a real example of the report structure - including the Executive Summary, Action Register, Output &amp; Risk Map, Evidence &amp; Testing, and Scope, Method &amp; Definitions.</p>
              <p class="text-secondary" style="margin:0 0 18px 0; font-family: Arial, Helvetica, sans-serif; font-size:15px; line-height:1.6; color:#a9b1c4;">If you'd like to talk through how this could work for your own models, just reply to this email.</p>

              <p class="text-secondary" style="margin:28px 0 0 0; font-family: Arial, Helvetica, sans-serif; font-size:15px; line-height:1.6; color:#a9b1c4;">- The PlsFx team</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>

    <tr>
      <td class="footer-bg fluid-padding" style="background-color:#0a0c12; padding:24px 32px;">
        <p class="text-muted" style="margin:0; font-family: 'Courier New', Courier, monospace; font-size:11px; line-height:1.6; color:#7d8598;">&copy; Copyright 2026 BIRDHOUSE TRADING PTY LTD. - All Rights Reserved / ABN: 61692125616</p>
      </td>
    </tr>

  </table>

  <!--[if mso]>
  </td></tr>
  </table>
  <![endif]-->
</center>

</body>
</html>
  `;

  let sendResult;
  try {
    sendResult = await getResendClient().emails.send({
      from: 'PLSFX model review <no-reply@report.plsfx.ai>',
      to: email,
      replyTo: 'support@plsfx.ai',
      subject,
      html,
      attachments: [{
        filename: 'PlsFx-sample-report.pdf',
        content: fs.readFileSync(samplePath),
      }],
    });
  } catch (e) {
    console.error(`   \u26a0\ufe0f  Demo request email failed to send: ${e.message}`);
    return { error: e.message };
  }
  if (sendResult && sendResult.error) {
    console.error(`   \u26a0\ufe0f  Demo request email was not accepted by Resend: ${JSON.stringify(sendResult.error)}`);
    return { error: JSON.stringify(sendResult.error) };
  }
  console.log(`Demo request email sent to ${email}${sendResult && sendResult.data && sendResult.data.id ? ` (Resend id: ${sendResult.data.id})` : ''}`);
  return { success: true };
}

/**
 * Order status update email - sent whenever an order's status changes to
 * one of the three real states below. A single, unified function rather
 * than three near-duplicate ones, since only the label/body copy differs
 * between them - everything else (header, card, footer, resilience
 * pattern) is identical, matching every other email in this file.
 *
 * status must be one of: 'pending_review', 'in_review', 'review_complete'
 */
const ORDER_STATUS_CONTENT = {
  payment_failed: {
    label: 'PAYMENT UNSUCCESSFUL',
    subject: () => 'Your PLSFX payment was unsuccessful',
    body: intent => `<p>Hi ${escHtml(intent.fullName)},</p><p>Stripe has confirmed that your payment was unsuccessful. No paid review order was created. Return to <a href="https://plsfx.ai">PLSFX</a> to upload your model and try again, or contact <a href="mailto:support@plsfx.ai">support@plsfx.ai</a>.</p><p>Checkout reference: ${escHtml(intent.id)}</p>`,
  },
  payment_review_required: {
    label: 'PAYMENT RECEIVED — REVIEW REQUIRED',
    subject: order => `Your payment for ${escHtml(order.orderId)} needs our attention`,
    body: order => `<p>Hi ${escHtml(order.fullName)},</p><p>Your payment has been received for order ${escHtml(order.orderId)}. We are holding the review because the uploaded source could not be verified. Please contact <a href="mailto:support@plsfx.ai">support@plsfx.ai</a> with this order number. Please do not pay again.</p>`,
  },
  pending_review: {
    label: 'PENDING REVIEW',
    subject: (order) => `Your order ${escHtml(order.orderId)} is pending review`,
    body: (order) => `
      <p class="text-primary" style="margin:0 0 18px 0; font-family: Arial, Helvetica, sans-serif; font-size:16px; line-height:1.6; color:#eef1f8;">Hi ${escHtml(order.fullName)},</p>
      <p class="text-secondary" style="margin:0 0 18px 0; font-family: Arial, Helvetica, sans-serif; font-size:15px; line-height:1.6; color:#a9b1c4;">Your submission of <strong>${escHtml(order.originalName)}</strong> (order ${escHtml(order.orderId)}) has been received and is now queued for review.</p>
      <p class="text-secondary" style="margin:0 0 18px 0; font-family: Arial, Helvetica, sans-serif; font-size:15px; line-height:1.6; color:#a9b1c4;">Estimated report delivery is 1–2 business days, depending on the file. Timing can vary. If you have a deadline or need an update, email <a href="mailto:support@plsfx.ai">support@plsfx.ai</a>.</p>
    `,
  },
  in_review: {
    label: 'IN REVIEW',
    subject: (order) => `Your order ${escHtml(order.orderId)} is now in review`,
    body: (order) => `
      <p class="text-primary" style="margin:0 0 18px 0; font-family: Arial, Helvetica, sans-serif; font-size:16px; line-height:1.6; color:#eef1f8;">Hi ${escHtml(order.fullName)},</p>
      <p class="text-secondary" style="margin:0 0 18px 0; font-family: Arial, Helvetica, sans-serif; font-size:15px; line-height:1.6; color:#a9b1c4;"><strong>${escHtml(order.originalName)}</strong> (order ${escHtml(order.orderId)}) is now in review and being processed.</p>
      <p class="text-secondary" style="margin:0 0 18px 0; font-family: Arial, Helvetica, sans-serif; font-size:15px; line-height:1.6; color:#a9b1c4;">We'll email you again as soon as this is complete.</p>
    `,
  },
  review_complete: {
    label: 'REPORT PREPARED',
    subject: (order) => `Your report for ${escHtml(order.originalName)} is awaiting final checks`,
    body: (order) => `
      <p class="text-primary" style="margin:0 0 18px 0; font-family: Arial, Helvetica, sans-serif; font-size:16px; line-height:1.6; color:#eef1f8;">Hi ${escHtml(order.fullName)},</p>
      <p class="text-secondary" style="margin:0 0 18px 0; font-family: Arial, Helvetica, sans-serif; font-size:15px; line-height:1.6; color:#a9b1c4;">Automated processing of <strong>${escHtml(order.originalName)}</strong> (order ${escHtml(order.orderId)}) is complete and your report has been prepared.</p>
      <p class="text-secondary" style="margin:0 0 18px 0; font-family: Arial, Helvetica, sans-serif; font-size:15px; line-height:1.6; color:#a9b1c4;">We will check the report before emailing it to you. If you have a deadline or need an update, email <a href="mailto:support@plsfx.ai">support@plsfx.ai</a>.</p>
    `,
  },
};

async function sendOrderStatusUpdateEmail(order, status, idempotencyKey) {
  const content = ORDER_STATUS_CONTENT[status];
  if (!content) {
    console.error(`   \u26a0\ufe0f  Cannot send order status email - unrecognized status: ${status}`);
    return { error: `Unrecognized status: ${status}` };
  }
  if (!process.env.RESEND_API_KEY) {
    console.log(`   (Skipping order status email [${status}] — RESEND_API_KEY not set.)`);
    return { skipped: true };
  }

  const subject = content.subject(order);
  const html = `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="color-scheme" content="dark only">
<meta name="supported-color-schemes" content="dark only">
<title>${content.label}</title>
<!--[if mso]>
<noscript>
<xml>
<o:OfficeDocumentSettings>
<o:PixelsPerInch>96</o:PixelsPerInch>
</o:OfficeDocumentSettings>
</xml>
</noscript>
<style>table {border-collapse: collapse;}</style>
<![endif]-->
<style>
  body, table, td { margin: 0; padding: 0; }
  img { border: 0; line-height: 100%; outline: none; text-decoration: none; }
  table { border-collapse: collapse !important; }
  body { height: 100% !important; width: 100% !important; }

  .body-bg { background-color: #05070d; }
  .card-bg { background-color: #0d1018; }
  .text-primary { color: #eef1f8; }
  .text-secondary { color: #a9b1c4; }
  .text-muted { color: #7d8598; }
  .border-hair { border-color: rgba(233,237,245,0.14); }
  .footer-bg { background-color: #0a0c12; }
  .accent { color: #5DCAA5; }

  @media screen and (max-width: 600px) {
    .email-container { width: 100% !important; }
    .fluid-padding { padding-left: 24px !important; padding-right: 24px !important; }
  }
</style>
</head>
<body class="body-bg" style="margin:0; padding:0; background-color:#05070d; font-family: Arial, Helvetica, sans-serif;">

<center class="body-bg" style="width:100%; background-color:#05070d;">
  <!--[if mso]>
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" align="center">
  <tr><td>
  <![endif]-->

  <table role="presentation" class="email-container" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:600px; margin:0 auto;">

    <tr>
      <td class="fluid-padding" style="padding:36px 32px 24px 32px; text-align:left;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0">
          <tr>
            <td style="background-color:#3d8b85; padding:8px 12px; font-family: Georgia, 'Times New Roman', serif; font-style:italic; font-size:16px; color:#ffffff;">fx</td>
            <td style="background-color:#16171A; padding:8px 16px; font-family: Arial, Helvetica, sans-serif; font-weight:bold; font-size:16px; color:#ffffff; letter-spacing:0.5px;">PlsFx</td>
          </tr>
        </table>
      </td>
    </tr>

    <tr>
      <td class="fluid-padding" style="padding:0 32px 32px 32px;">
        <table role="presentation" class="card-bg" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color:#0d1018; border-radius:12px;">
          <tr>
            <td class="fluid-padding" style="padding:36px 40px 40px 40px;">
              <p class="accent" style="margin:0 0 18px 0; font-family: 'Courier New', Courier, monospace; font-size:12px; font-weight:bold; letter-spacing:1px; text-transform:uppercase; color:#5DCAA5;">${content.label}</p>
              ${content.body(order)}
              <p class="text-secondary" style="margin:28px 0 0 0; font-family: Arial, Helvetica, sans-serif; font-size:15px; line-height:1.6; color:#a9b1c4;">- The PlsFx team</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>

    <tr>
      <td class="footer-bg fluid-padding" style="background-color:#0a0c12; padding:24px 32px;">
        <p class="text-muted" style="margin:0; font-family: 'Courier New', Courier, monospace; font-size:11px; line-height:1.6; color:#7d8598;">&copy; Copyright 2026 BIRDHOUSE TRADING PTY LTD. - All Rights Reserved / ABN: 61692125616</p>
      </td>
    </tr>

  </table>

  <!--[if mso]>
  </td></tr>
  </table>
  <![endif]-->
</center>

</body>
</html>
  `;

  let sendResult;
  try {
    sendResult = await getResendClient().emails.send({
      from: 'PLSFX model review <no-reply@report.plsfx.ai>',
      to: order.email,
      replyTo: 'support@plsfx.ai',
      subject,
      html,
    }, idempotencyKey ? { idempotencyKey } : undefined);
  } catch (e) {
    console.error(`   \u26a0\ufe0f  Order status email [${status}] failed to send: ${e.message}`);
    return { error: e.message };
  }
  if (sendResult && sendResult.error) {
    console.error(`   \u26a0\ufe0f  Order status email [${status}] was not accepted by Resend: ${JSON.stringify(sendResult.error)}`);
    return { error: JSON.stringify(sendResult.error) };
  }
  console.log(`Order status email [${status}] sent: ${subject}${sendResult && sendResult.data && sendResult.data.id ? ` (Resend id: ${sendResult.data.id})` : ''}`);
  return { success: true };
}

function stripeNotifications() {
  return {
    failure: (intent, key) => sendOrderStatusUpdateEmail(intent, 'payment_failed', key),
    confirmation: (order, key) => sendOrderConfirmation(order, key),
    admin: (order, key) => sendAdminOrderNotification(order, key),
    pending: (order, key) => sendOrderStatusUpdateEmail(order, 'pending_review', key),
    paymentIssue: (order, key) => sendOrderStatusUpdateEmail(order, 'payment_review_required', key),
  };
}
module.exports = { stripeNotifications, sendNotification, sendOrderConfirmation, sendReportReadyEmail, sendAdminOrderNotification, sendDemoRequestEmail, sendOrderStatusUpdateEmail };
