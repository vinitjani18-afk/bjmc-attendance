const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

class FakeRange {
  constructor(sheet, row, col, rows = 1, cols = 1) {
    this.sheet = sheet; this.row = row; this.col = col; this.rows = rows; this.cols = cols;
  }
  getValues() {
    return Array.from({ length: this.rows }, (_, ri) =>
      Array.from({ length: this.cols }, (_, ci) => {
        const row = this.sheet.rows[this.row + ri - 1] || [];
        return row[this.col + ci - 1] === undefined ? '' : row[this.col + ci - 1];
      })
    );
  }
  setValue(value) {
    this.sheet.ensureCell(this.row, this.col);
    this.sheet.rows[this.row - 1][this.col - 1] = value;
    return this;
  }
  setValues(values) {
    values.forEach((line, ri) => line.forEach((value, ci) => {
      this.sheet.ensureCell(this.row + ri, this.col + ci);
      this.sheet.rows[this.row + ri - 1][this.col + ci - 1] = value;
    }));
    return this;
  }
  setFontWeight() { return this; }
  setBackground() { return this; }
  setFontColor() { return this; }
}

class FakeSheet {
  constructor(name) { this.name = name; this.rows = []; }
  getLastRow() { return this.rows.length; }
  getLastColumn() { return this.rows.reduce((max, row) => Math.max(max, row.length), 0); }
  appendRow(values) {
    const row = values.slice();
    // Simulate Sheets coercing the session date into a Date object.
    if (this.name === 'Sessions' && typeof row[3] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row[3])) {
      row[3] = new Date(row[3] + 'T00:00:00.000Z');
    }
    this.rows.push(row);
  }
  getDataRange() { return { getValues: () => this.rows.map(row => row.slice()) }; }
  getRange(row, col, rows = 1, cols = 1) { return new FakeRange(this, row, col, rows, cols); }
  ensureCell(row, col) {
    while (this.rows.length < row) this.rows.push([]);
    while (this.rows[row - 1].length < col) this.rows[row - 1].push('');
  }
  setFrozenRows() {}
  autoResizeColumns() {}
}

class FakeSpreadsheet {
  constructor(id) {
    this.id = id;
    this.sheets = [new FakeSheet('Sheet1')];
  }
  getSheetByName(name) { return this.sheets.find(sheet => sheet.name === name) || null; }
  insertSheet(name) { const sheet = new FakeSheet(name); this.sheets.push(sheet); return sheet; }
  deleteSheet(sheet) { this.sheets = this.sheets.filter(item => item !== sheet); }
  getSheets() { return this.sheets.slice(); }
  setSpreadsheetTimeZone(zone) { this.timeZone = zone; }
  getId() { return this.id; }
  getUrl() { return 'https://docs.google.test/spreadsheets/d/' + this.id; }
}

const propertyMap = new Map();
const spreadsheetMap = new Map();
let nextSpreadsheet = 0;
let nextUuid = 0;
const scriptCache = new Map();
const lockStats = { waits: [], forceTimeout: false };

const context = {
  Date,
  Math,
  JSON,
  String,
  Number,
  RegExp,
  isNaN,
  isFinite,
  PropertiesService: {
    getScriptProperties: () => ({
      getProperty: key => propertyMap.has(key) ? propertyMap.get(key) : null,
      setProperty: (key, value) => propertyMap.set(key, String(value)),
      setProperties: values => Object.entries(values).forEach(([key, value]) => propertyMap.set(key, String(value)))
    })
  },
  SpreadsheetApp: {
    create: name => {
      const id = 'fake-spreadsheet-' + (++nextSpreadsheet);
      const ss = new FakeSpreadsheet(id);
      spreadsheetMap.set(id, ss);
      return ss;
    },
    openById: id => {
      if (!spreadsheetMap.has(id)) throw new Error('Spreadsheet not found: ' + id);
      return spreadsheetMap.get(id);
    }
  },
  Utilities: {
    getUuid: () => '00000000-0000-4000-8000-' + String(++nextUuid).padStart(12, '0'),
    formatDate: (date, zone, pattern) => {
      if (pattern !== 'yyyy-MM-dd') throw new Error('Unexpected date pattern: ' + pattern);
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit'
      }).formatToParts(date);
      const p = Object.fromEntries(parts.map(item => [item.type, item.value]));
      return p.year + '-' + p.month + '-' + p.day;
    }
  },
  LockService: {
    getScriptLock: () => ({
      waitLock(timeoutMs) {
        lockStats.waits.push(timeoutMs);
        if (lockStats.forceTimeout) throw new Error('Lock timeout');
      },
      releaseLock() {}
    })
  },
  CacheService: {
    getScriptCache: () => ({
      put: (key, value) => scriptCache.set(key, value),
      get: key => scriptCache.has(key) ? scriptCache.get(key) : null,
      remove: key => scriptCache.delete(key)
    })
  },
  Logger: { log() {} },
  ContentService: {
    MimeType: { TEXT: 'text/plain', JAVASCRIPT: 'application/javascript', JSON: 'application/json' },
    createTextOutput: content => ({
      content: String(content),
      mimeType: '',
      setMimeType(type) { this.mimeType = type; return this; },
      getContent() { return this.content; }
    })
  }
};

