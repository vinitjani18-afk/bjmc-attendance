/** BJMC Attendance backend. Deploy as Web App: Execute as Me; access Anyone. */
const TAB = { STUDENTS: 'Students', SESSIONS: 'Sessions', ATTENDANCE: 'Attendance' };
const HEADERS = {
  Students: ['RollNumber','StudentName','Batch','Active'],
  Sessions: ['SessionId','Subject','Batch','StartedAt','ExpiresAt','RadiusMetres','CurrentNonce','NonceUpdatedAt','PreviousNonce','PreviousNonceUpdatedAt','Status'],
  Attendance: ['Timestamp','SessionId','RollNumber','StudentName','Batch','Subject','Latitude','Longitude','AccuracyMetres','DistanceMetres','Status']
};
const MAX_ACCURACY_METRES = 75;
const CURRENT_NONCE_SECONDS = 330;
const PREVIOUS_NONCE_GRACE_SECONDS = 60;

function setup() {
  const props = PropertiesService.getScriptProperties();
  let id = props.getProperty('SPREADSHEET_ID');
  const ss = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.create('BJMC Attendance Database');
  if (!id) props.setProperty('SPREADSHEET_ID', ss.getId());
  Object.keys(HEADERS).forEach(name => {
    let sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name);
    if (sh.getLastRow() === 0) sh.appendRow(HEADERS[name]);
    sh.setFrozenRows(1);
    sh.getRange(1,1,1,HEADERS[name].length).setFontWeight('bold').setBackground('#12345a').setFontColor('#ffffff');
  });
  const defaultSheet = ss.getSheetByName('Sheet1');
  if (defaultSheet && ss.getSheets().length > 1) ss.deleteSheet(defaultSheet);
  let key = props.getProperty('ADMIN_KEY');
  if (!key) { key = randomToken_() + randomToken_(); props.setProperty('ADMIN_KEY', key); }
  Logger.log('Database: ' + ss.getUrl());
  Logger.log('FACULTY KEY (keep private): ' + key);
  Logger.log('Add COLLEGE_LATITUDE and COLLEGE_LONGITUDE in Script Properties before testing.');
}
function doGet() {
  return HtmlService.createHtmlOutput('BJMC Attendance backend is running.');
}
function doPost(e) {
  let req = {};
  try {
    req = JSON.parse((e && e.parameter && e.parameter.payload) || '{}');
    return response_(req.requestId, true, route_(req));
  } catch (err) {
    return response_(req.requestId || '', false, null, err && err.message ? err.message : 'Unexpected backend error.');
  }
}
function response_(requestId, ok, data, error) {
  const payload = JSON.stringify({requestId:requestId,ok:ok,data:data,error:error || ''})
    .replace(/</g,'\\u003c').replace(/>/g,'\\u003e').replace(/&/g,'\\u0026');
  return HtmlService.createHtmlOutput('<!doctype html><html><body><script>window.parent.postMessage('+payload+', "*");</script></body></html>')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}
