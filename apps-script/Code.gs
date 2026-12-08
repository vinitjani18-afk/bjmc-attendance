/** BJMC Attendance — minimal QR + GPS backend.
 *  One-time setup: run setup(), then deploy as a Web App (execute as you; access anyone).
 */
const BJMC = {
  SPREADSHEET_ID: 'SPREADSHEET_ID',
  FACULTY_KEY: 'FACULTY_KEY',
  CAMPUS_LATITUDE: 'CAMPUS_LATITUDE',
  CAMPUS_LONGITUDE: 'CAMPUS_LONGITUDE',
  CAMPUS_RADIUS_METRES: 'CAMPUS_RADIUS_METRES',
  WINDOW_SECONDS: 300,
  MAX_GPS_ACCURACY_METRES: 75,
  DEFAULT_RADIUS_METRES: 150,
  SESSIONS: 'Sessions',
  ATTENDANCE: 'Attendance'
};
const SESSION_HEADERS = [
  'SessionId', 'Token', 'LectureName', 'LectureDate',
  'CreatedAt', 'Status', 'StartedAt', 'ExpiresAt'
];
const ATTENDANCE_HEADERS = [
  'Timestamp', 'SessionId', 'LectureName', 'LectureDate',
  'RollNumber', 'Latitude', 'Longitude', 'AccuracyMetres',
  'DistanceMetres', 'Status', 'DeviceId'
];

function setup() {
  const props = PropertiesService.getScriptProperties();
  let spreadsheetId = props.getProperty(BJMC.SPREADSHEET_ID);
  let ss = spreadsheetId ? SpreadsheetApp.openById(spreadsheetId) : SpreadsheetApp.create('BJMC Attendance');
  if (!spreadsheetId) {
    spreadsheetId = ss.getId();
    props.setProperty(BJMC.SPREADSHEET_ID, spreadsheetId);
  }

  ensureSheet_(ss, BJMC.SESSIONS, SESSION_HEADERS);
  ensureSheet_(ss, BJMC.ATTENDANCE, ATTENDANCE_HEADERS);
  ss.setSpreadsheetTimeZone('Asia/Kolkata');
  const defaultSheet = ss.getSheetByName('Sheet1');
  if (defaultSheet && ss.getSheets().length > 2) ss.deleteSheet(defaultSheet);

  const key = props.getProperty(BJMC.FACULTY_KEY) || (newToken_() + newToken_());
  props.setProperty(BJMC.FACULTY_KEY, key);
  props.setProperty(BJMC.CAMPUS_RADIUS_METRES, String(BJMC.DEFAULT_RADIUS_METRES));

  Logger.log('BJMC Attendance spreadsheet: ' + ss.getUrl());
  Logger.log('FACULTY ACCESS CODE (keep private): ' + key);
  Logger.log('Next: deploy this project as a Web App. The campus GPS point is set once from the website.');
  return ss.getUrl();
}

function ensureSheet_(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);
  if (sheet.getLastRow() === 0) sheet.appendRow(headers);
  sheet.setFrozenRows(1);
  sheet.getRange(1, 1, 1, headers.length)
    .setFontWeight('bold').setBackground('#12345a').setFontColor('#ffffff');
  sheet.autoResizeColumns(1, headers.length);
}

function doGet(e) {
  const params = e && e.parameter ? e.parameter : {};
  if (params.pollId) return pollResult_(params.pollId, params.cb);
  return ContentService.createTextOutput('BJMC Attendance backend is running.')
    .setMimeType(ContentService.MimeType.TEXT);
}

/**
 * Receives attendance payloads in the POST body. The result is cached briefly
 * and retrieved separately via JSONP, keeping faculty codes, roll numbers and
 * GPS coordinates out of query strings and browser history.
 */
