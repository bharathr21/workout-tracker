# Workout log

An iPhone home-screen app for logging sets into a Google Sheet training program. Pick a day, pick an exercise, scroll to the weight and reps, rate the set, and tap Log. The set is saved on the phone straight away and written into the sheet in the background, so a weak gym signal doesn't lose anything.

```
 iPhone app (docs/)  ──HTTPS──▶  Apps Script web app (apps-script/Code.gs)  ──▶  your Google Sheet
 works offline, queues sets      reads the program, writes log rows
```

## How the sheet must look

- **Row 1 holds the column names.** Everything left of the **Date** column is the prescription; Date and everything right of it is the log. Columns are found by name, so their order doesn't matter.
  - Prescription: **Exercise** (required), Warm-up, Load (or Kg / Weight), Sets, Reps, Rest, RPE, Instructions (or Notes).
  - Log: **Date**, **Load** (or Kg / Weight), **Sets**, **Reps** (all required), plus Difficulty, Notes, and optionally Exercise and Warm-up.
- **Column A** holds `Week 1`, `Day 1`, and the exercise letters (`A`, `B`, `C`… or `A1`, `A2`) on each exercise's row.
- Text in a Day row (for example a primer drill or a video link) shows at the top of that day in the app.

What the app writes under each exercise:

| Date   | Load | Reps | Sets | Difficulty           |
|--------|------|------|------|----------------------|
| 11 Dec | 100  | 5    | 1    | Warm-up              |
|        | 150  | 5    | 1    | Medium               |
|        | 140  | 5    | 4    | Easy, Easy, Medium, Hard |

A new row starts only when the weight or reps change. The date (and the exercise name, if you add an Exercise column to the log) is written only on the first row. If the log has a Warm-up column, warm-up rows get a `W` there; otherwise their Difficulty says `Warm-up`. Rows you typed yourself without a date are never changed.

## Setup

### 1. Add the script to your sheet (about 5 minutes)

1. Open the sheet, then **Extensions → Apps Script**.
2. Delete what's in the editor, paste in all of [`apps-script/Code.gs`](apps-script/Code.gs), and press **Save**.
   If your program isn't on the first tab, put its tab name in `SHEET_NAME` at the top.
3. In the function menu next to **Run**, choose **setupToken**, then press **Run**. Approve the permissions when Google asks (it may say the app isn't verified: choose *Advanced → Go to … (unsafe)*; it's your own script).
4. Copy the token from the **Execution log** at the bottom. Keep it private: with the URL, it lets anyone write to the sheet.
5. **Deploy → New deployment**. Click the gear next to *Select type* and pick **Web app**.
   - Execute as: **Me**
   - Who has access: **Anyone** (the app can't sign in to Google, the token is what protects it)
6. Press **Deploy** and copy the **Web app URL** (it ends in `/exec`).

**After changing Code.gs later:** Deploy → Manage deployments → pencil icon → Version: **New version** → Deploy. The URL stays the same.

**To check the setup:** choose **checkSetup** in the function menu and press **Run**. The execution log lists the columns it found and every week, day and exercise. It changes nothing.

### 2. Put the app on GitHub Pages

1. Create a new repository on GitHub and push this folder to it. `.gitignore` keeps `.xlsx` and `.csv` files out, so sheet downloads stay on your Mac.
2. In the repository: **Settings → Pages → Build and deployment → Deploy from a branch**, branch **main**, folder **/docs**, Save.
3. After a minute the app is at `https://<your-username>.github.io/<repository-name>/`.

### 3. Install it on your iPhone

1. Open that address in **Safari**.
2. Paste the web app URL and the token, and tap **Connect**.
3. Tap **Share → Add to Home Screen**. From now on, open it from the home-screen icon.

The URL and token are stored on the phone only, never in the code. To change them, tap the sheet's name under the top buttons on the home screen, then **Edit**.

### More than one sheet

The app can hold several spreadsheets, for example one per program or per person. Each one keeps its own copy of the program and its own queue of sets waiting to sync, so you can log offline on one, switch to another and log there, and everything goes to the right sheet when you're back online.

1. Give the new spreadsheet the script: the quickest way is **File → Make a copy** of a sheet that already has it, because the copy brings the script along. Otherwise do step 1 above in the new sheet.
2. In the new sheet's Apps Script, run **setupToken** and copy the new token. Each spreadsheet has its own token.
3. **Deploy → New deployment → Web app** as in step 1, and copy its URL. Each spreadsheet has its own web app URL.
4. In the app, tap the sheet's name on the home screen, then **+ Add a sheet**, paste the URL and token, and tap **Connect**.

Leave the name empty to use the spreadsheet's own name. Tap a sheet in the list to switch to it. **Edit** changes its name, URL or token, or removes it from the app (that doesn't touch the spreadsheet).

### Security

- The repository holds no secrets, so it can be public. The token lives in the script's properties and on your phone.
- The script can only touch the spreadsheet it's attached to (`@OnlyCurrentDoc`), and only in the ways written in `Code.gs`: read the program and logs, write log rows, add an exercise row. It can't reach your other files, your email or your Google account.
- Without the token the web app answers every request with "Wrong token".
- If the token ever leaks, run **setupToken** again: the old token stops working at once. Then enter the new one in the app (tap the sheet's name, then **Edit**). You can also switch the web app off entirely under Deploy → Manage deployments → Archive.

## Using it

- **Home:** the days of the current week; the arrows switch weeks. The name under the top buttons is the sheet you're logging to: tap it to switch sheets.
- **Exercise:** the wheels start at the prescribed weight and reps (or what you did last time if nothing is prescribed), then follow your last set. Pick Easy / Medium / Hard if you want, and tap **Log first set**, **Log second set**…
- **Today's sets:** tap to edit or delete a set. Changes rewrite that exercise's rows for today.
- **Status line:** green means everything is in the sheet; yellow means some changes are still on the phone (offline or waiting). Tap it to sync or refresh.
- **Add exercise** adds a row to the sheet under the day, so it needs a connection.
- App updates published to GitHub show up the second time you open the app.

## For development

- `node test/run.js` runs the tests: the Apps Script against an in-memory sheet, and the app's logic.
- `python3 tools/make_icons.py` makes the icons in `docs/icons/` from `docs/icons/app-icon.png` (needs Pillow). After changing icons, bump `CACHE` in `docs/sw.js` so phones fetch them, then remove and re-add the home-screen icon.
- To try the app on a Mac: `cd docs && python3 -m http.server 8000`, then open http://localhost:8000.
- `prototype/` is the clickable mock-up with sample data used to agree the design.

