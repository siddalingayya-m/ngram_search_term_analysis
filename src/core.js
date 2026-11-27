/*
 * Word scan — core logic (no Google APIs here).
 * Used as-is by the Google Sheets demo, the Google Ads Script and the browser preview.
 *
 * Flow: read rows → keep the window and campaigns in scope → add up each search term
 * per ad group → hide terms an existing negative blocks → split terms into word groups
 * → add up each group (once per term) → metrics → label (🚫 / 🌱 / 👀).
 */
var WordScanCore = (function () {
  'use strict';

  /* ---------- small helpers ---------- */

  function num(v) {
    if (v === null || v === undefined || v === '') return 0;
    if (typeof v === 'number') return isFinite(v) ? v : 0;
    var n = Number(String(v).replace(/[₹,\s]/g, ''));
    return isFinite(n) ? n : 0;
  }

  function div(a, b) { return b ? a / b : null; }   // null shows as "-"

  function parseCsv(text) {
    var rows = [], row = [], cell = '', q = false;
    text = String(text).replace(/^﻿/, '');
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

  /* ₹ with Indian grouping: 12,34,567 */
  function inr(n, decimals) {
    if (n === null || n === undefined) return '-';
    var d = decimals || 0;
    var neg = n < 0; n = Math.abs(n);
    var fixed = n.toFixed(d), parts = fixed.split('.');
    var x = parts[0], last3 = x.slice(-3), rest = x.slice(0, -3);
    if (rest) last3 = ',' + last3;
    var out = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + last3 + (parts[1] ? '.' + parts[1] : '');
    return (neg ? '−₹' : '₹') + out;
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

  /* A cleaned term → tokens. Protected names become one token; other words are plural-folded. */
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
   * Planned budget ÷ planned leads for the plan lines that match these campaigns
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
    cut: { key: 'cut', chip: '🚫 Cut it', action: 'Add as negative' },
    grow: { key: 'grow', chip: '🌱 Grow it', action: 'Add as keyword / raise bid' },
    watch: { key: 'watch', chip: '👀 Keep an eye', action: 'Check again next week' },
    none: { key: 'none', chip: '—', action: '' }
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

  /* ---------- 🚫 negatives to add ---------- */

  /*
   * Builds a ready-to-upload list from the account-level 🚫 rows:
   *  - single words with no qualified leads at all → Phrase match on the word as typed ("jobs")
   *  - single words that still bring some qualified leads (just too few) → Exact match on their
   *    losing search terms only, so the good searches keep running
   *  - pairs and triples → Phrase match
   * A suggestion is kept only if it blocks at least ₹(watchMinCost) of search terms that no
   * earlier suggestion already blocks, so the savings add up without double counting.
   * Level: one ad group → ad group; one campaign → campaign; several campaigns → shared list.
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
          : level === 'Campaign' ? camps[campIds[0]] : groups[groupKeys[0]].campaign_name + ' › ' + groups[groupKeys[0]].adgroup,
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

  /* ---------- ⚙️ settings as sheet rows (read back on every run) ---------- */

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
    ['cutMinCost', '🚫 Spend with 0 conversions (₹)', 'A word at or above this spend with no conversions is cut.',
      function (s) { return s.labels.cutMinCost; }, function (s, v) { s.labels.cutMinCost = num(v); }],
    ['cutCpqlMultiple', '🚫 CPQL above account CPQL ×', 'With at least the leads below.',
      function (s) { return s.labels.cutCpqlMultiple; }, function (s, v) { if (num(v) <= 0) return 'use a number above 0'; s.labels.cutCpqlMultiple = num(v); }],
    ['cutCpqlMinLeads', '🚫 …needs at least this many leads', 'So one unlucky lead does not cut a word.',
      function (s) { return s.labels.cutCpqlMinLeads; }, function (s, v) { s.labels.cutCpqlMinLeads = num(v); }],
    ['cutNoQualifiedCost', '🚫 Spend with 0 qualified leads (₹)', '0 = off.',
      function (s) { return s.labels.cutNoQualifiedCost; }, function (s, v) { s.labels.cutNoQualifiedCost = num(v); }],
    ['growMinConversions', '🌱 At least this many conversions', 'Plus CPL at or below target and Qualified % at or above the account.',
      function (s) { return s.labels.growMinConversions; }, function (s, v) { s.labels.growMinConversions = num(v); }],
    ['targetCpl', '🌱 Target CPL (₹)', 'Blank = from the plan (planned budget ÷ planned leads), per campaign.',
      function (s) { return s.targetCpl === null || s.targetCpl === undefined ? '' : s.targetCpl; },
      function (s, v) { s.targetCpl = String(v).trim() === '' ? null : num(v); }],
    ['watchMinCost', '👀 Spend to keep an eye on (₹)', 'Below this a word gets no label.',
      function (s) { return s.labels.watchMinCost; }, function (s, v) { s.labels.watchMinCost = num(v); }],
    ['minTerms', 'Hide rows with fewer search terms than', '0 = show all.',
      function (s) { return s.minimums.terms; }, function (s, v) { s.minimums.terms = num(v); }],
    ['minCost', 'Hide rows with spend below (₹)', '0 = show all.',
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
    ['foldPlurals', 'Fold plurals ("plans" → "plan")', 'Yes or No.',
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
      if (err) errors.push(f[1] + ': "' + byKey[f[0]] + '" — ' + err + '; kept ' + f[3](JSON.parse(JSON.stringify(defaults))));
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

    // The leak: spend of distinct terms that hold at least one 🚫 single word (account level).
    // Counted per term, so a term with two 🚫 words is not counted twice.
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