function doPost(e) {
  let request = {};
  let result;
  try {
    const raw = e && e.postData && e.postData.contents
      ? e.postData.contents
      : (e && e.parameter && e.parameter.payload) || '{}';
    request = JSON.parse(raw);
    const requestId = String(request.requestId || '');
    if (!/^[A-Za-z0-9_]{10,100}$/.test(requestId)) {
      throw new Error('Invalid request identifier.');
    }
    result = {
      requestId: requestId,
      ok: true,
      data: route_(request),
      error: ''
    };
  } catch (error) {
    result = {
      requestId: String(request && request.requestId || ''),
      ok: false,
      data: null,
      error: error && error.message ? error.message : 'Unexpected backend error.'
    };
  }

  const requestId = String(result.requestId || '');
  if (/^[A-Za-z0-9_]{10,100}$/.test(requestId)) {
    CacheService.getScriptCache().put(
      'BJMC_RESULT_' + requestId,
      JSON.stringify(result)
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/&/g, '\\u0026'),
      300
    );
  }

  return ContentService.createTextOutput('accepted')
    .setMimeType(ContentService.MimeType.TEXT);
}

function pollResult_(requestId, callback) {
  const id = String(requestId || '');
  const cb = String(callback || '');
  if (!/^[A-Za-z0-9_]{10,100}$/.test(id) ||
      !/^bjmcCallback_[A-Za-z0-9_]{10,110}$/.test(cb)) {
    return ContentService.createTextOutput('/* Invalid poll request */')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }

  const cache = CacheService.getScriptCache();
  const cacheKey = 'BJMC_RESULT_' + id;
  const raw = cache.get(cacheKey);
  const payload = raw ? JSON.parse(raw) : { pending: true };
  if (raw) cache.remove(cacheKey);

  const json = JSON.stringify(payload)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
  return ContentService.createTextOutput(cb + '(' + json + ');')
    .setMimeType(ContentService.MimeType.JAVASCRIPT);
}

function route_(r) {
  switch (String(r.action || '')) {
    case 'adminVerify':
      requireFaculty_(r.facultyKey);
      return { verified: true };
    case 'adminStatus':
      requireFaculty_(r.facultyKey);
      return { campusConfigured: campusConfigured_() };
    case 'adminSetCampusLocation':
      requireFaculty_(r.facultyKey);
      return setCampusLocation_(r);
    case 'adminCreateSession':
      requireFaculty_(r.facultyKey);
      return createSession_(r);
    case 'studentOpenSession':
      return openSession_(r);
    case 'studentMarkAttendance':
      return markAttendance_(r);
    case 'adminGetSession':
      requireFaculty_(r.facultyKey);
      return getSessionForFaculty_(r.sessionId);
    default:
      throw new Error('Unknown request.');
  }
}

function requireFaculty_(provided) {
  const expected = PropertiesService.getScriptProperties().getProperty(BJMC.FACULTY_KEY);
  if (!expected || !provided || !constantTimeEquals_(String(provided), expected)) {
    throw new Error('Faculty access code is incorrect.');
  }
}

function constantTimeEquals_(a, b) {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

function spreadsheet_() {
  const id = PropertiesService.getScriptProperties().getProperty(BJMC.SPREADSHEET_ID);
  if (!id) throw new Error('Backend is not initialized. Run setup() once in Apps Script.');
  return SpreadsheetApp.openById(id);
}

function sheet_(name) {
  const sheet = spreadsheet_().getSheetByName(name);
  if (!sheet) throw new Error('Missing "' + name + '" sheet. Run setup() again.');
  return sheet;
}

function rowsAsObjects_(sheet) {
  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return [];
  const headers = values[0].map(String);
  return values.slice(1).filter(row => row.some(value => value !== ''))
    .map(row => {
      const object = {};
      headers.forEach((header, index) => object[header] = row[index]);
      return object;
    });
}

function ensureAttendanceDeviceColumn_() {
  const attendanceSheet = sheet_(BJMC.ATTENDANCE);
  const lastColumn = Math.max(attendanceSheet.getLastColumn(), 1);
  const headers = attendanceSheet.getRange(1, 1, 1, lastColumn).getValues()[0].map(String);
  if (headers.indexOf('DeviceId') === -1) {
    const newColumn = lastColumn + 1;
    attendanceSheet.getRange(1, newColumn).setValue('DeviceId')
      .setFontWeight('bold').setBackground('#12345a').setFontColor('#ffffff');
    attendanceSheet.autoResizeColumns(newColumn, 1);
  }
  return attendanceSheet;
}

function newToken_() {
  return Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
}

function safeText_(value, maxLength, label) {
  const text = String(value == null ? '' : value).trim();
  if (!text || text.length > maxLength || text.indexOf('<') !== -1 ||
      text.indexOf('>') !== -1 || text.indexOf(String.fromCharCode(10)) !== -1 ||
      text.indexOf(String.fromCharCode(13)) !== -1 || /^[=+@\\-]/.test(text)) {
    throw new Error('Enter a valid ' + label + '.');
  }
  return text;
}

function normaliseRoll_(value) {
  const roll = String(value == null ? '' : value).trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9./_-]{0,29}$/.test(roll)) {
    throw new Error('Enter a valid roll number (letters, numbers, hyphen, slash or underscore only).');
  }
  return roll;
}

