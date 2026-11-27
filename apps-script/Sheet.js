/*
 * Word scan — Google Sheets demo runner (Apps Script).
 * Reads the dummy data tabs and the ⚙️ settings, runs the scan, rebuilds the 7 tabs.
 * Menu: 🔎 Word scan → Run the scan / Negatives as a CSV file.
 */

// Data tabs are named like the CSV files, which is what File → Import → "Insert new sheet(s)" does.
var WS_DATA_TABS = {
  searchTerms: 'search_terms_daily',
  negatives: 'negative_keywords',
  campaigns: 'dim_campaigns',
  targets: 'targets_monthly'
};

var WS_FORMATS = {
  inr: '[>=10000000]"₹"##\\,##\\,##\\,##0;[>=100000]"₹"##\\,##\\,##0;"₹"#,##0',
  int: '#,##0',
  pct: '0%',
  pct1: '0.0%',
  dec1: '0.0',
  times: '0.00"×"',
  text: '@',
  bar: '0.00'   // never "@": a formula typed into a text cell stays text and the bar would not draw
};

function onOpen() {
  SpreadsheetApp.getUi().createMenu('🔎 Word scan')
    .addItem('Run the scan', 'runWordScan')
    .addItem('Negatives as a CSV file (Google Ads Editor)', 'exportNegativesCsv')
    .addToUi();
}

/* Runs everything and rebuilds the tabs. Returns the scan result (used by the tests). */
function runWordScan() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var run = wsScan_(ss);
  var tz = ss.getSpreadsheetTimeZone();
  var runAt = Utilities.formatDate(new Date(), tz, 'd MMM yyyy, HH:mm');
  var tabs = WordScanLayout.build(run.result, run.settings, runAt, { settingsErrors: run.errors, runLog: run.runLog });
  tabs.forEach(function (tab) {
    wsWriteTab_(ss, tab, WordScanLayout.TAB_NAMES.indexOf(tab.name));
  });
  ss.setActiveSheet(ss.getSheetByName(tabs[0].name));
  return run.result;
}

function exportNegativesCsv() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var run = wsScan_(ss);
  if (run.result.empty || !run.result.negatives.length) {
    SpreadsheetApp.getUi().alert('No negatives to export for this window.');
    return null;
  }
  var name = 'word-scan-negatives-' + run.result.end + '.csv';
  var file = DriveApp.createFile(name, WordScanCore.negativesCsv(run.result.negatives), 'text/csv');
  var html = HtmlService.createHtmlOutput(
    '<p style="font:14px Arial">Saved <b>' + name + '</b> to your Google Drive (' + run.result.negatives.length +
    ' negatives).</p><p style="font:14px Arial"><a href="' + file.getUrl() + '" target="_blank">Open it in Drive</a>, download it, ' +
    'then in Google Ads Editor use Account → Import → From file.</p>').setWidth(420).setHeight(150);
  SpreadsheetApp.getUi().showModalDialog(html, 'Negatives CSV ready');
  return file;
}

/* ---------- reading ---------- */

function wsScan_(ss) {
  var data = wsReadData_(ss);
  var sh = ss.getSheetByName(WordScanLayout.TAB_NAMES[6]);
  var saved = sh ? wsReadSettingsTab_(sh) : { rows: [], runLog: [] };
  var parsed = WordScanCore.settingsFromRows(saved.rows, WordScanSettings);
  var result = WordScanCore.scan(data, parsed.settings, { levels: ['account', 'campaign', 'adgroup'] });
  return { result: result, settings: parsed.settings, errors: parsed.errors, runLog: saved.runLog };
}

function wsReadData_(ss) {
  var tz = ss.getSpreadsheetTimeZone(), out = {};
  Object.keys(WS_DATA_TABS).forEach(function (key) {
    var sh = ss.getSheetByName(WS_DATA_TABS[key]);
    if (!sh) throw new Error('Missing data tab "' + WS_DATA_TABS[key] + '". Import data/' + WS_DATA_TABS[key] + '.csv with File → Import → Upload → Insert new sheet(s).');
    var values = sh.getDataRange().getValues();
    var head = (values.shift() || []).map(function (h) { return String(h).trim(); });
    out[key] = values.filter(function (r) { return r.join('') !== ''; }).map(function (r) {
      var o = {};
      head.forEach(function (h, j) {
        var v = r[j];
        // Sheets turns "2026-10-31" into a date; bring it back to YYYY-MM-DD
        if (v instanceof Date) v = Utilities.formatDate(v, tz, 'yyyy-MM-dd');
        o[h] = typeof v === 'number' ? v : String(v);
      });
      return o;
    });
  });
  return out;
}

