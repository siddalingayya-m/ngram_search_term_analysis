/*
 * Search-term word scan — Google Ads Script.
 * Reads search terms and negative keywords from the account with GAQL, runs the same scan
 * as the Sheets demo, and writes the same 7 tabs into a Google Sheet you own.
 * It changes nothing in the account: no negatives are added, no bids are touched.
 *
 * Set up:
 *  1. Make an empty Google Sheet and paste its link into SPREADSHEET_URL.
 *  2. Fill TARGET_CPL. If you import a "qualified" conversion (for example a call that happened),
 *     put the conversion action names in LEAD_ACTION and QUALIFIED_ACTION.
 *  3. Preview once, then schedule it weekly.
 * Window, labels and names are then changed on the sheet's ⚙️ Settings tab.
 */
var CONFIG = {
  SPREADSHEET_URL: '',          // https://docs.google.com/spreadsheets/d/.../edit
  TARGET_CPL: 1000,             // ₹; used by 🌱 when the sheet's Target CPL is blank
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

  Logger.log(result.empty ? 'No search terms in ' + start + ' – ' + end + '.'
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

  // Search terms over the whole window (one row per ad group × term). Dated "end" so the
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
