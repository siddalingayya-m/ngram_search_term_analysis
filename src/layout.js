/*
 * Word scan — tab layouts.
 * Turns a scan result into a plain "sheet model" (rows of cells with a format and a style key).
 * The Google Sheets writer and the browser preview both draw from this same model,
 * so what you review in the preview is what the sheet gets.
 */
var WordScanLayout = (function () {
  'use strict';
  var C = WordScanCore;

  /* ---------- palette (deep teal, coral, green, sand) ---------- */
  var COLORS = {
    teal: '#0F4C5C', tealSoft: '#E3EEF0', tealMid: '#5E9AA6', ink: '#1E2B31', muted: '#62727A',
    line: '#D5E0E3', band: '#F6F9FA', white: '#FFFFFF',
    coralBg: '#FADBD1', coralInk: '#9A2E12',
    greenBg: '#D5EFDB', greenInk: '#1D6534',
    sandBg: '#F2E5C6', sandInk: '#6F521A'
  };

  /* Style keys → look. Writers turn these into Sheets calls or CSS. */
  var STYLES = {
    title: { color: COLORS.teal, bold: true, size: 16 },
    subtitle: { color: COLORS.muted, size: 10 },
    tileLabel: { bg: COLORS.tealSoft, color: COLORS.teal, bold: true, size: 9 },
    tileValue: { bg: COLORS.tealSoft, color: COLORS.ink, bold: true, size: 20 },
    tileNote: { bg: COLORS.tealSoft, color: COLORS.muted, size: 9, wrap: true },
    tileValueLeak: { bg: COLORS.coralBg, color: COLORS.coralInk, bold: true, size: 20 },
    tileLabelLeak: { bg: COLORS.coralBg, color: COLORS.coralInk, bold: true, size: 9 },
    tileNoteLeak: { bg: COLORS.coralBg, color: COLORS.coralInk, size: 9, wrap: true },
    section: { color: COLORS.teal, bold: true, size: 12 },
    head: { bg: COLORS.teal, color: COLORS.white, bold: true, size: 10, align: 'center', wrap: true },
    headLeft: { bg: COLORS.teal, color: COLORS.white, bold: true, size: 10, align: 'left', wrap: true },
    cell: { color: COLORS.ink, size: 10 },
    cellBand: { bg: COLORS.band, color: COLORS.ink, size: 10 },
    word: { color: COLORS.ink, size: 10, bold: true },
    wordBand: { bg: COLORS.band, color: COLORS.ink, size: 10, bold: true },
    why: { color: COLORS.muted, size: 9 },
    whyBand: { bg: COLORS.band, color: COLORS.muted, size: 9 },
    cut: { bg: COLORS.coralBg, color: COLORS.coralInk, bold: true, size: 10, align: 'center' },
    grow: { bg: COLORS.greenBg, color: COLORS.greenInk, bold: true, size: 10, align: 'center' },
    watch: { bg: COLORS.sandBg, color: COLORS.sandInk, bold: true, size: 10, align: 'center' },
    none: { color: COLORS.muted, size: 10, align: 'center' },
    note: { color: COLORS.muted, size: 9, italic: true },
    input: { bg: '#FFF4D6', color: COLORS.ink, size: 10, bold: true, wrap: true },
    howTitle: { bg: '#FFF4D6', color: COLORS.teal, bold: true, size: 11 },
    howText: { bg: '#FFF4D6', color: COLORS.ink, size: 10 },
    callout: { bg: COLORS.coralBg, color: COLORS.coralInk, size: 10, bold: true },
    empty: { color: COLORS.muted, size: 11, italic: true }
  };

  /* Formats: the writers know how to show each one. */
  // inr = ₹ with lakh commas, int, pct (0.0%), dec1 (1 decimal), times (0.00×), text, bar

  function cell(v, fmt, style, extra) {
    var c = { v: v === undefined ? '' : v, fmt: fmt || 'text', style: style || 'cell' };
    if (extra) Object.keys(extra).forEach(function (k) { c[k] = extra[k]; });
    return c;
  }
  function blankRow(n) { var r = []; for (var i = 0; i < n; i++) r.push(cell('')); return r; }

  function lakhs(n) {
    if (n === null || n === undefined) return '-';
    if (Math.abs(n) >= 1e7) return '₹' + (n / 1e7).toFixed(2) + ' Cr';
    if (Math.abs(n) >= 1e5) return '₹' + (n / 1e5).toFixed(2) + ' L';
    return C.inr(n);
  }
  function pct(x, d) { return x === null || x === undefined ? '-' : (x * 100).toFixed(d === undefined ? 0 : d) + '%'; }
  function count(n) { return C.inr(Math.round(n)).slice(1); }
  function plural(n, one, many) { return count(n) + ' ' + (n === 1 ? one : many); }

  function windowText(r) {
    var y1 = r.start.slice(0, 4) !== r.end.slice(0, 4);
    return 'last ' + r.windowDays + ' days (' + C.niceDate(r.start, y1) + ' – ' + C.niceDate(r.end, true) + ')';
  }

  /* ---------- 🔎 Overview ---------- */

  /* Short "how to use" box: one wording for the Google Sheet, one for the web preview. */
  var HOW_TO = {
    sheet: [
      '👋 How to use this sheet',
      'You are looking at the finished output: every tab below is already built from the demo data. Nothing to do.',
      'Want to run it yourself? File → Make a copy. In your copy, change a yellow value on ⚙️ Settings (e.g. window 30 → 7), then menu 🔎 Word scan → Run the scan.'
    ],
    web: [
      '👋 How to use this page',
      'This is a live copy of the Google Sheet, running in your browser on the demo data.',
      'Click the tabs at the bottom, change the window at the top (7 / 14 / 30 / 90 days), or download the negatives as a CSV.'
    ]
  };

  function overview(r, settings, runAt, context) {
    var W = 8, rows = [], merges = [], heights = {};
    function push(row, h) { rows.push(row); if (h) heights[rows.length - 1] = h; return rows.length - 1; }
    function mergeRow(i, from, to) { merges.push({ row: i, col: from, rows: 1, cols: to - from + 1 }); }

    if (r.empty) {
      push([cell('Search-term word scan', 'text', 'title')].concat(blankRow(W - 1)), 34);
      mergeRow(0, 0, W - 1);
      push([cell('Nothing to scan: no search terms in this window after the campaign filters. ' +
        'Try a longer window or clear the filters on ⚙️ Settings.', 'text', 'empty')].concat(blankRow(W - 1)), 28);
      mergeRow(1, 0, W - 1);
      return { name: '🔎 Overview', rows: rows, merges: merges, heights: heights, widths: widthsOverview(), gridlines: false };
    }

    var t = r.totals;

    var i = push([cell('Search-term word scan · ' + windowText(r), 'text', 'title')].concat(blankRow(W - 1)), 34);
    mergeRow(i, 0, W - 1);
    i = push([cell('Google Search · ' + plural(r.termCount, 'search term', 'search terms') + ' · ' +
      C.inr(t.cost) + ' spend · scanned ' + runAt, 'text', 'subtitle')].concat(blankRow(W - 1)), 20);
    mergeRow(i, 0, W - 1);
    push(blankRow(W), 10);

    var how = HOW_TO[context] || HOW_TO.sheet;
    how.forEach(function (text, k) {
      var h = push([cell(text, 'text', k ? 'howText' : 'howTitle')].concat(blankRow(W - 1).map(function () {
        return cell('', 'text', k ? 'howText' : 'howTitle');
      })), k ? 20 : 24);
      mergeRow(h, 0, W - 1);
    });
    push(blankRow(W), 14);

    // Four tiles, two columns each
    var tiles = [
      { label: 'SPEND SCANNED', value: lakhs(t.cost),
        note: plural(r.blocked.termCount, 'term', 'terms') + ' (' + C.inr(r.blocked.totals.cost) + ') already blocked by your negatives — left out' },
      { label: 'LEAKING INTO 🚫 WORDS', value: lakhs(r.leak.cost) + ' · ' + pct(r.leak.share), leak: true,
        note: plural(r.leak.termCount, 'search term holds', 'search terms hold') + ' a 🚫 word · ' +
          plural(Math.round(r.leak.qualified), 'qualified lead', 'qualified leads') + ' from them' },
      { label: 'ACCOUNT CPQL', value: C.inr(r.baseline.cpql),
        note: '🚫 fires above ' + C.inr(settings.labels.cutCpqlMultiple * r.baseline.cpql) + ' (' +
          settings.labels.cutCpqlMultiple + '× account) · CPL ' + C.inr(r.baseline.cpl) },
      { label: 'QUALIFIED %', value: pct(r.baseline.qualifiedPct),
        note: count(t.qualified_leads) + ' of ' + count(t.leads) +
          ' leads picked up the call · 🌱 needs this or better and CPL ≤ ' + C.inr(r.targetCpl) + ' (plan)' }
    ];
    var lab = [], val = [], note = [];
    tiles.forEach(function (tile) {
      var k = tile.leak ? 'Leak' : '';
      lab.push(cell(tile.label, 'text', 'tileLabel' + k), cell('', 'text', 'tileLabel' + k));
      val.push(cell(tile.value, 'text', 'tileValue' + k), cell('', 'text', 'tileValue' + k));
      note.push(cell(tile.note, 'text', 'tileNote' + k), cell('', 'text', 'tileNote' + k));
    });
    var a = push(lab, 22), b = push(val, 40), c = push(note, 44);
    for (var k = 0; k < 4; k++) { mergeRow(a, k * 2, k * 2 + 1); mergeRow(b, k * 2, k * 2 + 1); mergeRow(c, k * 2, k * 2 + 1); }
    push(blankRow(W), 16);

    var heads = ['Word', 'Spend', 'Share', 'Leads', 'Qualified', 'CPQL', 'Why', 'Do this'];
    function topTable(title, key) {
      var list = r.levels.account[1].filter(function (x) { return x.label === key; }).slice(0, settings.overviewTopN);
      var j = push([cell(title, 'text', 'section')].concat(blankRow(W - 1)), 26);
      mergeRow(j, 0, W - 1);
      push(heads.map(function (h, ix) { return cell(h, 'text', ix === 0 || ix >= 6 ? 'headLeft' : 'head'); }), 24);
      if (!list.length) {
        j = push([cell('None this time.', 'text', 'note')].concat(blankRow(W - 1)), 22);
        mergeRow(j, 0, W - 1);
      }
      list.forEach(function (x, ix) {
        var band = ix % 2 ? 'Band' : '';
        push([
          cell(x.text, 'text', 'word' + band),
          cell(x.cost, 'inr', 'cell' + band),
          cell(x.shareOfSpend, 'pct', 'cell' + band),
          cell(x.leads, 'int', 'cell' + band),
          cell(x.qualified_leads, 'int', 'cell' + band),
          cell(x.cpql, 'inr', 'cell' + band),
          cell(x.why, 'text', 'why' + band),
          cell(x.action, 'text', x.label)
        ], 22);
      });
      push(blankRow(W), 16);
    }
    topTable('🚫 Top ' + settings.overviewTopN + ' words to cut', 'cut');
    if (r.negativesTotals) {
      var NT = r.negativesTotals;
      var q2 = push([cell('➜ ' + plural(NT.count, 'negative keyword is', 'negative keywords are') + ' ready on 🚫 Negatives to Add: about ' +
        lakhs(NT.savePerMonth) + ' a month saved, about ' + Math.round(NT.qualifiedPerMonth) + ' qualified leads a month given up.', 'text', 'callout')]
        .concat(blankRow(W - 1).map(function () { return cell('', 'text', 'callout'); })), 26);
      mergeRow(q2, 0, W - 1);
      push(blankRow(W), 16);
    }
    topTable('🌱 Top ' + settings.overviewTopN + ' words to grow', 'grow');

    // Label counts
    var j2 = push([cell('How many rows got each label', 'text', 'section')].concat(blankRow(W - 1)), 26);
    mergeRow(j2, 0, W - 1);
    var lens = [];
    for (var n = settings.minWords; n <= settings.maxWords; n++) lens.push(n);
    var lenName = { 1: 'Single words', 2: 'Word pairs', 3: 'Word triples' };
    push([cell('Label', 'text', 'headLeft')].concat(lens.map(function (n) { return cell(lenName[n] || n + ' words', 'text', 'head'); }))
      .concat(blankRow(W - 1 - lens.length)), 24);
    [['cut', '🚫 Cut it'], ['grow', '🌱 Grow it'], ['watch', '👀 Keep an eye'], ['none', '— No call']].forEach(function (p, ix) {
      var band = ix % 2 ? 'Band' : '';
      push([cell(p[1], 'text', p[0])].concat(lens.map(function (n) { return cell(r.counts[n][p[0]], 'int', 'cell' + band); }))
        .concat(blankRow(W - 1 - lens.length)), 22);
    });
    push(blankRow(W), 16);

    // Notes
    [
      'Qualified leads from ' + C.niceDate(r.provisionalFrom) + ' – ' + C.niceDate(r.end) +
        ' are still coming in (a call can take up to 7 days), so recent CPQL reads a little high.',
      'Word rows overlap: one search term adds its full numbers to every word in it, so a column does not add up to the total. ' +
        'The leak tile counts each search term once.',
      'Brand, product and competitor names are kept whole ("brand z", "competitor x") and are never marked 🚫.',
      'Change the window, word lengths and label rules on ⚙️ Settings, then run the scan again.'
    ].forEach(function (s) {
      var q = push([cell('• ' + s, 'text', 'note')].concat(blankRow(W - 1)), 20);
      mergeRow(q, 0, W - 1);
    });

    return { name: '🔎 Overview', rows: rows, merges: merges, heights: heights, widths: widthsOverview(), gridlines: false };
  }
  function widthsOverview() { return [170, 110, 96, 96, 90, 100, 250, 190]; }

  /* ---------- 🔤 Single Words (and later pairs / triples, campaign, ad group) ---------- */

  var WORD_COLS = [
    { h: 'Word', w: 160, key: 'text', fmt: 'text', style: 'word' },
    { h: 'Label', w: 132, key: 'chip', fmt: 'text', style: 'label' },
    { h: 'Do this', w: 210, key: 'action', fmt: 'text', style: 'cell' },
    { h: 'Why', w: 240, key: 'why', fmt: 'text', style: 'why' },
    { h: 'Spend', w: 96, key: 'cost', fmt: 'inr' },
    { h: 'Share of spend', w: 96, key: 'shareOfSpend', fmt: 'pct' },
    { h: '', w: 110, key: 'shareOfSpend', fmt: 'bar' },
    { h: 'Leads', w: 76, key: 'leads', fmt: 'int' },
    { h: 'Qualified', w: 98, key: 'qualified_leads', fmt: 'int' },
    { h: 'Qualified %', w: 104, key: 'qualifiedPct', fmt: 'pct' },
    { h: 'CPL', w: 84, key: 'cpl', fmt: 'inr' },
    { h: 'CPQL', w: 92, key: 'cpql', fmt: 'inr' },
    { h: 'Conv.', w: 76, key: 'conversions', fmt: 'dec1' },
    { h: 'Cost / conv.', w: 96, key: 'costPerConv', fmt: 'inr' },
    { h: 'Conv. rate', w: 90, key: 'convRate', fmt: 'pct1' },
    { h: 'Value / cost', w: 94, key: 'valuePerCost', fmt: 'times' },
    { h: 'Clicks', w: 80, key: 'clicks', fmt: 'int' },
    { h: 'Impr.', w: 86, key: 'impressions', fmt: 'int' },
    { h: 'CTR', w: 72, key: 'ctr', fmt: 'pct1' },
    { h: 'CPC', w: 72, key: 'cpc', fmt: 'inr' },
    { h: 'Search terms', w: 92, key: 'terms', fmt: 'int' },
    { h: 'Name tag', w: 100, key: 'protectedTag', fmt: 'text' }
  ];

  var SIZE_NAME = { 1: 'Word', 2: 'Pair', 3: 'Triple' };

  /*
   * One table of word rows. lead = extra columns before the metrics
   * (campaign, ad group, size). shareHead names what "share" is a share of.
   */
  function wordTab(name, titleLead, list, r, opts) {
    opts = opts || {};
    var lead = opts.lead || [];
    var head = opts.wordFirst === false ? lead.concat([WORD_COLS[0]]) : [WORD_COLS[0]].concat(lead);
    var cols = head.concat(opts.afterWord || [], WORD_COLS.slice(1)).map(function (c) {
      if (c.key === 'shareOfSpend' && c.fmt === 'pct' && opts.shareHead) return { h: opts.shareHead, w: c.w, key: c.key, fmt: c.fmt };
      return c;
    });
    var W = cols.length, rows = [], merges = [], heights = {};
    var c = { cut: 0, grow: 0, watch: 0, none: 0 };
    list.forEach(function (x) { c[x.label]++; });
    rows.push([cell(titleLead + ' · ' + windowText(r), 'text', 'title')].concat(blankRow(W - 1)));
    heights[0] = 32; merges.push({ row: 0, col: 0, rows: 1, cols: 8 });
    rows.push([cell(plural(list.length, 'row', 'rows') + ' · ' + (opts.sortNote || 'sorted by spend') + ' · 🚫 ' + c.cut + ' · 🌱 ' + c.grow + ' · 👀 ' + c.watch +
      ' · rows overlap, so columns don\'t add up to the total', 'text', 'subtitle')].concat(blankRow(W - 1)));
    heights[1] = 20; merges.push({ row: 1, col: 0, rows: 1, cols: 10 });
    rows.push(blankRow(W)); heights[2] = 8;
    var textCols = 0;
    cols.forEach(function (col, ix) { if (col.fmt === 'text' && ix === textCols) textCols++; });
    rows.push(cols.map(function (col, ix) { return cell(col.h, 'text', ix < textCols ? 'headLeft' : 'head'); }));
    heights[3] = 36;
    var maxShare = 0;
    list.forEach(function (x) { if (x.shareOfSpend > maxShare) maxShare = x.shareOfSpend; });
    list.forEach(function (x, ix) {
      var band = ix % 2 ? 'Band' : '';
      rows.push(cols.map(function (col) {
        var v = col.get ? col.get(x) : x[col.key];
        if (col.style === 'label') return cell(v, 'text', x.label);
        if (col.fmt === 'bar') return cell(v, 'bar', 'cell' + band, { max: maxShare });
        if (col.key === 'protectedTag') return cell(v || '', 'text', 'why' + band);
        var st = (col.style || 'cell') + band;
        return cell(v === null || v === undefined ? null : v, col.fmt, st);
      }));
    });
    if (!list.length) {
      rows.push([cell('No rows pass the minimums on ⚙️ Settings.', 'text', 'empty')].concat(blankRow(W - 1)));
      merges.push({ row: 4, col: 0, rows: 1, cols: 8 });
    }
    return {
      name: name, rows: rows, merges: merges, heights: heights,
      widths: cols.map(function (col) { return col.w; }),
      // header rows frozen; no frozen columns, because Google won't freeze through the merged title
      freezeRows: 4, filterFrom: list.length ? 3 : undefined, gridlines: true
    };
  }

  var SIZE_COL = { h: 'Size', w: 72, key: 'n', fmt: 'text', style: 'cell', get: function (x) { return SIZE_NAME[x.n] || x.n + ' words'; } };
  var CAMPAIGN_COL = { h: 'Campaign', w: 170, key: 'campaign_name', fmt: 'text', style: 'cell' };
  var ADGROUP_COL = { h: 'Ad group', w: 120, key: 'adgroup', fmt: 'text', style: 'cell' };

  function allSizes(levelRows, settings) {
    var out = [];
    for (var n = settings.minWords; n <= settings.maxWords; n++) out = out.concat(levelRows[n] || []);
    return out;
  }

  /* campaign (or ad group) by its total spend, then rows by spend */
  function byScopeThenCost(list, key) {
    var tot = {};
    list.forEach(function (x) { if (x.shareOfSpend) tot[x[key]] = x.cost / x.shareOfSpend; });
    return list.slice().sort(function (a, b) {
      return (tot[b[key]] - tot[a[key]]) || (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0) || b.cost - a.cost || (a.n - b.n);
    });
  }

  /* ---------- 🚫 Negatives to Add ---------- */

  var NEG_COLS = [
    { h: 'Negative keyword', w: 210 }, { h: 'Match type', w: 84 }, { h: 'Level', w: 96 }, { h: 'Where', w: 400 },
    { h: 'Why', w: 330 }, { h: 'Search terms it blocks', w: 86 }, { h: 'Spend it blocks', w: 100 }, { h: 'Leads', w: 64 },
    { h: 'Qualified leads', w: 80 }, { h: 'Saves / month', w: 100 }, { h: 'Qualified leads / month given up', w: 112 }
  ];

  function negativesTab(r) {
    var list = r.negatives || [], T = r.negativesTotals || { count: 0, cost: 0, qualified: 0, savePerMonth: 0, qualifiedPerMonth: 0 };
    var W = NEG_COLS.length, rows = [], merges = [], heights = {};
    rows.push([cell('Negatives to add · ' + windowText(r), 'text', 'title')].concat(blankRow(W - 1)));
    heights[0] = 32; merges.push({ row: 0, col: 0, rows: 1, cols: 6 });
    var cpqlBlocked = T.qualified ? T.cost / T.qualified : null;
    rows.push([cell(plural(list.length, 'negative', 'negatives') + ' · saves about ' + lakhs(T.savePerMonth) + ' a month · gives up about ' +
      Math.round(T.qualifiedPerMonth) + ' qualified leads a month (CPQL ' + C.inr(cpqlBlocked) + ' on what is blocked vs ' +
      C.inr(r.baseline.cpql) + ' account) · each search term is counted once, so the money column adds up', 'text', 'subtitle')].concat(blankRow(W - 1)));
    heights[1] = 20; merges.push({ row: 1, col: 0, rows: 1, cols: W });
    rows.push(blankRow(W)); heights[2] = 8;
    rows.push(NEG_COLS.map(function (c, ix) { return cell(c.h, 'text', ix < 5 ? 'headLeft' : 'head'); }));
    heights[3] = 36;
    list.forEach(function (n, ix) {
      var band = ix % 2 ? 'Band' : '';
      rows.push([
        cell(n.keyword, 'text', 'word' + band), cell(n.match, 'text', 'cell' + band), cell(n.level, 'text', 'cell' + band),
        cell(n.where, 'text', 'cell' + band), cell(n.why, 'text', 'why' + band), cell(n.terms, 'int', 'cell' + band),
        cell(n.cost, 'inr', 'cell' + band), cell(n.leads, 'int', 'cell' + band), cell(n.qualified, 'int', 'cell' + band),
        cell(n.savePerMonth, 'inr', 'cut'), cell(n.qualifiedPerMonth, 'dec1', 'cell' + band)
      ]);
    });
    if (!list.length) {
      rows.push([cell('Nothing to add this time: no 🚫 rows block enough spend.', 'text', 'empty')].concat(blankRow(W - 1)));
      merges.push({ row: 4, col: 0, rows: 1, cols: 6 });
    } else {
      rows.push([cell('Total', 'text', 'headLeft')].concat(blankRow(4).map(function () { return cell('', 'text', 'headLeft'); }), [
        cell(list.reduce(function (a, n) { return a + n.terms; }, 0), 'int', 'head'), cell(T.cost, 'inr', 'head'),
        cell(list.reduce(function (a, n) { return a + n.leads; }, 0), 'int', 'head'), cell(T.qualified, 'int', 'head'),
        cell(T.savePerMonth, 'inr', 'head'), cell(T.qualifiedPerMonth, 'dec1', 'head')
      ]));
    }
    rows.push(blankRow(W));
    [
      'Phrase = blocks any search with these words in this order. Exact = blocks only that exact search. Negatives don\'t cover plurals or typos, so each spelling is its own row.',
      'Words with no qualified leads at all are blocked as Phrase. Words that still bring a few qualified leads only lose their worst searches, as Exact.',
      'Level: one ad group → ad group negative; one campaign → campaign negative; several campaigns → a shared negative list linked to them.',
      'Google Ads Editor: menu 🔎 Word scan → "Negatives as a CSV file". Shared-list rows are written as a campaign negative in each campaign, so the file imports in one go.',
      'Saves / month = what the blocked searches cost in this window, scaled to 30 days. It assumes the budget is not simply spent elsewhere.'
    ].forEach(function (s) {
      rows.push([cell('• ' + s, 'text', 'note')].concat(blankRow(W - 1)));
      merges.push({ row: rows.length - 1, col: 0, rows: 1, cols: W });
    });
    return {
      name: '🚫 Negatives to Add', rows: rows, merges: merges, heights: heights,
      widths: NEG_COLS.map(function (c) { return c.w; }), freezeRows: 4, gridlines: true
    };
  }

  /* ---------- ⚙️ Settings & Run Log ---------- */

  var LOG_HEADS = ['Run at', 'Window', 'Search terms', 'Spend scanned', 'Leaking into 🚫 words', '🚫 words', '🌱 words', 'Negatives', 'Saves / month'];
  var SETTINGS_KEY_COL = 9;   // hidden column J holds each setting's key, so edits are read back by key

  function runLogRow(r, runAt) {
    if (r.empty) return [runAt, r.start ? C.niceDate(r.start) + ' – ' + C.niceDate(r.end, true) : '-', 0, 0, 0, 0, 0, 0, 0];
    return [runAt, C.niceDate(r.start) + ' – ' + C.niceDate(r.end, true), r.termCount, Math.round(r.totals.cost), Math.round(r.leak.cost),
      r.counts[1] ? r.counts[1].cut : 0, r.counts[1] ? r.counts[1].grow : 0, r.negatives.length, Math.round(r.negativesTotals.savePerMonth)];
  }

  function settingsTab(r, settings, runAt, extras) {
    var W = 10, rows = [], merges = [], heights = {};
    function row(cells, h) { while (cells.length < W) cells.push(cell('')); rows.push(cells); if (h) heights[rows.length - 1] = h; return rows.length - 1; }
    var i = row([cell('Settings & run log', 'text', 'title')], 32); merges.push({ row: i, col: 0, rows: 1, cols: 3 });
    i = row([cell('Change a value in the yellow column, then run 🔎 Word scan → Run the scan. Every tab is rebuilt; these values are kept.', 'text', 'subtitle')], 20);
    merges.push({ row: i, col: 0, rows: 1, cols: 3 });
    (extras.settingsErrors || []).forEach(function (e) {
      var k = row([cell('⚠️ ' + e, 'text', 'tileNoteLeak')], 20); merges.push({ row: k, col: 0, rows: 1, cols: 3 });
    });
    row([], 8);
    row([cell('Setting', 'text', 'headLeft'), cell('Value', 'text', 'headLeft'), cell('What it does', 'text', 'headLeft')], 26);
    C.settingsToRows(settings).forEach(function (s, ix) {
      var band = ix % 2 ? 'Band' : '';
      var cells = [cell(s.label, 'text', 'word' + band), cell(String(s.value), 'text', 'input'), cell(s.help, 'text', 'why' + band)];
      while (cells.length < SETTINGS_KEY_COL) cells.push(cell(''));
      cells.push(cell(s.key, 'text', 'why'));
      row(cells);   // no fixed height: long lists wrap
    });
    row([], 16);
    i = row([cell('Run log', 'text', 'section')], 26);
    row(LOG_HEADS.map(function (h, ix) { return cell(h, 'text', ix < 2 ? 'headLeft' : 'head'); }), 30);
    var log = [runLogRow(r, runAt)].concat(extras.runLog || []).slice(0, 200);   // newest first
    var fm = ['text', 'text', 'int', 'inr', 'inr', 'int', 'int', 'int', 'inr'];
    log.forEach(function (lr, ix) {
      var band = ix % 2 ? 'Band' : '';
      row(lr.map(function (v, j) { return cell(v, fm[j], 'cell' + band); }), 20);
    });
    return {
      name: '⚙️ Settings & Run Log', rows: rows, merges: merges, heights: heights,
      widths: [300, 210, 420, 110, 130, 70, 70, 80, 110, 80], hiddenCols: [SETTINGS_KEY_COL], gridlines: false
    };
  }

  /* ---------- all tabs ---------- */

  var TAB_NAMES = ['🔎 Overview', '🔤 Single Words', '🔠 Word Pairs & Triples', '📣 By Campaign', '🎯 By Ad Group',
    '🚫 Negatives to Add', '⚙️ Settings & Run Log'];

  function build(r, settings, runAt, extras) {
    extras = extras || {};
    var tabs = [overview(r, settings, runAt, extras.context)];
    if (!r.empty) {
      var acct = r.levels.account || {}, multi = [];
      for (var n = Math.max(2, settings.minWords); n <= settings.maxWords; n++) multi = multi.concat(acct[n] || []);
      multi.sort(function (a, b) { return b.cost - a.cost || a.n - b.n; });
      if (settings.minWords <= 1) tabs.push(wordTab(TAB_NAMES[1], 'Single words', acct[1] || [], r));
      if (settings.maxWords >= 2) tabs.push(wordTab(TAB_NAMES[2], 'Word pairs & triples', multi, r, { afterWord: [SIZE_COL] }));
      if (r.levels.campaign) {
        tabs.push(wordTab(TAB_NAMES[3], 'Words by campaign', byScopeThenCost(allSizes(r.levels.campaign, settings), 'campaign_name'), r,
          { lead: [CAMPAIGN_COL], afterWord: [SIZE_COL], wordFirst: false, shareHead: 'Campaign share', sortNote: 'biggest campaign first, then by spend' }));
      }
      if (r.levels.adgroup) {
        tabs.push(wordTab(TAB_NAMES[4], 'Words by ad group', byScopeThenCost(allSizes(r.levels.adgroup, settings), 'scopeKey'), r,
          { lead: [CAMPAIGN_COL, ADGROUP_COL], afterWord: [SIZE_COL], wordFirst: false, shareHead: 'Ad group share', sortNote: 'biggest ad group first, then by spend' }));
      }
      tabs.push(negativesTab(r));
    } else {
      // keep every tab, but empty, so an old run's numbers never linger
      TAB_NAMES.slice(1, 6).forEach(function (name) {
        tabs.push({ name: name, rows: [[cell('Nothing to scan in this window. See 🔎 Overview.', 'text', 'empty')]],
          merges: [], heights: { 0: 28 }, widths: [520], gridlines: false });
      });
    }
    tabs.push(settingsTab(r, settings, runAt, extras));
    return tabs;
  }

  return { build: build, COLORS: COLORS, STYLES: STYLES, lakhs: lakhs, WORD_COLS: WORD_COLS, TAB_NAMES: TAB_NAMES,
    LOG_HEADS: LOG_HEADS, SETTINGS_KEY_COL: SETTINGS_KEY_COL, runLogRow: runLogRow };
})();


if (typeof module !== 'undefined' && module.exports) module.exports = WordScanLayout;