function validDate_(value) {
  const date = String(value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Choose a valid lecture date.');
  const parsed = new Date(date + 'T00:00:00Z');
  if (isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new Error('Choose a valid lecture date.');
  }
  return date;
}

function normaliseStoredDate_(value) {
  // Sheets can return an ISO date written by appendRow() as a Date object.
  // Convert both Date objects and strings to the same India-local yyyy-MM-dd form.
  if (value instanceof Date && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, 'Asia/Kolkata', 'yyyy-MM-dd');
  }
  const text = String(value == null ? '' : value).trim();
  const isoMatch = text.match(/^(\d{4}-\d{2}-\d{2})/);
  return isoMatch ? isoMatch[1] : text;
}

function ensureLectureDateIsToday_(lectureDate) {
  const today = Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd');
  const selectedDate = normaliseStoredDate_(lectureDate);
  if (selectedDate !== today) {
    throw new Error('This QR is valid only on the lecture date selected by faculty. Saved date: ' +
      (selectedDate || 'missing') + '; today: ' + today + '.');
  }
}

function createSession_(r) {
  const lectureName = safeText_(r.lectureName, 100, 'lecture name');
  const lectureDate = validDate_(r.lectureDate);
  const id = newToken_();
  const token = newToken_();
  const now = new Date();
  sheet_(BJMC.SESSIONS).appendRow([
    id, token, lectureName, lectureDate, now, 'WAITING', '', ''
  ]);
  return {
    sessionId: id,
    token: token,
    lectureName: lectureName,
    lectureDate: lectureDate
  };
}

function findSession_(sessionId) {
  const sheet = sheet_(BJMC.SESSIONS);
  const sessions = rowsAsObjects_(sheet);
  const index = sessions.findIndex(item => String(item.SessionId) === String(sessionId));
  if (index < 0) throw new Error('This lecture QR is not recognised.');
  return { sheet: sheet, rowNumber: index + 2, data: sessions[index] };
}

function verifySessionToken_(session, token) {
  if (!token || !constantTimeEquals_(String(token), String(session.Token))) {
    throw new Error('This QR code is invalid. Please scan the QR from the lecture slide.');
  }
}

function acquireAttendanceLock_() {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
    return lock;
  } catch (error) {
    throw new Error('The attendance server is busy because several students are scanning or submitting together. Wait a few seconds and retry.');
  }
}

function closeIfExpired_(found, now) {
  const session = found.data;
  if (String(session.Status) === 'ACTIVE' &&
      session.ExpiresAt && new Date(session.ExpiresAt).getTime() <= now.getTime()) {
    found.sheet.getRange(found.rowNumber, 6).setValue('CLOSED');
    session.Status = 'CLOSED';
  }
}

