/*
 * Runs the Apps Script runner against a fake Google Sheet, so the sheet-writing code is
 * exercised without a Google account. Checks every bulk call gets a grid of the right size
 * and spot-checks what lands in the cells.
 * Run: ruby scripts/build.rb test
 */
(function (root) {
  var results = [];
  function yes(name, cond, detail) { results.push({ name: name, ok: !!cond, actual: detail }); }

  var C = root.WordScanCore;
  var files = {
    search_terms_daily: 'data/search_terms_daily.csv',
    negative_keywords: 'data/negative_keywords.csv',
    dim_campaigns: 'data/dim_campaigns.csv',
    targets_monthly: 'data/targets_monthly.csv'
  };

  var sheets = {}, order = [], errors = [];
  function FakeSheet(name, grid) {
    this.name = name; this.grid = grid || []; this.maxRows = 1000; this.maxCols = 26;
    this.merges = []; this.widths = {}; this.heights = {}; this.frozen = [0, 0]; this.filter = null;
    this.fmt = {}; this.bg = {}; this.gridHidden = false;
  }
  FakeSheet.prototype = {
    getName: function () { return this.name; },
    getMaxRows: function () { return this.maxRows; },
    getMaxColumns: function () { return this.maxCols; },
    insertColumnsAfter: function (a, n) { this.maxCols += n; },
    insertRowsAfter: function (a, n) { this.maxRows += n; },
    getFilter: function () { var s = this; return s.filter ? { remove: function () { s.filter = null; } } : null; },
    // Google refuses to freeze through part of a merged cell; copy that rule
    setFrozenRows: function (n) {
      if (this.merges.some(function (m) { return m[0] <= n && m[0] + m[2] - 1 > n; })) throw new Error('cannot freeze rows through a merged cell');
      this.frozen[0] = n;
    },
    setFrozenColumns: function (n) {
      if (this.merges.some(function (m) { return m[1] <= n && m[1] + m[3] - 1 > n; })) throw new Error("Sorry, you can't freeze columns which contain only part of a merged cell.");
      this.frozen[1] = n;
    },
    clear: function () { this.grid = []; this.fmt = {}; this.bg = {}; },
    setColumnWidth: function (j, px) { this.widths[j] = px; },
    setRowHeight: function (i, px) { this.heights[i] = px; },
    setHiddenGridlines: function (b) { this.gridHidden = b; },
    setTabColor: function () {},
    showColumns: function () { this.hidden = []; },
    hideColumns: function (j) { (this.hidden = this.hidden || []).push(j); },
    getDataRange: function () { return this.getRange(1, 1, this.grid.length, (this.grid[0] || []).length); },
    getRange: function (r, c, nr, nc) { return new FakeRange(this, r, c, nr, nc); }
  };
  function FakeRange(sh, r, c, nr, nc) { this.sh = sh; this.r = r; this.c = c; this.nr = nr; this.nc = nc; }
  function check(rg, what, arr) {
    if (!Array.isArray(arr) || arr.length !== rg.nr || arr.some(function (row) { return row.length !== rg.nc; })) {
      errors.push(rg.sh.name + ' ' + what + ': grid size does not match range ' + rg.nr + '×' + rg.nc);
    }
    if (rg.r + rg.nr - 1 > rg.sh.maxRows || rg.c + rg.nc - 1 > rg.sh.maxCols) errors.push(rg.sh.name + ' ' + what + ': outside the sheet');
  }
  var chain = ['setBackgrounds', 'setFontColors', 'setFontWeights', 'setFontSizes', 'setFontStyles',
    'setHorizontalAlignments', 'setWraps'];
  FakeRange.prototype = {
    getValues: function () {
      var out = [];
      for (var i = 0; i < this.nr; i++) out.push((this.sh.grid[this.r - 1 + i] || []).slice(this.c - 1, this.c - 1 + this.nc));
      return out;
    },
    setValues: function (v) {
      check(this, 'setValues', v);
      for (var i = 0; i < v.length; i++) this.sh.grid[this.r - 1 + i] = v[i].slice();
      return this;
    },
    setNumberFormats: function (f) {
      check(this, 'setNumberFormats', f);
      for (var i = 0; i < f.length; i++) this.sh.fmt[this.r - 1 + i] = f[i];
      return this;
    },
    setVerticalAlignment: function () { return this; },
    setFontFamily: function () { return this; },
    breakApart: function () { if (this.nr > this.sh.maxRows || this.nc > this.sh.maxCols) errors.push('breakApart outside'); this.sh.merges = []; return this; },
    merge: function () {
      if (this.c + this.nc - 1 > this.sh.maxCols) errors.push(this.sh.name + ' merge outside');
      this.sh.merges.push([this.r, this.c, this.nr, this.nc]); return this;
    },
    createFilter: function () { this.sh.filter = [this.r, this.c, this.nr, this.nc]; return {}; }
  };
  chain.forEach(function (m) {
    FakeRange.prototype[m] = function (arr) {
      check(this, m, arr);
      if (m === 'setBackgrounds') for (var i = 0; i < arr.length; i++) this.sh.bg[this.r - 1 + i] = arr[i];
      return this;
    };
  });

  Object.keys(files).forEach(function (name) {
    var rows = C.parseCsv(root.read(files[name]));
    var head = Object.keys(rows[0]);
    var grid = [head].concat(rows.map(function (o) {
      return head.map(function (h) {
        var v = o[h];
        if (/^\d{4}-\d\d-\d\d$/.test(v)) return new Date(v + 'T00:00:00Z');   // Sheets makes dates
        if (v !== '' && !isNaN(Number(v)) && !/^C\d/.test(v)) return Number(v);  // and numbers
        return v;
      });
    }));
    sheets[name] = new FakeSheet(name, grid); order.push(name);
  });

  var ss = {
    getSheetByName: function (n) { return sheets[n] || null; },
    insertSheet: function (n, i) { sheets[n] = new FakeSheet(n); order.splice(i, 0, n); return sheets[n]; },
    getSpreadsheetTimeZone: function () { return 'Asia/Kolkata'; },
    setActiveSheet: function () {},
    getSheets: function () { return order.map(function (n) { return sheets[n]; }); }
  };
  var driveFiles = [], dialogs = [];
  root.DriveApp = { createFile: function (n, body) { driveFiles.push({ name: n, body: body }); return { getUrl: function () { return "https://drive.example/f"; } }; } };
  root.HtmlService = { createHtmlOutput: function (h) { var o = { html: h, setWidth: function () { return o; }, setHeight: function () { return o; } }; return o; } };
  root.SpreadsheetApp = { getActiveSpreadsheet: function () { return ss; } };
  root.SpreadsheetApp.getUi = function () { return { showModalDialog: function (h, t) { dialogs.push(t); }, alert: function (m) { dialogs.push(m); } }; };
  root.Utilities = {
    formatDate: function (d, tz, pattern) {
      if (pattern === 'yyyy-MM-dd') return d.toISOString().slice(0, 10);
      return '27 Nov 2026, 10:00';
    }
  };

  var result;
  try { result = root.runWordScan(); } catch (e) { errors.push('run failed: ' + e.message); }

  yes('writer: runs without errors', errors.length === 0, errors);
  var ov = sheets['🔎 Overview'], sw = sheets['🔤 Single Words'];
  yes('writer: Overview tab made first', order.indexOf('🔎 Overview') === 0, order);
  yes('writer: Single Words tab made', !!sw);
  if (ov && sw) {
    yes('writer: title line', /^Search-term word scan · last 30 days \(2 Oct – 31 Oct 2026\)$/.test(ov.grid[0][0]), ov.grid[0][0]);
    yes('writer: dates read back from Sheets dates', result && result.end === '2026-10-31', result && result.end);
    yes('writer: Overview hides gridlines', ov.gridHidden === true);
    yes('writer: how-to box on Overview (sheet wording)', ov.grid[3][0] === '👋 How to use this sheet' && /Make a copy/.test(ov.grid[5][0]), ov.grid[3][0]);
    yes('writer: header frozen on Single Words', sw.frozen[0] === 4, sw.frozen);
    yes('writer: filter on the table', sw.filter && sw.filter[0] === 4, sw.filter);
    var head = sw.grid[3];
    yes('writer: Single Words headers', head[0] === 'Word' && head[1] === 'Label' && head[4] === 'Spend', head.slice(0, 6));
    var first = sw.grid[4];
    yes('writer: rows sorted by spend', sw.grid.slice(4).every(function (r, i, a) { return i === 0 || a[i - 1][4] >= r[4]; }),
      first.slice(0, 5));
    yes('writer: share bar is a SPARKLINE', /^=SPARKLINE\(/.test(first[6]), first[6]);
    yes('writer: bar cell is not text-formatted (or the formula would show as text)', sw.fmt[4][6] !== '@', sw.fmt[4][6]);
    yes('writer: blank metric shows "-"', sw.grid.some(function (r) { return r[11] === '-'; }));
    yes('writer: money cells get the lakh format', /##\\,##\\,##0/.test(sw.fmt[4][4]), sw.fmt[4][4]);
    var cutRow = -1;
    sw.grid.forEach(function (r, i) { if (r[1] === '🚫 Cut it' && cutRow < 0) cutRow = i; });
    yes('writer: 🚫 chip is coral', cutRow > 0 && sw.bg[cutRow][1] === WordScanLayout.COLORS.coralBg, cutRow);
    yes('writer: Overview merges stay inside 8 columns', ov.merges.every(function (m) { return m[1] + m[3] - 1 <= 8; }));
    yes('writer: re-run is clean (no duplicate tabs)', (function () {
      var before = order.length; root.runWordScan(); return order.length === before && errors.length === 0;
    })(), order.length);
    /* the other five tabs */
    var names = WordScanLayout.TAB_NAMES;
    yes('writer: all 7 tabs made, in order', names.every(function (n, i) { return order.indexOf(n) === i; }), order);
    var pt = sheets[names[2]], bc = sheets[names[3]], ag = sheets[names[4]], ng = sheets[names[5]], st = sheets[names[6]];
    yes('writer: pairs tab has a Size column', pt.grid[3][1] === 'Size' && /^(Pair|Triple)$/.test(pt.grid[4][1]), pt.grid[4].slice(0, 3));
    yes('writer: campaign tab starts with Campaign, Word', bc.grid[3][0] === 'Campaign' && bc.grid[3][1] === 'Word', bc.grid[3].slice(0, 3));
    yes('writer: ad group tab has Campaign, Ad group, Word', ag.grid[3][2] === 'Word' && ag.frozen[0] === 4, ag.frozen);
    yes('writer: negatives tab lists keywords', ng.grid[3][0] === 'Negative keyword' && ng.grid[4][0] !== '', ng.grid[4].slice(0, 4));
    var totalRow = ng.grid.filter(function (r) { return r[0] === 'Total'; })[0];
    yes('writer: negatives total = sum of rows', totalRow && Math.abs(totalRow[9] - result.negativesTotals.savePerMonth) < 0.01, totalRow && totalRow[9]);
    yes('writer: settings key column hidden', (st.hidden || []).indexOf(10) >= 0, st.hidden);

    /* settings edited in the sheet are used on the next run */
    function setSetting(key, value) {
      st.grid.forEach(function (r) { if (r[9] === key) r[1] = value; });
    }
    function logRows() {
      var i = -1; st.grid.forEach(function (r, k) { if (r[0] === 'Run at') i = k; });
      var n = 0; for (var k = i + 1; k < st.grid.length && st.grid[k][0] !== ''; k++) n++; return n;
    }
    var before = logRows();
    setSetting('windowDays', '14');
    root.runWordScan();
    yes('writer: edited window is used', /last 14 days \(18 Oct – 31 Oct 2026\)/.test(sheets[names[0]].grid[0][0]), sheets[names[0]].grid[0][0]);
    yes('writer: edited value kept on the tab', sheets[names[6]].grid.some(function (r) { return r[9] === 'windowDays' && r[1] === '14'; }));
    yes('writer: run log gains a row each run', logRows() === before + 1, [before, logRows()]);
    setSetting('windowDays', 'abc');
    root.runWordScan();
    yes('writer: bad value falls back and says so', /last 30 days/.test(sheets[names[0]].grid[0][0]) &&
      sheets[names[6]].grid.some(function (r) { return /^⚠️ Window \(days\)/.test(r[0]); }), sheets[names[0]].grid[0][0]);
    setSetting('brandNames', 'brand z / brandz');
    setSetting('competitorNames', '');
    var rr = root.runWordScan();
    var cx = rr.levels.account[1].filter(function (x) { return x.text === 'competitor x'; })[0];
    yes('writer: clearing competitor names un-protects them', !cx && rr.levels.account[1].some(function (x) { return x.text === 'competitor'; }));
    setSetting('competitorNames', 'competitor x, competitor y, competitor z, competitor k');

    /* CSV export */
    root.runWordScan();
    var file = root.exportNegativesCsv();
    var csv = driveFiles.length ? driveFiles[driveFiles.length - 1].body : '';
    yes('writer: CSV saved to Drive', !!file && /^Campaign,Ad group,Keyword,Criterion Type\n/.test(csv), csv.slice(0, 60));
    yes('writer: CSV has a row per campaign for shared lists', csv.split('\n').length - 2 > result.negatives.length, csv.split('\n').length);
  }

  var failures = results.filter(function (x) { return !x.ok; });
  failures.forEach(function (f) { root.print('FAIL ' + f.name + ': ' + JSON.stringify(f.actual)); });
  root.print((results.length - failures.length) + '/' + results.length + ' sheet-writer checks passed');
})(this);
