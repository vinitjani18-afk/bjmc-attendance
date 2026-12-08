/* BJMC Attendance frontend. Configure API_URL after deploying apps-script/Code.gs. */
const API_URL = 'PASTE_YOUR_GOOGLE_APPS_SCRIPT_WEB_APP_URL_HERE';
const QR_REFRESH_SECONDS = 300;
const MAX_LOCATION_ACCURACY_METRES = 75;

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(window.location.search);
const studentSessionId = params.get('session');
const studentNonce = params.get('nonce');
let adminKey = sessionStorage.getItem('bjmcFacultyKey') || '';
let activeSession = null;
let qrTimer = null;
let sessionTimer = null;
let refreshTimer = null;
let countdown = QR_REFRESH_SECONDS;
let latestRecords = [];
let requestCounter = 0;
let rotatingQr = false;

function setNotice(id, message, type = '') {
  const el = $(id); el.textContent = message; el.className = `notice ${type}`.trim();
}
function apiReady() { return API_URL.startsWith('https://script.google.com/macros/s/'); }

// Apps Script returns a short HTML response into a hidden iframe and posts the result to its parent.
function callApi(action, data = {}) {
  return new Promise((resolve, reject) => {
    if (!apiReady()) { reject(new Error('Backend URL is not configured. The faculty administrator must complete backend setup.')); return; }
    const requestId = `req_${Date.now()}_${++requestCounter}`;
    const payload = JSON.stringify({ requestId, action, ...data });
    const frame = document.createElement('iframe');
    frame.name = `api_frame_${requestCounter}`; frame.className = 'hidden-frame'; frame.title = 'Backend response';
    document.body.appendChild(frame);
    let timeout;
    const cleanup = () => { if (timeout) clearTimeout(timeout); window.removeEventListener('message', onMessage); frame.remove(); };
    const onMessage = (event) => {
      if (event.source !== frame.contentWindow || !event.data || event.data.requestId !== requestId) return;
      cleanup();
      if (event.data.ok) resolve(event.data.data);
      else reject(new Error(event.data.error || 'Request failed.'));
    };
    window.addEventListener('message', onMessage);
    timeout = window.setTimeout(() => { cleanup(); reject(new Error('The server did not respond. Check the Apps Script deployment and try again.')); }, 20000);
    const form = document.createElement('form');
    form.method = 'POST'; form.action = API_URL; form.target = frame.name; form.style.display = 'none';
    const input = document.createElement('input'); input.type = 'hidden'; input.name = 'payload'; input.value = payload;
    form.appendChild(input); document.body.appendChild(form); form.submit(); form.remove();
  });
}

function showStudentView() {
  $('student-view').classList.remove('hidden'); $('faculty-view').classList.add('hidden');
  if (!studentSessionId || !studentNonce) {
    $('student-session-info').textContent = 'This attendance QR is incomplete. Scan the latest QR displayed by faculty.';
    $('attendance-form').classList.add('hidden'); return;
  }
  $('student-session-info').textContent = 'Enter your registered roll number below. Your location is checked before attendance is recorded.';
}
function showFacultyView() {
  $('faculty-view').classList.remove('hidden'); $('student-view').classList.add('hidden');
  if (adminKey) $('admin-key').value = adminKey;
}
function getPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) { reject(new Error('This browser does not support location verification.')); return; }
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({ latitude: position.coords.latitude, longitude: position.coords.longitude, accuracy: position.coords.accuracy }),
      (error) => {
        const messages = { 1: 'Location permission was denied. Allow location access in your browser settings and retry.', 2: 'Your location could not be determined. Move to an open area and retry.', 3: 'Location request timed out. Please retry.' };
        reject(new Error(messages[error.code] || 'Unable to obtain your location.'));
      }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  });
}

$('attendance-form').addEventListener('submit', async (event) => {
  event.preventDefault(); const button = $('mark-button'); const rollNumber = $('roll-number').value.trim();
  if (!rollNumber) return;
  button.disabled = true; button.textContent = 'Checking location…';
  setNotice('student-message', 'Requesting your current location. Please allow location access.');
  try {
    const position = await getPosition();
    if (position.accuracy > MAX_LOCATION_ACCURACY_METRES) throw new Error(`GPS accuracy is currently ${Math.round(position.accuracy)} m. We need ${MAX_LOCATION_ACCURACY_METRES} m or better. Move to an open area and retry.`);
    button.textContent = 'Submitting attendance…';
    const result = await callApi('markAttendance', { sessionId: studentSessionId, nonce: studentNonce, rollNumber, latitude: position.latitude, longitude: position.longitude, accuracy: position.accuracy });
    $('attendance-form').classList.add('hidden'); $('student-session-info').textContent = result.subject || 'Attendance submitted';
    setNotice('student-message', `Attendance recorded for ${result.studentName} (${result.rollNumber}) at ${result.time}.`, 'success');
  } catch (error) { setNotice('student-message', error.message, 'error'); button.disabled = false; button.textContent = 'Verify location & mark attendance'; }
});

$('login-form').addEventListener('submit', async (event) => {
  event.preventDefault(); const key = $('admin-key').value.trim(); const button = event.submitter; if (button) button.disabled = true;
  try {
    await callApi('adminGetReport', { adminKey: key }); adminKey = key; sessionStorage.setItem('bjmcFacultyKey', key);
    $('login-card').classList.add('hidden'); $('dashboard').classList.remove('hidden'); setNotice('login-message', ''); await refreshReport();
  } catch (error) { setNotice('login-message', error.message, 'error'); }
  finally { if (button) button.disabled = false; }
});

