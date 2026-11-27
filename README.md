# Ngram Search Term Analysis

**Find the words that waste your Google Ads budget, and the ones worth more of it, judged on lead quality, not just cost per lead.**

A Google Sheet plus a Google Ads Script. It splits every search term into single words, pairs and triples, adds up each one's spend, leads and qualified leads, and labels it **🚫 Cut it**, **🌱 Grow it** or **👀 Keep an eye**. Then it hands you a ready-to-upload list of negative keywords.

> All numbers below come from a sample dataset for a sample brand, "Brand Z", selling two products by lead form and call. No real company data is used anywhere.

## Try it
1. **In your browser, no sign-in (10 seconds):** https://ngram-search-term-analysis.vercel.app
   Click the tabs, switch the window between 7 / 14 / 30 / 90 days, and download the negatives CSV.
2. **See the real Google Sheet:** https://docs.google.com/spreadsheets/d/1hEC8CpxjuLZ1tZGJYXXFoKSJwqT7WbOmm7WZvm2A5GU/edit?usp=sharing
   Every tab is already built. Just look around.
3. **Run it yourself (optional):** https://docs.google.com/spreadsheets/d/1hEC8CpxjuLZ1tZGJYXXFoKSJwqT7WbOmm7WZvm2A5GU/copy
   This makes your own copy, with the script included. Change a yellow value on ⚙️ Settings, then use the menu **🔎 Word scan → Run the scan**. Google will warn that the script is "unverified". That is normal for a personal script; it only works on this sheet, and saves a CSV to your Drive only when you ask for one.

---

## The problem
Wasteful words hide. "Free", "jobs", "login" or "pdf" are spread across hundreds of small search terms. Each term costs ₹200 here and ₹500 there, so it never looks worth acting on.

Added up by word, it's a different story. In the demo's last 30 days:

- **₹6.9 L of ₹19.8 L (35%)** went to search terms containing a word the scan marks 🚫.
- "jobs" alone cost **₹85,486** and brought **15 leads, none qualified**.
- "meaning", "course" and "download" each cost ₹50,000+ for one or two leads that never turned into a call.

Cost per lead alone misses some of this. Some words bring cheap leads that never pick up the phone. That's why every row here also shows **Qualified %** and **cost per qualified lead (CPQL)**.

## What it does
| Tab | What you get |
|---|---|
| 🔎 **Overview** | Spend scanned, the "leak" into 🚫 words, account CPQL and Qualified %, top 5 words to cut and to grow, label counts |
| 🔤 **Single Words** | Every word with spend, share of spend (with a bar), leads, qualified leads, CPL, CPQL, conversions, CTR, CPC, its label, why, and what to do |
| 🔠 **Word Pairs & Triples** | The same for 2- and 3-word groups ("for family", "best product 1") |
| 📣 **By Campaign** | The same within each campaign, compared with that campaign's own target CPL |
| 🎯 **By Ad Group** | The same within each ad group |
| 🚫 **Negatives to Add** | A ready list: keyword, match type, level (ad group / campaign / shared list), why, money saved per month **and the qualified leads you'd give up** |
| ⚙️ **Settings & Run Log** | Window (7/14/30/90 days), word lengths, every label rule, brand/product/competitor names, and one row per run |

A **"Negatives as a CSV file"** menu item saves the list in a format Google Ads Editor can import.

## How it works (in plain words)
1. **Take the window.** By default that's the last 30 days, because one day is too little to decide on negatives.
2. **Leave out search terms your negatives already block.** It checks ad group, campaign, shared-list and account-level negatives, with Google's exact / phrase / broad rules, matched by ID.
3. **Clean and split each search term.** It uses lowercase and single spaces, and folds plurals ("plans" → "plan"). Brand, product and competitor names are kept whole ("brand z", "competitor x"). Small words like "for" and "the" are skipped when they stand alone.
4. **Add up each word.** Every word in a search term gets that term's full numbers, and is counted **once per term**.
5. **Label each word.** Thresholds can be changed on ⚙️ Settings.
   - 🚫 **Cut it:**
     - ≥ ₹1,500 spent with 0 conversions, **or**
     - CPQL more than 2× the account's, with at least 5 leads, **or**
     - ≥ ₹5,000 spent with 0 qualified leads.
   - 🌱 **Grow it:** at least 3 conversions, CPL at or below target, **and** Qualified % at or above the account's.
   - 👀 **Keep an eye:** ≥ ₹500 spent, but no clear call yet.
   - Brand, product and competitor names are **never** marked 🚫. If they would be, they show 👀 "fix bids or ads, don't block".
6. **Build the negatives list.**
   - Words with no qualified leads at all are blocked as **Phrase**.
   - Words that still bring a few good leads lose **only their losing searches**, as **Exact**.
   - Each spelling gets its own row, because negatives don't cover plurals.
   - Each search term is counted once, so the savings column really adds up.

### Two ways to run it
- **Google Sheets demo:** `apps-script/WordScan.gs` reads the bundled sample data and builds all 7 tabs. Set-up steps: [docs/SETUP_DEMO_SHEET.md](docs/SETUP_DEMO_SHEET.md).
- **Google Ads Script, for a real account:** `google-ads-script/word_scan_ads_script.js`.
  - It reads Search campaigns with GAQL and writes the same 7 tabs into your own sheet.
  - It **changes nothing** in the account.
  - Validated with a simulated Google Ads account built from the sample dataset: it returns the same results as the Sheets version.
  - Fill `CONFIG` (sheet link, target CPL, and optionally the names of your "lead" and "qualified lead" conversion actions), then schedule it weekly.

Both use the same core logic (`src/`), so the demo and the real script can't drift apart.

## Screenshots
All 7 tabs the script builds, from one run on the demo data.

**🔎 Overview**
![Overview](docs/screenshots/overview.png)

**🔤 Single Words**
![Single words](docs/screenshots/single-words.png)

**🔠 Word Pairs & Triples**
![Word pairs and triples](docs/screenshots/pairs-triples.png)

**📣 By Campaign**
![By campaign](docs/screenshots/by-campaign.png)

**🎯 By Ad Group**
![By ad group](docs/screenshots/by-ad-group.png)

**🚫 Negatives to Add**
![Negatives to add](docs/screenshots/negatives.png)

**⚙️ Settings & Run Log**
![Settings and run log](docs/screenshots/settings.png)

## Tests
`ruby scripts/build.rb test` runs about 160 checks with macOS's built-in JavaScript engine, so nothing needs installing:
- **The logic:** match types, word splitting, once-per-term counting, label rules at their exact limits, the negatives list, and settings.
- **The sheet writer:** run against a simulated Google Sheet.
- **The Google Ads Script:** run against a simulated Google Ads account built from the sample dataset. It must give the same answer as the Sheets version.

## Project layout
```
src/                 settings, core logic, tab layouts (shared)
apps-script/         Google Sheets runner → WordScan.gs (paste-ready)
google-ads-script/   Google Ads runner → word_scan_ads_script.js (paste-ready)
preview/             browser preview of the sheet
data/                sample dataset (Brand Z, Aug–Oct 2026)
tests/               all checks
scripts/build.rb     builds the paste-ready files and runs the tests
```

## Built with Claude
I'm a performance marketer, not a developer. I built the original version of this tool at work to stop budget leaking into junk searches. This is a fresh rebuild on a sample dataset so it can be shared publicly.

I designed what it should do and judge: the labels, the lead-quality angle and the negatives rules. I built it with Claude, testing each step against the data.
