const assert = require('node:assert/strict');
const fs = require('node:fs');

const html = fs.readFileSync('index.html', 'utf8');
const js = fs.readFileSync('app.js', 'utf8');
const backend = fs.readFileSync('apps-script/Code.gs', 'utf8');
const css = fs.readFileSync('styles.css', 'utf8');

const htmlIds = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
const idSet = new Set(htmlIds);
const duplicateIds = htmlIds.filter((id, index) => htmlIds.indexOf(id) !== index);
assert.deepEqual(duplicateIds, [], 'HTML must not contain duplicate IDs');

const clientIds = [...new Set([...js.matchAll(/\$\('([^']+)'\)/g)].map(match => match[1]))];
const missingIds = clientIds.filter(id => !idSet.has(id));
assert.deepEqual(missingIds, [], 'Every JavaScript DOM ID must exist in index.html');

const clientActions = [...new Set([...js.matchAll(/callApi\('([^']+)'/g)].map(match => match[1]))];
const backendActions = [...backend.matchAll(/case '([^']+)'/g)].map(match => match[1]);
const unimplemented = clientActions.filter(action => !backendActions.includes(action));
assert.deepEqual(unimplemented, [], 'Every client API action must exist in backend route_()');

assert.match(js, /searchParams\.set\('s', sessionId\)/, 'QR must include its session ID');
assert.match(js, /searchParams\.set\('t', token\)/, 'QR must include its session token');
assert.match(js, /download\s*=\s*'BJMC_Attendance_QR\.png'/, 'QR download must have a filename');
assert.match(js, /getCurrentPosition/, 'Student and faculty GPS must use browser geolocation');
assert.match(js, /setInterval\(refreshRegister,\s*3000\)/, 'Faculty register must auto-refresh');
assert.match(css, /@media\(max-width:760px\)/, 'Layout must have a small-screen breakpoint');
assert.match(css, /@media\(max-width:480px\)/, 'Layout must have a phone breakpoint');

const scriptUrl = js.match(/const API_URL = '([^']+)'/);
assert.ok(scriptUrl && scriptUrl[1].startsWith('https://script.google.com/macros/s/'),
  'Frontend must be connected to a deployed Apps Script URL');
assert.ok(!scriptUrl[1].includes('PASTE_YOUR'), 'Backend URL placeholder must be removed');
assert.match(js, /method: 'POST'/, 'Attendance payload must be sent in a POST body');
assert.match(js, /mode: 'no-cors'/, 'Cross-origin POST must use simple no-CORS mode');
assert.match(js, /body: JSON\.stringify\(\{ requestId, action, \.\.\.data \}\)/, 'Private attendance data must stay in the POST body');
assert.match(js, /searchParams\.set\('pollId', requestId\)/, 'JSONP polling must use only a random request ID');
assert.doesNotMatch(js, /searchParams\.set\('payload'/, 'Private attendance payload must not be placed in the URL');
assert.match(js, /DEVICE_ID_STORAGE_KEY = 'bjmcAttendanceDeviceId'/, 'Student browser must have a stable Device ID storage key');
assert.match(js, /function getOrCreateDeviceId\\(\\)/, 'Student flow must create or reuse a Device ID');
assert.match(js, /crypto\\.getRandomValues/, 'Device ID must use cryptographically secure randomness');
assert.match(js, /localStorage\\.setItem\\(DEVICE_ID_STORAGE_KEY, deviceId\\)/, 'Device ID must persist in browser storage');
assert.match(js, /deviceId,\\s*latitude: location\\.latitude/, 'Student attendance request must include Device ID');
assert.match(backend, /String\\(item\\.DeviceId \\|\\| ''\\).*deviceId/, 'Backend must reject repeated Device ID in the same session');
assert.match(backend, /'DeviceId'/, 'Attendance sheet must contain a DeviceId column');
assert.match(html, /Clearing browser data or switching browsers can reset this ID/, 'Student page must disclose Device ID limitation');


console.log('PASS HTML IDs are unique');
console.log('PASS all JavaScript DOM references exist in HTML');
console.log('PASS all client API actions are implemented in backend router');
console.log('PASS QR includes lecture session ID and token');
console.log('PASS QR image download is wired');
console.log('PASS browser geolocation is wired');
console.log('PASS live register polling is wired');
console.log('PASS responsive mobile breakpoints are present');
console.log('PASS frontend has a real Apps Script URL');
console.log('\nAll frontend structure tests passed.');