function route_(r) {
  switch (r.action) {
    case 'markAttendance': return markAttendance_(r);
    case 'adminStartSession': requireAdmin_(r.adminKey); return startSession_(r);
    case 'adminRotateQr': requireAdmin_(r.adminKey); return rotateQr_(r.sessionId);
    case 'adminEndSession': requireAdmin_(r.adminKey); return endSession_(r.sessionId);
    case 'adminGetReport': requireAdmin_(r.adminKey); return getReport_();
    default: throw new Error('Unknown request.');
  }
}
function requireAdmin_(key) {
  const expected = PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');
  if (!expected || !key || !constantTimeEquals_(String(key),expected)) throw new Error('Faculty access denied. Check your faculty key.');
}
function constantTimeEquals_(a,b) {
  if (a.length !== b.length) return false;
  let diff=0; for(let i=0;i<a.length;i++) diff |= a.charCodeAt(i)^b.charCodeAt(i);
  return diff===0;
}
function db_() {
  const id=PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if(!id) throw new Error('Backend is not initialized. Run setup() first.');
  return SpreadsheetApp.openById(id);
}
function sh_(name) {
  const s=db_().getSheetByName(name); if(!s) throw new Error('Missing '+name+' sheet. Run setup() first.'); return s;
}
function objects_(s) {
  const values=s.getDataRange().getValues(); if(values.length<2) return [];
  const heads=values[0].map(String);
  return values.slice(1).filter(row=>row.some(v=>v!=='')).map(row=>{
    const o={}; heads.forEach((h,i)=>o[h]=row[i]); return o;
  });
}
function randomToken_(){return Utilities.getUuid().replace(/-/g,'')+Utilities.getUuid().replace(/-/g,'');}
function clean_(v,max,label){
  const s=String(v==null?'':v).trim();
  if(!s||s.length>max||s.indexOf('<')>=0||s.indexOf('>')>=0) throw new Error('Enter a valid '+label+'.');
  return s;
}
function startSession_(r) {
  const subject=clean_(r.subject,100,'subject');
  const batch=clean_(r.batch||'All',40,'batch');
  const duration=Number(r.durationMinutes), radius=Number(r.radiusMetres);
  if([5,10,15,20].indexOf(duration)<0) throw new Error('Choose a valid attendance window.');
  if([100,150,200,250].indexOf(radius)<0) throw new Error('Choose a valid GPS radius.');
  const now=new Date(), expires=new Date(now.getTime()+duration*60000), id=randomToken_(), nonce=randomToken_();
  sh_(TAB.SESSIONS).appendRow([id,subject,batch,now,expires,radius,nonce,now,'','', 'ACTIVE']);
  return {sessionId:id,subject:subject,batch:batch,expiresAt:expires.getTime(),radiusMetres:radius,nonce:nonce};
}
function rotateQr_(id) {
  const s=sh_(TAB.SESSIONS), rows=objects_(s), i=rows.findIndex(x=>String(x.SessionId)===String(id));
  if(i<0) throw new Error('Session not found.');
  const row=rows[i], n=i+2, now=new Date();
  if(String(row.Status)!=='ACTIVE'||new Date(row.ExpiresAt).getTime()<=now.getTime()) throw new Error('This attendance session has expired or ended.');
  s.getRange(n,9).setValue(row.CurrentNonce);
  s.getRange(n,10).setValue(now);
  const nonce=randomToken_();
  s.getRange(n,7).setValue(nonce);
  s.getRange(n,8).setValue(now);
  return {nonce:nonce};
}
function endSession_(id) {
  const s=sh_(TAB.SESSIONS), rows=objects_(s), i=rows.findIndex(x=>String(x.SessionId)===String(id));
  if(i<0) throw new Error('Session not found.');
  s.getRange(i+2,11).setValue('ENDED'); return {ended:true};
}
function getCollegeLocation_() {
  const p=PropertiesService.getScriptProperties(), lat=Number(p.getProperty('COLLEGE_LATITUDE')), lng=Number(p.getProperty('COLLEGE_LONGITUDE'));
  if(!p.getProperty('COLLEGE_LATITUDE')||!p.getProperty('COLLEGE_LONGITUDE')||!Number.isFinite(lat)||!Number.isFinite(lng)||lat < -90||lat > 90||lng < -180||lng > 180)
    throw new Error('College coordinates are not configured or invalid. Add COLLEGE_LATITUDE and COLLEGE_LONGITUDE in Script Properties.');
  return {latitude:lat,longitude:lng};
}
function haversine_(a,b,c,d) {
  const rad=x=>x*Math.PI/180, x=rad(c-a), y=rad(d-b);
  const h=Math.sin(x/2)**2+Math.cos(rad(a))*Math.cos(rad(c))*Math.sin(y/2)**2;
  return 6371000*2*Math.atan2(Math.sqrt(h),Math.sqrt(1-h));
}
function active_(v){return v===true||['true','1','yes'].indexOf(String(v).trim().toLowerCase())>=0;}
function markAttendance_(r) {
  const lock=LockService.getScriptLock(); lock.waitLock(15000);
  try {
    const id=String(r.sessionId||''), nonce=String(r.nonce||''), roll=clean_(r.rollNumber,40,'roll number').toUpperCase();
    const lat=Number(r.latitude), lng=Number(r.longitude), acc=Number(r.accuracy);
    if(!id||!nonce) throw new Error('Invalid QR. Scan the latest code on the projector.');
    if(![lat,lng,acc].every(Number.isFinite)||lat < -90||lat > 90||lng < -180||lng > 180) throw new Error('Location data is invalid. Retry.');
    if(acc<=0||acc>MAX_ACCURACY_METRES) throw new Error('GPS accuracy is too low. Move to an open area and retry.');
    const sessions=objects_(sh_(TAB.SESSIONS)), session=sessions.find(x=>String(x.SessionId)===id), now=new Date();
    if(!session) throw new Error('Lecture session not found. Scan the current QR.');
    if(String(session.Status)!=='ACTIVE'||new Date(session.ExpiresAt).getTime()<now.getTime()) throw new Error('Attendance window is closed.');
    const currentAge=(now.getTime()-new Date(session.NonceUpdatedAt).getTime())/1000;
    const previousAge=session.PreviousNonceUpdatedAt ? (now.getTime()-new Date(session.PreviousNonceUpdatedAt).getTime())/1000 : Infinity;
    const validCurrent=nonce===String(session.CurrentNonce)&&currentAge<=CURRENT_NONCE_SECONDS;
    const validPrevious=nonce===String(session.PreviousNonce)&&previousAge<=PREVIOUS_NONCE_GRACE_SECONDS;
    if(!validCurrent&&!validPrevious) throw new Error('This QR has expired. Scan the latest code displayed by faculty.');
    const students=objects_(sh_(TAB.STUDENTS));
    const student=students.find(x=>String(x.RollNumber).trim().toUpperCase()===roll&&active_(x.Active));
    if(!student) throw new Error('Roll number not found or student inactive. Contact the department.');
    if(String(session.Batch).trim().toLowerCase()!=='all'&&String(student.Batch).trim().toLowerCase()!==String(session.Batch).trim().toLowerCase())
      throw new Error('This lecture QR is not assigned to your batch.');
    const attendance=sh_(TAB.ATTENDANCE), existing=objects_(attendance);
    if(existing.some(x=>String(x.SessionId)===id&&String(x.RollNumber).trim().toUpperCase()===roll))
      throw new Error('Attendance is already recorded for this lecture.');
    const college=getCollegeLocation_(), distance=haversine_(lat,lng,college.latitude,college.longitude), radius=Number(session.RadiusMetres);
    if(distance>radius) throw new Error('Outside the allowed '+radius+' m attendance area (reported distance: '+Math.round(distance)+' m).');
    attendance.appendRow([now,id,roll,String(student.StudentName),String(student.Batch),String(session.Subject),lat,lng,acc,distance,'GPS_ACCEPTED']);
    return {rollNumber:roll,studentName:String(student.StudentName),subject:String(session.Subject),time:Utilities.formatDate(now,Session.getScriptTimeZone(),'dd MMM yyyy, hh:mm:ss a')};
  } finally {lock.releaseLock();}
}
function getReport_() {
  const records=objects_(sh_(TAB.ATTENDANCE)), sessions=objects_(sh_(TAB.SESSIONS)), now=new Date();
  const today=Utilities.formatDate(now,Session.getScriptTimeZone(),'yyyy-MM-dd');
  const latest=records.slice(-300).reverse().map(x=>({
    time:Utilities.formatDate(new Date(x.Timestamp),Session.getScriptTimeZone(),'dd MMM, hh:mm a'),
    rollNumber:String(x.RollNumber),studentName:String(x.StudentName),batch:String(x.Batch),subject:String(x.Subject),
    distanceMetres:Math.round(Number(x.DistanceMetres)),accuracy:Number(x.AccuracyMetres),sessionId:String(x.SessionId)
  }));
  const todayCount=records.filter(x=>Utilities.formatDate(new Date(x.Timestamp),Session.getScriptTimeZone(),'yyyy-MM-dd')===today).length;
  const activeCount=sessions.filter(x=>String(x.Status)==='ACTIVE'&&new Date(x.ExpiresAt).getTime()>now.getTime()).length;
  return {records:latest,todayCount:todayCount,activeSessionCount:activeCount};
}
