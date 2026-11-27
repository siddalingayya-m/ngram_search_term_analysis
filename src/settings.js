/*
 * Word scan — default settings.
 * One settings block shared by the Google Sheets demo and the Google Ads Script.
 * Every number here can be changed on the ⚙️ Settings tab of the sheet.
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
      cutMinCost: 1500,          // 🚫 cost at least this and 0 conversions
      cutCpqlMultiple: 2,        // 🚫 or CPQL above this × account CPQL ...
      cutCpqlMinLeads: 5,        //    ... with at least this many leads
      cutNoQualifiedCost: 5000,  // 🚫 or cost at least this and 0 qualified leads (approved 27 Nov 2026; 0 = off)
      growMinConversions: 3,     // 🌱 at least this many conversions,
      //                              CPL at or below target, Qualified % at or above account
      watchMinCost: 500          // 👀 spend at least this, not enough for the above
    },

    /*
     * Target CPL used by 🌱. Blank = worked out from the plan (targets file):
     * planned budget ÷ planned leads for the Google Search lines in the window's months.
     */
    targetCpl: null,

    /* Words skipped when they stand alone (they still count inside pairs and triples). */
    stopWords: ['a', 'an', 'and', 'the', 'for', 'in', 'of', 'on', 'to', 'with', 'by', 'at',
      'from', 'or', 'is', 'are', 'my', 'me', 'your', 'near'],

    /* Pairs and triples that end on one of these are skipped ("product 1 for"); "for family" stays. */
    joinWords: ['a', 'an', 'and', 'the', 'for', 'in', 'of', 'on', 'to', 'with', 'by', 'at', 'from', 'or', 'is', 'are', 'near'],

    /* Plural folding ("plans" → "plan"). Words listed here are never folded. */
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
