/*
 * Runs the Google Ads Script against a fake account built from the dummy data
 * (same search terms, negatives and leads, with numeric IDs like a real account).
 * The result must match the Sheets demo scan, and the sheet must get all 7 tabs.
 * Run: ruby scripts/build.rb test
 */
(function (root) {
  var C = root.WordScanCore, results = [], queries = [];
  function yes(name, cond, detail) { results.push({ name: name, ok: !!cond, actual: detail }); }

  var data = {
    searchTerms: C.parseCsv(root.read('data/search_terms_daily.csv')),
    negatives: C.parseCsv(root.read('data/negative_keywords.csv')),
    campaigns: C.parseCsv(root.read('data/dim_campaigns.csv')),
    targets: C.parseCsv(root.read('data/targets_monthly.csv'))
  };

  /* numeric IDs, as Google Ads has them */
  var campId = {}, agId = {}, nextAg = 5000;
  data.campaigns.forEach(function (c, i) { campId[c.campaign_id] = String(9000 + i); });
  function adGroupId(cid, name) { var k = cid + '|' + name; return agId[k] || (agId[k] = String(nextAg++)); }
  var searchCampaigns = {};
  data.searchTerms.forEach(function (r) { searchCampaigns[r.campaign_id] = true; });

  function between(q) { var m = /BETWEEN '([\d-]+)' AND '([\d-]+)'/.exec(q); return m ? [m[1], m[2]] : null; }
  function rowsFor(q) {
    var from = /FROM (\w+)/.exec(q)[1], d = between(q), out = [];
    if (from === 'campaign') {
      data.campaigns.forEach(function (c) {
        if (searchCampaigns[c.campaign_id]) out.push({ campaign: { id: campId[c.campaign_id], name: c.campaign_name } });
      });
    } else if (from === 'search_term_view' && q.indexOf('conversion_action_name') < 0) {
      data.searchTerms.forEach(function (r) {
        if (d && (r.date < d[0] || r.date > d[1])) return;
        out.push({ campaign: { id: campId[r.campaign_id] }, adGroup: { id: adGroupId(r.campaign_id, r.adset_name), name: r.adset_name },
          searchTermView: { searchTerm: r.search_term },
          metrics: { impressions: r.impressions, clicks: r.clicks, costMicros: String(Math.round(C.num(r.cost) * 1e6)),
            conversions: r.conversions, conversionsValue: r.conversion_value } });
      });
    } else if (from === 'search_term_view') {
      data.searchTerms.forEach(function (r) {
        if (d && (r.date < d[0] || r.date > d[1])) return;
        var base = { campaign: { id: campId[r.campaign_id] }, adGroup: { id: adGroupId(r.campaign_id, r.adset_name) }, searchTermView: { searchTerm: r.search_term } };
        if (C.num(r.leads)) out.push(Object.assign({}, base, { segments: { conversionActionName: 'Lead form' }, metrics: { allConversions: r.leads } }));
        if (C.num(r.qualified_leads)) out.push(Object.assign({}, base, { segments: { conversionActionName: 'Qualified call' }, metrics: { allConversions: r.qualified_leads } }));
        out.push(Object.assign({}, base, { segments: { conversionActionName: 'Page view' }, metrics: { allConversions: '3' } }));
      });
    } else if (from === 'ad_group_criterion') {
      data.negatives.forEach(function (n) {
        if (n.level !== 'ad_group' || n.status === 'Removed') return;
        out.push({ campaign: { id: campId[n.campaign_id] }, adGroup: { id: adGroupId(n.campaign_id, n.adset_name), name: n.adset_name },
          adGroupCriterion: { keyword: { text: n.keyword, matchType: n.match_type.toUpperCase() } } });
      });
    } else if (from === 'campaign_criterion') {
      data.negatives.forEach(function (n) {
        if (n.level !== 'campaign' || n.status === 'Removed') return;
        out.push({ campaign: { id: campId[n.campaign_id] }, campaignCriterion: { keyword: { text: n.keyword, matchType: n.match_type.toUpperCase() } } });
      });
    } else if (from === 'campaign_shared_set') {
      data.negatives.forEach(function (n) {
        if (n.level !== 'shared_list') return;
        n.linked_campaigns.split(' ').forEach(function (c) {
          out.push({ campaign: { id: campId[c] }, sharedSet: { id: '77' } });
        });
      });
    } else if (from === 'shared_criterion') {
      data.negatives.forEach(function (n) {
        if (n.level === 'shared_list') out.push({ sharedSet: { id: '77', name: n.list_name, type: 'NEGATIVE_KEYWORDS' },
          sharedCriterion: { keyword: { text: n.keyword, matchType: n.match_type.toUpperCase() } } });
        if (n.level === 'account') out.push({ sharedSet: { id: '88', name: n.list_name, type: 'ACCOUNT_LEVEL_NEGATIVE_KEYWORDS' },
          sharedCriterion: { keyword: { text: n.keyword, matchType: n.match_type.toUpperCase() } } });
      });
      out.push({ sharedSet: { id: '99', name: 'Unlinked list', type: 'NEGATIVE_KEYWORDS' }, sharedCriterion: { keyword: { text: 'brand z', matchType: 'BROAD' } } });
    }
    return out;
  }
  // a shared-list link row would repeat per keyword; keep one link per campaign
  var realRowsFor = rowsFor;
  rowsFor = function (q) {
    var rows = realRowsFor(q);
    if (/FROM campaign_shared_set/.test(q)) {
      var seen = {};
      rows = rows.filter(function (r) { var k = r.campaign.id; if (seen[k]) return false; seen[k] = true; return true; });
    }
    return rows;
  };

  root.AdsApp = {
    currentAccount: function () { return { getTimeZone: function () { return 'Asia/Kolkata'; } }; },
    search: function (q) {
      queries.push(q);
      var rows = rowsFor(q), i = 0;
      return { hasNext: function () { return i < rows.length; }, next: function () { return rows[i++]; } };
    }
  };
  var logs = [];
  root.Logger = { log: function (m) { logs.push(m); } };

  /* a blank Google Sheet */
  var sheets = {}, order = [];
  function Sheet(name) { this.name = name; this.grid = []; this.maxRows = 1000; this.maxCols = 26; this.hidden = []; }
  Sheet.prototype = {
    getMaxRows: function () { return this.maxRows; }, getMaxColumns: function () { return this.maxCols; },
    insertColumnsAfter: function (a, n) { this.maxCols += n; }, insertRowsAfter: function (a, n) { this.maxRows += n; },
    getFilter: function () { return null; }, setFrozenRows: function () {}, setFrozenColumns: function () {},
    showColumns: function () {}, hideColumns: function () {}, clear: function () { this.grid = []; },
    setColumnWidth: function () {}, setRowHeight: function () {}, setHiddenGridlines: function () {}, setTabColor: function () {},
    getDataRange: function () { return this.getRange(1, 1, this.grid.length || 1, (this.grid[0] || ['']).length); },
    getRange: function (r, c, nr, nc) {
      var sh = this, self = {
        getValues: function () { var o = []; for (var i = 0; i < nr; i++) o.push((sh.grid[r - 1 + i] || []).slice(c - 1, c - 1 + nc)); return o; },
        setValues: function (v) { for (var i = 0; i < v.length; i++) sh.grid[r - 1 + i] = v[i].slice(); return self; }
      };
      ['setNumberFormats', 'setBackgrounds', 'setFontColors', 'setFontWeights', 'setFontSizes', 'setFontStyles', 'setHorizontalAlignments',
        'setWraps', 'setVerticalAlignment', 'setFontFamily', 'breakApart', 'merge', 'createFilter'].forEach(function (m) { self[m] = function () { return self; }; });
      return self;
    }
  };
  var ss = {
    getSheetByName: function (n) { return sheets[n] || null; },
    insertSheet: function (n, i) { sheets[n] = new Sheet(n); order.splice(i, 0, n); return sheets[n]; },
    getSheets: function () { return order.map(function (n) { return sheets[n]; }); }
  };
  root.SpreadsheetApp = { openByUrl: function () { return ss; } };
  root.Utilities = {
    formatDate: function (d, tz, p) { return p === 'yyyy-MM-dd' ? '2026-10-31' : '27 Nov 2026, 09:00'; }
  };

  /* run it */
  root.CONFIG.SPREADSHEET_URL = 'https://docs.example/sheet';
  root.CONFIG.LEAD_ACTION = 'Lead form';
  root.CONFIG.QUALIFIED_ACTION = 'Qualified call';
  var res, err = null;
  try { res = root.main(); } catch (e) { err = e.message; }
  yes('ads: runs without errors', !err, err);

  if (res) {
    var demo = C.scan(data, root.WordScanSettings, { levels: ['account'] });
    yes('ads: same window as the demo', res.start === '2026-10-02' && res.end === '2026-10-31', [res.start, res.end]);
    yes('ads: same spend as the demo', Math.abs(res.totals.cost - demo.totals.cost) < 0.01, [res.totals.cost, demo.totals.cost]);
    yes('ads: same leads and qualified leads', res.totals.leads === demo.totals.leads && res.totals.qualified_leads === demo.totals.qualified_leads,
      [res.totals.leads, demo.totals.leads, res.totals.qualified_leads, demo.totals.qualified_leads]);
    yes('ads: same terms hidden by negatives (IDs, shared + account lists)', res.blocked.termCount === demo.blocked.termCount &&
      Math.abs(res.blocked.totals.cost - demo.blocked.totals.cost) < 0.01, [res.blocked.termCount, demo.blocked.termCount]);
    yes('ads: unlinked shared list ignored', res.blocked.termCount === demo.blocked.termCount);
    yes('ads: same 🚫 words', JSON.stringify(res.levels.account[1].filter(function (x) { return x.label === 'cut'; }).map(function (x) { return x.text; })) ===
      JSON.stringify(demo.levels.account[1].filter(function (x) { return x.label === 'cut'; }).map(function (x) { return x.text; })));
    yes('ads: same negatives list', res.negatives.length === demo.negatives.length &&
      Math.abs(res.negativesTotals.cost - demo.negativesTotals.cost) < 0.01, [res.negatives.length, demo.negatives.length]);
    yes('ads: target CPL from CONFIG when the sheet has none', res.targetCpl === 1000, res.targetCpl);
    yes('ads: all 7 tabs written', root.WordScanLayout.TAB_NAMES.every(function (n) { return !!sheets[n]; }), order);
    yes('ads: says nothing was changed', /Nothing was changed in the account/.test(logs.join(' ')), logs);
    yes('ads: Search campaigns only', queries.every(function (q) {
      return !/FROM (search_term_view|campaign|ad_group_criterion|campaign_criterion|campaign_shared_set)\b/.test(q) ||
        /advertising_channel_type = 'SEARCH'/.test(q);
    }), queries.length);
    yes('ads: no write calls to the account', !queries.some(function (q) { return /^\s*(UPDATE|INSERT|DELETE|MUTATE)/i.test(q); }));

    /* without a qualified action: quality falls back to cost per lead */
    root.CONFIG.QUALIFIED_ACTION = '';
    root.CONFIG.LEAD_ACTION = '';
    var res2 = root.main();
    yes('ads: no actions set → leads = conversions, all qualified',
      Math.abs(res2.totals.leads - res2.totals.conversions) < 0.01 && res2.totals.qualified_leads === res2.totals.leads, [res2.totals.leads, res2.totals.conversions]);
  }

  var failures = results.filter(function (x) { return !x.ok; });
  failures.forEach(function (f) { root.print('FAIL ' + f.name + ': ' + JSON.stringify(f.actual)); });
  root.print((results.length - failures.length) + '/' + results.length + ' Google Ads Script checks passed');
})(this);