function openSession_(r) {
  // Most students arrive after the first scan. An already-active session is
  // read-only, so do not make every student wait for the global script lock.
  let found = findSession_(r.sessionId);
  verifySessionToken_(found.data, r.token);
  let now = new Date();
  ensureLectureDateIsToday_(found.data.LectureDate);
  closeIfExpired_(found, now);

  if (String(found.data.Status) === 'ACTIVE' && found.data.ExpiresAt) {
    const expiresAt = new Date(found.data.ExpiresAt).getTime();
    if (expiresAt > now.getTime()) {
      return {
        lectureName: String(found.data.LectureName),
        lectureDate: normaliseStoredDate_(found.data.LectureDate),
        expiresAt: expiresAt,
        remainingSeconds: Math.max(0, Math.ceil((expiresAt - now.getTime()) / 1000))
      };
    }
  }

  if (String(found.data.Status) !== 'WAITING') {
    throw new Error('The five-minute attendance window has closed.');
  }

  // Only the first-scan transition needs an exclusive lock. Re-read the row
  // after acquiring it because another student may have activated the session.
  const lock = acquireAttendanceLock_();
  try {
    found = findSession_(r.sessionId);
    verifySessionToken_(found.data, r.token);
    now = new Date();
    ensureLectureDateIsToday_(found.data.LectureDate);
    closeIfExpired_(found, now);

    if (String(found.data.Status) === 'WAITING') {
      const expires = new Date(now.getTime() + BJMC.WINDOW_SECONDS * 1000);
      found.sheet.getRange(found.rowNumber, 6, 1, 3)
        .setValues([['ACTIVE', now, expires]]);
      found.data.Status = 'ACTIVE';
      found.data.StartedAt = now;
      found.data.ExpiresAt = expires;
    }

    if (String(found.data.Status) !== 'ACTIVE' || !found.data.ExpiresAt) {
      throw new Error('The five-minute attendance window has closed.');
    }

    const expiresAt = new Date(found.data.ExpiresAt).getTime();
    if (expiresAt <= now.getTime()) {
      closeIfExpired_(found, now);
      throw new Error('The five-minute attendance window has closed.');
    }
    return {
      lectureName: String(found.data.LectureName),
      lectureDate: normaliseStoredDate_(found.data.LectureDate),
      expiresAt: expiresAt,
      remainingSeconds: Math.max(0, Math.ceil((expiresAt - now.getTime()) / 1000))
    };
  } finally {
    lock.releaseLock();
  }
}

function campusConfigured_() {
  const props = PropertiesService.getScriptProperties();
  return !!props.getProperty(BJMC.CAMPUS_LATITUDE) &&
    !!props.getProperty(BJMC.CAMPUS_LONGITUDE);
}

function setCampusLocation_(r) {
  const latitude = Number(r.latitude);
  const longitude = Number(r.longitude);
  const accuracy = Number(r.accuracy);
  if (![latitude, longitude, accuracy].every(Number.isFinite) ||
      latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180 ||
      accuracy <= 0 || accuracy > 100) {
    throw new Error('GPS fix is not accurate enough. Get a clear location reading (100 m or better) and retry.');
  }
  const props = PropertiesService.getScriptProperties();
  props.setProperties({
    CAMPUS_LATITUDE: String(latitude),
    CAMPUS_LONGITUDE: String(longitude),
    CAMPUS_RADIUS_METRES: String(BJMC.DEFAULT_RADIUS_METRES)
  }, false);
  return { saved: true, radiusMetres: BJMC.DEFAULT_RADIUS_METRES };
}

function campusCoordinates_() {
  const props = PropertiesService.getScriptProperties();
  const latitude = Number(props.getProperty(BJMC.CAMPUS_LATITUDE));
  const longitude = Number(props.getProperty(BJMC.CAMPUS_LONGITUDE));
  if (!campusConfigured_() || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    throw new Error('College location has not been set by faculty yet.');
  }
  return {
    latitude: latitude,
    longitude: longitude,
    radiusMetres: Number(props.getProperty(BJMC.CAMPUS_RADIUS_METRES)) || BJMC.DEFAULT_RADIUS_METRES
  };
}

