# 🏏 Cricket Scorer

A simple cricket scoring website for backyard matches between Avi and Aru (names are set at the top of `app.js`). Works on phones, tablets and laptops, works offline, and can back up every match to your own Google Sheet.

**How it works**
- Tap **New match**, then either pick who bats first or toss a coin (the toss winner chooses to bat or bowl).
- After each innings, type in the runs. The app shows the target, then the result.
- Made a mistake? Tap ✎ next to a score to fix it.

**Also**
- Head-to-head record, wins, highest and average scores, streaks and records
- Installs to your home screen like an app and works offline
- Backup: Google Sheets sync between devices, plus export/import of a JSON file

No build step, no frameworks — just static files.

## Put it on GitHub Pages

1. Create a new repository on GitHub (e.g. `cricket-scorer`). It can be public (needed for free GitHub Pages).
2. Upload all the files in this folder (keep the `icons` folder), or push with git:
   ```bash
   git init && git add . && git commit -m "Cricket scorer"
   git branch -M main
   git remote add origin https://github.com/<your-username>/cricket-scorer.git
   git push -u origin main
   ```
3. In the repo go to **Settings → Pages**, set **Source: Deploy from a branch**, branch **main**, folder **/ (root)**, and save.
4. After a minute your site is live at `https://<your-username>.github.io/cricket-scorer/`.
5. Open that link on your phone and add it to your home screen.

## Turn on Google backup

The app keeps scores on each device. To back them up and share them between your phone, your brother's phone and your laptop, connect a Google Sheet (free, takes 5 minutes, done once):

1. Open [sheets.new](https://sheets.new) and name the sheet **Cricket Scores**.
2. **Extensions → Apps Script**. Delete the sample code and paste in everything from [`google-apps-script.js`](google-apps-script.js). Save.
3. **Deploy → New deployment** → gear icon → **Web app**.
   - Execute as: **Me**
   - Who has access: **Anyone**
   - Click **Deploy** and allow access (if Google warns you, click *Advanced → Go to project* — it's your own script).
4. Copy the **Web app URL** (ends in `/exec`).
5. In the app open **Settings → Google backup**, paste the link and tap **Save & sync**. Repeat step 5 on each device.

The app then syncs automatically when it opens, a few seconds after scoring, and when a match finishes. Each match is a row in the sheet's **Matches** tab, so you can read the results right in Google Sheets.

> Keep the link private: anyone who has it can read and change your scores.
> If you change the script later, use **Deploy → Manage deployments → Edit → New version** so the link stays the same.

## Running it locally

Any static server works, e.g.:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000.
