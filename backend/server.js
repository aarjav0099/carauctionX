'use strict';
/**
 * CarAuction X - backend
 * Express + a JSON file database (data/db.json). No native modules, runs anywhere Node 18+ runs.
 */
const express = require('express');
const multer = require('multer');
const ExcelJS = require('exceljs');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const dns = require('dns');
try {
  dns.setServers(['8.8.8.8', '1.1.1.1']);
} catch (_) {}
const { MongoClient } = require('mongodb');
const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const KYC_DIR = path.join(DATA_DIR, 'private-kyc');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const FRONTEND_DIST = path.join(__dirname, '..', 'frontend', 'dist');
const S3_BUCKET = String(process.env.S3_BUCKET || '').trim();
const S3_PREFIX = String(process.env.S3_PREFIX || 'carauctionx/app').replace(/^\/+|\/+$/g, '');
const s3 = S3_BUCKET ? new S3Client({
  region: process.env.AWS_REGION || 'ap-southeast-2',
  ...(process.env.AWS_PROFILE ? { profile: process.env.AWS_PROFILE } : {}),
}) : null;
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(KYC_DIR, { recursive: true, mode: 0o700 });
const kycUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 2 },
  fileFilter: (req, file, cb) => (['application/pdf', 'image/jpeg', 'image/png'].includes(file.mimetype)
    ? cb(null, true) : cb(Object.assign(new Error('Identity documents must be PDF, JPG, or PNG files.'), { status: 400 }))),
});

/* ------------------------------------------------------------------ helpers */
const uid = () => crypto.randomBytes(6).toString('hex');
const iso = (ms) => new Date(ms).toISOString();
const DAY = 86400000;
const S = (v, max = 200) => String(v == null ? '' : v).trim().slice(0, max);
const N = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
const uniqueList = (arr, max = 200) => [...new Set((Array.isArray(arr) ? arr : []).map((x) => S(x, 80)).filter(Boolean))].slice(0, max);

function hashPw(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(pw, salt, 64).toString('hex');
}
function checkPw(pw, stored) {
  try {
    const [salt, h] = String(stored).split(':');
    const a = crypto.scryptSync(pw, salt, 64);
    const b = Buffer.from(h, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch { return false; }
}
function piiKey() {
  const value = String(process.env.PII_ENCRYPTION_KEY || '').trim();
  return /^[a-f0-9]{64}$/i.test(value) ? Buffer.from(value, 'hex') : null;
}
function encryptPII(value) {
  const key = piiKey();
  if (!key) throw Object.assign(new Error('Identity data encryption is not configured. Please contact support.'), { status: 503 });
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return `v1:${iv.toString('hex')}:${cipher.getAuthTag().toString('hex')}:${encrypted.toString('hex')}`;
}
function decryptPII(value) {
  const key = piiKey();
  if (!key) throw Object.assign(new Error('Identity data encryption is not configured. Please contact support.'), { status: 503 });
  const [version, iv, tag, encrypted] = String(value || '').split(':');
  if (version !== 'v1' || !iv || !tag || !encrypted) throw Object.assign(new Error('Identity details are unavailable.'), { status: 503 });
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'hex'));
    decipher.setAuthTag(Buffer.from(tag, 'hex'));
    return Buffer.concat([decipher.update(Buffer.from(encrypted, 'hex')), decipher.final()]).toString('utf8');
  } catch { throw Object.assign(new Error('Identity details could not be decrypted. Check the configured encryption key.'), { status: 503 }); }
}
function encryptBytes(value) {
  const key = piiKey();
  if (!key) throw Object.assign(new Error('Identity data encryption is not configured. Please contact support.'), { status: 503 });
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(value), cipher.final()]);
  return Buffer.concat([Buffer.from('KYC1'), iv, cipher.getAuthTag(), encrypted]);
}
function decryptBytes(value) {
  const key = piiKey();
  if (!key) throw Object.assign(new Error('Identity data encryption is not configured. Please contact support.'), { status: 503 });
  if (value.length < 32 || value.subarray(0, 4).toString() !== 'KYC1') throw Object.assign(new Error('Identity document is unavailable.'), { status: 503 });
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, value.subarray(4, 16));
    decipher.setAuthTag(value.subarray(16, 32));
    return Buffer.concat([decipher.update(value.subarray(32)), decipher.final()]);
  } catch { throw Object.assign(new Error('Identity document could not be decrypted. Check the configured encryption key.'), { status: 503 }); }
}
function detectKycDocument(buffer) {
  if (buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return { mime: 'image/jpeg', ext: '.jpg' };
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: 'image/png', ext: '.png' };
  if (buffer.subarray(0, 5).toString() === '%PDF-') return { mime: 'application/pdf', ext: '.pdf' };
  return null;
}
async function saveKycDocument(userId, kind, file) {
  const detected = detectKycDocument(file.buffer);
  if (!detected) throw Object.assign(new Error('Upload a valid PDF, JPG, or PNG document.'), { status: 400 });
  const fileName = `${crypto.randomBytes(16).toString('hex')}.enc`;
  const encrypted = encryptBytes(file.buffer);
  if (s3) {
    await s3.send(new PutObjectCommand({ Bucket: S3_BUCKET, Key: `${S3_PREFIX}/private-kyc/${fileName}`, Body: encrypted, ContentType: 'application/octet-stream', ServerSideEncryption: 'AES256' }));
    return { fileName, storage: 's3', mime: detected.mime, originalName: `${kind}${detected.ext}` };
  }
  fs.writeFileSync(path.join(KYC_DIR, fileName), encrypted, { flag: 'wx', mode: 0o600 });
  return { fileName, mime: detected.mime, originalName: `${kind}${detected.ext}` };
}
async function readKycDocument(document) {
  if (!document || !/^[a-f0-9-]+\.enc$/i.test(document.fileName || '')) throw Object.assign(new Error('Identity document is unavailable.'), { status: 404 });
  if (document.storage === 's3') {
    if (!s3) throw Object.assign(new Error('Private S3 storage is not configured on this server.'), { status: 503 });
    const result = await s3.send(new GetObjectCommand({ Bucket: S3_BUCKET, Key: `${S3_PREFIX}/private-kyc/${document.fileName}` }));
    return decryptBytes(Buffer.from(await result.Body.transformToByteArray()));
  }
  return decryptBytes(fs.readFileSync(path.join(KYC_DIR, path.basename(document.fileName))));
}
function removeKycDocument(document) {
  if (!document || !document.fileName) return;
  if (document.storage === 's3' && s3) {
    s3.send(new DeleteObjectCommand({ Bucket: S3_BUCKET, Key: `${S3_PREFIX}/private-kyc/${document.fileName}` })).catch((err) => console.error('Could not remove replaced identity file from S3:', err.name));
  } else fs.unlink(path.join(KYC_DIR, path.basename(document.fileName)), () => {});
}
const maskAadhaar = (last4) => last4 ? `XXXX XXXX ${last4}` : '';
const maskPan = (masked) => masked || '';

