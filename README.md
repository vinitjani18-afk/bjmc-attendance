# BJMC Attendance

A QR + GPS attendance website for UG teaching sessions in the Department of Pathology, BJ Medical College.

## Student experience

1. Faculty opens the faculty portal and signs in.
2. Faculty creates a lecture session and projects the generated QR code.
3. Each student scans the QR code using the phone camera.
4. The website opens directly to a simple form: the student enters their registered roll number and taps **Verify location & mark attendance**.
5. The browser requests location permission. The backend checks the active QR token, roll number, registered batch, GPS accuracy, campus radius, session window and duplicate status.
6. If all checks pass, attendance is saved to Google Sheets and the student sees confirmation. The student does not need to type their name or batch.

## Included

- `index.html`, `styles.css`, `app.js`: responsive student and faculty portal.
- `apps-script/Code.gs`: backend validation, session management, rotating QR nonces, GPS geofence, duplicate prevention and reports.
- `apps-script/appsscript.json`: Apps Script project manifest.
- `.github/workflows/deploy-pages.yml`: automatic GitHub Pages deployment workflow.

## One-time backend setup (Google account authorization required)

1. Open [Google Apps Script](https://script.google.com/) and create a project named **BJMC Attendance Backend**.
2. Replace the default `Code.gs` with the contents of [apps-script/Code.gs](apps-script/Code.gs) in this repository.
3. In Project Settings, enable **Show "appsscript.json" manifest file**, then replace it with [apps-script/appsscript.json](apps-script/appsscript.json).
4. Save, select the `setup` function and click **Run**. Authorize Google Sheets access. In the execution log, copy the generated spreadsheet URL and **FACULTY KEY**. Keep the faculty key private.
5. In the created spreadsheet, open the `Students` tab and add student records under the existing headers:

   | RollNumber | StudentName | Batch | Active |
   |---|---|---|---|
   | 23MBBS001 | Example Student | A | TRUE |

   Each roll number must be unique. Set `Active` to `TRUE`. Batch must match the faculty session batch, or select `All` when starting a session.
6. In Apps Script **Project Settings → Script Properties**, add these two values using coordinates verified at the actual teaching venue:
   - `COLLEGE_LATITUDE`
   - `COLLEGE_LONGITUDE`

   `SPREADSHEET_ID` and `ADMIN_KEY` are created automatically by `setup()`. Do not overwrite them. Do not use guessed coordinates.
7. Select **Deploy → New deployment → Web app**. Set **Execute as: Me** and **Who has access: Anyone** (or the broadest setting allowed by your institution). Deploy and copy the URL ending in `/exec`.
8. In the repository, edit `app.js` and replace `PASTE_YOUR_GOOGLE_APPS_SCRIPT_WEB_APP_URL_HERE` with the deployed `/exec` URL. This endpoint URL is not the faculty password. Commit the change.
9. Do not put the faculty key, student roster or spreadsheet data in GitHub.

## GitHub Pages setup (one-time)

1. Open the repository **Settings → Pages**.
2. Under **Build and deployment → Source**, choose **GitHub Actions**.
3. The workflow in `.github/workflows/deploy-pages.yml` will deploy the site when changes are pushed to `main`.
4. The public site URL is `https://vinitjani18-afk.github.io/bjmc-attendance/`.

## How to take attendance

1. Open the website URL without query parameters on the faculty computer.
2. Sign in with the private faculty key from the Apps Script setup log.
3. Select lecture topic, batch, attendance duration and GPS radius; click **Create session & generate QR**.
4. Project the large QR code on the screen.
5. Students scan it, enter only their roll number, allow location permission and submit. The student name and batch are looked up from the registered roster.
6. Faculty can watch the register update and export recent records as CSV. End the session after the attendance window.

## QR and GPS behaviour

- QR refreshes every 60 seconds. The immediately previous QR token is accepted for a short 30-second grace period to allow students time to scan and submit as the QR refreshes.
- Attendance session duration can be 5, 10, 15 or 20 minutes.
- GPS radius options are 100, 150, 200 or 250 metres.
- Browser location accuracy must be 75 metres or better.
- The backend rejects wrong roll numbers, inactive students, wrong batches, duplicate submissions, expired QR tokens, closed sessions and locations outside the configured radius.

## Pilot and limitations

Test with dummy records and a small group before official use. GPS is only a proximity signal: accuracy varies by phone and environment, and location can be spoofed. A campus geofence cannot prove presence in a particular classroom. Keep a faculty verification and manual correction process; obtain departmental/institutional approval and inform students about the collection and retention of location data.

The first release stores attendance and offers recent-record CSV export. It does not yet implement official percentage calculations, leave/late rules, student-facing attendance history or an audit trail for faculty edits. Google Apps Script quotas and execution limits apply.


## Deployment status
The repository uses the GitHub Actions workflow at `.github/workflows/deploy-pages.yml`. Pushes to `main` trigger a fresh Pages deployment.
