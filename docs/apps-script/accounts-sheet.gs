/**
 * Board OS ← "Andreal Accounts 26-27" (Invoice Responses tab)
 *
 * Paste this whole file into the accounts sheet: Extensions → Apps Script (replace any sample code), then:
 *   1. Deploy → New deployment → type "Web app"
 *        Execute as: Me      Who has access: Anyone
 *      → Deploy → Authorize access (choose your Google account → Advanced → Go to project → Allow).
 *   2. Deploy → Manage deployments → copy the Web app URL (ends in /exec) into WEB_APP_URL below, save.
 *   3. Reload the sheet → menu Board OS → Copy link (allow the extra permission once).
 *      A "Board OS link" box opens: click Copy link, then paste it in
 *      Board OS → Settings → Integrations → Accounts sheet → Connect.
 *
 * The link contains a secret token; without it the web app returns nothing. Read-only: it never changes the sheet.
 * It also sends Board OS emails (alert digest, board pack) from this Google account — Hugging Face blocks email ports,
 * so Board OS posts the email here over HTTPS. Run "authorizeMail" once in the editor to allow sending.
 * To cut access, run "resetToken" (then paste the new link in Board OS) or archive the deployment.
 */
const TAB = 'Invoice Responses';
const WEB_APP_URL = ''; // Deploy → Manage deployments → Web app URL (…/exec)

function doGet(e) {
  const token = PropertiesService.getScriptProperties().getProperty('BOARD_OS_TOKEN');
  if (!token || !e || !e.parameter || e.parameter.token !== token) return json_({ error: 'unauthorized' });
  if (e.parameter.feed === 'sheets') return json_(readSheets_(JSON.parse(e.parameter.specs || '[]')));
  if (e.parameter.feed === 'accounts') return json_(readAccounts_(e.parameter.tabs));

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(TAB);
  if (!sh) return json_({ error: 'tab not found: ' + TAB });
  const tz = ss.getSpreadsheetTimeZone();
  const lastCol = sh.getLastColumn();
  const header = sh.getRange(1, 1, 1, lastCol).getDisplayValues()[0].map(String);

  // The tab has thousands of empty formula rows: find the last row with a Job Number or Invoice No.
  const jobCol = header.indexOf('Job Number') + 1, invCol = header.indexOf('Invoice No') + 1;
  const n = sh.getLastRow() - 1;
  if (n < 1) return json_({ header: header, rows: [] });
  const keyA = sh.getRange(2, jobCol, n, 1).getValues(), keyB = sh.getRange(2, invCol, n, 1).getValues();
  let last = 0;
  for (let i = n - 1; i >= 0; i--) if (String(keyA[i][0]).trim() || String(keyB[i][0]).trim()) { last = i + 1; break; }
  if (!last) return json_({ header: header, rows: [] });

  const rows = sh.getRange(2, 1, last, lastCol).getValues()
    .filter(function (r) { return String(r[jobCol - 1]).trim() || String(r[invCol - 1]).trim(); })
    .map(function (r) {
      return r.map(function (v) { return v instanceof Date ? Utilities.formatDate(v, tz, 'yyyy-MM-dd') : v; });
    });
  return json_({ sheet: TAB, fetchedAt: new Date().toISOString(), header: header, rows: rows });
}

/**
 * Generic read-only feed for other Board OS sheets (HR attendance, leave, appraisal, hiring…).
 * specs = [{ key, id, tab, skip }] where tab is 'first', 'month' (this + last month's attendance tab), 'all' (every tab
 * except those matching the skip regex) or an exact tab name.
 * The sheets must be shared with the account that deployed this script.
 */
function readSheets_(specs) {
  const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const m = Number(Utilities.formatDate(new Date(), 'Asia/Kolkata', 'M')) - 1;
  const out = { fetchedAt: new Date().toISOString(), sheets: {} };
  specs.slice(0, 20).forEach(function (spec) {
    try {
      const ss = SpreadsheetApp.openById(spec.id);
      const sheets = ss.getSheets();
      const names = sheets.map(function (sh) { return sh.getName(); });
      let picked = [];
      if (spec.tab === 'month') {
        [0, 1].forEach(function (off) {
          const mon = months[(m - off + 12) % 12];
          const name = names.filter(function (n) { return /att/i.test(n) && n.toLowerCase().indexOf(mon) === 0; })[0];
          if (name) picked.push(name);
        });
      } else if (spec.tab === 'all') {
        const skip = spec.skip ? new RegExp(spec.skip, 'i') : null;
        picked = names.filter(function (n) { return !skip || !skip.test(n); }).slice(0, 12);
      } else if (spec.tab && spec.tab !== 'first') {
        if (names.indexOf(spec.tab) >= 0) picked.push(spec.tab);
      } else {
        picked.push(names[0]);
      }
      out.sheets[spec.key] = {
        title: ss.getName(),
        tabs: names,
        picked: picked.map(function (name) {
          const values = ss.getSheetByName(name).getDataRange().getDisplayValues().slice(0, 400).map(function (r) { return r.slice(0, 70); });
          while (values.length && values[values.length - 1].join('') === '') values.pop();
          return { name: name, values: values };
        }),
      };
    } catch (err) {
      out.sheets[spec.key] = { error: String(err && err.message || err) };
    }
  });
  return out;
}

