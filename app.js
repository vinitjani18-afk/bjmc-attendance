/* BJMC Attendance — minimal projector QR workflow */
const API_URL = 'https://script.google.com/macros/s/AKfycbwb_atGzZilLaVG9pN892iVx3HxHOUJLuXTAZGnPR4YTZqdxDGFbvDFVAq0Zf5r1xkN/exec';
const QR_WINDOW_SECONDS = 300;
const MAX_GPS_ACCURACY_METRES = 75;

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const studentMode = params.has('s');
const studentSessionId = params.get('s') || '';
const studentToken = params.get('t') || '';
let facultyKey = localStorage.getItem('bjmcFacultyKey') || '';
let currentSessionId = '';
let currentToken = '';
let currentExpiresAt = 0;
let timerInterval = null;
let pollInterval = null;
let qrInstance = null;

function notice(id, message, type = '') {
  const el = $(id);
  if (!el) return;
  el.textContent = message;
  el.className = ('notice ' + type).trim();
}
function apiReady() {
  return API_URL.startsWith('https://script.google.com/macros/s/');
}
function callApi(action, data = {}) {
  return new Promise((resolve, reject) => {
    if (!apiReady()) {
      reject(new Error('Google backend has not been connected yet.'));
      return;
    }

    const requestId = 'bjmc_' + Date.now() + '_' + Math.random().toString(36).slice(2);
    const callbackName = 'bjmcCallback_' + requestId;
    const deadline = Date.now() + 30000;
    let settled = false;
    let pollTimer = null;
    let activeScript = null;
    let callbackWasCalled = false;

    const cleanup = () => {
      settled = true;
      if (pollTimer) clearTimeout(pollTimer);
      clearTimeout(watchdog);
      if (activeScript) activeScript.remove();
      delete window[callbackName];
    };

    const fail = (message) => {
      if (settled) return;
      cleanup();
      reject(new Error(message));
    };

    const schedulePoll = (delay) => {
      if (settled || pollTimer) return;
      pollTimer = setTimeout(() => {
        pollTimer = null;
        poll();
      }, delay);
    };

    const poll = () => {
      if (settled) return;
      if (Date.now() >= deadline) {
        fail('Google backend did not return a result within 30 seconds. Please retry.');
        return;
      }

      callbackWasCalled = false;
      const script = document.createElement('script');
      activeScript = script;
      const pollUrl = new URL(API_URL);
      pollUrl.searchParams.set('pollId', requestId);
      pollUrl.searchParams.set('cb', callbackName);
      pollUrl.searchParams.set('_', String(Date.now()));
      script.async = true;
      script.src = pollUrl.toString();

      script.onload = () => {
        script.remove();
        if (activeScript === script) activeScript = null;
        if (!callbackWasCalled) schedulePoll(500);
      };
      script.onerror = () => {
        script.remove();
        if (activeScript === script) activeScript = null;
        schedulePoll(700);
      };
      document.head.appendChild(script);
    };

    window[callbackName] = (result) => {
      callbackWasCalled = true;
      if (result && result.pending) {
        schedulePoll(400);
        return;
      }
      if (!result || typeof result.ok !== 'boolean') {
        fail('Google backend returned an invalid response. Please retry.');
        return;
      }
      cleanup();
      if (result.ok) resolve(result.data);
      else reject(new Error(result.error || 'Request failed.'));
    };

    const watchdog = setTimeout(() => {
      fail('Google backend did not respond within 30 seconds. Please retry.');
    }, 30000);

    // Send personal/attendance data in a simple POST body. Only the random
    // request ID and callback name appear in the subsequent JSONP URL.
    fetch(API_URL, {
      method: 'POST',
      mode: 'no-cors',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify({ requestId, action, ...data })
    }).then(() => {
      poll();
    }).catch(() => {
      fail('Could not reach the Google backend. Check your connection and retry.');
    });
  });
}
const DEVICE_ID_STORAGE_KEY = 'bjmcAttendanceDeviceId';

function getOrCreateDeviceId() {
  let savedId = '';
  try {
    savedId = localStorage.getItem(DEVICE_ID_STORAGE_KEY) || '';
  } catch (_) {
    throw new Error('Browser storage is blocked. Enable site storage for BJMC Attendance and retry.');
  }

  if (/^[a-f0-9]{64}$/i.test(savedId)) return savedId.toLowerCase();

  if (!window.crypto || typeof window.crypto.getRandomValues !== 'function') {
    throw new Error('This browser cannot create a secure device ID. Please use an updated browser.');
  }

  const bytes = new Uint8Array(32);
  window.crypto.getRandomValues(bytes);
  const deviceId = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');

  try {
    localStorage.setItem(DEVICE_ID_STORAGE_KEY, deviceId);
    if (localStorage.getItem(DEVICE_ID_STORAGE_KEY) !== deviceId) {
      throw new Error('Device ID could not be saved.');
    }
  } catch (_) {
    throw new Error('Browser storage is unavailable. Enable site storage for BJMC Attendance and retry.');
  }

  return deviceId;
}

function getPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Location services are not supported by this browser.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy: position.coords.accuracy
      }),
      (error) => {
        const messages = {
          1: 'Location permission was blocked. Allow location access and retry.',
          2: 'Your location could not be found. Move near a window or outdoors and retry.',
          3: 'Location request timed out. Please retry.'
        };
        reject(new Error(messages[error.code] || 'Could not get your location.'));
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 }
    );
  });
}
function localISODate() {
  const date = new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return year + '-' + month + '-' + day;
}
function formatTime(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}
function setTimer(el, expiresAt, expiredText = 'Closed') {
  const update = () => {
    const left = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
    el.textContent = left > 0 ? formatTime(left) : expiredText;
    if (left <= 0) {
      if (timerInterval) {
        clearInterval(timerInterval);
        timerInterval = null;
      }
      if ($('mark-button')) $('mark-button').disabled = true;
      if ($('roll-number')) $('roll-number').disabled = true;
      if ($('student-message') && !$('student-message').textContent.includes('recorded')) {
        notice('student-message', 'The five-minute attendance window has closed.', 'error');
      }
    }
  };
  if (timerInterval) clearInterval(timerInterval);
  update();
  timerInterval = setInterval(update, 1000);
}
function showStudent() {
  $('student-view').classList.remove('hidden');
  $('faculty-view').classList.add('hidden');
  if (!studentSessionId || !studentToken) {
    $('student-lecture-name').textContent = 'Invalid attendance QR';
    $('student-message').textContent = 'Please scan the QR code displayed in the lecture presentation.';
    $('attendance-form').classList.add('hidden');
    return;
  }
  $('student-message').textContent = 'Opening lecture attendance…';
  openStudentSession();
}
async function openStudentSession() {
  try {
    const info = await callApi('studentOpenSession', { sessionId: studentSessionId, token: studentToken });
    $('student-lecture-name').textContent = info.lectureName;
    $('student-lecture-date').textContent = info.lectureDate;
    $('student-message').textContent = 'Enter your roll number and submit before the timer ends.';
    currentExpiresAt = info.expiresAt;
    setTimer($('student-timer'), currentExpiresAt);
  } catch (error) {
    $('student-lecture-name').textContent = 'Attendance unavailable';
    $('student-message').textContent = error.message;
    $('attendance-form').classList.add('hidden');
    $('student-timer').textContent = 'Closed';
  }
}
$('attendance-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('mark-button');
  const rollNumber = $('roll-number').value.trim();
  if (!rollNumber) return;
  button.disabled = true;
  button.textContent = 'Checking GPS…';
  notice('student-message', 'Please allow location access when your phone asks.');
  try {
    const deviceId = getOrCreateDeviceId();
    const location = await getPosition();
    if (location.accuracy > MAX_GPS_ACCURACY_METRES) {
      throw new Error('GPS accuracy is ' + Math.round(location.accuracy) +
        ' metres. We need 75 metres or better. Move near a window or outdoors and retry.');
    }
    button.textContent = 'Submitting…';
    const result = await callApi('studentMarkAttendance', {
      sessionId: studentSessionId,
      token: studentToken,
      rollNumber,
      deviceId,
      latitude: location.latitude,
      longitude: location.longitude,
      accuracy: location.accuracy
    });
    $('attendance-form').classList.add('hidden');
    if (timerInterval) clearInterval(timerInterval);
    $('student-timer').textContent = 'Submitted';
    notice('student-message', 'Attendance recorded for roll number ' + result.rollNumber + '.', 'success');
  } catch (error) {
    notice('student-message', error.message, 'error');
    button.disabled = false;
    button.textContent = 'Verify location & submit';
  }
});

