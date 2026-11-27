// Search-term word scan - Google Ads Script. Paste this whole file into Tools > Bulk actions > Scripts.
// Fill CONFIG near the end of the file (search for "var CONFIG"). Built by scripts/build.rb; do not edit here.

/*
 * Word scan \u2014 default settings.
 * One settings block shared by the Google Sheets demo and the Google Ads Script.
 * Every number here can be changed on the \u2699\uFE0F Settings tab of the sheet.
 */
var WordScanSettings = (function () {
  return {
    /* Window: how many days back from the last day with data (7 / 14 / 30 / 90). */
    windowDays: 30,

    /* Word-group lengths to build: 1 = single words, 2 = pairs, 3 = triples. */
    minWords: 1,
    maxWords: 3,

    /* Campaign scope (case-insensitive, blank = off). */
    campaignNameContains: '',
    campaignNameExcludes: '',

    /* Hide search terms that an existing negative already blocks. */
    hideBlockedTerms: true,

    /* Optional minimums: a row is dropped if it is below any of these (0 = off). */
    minimums: { terms: 0, impressions: 0, clicks: 0, cost: 0, conversions: 0 },

    /* Label rules. */
    labels: {
      cutMinCost: 1500,          // \uD83D\uDEAB cost at least this and 0 conversions
      cutCpqlMultiple: 2,        // \uD83D\uDEAB or CPQL above this \u00D7 account CPQL ...
      cutCpqlMinLeads: 5,        //    ... with at least this many leads
      cutNoQualifiedCost: 5000,  // \uD83D\uDEAB or cost at least this and 0 qualified leads (approved 27 Nov 2026; 0 = off)
      growMinConversions: 3,     // \uD83C\uDF31 at least this many conversions,
      //                              CPL at or below target, Qualified % at or above account
      watchMinCost: 500          // \uD83D\uDC40 spend at least this, not enough for the above
    },

    /*
     * Target CPL used by \uD83C\uDF31. Blank = worked out from the plan (targets file):
     * planned budget \u00F7 planned leads for the Google Search lines in the window's months.
     */
    targetCpl: null,

    /* Words skipped when they stand alone (they still count inside pairs and triples). */
    stopWords: ['a', 'an', 'and', 'the', 'for', 'in', 'of', 'on', 'to', 'with', 'by', 'at',
      'from', 'or', 'is', 'are', 'my', 'me', 'your', 'near'],

    /* Pairs and triples that end on one of these are skipped ("product 1 for"); "for family" stays. */
    joinWords: ['a', 'an', 'and', 'the', 'for', 'in', 'of', 'on', 'to', 'with', 'by', 'at', 'from', 'or', 'is', 'are', 'near'],

    /* Plural folding ("plans" \u2192 "plan"). Words listed here are never folded. */
    foldPlurals: true,
    noFold: ['vs', 'news', 'always', 'plus', 'yes', 'this', 'its', 'less', 'class', 'access'],

    /*
     * Names kept together as one word and tagged. They are never suggested as negatives.
     * "from" spellings are folded into the first name.
     */
    protectedNames: [
      { name: 'brand z', tag: 'Brand', spellings: ['brand z', 'brandz'] },
      { name: 'product 1', tag: 'Product', spellings: ['product 1', 'product1'] },
      { name: 'product 2', tag: 'Product', spellings: ['product 2', 'product2'] },
      { name: 'competitor x', tag: 'Competitor', spellings: ['competitor x'] },
      { name: 'competitor y', tag: 'Competitor', spellings: ['competitor y'] },
      { name: 'competitor z', tag: 'Competitor', spellings: ['competitor z'] },
      { name: 'competitor k', tag: 'Competitor', spellings: ['competitor k'] }
    ],

    /* How many rows the Overview's "cut" and "grow" lists show. */
    overviewTopN: 5
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = WordScanSettings;

/*
 * Word scan \u2014 core logic (no Google APIs here).
 * Used as-is by the Google Sheets demo, the Google Ads Script and the browser preview.
 *
 * Flow: read rows \u2192 keep the window and campaigns in scope \u2192 add up each search term
 * per ad group \u2192 hide terms an existing negative blocks \u2192 split terms into word groups
 * \u2192 add up each group (once per term) \u2192 metrics \u2192 label (\uD83D\uDEAB / \uD83C\uDF31 / \uD83D\uDC40).
 */
var WordScanCore = (function () {
  'use strict';

  /* ---------- small helpers ---------- */

  function num(v) {
    if (v === null || v === undefined || v === '') return 0;
    if (typeof v === 'number') return isFinite(v) ? v : 0;
    var n = Number(String(v).replace(/[\u20B9,\s]/g, ''));
    return isFinite(n) ? n : 0;
  }

  function div(a, b) { return b ? a / b : null; }   // null shows as "-"

  function parseCsv(text) {
    var rows = [], row = [], cell = '', q = false;
    text = String(text).replace(/^\uFEFF/, '');
    for (var i = 0; i < text.length; i++) {
      var c = text[i];
      if (q) {
        if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
        else if (c === '"') q = false;
        else cell += c;
      } else if (c === '"') q = true;
      else if (c === ',') { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); cell = '';
        if (row.length > 1 || row[0] !== '') rows.push(row);
        row = [];
      } else cell += c;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    var head = rows.shift() || [];
    return rows.map(function (r) {
      var o = {};
      head.forEach(function (h, j) { o[h.trim()] = r[j] === undefined ? '' : r[j]; });
      return o;
    });
  }

  /* Dates are 'YYYY-MM-DD' strings. */
  function toDay(s) { var p = s.split('-'); return Date.UTC(+p[0], +p[1] - 1, +p[2]) / 864e5; }
  function fromDay(d) { return new Date(d * 864e5).toISOString().slice(0, 10); }
  function addDays(s, n) { return fromDay(toDay(s) + n); }
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function niceDate(s, withYear) {
    var p = s.split('-');
    return (+p[2]) + ' ' + MONTHS[+p[1] - 1] + (withYear ? ' ' + p[0] : '');
  }

  /* \u20B9 with Indian grouping: 12,34,567 */
  function inr(n, decimals) {
    if (n === null || n === undefined) return '-';
    var d = decimals || 0;
    var neg = n < 0; n = Math.abs(n);
    var fixed = n.toFixed(d), parts = fixed.split('.');
    var x = parts[0], last3 = x.slice(-3), rest = x.slice(0, -3);
    if (rest) last3 = ',' + last3;
    var out = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + last3 + (parts[1] ? '.' + parts[1] : '');
    return (neg ? '\u2212\u20B9' : '\u20B9') + out;
  }

  /* ---------- text ---------- */

  function cleanText(s) { return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim(); }

  function foldWord(w, settings) {
    if (!settings.foldPlurals || w.length <= 3 || /\d/.test(w)) return w;
    if (settings.noFold.indexOf(w) >= 0) return w;
    if (/ies$/.test(w) && w.length > 4) return w.slice(0, -3) + 'y';
    if (/(ss|us|is)$/.test(w)) return w;
    if (/s$/.test(w)) return w.slice(0, -1);
    return w;
  }

  /* Protected names, longest spelling first, as word lists. */
  function protectedIndex(settings) {
    var list = [];
    (settings.protectedNames || []).forEach(function (p) {
      p.spellings.forEach(function (sp) {
        list.push({ words: cleanText(sp).split(' '), name: cleanText(p.name), tag: p.tag });
      });
    });
    list.sort(function (a, b) { return b.words.length - a.words.length; });
    var byName = {};
    list.forEach(function (p) { byName[p.name] = p.tag; });
    return { list: list, tagOf: byName };
  }

  /* A cleaned term \u2192 tokens. Protected names become one token; other words are plural-folded. */
  function tokenize(term, settings, pIndex) { return tokenizeFull(term, settings, pIndex).tokens; }

  /* Same, plus each token's words exactly as typed ("jobs", "brandz"), needed for real negatives. */
  function tokenizeFull(term, settings, pIndex) {
    pIndex = pIndex || protectedIndex(settings);
    var words = cleanText(term).split(' ').filter(Boolean), out = [], surface = [];
    for (var i = 0; i < words.length;) {
      var hit = null;
      for (var k = 0; k < pIndex.list.length && !hit; k++) {
        var p = pIndex.list[k], ok = true;
        for (var j = 0; j < p.words.length; j++) if (words[i + j] !== p.words[j]) { ok = false; break; }
        if (ok) hit = p;
      }
      if (hit) { out.push(hit.name); surface.push(words.slice(i, i + hit.words.length).join(' ')); i += hit.words.length; }
      else { out.push(foldWord(words[i], settings)); surface.push(words[i]); i++; }
    }
    return { tokens: out, surface: surface };
  }

  /* Each word group of n tokens, once per term. Single words skip stop words. */
  function wordGroups(tokens, n, settings) {
    var seen = {}, out = [];
    for (var i = 0; i + n <= tokens.length; i++) {
      var g = tokens.slice(i, i + n).join(' ');
      if (n === 1 && settings.stopWords.indexOf(g) >= 0) continue;
      // pairs and triples that end on a joining word ("product 1 for") add nothing; "for family" stays
      var jw = settings.joinWords || [];
      if (n > 1 && jw.indexOf(tokens[i + n - 1]) >= 0) continue;
      if (!seen[g]) { seen[g] = true; out.push(g); }
    }
    return out;
  }

  /* ---------- negatives ---------- */

  /* Does this negative block the cleaned term? Plain words, no close variants (like Google's rules). */
  function negativeBlocks(neg, term) {
    var t = cleanText(term), k = cleanText(neg.keyword);
    if (!k) return false;
    var mt = String(neg.match_type || '').toLowerCase();
    if (mt === 'exact') return t === k;
    var tw = t.split(' '), kw = k.split(' ');
    if (mt === 'phrase') {
      for (var i = 0; i + kw.length <= tw.length; i++) {
        var ok = true;
        for (var j = 0; j < kw.length; j++) if (tw[i + j] !== kw[j]) { ok = false; break; }
        if (ok) return true;
      }
      return false;
    }
    // broad: every word somewhere, any order
    return kw.every(function (w) { return tw.indexOf(w) >= 0; });
  }

  /* Which negatives apply where. Matched by IDs (campaign id, ad group name inside its campaign). */
  function negativeIndex(negatives) {
    var idx = { account: [], campaign: {}, adgroup: {} };
    (negatives || []).forEach(function (n) {
      if (String(n.status || 'Enabled').toLowerCase() === 'removed') return;
      var level = String(n.level || '').toLowerCase();
      if (level === 'account') idx.account.push(n);
      else if (level === 'shared_list') {
        String(n.linked_campaigns || '').split(/[\s;|]+/).filter(Boolean).forEach(function (c) {
          (idx.campaign[c] = idx.campaign[c] || []).push(n);
        });
      } else if (level === 'campaign') (idx.campaign[n.campaign_id] = idx.campaign[n.campaign_id] || []).push(n);
      else if (level === 'ad_group') {
        var key = n.campaign_id + '|' + (n.adgroup_id || n.adset_name);   // ID when the source has one (Google Ads)
        (idx.adgroup[key] = idx.adgroup[key] || []).push(n);
      }
    });
    return idx;
  }

  function findBlocker(idx, campaignId, adgroup, term) {
    var lists = [idx.adgroup[campaignId + '|' + adgroup] || [], idx.campaign[campaignId] || [], idx.account];
    for (var i = 0; i < lists.length; i++)
      for (var j = 0; j < lists[i].length; j++)
        if (negativeBlocks(lists[i][j], term)) return lists[i][j];
    return null;
  }

  /* ---------- target CPL from the plan ---------- */

  /*
   * Planned budget \u00F7 planned leads for the plan lines that match these campaigns
   * (same sub-channel, same product; a campaign for "All" products takes every product's line).
   */
  function planTargetCpl(targets, campaigns, start, end) {
    var lines = {};
    (campaigns || []).forEach(function (c) {
      if (c.platform !== 'Google' || c.campaign_type !== 'Lead' || /YouTube/i.test(c.sub_channel)) return;
      lines[c.sub_channel + '|' + (c.product && c.product !== 'All' ? c.product : '*')] = true;
    });
    var budget = 0, leads = 0;
    (targets || []).forEach(function (t) {
      if (!lines[t.sub_channel + '|' + t.product] && !lines[t.sub_channel + '|*']) return;
      var mStart = t.month + '-01';
      var mEnd = addDays(fromDay(Date.UTC(+t.month.slice(0, 4), +t.month.slice(5, 7), 1) / 864e5), -1);
      var a = start > mStart ? start : mStart, b = end < mEnd ? end : mEnd;
      if (a > b) return;
      var f = (toDay(b) - toDay(a) + 1) / (toDay(mEnd) - toDay(mStart) + 1);
      budget += num(t.budget_plan) * f;
      leads += num(t.leads_target) * f;
    });
    return leads ? budget / leads : null;
  }

  /* ---------- step 1: window, scope, per-term totals, blocked terms ---------- */

  var METRICS = ['impressions', 'clicks', 'cost', 'conversions', 'conversion_value', 'leads', 'qualified_leads'];

  function blank() { var o = {}; METRICS.forEach(function (m) { o[m] = 0; }); return o; }
  function addInto(t, s) { METRICS.forEach(function (m) { t[m] += s[m]; }); }

  function prepare(data, settings) {
    var names = {};
    (data.campaigns || []).forEach(function (c) { names[c.campaign_id] = c.campaign_name; });
    var inc = cleanText(settings.campaignNameContains), exc = cleanText(settings.campaignNameExcludes);
    function inScope(cid) {
      var n = cleanText(names[cid] || cid);
      if (inc && n.indexOf(inc) < 0) return false;
      if (exc && n.indexOf(exc) >= 0) return false;
      return true;
    }

    var last = '';
    data.searchTerms.forEach(function (r) { if (r.date > last) last = r.date; });
    if (!last) return null;
    var start = addDays(last, -(num(settings.windowDays) || 30) + 1);

    var byTerm = {}, order = [];
    data.searchTerms.forEach(function (r) {
      if (r.date < start || r.date > last || !inScope(r.campaign_id)) return;
      var term = cleanText(r.search_term);
      if (!term) return;
      var agKey = r.adgroup_id || r.adset_name;
      var key = r.campaign_id + '|' + agKey + '|' + term;
      var t = byTerm[key];
      if (!t) {
        t = byTerm[key] = blank();
        t.campaign_id = r.campaign_id; t.campaign_name = names[r.campaign_id] || r.campaign_id;
        t.adgroup = r.adset_name; t.adgroupKey = agKey; t.term = term;
        order.push(key);
      }
      METRICS.forEach(function (m) { t[m] += num(r[m]); });
    });

    var idx = negativeIndex(data.negatives);
    var kept = [], blocked = [];
    order.forEach(function (k) {
      var t = byTerm[k];
      var b = settings.hideBlockedTerms ? findBlocker(idx, t.campaign_id, t.adgroupKey, t.term) : null;
      if (b) { t.blockedBy = b; blocked.push(t); } else kept.push(t);
    });

    return { start: start, end: last, terms: kept, blocked: blocked };
  }

  /* ---------- step 2: word groups, metrics, labels ---------- */

  function withMetrics(r, totalCost) {
    r.ctr = div(r.clicks, r.impressions);
    r.cpc = div(r.cost, r.clicks);
    r.convRate = div(r.conversions, r.clicks);
    r.costPerConv = div(r.cost, r.conversions);
    r.valuePerCost = div(r.conversion_value, r.cost);
    r.cpl = div(r.cost, r.leads);
    r.cpql = div(r.cost, r.qualified_leads);
    r.qualifiedPct = div(r.qualified_leads, r.leads);
    r.shareOfSpend = div(r.cost, totalCost);
    return r;
  }

  var LABELS = {
    cut: { key: 'cut', chip: '\uD83D\uDEAB Cut it', action: 'Add as negative' },
    grow: { key: 'grow', chip: '\uD83C\uDF31 Grow it', action: 'Add as keyword / raise bid' },
    watch: { key: 'watch', chip: '\uD83D\uDC40 Keep an eye', action: 'Check again next week' },
    none: { key: 'none', chip: '\u2014', action: '' }
  };

  function labelRow(r, base, settings, targetCpl) {
    var L = settings.labels;
    var noConvWaste = r.cost >= L.cutMinCost && r.conversions === 0;
    var badQuality = r.leads >= L.cutCpqlMinLeads && base.cpql !== null &&
      (r.qualified_leads === 0 || r.cpql > L.cutCpqlMultiple * base.cpql);
    var noQualified = L.cutNoQualifiedCost > 0 && r.cost >= L.cutNoQualifiedCost && r.qualified_leads === 0;
    if (noConvWaste || badQuality || noQualified) {
      var why = noConvWaste
        ? inr(r.cost) + ' spent, 0 conversions'
        : r.qualified_leads === 0
          ? inr(r.cost) + ' spent, ' + (r.leads ? r.leads + (r.leads === 1 ? ' lead' : ' leads') + ', none qualified' : '0 leads')
          : 'CPQL ' + inr(r.cpql) + ' vs account ' + inr(base.cpql);
      if (r.protectedTag) {
        return { label: LABELS.watch, why: why,
          action: r.protectedTag + ': fix bids or ads, don\'t block' };
      }
      return { label: LABELS.cut, why: why, action: LABELS.cut.action };
    }
    if (r.conversions >= L.growMinConversions && targetCpl !== null && r.cpl !== null && r.cpl <= targetCpl &&
        base.qualifiedPct !== null && r.qualifiedPct !== null && r.qualifiedPct >= base.qualifiedPct) {
      return { label: LABELS.grow, action: LABELS.grow.action,
        why: 'CPL ' + inr(r.cpl) + ' (target ' + inr(targetCpl) + '), ' +
          Math.round(r.qualifiedPct * 100) + '% qualified' };
    }
    if (r.cost >= L.watchMinCost) {
      var thin = r.leads < L.cutCpqlMinLeads && r.conversions < L.growMinConversions;
      return { label: LABELS.watch, action: LABELS.watch.action, why: thin ? 'Too little data to call yet'
        : 'In between: CPL ' + inr(r.cpl) + ', ' + (r.qualifiedPct === null ? '-' : Math.round(r.qualifiedPct * 100) + '%') + ' qualified' };
    }
    return { label: LABELS.none, action: '', why: '' };
  }

  function passesMinimums(r, m) {
    return r.terms >= (m.terms || 0) && r.impressions >= (m.impressions || 0) && r.clicks >= (m.clicks || 0) &&
      r.cost >= (m.cost || 0) && r.conversions >= (m.conversions || 0);
  }

  /*
   * Group by level: 'account' | 'campaign' | 'adgroup'.
   * Returns rows for each word-group length, sorted by cost.
   */
  function scopeKeyOf(level, t) {
    return level === 'account' ? '' : level === 'campaign' ? t.campaign_id : t.campaign_id + '|' + t.adgroupKey;   // by ID, so two ad groups with one name stay apart
  }

  function groupRows(terms, level, settings, ctx) {
    var pIndex = ctx.pIndex, groups = {}, scopeCost = {};
    terms.forEach(function (t) {
      var sk = scopeKeyOf(level, t);
      scopeCost[sk] = (scopeCost[sk] || 0) + t.cost;
    });
    terms.forEach(function (t) {
      if (!t.tokens) { var full = tokenizeFull(t.term, settings, pIndex); t.tokens = full.tokens; t.surface = full.surface; }
      var tokens = t.tokens;
      for (var n = settings.minWords; n <= settings.maxWords; n++) {
        wordGroups(tokens, n, settings).forEach(function (g) {
          var scopeKey = scopeKeyOf(level, t);
          var key = n + '|' + scopeKey + '|' + g;
          var r = groups[key];
          if (!r) {
            r = groups[key] = blank();
            r.n = n; r.text = g; r.terms = 0; r.termSet = {};
            r.campaign_id = level === 'account' ? '' : t.campaign_id;
            r.campaign_name = level === 'account' ? '' : t.campaign_name;
            r.adgroup = level === 'adgroup' ? t.adgroup : '';
            r.scopeKey = scopeKey;
            r.protectedTag = pIndex.tagOf[g] || null;
            if (!r.protectedTag && n > 1) {
              // a group made only of protected names (e.g. "competitor x vs competitor y" is not)
              var tags = tokensOf(g, tokens, n).map(function (tk) { return pIndex.tagOf[tk]; });
              if (tags.length && tags.every(Boolean)) r.protectedTag = tags[0];
            }
          }
          addInto(r, t);
          if (!r.termSet[t.term]) { r.termSet[t.term] = true; r.terms++; }
          // how the group was really typed, with spend (e.g. "jobs" for the group "job")
          for (var i = 0; i + n <= tokens.length; i++) {
            if (tokens.slice(i, i + n).join(' ') === g) {
              var sf = t.surface.slice(i, i + n).join(' ');
              r.surfaces = r.surfaces || {};
              r.surfaces[sf] = (r.surfaces[sf] || 0) + t.cost;
              break;
            }
          }
        });
      }
    });
    var out = {};
    for (var n = settings.minWords; n <= settings.maxWords; n++) out[n] = [];
    Object.keys(groups).forEach(function (k) {
      var r = groups[k];
      delete r.termSet;
      withMetrics(r, scopeCost[r.scopeKey]);   // share of the account / campaign / ad group spend
      if (!passesMinimums(r, settings.minimums || {})) return;
      r.targetCpl = level === 'account' ? ctx.targetCpl : ctx.targetFor(r.campaign_id);
      var lab = labelRow(r, ctx.baseline, settings, r.targetCpl);
      r.label = lab.label.key; r.chip = lab.label.chip; r.action = lab.action; r.why = lab.why;
      out[r.n].push(r);
    });
    Object.keys(out).forEach(function (n) {
      out[n].sort(function (a, b) { return b.cost - a.cost || (a.text < b.text ? -1 : 1); });
    });
    return out;
  }

  /* tokens of a group string (protected names contain spaces, so re-find them in the term's tokens) */
  function tokensOf(group, tokens, n) {
    for (var i = 0; i + n <= tokens.length; i++) {
      if (tokens.slice(i, i + n).join(' ') === group) return tokens.slice(i, i + n);
    }
    return [];
  }

  /* ---------- \uD83D\uDEAB negatives to add ---------- */

  /*
   * Builds a ready-to-upload list from the account-level \uD83D\uDEAB rows:
   *  - single words with no qualified leads at all \u2192 Phrase match on the word as typed ("jobs")
   *  - single words that still bring some qualified leads (just too few) \u2192 Exact match on their
   *    losing search terms only, so the good searches keep running
   *  - pairs and triples \u2192 Phrase match
   * A suggestion is kept only if it blocks at least \u20B9(watchMinCost) of search terms that no
   * earlier suggestion already blocks, so the savings add up without double counting.
   * Level: one ad group \u2192 ad group; one campaign \u2192 campaign; several campaigns \u2192 shared list.
   */
  function suggestNegatives(terms, acct, settings, windowDays, existing) {
    var L = settings.labels, perMonth = 30 / windowDays;
    // existing shared lists, so a known waste word can be added by linking the list instead
    var lists = {};
    (existing || []).forEach(function (n) {
      if (String(n.level).toLowerCase() !== 'shared_list' || String(n.status).toLowerCase() === 'removed') return;
      lists[cleanText(n.keyword) + '|' + String(n.match_type).toLowerCase()] = n;
    });
    var candidates = [];
    function surfacesOf(r) {
      return Object.keys(r.surfaces || {}).sort(function (a, b) { return r.surfaces[b] - r.surfaces[a]; });
    }
    var cut1 = (acct[1] || []).filter(function (r) { return r.label === 'cut'; });
    cut1.forEach(function (r) {
      if (r.qualified_leads === 0) {
        surfacesOf(r).forEach(function (sf) { candidates.push({ keyword: sf, match: 'Phrase', from: r, kind: 'word' }); });
      }
    });
    Object.keys(acct).forEach(function (n) {
      if (+n < 2) return;
      acct[n].forEach(function (r) {
        if (r.label !== 'cut') return;
        surfacesOf(r).forEach(function (sf) { candidates.push({ keyword: sf, match: 'Phrase', from: r, kind: 'group' }); });
      });
    });
    cut1.forEach(function (r) {
      if (r.qualified_leads === 0) return;
      var perTerm = {};
      terms.forEach(function (t) {
        if (wordGroups(t.tokens, 1, settings).indexOf(r.text) < 0) return;
        var p = perTerm[t.term] || (perTerm[t.term] = { cost: 0, q: 0 });
        p.cost += t.cost; p.q += t.qualified_leads;
      });
      Object.keys(perTerm).filter(function (k) { return perTerm[k].q === 0; })
        .sort(function (a, b) { return perTerm[b].cost - perTerm[a].cost; })
        .forEach(function (k) { candidates.push({ keyword: k, match: 'Exact', from: r, kind: 'term' }); });
    });

    var covered = {}, out = [];
    candidates.forEach(function (c) {
      var hit = [], add = blank();
      terms.forEach(function (t, i) {
        if (covered[i] || !negativeBlocks({ keyword: c.keyword, match_type: c.match }, t.term)) return;
        hit.push(i); addInto(add, t);
      });
      // pairs and triples must still block a real amount after the single words above
      if (!hit.length || add.cost < (c.kind === 'group' ? L.cutMinCost : L.watchMinCost)) return;
      hit.forEach(function (i) { covered[i] = true; });
      var camps = {}, groups = {};
      hit.forEach(function (i) {
        camps[terms[i].campaign_id] = terms[i].campaign_name;
        groups[terms[i].campaign_id + '|' + terms[i].adgroup] = { campaign_id: terms[i].campaign_id, campaign_name: terms[i].campaign_name, adgroup: terms[i].adgroup };
      });
      var campIds = Object.keys(camps).sort(), groupKeys = Object.keys(groups).sort();
      var level = campIds.length > 1 ? 'Shared list' : groupKeys.length > 1 ? 'Campaign' : 'Ad group';
      var list = lists[cleanText(c.keyword) + '|' + c.match.toLowerCase()];
      if (list) level = 'Shared list';
      var why = c.kind === 'term'
        ? 'Losing search inside "' + c.from.text + '" (' + c.from.why + '); this one: ' + inr(add.cost) + ', 0 qualified'
        : (c.from.text !== c.keyword ? '"' + c.from.text + '": ' : '') + c.from.why;
      out.push({
        keyword: c.keyword, match: c.match, level: level,
        campaigns: campIds.map(function (id) { return { id: id, name: camps[id] }; }),
        adgroups: groupKeys.map(function (k) { return groups[k]; }),
        existingList: list ? list.list_name : null,
        where: list ? 'Link your list "' + list.list_name + '" to ' + campIds.join(', ')
          : level === 'Shared list' ? 'New list for ' + campIds.length + ' campaigns: ' + campIds.join(', ')
          : level === 'Campaign' ? camps[campIds[0]] : groups[groupKeys[0]].campaign_name + ' \u203A ' + groups[groupKeys[0]].adgroup,
        why: why, terms: hit.length, cost: add.cost, leads: add.leads, qualified: add.qualified_leads,
        savePerMonth: add.cost * perMonth, qualifiedPerMonth: add.qualified_leads * perMonth
      });
    });
    return out;
  }

  /* Google Ads Editor rows: shared-list suggestions are written as a campaign negative in each campaign. */
  function negativesCsv(list) {
    var lines = [['Campaign', 'Ad group', 'Keyword', 'Criterion Type']];
    list.forEach(function (n) {
      if (n.level === 'Ad group') {
        lines.push([n.adgroups[0].campaign_name, n.adgroups[0].adgroup, n.keyword, 'Negative ' + n.match]);
      } else {
        n.campaigns.forEach(function (c) { lines.push([c.name, '', n.keyword, 'Campaign Negative ' + n.match]); });
      }
    });
    return lines.map(function (r) {
      return r.map(function (v) { v = String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(',');
    }).join('\n') + '\n';
  }

  /* ---------- \u2699\uFE0F settings as sheet rows (read back on every run) ---------- */

  function listText(a) { return (a || []).join(', '); }
  function listOf(v) { return String(v || '').split(',').map(cleanText).filter(Boolean); }
  function namesText(s, tag) {
    return (s.protectedNames || []).filter(function (p) { return p.tag === tag; })
      .map(function (p) { return p.spellings.join(' / '); }).join(', ');
  }
  function namesOf(v, tag) {
    return listOf(v).map(function (item) {
      var sp = item.split('/').map(cleanText).filter(Boolean);
      return { name: sp[0], tag: tag, spellings: sp };
    }).filter(function (p) { return p.name; });
  }
  function yesNo(b) { return b ? 'Yes' : 'No'; }

  /* key, label, help, read from settings, write into settings (returns an error text or nothing) */
  var SETTING_FIELDS = [
    ['windowDays', 'Window (days)', '7, 14, 30 or 90. Counts back from the last day with data.',
      function (s) { return s.windowDays; },
      function (s, v) { v = num(v); if ([7, 14, 30, 90].indexOf(v) < 0) return 'use 7, 14, 30 or 90'; s.windowDays = v; }],
    ['minWords', 'Shortest word group', '1 = single words.',
      function (s) { return s.minWords; },
      function (s, v) { v = Math.round(num(v)); if (v < 1 || v > 3) return 'use 1 to 3'; s.minWords = v; }],
    ['maxWords', 'Longest word group', '3 = up to triples. Must be at least the shortest.',
      function (s) { return s.maxWords; },
      function (s, v) { v = Math.round(num(v)); if (v < s.minWords || v > 3) return 'use ' + s.minWords + ' to 3'; s.maxWords = v; }],
    ['campaignNameContains', 'Only campaigns whose name contains', 'Blank = all campaigns.',
      function (s) { return s.campaignNameContains; }, function (s, v) { s.campaignNameContains = String(v || '').trim(); }],
    ['campaignNameExcludes', 'Skip campaigns whose name contains', 'Blank = skip none.',
      function (s) { return s.campaignNameExcludes; }, function (s, v) { s.campaignNameExcludes = String(v || '').trim(); }],
    ['hideBlockedTerms', 'Leave out terms your negatives already block', 'Yes or No.',
      function (s) { return yesNo(s.hideBlockedTerms); },
      function (s, v) { v = cleanText(v); if (v !== 'yes' && v !== 'no') return 'use Yes or No'; s.hideBlockedTerms = v === 'yes'; }],
    ['cutMinCost', '\uD83D\uDEAB Spend with 0 conversions (\u20B9)', 'A word at or above this spend with no conversions is cut.',
      function (s) { return s.labels.cutMinCost; }, function (s, v) { s.labels.cutMinCost = num(v); }],
    ['cutCpqlMultiple', '\uD83D\uDEAB CPQL above account CPQL \u00D7', 'With at least the leads below.',
      function (s) { return s.labels.cutCpqlMultiple; }, function (s, v) { if (num(v) <= 0) return 'use a number above 0'; s.labels.cutCpqlMultiple = num(v); }],
    ['cutCpqlMinLeads', '\uD83D\uDEAB \u2026needs at least this many leads', 'So one unlucky lead does not cut a word.',
      function (s) { return s.labels.cutCpqlMinLeads; }, function (s, v) { s.labels.cutCpqlMinLeads = num(v); }],
    ['cutNoQualifiedCost', '\uD83D\uDEAB Spend with 0 qualified leads (\u20B9)', '0 = off.',
      function (s) { return s.labels.cutNoQualifiedCost; }, function (s, v) { s.labels.cutNoQualifiedCost = num(v); }],
    ['growMinConversions', '\uD83C\uDF31 At least this many conversions', 'Plus CPL at or below target and Qualified % at or above the account.',
      function (s) { return s.labels.growMinConversions; }, function (s, v) { s.labels.growMinConversions = num(v); }],
    ['targetCpl', '\uD83C\uDF31 Target CPL (\u20B9)', 'Blank = from the plan (planned budget \u00F7 planned leads), per campaign.',
      function (s) { return s.targetCpl === null || s.targetCpl === undefined ? '' : s.targetCpl; },
      function (s, v) { s.targetCpl = String(v).trim() === '' ? null : num(v); }],
    ['watchMinCost', '\uD83D\uDC40 Spend to keep an eye on (\u20B9)', 'Below this a word gets no label.',
      function (s) { return s.labels.watchMinCost; }, function (s, v) { s.labels.watchMinCost = num(v); }],
    ['minTerms', 'Hide rows with fewer search terms than', '0 = show all.',
      function (s) { return s.minimums.terms; }, function (s, v) { s.minimums.terms = num(v); }],
    ['minCost', 'Hide rows with spend below (\u20B9)', '0 = show all.',
      function (s) { return s.minimums.cost; }, function (s, v) { s.minimums.cost = num(v); }],
    ['minClicks', 'Hide rows with fewer clicks than', '0 = show all.',
      function (s) { return s.minimums.clicks; }, function (s, v) { s.minimums.clicks = num(v); }],
    ['brandNames', 'Brand names (never cut)', 'Comma between names; "/" between spellings of one name.',
      function (s) { return namesText(s, 'Brand'); }, function (s, v) { s._names.Brand = namesOf(v, 'Brand'); }],
    ['productNames', 'Product names (never cut)', 'Same format.',
      function (s) { return namesText(s, 'Product'); }, function (s, v) { s._names.Product = namesOf(v, 'Product'); }],
    ['competitorNames', 'Competitor names (never cut)', 'Same format.',
      function (s) { return namesText(s, 'Competitor'); }, function (s, v) { s._names.Competitor = namesOf(v, 'Competitor'); }],
    ['stopWords', 'Words skipped on their own', 'Comma-separated. They still count inside pairs and triples.',
      function (s) { return listText(s.stopWords); }, function (s, v) { s.stopWords = listOf(v); }],
    ['joinWords', 'Pairs / triples ending on these are skipped', 'Comma-separated.',
      function (s) { return listText(s.joinWords); }, function (s, v) { s.joinWords = listOf(v); }],
    ['foldPlurals', 'Fold plurals ("plans" \u2192 "plan")', 'Yes or No.',
      function (s) { return yesNo(s.foldPlurals); },
      function (s, v) { v = cleanText(v); if (v !== 'yes' && v !== 'no') return 'use Yes or No'; s.foldPlurals = v === 'yes'; }],
    ['noFold', 'Never fold these', 'Comma-separated.',
      function (s) { return listText(s.noFold); }, function (s, v) { s.noFold = listOf(v); }],
    ['overviewTopN', 'Rows in the Overview top lists', '1 to 20.',
      function (s) { return s.overviewTopN; },
      function (s, v) { v = Math.round(num(v)); if (v < 1 || v > 20) return 'use 1 to 20'; s.overviewTopN = v; }]
  ];

  function settingsToRows(s) {
    return SETTING_FIELDS.map(function (f) { return { key: f[0], label: f[1], help: f[2], value: f[3](s) }; });
  }

  /* rows: [{key, value}] read from the sheet. Unknown keys are ignored; bad values keep the default. */
  function settingsFromRows(rows, defaults) {
    var s = JSON.parse(JSON.stringify(defaults)), errors = [], byKey = {};
    s._names = {};
    (rows || []).forEach(function (r) { if (r && r.key) byKey[String(r.key).trim()] = r.value; });
    SETTING_FIELDS.forEach(function (f) {
      if (!(f[0] in byKey)) return;
      var err = f[4](s, byKey[f[0]]);
      if (err) errors.push(f[1] + ': "' + byKey[f[0]] + '" \u2014 ' + err + '; kept ' + f[3](JSON.parse(JSON.stringify(defaults))));
    });
    ['Brand', 'Product', 'Competitor'].forEach(function (tag) {
      if (!s._names[tag]) s._names[tag] = (defaults.protectedNames || []).filter(function (p) { return p.tag === tag; });
    });
    s.protectedNames = s._names.Brand.concat(s._names.Product, s._names.Competitor);
    delete s._names;
    return { settings: s, errors: errors };
  }

  /* ---------- the whole scan ---------- */

  function scan(data, settings, opts) {
    opts = opts || {};
    var prep = prepare(data, settings);
    if (!prep || !prep.terms.length) return { empty: true, start: prep && prep.start, end: prep && prep.end };

    var totals = blank();
    prep.terms.forEach(function (t) { addInto(totals, t); });
    withMetrics(totals, totals.cost);
    var blockedTotals = blank();
    prep.blocked.forEach(function (t) { addInto(blockedTotals, t); });

    var fixedTarget = settings.targetCpl !== null && settings.targetCpl !== undefined && settings.targetCpl !== '';
    var campById = {}, scanned = {};
    (data.campaigns || []).forEach(function (c) { campById[c.campaign_id] = c; });
    prep.terms.forEach(function (t) { if (campById[t.campaign_id]) scanned[t.campaign_id] = campById[t.campaign_id]; });
    var targetCpl = fixedTarget ? num(settings.targetCpl)
      : planTargetCpl(data.targets, Object.keys(scanned).map(function (k) { return scanned[k]; }), prep.start, prep.end);
    var perCampaign = {};

    var ctx = {
      pIndex: protectedIndex(settings),
      totalCost: totals.cost,
      baseline: { cpql: totals.cpql, qualifiedPct: totals.qualifiedPct, cpl: totals.cpl },
      targetCpl: targetCpl,
      targetFor: function (cid) {
        if (fixedTarget) return targetCpl;
        if (!(cid in perCampaign)) {
          var own = campById[cid] ? planTargetCpl(data.targets, [campById[cid]], prep.start, prep.end) : null;
          perCampaign[cid] = own === null ? targetCpl : own;
        }
        return perCampaign[cid];
      }
    };

    var levels = opts.levels || ['account'];
    var byLevel = {};
    levels.forEach(function (lv) { byLevel[lv] = groupRows(prep.terms, lv, settings, ctx); });

    // The leak: spend of distinct terms that hold at least one \uD83D\uDEAB single word (account level).
    // Counted per term, so a term with two \uD83D\uDEAB words is not counted twice.
    var acct = byLevel.account || groupRows(prep.terms, 'account', settings, ctx);
    var cutWords = {};
    (acct[1] || []).forEach(function (r) { if (r.label === 'cut') cutWords[r.text] = true; });
    var leak = blank(), leakTerms = {};
    prep.terms.forEach(function (t) {
      if (wordGroups(t.tokens, 1, settings).some(function (g) { return cutWords[g]; })) {
        addInto(leak, t); leakTerms[t.term] = true;
      }
    });

    var windowDays = toDay(prep.end) - toDay(prep.start) + 1;
    var negs = suggestNegatives(prep.terms, acct, settings, windowDays, data.negatives);
    var negTotals = { count: negs.length, cost: 0, qualified: 0, savePerMonth: 0, qualifiedPerMonth: 0 };
    negs.forEach(function (n) { negTotals.cost += n.cost; negTotals.qualified += n.qualified; negTotals.savePerMonth += n.savePerMonth; negTotals.qualifiedPerMonth += n.qualifiedPerMonth; });

    var counts = {};
    Object.keys(acct).forEach(function (n) {
      var c = { cut: 0, grow: 0, watch: 0, none: 0 };
      acct[n].forEach(function (r) { c[r.label]++; });
      counts[n] = c;
    });

    var distinctTerms = {};
    prep.terms.forEach(function (t) { distinctTerms[t.term] = true; });
    var blockedDistinct = {};
    prep.blocked.forEach(function (t) { blockedDistinct[t.term] = true; });

    return {
      empty: false,
      start: prep.start,
      end: prep.end,
      windowDays: windowDays,
      provisionalFrom: addDays(prep.end, -6),
      totals: totals,
      termCount: Object.keys(distinctTerms).length,
      termRows: prep.terms.length,
      blocked: { totals: blockedTotals, termCount: Object.keys(blockedDistinct).length, rows: prep.blocked.length },
      baseline: ctx.baseline,
      targetCpl: targetCpl,
      leak: { cost: leak.cost, leads: leak.leads, qualified: leak.qualified_leads, termCount: Object.keys(leakTerms).length,
        share: div(leak.cost, totals.cost) },
      counts: counts,
      negatives: negs,
      negativesTotals: negTotals,
      levels: byLevel
    };
  }

  return {
    num: num, div: div, parseCsv: parseCsv, cleanText: cleanText, foldWord: foldWord,
    tokenize: tokenize, wordGroups: wordGroups, protectedIndex: protectedIndex,
    negativeBlocks: negativeBlocks, negativeIndex: negativeIndex, findBlocker: findBlocker,
    settingsToRows: settingsToRows, settingsFromRows: settingsFromRows,
    tokenizeFull: tokenizeFull, suggestNegatives: suggestNegatives, negativesCsv: negativesCsv,
    planTargetCpl: planTargetCpl, prepare: prepare, labelRow: labelRow, scan: scan,
    addDays: addDays, niceDate: niceDate, inr: inr, LABELS: LABELS
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = WordScanCore;

/*
 * Word scan \u2014 tab layouts.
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

  /* Style keys \u2192 look. Writers turn these into Sheets calls or CSS. */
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
  // inr = \u20B9 with lakh commas, int, pct (0.0%), dec1 (1 decimal), times (0.00\u00D7), text, bar

  function cell(v, fmt, style, extra) {
    var c = { v: v === undefined ? '' : v, fmt: fmt || 'text', style: style || 'cell' };
    if (extra) Object.keys(extra).forEach(function (k) { c[k] = extra[k]; });
    return c;
  }
  function blankRow(n) { var r = []; for (var i = 0; i < n; i++) r.push(cell('')); return r; }

  function lakhs(n) {
    if (n === null || n === undefined) return '-';
    if (Math.abs(n) >= 1e7) return '\u20B9' + (n / 1e7).toFixed(2) + ' Cr';
    if (Math.abs(n) >= 1e5) return '\u20B9' + (n / 1e5).toFixed(2) + ' L';
    return C.inr(n);
  }
  function pct(x, d) { return x === null || x === undefined ? '-' : (x * 100).toFixed(d === undefined ? 0 : d) + '%'; }
  function count(n) { return C.inr(Math.round(n)).slice(1); }
  function plural(n, one, many) { return count(n) + ' ' + (n === 1 ? one : many); }

  function windowText(r) {
    var y1 = r.start.slice(0, 4) !== r.end.slice(0, 4);
    return 'last ' + r.windowDays + ' days (' + C.niceDate(r.start, y1) + ' \u2013 ' + C.niceDate(r.end, true) + ')';
  }

  /* ---------- \uD83D\uDD0E Overview ---------- */

  /* Short "how to use" box: one wording for the Google Sheet, one for the web preview. */
  var HOW_TO = {
    sheet: [
      '\uD83D\uDC4B How to use this sheet',
      'You are looking at the finished output: every tab below is already built from the demo data. Nothing to do.',
      'Want to run it yourself? File \u2192 Make a copy. In your copy, change a yellow value on \u2699\uFE0F Settings (e.g. window 30 \u2192 7), then menu \uD83D\uDD0E Word scan \u2192 Run the scan.'
    ],
    web: [
      '\uD83D\uDC4B How to use this page',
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
        'Try a longer window or clear the filters on \u2699\uFE0F Settings.', 'text', 'empty')].concat(blankRow(W - 1)), 28);
      mergeRow(1, 0, W - 1);
      return { name: '\uD83D\uDD0E Overview', rows: rows, merges: merges, heights: heights, widths: widthsOverview(), gridlines: false };
    }

    var t = r.totals;

    var i = push([cell('Search-term word scan \u00B7 ' + windowText(r), 'text', 'title')].concat(blankRow(W - 1)), 34);
    mergeRow(i, 0, W - 1);
    i = push([cell('Google Search \u00B7 ' + plural(r.termCount, 'search term', 'search terms') + ' \u00B7 ' +
      C.inr(t.cost) + ' spend \u00B7 scanned ' + runAt, 'text', 'subtitle')].concat(blankRow(W - 1)), 20);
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
        note: plural(r.blocked.termCount, 'term', 'terms') + ' (' + C.inr(r.blocked.totals.cost) + ') already blocked by your negatives \u2014 left out' },
      { label: 'LEAKING INTO \uD83D\uDEAB WORDS', value: lakhs(r.leak.cost) + ' \u00B7 ' + pct(r.leak.share), leak: true,
        note: plural(r.leak.termCount, 'search term holds', 'search terms hold') + ' a \uD83D\uDEAB word \u00B7 ' +
          plural(Math.round(r.leak.qualified), 'qualified lead', 'qualified leads') + ' from them' },
      { label: 'ACCOUNT CPQL', value: C.inr(r.baseline.cpql),
        note: '\uD83D\uDEAB fires above ' + C.inr(settings.labels.cutCpqlMultiple * r.baseline.cpql) + ' (' +
          settings.labels.cutCpqlMultiple + '\u00D7 account) \u00B7 CPL ' + C.inr(r.baseline.cpl) },
      { label: 'QUALIFIED %', value: pct(r.baseline.qualifiedPct),
        note: count(t.qualified_leads) + ' of ' + count(t.leads) +
          ' leads picked up the call \u00B7 \uD83C\uDF31 needs this or better and CPL \u2264 ' + C.inr(r.targetCpl) + ' (plan)' }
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
    topTable('\uD83D\uDEAB Top ' + settings.overviewTopN + ' words to cut', 'cut');
    if (r.negativesTotals) {
      var NT = r.negativesTotals;
      var q2 = push([cell('\u279C ' + plural(NT.count, 'negative keyword is', 'negative keywords are') + ' ready on \uD83D\uDEAB Negatives to Add: about ' +
        lakhs(NT.savePerMonth) + ' a month saved, about ' + Math.round(NT.qualifiedPerMonth) + ' qualified leads a month given up.', 'text', 'callout')]
        .concat(blankRow(W - 1).map(function () { return cell('', 'text', 'callout'); })), 26);
      mergeRow(q2, 0, W - 1);
      push(blankRow(W), 16);
    }
    topTable('\uD83C\uDF31 Top ' + settings.overviewTopN + ' words to grow', 'grow');

    // Label counts
    var j2 = push([cell('How many rows got each label', 'text', 'section')].concat(blankRow(W - 1)), 26);
    mergeRow(j2, 0, W - 1);
    var lens = [];
    for (var n = settings.minWords; n <= settings.maxWords; n++) lens.push(n);
    var lenName = { 1: 'Single words', 2: 'Word pairs', 3: 'Word triples' };
    push([cell('Label', 'text', 'headLeft')].concat(lens.map(function (n) { return cell(lenName[n] || n + ' words', 'text', 'head'); }))
      .concat(blankRow(W - 1 - lens.length)), 24);
    [['cut', '\uD83D\uDEAB Cut it'], ['grow', '\uD83C\uDF31 Grow it'], ['watch', '\uD83D\uDC40 Keep an eye'], ['none', '\u2014 No call']].forEach(function (p, ix) {
      var band = ix % 2 ? 'Band' : '';
      push([cell(p[1], 'text', p[0])].concat(lens.map(function (n) { return cell(r.counts[n][p[0]], 'int', 'cell' + band); }))
        .concat(blankRow(W - 1 - lens.length)), 22);
    });
    push(blankRow(W), 16);

    // Notes
    [
      'Qualified leads from ' + C.niceDate(r.provisionalFrom) + ' \u2013 ' + C.niceDate(r.end) +
        ' are still coming in (a call can take up to 7 days), so recent CPQL reads a little high.',
      'Word rows overlap: one search term adds its full numbers to every word in it, so a column does not add up to the total. ' +
        'The leak tile counts each search term once.',
      'Brand, product and competitor names are kept whole ("brand z", "competitor x") and are never marked \uD83D\uDEAB.',
      'Change the window, word lengths and label rules on \u2699\uFE0F Settings, then run the scan again.'
    ].forEach(function (s) {
      var q = push([cell('\u2022 ' + s, 'text', 'note')].concat(blankRow(W - 1)), 20);
      mergeRow(q, 0, W - 1);
    });

    return { name: '\uD83D\uDD0E Overview', rows: rows, merges: merges, heights: heights, widths: widthsOverview(), gridlines: false };
  }
  function widthsOverview() { return [170, 110, 96, 96, 90, 100, 250, 190]; }

  /* ---------- \uD83D\uDD24 Single Words (and later pairs / triples, campaign, ad group) ---------- */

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
    rows.push([cell(titleLead + ' \u00B7 ' + windowText(r), 'text', 'title')].concat(blankRow(W - 1)));
    heights[0] = 32; merges.push({ row: 0, col: 0, rows: 1, cols: 8 });
    rows.push([cell(plural(list.length, 'row', 'rows') + ' \u00B7 ' + (opts.sortNote || 'sorted by spend') + ' \u00B7 \uD83D\uDEAB ' + c.cut + ' \u00B7 \uD83C\uDF31 ' + c.grow + ' \u00B7 \uD83D\uDC40 ' + c.watch +
      ' \u00B7 rows overlap, so columns don\'t add up to the total', 'text', 'subtitle')].concat(blankRow(W - 1)));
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
      rows.push([cell('No rows pass the minimums on \u2699\uFE0F Settings.', 'text', 'empty')].concat(blankRow(W - 1)));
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

  /* ---------- \uD83D\uDEAB Negatives to Add ---------- */

  var NEG_COLS = [
    { h: 'Negative keyword', w: 210 }, { h: 'Match type', w: 84 }, { h: 'Level', w: 96 }, { h: 'Where', w: 400 },
    { h: 'Why', w: 330 }, { h: 'Search terms it blocks', w: 86 }, { h: 'Spend it blocks', w: 100 }, { h: 'Leads', w: 64 },
    { h: 'Qualified leads', w: 80 }, { h: 'Saves / month', w: 100 }, { h: 'Qualified leads / month given up', w: 112 }
  ];

  function negativesTab(r) {
    var list = r.negatives || [], T = r.negativesTotals || { count: 0, cost: 0, qualified: 0, savePerMonth: 0, qualifiedPerMonth: 0 };
    var W = NEG_COLS.length, rows = [], merges = [], heights = {};
    rows.push([cell('Negatives to add \u00B7 ' + windowText(r), 'text', 'title')].concat(blankRow(W - 1)));
    heights[0] = 32; merges.push({ row: 0, col: 0, rows: 1, cols: 6 });
    var cpqlBlocked = T.qualified ? T.cost / T.qualified : null;
    rows.push([cell(plural(list.length, 'negative', 'negatives') + ' \u00B7 saves about ' + lakhs(T.savePerMonth) + ' a month \u00B7 gives up about ' +
      Math.round(T.qualifiedPerMonth) + ' qualified leads a month (CPQL ' + C.inr(cpqlBlocked) + ' on what is blocked vs ' +
      C.inr(r.baseline.cpql) + ' account) \u00B7 each search term is counted once, so the money column adds up', 'text', 'subtitle')].concat(blankRow(W - 1)));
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
      rows.push([cell('Nothing to add this time: no \uD83D\uDEAB rows block enough spend.', 'text', 'empty')].concat(blankRow(W - 1)));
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
      'Level: one ad group \u2192 ad group negative; one campaign \u2192 campaign negative; several campaigns \u2192 a shared negative list linked to them.',
      'Google Ads Editor: menu \uD83D\uDD0E Word scan \u2192 "Negatives as a CSV file". Shared-list rows are written as a campaign negative in each campaign, so the file imports in one go.',
      'Saves / month = what the blocked searches cost in this window, scaled to 30 days. It assumes the budget is not simply spent elsewhere.'
    ].forEach(function (s) {
      rows.push([cell('\u2022 ' + s, 'text', 'note')].concat(blankRow(W - 1)));
      merges.push({ row: rows.length - 1, col: 0, rows: 1, cols: W });
    });
    return {
      name: '\uD83D\uDEAB Negatives to Add', rows: rows, merges: merges, heights: heights,
      widths: NEG_COLS.map(function (c) { return c.w; }), freezeRows: 4, gridlines: true
    };
  }

  /* ---------- \u2699\uFE0F Settings & Run Log ---------- */

  var LOG_HEADS = ['Run at', 'Window', 'Search terms', 'Spend scanned', 'Leaking into \uD83D\uDEAB words', '\uD83D\uDEAB words', '\uD83C\uDF31 words', 'Negatives', 'Saves / month'];
  var SETTINGS_KEY_COL = 9;   // hidden column J holds each setting's key, so edits are read back by key

  function runLogRow(r, runAt) {
    if (r.empty) return [runAt, r.start ? C.niceDate(r.start) + ' \u2013 ' + C.niceDate(r.end, true) : '-', 0, 0, 0, 0, 0, 0, 0];
    return [runAt, C.niceDate(r.start) + ' \u2013 ' + C.niceDate(r.end, true), r.termCount, Math.round(r.totals.cost), Math.round(r.leak.cost),
      r.counts[1] ? r.counts[1].cut : 0, r.counts[1] ? r.counts[1].grow : 0, r.negatives.length, Math.round(r.negativesTotals.savePerMonth)];
  }

  function settingsTab(r, settings, runAt, extras) {
    var W = 10, rows = [], merges = [], heights = {};
    function row(cells, h) { while (cells.length < W) cells.push(cell('')); rows.push(cells); if (h) heights[rows.length - 1] = h; return rows.length - 1; }
    var i = row([cell('Settings & run log', 'text', 'title')], 32); merges.push({ row: i, col: 0, rows: 1, cols: 3 });
    i = row([cell('Change a value in the yellow column, then run \uD83D\uDD0E Word scan \u2192 Run the scan. Every tab is rebuilt; these values are kept.', 'text', 'subtitle')], 20);
    merges.push({ row: i, col: 0, rows: 1, cols: 3 });
    (extras.settingsErrors || []).forEach(function (e) {
      var k = row([cell('\u26A0\uFE0F ' + e, 'text', 'tileNoteLeak')], 20); merges.push({ row: k, col: 0, rows: 1, cols: 3 });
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
      name: '\u2699\uFE0F Settings & Run Log', rows: rows, merges: merges, heights: heights,
      widths: [300, 210, 420, 110, 130, 70, 70, 80, 110, 80], hiddenCols: [SETTINGS_KEY_COL], gridlines: false
    };
  }

  /* ---------- all tabs ---------- */

  var TAB_NAMES = ['\uD83D\uDD0E Overview', '\uD83D\uDD24 Single Words', '\uD83D\uDD20 Word Pairs & Triples', '\uD83D\uDCE3 By Campaign', '\uD83C\uDFAF By Ad Group',
    '\uD83D\uDEAB Negatives to Add', '\u2699\uFE0F Settings & Run Log'];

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
        tabs.push({ name: name, rows: [[cell('Nothing to scan in this window. See \uD83D\uDD0E Overview.', 'text', 'empty')]],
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

/*
 * Word scan \u2014 Google Sheets demo runner (Apps Script).
 * Reads the dummy data tabs and the \u2699\uFE0F settings, runs the scan, rebuilds the 7 tabs.
 * Menu: \uD83D\uDD0E Word scan \u2192 Run the scan / Negatives as a CSV file.
 */

// Data tabs are named like the CSV files, which is what File \u2192 Import \u2192 "Insert new sheet(s)" does.
var WS_DATA_TABS = {
  searchTerms: 'search_terms_daily',
  negatives: 'negative_keywords',
  campaigns: 'dim_campaigns',
  targets: 'targets_monthly'
};

var WS_FORMATS = {
  inr: '[>=10000000]"\u20B9"##\\,##\\,##\\,##0;[>=100000]"\u20B9"##\\,##\\,##0;"\u20B9"#,##0',
  int: '#,##0',
  pct: '0%',
  pct1: '0.0%',
  dec1: '0.0',
  times: '0.00"\u00D7"',
  text: '@',
  bar: '0.00'   // never "@": a formula typed into a text cell stays text and the bar would not draw
};

function onOpen() {
  SpreadsheetApp.getUi().createMenu('\uD83D\uDD0E Word scan')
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
    'then in Google Ads Editor use Account \u2192 Import \u2192 From file.</p>').setWidth(420).setHeight(150);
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
    if (!sh) throw new Error('Missing data tab "' + WS_DATA_TABS[key] + '". Import data/' + WS_DATA_TABS[key] + '.csv with File \u2192 Import \u2192 Upload \u2192 Insert new sheet(s).');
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

/*
 * Search-term word scan \u2014 Google Ads Script.
 * Reads search terms and negative keywords from the account with GAQL, runs the same scan
 * as the Sheets demo, and writes the same 7 tabs into a Google Sheet you own.
 * It changes nothing in the account: no negatives are added, no bids are touched.
 *
 * Set up:
 *  1. Make an empty Google Sheet and paste its link into SPREADSHEET_URL.
 *  2. Fill TARGET_CPL. If you import a "qualified" conversion (for example a call that happened),
 *     put the conversion action names in LEAD_ACTION and QUALIFIED_ACTION.
 *  3. Preview once, then schedule it weekly.
 * Window, labels and names are then changed on the sheet's \u2699\uFE0F Settings tab.
 */
var CONFIG = {
  SPREADSHEET_URL: '',          // https://docs.google.com/spreadsheets/d/.../edit
  TARGET_CPL: 1000,             // \u20B9; used by \uD83C\uDF31 when the sheet's Target CPL is blank
  LEAD_ACTION: '',              // conversion action name that counts a lead; blank = all conversions
  QUALIFIED_ACTION: '',         // conversion action name for a qualified lead; blank = no lead-quality columns
  INCLUDE_PAUSED_CAMPAIGNS: false
};

function main() {
  if (!CONFIG.SPREADSHEET_URL) throw new Error('Paste your Google Sheet link into CONFIG.SPREADSHEET_URL first.');
  var ss = SpreadsheetApp.openByUrl(CONFIG.SPREADSHEET_URL);
  var tz = AdsApp.currentAccount().getTimeZone();

  // Settings saved on the sheet (window, labels, names) win over the defaults.
  var sh = ss.getSheetByName(WordScanLayout.TAB_NAMES[6]);
  var saved = sh ? wsReadSettingsTab_(sh) : { rows: [], runLog: [] };
  var parsed = WordScanCore.settingsFromRows(saved.rows, WordScanSettings);
  var settings = parsed.settings;
  if (settings.targetCpl === null || settings.targetCpl === undefined) settings.targetCpl = CONFIG.TARGET_CPL;

  // Window ends yesterday in the account's time zone.
  var end = Utilities.formatDate(new Date(Date.now() - 864e5), tz, 'yyyy-MM-dd');
  var start = WordScanCore.addDays(end, -settings.windowDays + 1);

  var data = adsReadData_(start, end);
  var result = WordScanCore.scan(data, settings, { levels: ['account', 'campaign', 'adgroup'] });
  var runAt = Utilities.formatDate(new Date(), tz, 'd MMM yyyy, HH:mm');
  var tabs = WordScanLayout.build(result, settings, runAt, { settingsErrors: parsed.errors, runLog: saved.runLog });
  tabs.forEach(function (tab) { wsWriteTab_(ss, tab, WordScanLayout.TAB_NAMES.indexOf(tab.name)); });

  Logger.log(result.empty ? 'No search terms in ' + start + ' \u2013 ' + end + '.'
    : 'Scanned ' + result.termCount + ' search terms, ' + WordScanCore.inr(result.totals.cost) + '. ' +
      result.negatives.length + ' negatives suggested on the sheet. Nothing was changed in the account.');
  return result;
}

/* ---------- GAQL reads ---------- */

function adsRows_(query) {
  var out = [], it = AdsApp.search(query);
  while (it.hasNext()) out.push(it.next());
  return out;
}

function adsReadData_(start, end) {
  var status = CONFIG.INCLUDE_PAUSED_CAMPAIGNS ? "IN ('ENABLED', 'PAUSED')" : "= 'ENABLED'";
  var scope = "campaign.advertising_channel_type = 'SEARCH' AND campaign.status " + status;
  var dates = "segments.date BETWEEN '" + start + "' AND '" + end + "'";

  var campaigns = adsRows_('SELECT campaign.id, campaign.name FROM campaign WHERE ' + scope)
    .map(function (r) { return { campaign_id: String(r.campaign.id), campaign_name: r.campaign.name }; });
  var inScope = {};
  campaigns.forEach(function (c) { inScope[c.campaign_id] = true; });

  // Search terms over the whole window (one row per ad group \u00D7 term). Dated "end" so the
  // core's window keeps them all.
  var terms = {}, order = [];
  adsRows_('SELECT campaign.id, ad_group.id, ad_group.name, search_term_view.search_term, metrics.impressions, ' +
      'metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.conversions_value ' +
      'FROM search_term_view WHERE ' + scope + ' AND ' + dates).forEach(function (r) {
    var key = r.campaign.id + '|' + r.adGroup.id + '|' + r.searchTermView.searchTerm;
    var t = terms[key];
    if (!t) {
      t = terms[key] = { date: end, campaign_id: String(r.campaign.id), adgroup_id: String(r.adGroup.id), adset_name: r.adGroup.name,
        search_term: r.searchTermView.searchTerm, impressions: 0, clicks: 0, cost: 0, conversions: 0, conversion_value: 0,
        leads: 0, qualified_leads: 0 };
      order.push(key);
    }
    var m = r.metrics || {};
    t.impressions += Number(m.impressions || 0);
    t.clicks += Number(m.clicks || 0);
    t.cost += Number(m.costMicros || 0) / 1e6;
    t.conversions += Number(m.conversions || 0);
    t.conversion_value += Number(m.conversionsValue || 0);
  });

  // Leads and qualified leads from named conversion actions, when set.
  if (CONFIG.LEAD_ACTION || CONFIG.QUALIFIED_ACTION) {
    adsRows_('SELECT campaign.id, ad_group.id, search_term_view.search_term, segments.conversion_action_name, ' +
        'metrics.all_conversions FROM search_term_view WHERE ' + scope + ' AND ' + dates).forEach(function (r) {
      var t = terms[r.campaign.id + '|' + r.adGroup.id + '|' + r.searchTermView.searchTerm];
      if (!t) return;
      var n = Number((r.metrics || {}).allConversions || 0), action = r.segments.conversionActionName;
      if (action === CONFIG.LEAD_ACTION) t.leads += n;
      if (action === CONFIG.QUALIFIED_ACTION) t.qualified_leads += n;
    });
  }
  order.forEach(function (k) {
    var t = terms[k];
    if (!CONFIG.LEAD_ACTION) t.leads = t.conversions;
    // No qualified action: treat every lead as qualified, so the quality rules fall back to cost per lead.
    if (!CONFIG.QUALIFIED_ACTION) t.qualified_leads = t.leads;
  });

  // Negatives, matched by IDs.
  var negatives = [];
  adsRows_("SELECT campaign.id, ad_group.id, ad_group.name, ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type " +
      "FROM ad_group_criterion WHERE ad_group_criterion.negative = TRUE AND ad_group_criterion.type = 'KEYWORD' " +
      "AND ad_group_criterion.status != 'REMOVED' AND " + scope).forEach(function (r) {
    negatives.push({ level: 'ad_group', campaign_id: String(r.campaign.id), adgroup_id: String(r.adGroup.id), adset_name: r.adGroup.name,
      keyword: r.adGroupCriterion.keyword.text, match_type: r.adGroupCriterion.keyword.matchType, status: 'Enabled' });
  });
  adsRows_("SELECT campaign.id, campaign_criterion.keyword.text, campaign_criterion.keyword.match_type FROM campaign_criterion " +
      "WHERE campaign_criterion.negative = TRUE AND campaign_criterion.type = 'KEYWORD' AND campaign_criterion.status != 'REMOVED' AND " +
      scope).forEach(function (r) {
    negatives.push({ level: 'campaign', campaign_id: String(r.campaign.id), keyword: r.campaignCriterion.keyword.text,
      match_type: r.campaignCriterion.keyword.matchType, status: 'Enabled' });
  });
  var links = {};
  adsRows_("SELECT campaign.id, shared_set.id FROM campaign_shared_set WHERE shared_set.type = 'NEGATIVE_KEYWORDS' " +
      "AND shared_set.status = 'ENABLED' AND campaign_shared_set.status = 'ENABLED' AND " + scope).forEach(function (r) {
    var id = String(r.sharedSet.id);
    (links[id] = links[id] || []).push(String(r.campaign.id));
  });
  adsRows_("SELECT shared_set.id, shared_set.name, shared_set.type, shared_criterion.keyword.text, shared_criterion.keyword.match_type " +
      "FROM shared_criterion WHERE shared_criterion.type = 'KEYWORD' AND shared_set.status = 'ENABLED'").forEach(function (r) {
    var type = String(r.sharedSet.type), id = String(r.sharedSet.id);
    var base = { list_name: r.sharedSet.name, keyword: r.sharedCriterion.keyword.text, match_type: r.sharedCriterion.keyword.matchType, status: 'Enabled' };
    if (type === 'ACCOUNT_LEVEL_NEGATIVE_KEYWORDS') { base.level = 'account'; negatives.push(base); }   // applies everywhere
    else if (type === 'NEGATIVE_KEYWORDS' && links[id]) {
      base.level = 'shared_list'; base.linked_campaigns = links[id].join(' '); negatives.push(base);
    }
  });

  return {
    searchTerms: order.map(function (k) { return terms[k]; }).filter(function (t) { return inScope[t.campaign_id]; }),
    negatives: negatives,
    campaigns: campaigns,
    targets: []
  };
}