/* ----------------------------------------------------------------- database */
const INDIA = ['Andaman and Nicobar Islands', 'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chandigarh', 'Chhattisgarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Delhi', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jammu and Kashmir', 'Jharkhand', 'Karnataka', 'Kerala', 'Ladakh', 'Lakshadweep', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Puducherry', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal'];

const defaultSettings = () => ({
  siteName: 'CarAuction X',
  advisoryEnabled: true,
  advisory: 'Pay deposits and auction registration fees only to the designated official corporate accounts, never to any personal account.',
  biddingEnabled: true,
  requireApproval: true,
  antiSnipeMinutes: 5,
  defaultLayout: 'table',
  showMyWins: true,
  requiredDepositAmount: 5000,
  limitReissueFee: 0,
  terms: '',
  privacy: '',
});

let db;
let mongo;
let state;
let saveQueue = Promise.resolve();
function save() {
  if (state) {
    const snapshot = JSON.stringify(db);
    saveQueue = saveQueue.then(() => state.replaceOne({ _id: 'main' }, { _id: 'main', data: JSON.parse(snapshot) }, { upsert: true }));
    return;
  }
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
}

function seed() {
  const t = Date.now();
  const bank = { id: uid(), name: 'Partner Bank', type: 'Banks', verified: true };
  const ins = { id: uid(), name: 'Partner Insurance', type: 'Insurance', verified: true };
  const e1 = { id: uid(), title: '[Partner Bank] Repossessed Cars Auction', sellerId: bank.id, categories: ['Cars'], location: 'Chhattisgarh', start: iso(t - 60000), end: iso(t + 30 * DAY), paused: false, published: true, description: 'Repossessed passenger cars from Partner Bank. Vehicles are sold as-is, where-is. Inspection details are shown on each vehicle page.', createdAt: iso(t) };
  const e2 = { id: uid(), title: '[Partner Bank] Two-wheeler Auction', sellerId: bank.id, categories: ['Two-wheelers'], location: 'Karnataka', start: iso(t - 60000), end: iso(t + 30 * DAY), paused: false, published: true, description: 'Repossessed two-wheelers from Partner Bank.', createdAt: iso(t) };
  const e3 = { id: uid(), title: '[Partner Insurance] Commercial Vehicles Auction', sellerId: ins.id, categories: ['Commercial'], location: 'Uttar Pradesh', start: iso(t + 3 * DAY), end: iso(t + 33 * DAY), paused: false, published: true, description: 'Salvage and recovered commercial vehicles from Partner Insurance.', createdAt: iso(t) };
  const v1 = { id: uid(), eventId: e1.id, title: '2019 Maruti Suzuki Swift VDI', make: 'Maruti Suzuki', model: 'Swift VDI', year: 2019, category: 'Cars', fuel: 'Diesel', transmission: 'Manual', km: 62000, color: 'White', registration: '', owners: 1, location: 'Raipur, Chhattisgarh', description: 'Sample vehicle. Delete or edit it from Admin > Vehicles.', images: [], startPrice: 285000, reservePrice: 320000, increment: 2000, status: 'active', outcome: null, winnerId: null, finalPrice: null, createdAt: iso(t) };
  const v2 = { id: uid(), eventId: e2.id, title: '2021 Royal Enfield Classic 350', make: 'Royal Enfield', model: 'Classic 350', year: 2021, category: 'Two-wheelers', fuel: 'Petrol', transmission: 'Manual', km: 18500, color: 'Black', registration: '', owners: 1, location: 'Bengaluru, Karnataka', description: 'Sample vehicle. Delete or edit it from Admin > Vehicles.', images: [], startPrice: 95000, reservePrice: 110000, increment: 1000, status: 'active', outcome: null, winnerId: null, finalPrice: null, createdAt: iso(t) };
  return {
    secret: crypto.randomBytes(32).toString('hex'),
    settings: defaultSettings(),
    lists: { categories: ['Cars', 'SUVs', 'Two-wheelers', 'Commercial', 'Tractors', 'Others'], locations: INDIA.slice(), sellerTypes: ['Banks', 'Insurance', 'Exchange'] },
    sellers: [bank, ins], events: [e1, e2, e3], vehicles: [v1, v2], bids: [], users: [],
  };
}

function load() {
  if (fs.existsSync(DB_FILE)) {
    db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    db.settings = { ...defaultSettings(), ...(db.settings || {}) };
    db.settings.siteName = 'CarAuction X';
  } else {
    db = seed();
  }
  if (process.env.SESSION_SECRET) db.secret = process.env.SESSION_SECRET;
  db.adminActivity = Array.isArray(db.adminActivity) ? db.adminActivity : [];
  normalizeUserBalances();
  normalizeMissingStartingPrices();
  save();
}

function normalizeUserBalances() {
  for (const user of db.users || []) {
    if (user.role === 'admin') continue;
    if (!Number.isFinite(user.availableLimit)) user.availableLimit = 0;
    if (!Number.isFinite(user.depositBalance)) user.depositBalance = 0;
    if (!Array.isArray(user.depositHistory)) user.depositHistory = [];
  }
}

function normalizeMissingStartingPrices() {
  for (const vehicle of db.vehicles || []) {
    if ((!Number.isFinite(vehicle.startPrice) || vehicle.startPrice <= 0) && Number.isFinite(vehicle.reservePrice) && vehicle.reservePrice > 0) {
      vehicle.startPrice = vehicle.reservePrice;
    }
  }
}

async function connectDatabase() {
  if (!process.env.MONGODB_URI) { load(); return; }
  mongo = new MongoClient(process.env.MONGODB_URI);
  await mongo.connect();
  state = mongo.db(process.env.MONGODB_DB || 'ks_autobid').collection('app_state');
  const stored = await state.findOne({ _id: 'main' });
  if (stored) {
    db = stored.data;
    db.settings = { ...defaultSettings(), ...(db.settings || {}) };
    db.settings.siteName = 'CarAuction X';
    db.adminActivity = Array.isArray(db.adminActivity) ? db.adminActivity : [];
    normalizeUserBalances();
    normalizeMissingStartingPrices();
    await save();
  } else {
    load();
    await saveQueue;
  }
}

function ensureAdmin() {
  const email = S(process.env.ADMIN_EMAIL || 'admin@ksautobid.local', 120).toLowerCase();
  const admin = db.users.find((u) => u.role === 'admin');
  if (!admin) {
    const pw = process.env.ADMIN_PASSWORD || crypto.randomBytes(5).toString('hex');
    db.users.push({ id: uid(), name: 'Admin', email, phone: '', role: 'admin', approved: true, blocked: false, pass: hashPw(pw), createdAt: iso(Date.now()) });
    save();
    console.log('\n  First run: admin account created');
    console.log('  Email:    ' + email);
    console.log('  Password: ' + pw + '   (change it in Admin > Settings)\n');
  } else if (process.env.ADMIN_PASSWORD) {
    admin.pass = hashPw(process.env.ADMIN_PASSWORD);
    if (process.env.ADMIN_EMAIL) admin.email = email;
    save();
    console.log('  Admin password reset from ADMIN_PASSWORD (' + admin.email + ')');
  }
}

/* ---------------------------------------------------------- auction logic */
function eventStatus(e, now = Date.now()) {
  if (now >= Date.parse(e.end)) return 'closed';
  if (now < Date.parse(e.start)) return 'upcoming';
  if (e.paused) return 'paused';
  return 'live';
}
function topBid(vehicleId) {
  let t = null;
  for (const b of db.bids) if (b.vehicleId === vehicleId && (!t || b.amount > t.amount)) t = b;
  return t;
}
function clearOutcomes(eventId) {
  for (const v of db.vehicles) if (v.eventId === eventId) {
    if (v.limitSettlement) {
      const priorWinner = db.users.find((user) => user.id === v.limitSettlement.userId && user.role !== 'admin');
      if (priorWinner) priorWinner.availableLimit = (Number.isFinite(priorWinner.availableLimit) ? priorWinner.availableLimit : 0) + v.limitSettlement.amount;
      delete v.limitSettlement;
    }
    v.outcome = null; v.winnerId = null; v.finalPrice = null;
  }
}
function finalize() {
  let changed = false;
  const t = Date.now();
  for (const v of db.vehicles) {
    if (v.outcome || v.status !== 'active') continue;
    const e = db.events.find((x) => x.id === v.eventId);
    if (!e || eventStatus(e, t) !== 'closed') continue;
    const top = topBid(v.id);
    if (!top) v.outcome = 'no_bids';
    else if (top.amount >= v.reservePrice) {
      v.outcome = 'won'; v.winnerId = top.userId; v.finalPrice = top.amount;
      const winner = db.users.find((user) => user.id === top.userId && user.role !== 'admin');
      if (winner) {
        if (!Number.isFinite(winner.availableLimit)) winner.availableLimit = 0;
        winner.availableLimit -= top.amount;
        v.limitSettlement = { userId: winner.id, amount: top.amount };
      }
    }
    else v.outcome = 'reserve_not_met';
    changed = true;
  }
  if (changed) save();
}

/* ----------------------------------------------------------- public shapes */
function subscriptionStatus(u) {
  if (!u.subscriptionStart || !u.subscriptionEnd) return 'none';
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const today = `${parts.find((p) => p.type === 'year').value}-${parts.find((p) => p.type === 'month').value}-${parts.find((p) => p.type === 'day').value}`;
  return today < u.subscriptionStart ? 'upcoming' : today > u.subscriptionEnd ? 'expired' : 'active';
}
const pubUser = (u) => ({
  id: u.id, name: u.name, email: u.email, phone: u.phone, role: u.role, approved: u.approved,
  profileComplete: !!(u.aadhaarEncrypted && u.panEncrypted && u.aadhaarDocument && u.panDocument),
  identityWaivedByAdmin: !!u.identityWaivedByAdmin,
  subscriptionStatus: subscriptionStatus(u),
});
const pubSeller = (s) => s ? { id: s.id, name: s.name, type: s.type, verified: !!s.verified } : { id: '', name: 'Seller', type: '', verified: false };

function pubEvent(e) {
  const s = db.sellers.find((x) => x.id === e.sellerId);
  const vs = db.vehicles.filter((v) => v.eventId === e.id && v.status !== 'withdrawn');
  const categories = [...new Set([...(e.categories || []), ...vs.map((v) => v.category).filter(Boolean)])];
  return {
    id: e.id, title: e.title, seller: pubSeller(s), categories,
    tags: [s && s.type, ...categories].filter(Boolean),
    location: e.location, start: e.start, end: e.end, status: eventStatus(e),
    vehicleCount: vs.length, description: e.description || '',
  };
}

function canSeeEvent(e, user) {
  return !user || user.role === 'admin' || !(e.excludedUserIds || []).includes(user.id);
}

function pubVehicle(v, userId, isAdmin = false) {
  const event = db.events.find((e) => e.id === v.eventId);
  const resultsPrivate = !isAdmin && event && eventStatus(event) === 'closed';
  const top = topBid(v.id);
  const count = db.bids.filter((b) => b.vehicleId === v.id).length;
  return {
    id: v.id, eventId: v.eventId, title: v.title, make: v.make, model: v.model, year: v.year,
    category: v.category, fuel: v.fuel, transmission: v.transmission, km: v.km, color: v.color,
    registration: v.registration, registrationDate: v.registrationDate || '', chassisNumber: v.chassisNumber || '', engineNumber: v.engineNumber || '',
    keyStatus: v.keyStatus || '', rcStatus: v.rcStatus || '', challan: v.challan || '', kitStatus: v.kitStatus || '',
    owners: v.owners, location: v.location, description: v.description,
    images: v.images || [], startPrice: v.startPrice, increment: v.increment, status: v.status,
    currentBid: resultsPrivate ? null : top ? top.amount : null, bidCount: resultsPrivate ? 0 : count,
    minNextBid: top && !resultsPrivate ? top.amount + v.increment : v.startPrice,
    hasReserve: !resultsPrivate && v.reservePrice > 0, reserveMet: !resultsPrivate && top ? top.amount >= v.reservePrice : false,
    leading: !!(!resultsPrivate && userId && top && top.userId === userId),
  };
}

/* -------------------------------------------------------------- sessions */
function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return body + '.' + crypto.createHmac('sha256', db.secret).update(body).digest('base64url');
}
function verify(tok) {
  if (!tok || tok.indexOf('.') < 0) return null;
  const [body, sig] = tok.split('.');
  const exp = crypto.createHmac('sha256', db.secret).update(body).digest('base64url');
  const a = Buffer.from(sig || ''), b = Buffer.from(exp);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try { const p = JSON.parse(Buffer.from(body, 'base64url').toString()); return p.exp > Date.now() ? p : null; } catch { return null; }
}
function cookies(req) {
  const o = {};
  (req.headers.cookie || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) { try { o[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); } catch { /* ignore */ } }
  });
  return o;
}
function setSession(res, user) {
  const tok = sign({ uid: user.id, exp: Date.now() + 7 * DAY });
  res.setHeader('Set-Cookie', `ksab=${encodeURIComponent(tok)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${7 * 86400}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
}

const hits = new Map();
function tooMany(key, max, windowMs) {
  const t = Date.now();
  const arr = (hits.get(key) || []).filter((x) => t - x < windowMs);
  arr.push(t);
  hits.set(key, arr);
  return arr.length > max;
}

/* ---------------------------------------------------------------- app */
const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  const json = res.json;
  res.json = function (body) {
    return saveQueue.then(() => json.call(this, body), next);
  };
  next();
});
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  next();
});
app.use(express.json({ limit: '2mb' }));
app.get('/health', (req, res) => res.status(200).type('text/plain').send('ok'));
app.use((req, res, next) => {
  const p = verify(cookies(req).ksab);
  req.user = p ? db.users.find((u) => u.id === p.uid && !u.blocked) || null : null;
  next();
});
const needUser = (req, res, next) => (req.user ? next() : bad(res, 'Please log in first.', 401));
const needAdmin = (req, res, next) => (req.user && req.user.role === 'admin' ? next() : bad(res, 'Admin access required.', 403));
const needIdentityEncryption = (req, res, next) => (piiKey()
  ? next()
  : bad(res, 'Secure identity uploads are not configured on this website. The site administrator must set PII_ENCRYPTION_KEY on the server and restart it.', 503));

/* ----- auth */
app.post('/api/auth/signup', (req, res) => {
  if (tooMany(req.ip + ':auth', 30, 10 * 60000)) return bad(res, 'Too many attempts. Please try again in a few minutes.', 429);
  const name = S(req.body.name, 80), email = S(req.body.email, 120).toLowerCase(), phone = S(req.body.phone, 20), pw = String(req.body.password || '');
  if (!name) return bad(res, 'Enter your full name.');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return bad(res, 'Enter a valid email address.');
  if (phone.replace(/\D/g, '').length < 10) return bad(res, 'Enter a valid 10-digit mobile number.');
  if (pw.length < 8) return bad(res, 'Password must be at least 8 characters.');
  if (db.users.some((u) => u.email === email)) return bad(res, 'An account with this email already exists. Try logging in.');
  const user = { id: uid(), name, email, phone, role: 'user', approved: false, blocked: false, aadhaarEncrypted: '', aadhaarLast4: '', panEncrypted: '', panMasked: '', subscriptionStart: '', subscriptionEnd: '', availableLimit: 0, depositBalance: 0, depositHistory: [], pass: hashPw(pw), createdAt: iso(Date.now()) };
  db.users.push(user); save();
  setSession(res, user);
  res.json({ user: pubUser(user) });
});
app.post('/api/auth/login', (req, res) => {
  if (tooMany(req.ip + ':auth', 30, 10 * 60000)) return bad(res, 'Too many attempts. Please try again in a few minutes.', 429);
  const email = S(req.body.email, 120).toLowerCase();
  const user = db.users.find((u) => u.email === email);
  if (!user || !checkPw(String(req.body.password || ''), user.pass)) return bad(res, 'Email or password is incorrect.', 401);
  if (user.blocked) return bad(res, 'This account has been blocked. Contact support.', 403);
  setSession(res, user);
  res.json({ user: pubUser(user) });
});
app.post('/api/auth/logout', (req, res) => {
  res.setHeader('Set-Cookie', 'ksab=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
  res.json({ ok: true });
});
app.post('/api/auth/change-password', needUser, (req, res) => {
  const next = String(req.body.next || '');
  if (!checkPw(String(req.body.current || ''), req.user.pass)) return bad(res, 'Current password is incorrect.');
  if (next.length < 8) return bad(res, 'New password must be at least 8 characters.');
  req.user.pass = hashPw(next); save();
  res.json({ ok: true });
});
app.get('/api/me', (req, res) => res.json({ user: req.user ? pubUser(req.user) : null }));
app.get('/api/me/profile', needUser, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const u = req.user;
  res.json({ profile: {
    name: u.name, email: u.email, phone: u.phone,
    aadhaarMasked: maskAadhaar(u.aadhaarLast4), panMasked: maskPan(u.panMasked),
    hasIdentityDetails: !!(u.aadhaarEncrypted && u.panEncrypted),
    hasAadhaarDocument: !!u.aadhaarDocument, hasPanDocument: !!u.panDocument,
    identityWaivedByAdmin: !!u.identityWaivedByAdmin,
    subscriptionStart: u.subscriptionStart || '', subscriptionEnd: u.subscriptionEnd || '',
    subscriptionStatus: subscriptionStatus(u), approved: !!u.approved,
    availableLimit: Number.isFinite(u.availableLimit) ? u.availableLimit : 0,
    depositBalance: Number.isFinite(u.depositBalance) ? u.depositBalance : 0,
    requiredDepositAmount: db.settings.requiredDepositAmount,
    limitReissueFee: db.settings.limitReissueFee,
  } });
});
app.put('/api/me/profile', needUser, (req, res) => {
  const name = S(req.body.name, 80);
  const email = S(req.body.email, 120).toLowerCase();
  const phone = S(req.body.phone, 20);
  if (!name) return bad(res, 'Enter your full name.');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return bad(res, 'Enter a valid email address.');
  if (phone.replace(/\D/g, '').length < 10) return bad(res, 'Enter a valid 10-digit mobile number.');
  if (db.users.some((u) => u.id !== req.user.id && u.email === email)) return bad(res, 'An account with this email already exists.');
  req.user.name = name;
  req.user.email = email;
  req.user.phone = phone;
  save();
  res.json({ user: pubUser(req.user) });
});
app.get('/api/me/profile/identifiers', needUser, (req, res, next) => {
  try {
    if (!req.user.aadhaarEncrypted || !req.user.panEncrypted) return bad(res, 'Add your identity details first.', 404);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ aadhaar: decryptPII(req.user.aadhaarEncrypted), pan: decryptPII(req.user.panEncrypted) });
  } catch (err) { next(err); }
});
app.get('/api/me/profile/documents/:kind', needUser, async (req, res, next) => {
  const document = req.params.kind === 'aadhaar' ? req.user.aadhaarDocument : req.params.kind === 'pan' ? req.user.panDocument : null;
  if (!document) return bad(res, 'Identity document not found.', 404);
  try {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', 'inline');
    res.type(document.mime);
    return res.send(await readKycDocument(document));
  } catch (err) { next(err); }
});
app.put('/api/me/profile/identifiers', needUser, needIdentityEncryption, kycUpload.fields([{ name: 'aadhaarDocument', maxCount: 1 }, { name: 'panDocument', maxCount: 1 }]), async (req, res, next) => {
  const aadhaar = S(req.body.aadhaar, 24).replace(/[\s-]/g, '');
  const pan = S(req.body.pan, 20).toUpperCase().replace(/\s/g, '');
  if (!/^[2-9]\d{11}$/.test(aadhaar)) return bad(res, 'Enter a valid 12-digit Aadhaar number.');
  if (!/^[A-Z]{5}\d{4}[A-Z]$/.test(pan)) return bad(res, 'Enter a valid 10-character PAN number.');
  if (req.body.identityConsent !== 'on') return bad(res, 'Please confirm how your identity details will be used.');
  const incoming = req.files || {};
  if ((!req.user.aadhaarDocument && !incoming.aadhaarDocument) || (!req.user.panDocument && !incoming.panDocument)) return bad(res, 'Upload both your Aadhaar and PAN documents.');
  const oldDocuments = [req.user.aadhaarDocument, req.user.panDocument];
  const createdFiles = [];
  try {
    const aadhaarDocument = incoming.aadhaarDocument ? await saveKycDocument(req.user.id, 'aadhaar', incoming.aadhaarDocument[0]) : req.user.aadhaarDocument;
    if (incoming.aadhaarDocument) createdFiles.push(aadhaarDocument);
    const panDocument = incoming.panDocument ? await saveKycDocument(req.user.id, 'pan', incoming.panDocument[0]) : req.user.panDocument;
    if (incoming.panDocument) createdFiles.push(panDocument);
    req.user.aadhaarEncrypted = encryptPII(aadhaar);
    req.user.aadhaarLast4 = aadhaar.slice(-4);
    req.user.panEncrypted = encryptPII(pan);
    req.user.panMasked = `${pan.slice(0, 2)}*****${pan.slice(-3)}`;
    req.user.aadhaarDocument = aadhaarDocument;
    req.user.panDocument = panDocument;
    req.user.identityWaivedByAdmin = false;
    req.user.identityVerifiedByAdmin = false;
    req.user.identityVerifiedAt = '';
    req.user.identityVerifiedBy = '';
    req.user.approved = false;
    req.user.identityUpdatedAt = iso(Date.now());
    req.user.identityConsentAt = req.user.identityConsentAt || iso(Date.now());
    save();
    if (state) await saveQueue;
    if (incoming.aadhaarDocument) removeKycDocument(oldDocuments[0]);
    if (incoming.panDocument) removeKycDocument(oldDocuments[1]);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, profileComplete: true, subscriptionStatus: subscriptionStatus(req.user), aadhaarMasked: maskAadhaar(req.user.aadhaarLast4), panMasked: req.user.panMasked });
  } catch (err) {
    createdFiles.forEach(removeKycDocument);
    return next(err);
  }
});
app.put('/api/me/profile/edit', needUser, needIdentityEncryption, kycUpload.fields([{ name: 'aadhaarDocument', maxCount: 1 }, { name: 'panDocument', maxCount: 1 }]), async (req, res, next) => {
  const name = S(req.body.name, 80), email = S(req.body.email, 120).toLowerCase(), phone = S(req.body.phone, 20);
  const aadhaar = S(req.body.aadhaar, 24).replace(/[\s-]/g, '');
  const pan = S(req.body.pan, 20).toUpperCase().replace(/\s/g, '');
  if (!name) return bad(res, 'Enter your full name.');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return bad(res, 'Enter a valid email address.');
  if (phone.replace(/\D/g, '').length < 10) return bad(res, 'Enter a valid 10-digit mobile number.');
  if (db.users.some((u) => u.id !== req.user.id && u.email === email)) return bad(res, 'An account with this email already exists.');
  if (!/^[2-9]\d{11}$/.test(aadhaar)) return bad(res, 'Enter a valid 12-digit Aadhaar number.');
  if (!/^[A-Z]{5}\d{4}[A-Z]$/.test(pan)) return bad(res, 'Enter a valid 10-character PAN number.');
  if (req.body.identityConsent !== 'on') return bad(res, 'Please confirm how your identity details will be used.');
  const incoming = req.files || {};
  if ((!req.user.aadhaarDocument && !incoming.aadhaarDocument) || (!req.user.panDocument && !incoming.panDocument)) return bad(res, 'Upload both your Aadhaar and PAN documents.');
  const oldDocuments = [req.user.aadhaarDocument, req.user.panDocument];
  const createdFiles = [];
  try {
    const aadhaarChanged = !req.user.aadhaarEncrypted || decryptPII(req.user.aadhaarEncrypted) !== aadhaar;
    const panChanged = !req.user.panEncrypted || decryptPII(req.user.panEncrypted) !== pan;
    const identityChanged = aadhaarChanged || panChanged || !!incoming.aadhaarDocument || !!incoming.panDocument;
    const aadhaarDocument = incoming.aadhaarDocument ? await saveKycDocument(req.user.id, 'aadhaar', incoming.aadhaarDocument[0]) : oldDocuments[0];
    if (incoming.aadhaarDocument) createdFiles.push(aadhaarDocument);
    const panDocument = incoming.panDocument ? await saveKycDocument(req.user.id, 'pan', incoming.panDocument[0]) : oldDocuments[1];
    if (incoming.panDocument) createdFiles.push(panDocument);
    req.user.name = name;
    req.user.email = email;
    req.user.phone = phone;
    req.user.aadhaarEncrypted = encryptPII(aadhaar);
    req.user.aadhaarLast4 = aadhaar.slice(-4);
    req.user.panEncrypted = encryptPII(pan);
    req.user.panMasked = `${pan.slice(0, 2)}*****${pan.slice(-3)}`;
    req.user.aadhaarDocument = aadhaarDocument;
    req.user.panDocument = panDocument;
    req.user.identityConsentAt = req.user.identityConsentAt || iso(Date.now());
    if (identityChanged) {
      req.user.identityWaivedByAdmin = false;
      req.user.identityVerifiedByAdmin = false;
      req.user.identityVerifiedAt = '';
      req.user.identityVerifiedBy = '';
      req.user.approved = false;
      req.user.identityUpdatedAt = iso(Date.now());
    }
    save();
    if (state) await saveQueue;
    if (incoming.aadhaarDocument) removeKycDocument(oldDocuments[0]);
    if (incoming.panDocument) removeKycDocument(oldDocuments[1]);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, user: pubUser(req.user) });
  } catch (err) {
    createdFiles.forEach(removeKycDocument);
    return next(err);
  }
});

/* ----- public data */
app.get('/api/config', (req, res) => {
  const s = db.settings;
  res.json({
    siteName: s.siteName, advisory: s.advisoryEnabled ? s.advisory : '', biddingEnabled: s.biddingEnabled,
    defaultLayout: s.defaultLayout, showMyWins: s.showMyWins, terms: s.terms, privacy: s.privacy,
  });
});
app.get('/api/events', (req, res) => {
  const isAdmin = req.user?.role === 'admin';
  res.json({ events: db.events.filter((e) => (isAdmin || e.published !== false) && canSeeEvent(e, req.user)).map(pubEvent) });
});
app.get('/api/events/:id', (req, res) => {
  const isAdmin = req.user?.role === 'admin';
  const e = db.events.find((x) => x.id === req.params.id && (isAdmin || x.published !== false) && canSeeEvent(x, req.user));
  if (!e) return bad(res, 'Event not found.', 404);
  const vehicles = db.vehicles.filter((v) => v.eventId === e.id && (isAdmin || v.status !== 'withdrawn')).map((v) => pubVehicle(v, req.user && req.user.id, isAdmin));
  res.json({ event: pubEvent(e), vehicles });
});
app.get('/api/vehicles/:id', (req, res) => {
  const isAdmin = req.user?.role === 'admin';
  const v = db.vehicles.find((x) => x.id === req.params.id);
  const e = v && db.events.find((x) => x.id === v.eventId);
  const ended = e && eventStatus(e) === 'closed';
  const ownBids = req.user ? db.bids.filter((b) => b.vehicleId === req.params.id && b.userId === req.user.id) : [];
  const archivedBidderAccess = ended && ownBids.length > 0;
  if (!v || !e || !canSeeEvent(e, req.user) || (!isAdmin && e.published === false && !archivedBidderAccess) || (!isAdmin && v.status === 'withdrawn' && !archivedBidderAccess)) return bad(res, 'Vehicle not found.', 404);
  const uidv = req.user && req.user.id;
  const resultsPrivate = ended && !isAdmin;
  const bids = (!isAdmin ? [] : db.bids.filter((b) => b.vehicleId === v.id).sort((a, b) => b.amount - a.amount).slice(0, 20))
    .map((b) => ({ amount: b.amount, at: b.at, mine: !!(uidv && b.userId === uidv) }));
  const myBid = ownBids.length ? ownBids.slice().sort((a, b) => b.amount - a.amount || Date.parse(b.at) - Date.parse(a.at))[0] : null;
  res.json({ vehicle: pubVehicle(v, uidv, isAdmin), event: pubEvent(e), bids, myBid: myBid ? { amount: myBid.amount, at: myBid.at } : null });
});

app.post('/api/vehicles/:id/bid', needUser, (req, res) => {
  const s = db.settings;
  const isAdmin = req.user.role === 'admin';
  if (!s.biddingEnabled) return bad(res, 'Bidding is switched off for now.');
  if (!isAdmin) {
    if (!req.user.approved) return bad(res, 'Your account is waiting for approval before you can bid.', 403);
    if (!(req.user.aadhaarEncrypted && req.user.panEncrypted && req.user.aadhaarDocument && req.user.panDocument) && !req.user.identityWaivedByAdmin) return bad(res, 'Upload your Aadhaar and PAN details and documents, or wait for an admin to approve an exception.', 403);
    const subscription = subscriptionStatus(req.user);
    if (subscription !== 'active') {
      const message = subscription === 'upcoming' ? `Your subscription starts on ${req.user.subscriptionStart}.`
        : subscription === 'expired' ? `Your subscription expired on ${req.user.subscriptionEnd}.`
          : 'An active subscription period must be assigned by an admin before you can bid.';
      return bad(res, message, 403);
    }
    const requiredDeposit = Number(db.settings.requiredDepositAmount) || 0;
    if ((Number(req.user.depositBalance) || 0) < requiredDeposit) return bad(res, `A security deposit of ₹${requiredDeposit.toLocaleString('en-IN')} must be received and recorded by an admin before you can bid.`, 403);
    if (!Number.isFinite(req.user.availableLimit) || req.user.availableLimit <= 0) return bad(res, 'Your available bid limit is exhausted. Contact CarAuction X to reissue your limit before bidding.', 403);
  }
  const v = db.vehicles.find((x) => x.id === req.params.id);
  const e = v && db.events.find((x) => x.id === v.eventId && (isAdmin || x.published !== false));
  if (!v || !e || !canSeeEvent(e, req.user) || v.status !== 'active') return bad(res, 'This vehicle is not open for bidding.', 404);
  const st = eventStatus(e);
  if (st === 'upcoming') return bad(res, 'Bidding has not started yet.');
  if (st === 'paused') return bad(res, 'Bidding is paused by the organiser.');
  if (st === 'closed') return bad(res, 'This auction has ended.');
  if (v.startPrice <= 0) return bad(res, 'Bidding is unavailable until the admin sets this vehicle’s starting price.');
  const amount = Math.round(N(req.body.amount, NaN));
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e10) return bad(res, 'Enter a valid bid amount.');
  const top = topBid(v.id);
  const min = top ? top.amount + v.increment : v.startPrice;
  if (amount < min) return bad(res, `Your bid must be at least ₹${min.toLocaleString('en-IN')}.`);
  db.bids.push({ id: uid(), vehicleId: v.id, userId: req.user.id, amount, at: iso(Date.now()) });
  const mins = s.antiSnipeMinutes;
  if (mins > 0 && Date.parse(e.end) - Date.now() < mins * 60000) e.end = iso(Date.now() + mins * 60000);
  save();
  res.json({ vehicle: pubVehicle(v, req.user.id, isAdmin), event: pubEvent(e) });
});

app.get('/api/me/activity', needUser, (req, res) => {
  const best = {};
  for (const b of db.bids) if (b.userId === req.user.id && (!best[b.vehicleId] || b.amount > best[b.vehicleId].amount)) best[b.vehicleId] = b;
  const items = [];
  for (const [vid, b] of Object.entries(best)) {
    const v = db.vehicles.find((x) => x.id === vid);
    if (!v) continue;
    const e = db.events.find((x) => x.id === v.eventId);
    if (e && !canSeeEvent(e, req.user)) continue;
    const pv = pubVehicle(v, req.user.id);
    let state;
    if (v.outcome === 'won') state = v.winnerId === req.user.id ? 'won' : 'lost';
    else if (v.outcome) state = 'closed';
    else state = pv.leading ? 'leading' : 'outbid';
    items.push({ vehicle: pv, event: e ? { id: e.id, title: e.title, status: eventStatus(e) } : null, myBid: b.amount, at: b.at, state });
  }
  items.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  res.json({ wins: items.filter((i) => i.state === 'won'), bids: items });
});

/* ------------------------------------------------------------------ admin */
const admin = express.Router();
admin.use(needAdmin);
admin.use((req, res, next) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  res.on('finish', () => {
    if (res.statusCode < 200 || res.statusCode >= 300) return;
    const clean = (value, depth = 0) => {
      if (depth > 3 || value == null || typeof value === 'boolean' || typeof value === 'number') return value;
      if (typeof value === 'string') return value.slice(0, 1200);
      if (Array.isArray(value)) return value.slice(0, 25).map((item) => clean(item, depth + 1));
      if (typeof value === 'object') return Object.fromEntries(Object.entries(value)
        .filter(([key]) => !/(pass(word)?|secret|token|authorization)/i.test(key))
        .slice(0, 40).map(([key, item]) => [key, clean(item, depth + 1)]));
      return undefined;
    };
    const entry = {
      id: uid(), at: iso(Date.now()), adminId: req.user.id, adminName: req.user.name, adminEmail: req.user.email,
      method: req.method, path: req.originalUrl.split('?')[0], changes: clean(req.body || {}), status: res.statusCode,
    };
    db.adminActivity.push(entry);
    if (db.adminActivity.length > 2000) db.adminActivity.splice(0, db.adminActivity.length - 2000);
    save();
  });
  next();
});
app.use('/api/admin', admin);

const adminEvent = (e) => {
  const s = db.sellers.find((x) => x.id === e.sellerId);
  return { ...e, status: eventStatus(e), sellerName: s ? s.name : '', vehicleCount: db.vehicles.filter((v) => v.eventId === e.id).length };
};
const adminVehicle = (v) => {
  const e = db.events.find((x) => x.id === v.eventId);
  const top = topBid(v.id);
  return { ...v, eventTitle: e ? e.title : '', currentBid: top ? top.amount : null, bidCount: db.bids.filter((b) => b.vehicleId === v.id).length };
};
function auctionResult(v) {
  const ranked = db.bids.filter((b) => b.vehicleId === v.id)
    .sort((a, b) => b.amount - a.amount || Date.parse(a.at) - Date.parse(b.at));
  const top = ranked[0] || null;
  let outcome = v.outcome;
  if (!outcome) outcome = v.status === 'withdrawn' ? 'withdrawn' : !top ? 'no_bids' : top.amount >= v.reservePrice ? 'won' : 'reserve_not_met';
  const winner = outcome === 'won' ? (db.users.find((u) => u.id === v.winnerId) || (top && db.users.find((u) => u.id === top.userId))) : null;
  const bids = ranked.slice().sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).map((b) => {
    const u = db.users.find((x) => x.id === b.userId);
    return { id: b.id, amount: b.amount, at: b.at, bidder: u ? u.name : '(account unavailable)', email: u ? u.email : '', phone: u ? u.phone : '' };
  });
  return {
    ...adminVehicle(v), outcome,
    totalBidAmount: top ? top.amount : 0,
    finalPrice: v.finalPrice == null && outcome === 'won' && top ? top.amount : v.finalPrice,
    winner: winner ? { id: winner.id, name: winner.name, email: winner.email, phone: winner.phone || '' } : null,
    bids, rankedBids: ranked.map((b) => {
      const u = db.users.find((x) => x.id === b.userId);
      return { id: b.userId, bidId: b.id, amount: b.amount, at: b.at, bidder: u ? u.name : '(account unavailable)', email: u ? u.email : '', phone: u ? u.phone : '' };
    }),
  };
}

admin.get('/summary', (req, res) => {
  const counts = { live: 0, upcoming: 0, paused: 0, closed: 0 };
  db.events.forEach((e) => { counts[eventStatus(e)]++; });
  const recentBids = db.bids.slice(-8).reverse().map((b) => {
    const v = db.vehicles.find((x) => x.id === b.vehicleId), u = db.users.find((x) => x.id === b.userId);
    return { id: b.id, amount: b.amount, at: b.at, vehicle: v ? v.title : '(deleted)', user: u ? u.name : '(deleted)' };
  });
  res.json({ counts, vehicles: db.vehicles.length, users: db.users.filter((u) => u.role !== 'admin').length, bids: db.bids.length, settings: db.settings, recentBids });
});
admin.get('/activity', (req, res) => {
  const limit = Math.min(500, Math.max(1, Math.round(N(req.query.limit, 200))));
  res.json({ activity: db.adminActivity.slice(-limit).reverse() });
});

/* sellers */
admin.get('/sellers', (req, res) => res.json({ sellers: db.sellers, lists: db.lists }));
function sellerFields(b) { return { name: S(b.name, 100), type: S(b.type, 40), verified: !!b.verified }; }
admin.post('/sellers', (req, res) => {
  const f = sellerFields(req.body);
  if (!f.name) return bad(res, 'Enter the bank / seller name.');
  const s = { id: uid(), ...f };
  db.sellers.push(s); save(); res.json({ seller: s });
});
admin.put('/sellers/:id', (req, res) => {
  const s = db.sellers.find((x) => x.id === req.params.id);
  if (!s) return bad(res, 'Seller not found.', 404);
  const f = sellerFields(req.body);
  if (!f.name) return bad(res, 'Enter the bank / seller name.');
  Object.assign(s, f); save(); res.json({ seller: s });
});
admin.delete('/sellers/:id', (req, res) => {
  if (db.events.some((e) => e.sellerId === req.params.id)) return bad(res, 'This seller still has events. Delete or move those events first.');
  db.sellers = db.sellers.filter((s) => s.id !== req.params.id); save(); res.json({ ok: true });
});

/* events */
function eventFields(b) {
  const excludedUserIds = [...new Set(uniqueList(b.excludedUserIds, 500))]
    .filter((id) => db.users.some((u) => u.id === id && u.role !== 'admin'));
  const f = {
    title: S(b.title, 160), sellerId: S(b.sellerId, 40), location: S(b.location, 80),
    categories: uniqueList(b.categories, 20), description: S(b.description, 3000),
    start: new Date(b.start).getTime(), end: new Date(b.end).getTime(), published: b.published !== false && b.published !== 'false', excludedUserIds,
  };
  return f;
}
function validateEvent(f) {
  if (!f.title) return 'Enter an event title.';
  if (!db.sellers.some((s) => s.id === f.sellerId)) return 'Choose a bank / seller.';
  if (!Number.isFinite(f.start) || !Number.isFinite(f.end)) return 'Enter valid start and end times.';
  if (f.end <= f.start) return 'End time must be after the start time.';
  return null;
}
admin.get('/events', (req, res) => {
  const users = db.users.filter((u) => u.role !== 'admin').map(({ id, name, email }) => ({ id, name, email }));
  res.json({ events: db.events.map(adminEvent).sort((a, b) => Date.parse(b.start) - Date.parse(a.start)), sellers: db.sellers, lists: db.lists, users });
});
admin.get('/events/:id/results', (req, res) => {
  const e = db.events.find((x) => x.id === req.params.id);
  if (!e) return bad(res, 'Event not found.', 404);
  if (eventStatus(e) === 'closed') finalize();
  const eventVehicles = db.vehicles.filter((v) => v.eventId === e.id);
  const overallBidAmount = eventVehicles.reduce((sum, vehicle) => sum + (topBid(vehicle.id)?.amount || 0), 0);
  const vehicles = eventVehicles.map(auctionResult);
  res.json({ event: adminEvent(e), vehicles, overallBidAmount });
});
const acrHeaders = [
  'Event ID', 'Event Name', 'Seller', 'Event Location', 'Event Start', 'Event End', 'Auction Result',
  'Vehicle ID', 'Vehicle Title', 'Registration No', 'Make', 'Model', 'Year', 'Category', 'Vehicle Location', 'Vehicle Status',
  'Start Price (INR)', 'Reserve Price (INR)', 'Final Sale Price (INR)', 'Highest Bid (INR)', 'Highest Bidder ID', 'Highest Bidder Name', 'Highest Bidder Mobile', 'Highest Bidder Email',
  'Runner-up 1 Bid (INR)', 'Runner-up 1 ID', 'Runner-up 1 Name', 'Runner-up 1 Mobile', 'Runner-up 1 Email',
  'Runner-up 2 Bid (INR)', 'Runner-up 2 ID', 'Runner-up 2 Name', 'Runner-up 2 Mobile', 'Runner-up 2 Email', 'Total Bids', 'Vehicle Highest Bid Amount (INR)',
];
const acrResultLabel = { won: 'Awarded - reserve met', reserve_not_met: 'Pending review - reserve not met', no_bids: 'No bids', withdrawn: 'Withdrawn' };
async function downloadAcr(res, event, vehicles, scope) {
  const seller = db.sellers.find((s) => s.id === event.sellerId);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'CarAuction X';
  workbook.subject = 'Auction completion report';
  workbook.created = new Date();
  const sheet = workbook.addWorksheet('ACR', { views: [{ state: 'frozen', ySplit: 6 }] });
  sheet.properties.defaultRowHeight = 20;
  sheet.columns = acrHeaders.map((header) => ({ header, key: header, width: Math.min(34, Math.max(14, header.length + 2)) }));
  sheet.getColumn(9).width = 36;
  sheet.getColumn(24).width = 28;
  sheet.getColumn(29).width = 28;
  sheet.getColumn(34).width = 28;
  sheet.getColumn(36).width = 30;
  sheet.mergeCells(1, 1, 1, acrHeaders.length);
  sheet.getCell(1, 1).value = 'Auction Completion Report (ACR)';
  sheet.getCell(1, 1).font = { name: 'Aptos Display', size: 18, bold: true, color: { argb: 'FFFFFFFF' } };
  sheet.getCell(1, 1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF17365D' } };
  sheet.getCell(1, 1).alignment = { vertical: 'middle', horizontal: 'left' };
  sheet.getRow(1).height = 32;
  sheet.getRow(2).values = ['Event', event.title, 'Seller', seller ? seller.name : '', 'Location', event.location];
  sheet.getRow(3).values = ['Event ID', event.id, 'Start', new Date(event.start), 'End', new Date(event.end)];
  const totalBidAmount = vehicles.reduce((sum, vehicle) => sum + (topBid(vehicle.id)?.amount || 0), 0);
  sheet.getRow(4).values = ['Report generated', new Date(), 'Scope', scope, 'Sum of Vehicle Highest Bids (INR)', totalBidAmount];
  for (const rowNumber of [2, 3, 4]) {
    const row = sheet.getRow(rowNumber);
    row.eachCell((cell, colNumber) => {
      cell.alignment = { vertical: 'middle', wrapText: true };
      if ([1, 3, 5].includes(colNumber)) cell.font = { bold: true, color: { argb: 'FF17365D' } };
    });
  }
  for (const colNumber of [4, 6]) sheet.getCell(3, colNumber).numFmt = 'dd-mmm-yyyy hh:mm';
  sheet.getCell(4, 2).numFmt = 'dd-mmm-yyyy hh:mm';
  sheet.getCell(4, 6).numFmt = '₹#,##0';
  sheet.mergeCells(5, 1, 5, acrHeaders.length);
  sheet.getCell(5, 1).value = 'Bidder contact details are taken from registered accounts. The report includes up to the three highest bids for each vehicle.';
  sheet.getCell(5, 1).font = { italic: true, size: 10, color: { argb: 'FF555555' } };
  sheet.getCell(5, 1).alignment = { wrapText: true };
  const headerRow = sheet.getRow(6);
  headerRow.values = acrHeaders;
  headerRow.height = 36;
  headerRow.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF245B8F' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = { bottom: { style: 'medium', color: { argb: 'FF17365D' } } };
  });
  const completedRows = vehicles.map((v) => {
    const r = auctionResult(v), ranked = r.rankedBids;
    const highest = ranked[0] || {};
    const runner1 = ranked[1] || {}, runner2 = ranked[2] || {};
    const result = r.outcome === 'won' ? acrResultLabel.won : acrResultLabel[r.outcome] || 'Review required';
    return [
      event.id, event.title, seller ? seller.name : '', event.location, new Date(event.start), new Date(event.end), result,
      v.id, v.title, v.registration || '', v.make || '', v.model || '', v.year || '', v.category || '', v.location || '', v.status,
      v.startPrice, v.reservePrice, r.finalPrice == null ? '' : r.finalPrice,
      highest.amount == null ? '' : highest.amount, highest.id || '', highest.bidder || '', highest.phone || '', highest.email || '',
      runner1.amount == null ? '' : runner1.amount, runner1.id || '', runner1.bidder || '', runner1.phone || '', runner1.email || '',
      runner2.amount == null ? '' : runner2.amount, runner2.id || '', runner2.bidder || '', runner2.phone || '', runner2.email || '', ranked.length, r.totalBidAmount,
    ];
  });
  completedRows.forEach((values, index) => {
    const row = sheet.addRow(values);
    row.height = 24;
    row.eachCell((cell, colNumber) => {
      cell.alignment = { vertical: 'middle', wrapText: true };
      cell.border = { bottom: { style: 'hair', color: { argb: 'FFD9E2F3' } } };
      if (index % 2 === 1) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3F6FA' } };
      if ([17, 18, 19, 20, 25, 30, 36].includes(colNumber)) cell.numFmt = '₹#,##0';
      if ([5, 6].includes(colNumber)) cell.numFmt = 'dd-mmm-yyyy hh:mm';
    });
  });
  sheet.autoFilter = { from: 'A6', to: `${sheet.getColumn(acrHeaders.length).letter}${Math.max(6, sheet.rowCount)}` };
  sheet.views = [{ state: 'frozen', ySplit: 6, xSplit: 2 }];
  const slug = (value) => String(value || '').normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'auction';
  const fileName = `ACR-${slug(event.title)}-${scope === 'Single vehicle' ? slug(vehicles[0] && vehicles[0].title) : 'event'}.xlsx`;
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.attachment(fileName);
  res.send(Buffer.from(await workbook.xlsx.writeBuffer()));
}
admin.get('/events/:id/acr.xlsx', async (req, res, next) => {
  try {
    const e = db.events.find((x) => x.id === req.params.id);
    if (!e) return bad(res, 'Event not found.', 404);
    if (eventStatus(e) !== 'closed') return bad(res, 'ACR downloads are available after the event ends.', 409);
    finalize();
    return await downloadAcr(res, e, db.vehicles.filter((v) => v.eventId === e.id), 'All event vehicles');
  } catch (err) { next(err); }
});
admin.get('/vehicles/:id/acr.xlsx', async (req, res, next) => {
  try {
    const v = db.vehicles.find((x) => x.id === req.params.id);
    if (!v) return bad(res, 'Vehicle not found.', 404);
    const e = db.events.find((x) => x.id === v.eventId);
    if (!e) return bad(res, 'Event not found.', 404);
    if (eventStatus(e) !== 'closed' && v.status !== 'sold') return bad(res, 'ACR downloads are available after the event ends or the vehicle is marked sold.', 409);
    if (eventStatus(e) === 'closed') finalize();
    return await downloadAcr(res, e, [v], 'Single vehicle');
  } catch (err) { next(err); }
});
admin.post('/events', (req, res) => {
  const f = eventFields(req.body), err = validateEvent(f);
  if (err) return bad(res, err);
  const e = { id: uid(), ...f, start: iso(f.start), end: iso(f.end), paused: false, createdAt: iso(Date.now()) };
  db.events.push(e); save(); res.json({ event: adminEvent(e) });
});
admin.put('/events/:id', (req, res) => {
  const e = db.events.find((x) => x.id === req.params.id);
  if (!e) return bad(res, 'Event not found.', 404);
  const f = eventFields(req.body), err = validateEvent(f);
  if (err) return bad(res, err);
  Object.assign(e, f, { start: iso(f.start), end: iso(f.end) });
  if (Date.parse(e.end) > Date.now()) clearOutcomes(e.id);
  save(); finalize(); res.json({ event: adminEvent(e) });
});
admin.delete('/events/:id', (req, res) => {
  const e = db.events.find((x) => x.id === req.params.id);
  if (!e) return bad(res, 'Event not found.', 404);
  db.vehicles.filter((v) => v.eventId === e.id).forEach(dropVehicle);
  db.events = db.events.filter((x) => x.id !== e.id); save(); res.json({ ok: true });
});
admin.post('/events/:id/action', (req, res) => {
  const e = db.events.find((x) => x.id === req.params.id);
  if (!e) return bad(res, 'Event not found.', 404);
  const a = req.body.action, t = Date.now(), st = eventStatus(e, t);
  if (a === 'pause') { if (st !== 'live') return bad(res, 'Only a live event can be paused.'); e.paused = true; }
  else if (a === 'resume') { e.paused = false; }
  else if (a === 'golive') {
    if (st === 'closed') return bad(res, 'This event has ended. Use Reopen instead.');
    e.paused = false; if (Date.parse(e.start) > t) e.start = iso(t);
  } else if (a === 'close') { e.end = iso(t); }
  else if (a === 'extend') {
    const h = Math.min(Math.max(N(req.body.hours, 1), 0.25), 24 * 60);
    if (st === 'closed') { e.end = iso(t + h * 3600000); e.paused = false; if (Date.parse(e.start) > t) e.start = iso(t); }
    else e.end = iso(Date.parse(e.end) + h * 3600000);
    clearOutcomes(e.id);
  } else return bad(res, 'Unknown action.');
  save(); finalize(); res.json({ event: adminEvent(e) });
});

/* vehicles */
const EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
const upload = multer({
  storage: s3 ? multer.memoryStorage() : multer.diskStorage({ destination: (r, f, cb) => cb(null, UPLOAD_DIR), filename: (r, f, cb) => cb(null, crypto.randomBytes(10).toString('hex') + EXT[f.mimetype]) }),
  limits: { fileSize: 8 * 1024 * 1024, files: 20 },
  fileFilter: (r, f, cb) => (EXT[f.mimetype] ? cb(null, true) : cb(Object.assign(new Error('Only JPG, PNG or WebP images are allowed.'), { status: 400 }))),
});
function removeFile(url) {
  if (typeof url !== 'string' || !url.startsWith('/uploads/')) return;
  const fileName = path.basename(url);
  if (s3) s3.send(new DeleteObjectCommand({ Bucket: S3_BUCKET, Key: `${S3_PREFIX}/vehicle-photos/${fileName}` })).catch((err) => console.error('Could not remove vehicle photo from S3:', err.name));
  fs.unlink(path.join(UPLOAD_DIR, fileName), () => {});
}
function dropVehicle(v) {
  (v.images || []).forEach(removeFile);
  db.bids = db.bids.filter((b) => b.vehicleId !== v.id);
  db.vehicles = db.vehicles.filter((x) => x.id !== v.id);
}
const VEHICLE_STATUS = ['active', 'sold', 'withdrawn'];
function vehicleFields(b) {
  const make = S(b.make, 60), model = S(b.model, 80);
  return {
    eventId: S(b.eventId, 40), title: S(b.title, 140) || [make, model].filter(Boolean).join(' ').slice(0, 140), make, model,
    year: Math.round(N(b.year, 0)) || null, category: S(b.category, 60), fuel: S(b.fuel, 30), transmission: S(b.transmission, 30),
    km: Math.max(0, Math.round(N(b.km, 0))), color: S(b.color, 30), registration: S(b.registration, 30), registrationDate: S(b.registrationDate, 30),
    chassisNumber: S(b.chassisNumber, 60), engineNumber: S(b.engineNumber, 60), keyStatus: S(b.keyStatus, 50),
    rcStatus: S(b.rcStatus, 50), challan: S(b.challan, 60), kitStatus: S(b.kitStatus, 50),
    owners: Math.round(N(b.owners, 0)) || null, location: S(b.location, 80), description: S(b.description, 3000),
    startPrice: Math.max(0, Math.round(N(b.startPrice, 0))), reservePrice: Math.max(0, Math.round(N(b.reservePrice, 0))),
    increment: Math.max(1, Math.round(N(b.increment, 1000))), status: VEHICLE_STATUS.includes(b.status) ? b.status : 'active',
  };
}
function validateVehicle(f, { allowMissingStartPrice = false } = {}) {
  if (!db.events.some((e) => e.id === f.eventId)) return 'Choose an event.';
  if (!f.title) return 'Enter a vehicle title.';
  if (!allowMissingStartPrice && f.startPrice <= 0) return 'Enter a starting price above 0.';
  return null;
}
function normalizeImportedVehicleNumbers(source) {
  const normalized = { ...source };
  for (const [field, label] of [['year', 'Year'], ['km', 'Odometer'], ['owners', 'Number of owners'], ['startPrice', 'Starting price'], ['reservePrice', 'Reserve price'], ['increment', 'Bid increment']]) {
    const value = normalized[field];
    if (value == null || String(value).trim() === '') continue;
    const number = typeof value === 'number' ? value : Number(String(value).replace(/[₹,\s]/g, ''));
    if (!Number.isFinite(number) || number < 0) return { error: `${label} must be a non-negative number on this row.` };
    normalized[field] = number;
  }
  return { source: normalized };
}
admin.get('/vehicles', (req, res) => {
  const list = db.vehicles.filter((v) => !req.query.eventId || v.eventId === req.query.eventId).map(adminVehicle).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  res.json({ vehicles: list, events: db.events.map((e) => ({ id: e.id, title: e.title, location: e.location, status: eventStatus(e) })), lists: db.lists });
});
admin.post('/vehicles', (req, res) => {
  const f = vehicleFields(req.body), err = validateVehicle(f);
  if (err) return bad(res, err);
  const v = { id: uid(), ...f, images: [], outcome: null, winnerId: null, finalPrice: null, createdAt: iso(Date.now()) };
  db.vehicles.push(v); save(); res.json({ vehicle: adminVehicle(v) });
});
admin.post('/vehicles/import', (req, res) => {
  const rows = Array.isArray(req.body.rows) ? req.body.rows.slice(0, 2000) : [];
  const eventId = S(req.body.eventId, 40);
  if (!db.events.some((e) => e.id === eventId)) return bad(res, 'Choose an event to import into.');
  const errors = []; let created = 0;
  rows.forEach((r, i) => {
    const prepared = normalizeImportedVehicleNumbers({ ...r, eventId });
    if (prepared.error) return errors.push({ row: i + 2, error: prepared.error });
    if (prepared.source.reservePrice > 0) prepared.source.startPrice = prepared.source.reservePrice;
    const f = vehicleFields(prepared.source), err = validateVehicle(f, { allowMissingStartPrice: true });
    if (err) return errors.push({ row: i + 2, error: err });
    db.vehicles.push({ id: uid(), ...f, images: [], outcome: null, winnerId: null, finalPrice: null, createdAt: iso(Date.now()) });
    created++;
  });
  if (created) save();
  res.json({ created, errors });
});
const bankXlsxUpload = multer({
  storage: multer.memoryStorage(), limits: { fileSize: 12 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => (path.extname(file.originalname).toLowerCase() === '.xlsx'
    ? cb(null, true) : cb(Object.assign(new Error('Choose an Excel .xlsx file.'), { status: 400 }))),
});
const BANK_IMPORT_FIELDS = {
  title: 'title', vehicle: 'title', vehiclename: 'title', name: 'title',
  make: 'make', manufacturer: 'make', manufacturingcompany: 'make', model: 'model',
  registration: 'registration', regnumber: 'registration', regno: 'registration', registrationnumber: 'registration',
  dor: 'registrationDate', dateofregistration: 'registrationDate', registrationdate: 'registrationDate',
  chasisnumber: 'chassisNumber', chassisnumber: 'chassisNumber', chasisno: 'chassisNumber', chassisno: 'chassisNumber',
  enginenumber: 'engineNumber', engineno: 'engineNumber', odometer: 'km', kms: 'km', km: 'km',
  key: 'keyStatus', keystatus: 'keyStatus', rc: 'rcStatus', rcstatus: 'rcStatus', rccondition: 'rcStatus',
  challan: 'challan', challanamount: 'challan', kit: 'kitStatus', kitstatus: 'kitStatus',
  color: 'color', colour: 'color', year: 'year', category: 'category', fuel: 'fuel', fueltype: 'fuel',
  transmission: 'transmission', location: 'location', owners: 'owners', startprice: 'startPrice',
  startingprice: 'startPrice', startingpriceinr: 'startPrice', startingbid: 'startPrice', startingbidprice: 'startPrice', startbid: 'startPrice', startbidprice: 'startPrice', reserveprice: 'reservePrice', reservebid: 'reservePrice', reservepriceinr: 'reservePrice', reservepricers: 'reservePrice', reservepriceinrupees: 'reservePrice', reserverupees: 'reservePrice', reserveamount: 'reservePrice', reserverate: 'reservePrice', upsetprice: 'reservePrice', upsetpriceinr: 'reservePrice', minimumreserve: 'reservePrice', minimumreserveprice: 'reservePrice', reserve: 'reservePrice',
  increment: 'increment', bidincrement: 'increment', description: 'description',
};
function bankCellText(value) {
  if (value == null) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    if (Array.isArray(value.richText)) return value.richText.map((part) => part.text || '').join('').trim();
    if (value.text != null) return String(value.text).trim();
    if (value.result != null) return bankCellText(value.result);
    return '';
  }
  return String(value).trim();
}
admin.post('/vehicles/import-xlsx', bankXlsxUpload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) return bad(res, 'Choose an Excel .xlsx file.');
    const eventId = S(req.body.eventId, 40), defaultCategory = S(req.body.defaultCategory, 60);
    const defaultIncrement = Math.max(1, Math.round(N(req.body.defaultIncrement, 1000)));
    if (!db.events.some((e) => e.id === eventId)) return bad(res, 'Choose an event to import into.');
    if (!defaultCategory) return bad(res, 'Choose the category for rows without a category column.');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(req.file.buffer);
    const sheet = workbook.worksheets[0];
    if (!sheet) return bad(res, 'The workbook does not contain a worksheet.');
    const normalizeHeader = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    let headerRow = 0, columns = [];
    for (let r = 1; r <= Math.min(sheet.rowCount, 25); r++) {
      const mapped = sheet.getRow(r).values.slice(1).map((value) => BANK_IMPORT_FIELDS[normalizeHeader(bankCellText(value))] || null);
      if (mapped.includes('registration') && (mapped.includes('make') || mapped.includes('model') || mapped.includes('title'))) { headerRow = r; columns = mapped; break; }
    }
    if (!headerRow) return bad(res, 'Could not find the bank stock headers. Include Reg. Number, Manufacturing Company or Model in the first 25 rows.');
    const records = [];
    sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber <= headerRow) return;
      const record = {}; let hasValues = false;
      columns.forEach((field, index) => {
        if (!field) return;
        const value = bankCellText(row.getCell(index + 1).value);
        if (value !== '') hasValues = true;
        if (value !== '') record[field] = value;
      });
      if (hasValues) records.push({ rowNumber, record });
    });
    if (!records.length) return bad(res, 'The worksheet has a header row but no vehicle rows.');
    if (records.length > 2000) return bad(res, 'This import supports up to 2,000 vehicle rows at a time.');
    const errors = []; let created = 0;
    for (const { rowNumber, record } of records) {
      const source = { ...record, eventId, category: record.category || defaultCategory,
        increment: record.increment || defaultIncrement };
      const prepared = normalizeImportedVehicleNumbers(source);
      if (prepared.error) { errors.push({ row: rowNumber, error: prepared.error }); continue; }
      if (prepared.source.reservePrice > 0) prepared.source.startPrice = prepared.source.reservePrice;
      const f = vehicleFields(prepared.source), err = validateVehicle(f, { allowMissingStartPrice: true });
      if (err) errors.push({ row: rowNumber, error: err });
      else { db.vehicles.push({ id: uid(), ...f, images: [], outcome: null, winnerId: null, finalPrice: null, createdAt: iso(Date.now()) }); created++; }
    }
    if (created) save();
    res.json({ created, errors });
  } catch (err) { next(err); }
});
admin.put('/vehicles/:id', (req, res) => {
  const v = db.vehicles.find((x) => x.id === req.params.id);
  if (!v) return bad(res, 'Vehicle not found.', 404);
  const f = vehicleFields(req.body), err = validateVehicle(f);
  if (err) return bad(res, err);
  Object.assign(v, f); save(); res.json({ vehicle: adminVehicle(v) });
});
admin.delete('/vehicles/:id', (req, res) => {
  const v = db.vehicles.find((x) => x.id === req.params.id);
  if (!v) return bad(res, 'Vehicle not found.', 404);
  dropVehicle(v); save(); res.json({ ok: true });
});
admin.post('/vehicles/bulk-delete', (req, res) => {
  const ids = Array.isArray(req.body.ids) ? [...new Set(req.body.ids.filter((id) => typeof id === 'string').slice(0, 300))] : [];
  if (!ids.length) return bad(res, 'Select at least one vehicle to delete.');
  const selected = new Set(ids);
  const vehicles = db.vehicles.filter((v) => selected.has(v.id));
  if (!vehicles.length) return bad(res, 'No selected vehicles were found.', 404);
  vehicles.forEach(dropVehicle);
  save(); res.json({ deleted: vehicles.length });
});
admin.post('/vehicles/:id/images', upload.array('images', 20), async (req, res, next) => {
  const files = req.files || [];
  const v = db.vehicles.find((x) => x.id === req.params.id);
  if (!v) { files.forEach((f) => { if (f.path) fs.unlink(f.path, () => {}); }); return bad(res, 'Vehicle not found.', 404); }
  if ((v.images || []).length + files.length > 20) { files.forEach((f) => { if (f.path) fs.unlink(f.path, () => {}); }); return bad(res, 'A vehicle can have at most 20 photos.'); }
  try {
    const urls = [];
    try {
      for (const file of files) {
        const filename = s3 ? crypto.randomBytes(10).toString('hex') + EXT[file.mimetype] : file.filename;
        if (s3) await s3.send(new PutObjectCommand({ Bucket: S3_BUCKET, Key: `${S3_PREFIX}/vehicle-photos/${filename}`, Body: file.buffer, ContentType: file.mimetype, ServerSideEncryption: 'AES256' }));
        urls.push('/uploads/' + filename);
      }
    } catch (err) {
      urls.forEach(removeFile);
      throw err;
    }
    v.images = [...(v.images || []), ...urls];
    save(); res.json({ vehicle: adminVehicle(v) });
  } catch (err) { next(err); }
});
admin.delete('/vehicles/:id/images', (req, res) => {
  const v = db.vehicles.find((x) => x.id === req.params.id);
  if (!v) return bad(res, 'Vehicle not found.', 404);
  const url = S(req.body.url, 300);
  if (!(v.images || []).includes(url)) return bad(res, 'Photo not found.', 404);
  v.images = v.images.filter((u) => u !== url); removeFile(url); save(); res.json({ vehicle: adminVehicle(v) });
});
admin.post('/vehicles/:id/cover', (req, res) => {
  const v = db.vehicles.find((x) => x.id === req.params.id);
  if (!v) return bad(res, 'Vehicle not found.', 404);
  const url = S(req.body.url, 300);
  if (!(v.images || []).includes(url)) return bad(res, 'Photo not found.', 404);
  v.images = [url, ...v.images.filter((u) => u !== url)]; save(); res.json({ vehicle: adminVehicle(v) });
});

/* settings + lists */
admin.get('/settings', (req, res) => res.json({ settings: db.settings, lists: db.lists }));
admin.put('/settings', (req, res) => {
  const b = req.body, s = db.settings;
  if ('advisory' in b) s.advisory = S(b.advisory, 400);
  if ('terms' in b) s.terms = S(b.terms, 20000);
  if ('privacy' in b) s.privacy = S(b.privacy, 20000);
  ['advisoryEnabled', 'biddingEnabled', 'showMyWins'].forEach((k) => { if (k in b) s[k] = !!b[k]; });
  s.requireApproval = true;
  if ('antiSnipeMinutes' in b) s.antiSnipeMinutes = Math.min(60, Math.max(0, Math.round(N(b.antiSnipeMinutes, 0))));
  if ('defaultLayout' in b) s.defaultLayout = b.defaultLayout === 'cards' ? 'cards' : 'table';
  if ('requiredDepositAmount' in b) {
    const amount = Number(b.requiredDepositAmount);
    if (!Number.isFinite(amount) || amount < 0 || amount > 1e10) return bad(res, 'Enter a valid required security deposit amount.');
    s.requiredDepositAmount = Math.round(amount);
  }
  if ('limitReissueFee' in b) {
    const fee = Number(b.limitReissueFee);
    if (!Number.isFinite(fee) || fee < 0 || fee > 1e10) return bad(res, 'Enter a valid limit reissue fee.');
    s.limitReissueFee = Math.round(fee);
  }
  save(); res.json({ settings: s });
});
admin.put('/lists', (req, res) => {
  ['categories', 'locations', 'sellerTypes'].forEach((k) => { if (k in req.body) db.lists[k] = uniqueList(req.body[k]); });
  save(); res.json({ lists: db.lists });
});

/* users + bids */
admin.get('/admins', (req, res) => {
  res.json({ admins: db.users.filter((u) => u.role === 'admin').map((u) => ({ id: u.id, name: u.name, email: u.email, createdAt: u.createdAt })) });
});
admin.post('/admins', (req, res) => {
  const name = S(req.body.name, 80), email = S(req.body.email, 120).toLowerCase(), pw = String(req.body.password || '');
  if (!name) return bad(res, 'Enter the admin’s name.');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return bad(res, 'Enter a valid email address.');
  if (pw.length < 8) return bad(res, 'Password must be at least 8 characters.');
  if (db.users.some((u) => u.email === email)) return bad(res, 'An account with this email already exists.');
  const user = { id: uid(), name, email, phone: '', role: 'admin', approved: true, blocked: false, pass: hashPw(pw), createdAt: iso(Date.now()) };
  db.users.push(user); save(); res.json({ admin: { id: user.id, name: user.name, email: user.email, createdAt: user.createdAt } });
});
admin.delete('/admins/:id', (req, res) => {
  if (req.params.id === req.user.id) return bad(res, 'You cannot remove your own admin access.', 400);
  const idx = db.users.findIndex((u) => u.id === req.params.id && u.role === 'admin');
  if (idx < 0) return bad(res, 'Admin not found.', 404);
  if (db.users.filter((u) => u.role === 'admin').length <= 1) return bad(res, 'At least one admin account must remain.', 400);
  db.users.splice(idx, 1); save(); res.json({ ok: true });
});
admin.get('/users', (req, res) => {
  res.json({ users: db.users.filter((u) => u.role !== 'admin').map((u) => ({
    id: u.id, name: u.name, email: u.email, phone: u.phone, approved: u.approved, blocked: u.blocked,
    createdAt: u.createdAt, bids: db.bids.filter((b) => b.userId === u.id).length,
    aadhaarMasked: maskAadhaar(u.aadhaarLast4), panMasked: maskPan(u.panMasked),
    hasIdentityDetails: !!(u.aadhaarEncrypted && u.panEncrypted), hasAadhaarDocument: !!u.aadhaarDocument, hasPanDocument: !!u.panDocument,
    identityWaivedByAdmin: !!u.identityWaivedByAdmin,
    identityVerifiedByAdmin: !!u.identityVerifiedByAdmin, identityVerifiedAt: u.identityVerifiedAt || '', identityVerifiedBy: u.identityVerifiedBy || '', identityUpdatedAt: u.identityUpdatedAt || '',
    subscriptionStart: u.subscriptionStart || '', subscriptionEnd: u.subscriptionEnd || '',
    availableLimit: Number.isFinite(u.availableLimit) ? u.availableLimit : 0,
    depositBalance: Number.isFinite(u.depositBalance) ? u.depositBalance : 0,
  })).reverse() });
});
admin.put('/users/:id/identity-review', (req, res) => {
  const u = db.users.find((x) => x.id === req.params.id && x.role !== 'admin');
  if (!u) return bad(res, 'User not found.', 404);
  if (!(u.aadhaarEncrypted && u.panEncrypted && u.aadhaarDocument && u.panDocument)) return bad(res, 'Both identity details and both documents must be submitted before verification.', 400);
  u.identityVerifiedByAdmin = true;
  u.identityVerifiedAt = iso(Date.now());
  u.identityVerifiedBy = req.user.id;
  u.identityWaivedByAdmin = false;
  save(); res.json({ ok: true, identityVerifiedByAdmin: true });
});
admin.get('/users/:id/identifiers', (req, res, next) => {
  const u = db.users.find((x) => x.id === req.params.id && x.role !== 'admin');
  if (!u) return bad(res, 'User not found.', 404);
  if (!u.aadhaarEncrypted || !u.panEncrypted) return bad(res, 'Identity details have not been submitted.', 404);
  try {
    const identifiers = { name: u.name, aadhaar: decryptPII(u.aadhaarEncrypted), pan: decryptPII(u.panEncrypted) };
    const record = {
      id: uid(), at: iso(Date.now()), adminId: req.user.id, adminName: req.user.name, adminEmail: req.user.email,
      method: 'GET', path: `/api/admin/users/${u.id}/identifiers`, changes: { action: 'Viewed bidder identity details' }, status: 200,
    };
    db.adminActivity.push(record);
    if (db.adminActivity.length > 2000) db.adminActivity.splice(0, db.adminActivity.length - 2000);
    save();
    res.setHeader('Cache-Control', 'no-store');
    return res.json(identifiers);
  } catch (err) { next(err); }
});
admin.get('/users/:id/documents/:kind', async (req, res, next) => {
  const u = db.users.find((x) => x.id === req.params.id && x.role !== 'admin');
  if (!u) return bad(res, 'User not found.', 404);
  const kind = req.params.kind === 'aadhaar' ? 'aadhaar' : req.params.kind === 'pan' ? 'pan' : '';
  const document = kind && u[`${kind}Document`];
  if (!document) return bad(res, 'Identity document not found.', 404);
  try {
    const bytes = await readKycDocument(document);
    db.adminActivity.push({
      id: uid(), at: iso(Date.now()), adminId: req.user.id, adminName: req.user.name, adminEmail: req.user.email,
      method: 'GET', path: `/api/admin/users/${u.id}/documents/${kind}`, changes: { action: `Viewed ${kind === 'aadhaar' ? 'Aadhaar' : 'PAN'} document` }, status: 200,
    });
    if (db.adminActivity.length > 2000) db.adminActivity.splice(0, db.adminActivity.length - 2000);
    save();
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', `inline; filename="${kind}-identity${path.extname(document.originalName || '')}"`);
    res.type(document.mime);
    return res.send(bytes);
  } catch (err) { next(err); }
});
admin.put('/users/:id', (req, res) => {
  const u = db.users.find((x) => x.id === req.params.id && x.role !== 'admin');
  if (!u) return bad(res, 'User not found.', 404);
  if ('subscriptionStart' in req.body || 'subscriptionEnd' in req.body) {
    const start = S(req.body.subscriptionStart, 10), end = S(req.body.subscriptionEnd, 10);
    const validDate = (date) => !date || (/^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(`${date}T00:00:00Z`)) && new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date);
    if (!validDate(start) || !validDate(end)) return bad(res, 'Enter valid subscription dates.');
    if (!!start !== !!end) return bad(res, 'Enter both subscription start and end dates, or clear both.');
    if (start && end < start) return bad(res, 'Subscription end date must be on or after the start date.');
    u.subscriptionStart = start;
    u.subscriptionEnd = end;
  }
  if ('availableLimit' in req.body) {
    const limit = Number(req.body.availableLimit);
    if (!Number.isFinite(limit) || limit < 0 || limit > 1e10) return bad(res, 'Enter a valid available bid limit (zero or higher).');
    u.availableLimit = Math.round(limit);
  }
  if ('approved' in req.body && req.body.approved && !(u.identityWaivedByAdmin || (u.identityVerifiedByAdmin && u.aadhaarEncrypted && u.panEncrypted && u.aadhaarDocument && u.panDocument))) {
    return bad(res, 'Review and verify both identity details and uploaded documents before approving this user.', 400);
  }
  if ('approved' in req.body) u.approved = !!req.body.approved;
  if ('allowWithoutIdentity' in req.body) {
    if (req.body.allowWithoutIdentity) {
      if (!(u.aadhaarEncrypted && u.panEncrypted && u.aadhaarDocument && u.panDocument)) {
        u.approved = true;
        u.identityWaivedByAdmin = true;
      } else {
        u.identityWaivedByAdmin = false;
      }
    } else {
      u.identityWaivedByAdmin = false;
      if (u.approved && !u.identityVerifiedByAdmin) u.approved = false;
    }
  }
  if ('blocked' in req.body) u.blocked = !!req.body.blocked;
  save(); res.json({ ok: true });
});
admin.put('/users/:id/deposit', (req, res) => {
  const u = db.users.find((x) => x.id === req.params.id && x.role !== 'admin');
  if (!u) return bad(res, 'User not found.', 404);
  const action = req.body.action;
  const amount = Math.round(N(req.body.amount, NaN));
  const reason = S(req.body.reason, 240);
  if (!['credit', 'deduct'].includes(action)) return bad(res, 'Choose whether to add or deduct deposit funds.');
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e10) return bad(res, 'Enter a valid amount greater than zero.');
  if (!reason) return bad(res, 'Enter a reason for this deposit adjustment.');
  if (!Number.isFinite(u.depositBalance)) u.depositBalance = 0;
  if (action === 'deduct' && amount > u.depositBalance) return bad(res, 'The deduction cannot be greater than the user’s remaining deposit.');
  u.depositBalance += action === 'credit' ? amount : -amount;
  if (!Array.isArray(u.depositHistory)) u.depositHistory = [];
  u.depositHistory.push({ id: uid(), at: iso(Date.now()), adminId: req.user.id, adminName: req.user.name, action, amount, reason, balanceAfter: u.depositBalance });
  if (u.depositHistory.length > 200) u.depositHistory.splice(0, u.depositHistory.length - 200);
  save(); res.json({ ok: true, depositBalance: u.depositBalance });
});
admin.get('/bids', (req, res) => {
  const search = S(req.query.search, 120).toLowerCase();
  const records = search ? db.bids.slice().reverse() : db.bids.slice(-300).reverse();
  const list = records.map((b) => {
    const v = db.vehicles.find((x) => x.id === b.vehicleId), u = db.users.find((x) => x.id === b.userId);
    const e = v && db.events.find((x) => x.id === v.eventId), seller = e && db.sellers.find((x) => x.id === e.sellerId);
    return { id: b.id, amount: b.amount, at: b.at, vehicle: v ? v.title : '(deleted)', event: e ? e.title : '', seller: seller ? seller.name : '', user: u ? u.name : '(deleted)', email: u ? u.email : '' };
  }).filter((b) => !search || [b.vehicle, b.event, b.seller, b.user, b.email].some((value) => String(value).toLowerCase().includes(search)));
  res.json({ bids: list });
});
admin.delete('/bids/:id', (req, res) => {
  const before = db.bids.length;
  db.bids = db.bids.filter((b) => b.id !== req.params.id);
  if (db.bids.length === before) return bad(res, 'Bid not found.', 404);
  save(); res.json({ ok: true });
});

/* ------------------------------------------------------- static + errors */
if (s3) app.get('/uploads/:fileName', async (req, res, next) => {
  const fileName = path.basename(req.params.fileName);
  if (fileName !== req.params.fileName || !/^[a-f0-9]+\.(jpg|png|webp)$/i.test(fileName)) return bad(res, 'Photo not found.', 404);
  try {
    const result = await s3.send(new GetObjectCommand({ Bucket: S3_BUCKET, Key: `${S3_PREFIX}/vehicle-photos/${fileName}` }));
    res.setHeader('Cache-Control', 'public, max-age=604800');
    res.type(EXT[result.ContentType] ? result.ContentType : path.extname(fileName));
    return res.send(Buffer.from(await result.Body.transformToByteArray()));
  } catch (err) {
    if (err.$metadata?.httpStatusCode === 404 || err.name === 'NoSuchKey') {
      return res.sendFile(path.join(UPLOAD_DIR, fileName), (localErr) => { if (localErr && !res.headersSent) bad(res, 'Photo not found.', 404); });
    }
    return next(err);
  }
});
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '7d', index: false }));
app.use('/api', (req, res) => bad(res, 'Not found.', 404));
if (process.env.NODE_ENV === 'production') app.use(express.static(FRONTEND_DIST));

app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') return bad(res, req.path === '/api/me/profile/identifiers' ? 'Each identity document must be under 5 MB.' : 'Each photo must be under 8 MB.', 413);
    return bad(res, err.message);
  }
  if (req.path === '/api/me/profile/identifiers' && ['EACCES', 'EROFS', 'ENOSPC', 'ENOENT'].includes(err.code)) {
    console.error('Private identity document storage is unavailable:', err.code);
    return bad(res, 'The server cannot save identity documents right now. Its private storage must be writable and persistent (or configured for private S3 storage). Contact the site administrator.', 503);
  }
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'Server error. Please try again.' : err.message });
});

connectDatabase().then(() => {
  ensureAdmin();
  finalize();
  setInterval(finalize, 15000).unref();
  app.listen(PORT, () => {
    console.log(`  CarAuction X running at http://localhost:${PORT}`);
    console.log(`  Frontend:              ${process.env.NODE_ENV === 'production' ? 'Served from frontend/dist' : 'Run separately with npm run dev:frontend'}`);
    console.log(`  Database:              ${state ? 'MongoDB' : 'JSON file'}`);
  });
}).catch((err) => {
  console.error('Could not connect to MongoDB:', err.message);
  process.exit(1);
});