$('session-form').addEventListener('submit', async (event) => {
  event.preventDefault(); const button = event.submitter; if (button) button.disabled = true;
  try {
    if (activeSession) await endActiveSession(false);
    const result = await callApi('adminStartSession', { adminKey, subject: $('subject').value.trim(), batch: $('batch').value.trim() || 'All', durationMinutes: Number($('duration').value), radiusMetres: Number($('radius').value) });
    activeSession = result; $('active-session-card').classList.remove('hidden'); $('active-subject').textContent = result.subject;
    $('session-meta').textContent = `Batch: ${result.batch} · Allowed radius: ${result.radiusMetres} m · Session ID: ${result.sessionId.slice(0, 8)}…`;
    updateQr(result.nonce); startTimers(); await refreshReport(); setNotice('session-message', 'Attendance session created. Display the QR code to students.', 'success');
  } catch (error) { setNotice('session-message', error.message, 'error'); }
  finally { if (button) button.disabled = false; }
});

function makeStudentUrl(nonce) {
  const url = new URL(window.location.href); url.search = '';
  url.searchParams.set('session', activeSession.sessionId); url.searchParams.set('nonce', nonce); return url.toString();
}
function updateQr(nonce) {
  const target = $('qrcode'); target.innerHTML = '';
  if (typeof QRCode === 'undefined') { target.textContent = 'QR library unavailable. Check internet connection.'; return; }
  new QRCode(target, { text: makeStudentUrl(nonce), width: 164, height: 164, colorDark: '#12345a', colorLight: '#ffffff', correctLevel: QRCode.CorrectLevel.M });
  countdown = QR_REFRESH_SECONDS; $('qr-countdown').textContent = `${countdown}s`;
}
function startTimers() {
  clearInterval(qrTimer); clearInterval(sessionTimer); clearInterval(refreshTimer);
  qrTimer = setInterval(async () => {
    if (!activeSession) return; countdown -= 1; $('qr-countdown').textContent = `${Math.max(0, countdown)}s`;
    if (countdown <= 0 && !rotatingQr) {
      rotatingQr = true;
      try { const result = await callApi('adminRotateQr', { adminKey, sessionId: activeSession.sessionId }); updateQr(result.nonce); }
      catch (error) { countdown = 5; setNotice('session-message', `QR refresh failed: ${error.message}`, 'error'); }
      finally { rotatingQr = false; }
    }
  }, 1000);
  sessionTimer = setInterval(() => {
    if (!activeSession) return; const seconds = Math.max(0, Math.floor((activeSession.expiresAt - Date.now()) / 1000));
    $('session-countdown').textContent = `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
    if (seconds <= 0) { clearInterval(qrTimer); clearInterval(sessionTimer); $('session-countdown').textContent = 'Expired'; }
  }, 1000);
  refreshTimer = setInterval(refreshReport, 12000);
}
async function endActiveSession(showMessage = true) {
  if (!activeSession) return;
  try { await callApi('adminEndSession', { adminKey, sessionId: activeSession.sessionId }); }
  finally { clearInterval(qrTimer); clearInterval(sessionTimer); clearInterval(refreshTimer); activeSession = null; $('active-session-card').classList.add('hidden'); if (showMessage) setNotice('session-message', 'Attendance session ended.', 'success'); }
}
$('end-session-button').addEventListener('click', async () => {
  $('end-session-button').disabled = true;
  try { await endActiveSession(true); await refreshReport(); }
  catch (error) { setNotice('session-message', error.message, 'error'); }
  finally { $('end-session-button').disabled = false; }
});
$('refresh-button').addEventListener('click', refreshReport);
async function refreshReport() {
  if (!adminKey) return;
  try { const report = await callApi('adminGetReport', { adminKey }); latestRecords = report.records || []; $('today-count').textContent = report.todayCount ?? 0; $('active-count').textContent = report.activeSessionCount ?? 0; renderRecords(latestRecords); $('records-updated').textContent = `Updated ${new Date().toLocaleTimeString()}`; }
  catch (error) { setNotice('session-message', `Report refresh: ${error.message}`, 'error'); }
}
function renderRecords(records) {
  const tbody = $('attendance-rows'); tbody.innerHTML = '';
  if (!records.length) { const tr = document.createElement('tr'); tr.innerHTML = '<td colspan="6" class="empty-cell">No attendance records yet.</td>'; tbody.appendChild(tr); return; }
  records.forEach((record) => {
    const tr = document.createElement('tr');
    [record.time, record.rollNumber, record.studentName, record.batch, record.subject].forEach((value) => { const td = document.createElement('td'); td.textContent = value || '—'; tr.appendChild(td); });
    const gps = document.createElement('td'); gps.textContent = `${Math.round(Number(record.distanceMetres) || 0)} m`; gps.className = Number(record.accuracy) <= MAX_LOCATION_ACCURACY_METRES ? 'gps-good' : 'gps-flag'; tr.appendChild(gps); tbody.appendChild(tr);
  });
}
$('export-button').addEventListener('click', () => {
  if (!latestRecords.length) { alert('There are no attendance records to export.'); return; }
  const columns = ['time','rollNumber','studentName','batch','subject','distanceMetres','accuracy','sessionId'];
  const csv = [columns.join(','), ...latestRecords.map(row => columns.map(key => `"${String(row[key] ?? '').replace(/"/g, '""')}"`).join(','))].join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' }); const link = document.createElement('a');
  link.href = URL.createObjectURL(blob); link.download = `BJMC_Attendance_${new Date().toISOString().slice(0,10)}.csv`; link.click(); URL.revokeObjectURL(link.href);
});

if (studentSessionId || params.has('session')) showStudentView(); else showFacultyView();