/* Settings live in rows with a key in the hidden column; the run log sits under the "Run at" header. */
function wsReadSettingsTab_(sh) {
  var values = sh.getDataRange().getValues(), keyCol = WordScanLayout.SETTINGS_KEY_COL;
  var rows = [], runLog = [], inLog = false;
  values.forEach(function (r) {
    if (inLog) {
      if (String(r[0]).trim() === '') { inLog = false; return; }
      runLog.push(r.slice(0, WordScanLayout.LOG_HEADS.length).map(function (v) {
        return v instanceof Date ? Utilities.formatDate(v, 'UTC', 'd MMM yyyy, HH:mm') : v;
      }));
      return;
    }
    if (String(r[0]).trim() === WordScanLayout.LOG_HEADS[0]) { inLog = true; return; }
    var key = r.length > keyCol ? String(r[keyCol]).trim() : '';
    if (key) rows.push({ key: key, value: r[1] });
  });
  return { rows: rows, runLog: runLog };
}

/* ---------- writing one tab from the layout model ---------- */

function wsWriteTab_(ss, tab, index) {
  var S = WordScanLayout.STYLES;
  var sh = ss.getSheetByName(tab.name);
  if (!sh) sh = ss.insertSheet(tab.name, Math.min(Math.max(index, 0), ss.getSheets().length));
  var nRows = tab.rows.length, nCols = tab.widths.length;

  if (sh.getFilter()) sh.getFilter().remove();
  sh.setFrozenRows(0); sh.setFrozenColumns(0);
  if (sh.getMaxColumns() < nCols) sh.insertColumnsAfter(sh.getMaxColumns(), nCols - sh.getMaxColumns());
  if (sh.getMaxRows() < nRows + 5) sh.insertRowsAfter(sh.getMaxRows(), nRows + 5 - sh.getMaxRows());
  sh.showColumns(1, sh.getMaxColumns());
  sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns()).breakApart();
  sh.clear();

  var values = [], formats = [], bgs = [], colors = [], weights = [], sizes = [], styles = [], aligns = [], wraps = [];
  tab.rows.forEach(function (row) {
    var v = [], f = [], b = [], c = [], w = [], z = [], it = [], a = [], wr = [];
    for (var j = 0; j < nCols; j++) {
      var cl = row[j] || { v: '', fmt: 'text', style: 'cell' };
      var st = S[cl.style] || S.cell;
      var val = cl.v, align = st.align || null;
      if (cl.fmt === 'bar') {
        val = (cl.v === null || cl.v === undefined) ? '' :
          '=SPARKLINE(' + Number(cl.v) + ',{"charttype","bar";"max",' + Number(cl.max || 1) + ';"color1","' +
          WordScanLayout.COLORS.tealMid + '"})';
      } else if (val === null || val === undefined) {
        val = '-'; align = 'center';
      }
      v.push(val);
      f.push(WS_FORMATS[cl.fmt] || '@');
      b.push(st.bg || null);
      c.push(st.color || '#000000');
      w.push(st.bold ? 'bold' : 'normal');
      z.push(st.size || 10);
      it.push(st.italic ? 'italic' : 'normal');
      a.push(align || (cl.fmt === 'text' ? 'left' : 'right'));
      wr.push(!!st.wrap);
    }
    values.push(v); formats.push(f); bgs.push(b); colors.push(c); weights.push(w);
    sizes.push(z); styles.push(it); aligns.push(a); wraps.push(wr);
  });

  var rg = sh.getRange(1, 1, nRows, nCols);
  rg.setNumberFormats(formats);   // formats first, so "@" text cells keep words like "2026" as text
  rg.setValues(values);
  rg.setBackgrounds(bgs).setFontColors(colors).setFontWeights(weights).setFontSizes(sizes)
    .setFontStyles(styles).setHorizontalAlignments(aligns).setWraps(wraps)
    .setVerticalAlignment('middle').setFontFamily('Arial');

  (tab.merges || []).forEach(function (m) { sh.getRange(m.row + 1, m.col + 1, m.rows, m.cols).merge(); });
  tab.widths.forEach(function (px, j) { sh.setColumnWidth(j + 1, px); });
  Object.keys(tab.heights || {}).forEach(function (i) { sh.setRowHeight(Number(i) + 1, tab.heights[i]); });
  (tab.hiddenCols || []).forEach(function (j) { sh.hideColumns(j + 1); });
  if (tab.freezeRows) sh.setFrozenRows(tab.freezeRows);
  if (tab.freezeCols) sh.setFrozenColumns(tab.freezeCols);
  if (tab.filterFrom !== undefined && nRows > tab.filterFrom + 1) {
    sh.getRange(tab.filterFrom + 1, 1, nRows - tab.filterFrom, nCols).createFilter();
  }
  sh.setHiddenGridlines(!tab.gridlines);
  sh.setTabColor(WordScanLayout.COLORS.teal);
}
