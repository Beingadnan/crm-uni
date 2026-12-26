/**
 * Success Mentorix CRM: add this file to the "syncLeads" Apps Script project (next to Code.gs).
 *
 * 1. Script properties (Project settings > Script properties), set by you, never in code:
 *      CRM_URL         https://crm.successmentorix.com
 *      CRM_SECRET      the same value as CRM_INTAKE_SECRET in Vercel
 *      CRM_CRON_SECRET the same value as CRM_CRON_SECRET in Vercel
 * 2. In Code.gs, right after a new Meta lead is appended to the Leads tab, call:
 *      forwardToCrm_(lead)   // lead = the object you already build for the row
 * 3. Add a time-driven trigger: crmTick, every 5 minutes.
 *
 * The sheet keeps its own copy for two weeks as a backup.
 */

function forwardToCrm_(l) {
  var p = PropertiesService.getScriptProperties();
  var url = p.getProperty('CRM_URL');
  var secret = p.getProperty('CRM_SECRET');
  if (!url || !secret) return;
  var body = {
    secret: secret,
    lead: {
      kind: 'student',
      channel: 'meta',
      leadId: 'META-' + l.id,          // Meta's leadgen id: a retry never makes a second lead
      name: l.full_name || l.name,
      phone: l.phone_number || l.phone,
      email: l.email,
      city: l.city,
      state: l.state,
      courseName: l.course,
      qualification: l.qualification,
      campaign: l.campaign_name,
      adSet: l.adset_name,
      adName: l.ad_name,
      formName: l.form_name,
      answers: l.answers || {}
    }
  };
  try {
    var res = UrlFetchApp.fetch(url + '/api/intake', {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify(body),
      muteHttpExceptions: true
    });
    if (res.getResponseCode() >= 300) console.warn('CRM said ' + res.getResponseCode() + ' for lead ' + l.id);
  } catch (e) {
    console.warn('CRM not reachable for lead ' + l.id + ': ' + e);
  }
}

/** Every 5 minutes: flags late first calls and gives out waiting leads. */
function crmTick() {
  var p = PropertiesService.getScriptProperties();
  var url = p.getProperty('CRM_URL');
  var secret = p.getProperty('CRM_CRON_SECRET');
  if (!url || !secret) return;
  UrlFetchApp.fetch(url + '/api/cron/tick', {
    method: 'post',
    headers: { 'x-crm-secret': secret },
    muteHttpExceptions: true
  });
}

/* ------------------------------------------------------------------
 * Google Sheet sync: send rows from any sheet tab to the CRM.
 *
 * 1. Open the sheet whose rows should go to the CRM (the old CRM sheet, or a tab
 *    another tool fills). Extensions > Apps Script, paste this file, set the same
 *    Script properties as above (CRM_URL, CRM_SECRET).
 * 2. Reload the sheet. A "CRM" menu appears: "Send new rows to the CRM now".
 * 3. Optional: Triggers > Add trigger > syncSheetToCrm, time-driven, every 10 minutes.
 *
 * Headers it understands (any order, case doesn't matter): Name, Mobile/Phone, WhatsApp,
 * Email, City, State, Course, University, Qualification, Session/Intake, Campaign,
 * Ad set, Ad, Source, Notes, Campus, Parent name, Parent mobile, Relation, and any
 * custom field by its key from CRM Settings > Custom fields.
 * A column called "CRM" is added: each sent row gets its CRM reference, so rows are
 * sent once. A row the CRM already has (same mobile) joins the existing student.
 * ------------------------------------------------------------------ */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('CRM').addItem('Send new rows to the CRM now', 'syncSheetToCrm').addToUi();
}