/**
 * Full named tabs of THIS accounts workbook, for Board OS Cashflow / Accounts.
 * Default tabs: Payment Response (collections), Current Yr Payment Dues (this-year receivables), Outstanding (old dues).
 * Reads every data row (no 400-row cap) and formats date cells as yyyy-MM-dd; trailing empty rows are dropped.
 */
function readAccounts_(tabsParam) {
  var want = [];
  try { want = JSON.parse(tabsParam || '[]'); } catch (err) {}
  if (!want.length) want = ['Payment Response', 'Current Yr Payment Dues', 'Outstanding'];
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var tz = ss.getSpreadsheetTimeZone();
  var out = { fetchedAt: new Date().toISOString(), tabs: {} };
  want.forEach(function (name) {
    var sh = ss.getSheetByName(name);
    if (!sh) { out.tabs[name] = { error: 'tab not found' }; return; }
    var lastCol = sh.getLastColumn(), lastRow = sh.getLastRow();
    var header = lastCol ? sh.getRange(1, 1, 1, lastCol).getDisplayValues()[0].map(String) : [];
    var rows = [];
    if (lastRow > 1 && lastCol) {
      rows = sh.getRange(2, 1, lastRow - 1, lastCol).getValues().map(function (r) {
        return r.map(function (v) { return v instanceof Date ? Utilities.formatDate(v, tz, 'yyyy-MM-dd') : v; });
      });
      while (rows.length && rows[rows.length - 1].join('') === '') rows.pop();
    }
    out.tabs[name] = { header: header, rows: rows };
  });
  return out;
}

function boardOsLink_() {
  const props = PropertiesService.getScriptProperties();
  let token = props.getProperty('BOARD_OS_TOKEN');
  if (!token) { token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, ''); props.setProperty('BOARD_OS_TOKEN', token); }
  const url = WEB_APP_URL || ScriptApp.getService().getUrl();
  if (!url || !/\/exec$/.test(url)) throw new Error('Set WEB_APP_URL to the Web app URL from Deploy → Manage deployments (it ends in /exec).');
  return url + '?token=' + token;
}

/** Opens a box in the sheet with the link and a Copy button (menu Board OS → Copy link). */
function copyBoardOsLink() {
  const link = boardOsLink_();
  const html = HtmlService.createHtmlOutput(
    '<div style="font:13px Arial">Paste this in Board OS → Settings → Integrations → Accounts sheet → Connect.<br><br>' +
    '<input id="l" readonly style="width:100%;padding:6px" value="' + link + '"><br><br>' +
    '<button id="b" style="padding:6px 14px" onclick="var l=document.getElementById(\'l\');l.focus();l.select();' +
    'document.execCommand(\'copy\');this.textContent=\'Copied ✓\'">Copy link</button></div>'
  ).setWidth(620).setHeight(150);
  SpreadsheetApp.getUi().showModalDialog(html, 'Board OS link');
}

/** Adds a Board OS menu to the sheet (Board OS → Copy link). */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Board OS').addItem('Copy link', 'copyBoardOsLink').addToUi();
}

function showBoardOsLink() {
  Logger.log(boardOsLink_());
}

function resetToken() {
  PropertiesService.getScriptProperties().deleteProperty('BOARD_OS_TOKEN');
  boardOsLink_();
}

/** Board OS → email (POST {action:'mail', to, subject, html}). Same secret token as the read link. */
function doPost(e) {
  const token = PropertiesService.getScriptProperties().getProperty('BOARD_OS_TOKEN');
  if (!token || !e || !e.parameter || e.parameter.token !== token) return json_({ error: 'unauthorized' });
  let body;
  try { body = JSON.parse((e.postData && e.postData.contents) || '{}'); } catch (err) { return json_({ error: 'bad request' }); }
  if (body.action !== 'mail') return json_({ error: 'unknown action' });
  const to = String(body.to || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean).slice(0, 25);
  if (!to.length || !body.subject) return json_({ error: 'missing to or subject' });
  MailApp.sendEmail({ to: to.join(','), subject: String(body.subject).slice(0, 250), htmlBody: String(body.html || ''), name: String(body.name || 'Board OS') });
  return json_({ ok: true, sent: to.length, remainingToday: MailApp.getRemainingDailyQuota() });
}

/** Run once from the editor (Run ▶) to give this script permission to send email. */
function authorizeMail() {
  Logger.log('Emails left today: ' + MailApp.getRemainingDailyQuota());
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