function showFaculty() {
  $('faculty-view').classList.remove('hidden');
  $('student-view').classList.add('hidden');
  if (!facultyKey) {
    $('unlock-card').classList.remove('hidden');
    return;
  }
  verifySavedFacultyKey();
}
async function verifySavedFacultyKey() {
  try {
    await callApi('adminVerify', { facultyKey });
    $('unlock-card').classList.add('hidden');
    $('faculty-tools').classList.remove('hidden');
    $('lecture-date').value = localISODate();
    await checkCampusLocation();
  } catch (_) {
    localStorage.removeItem('bjmcFacultyKey');
    facultyKey = '';
    $('unlock-card').classList.remove('hidden');
  }
}
$('unlock-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const code = $('faculty-code').value.trim();
  const button = event.submitter;
  if (button) button.disabled = true;
  try {
    await callApi('adminVerify', { facultyKey: code });
    facultyKey = code;
    localStorage.setItem('bjmcFacultyKey', facultyKey);
    $('unlock-card').classList.add('hidden');
    $('faculty-tools').classList.remove('hidden');
    $('lecture-date').value = localISODate();
    await checkCampusLocation();
  } catch (error) {
    notice('unlock-message', error.message, 'error');
  } finally {
    if (button) button.disabled = false;
  }
});
async function checkCampusLocation() {
  try {
    const result = await callApi('adminStatus', { facultyKey });
    if (!result.campusConfigured) $('campus-location-box').classList.remove('hidden');
    else $('campus-location-box').classList.add('hidden');
  } catch (error) {
    notice('campus-message', error.message, 'error');
  }
}
$('set-campus-location').addEventListener('click', async () => {
  const button = $('set-campus-location');
  button.disabled = true;
  button.textContent = 'Reading phone location…';
  try {
    const location = await getPosition();
    if (location.accuracy > 100) throw new Error('GPS accuracy is too low to save the campus point. Retry outdoors.');
    await callApi('adminSetCampusLocation', { facultyKey, ...location });
    $('campus-location-box').classList.add('hidden');
    notice('campus-message', 'College location saved. This is a one-time setup.', 'success');
  } catch (error) {
    notice('campus-message', error.message, 'error');
  } finally {
    button.disabled = false;
    button.textContent = 'Set college location';
  }
});
$('create-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.submitter;
  if (button) button.disabled = true;
  try {
    const lectureName = $('lecture-name').value.trim();
    const lectureDate = $('lecture-date').value;
    const session = await callApi('adminCreateSession', { facultyKey, lectureName, lectureDate });
    currentSessionId = session.sessionId;
    currentToken = session.token;
    $('qr-lecture-name').textContent = session.lectureName;
    $('qr-lecture-date').textContent = session.lectureDate;
    $('qr-card').classList.remove('hidden');
    $('register-card').classList.remove('hidden');
    $('qr-state').textContent = 'Waiting for first scan';
    $('qr-state').className = 'state-pill waiting';
    $('timer-value').textContent = '5:00';
    $('timer-description').textContent = 'The five-minute timer starts automatically when the first student scans this QR code.';
    renderQr(session.sessionId, session.token);
    await refreshRegister();
    if (pollInterval) clearInterval(pollInterval);
    pollInterval = setInterval(refreshRegister, 3000);
    notice('create-message', 'QR generated. Download it and add it to the last slide of your PowerPoint.', 'success');
    $('qr-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) {
    notice('create-message', error.message, 'error');
  } finally {
    if (button) button.disabled = false;
  }
});
function renderQr(sessionId, token) {
  const box = $('qrcode');
  box.innerHTML = '';
  const url = new URL(location.href);
  url.search = '';
  url.searchParams.set('s', sessionId);
  url.searchParams.set('t', token);
  qrInstance = new QRCode(box, {
    text: url.toString(),
    width: 260,
    height: 260,
    colorDark: '#12345a',
    colorLight: '#ffffff',
    correctLevel: QRCode.CorrectLevel.M
  });
}
$('download-qr').addEventListener('click', () => {
  const canvas = $('qrcode').querySelector('canvas');
  const image = $('qrcode').querySelector('img');
  let dataUrl = '';
  if (canvas) dataUrl = canvas.toDataURL('image/png');
  else if (image && image.src) dataUrl = image.src;
  if (!dataUrl) {
    notice('create-message', 'QR is still loading. Please try again.', 'error');
    return;
  }
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = 'BJMC_Attendance_QR.png';
  link.click();
});
async function refreshRegister() {
  if (!currentSessionId || !facultyKey) return;
  try {
    const result = await callApi('adminGetSession', { facultyKey, sessionId: currentSessionId });
    const rows = (result.attendance || []).slice().sort((a,b) =>
      String(a.rollNumber).localeCompare(String(b.rollNumber), undefined, { numeric: true, sensitivity: 'base' })
    );
    const body = $('attendance-rows');
    body.innerHTML = '';
    if (!rows.length) {
      const tr = document.createElement('tr');
      tr.innerHTML = '<td colspan="2" class="empty-cell">No students have submitted yet.</td>';
      body.appendChild(tr);
    } else {
      rows.forEach((entry, index) => {
        const tr = document.createElement('tr');
        const serial = document.createElement('td');
        const roll = document.createElement('td');
        serial.textContent = String(index + 1);
        roll.textContent = entry.rollNumber;
        tr.appendChild(serial);
        tr.appendChild(roll);
        body.appendChild(tr);
      });
    }
    $('present-count').textContent = String(rows.length);
    if (result.status === 'WAITING') {
      $('qr-state').textContent = 'Waiting for first scan';
      $('qr-state').className = 'state-pill waiting';
      $('timer-value').textContent = '5:00';
      $('timer-description').textContent = 'Timer has not started yet.';
    } else if (result.status === 'ACTIVE') {
      $('qr-state').textContent = 'Attendance open';
      $('qr-state').className = 'state-pill active';
      $('timer-description').textContent = 'Attendance closes five minutes after the first scan.';
      $('timer-value').textContent = formatTime(result.remainingSeconds);
    } else {
      $('qr-state').textContent = 'Attendance closed';
      $('qr-state').className = 'state-pill closed';
      $('timer-value').textContent = 'Closed';
      $('timer-description').textContent = 'The five-minute attendance window has ended.';
      if (pollInterval) { clearInterval(pollInterval); pollInterval = null; }
    }
    $('register-status').textContent = 'Automatically refreshed · Sorted by roll number in ascending order.';
  } catch (error) {
    $('register-status').textContent = error.message;
  }
}

if (studentMode) showStudent();
else showFaculty();