function syncSheetToCrm() {
  var p = PropertiesService.getScriptProperties();
  var url = p.getProperty('CRM_URL');
  var secret = p.getProperty('CRM_SECRET');
  if (!url || !secret) throw new Error('Set CRM_URL and CRM_SECRET in Script properties first');
  var sheet = SpreadsheetApp.getActiveSheet();
  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(20000)) return;
  try {
    var values = sheet.getDataRange().getValues();
    if (values.length < 2) return;
    var head = values[0].map(function (h) { return String(h).trim().toLowerCase(); });
    var crmCol = head.indexOf('crm');
    if (crmCol < 0) {
      crmCol = head.length;
      sheet.getRange(1, crmCol + 1).setValue('CRM');
    }
    var pick = function (row, names) {
      for (var i = 0; i < names.length; i++) {
        var c = head.indexOf(names[i]);
        if (c >= 0 && row[c] !== '' && row[c] != null) return String(row[c]).trim();
      }
      return undefined;
    };
    var known = ['name', 'full name', 'student name', 'mobile', 'phone', 'phone number', 'whatsapp', 'email', 'city', 'state', 'course', 'university',
      'qualification', 'session', 'intake', 'campaign', 'ad set', 'adset', 'ad', 'ad name', 'source', 'notes', 'remarks', 'campus', 'parent name',
      'parent mobile', 'parent phone', 'relation', 'crm'];
    var sent = 0, failed = 0;
    var ssId = SpreadsheetApp.getActiveSpreadsheet().getId();
    for (var r = 1; r < values.length; r++) {
      var row = values[r];
      if (row[crmCol]) continue; // already sent
      var phone = pick(row, ['mobile', 'phone', 'phone number']);
      var email = pick(row, ['email']);
      if (!phone && !email) continue;
      var custom = {};
      head.forEach(function (h, i) {
        if (known.indexOf(h) < 0 && /^[a-z][a-z0-9_]{0,39}$/.test(h) && row[i] !== '') custom[h] = String(row[i]);
      });
      var body = {
        secret: secret,
        lead: {
          kind: 'student',
          channel: (pick(row, ['source']) || 'import').toLowerCase(),
          // sheet + tab + row: sending the same row twice never makes a second lead
          leadId: 'SHEET-' + ssId + '-' + sheet.getSheetId() + '-' + (r + 1),
          name: pick(row, ['name', 'full name', 'student name']),
          phone: phone,
          whatsapp: pick(row, ['whatsapp']),
          email: email,
          city: pick(row, ['city']),
          state: pick(row, ['state']),
          courseName: pick(row, ['course']),
          university: pick(row, ['university']),
          qualification: pick(row, ['qualification']),
          intake: pick(row, ['session', 'intake']),
          campaign: pick(row, ['campaign']),
          adSet: pick(row, ['ad set', 'adset']),
          adName: pick(row, ['ad', 'ad name']),
          notes: pick(row, ['notes', 'remarks']),
          campus: pick(row, ['campus']),
          parentName: pick(row, ['parent name']),
          parentPhone: pick(row, ['parent mobile', 'parent phone']),
          parentRelation: pick(row, ['relation']),
          custom: custom
        }
      };
      try {
        var res = UrlFetchApp.fetch(url + '/api/intake', { method: 'post', contentType: 'application/json', payload: JSON.stringify(body), muteHttpExceptions: true });
        var out = JSON.parse(res.getContentText() || '{}');
        if (res.getResponseCode() < 300 && out.ok) {
          sheet.getRange(r + 1, crmCol + 1).setValue(out.ref ? '#' + out.ref : (out.duplicate ? 'already in CRM' : 'sent'));
          sent++;
        } else {
          sheet.getRange(r + 1, crmCol + 1).setNote('CRM: ' + (out.error || res.getResponseCode()));
          failed++;
        }
      } catch (e) {
        failed++;
      }
      if (sent + failed >= 300) break; // stay inside Apps Script's time limit; the next run continues
    }
    if (sent || failed) SpreadsheetApp.getActiveSpreadsheet().toast(sent + ' sent to the CRM' + (failed ? ', ' + failed + ' failed (see notes)' : ''), 'CRM');
  } finally {
    lock.releaseLock();
  }
}
