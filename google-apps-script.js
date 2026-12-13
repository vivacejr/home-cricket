/**
 * Cricket Scorer — Google Sheets backup
 *
 * Paste this into Extensions → Apps Script of a Google Sheet, then
 * Deploy → New deployment → Web app (Execute as: Me, Who has access: Anyone).
 * Put the /exec link into the app's Settings → Google backup.
 *
 * The "Matches" tab gets one readable row per match (plus the raw data in the
 * last column, which the app uses to restore). Don't edit the "data" column.
 */
const MATCHES = 'Matches';
const DELETED = 'Deleted';
const HEADERS = ['id', 'updatedAt', 'date', 'team1', 'team2', 'summary', 'result', 'data'];

function doGet() {
  return json_(readAll_());
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (body.action === 'sync') sync_(body);
    return json_(readAll_());
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

function sheet_(name, headers) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange(1, 1, sh.getMaxRows(), headers.length).setNumberFormat('@'); // keep everything as plain text
  }
  return sh;
}

function rows_(sh, width) {
  const n = sh.getLastRow() - 1;
  return n > 0 ? sh.getRange(2, 1, n, width).getValues() : [];
}

function readAll_() {
  const matches = [];
  rows_(sheet_(MATCHES, HEADERS), HEADERS.length).forEach(function (r) {
    try { matches.push(JSON.parse(r[7])); } catch (err) { /* skip broken rows */ }
  });
  const deleted = rows_(sheet_(DELETED, ['id', 'deletedAt']), 1).map(function (r) { return String(r[0]); });
  return { ok: true, matches: matches, deleted: deleted };
}

function sync_(body) {
  const m = sheet_(MATCHES, HEADERS);
  const d = sheet_(DELETED, ['id', 'deletedAt']);

  // Remember deletions so other devices drop those matches too.
  const delSet = {};
  rows_(d, 1).forEach(function (r) { delSet[String(r[0])] = true; });
  const newDels = [];
  (body.deleted || []).forEach(function (id) {
    id = String(id);
    if (!delSet[id]) { delSet[id] = true; newDels.push([id, new Date().toISOString()]); }
  });
  if (newDels.length) d.getRange(d.getLastRow() + 1, 1, newDels.length, 2).setNumberFormat('@').setValues(newDels);

  // Merge: keep whichever copy of each match was changed most recently.
  const byId = {};
  rows_(m, HEADERS.length).forEach(function (r) { byId[String(r[0])] = r; });
  (body.matches || []).forEach(function (match) {
    if (!match || !match.id) return;
    const id = String(match.id);
    const cur = byId[id];
    if (!cur || Number(match.updatedAt) > Number(cur[1])) byId[id] = row_(match);
  });

  const out = Object.keys(byId)
    .filter(function (id) { return !delSet[id]; })
    .map(function (id) { return byId[id]; });
  out.sort(function (a, b) {
    return (createdAt_(a) - createdAt_(b));
  });

  const old = m.getLastRow() - 1;
  if (old > 0) m.getRange(2, 1, old, HEADERS.length).clearContent();
  if (out.length) m.getRange(2, 1, out.length, HEADERS.length).setNumberFormat('@').setValues(out);
}

function row_(match) {
  const info = match._row || {};
  const copy = JSON.parse(JSON.stringify(match));
  delete copy._row;
  return [
    String(match.id), String(match.updatedAt || 0), info.date || '', info.team1 || '', info.team2 || '',
    info.summary || '', info.result || '', JSON.stringify(copy),
  ];
}

function createdAt_(row) {
  try { return Number(JSON.parse(row[7]).createdAt) || 0; } catch (err) { return 0; }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
