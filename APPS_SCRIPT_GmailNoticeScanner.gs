// ============================================================================
// CloudGST — Gmail Notice Scanner (Email B / Alag Gmail ID ke liye)
// ============================================================================
// SETUP (Sirf 1 baar, 60 second):
//   1. Jis Gmail ID par saare GST notices aate hain, usse https://script.google.com kholein.
//   2. "+ New project" par click karein -> purana code hata kar yeh poora code paste karein.
//   3. Neeche CLOUDGST_WEBAPP_URL me apna CloudGST Apps Script Web App URL (.../exec) paste karein
//      (agar CloudGST app ke Sync Setup se copy kiya hai to URL pehle se bhara hoga!).
//   4. Save (Ctrl+S) karein.
//   5. Upar function dropdown me "setupNoticeTrigger" select karein aur "Run" dabayein.
//   6. Permission popup me Allow kar dein — bas! Har 15 minute me Gmail auto-scan hoga
//      aur naya GST Notice aate hi aapki Sheet + CloudGST App me "🔔 Notice" dikhne lagega!
// ============================================================================

var CLOUDGST_WEBAPP_URL = 'PASTE_YOUR_CLOUDGST_WEB_APP_URL_HERE';
var CLOUDGST_SYNC_SECRET = ''; // Optional: sirf tab bharein agar Sheet Apps Script me SYNC_SECRET set hai
var SCAN_LOOKBACK_DAYS = 14;   // Pehli baar kitne din purane emails check karein (default: 14 din)
var GMAIL_LABEL_NAME = 'CloudGST-Noticed';

var GST_NOTICE_FORMS_ = [
  { re: /\bREG[-\s]?17\b/i,      label: 'REG-17 (Show Cause - Cancellation)' },
  { re: /\bREG[-\s]?31\b/i,      label: 'REG-31 (Suspension Notice)' },
  { re: /\bREG[-\s]?03\b/i,      label: 'REG-03 (Clarification Notice)' },
  { re: /\bREG[-\s]?19\b/i,      label: 'REG-19 (Cancellation Order)' },
  { re: /\bGSTR[-\s]?3A\b/i,     label: 'GSTR-3A (Non-Filer Notice)' },
  { re: /\bASMT[-\s]?10\b/i,     label: 'ASMT-10 (Scrutiny Intimation)' },
  { re: /\bDRC[-\s]?01A\b/i,     label: 'DRC-01A (Tax Intimation)' },
  { re: /\bDRC[-\s]?01B\b/i,     label: 'DRC-01B (GSTR-1/3B Mismatch)' },
  { re: /\bDRC[-\s]?01C\b/i,     label: 'DRC-01C (ITC 2B/3B Mismatch)' },
  { re: /\bDRC[-\s]?01\b/i,      label: 'DRC-01 (Demand / SCN)' },
  { re: /\bDRC[-\s]?07\b/i,      label: 'DRC-07 (Demand Order)' },
  { re: /\bRFD[-\s]?08\b/i,      label: 'RFD-08 (Refund SCN)' },
  { re: /\bADT[-\s]?01\b/i,      label: 'ADT-01 (Audit Notice)' },
  { re: /\bCMP[-\s]?05\b/i,      label: 'CMP-05 (Composition SCN)' }
];

var GST_STRONG_NOTICE_RE_ = /show\s+cause\s+notice|\bSCN\b|notice\s+for\s+seeking\s+clarification|intimation\s+of\s+discrepanc|cancellation\s+of\s+registration|suspension\s+of\s+registration|defaulter\s+notice|personal\s+hearing|demand\s+notice|notice\s+issued\s+under|order\s+of\s+cancellation|intimation\s+under\s+section|notice\s+under\s+section/i;

var GST_IGNORE_RE_ = /\bOTP\b|one\s+time\s+password|verification\s+code|successfully\s+filed|return\s+has\s+been\s+filed|gstr-?2b\s+has\s+been\s+generated|challan\s+generated|payment\s+successful|password\s+(has\s+been\s+)?reset|forgot\s+password|welcome\s+to\s+gst|gst\s+newsletter|advisory\s+on\s+gst/i;

var GST_SENDER_RE_ = /gst\.gov\.in|gstn\.org\.in|cbic\.gov\.in|icegate\.gov\.in|gov\.in/i;
var GSTIN_RE_ = /\b([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z])\b/g;

function formatNoticeDateIst_(dateObj) {
  try {
    return Utilities.formatDate(dateObj || new Date(), 'Asia/Kolkata', 'dd-MMM-yyyy');
  } catch (e) {
    return '';
  }
}

