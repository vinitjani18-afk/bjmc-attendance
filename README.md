# BJMC Attendance

A small QR + GPS attendance website for UG teaching sessions in the Department of Pathology, BJ Medical College.

## Intended classroom workflow

### Faculty
1. Open the website on the faculty laptop.
2. Unlock faculty access once on that browser. The browser remembers the key for future lectures.
3. On first use only, set the college location while physically at the teaching venue and allow browser location access.
4. Enter the lecture name and date, then click **Generate QR code**.
5. Download the QR image and place it on the final slide of the PowerPoint.
6. Display the slide. The five-minute attendance window starts when the first student scans the QR.
7. Watch the live register. It refreshes automatically and sorts roll numbers in ascending order.

### Students
1. Scan the QR shown on the final lecture slide.
2. Enter only their roll number.
3. Allow location access and tap **Verify location & submit**.
4. If their GPS location is within the configured campus radius and the five-minute window is open, their roll number is recorded.

The register contains only **S. No.** and **Roll number**. Duplicate roll numbers within the same lecture are rejected.

## Files

- `index.html`, `styles.css`, `app.js`: website.
- `apps-script/Code.gs`: Google Apps Script backend and Google Sheets setup.
- `apps-script/appsscript.json`: Apps Script V8 manifest.
- `.github/workflows/deploy-pages.yml`: automatic GitHub Pages deployment.

## One-time Google backend setup

This step must be completed in the owner's Google account. The Google Apps Script project creates and owns the attendance spreadsheet.

1. Open [Google Apps Script](https://script.google.com/) and create a new project named **BJMC Attendance**.
2. Open this repository's [apps-script/Code.gs](apps-script/Code.gs), copy its full contents and paste them into the Apps Script editor, replacing the starter code.
3. Save. Select the function `setup` and click **Run**. Google will ask you to authorize the script to create and manage its spreadsheet. Approve the request.
4. Open the execution log. Copy the **FACULTY ACCESS CODE** and keep it private. The log also shows the newly created Google Sheet.
5. In Apps Script, select **Deploy → New deployment → Web app**:
   - Execute as: **Me**
   - Who has access: **Anyone** (or the broadest access setting permitted by your institution)
   - Click **Deploy**, authorize if asked, and copy the URL ending in `/exec`.
6. Send that `/exec` URL to the project maintainer so it can be added to `app.js`. Do not send the faculty access code.
7. Once the URL is added and the website redeploys, open the website on the faculty laptop and enter the faculty access code once.

## One-time campus location setup

After backend setup, open the website on a device that is physically at the teaching venue. Unlock faculty access and click **Set college location**. Allow precise browser location access. The backend saves this single reference point and uses a default **150-metre** radius. It does not continuously track the faculty device.

## QR timing and attendance rules

- Each QR is unique to one lecture and remains unchanged so it can be embedded in a PowerPoint.
- The server starts the 5-minute countdown on the first student scan. Creating or downloading the QR does not start the timer.
- The server rejects attendance after 5 minutes.
- The QR works only on the lecture date entered by faculty.
- GPS must report accuracy of 75 metres or better and the reported point must be within 150 metres of the saved campus point.
- Each roll number can be recorded once per lecture.
- Each browser-generated Device ID can submit only one roll number per lecture. The ID is stored in that browser's local storage and written to the `DeviceId` column in the Attendance sheet.
- The register is fetched from the server and sorted in the browser using numeric-aware ascending order.

## Important limitations and privacy

This first version does not check roll numbers against a student master roster; it accepts a syntactically valid roll number once per lecture, but additionally limits each browser-generated Device ID to one roll number per lecture. The ID is random and stored in browser local storage. Clearing browser data, using private browsing, changing browsers or using another phone can generate a new ID, so this is a deterrent against casual repeat submissions, not proof of physical-device identity. A student could still enter another person's roll number from a different browser/device. Faculty should cross-check the final register when needed.

GPS checks proximity to the saved campus point, not presence in a particular classroom. GPS accuracy varies indoors and can be spoofed; it is a deterrent, not proof of identity or physical presence. Tell students what location data is collected, obtain departmental/institutional approval, and use a manual correction process for GPS failures.

Attendance and the submitted GPS coordinates are stored in the Google Sheet owned by the account that runs setup. Keep the spreadsheet private and the faculty access code confidential. Do not put student data or the faculty access code in this public GitHub repository.

## GitHub Pages

The site is published at:

https://vinitjani18-afk.github.io/bjmc-attendance/

The repository workflow deploys the static frontend whenever a change is pushed to `main`.
