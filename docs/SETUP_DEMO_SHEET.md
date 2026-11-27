# Set up the demo Google Sheet (about 10 minutes, once)

You need a Google account and the files in this folder. You don't need any code skills.

## 1. Make the sheet and add the data
1. Go to **sheets.new**. A blank Google Sheet opens. Name it **Search-term word scan (demo)**.
2. **File → Import → Upload** and pick `data/search_terms_daily.csv`.
   - Import location: **Insert new sheet(s)**.
   - Separator: **Comma**. Leave "Convert text to numbers, dates, and formulas" **ticked**.
   - Click **Import data**. A tab called `search_terms_daily` appears.
3. Do step 2 again for the other three files:
   - `data/negative_keywords.csv`
   - `data/dim_campaigns.csv`
   - `data/targets_monthly.csv`

   Keep the tab names as they are. The script finds the data by these names.
4. You can delete the empty **Sheet1** tab.

## 2. Add the script
1. **Extensions → Apps Script.** A code editor opens in a new browser tab.
2. Delete everything in `Code.gs`.
3. On your Mac, open `apps-script/WordScan.gs` in TextEdit, select all (⌘A), copy (⌘C), and paste it into `Code.gs` (⌘V).
4. Click **💾 Save**. Name the project **Word scan** if it asks.

## 3. First run
1. In the Apps Script tab, pick **runWordScan** from the function list at the top, then click **▶ Run**.
2. Google asks for permission the first time. Click **Review permissions**, pick your account, then **Advanced → Go to Word scan (unsafe) → Allow**.
   - "Unsafe" only means Google hasn't reviewed your own script. It uses your sheet, and Drive only for the CSV button.
3. Go back to the sheet. The 7 tabs are now there, starting with **🔎 Overview**.
4. Reload the sheet once. A **🔎 Word scan** menu appears at the top, with **Run the scan** and **Negatives as a CSV file**.

## 4. Share it as a view-only demo
1. **Share → General access → Anyone with the link → Viewer.** Copy the link.
2. For the **"Make a copy"** link, take the same link and change the end from `/edit…` to `/copy`.
   Anyone who opens it gets their own copy, script included, and can run the scan and change settings.
3. Put both links in `README.md`, where it says `ADD_LINK`.

## 5. Screenshots for the README
In the sheet, open each tab, press **⌘ Shift 4** and drag over the top of the tab (title plus about 20 rows). Mac saves the picture on your Desktop. Rename the pictures and put them in `docs/screenshots/`:
| Tab | File |
|---|---|
| 🔎 Overview | `overview.png` |
| 🔤 Single Words | `single-words.png` |
| 🔠 Word Pairs & Triples | `pairs-triples.png` |
| 📣 By Campaign | `by-campaign.png` |
| 🎯 By Ad Group | `by-ad-group.png` |
| 🚫 Negatives to Add | `negatives.png` |
| ⚙️ Settings & Run Log | `settings.png` |

Only the tabs the script builds. The 4 data tabs stay out of the README.

## If something goes wrong
- **"Missing data tab …":** a CSV tab has a different name. Rename it to exactly `search_terms_daily`, `negative_keywords`, `dim_campaigns` or `targets_monthly`.
- **A ⚠️ line on the Settings tab:** a value you typed isn't allowed, for example a 45-day window. The scan used the default instead. Fix the yellow cell and run again.
- **To start fresh:** delete the 7 scan tabs and run again. The data tabs are never changed.