function distanceMetres_(lat1, lon1, lat2, lon2) {
  const radians = value => value * Math.PI / 180;
  const dLat = radians(lat2 - lat1);
  const dLon = radians(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function markAttendance_(r) {
  // Validate input and GPS before taking the shared lock. These checks do not
  // touch shared state and can safely run in parallel for different students.
  const rollNumber = normaliseRoll_(r.rollNumber);
  const deviceId = String(r.deviceId || '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(deviceId)) {
    throw new Error('This browser has no valid saved device ID. Refresh the attendance page and try again.');
  }
  const latitude = Number(r.latitude);
  const longitude = Number(r.longitude);
  const accuracy = Number(r.accuracy);
  if (![latitude, longitude, accuracy].every(Number.isFinite) ||
      latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    throw new Error('Location data is invalid. Please retry.');
  }
  if (accuracy <= 0 || accuracy > BJMC.MAX_GPS_ACCURACY_METRES) {
    throw new Error('GPS accuracy is too low. Move near a window or outdoors and retry.');
  }

  const campus = campusCoordinates_();
  const distance = distanceMetres_(latitude, longitude, campus.latitude, campus.longitude);
  if (distance > campus.radiusMetres) {
    throw new Error('You are outside the college attendance area (' +
      Math.round(distance) + ' m away; limit ' + campus.radiusMetres + ' m).');
  }

  // The lock protects only the session transition (when needed), duplicate
  // check, and final append. Re-reading inside the lock closes race conditions.
  const lock = acquireAttendanceLock_();
  try {
    const found = findSession_(r.sessionId);
    verifySessionToken_(found.data, r.token);
    const now = new Date();
    ensureLectureDateIsToday_(found.data.LectureDate);
    closeIfExpired_(found, now);

    // A direct submit can still start a WAITING session, although the normal
    // student flow starts it on the first QR scan.
    if (String(found.data.Status) === 'WAITING') {
      const expires = new Date(now.getTime() + BJMC.WINDOW_SECONDS * 1000);
      found.sheet.getRange(found.rowNumber, 6, 1, 3)
        .setValues([['ACTIVE', now, expires]]);
      found.data.Status = 'ACTIVE';
      found.data.StartedAt = now;
      found.data.ExpiresAt = expires;
    }

    if (String(found.data.Status) !== 'ACTIVE' ||
        !found.data.ExpiresAt ||
        new Date(found.data.ExpiresAt).getTime() <= now.getTime()) {
      throw new Error('Attendance is closed. The five-minute window has ended.');
    }

    const attendanceSheet = ensureAttendanceDeviceColumn_();
    const existing = rowsAsObjects_(attendanceSheet);

    const deviceAlreadyUsed = existing.some(item =>
      String(item.SessionId) === String(found.data.SessionId) &&
      String(item.DeviceId || '').trim().toLowerCase() === deviceId
    );
    if (deviceAlreadyUsed) {
      throw new Error('This phone has already submitted attendance for this lecture. Only one roll number can be submitted per device.');
    }

    const duplicateRoll = existing.some(item =>
      String(item.SessionId) === String(found.data.SessionId) &&
      String(item.RollNumber).toUpperCase() === rollNumber
    );
    if (duplicateRoll) throw new Error('Attendance for this roll number is already recorded.');

    attendanceSheet.appendRow([
      now,
      String(found.data.SessionId),
      String(found.data.LectureName),
      normaliseStoredDate_(found.data.LectureDate),
      rollNumber,
      latitude,
      longitude,
      accuracy,
      distance,
      'GPS_ACCEPTED',
      deviceId
    ]);
    return { rollNumber: rollNumber };
  } finally {
    lock.releaseLock();
  }
}

function getSessionForFaculty_(sessionId) {
  const found = findSession_(sessionId);
  const now = new Date();
  closeIfExpired_(found, now);

  let remainingSeconds = 0;
  if (String(found.data.Status) === 'ACTIVE' && found.data.ExpiresAt) {
    remainingSeconds = Math.max(0, Math.ceil(
      (new Date(found.data.ExpiresAt).getTime() - now.getTime()) / 1000
    ));
  }

  const attendance = rowsAsObjects_(sheet_(BJMC.ATTENDANCE))
    .filter(item => String(item.SessionId) === String(sessionId))
    .map(item => ({ rollNumber: String(item.RollNumber) }));

  return {
    lectureName: String(found.data.LectureName),
    lectureDate: normaliseStoredDate_(found.data.LectureDate),
    status: String(found.data.Status),
    remainingSeconds: remainingSeconds,
    attendance: attendance
  };
}