const backendSource = fs.readFileSync('apps-script/Code.gs', 'utf8');
vm.createContext(context);
vm.runInContext(backendSource, context, { filename: 'Code.gs' });

function expectThrows(fn, pattern) {
  assert.throws(fn, pattern);
}

function run() {
  const sheetUrl = context.setup();
  assert.match(sheetUrl, /spreadsheets\/d\/fake-spreadsheet-/);
  assert.ok(context.sheet_('Sessions'));
  assert.ok(context.sheet_('Attendance'));
  assert.equal(context.spreadsheet_().timeZone, 'Asia/Kolkata');
  assert.equal(context.spreadsheet_().getSheetByName('Sheet1'), null);
  const attendanceSheet = context.sheet_('Attendance');
  attendanceSheet.rows[0].pop(); // Simulate a sheet created before DeviceId was introduced.
  assert.equal(attendanceSheet.rows[0].includes('DeviceId'), false);
  context.ensureAttendanceDeviceColumn_();
  assert.equal(attendanceSheet.rows[0].includes('DeviceId'), true);
  console.log('PASS setup creates registers and migrates an existing Attendance sheet with DeviceId');

  const key = propertyMap.get('FACULTY_KEY');
  assert.ok(key && key.length >= 64);
  expectThrows(() => context.requireFaculty_('wrong-code'), /incorrect/);
  context.requireFaculty_(key);
  assert.equal(context.route_({ action: 'adminVerify', facultyKey: key }).verified, true);
  assert.equal(context.route_({ action: 'adminStatus', facultyKey: key }).campusConfigured, false);
  console.log('PASS faculty unlock and backend status checks');

  expectThrows(() => context.setCampusLocation_({ latitude: 23, longitude: 72, accuracy: 101 }), /accurate enough/);
  const location = context.setCampusLocation_({ latitude: 23.03, longitude: 72.58, accuracy: 12 });
  assert.equal(location.saved, true);
  assert.equal(location.radiusMetres, 150);
  assert.equal(context.campusConfigured_(), true);
  const savedCampus = context.campusCoordinates_();
  assert.equal(savedCampus.latitude, 23.03);
  assert.equal(savedCampus.longitude, 72.58);
  assert.equal(savedCampus.radiusMetres, 150);
  console.log('PASS campus location validation and storage');

  const today = context.Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd');
  expectThrows(() => context.validDate_('08-12-2026'), /valid lecture date/);
  expectThrows(() => context.safeText_('=bad formula', 100, 'lecture name'), /valid lecture name/);
  expectThrows(() => context.normaliseRoll_(''), /valid roll number/);
  assert.equal(context.normaliseRoll_('  08-A/1 '), '08-A/1');
  assert.equal(context.normaliseStoredDate_(new Date(today + 'T00:00:00Z')), today);
  assert.equal(context.normaliseStoredDate_(today + 'T00:00:00.000Z'), today);
  context.ensureLectureDateIsToday_(today);
  expectThrows(() => context.ensureLectureDateIsToday_('2000-01-01'), /Saved date:/);
  console.log('PASS lecture text, roll number, and date normalization');

  const session = context.route_({
    action: 'adminCreateSession', facultyKey: key,
    lectureName: 'Test lecture', lectureDate: today
  });
  assert.ok(session.sessionId && session.token);
  assert.equal(session.lectureName, 'Test lecture');
  assert.equal(session.lectureDate, today);
  expectThrows(() => context.route_({
    action: 'adminCreateSession', facultyKey: key,
    lectureName: 'Bad date', lectureDate: 'not-a-date'
  }), /valid lecture date/);
  console.log('PASS session creation and invalid-date rejection');

  expectThrows(() => context.openSession_({ sessionId: 'missing-session', token: 'x' }), /not recognised/);
  expectThrows(() => context.openSession_({ sessionId: session.sessionId, token: 'wrong-token' }), /QR code is invalid/);
  const opened = context.route_({
    action: 'studentOpenSession', sessionId: session.sessionId, token: session.token
  });
  assert.equal(opened.lectureName, 'Test lecture');
  assert.equal(opened.lectureDate, today);
  assert.ok(opened.expiresAt > Date.now());
  assert.equal(lockStats.waits.at(-1), 30000);
  const waitsAfterFirstScan = lockStats.waits.length;
  const openedAgain = context.route_({
    action: 'studentOpenSession', sessionId: session.sessionId, token: session.token
  });
  assert.equal(openedAgain.lectureName, 'Test lecture');
  assert.equal(lockStats.waits.length, waitsAfterFirstScan,
    'students scanning an already-active QR should not queue on the script lock');
  console.log('PASS student QR token validation, first-scan activation, and lock-free subsequent scans');

  expectThrows(() => context.markAttendance_({
    sessionId: session.sessionId, token: session.token,
    rollNumber: 'BAD ROLL', deviceId: 'a'.repeat(64),
    latitude: 23.03, longitude: 72.58, accuracy: 10
  }), /valid roll number/);
  expectThrows(() => context.markAttendance_({
    sessionId: session.sessionId, token: session.token,
    rollNumber: '100', deviceId: 'short-id',
    latitude: 23.03, longitude: 72.58, accuracy: 10
  }), /valid saved device ID/);
  const deviceA = 'a'.repeat(64);
  const deviceB = 'b'.repeat(64);
  const deviceC = 'c'.repeat(64);
  expectThrows(() => context.markAttendance_({
    sessionId: session.sessionId, token: session.token,
    rollNumber: '101', deviceId: deviceA,
    latitude: 23.03, longitude: 72.58, accuracy: 76
  }), /accuracy is too low/);
  expectThrows(() => context.markAttendance_({
    sessionId: session.sessionId, token: session.token,
    rollNumber: '102', deviceId: deviceA,
    latitude: 24.03, longitude: 72.58, accuracy: 10
  }), /outside the college attendance area/);
  const marked = context.route_({
    action: 'studentMarkAttendance', sessionId: session.sessionId, token: session.token,
    rollNumber: ' 101 ', deviceId: deviceA,
    latitude: 23.03, longitude: 72.58, accuracy: 10
  });
  assert.equal(marked.rollNumber, '101');
  assert.equal(lockStats.waits.at(-1), 30000);

  expectThrows(() => context.markAttendance_({
    sessionId: session.sessionId, token: session.token,
    rollNumber: '102', deviceId: deviceA,
    latitude: 23.03, longitude: 72.58, accuracy: 10
  }), /only one roll number can be submitted per device/i);

  expectThrows(() => context.markAttendance_({
    sessionId: session.sessionId, token: session.token,
    rollNumber: '101', deviceId: deviceB,
    latitude: 23.03, longitude: 72.58, accuracy: 10
  }), /already recorded/);

  const secondDevice = context.route_({
    action: 'studentMarkAttendance', sessionId: session.sessionId, token: session.token,
    rollNumber: '102', deviceId: deviceB,
    latitude: 23.03, longitude: 72.58, accuracy: 10
  });
  assert.equal(secondDevice.rollNumber, '102');

  lockStats.forceTimeout = true;
  expectThrows(() => context.markAttendance_({
    sessionId: session.sessionId, token: session.token,
    rollNumber: '103', deviceId: deviceC,
    latitude: 23.03, longitude: 72.58, accuracy: 10
  }), /attendance server is busy/i);
  lockStats.forceTimeout = false;
  assert.equal(attendanceSheet.rows[0].includes('DeviceId'), true);
  assert.equal(attendanceSheet.rows[1][10], deviceA);
  assert.equal(attendanceSheet.rows[2][10], deviceB);
  console.log('PASS GPS, device validation, one device per lecture, duplicate roll protection, and DeviceId storage');

  const register = context.route_({ action: 'adminGetSession', facultyKey: key, sessionId: session.sessionId });
  assert.equal(register.status, 'ACTIVE');
  assert.deepEqual(Array.from(register.attendance, item => item.rollNumber), ['101', '102']);
  assert.equal(register.remainingSeconds > 0, true);
  console.log('PASS faculty live-register read');

  const sessionsSheet = context.sheet_('Sessions');
  sessionsSheet.getRange(2, 8).setValue(new Date(Date.now() - 1000));
  const closed = context.route_({ action: 'adminGetSession', facultyKey: key, sessionId: session.sessionId });
  assert.equal(closed.status, 'CLOSED');
  expectThrows(() => context.openSession_({ sessionId: session.sessionId, token: session.token }), /window has closed/);
  console.log('PASS expiry and closed-session rejection');

  const callback = 'bjmcCallback_testCallback123';
  const payload = JSON.stringify({
    requestId: 'bjmc_test_request_123',
    action: 'studentOpenSession',
    sessionId: 'definitely-not-a-real-session',
    token: 'invalid'
  });
  const accepted = context.doPost({ postData: { contents: payload } });
  assert.equal(accepted.content, 'accepted');
  const response = context.doGet({ parameter: { pollId: 'bjmc_test_request_123', cb: callback } });
  assert.equal(response.mimeType, 'application/javascript');
  assert.ok(response.content.startsWith(callback + '('));
  assert.match(response.content, /not recognised/);
  const consumed = context.doGet({ parameter: { pollId: 'bjmc_test_request_123', cb: callback } });
  assert.match(consumed.content, /"pending":true/);

  const verifyPayload = JSON.stringify({
    requestId: 'bjmc_test_verify_123',
    action: 'adminVerify',
    facultyKey: key
  });
  context.doPost({ postData: { contents: verifyPayload } });
  const verifyResponse = context.doGet({ parameter: { pollId: 'bjmc_test_verify_123', cb: callback } });
  assert.match(verifyResponse.content, /"verified":true/);

  const root = context.doGet({});
  assert.match(root.content, /backend is running/);
  console.log('PASS POST handler, private-body processing, one-time JSONP result polling, and health response');

  expectThrows(() => context.route_({ action: 'unknownAction' }), /Unknown request/);
  console.log('PASS unknown-action rejection');
  console.log('\nAll backend mock tests passed.');
}

run();