function classifyGstNoticeEmail_(subject, body, from) {
  var subj = String(subject || '').trim();
  var text = String(body || '').replace(/\s+/g, ' ').trim();
  var fromStr = String(from || '').trim();
  var combined = subj + '\n' + text.slice(0, 6000);

  // 1) Specific GST notice form code? (Highest confidence)
  var detectedType = '';
  for (var i = 0; i < GST_NOTICE_FORMS_.length; i++) {
    if (GST_NOTICE_FORMS_[i].re.test(combined)) {
      detectedType = GST_NOTICE_FORMS_[i].label;
      break;
    }
  }

  // 2) Exclude non-notice transactional emails (OTP, filing receipt, challan) unless a strict notice form matched
  if (!detectedType && GST_IGNORE_RE_.test(combined)) {
    return null;
  }

  // 3) Check strong notice keywords (from GST/govt sender OR with valid GSTIN in email)
  if (!detectedType && GST_STRONG_NOTICE_RE_.test(combined)) {
    var fromGst = GST_SENDER_RE_.test(fromStr);
    if (fromGst || /\bGST\b|GSTIN|GSTR/i.test(combined)) {
      if (/show\s+cause|\bSCN\b/i.test(combined)) detectedType = 'Show Cause Notice';
      else if (/clarification/i.test(combined)) detectedType = 'Clarification Notice';
      else if (/discrepanc/i.test(combined)) detectedType = 'Discrepancy Notice';
      else if (/cancellation/i.test(combined)) detectedType = 'Cancellation Notice';
      else if (/suspension/i.test(combined)) detectedType = 'Suspension Notice';
      else if (/hearing/i.test(combined)) detectedType = 'Personal Hearing Notice';
      else if (/demand/i.test(combined)) detectedType = 'Demand Notice';
      else detectedType = 'GST Notice';
    }
  }

  if (!detectedType) return null;

  // 4) Extract GSTIN (from subject first, then body)
  var gstin = '';
  var mSubj = subj.toUpperCase().match(/\b[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/);
  if (mSubj) {
    gstin = mSubj[0];
  } else {
    var upperBody = text.slice(0, 8000).toUpperCase();
    GSTIN_RE_.lastIndex = 0;
    var mBody = GSTIN_RE_.exec(upperBody);
    if (mBody) gstin = mBody[1];
  }

  // Extract Trade/Legal Name hint if available
  var firmHint = '';
  var mFirm = text.match(/(?:Trade\s*Name|Legal\s*Name|M\/s\.?|Taxpayer\s*Name)\s*[:\-]?\s*([A-Z0-9][A-Z0-9 &.,'-]{2,60})/i);
  if (mFirm && mFirm[1]) {
    firmHint = mFirm[1].replace(/\s+(?:GSTIN|ARN|Notice|Date|Reference|Sub|Dear).*$/i, '').trim();
  }

  // Require either a valid GSTIN or GST government sender so random spam never leaks in
  if (!gstin && !GST_SENDER_RE_.test(fromStr)) return null;

  return {
    noticeType: detectedType,
    gstin: gstin,
    firmHint: firmHint,
    subject: subj.slice(0, 180),
    fromEmail: fromStr.slice(0, 120)
  };
}

function getProcessedIds_() {
  var raw = PropertiesService.getScriptProperties().getProperty('CG_PROCESSED_MSG_IDS') || '[]';
  try {
    var arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch (e) {
    return [];
  }
}

function saveProcessedIds_(arr) {
  // Keep <= 350 IDs (~6.6 KB JSON) so PropertiesService never hits its 9 KB per-property limit
  var trimmed = arr.slice(-350);
  PropertiesService.getScriptProperties().setProperty('CG_PROCESSED_MSG_IDS', JSON.stringify(trimmed));
}

function getOrCreateLabel_(name) {
  try {
    return GmailApp.getUserLabelByName(name) || GmailApp.createLabel(name);
  } catch (e) {
    return null;
  }
}

function collectPendingGstNotices_() {
  var days = Math.max(1, Number(SCAN_LOOKBACK_DAYS) || 14);
  var query = 'newer_than:' + days + 'd (' +
    'from:gst.gov.in OR from:gstn.org.in OR from:cbic.gov.in OR ' +
    '"Show Cause Notice" OR "REG-17" OR "REG-03" OR "REG-31" OR "GSTR-3A" OR ' +
    '"ASMT-10" OR "DRC-01" OR "DRC-07" OR "Notice for Seeking Clarification" OR "Intimation of Discrepancy"' +
    ')';

  var processedArr = getProcessedIds_();
  var processedSet = {};
  for (var p = 0; p < processedArr.length; p++) processedSet[processedArr[p]] = true;

  var threads = GmailApp.search(query, 0, 80);
  var found = [];

  for (var t = 0; t < threads.length; t++) {
    var msgs = threads[t].getMessages();
    for (var m = 0; m < msgs.length; m++) {
      var msg = msgs[m];
      var msgId = String(msg.getId() || '');
      if (!msgId || processedSet[msgId]) continue;

      var info = classifyGstNoticeEmail_(msg.getSubject(), msg.getPlainBody(), msg.getFrom());
      if (!info) continue;

      found.push({
        messageId: msgId,
        gstin: info.gstin,
        firmHint: info.firmHint,
        noticeType: info.noticeType,
        noticeDate: formatNoticeDateIst_(msg.getDate()),
        subject: info.subject,
        fromEmail: info.fromEmail,
        _thread: threads[t]
      });
    }
  }
  return { notices: found, processedArr: processedArr };
}

/**
 * Main scheduled function (har 15 minute me trigger se chalta hai)
 */
function scanGmailForGstNotices() {
  if (!CLOUDGST_WEBAPP_URL || CLOUDGST_WEBAPP_URL.indexOf('PASTE_YOUR_') >= 0 || CLOUDGST_WEBAPP_URL.indexOf('script.google.com') < 0) {
    throw new Error('Pehle CLOUDGST_WEBAPP_URL me apna CloudGST Web App URL (.../exec) paste karein!');
  }

  var scan = collectPendingGstNotices_();
  if (!scan.notices.length) {
    Logger.log('CloudGST Notice Scanner: Koi naya GST Notice email nahi mila.');
    return { status: 'ok', found: 0 };
  }

  var payloadNotices = [];
  for (var i = 0; i < scan.notices.length; i++) {
    var n = scan.notices[i];
    payloadNotices.push({
      messageId: n.messageId,
      gstin: n.gstin,
      firmHint: n.firmHint,
      noticeType: n.noticeType,
      noticeDate: n.noticeDate,
      subject: n.subject,
      fromEmail: n.fromEmail
    });
  }

  var payload = {
    action: 'reportGstNotices',
    notices: payloadNotices
  };
  if (CLOUDGST_SYNC_SECRET) payload.syncSecret = CLOUDGST_SYNC_SECRET;

  var resp = UrlFetchApp.fetch(CLOUDGST_WEBAPP_URL, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(payload),
    followRedirects: true,
    muteHttpExceptions: true
  });

  var code = resp.getResponseCode();
  var bodyText = resp.getContentText();
  Logger.log('CloudGST response (' + code + '): ' + bodyText.slice(0, 500));

  var parsed = null;
  try { parsed = JSON.parse(bodyText); } catch (e) {}
  if (code < 200 || code >= 300 || !parsed || parsed.status !== 'ok') {
    throw new Error('CloudGST sync fail hua (HTTP ' + code + '): ' + bodyText.slice(0, 200));
  }

  // Sirf successful sync ke baad processed mark karein + Gmail label lagayein
  var label = getOrCreateLabel_(GMAIL_LABEL_NAME);
  for (var j = 0; j < scan.notices.length; j++) {
    scan.processedArr.push(scan.notices[j].messageId);
    if (label && scan.notices[j]._thread) {
      try { label.addToThread(scan.notices[j]._thread); } catch (le) {}
    }
  }
  saveProcessedIds_(scan.processedArr);

  Logger.log('CloudGST Notice Scanner DONE: sent=' + payloadNotices.length + ', matched=' + (parsed.matched || 0) + ', unmatched=' + (parsed.unmatched || 0));
  return parsed;
}

/**
 * 1-CLICK SETUP: Is function ko select karke "Run" dabayein (sirf 1 baar!)
 */
function setupNoticeTrigger() {
  removeNoticeTrigger();
  ScriptApp.newTrigger('scanGmailForGstNotices')
    .timeBased()
    .everyMinutes(15)
    .create();
  Logger.log('✅ 15-minute automatic trigger set ho gaya! Ab pehla scan chala rahe hain...');
  scanGmailForGstNotices();
}

/**
 * DRY-RUN TEST: Bina Sheet badle check karein ki Gmail me kaun se GST notices mile
 */
function testNoticeScan() {
  var scan = collectPendingGstNotices_();
  Logger.log('Total detected GST notices (last ' + SCAN_LOOKBACK_DAYS + ' days): ' + scan.notices.length);
  for (var i = 0; i < scan.notices.length; i++) {
    var n = scan.notices[i];
    Logger.log((i + 1) + '. [' + n.noticeDate + '] ' + n.noticeType + ' | GSTIN: ' + (n.gstin || 'N/A') + ' | ' + n.subject);
  }
}

/**
 * Trigger band karne ke liye
 */
function removeNoticeTrigger() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'scanGmailForGstNotices') {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  Logger.log('Purane scanGmailForGstNotices triggers hata diye gaye.');
}
