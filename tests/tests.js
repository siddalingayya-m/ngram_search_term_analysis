/*
 * Tests for the word scan core.
 * Mac (no install needed):  ruby scripts/build.rb test
 * Browser: open tests/run.html (logic tests only; the real-data checks need the data files).
 */
(function (root) {
  var C = root.WordScanCore, BASE = root.WordScanSettings;
  var results = [];
  function eq(name, actual, expected) {
    var ok = JSON.stringify(actual) === JSON.stringify(expected);
    results.push({ name: name, ok: ok, actual: actual, expected: expected });
  }
  function yes(name, cond, detail) { results.push({ name: name, ok: !!cond, actual: detail, expected: true }); }
  function S(over) {
    var s = JSON.parse(JSON.stringify(BASE));
    Object.keys(over || {}).forEach(function (k) { s[k] = over[k]; });
    return s;
  }
  var s = S();

  /* --- text cleaning --- */
  eq('lowercase + single spaces', C.cleanText('  Brand  Z   APP '), 'brand z app');
  eq('empty term', C.cleanText('   '), '');
  eq('plural: plans → plan', C.foldWord('plans', s), 'plan');
  eq('plural: policies → policy', C.foldWord('policies', s), 'policy');
  eq('no fold: vs', C.foldWord('vs', s), 'vs');
  eq('no fold: short word "jobs"? (4 letters folds)', C.foldWord('jobs', s), 'job');
  eq('no fold: 3 letters', C.foldWord('ads', s), 'ads');
  eq('no fold: -ss', C.foldWord('class', s), 'class');
  eq('no fold: numbers', C.foldWord('2026s', s), '2026s');
  eq('folding off', C.foldWord('plans', S({ foldPlurals: false })), 'plans');

  /* --- tokens and protected names --- */
  eq('brand kept together', C.tokenize('brand z app jobs', s), ['brand z', 'app', 'job']);
  eq('brand spelling folded', C.tokenize('brandz product 1 plans', s), ['brand z', 'product 1', 'plan']);
  eq('competitor kept together', C.tokenize('competitor x vs competitor y', s), ['competitor x', 'vs', 'competitor y']);
  eq('partial name is not a name', C.tokenize('brand new plan', s), ['brand', 'new', 'plan']);

  /* --- word groups --- */
  var tk = ['best', 'product 1', 'plan'];
  eq('single words', C.wordGroups(tk, 1, s), ['best', 'product 1', 'plan']);
  eq('pairs (sliding)', C.wordGroups(tk, 2, s), ['best product 1', 'product 1 plan']);
  eq('triples', C.wordGroups(tk, 3, s), ['best product 1 plan']);
  eq('term too short gives nothing', C.wordGroups(tk, 4, s), []);
  eq('once per term', C.wordGroups(['free', 'plan', 'free'], 1, s), ['free', 'plan']);
  eq('once per term (pairs)', C.wordGroups(['a1', 'b1', 'a1', 'b1'], 2, s), ['a1 b1', 'b1 a1']);
  eq('stop words skipped alone', C.wordGroups(['plan', 'for', 'family'], 1, s), ['plan', 'family']);
  eq('pair ending on joining word skipped, "for family" kept',
    C.wordGroups(['plan', 'for', 'family'], 2, s), ['for family']);

  /* --- negative match types --- */
  var neg = function (k, m) { return { keyword: k, match_type: m }; };
  eq('exact: same term', C.negativeBlocks(neg('brand z careers', 'Exact'), 'brand z careers'), true);
  eq('exact: longer term', C.negativeBlocks(neg('brand z careers', 'Exact'), 'brand z careers page'), false);
  eq('phrase: inside, in order', C.negativeBlocks(neg('customer care', 'Phrase'), 'brand z customer care number'), true);
  eq('phrase: wrong order', C.negativeBlocks(neg('customer care', 'Phrase'), 'care customer'), false);
  eq('phrase: whole words only', C.negativeBlocks(neg('job', 'Phrase'), 'jobs near me'), false);
  eq('phrase: words apart', C.negativeBlocks(neg('free pdf', 'Phrase'), 'free product 1 pdf'), false);
  eq('broad: any order', C.negativeBlocks(neg('pdf free', 'Broad'), 'free product 1 pdf'), true);
  eq('broad: missing word', C.negativeBlocks(neg('pdf free', 'Broad'), 'free product 1'), false);
  eq('case and spaces ignored', C.negativeBlocks(neg(' Free  PDF ', 'phrase'), 'FREE pdf'), true);

  /* --- negative levels (matched by IDs) --- */
  var idx = C.negativeIndex([
    { level: 'account', keyword: 'wiki', match_type: 'Broad', status: 'Enabled' },
    { level: 'shared_list', keyword: 'jobs', match_type: 'Phrase', status: 'Enabled', linked_campaigns: 'C05 C06' },
    { level: 'campaign', campaign_id: 'C09', keyword: 'login', match_type: 'Phrase', status: 'Enabled' },
    { level: 'campaign', campaign_id: 'C11', keyword: 'price', match_type: 'Phrase', status: 'Removed' },
    { level: 'ad_group', campaign_id: 'C01', adset_name: 'C01_AS01_P1', keyword: 'brand z careers', match_type: 'Exact', status: 'Enabled' }
  ]);
  var blocked = function (c, a, t) { return !!C.findBlocker(idx, c, a, t); };
  eq('account negative applies everywhere', blocked('C02', 'C02_AS01_P2', 'wiki brand z'), true);
  eq('shared list: linked campaign', blocked('C06', 'x', 'product 2 jobs'), true);
  eq('shared list: not linked', blocked('C01', 'x', 'product 2 jobs'), false);
  eq('campaign negative: own campaign', blocked('C09', 'x', 'competitor x login'), true);
  eq('campaign negative: other campaign', blocked('C05', 'x', 'competitor x login'), false);
  eq('removed negative ignored', blocked('C11', 'x', 'product 1 price'), false);
  eq('ad group negative: own ad group', blocked('C01', 'C01_AS01_P1', 'brand z careers'), true);
  eq('ad group negative: sister ad group', blocked('C01', 'C01_AS02_P1', 'brand z careers'), false);

  /* --- labels at the edges --- */
  var base = { cpql: 1000, qualifiedPct: 0.5 };
  function row(o) {
    var r = { cost: 0, conversions: 0, leads: 0, qualified_leads: 0, protectedTag: null };
    Object.keys(o).forEach(function (k) { r[k] = o[k]; });
    r.cpl = r.leads ? r.cost / r.leads : null;
    r.cpql = r.qualified_leads ? r.cost / r.qualified_leads : null;
    r.qualifiedPct = r.leads ? r.qualified_leads / r.leads : null;
    return r;
  }
  var lab = function (o, t) { return C.labelRow(row(o), base, s, t === undefined ? 900 : t).label.key; };
  eq('cut: ₹1,500 and 0 conversions', lab({ cost: 1500 }), 'cut');
  eq('not cut: ₹1,499 and 0 conversions', lab({ cost: 1499 }), 'watch');
  eq('cut: CPQL just over 2× with 5 leads', lab({ cost: 2001 * 2, conversions: 5, leads: 5, qualified_leads: 2 }), 'cut');
  eq('not cut: CPQL exactly 2×', lab({ cost: 4000, conversions: 5, leads: 5, qualified_leads: 2 }), 'watch');
  eq('not cut: 4 leads, CPQL high', lab({ cost: 8000, conversions: 4, leads: 4, qualified_leads: 1 }), 'watch');
  eq('cut: 5 leads, none qualified', lab({ cost: 1000, conversions: 5, leads: 5, qualified_leads: 0 }), 'cut');
  eq('cut: ₹5,000, 1 lead, none qualified', lab({ cost: 5000, conversions: 1, leads: 1 }), 'cut');
  eq('not cut: ₹4,999, 1 lead, none qualified', lab({ cost: 4999, conversions: 1, leads: 1 }), 'watch');
  var noQ = S(); noQ.labels.cutNoQualifiedCost = 0;
  eq('no-qualified rule can be switched off', C.labelRow(row({ cost: 9000, conversions: 1, leads: 1 }), base, noQ, 900).label.key, 'watch');
  eq('grow: 3 conv, CPL = target, Q% = account', lab({ cost: 2700, conversions: 3, leads: 3, qualified_leads: 1.5 }), 'grow');
  eq('not grow: 2 conversions', lab({ cost: 1800, conversions: 2, leads: 2, qualified_leads: 1 }), 'watch');
  eq('not grow: CPL above target', lab({ cost: 2701, conversions: 3, leads: 3, qualified_leads: 2 }), 'watch');
  eq('not grow: Q% below account', lab({ cost: 900, conversions: 3, leads: 3, qualified_leads: 1 }), 'watch');
  eq('not grow: no target known', lab({ cost: 900, conversions: 3, leads: 3, qualified_leads: 3 }, null), 'watch');
  eq('watch: ₹500', lab({ cost: 500, conversions: 1, leads: 1, qualified_leads: 1 }), 'watch');
  eq('none: ₹499', lab({ cost: 499, conversions: 1, leads: 1, qualified_leads: 1 }), 'none');
  var prot = C.labelRow(row({ cost: 9000, protectedTag: 'Brand' }), base, s, 900);
  eq('protected name is never cut', prot.label.key, 'watch');
  yes('protected name says do not block', /don't block/.test(prot.action), prot.action);

  /* --- small helpers --- */
  eq('₹ Indian grouping', C.inr(1234567), '₹12,34,567');
  eq('₹ small', C.inr(950), '₹950');
  eq('₹ missing', C.inr(null), '-');
  eq('divide by zero is null', C.div(5, 0), null);
  eq('numbers from text', C.num('₹1,234.5'), 1234.5);
  eq('blank number is 0', C.num(''), 0);
  eq('CSV with quotes', C.parseCsv('a,b\n"x, y","he said ""hi"""\n'), [{ a: 'x, y', b: 'he said "hi"' }]);
  eq('plan target CPL (one month)', Math.round(C.planTargetCpl(
    [{ month: '2026-10', sub_channel: 'Google Generic', budget_plan: '100000', leads_target: '100' },
     { month: '2026-10', sub_channel: 'Meta Leadgen', budget_plan: '999999', leads_target: '1' }],
    [{ platform: 'Google', campaign_type: 'Lead', sub_channel: 'Google Generic' }],
    '2026-10-02', '2026-10-31')), 1000);

  /* --- small end-to-end scan --- */
  var tiny = {
    searchTerms: C.parseCsv([
      'date,campaign_id,adset_name,search_term,impressions,clicks,cost,conversions,conversion_value,leads,qualified_leads',
      '2026-10-30,C05,AG1,free product 1 plans,100,10,1000,0,0,0,0',
      '2026-10-31,C05,AG1,free product 1 plans,100,10,1000,0,0,0,0',
      '2026-10-31,C05,AG1,free free pdf,50,5,500,0,0,0,0',
      '2026-10-31,C05,AG2,best product 1,200,20,3000,6,9000,6,4',
      '2026-10-31,C05,AG2,product 1 jobs,10,1,100,0,0,0,0',
      '2026-09-01,C05,AG2,best product 1,999,99,99999,0,0,0,0'
    ].join('\n')),
    negatives: [{ level: 'campaign', campaign_id: 'C05', keyword: 'jobs', match_type: 'Phrase', status: 'Enabled' }],
    campaigns: [{ campaign_id: 'C05', campaign_name: 'Google_Generic_P1_C05' }],
    targets: []
  };
  var r = C.scan(tiny, S({ windowDays: 7, targetCpl: 600 }));
  var one = {}; r.levels.account[1].forEach(function (x) { one[x.text] = x; });
  eq('window ends on last data day', [r.start, r.end], ['2026-10-25', '2026-10-31']);
  eq('old rows left out of the window', r.totals.cost, 5500);
  eq('blocked term hidden and counted', [r.blocked.termCount, r.blocked.totals.cost], [1, 100]);
  eq('"free" counted once per term, full numbers', [one.free.terms, one.free.cost], [2, 2500]);
  eq('"product 1" adds up its terms', [one['product 1'].terms, one['product 1'].cost], [2, 5000]);
  eq('"free" is cut', one.free.label, 'cut');
  eq('"best" grows', one.best.label, 'grow');
  eq('"product 1" protected, never cut', one['product 1'].label === 'cut', false);
  eq('share of spend', Math.round(one.free.shareOfSpend * 1000) / 1000, 0.455);
  eq('leak counts each term once', [r.leak.cost, r.leak.termCount], [2500, 2]);
  eq('no data in window → empty', C.scan({ searchTerms: [], negatives: [], campaigns: [], targets: [] }, s).empty, true);
  var scoped = C.scan(tiny, S({ windowDays: 7, campaignNameExcludes: 'generic' }));
  eq('campaign name filter can exclude all', scoped.empty, true);

  /* --- negatives to add --- */
  var negData = {
    searchTerms: C.parseCsv([
      'date,campaign_id,adset_name,search_term,impressions,clicks,cost,conversions,conversion_value,leads,qualified_leads',
      '2026-10-31,C05,AG1,product 1 jobs,10,5,3000,0,0,0,0',
      '2026-10-31,C06,AG9,jobs near me,10,5,2000,0,0,0,0',
      '2026-10-31,C06,AG9,product 2 job,10,5,1000,0,0,0,0',
      '2026-10-31,C05,AG1,compare product 1,10,5,4000,4,0,10,1',
      '2026-10-31,C05,AG1,compare quotes,10,5,1000,0,0,2,0',
      '2026-10-31,C05,AG2,compare plans online,10,5,900,0,0,1,0',
      '2026-10-31,C05,AG2,best product 1,100,50,20000,40,0,40,30'
    ].join('\n')),
    negatives: [{ level: 'shared_list', list_name: 'Job seekers', keyword: 'jobs', match_type: 'Phrase', status: 'Enabled', linked_campaigns: 'C11' }],
    campaigns: [{ campaign_id: 'C05', campaign_name: 'Generic_C05' }, { campaign_id: 'C06', campaign_name: 'Generic_C06' }],
    targets: []
  };
  var nr = C.scan(negData, S({ windowDays: 7, targetCpl: 600 }), { levels: ['account'] });
  var byKw = {}; nr.negatives.forEach(function (n) { byKw[n.match + ':' + n.keyword] = n; });
  yes('neg: plural typed as "jobs" (not the folded "job")', !!byKw['Phrase:jobs'], Object.keys(byKw));
  yes('neg: "job" spelling gets its own row', !!byKw['Phrase:job'], Object.keys(byKw));
  eq('neg: existing shared list is suggested by name', byKw['Phrase:jobs'] && byKw['Phrase:jobs'].existingList, 'Job seekers');
  eq('neg: several campaigns → shared list', byKw['Phrase:jobs'] && byKw['Phrase:jobs'].level, 'Shared list');
  eq('neg: one ad group → ad group', byKw['Phrase:job'] && byKw['Phrase:job'].level, 'Ad group');
  yes('neg: word with some qualified leads is not phrase-blocked', !byKw['Phrase:compare'], Object.keys(byKw));
  yes('neg: its losing searches are exact-blocked', !!byKw['Exact:compare quotes'] && !!byKw['Exact:compare plans online'], Object.keys(byKw));
  yes('neg: its winning search stays', !byKw['Exact:compare product 1'], Object.keys(byKw));
  var sumNeg = nr.negatives.reduce(function (a, n) { return a + n.cost; }, 0);
  eq('neg: savings add up without double counting', sumNeg, nr.negativesTotals.cost);
  yes('neg: no search term counted twice', sumNeg <= nr.totals.cost, sumNeg);
  var csv = C.negativesCsv(nr.negatives).split('\n');
  eq('neg: CSV header', csv[0], 'Campaign,Ad group,Keyword,Criterion Type');
  yes('neg: shared list → a campaign row per campaign', csv.indexOf('Generic_C05,,jobs,Campaign Negative Phrase') > 0 &&
    csv.indexOf('Generic_C06,,jobs,Campaign Negative Phrase') > 0, csv);
  yes('neg: ad group row', csv.indexOf('Generic_C06,AG9,job,Negative Phrase') > 0, csv);
  eq('neg: CSV quotes commas', C.negativesCsv([{ level: 'Ad group', match: 'Exact', keyword: 'a, b',
    adgroups: [{ campaign_name: 'X', adgroup: 'Y' }], campaigns: [] }]).split('\n')[1], 'X,Y,"a, b",Negative Exact');
  eq('neg: 30-day saving scales a 7-day window', Math.round(byKw['Phrase:jobs'].savePerMonth), Math.round(5000 * 30 / 7));

  /* --- per-campaign target CPL --- */
  var tg = [
    { month: '2026-10', sub_channel: 'Google Brand', product: 'P1', budget_plan: '100000', leads_target: '100' },
    { month: '2026-10', sub_channel: 'Google Brand', product: 'P2', budget_plan: '80000', leads_target: '100' }
  ];
  var cp = function (p) { return { platform: 'Google', campaign_type: 'Lead', sub_channel: 'Google Brand', product: p }; };
  eq('target: P1 campaign uses the P1 line', Math.round(C.planTargetCpl(tg, [cp('P1')], '2026-10-01', '2026-10-31')), 1000);
  eq('target: "All" campaign blends both lines', Math.round(C.planTargetCpl(tg, [cp('All')], '2026-10-01', '2026-10-31')), 900);
  eq('target: part-month window', Math.round(C.planTargetCpl(tg, [cp('P2')], '2026-10-17', '2026-10-31')), 800);

  /* --- settings rows --- */
  var rowsOut = C.settingsToRows(s);
  yes('settings: every field has a row', rowsOut.length >= 20 && rowsOut.every(function (r) { return r.key && r.label; }), rowsOut.length);
  var back = C.settingsFromRows(rowsOut, BASE);
  eq('settings: round trip changes nothing', JSON.stringify(back.settings), JSON.stringify(BASE));
  eq('settings: round trip has no errors', back.errors, []);
  var ed = C.settingsFromRows([{ key: 'windowDays', value: '14' }, { key: 'cutMinCost', value: '2,000' },
    { key: 'targetCpl', value: '850' }, { key: 'brandNames', value: 'brand z / brandz / brand-z' }], BASE).settings;
  eq('settings: window read', ed.windowDays, 14);
  eq('settings: money with commas read', ed.labels.cutMinCost, 2000);
  eq('settings: fixed target CPL', ed.targetCpl, 850);
  eq('settings: brand spellings read', ed.protectedNames.filter(function (p) { return p.tag === 'Brand'; })[0].spellings, ['brand z', 'brandz', 'brand-z']);
  eq('settings: other names kept', ed.protectedNames.filter(function (p) { return p.tag === 'Competitor'; }).length, 4);
  var bad = C.settingsFromRows([{ key: 'windowDays', value: '45' }, { key: 'maxWords', value: '9' }, { key: 'hideBlockedTerms', value: 'maybe' }], BASE);
  eq('settings: bad values keep defaults', [bad.settings.windowDays, bad.settings.maxWords, bad.settings.hideBlockedTerms], [30, 3, true]);
  eq('settings: bad values are reported', bad.errors.length, 3);
  eq('settings: blank target = from plan', C.settingsFromRows([{ key: 'targetCpl', value: '' }], BASE).settings.targetCpl, null);
  eq('settings: defaults not changed by edits', BASE.windowDays, 30);

  /* --- real dummy data (only where the files can be read) --- */
  if (typeof root.read === 'function') {
    var data = {
      searchTerms: C.parseCsv(root.read('data/search_terms_daily.csv')),
      negatives: C.parseCsv(root.read('data/negative_keywords.csv')),
      campaigns: C.parseCsv(root.read('data/dim_campaigns.csv')),
      targets: C.parseCsv(root.read('data/targets_monthly.csv'))
    };
    var R = C.scan(data, s);
    var raw = 0;
    data.searchTerms.forEach(function (x) { if (x.date >= R.start && x.date <= R.end) raw += C.num(x.cost); });
    eq('data: 30-day window', [R.start, R.end], ['2026-10-02', '2026-10-31']);
    yes('data: kept + blocked = raw window spend', Math.abs(R.totals.cost + R.blocked.totals.cost - raw) < 0.01,
      [R.totals.cost, R.blocked.totals.cost, raw]);
    yes('data: some terms are hidden by negatives', R.blocked.termCount > 0, R.blocked.termCount);
    yes('data: no kept term is blocked by a live negative', (function () {
      var ix = C.negativeIndex(data.negatives);
      var prep = C.prepare(data, s);
      return prep.terms.every(function (t) { return !C.findBlocker(ix, t.campaign_id, t.adgroup, t.term); });
    })());
    var shareSum = 0, oneCost = {};
    R.levels.account[1].forEach(function (x) { oneCost[x.text] = x; });
    yes('data: protected names never cut', R.levels.account[1].every(function (x) { return !(x.protectedTag && x.label === 'cut'); }));
    yes('data: waste words are cut', ['free', 'job', 'login', 'pdf', 'meaning', 'salary', 'course', 'download', 'career']
      .every(function (w) { return oneCost[w] && oneCost[w].label === 'cut'; }),
      ['free', 'job', 'login', 'pdf', 'meaning', 'salary', 'course', 'download', 'career'].map(function (w) { return w + ':' + (oneCost[w] && oneCost[w].label); }));
    yes('data: "brand z" is a single word row', !!oneCost['brand z'] && !oneCost.brand && !oneCost.z);
    yes('data: leak is below total spend', R.leak.cost > 0 && R.leak.cost < R.totals.cost, R.leak.cost);
    yes('data: target CPL from plan', R.targetCpl > 800 && R.targetCpl < 1000, R.targetCpl);
    R.levels.account[1].forEach(function (x) { shareSum += x.shareOfSpend; });
    yes('data: single-word shares overlap (sum above 100%), as expected', shareSum > 1, shareSum);
  }

  var failures = results.filter(function (x) { return !x.ok; });
  var out = { total: results.length, passed: results.length - failures.length, failed: failures.length, failures: failures };
  root.WORDSCAN_TEST_RESULTS = out;
  if (typeof root.print === 'function' && typeof root.document === 'undefined') {
    failures.forEach(function (f) { root.print('FAIL ' + f.name + ': got ' + JSON.stringify(f.actual) + ', expected ' + JSON.stringify(f.expected)); });
    root.print(out.passed + '/' + out.total + ' passed');
  }
})(this);
