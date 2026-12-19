'use strict';

/*
 * Muhabbet sunucusu
 * - Hesap sistemi (e-posta doğrulama, şifre kuralları, oturum)
 * - Kişisel sohbet, gruplar, engelleme, arkadaş kodu, bildirim, web push
 * - REST API + Socket.IO
 */

const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { Server } = require('socket.io');
const webpush = require('web-push');

const app = express();
app.set('trust proxy', 1);
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 4e6 });

const PORT = process.env.PORT || 3001;
const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

const AVATAR_COLORS = ['#6366f1', '#ec4899', '#f59e0b', '#10b981', '#3b82f6', '#8b5cf6', '#ef4444', '#14b8a6'];
const MAX_MESSAGES_PER_CONV = 500;
const MAX_MESSAGE_LENGTH = 2000;
const CODE_TTL = 15 * 60 * 1000;

/* ------------------------------------------------------------------ VAPID */

let vapidKeys = {
  publicKey: process.env.VAPID_PUBLIC_KEY || '',
  privateKey: process.env.VAPID_PRIVATE_KEY || '',
};
if (!vapidKeys.publicKey || !vapidKeys.privateKey) {
  const k = webpush.generateVAPIDKeys();
  vapidKeys = { publicKey: k.publicKey, privateKey: k.privateKey };
  console.warn('VAPID anahtarları ortamda yok; geçici anahtar üretildi (push abonelikleri yeniden başlatmada geçersiz olur).');
}
try {
  webpush.setVapidDetails('mailto:admin@muhabbet.app', vapidKeys.publicKey, vapidKeys.privateKey);
} catch (e) {
  console.warn('VAPID ayarı yapılamadı:', e.message);
}

/* ---------------------------------------------------------------- storage */

function emptyDb() {
  return {
    users: [],
    conversations: [],
    messages: {},
    sessions: {},
    pending: {},       // e-posta doğrulama bekleyen kayıtlar
    codes: {},         // userId:purpose -> kod
    pushSubs: {},      // userId -> [subscription]
  };
}

let db = emptyDb();
let saveTimer = null;

function loadDb() {
  try {
    if (fs.existsSync(DB_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
      db = Object.assign(emptyDb(), parsed);
      return;
    }
  } catch (e) {
    console.warn('Veri dosyası okunamadı, yeni veriyle devam ediliyor:', e.message);
  }
  db = emptyDb();
}

function saveDb() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(DB_FILE, JSON.stringify(db));
    } catch (e) {
      console.warn('Veriler kaydedilemedi:', e.message);
    }
  }, 150);
}

/* ---------------------------------------------------------------- helpers */

const uid = () => crypto.randomBytes(12).toString('hex');
const now = () => Date.now();

function clientIp(req) {
  let ip = req.ip || (req.socket && req.socket.remoteAddress) || '';
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (ip === '::1') ip = '127.0.0.1';
  return ip;
}

// Aynı ağ sayılan önek: IPv4'te ilk 3 hane, IPv6'da ilk 4 grup.
function networkOf(ip) {
  if (!ip) return '';
  if (ip.includes(':')) return ip.split(':').slice(0, 4).join(':');
  return ip.split('.').slice(0, 3).join('.');
}

function parseCookies(req) {
  const out = {};
  const h = req.headers.cookie || '';
  for (const part of h.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) {
      try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch (e) {}
    }
  }
  return out;
}

function deviceOf(req) {
  const h = req.headers && req.headers['x-device-id'];
  if (h) return String(h).slice(0, 80);
  if (req.headers) return String(parseCookies(req).mh_dev || '').slice(0, 80);
  return '';
}

// Cihaz kimliği yoksa üret ve çerezle tarayıcıya bağla.
function ensureDevice(req, res) {
  let d = deviceOf(req);
  if (!d) {
    d = crypto.randomBytes(16).toString('hex');
    const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
    res.setHeader('Set-Cookie', 'mh_dev=' + d + '; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax' + (secure ? '; Secure' : ''));
  }
  return d;
}

function normEmail(v) {
  return String(v || '').trim().toLowerCase();
}

function colorFor(str) {
  let hash = 0;
  for (const ch of String(str)) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

function hashPassword(password, salt) {
  const s = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, s, 64).toString('hex');
  return { salt: s, hash };
}

function verifyPassword(password, salt, hash) {
  try {
    const h = crypto.scryptSync(password, salt, 64);
    const b = Buffer.from(hash, 'hex');
    return h.length === b.length && crypto.timingSafeEqual(h, b);
  } catch (e) {
    return false;
  }
}

function passwordProblem(pw) {
  if (typeof pw !== 'string' || pw.length < 8) return 'Şifre en az 8 karakter olmalı.';
  if (pw.length > 72) return 'Şifre en fazla 72 karakter olabilir.';
  if (!/[a-zçğıöşü]/.test(pw)) return 'Şifre en az bir küçük harf içermeli.';
  if (!/[A-ZÇĞİÖŞÜ]/.test(pw)) return 'Şifre en az bir büyük harf içermeli.';
  if (!/[0-9]/.test(pw)) return 'Şifre en az bir rakam içermeli.';
  return null;
}

function cleanName(v) {
  if (typeof v !== 'string') return null;
  const s = v.replace(/\s+/g, ' ').trim();
  if (s.length < 2 || s.length > 30) return null;
  if (!/^[\p{L} .'-]+$/u.test(s)) return null;
  return s;
}

function emailOk(v) {
  return typeof v === 'string' && v.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());
}

function findUser(id) { return db.users.find((u) => u.id === id) || null; }
function findUserByEmail(email) {
  const l = normEmail(email);
  return db.users.find((u) => u.emailLower === l) || null;
}
function findConv(id) { return db.conversations.find((c) => c.id === id) || null; }

function pubUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    firstName: u.firstName,
    lastName: u.lastName,
    fullName: u.firstName + ' ' + u.lastName,
    color: u.color,
    avatar: u.avatar || null,
    showOnline: !!u.showOnline,
  };
}

function selfUser(u) {
  return Object.assign(pubUser(u), {
    email: u.email,
    age: u.age,
    friendCode: u.friendCode,
    friends: (u.friends || []).slice(),
    blocked: (u.blocked || []).slice(),
    friendsList: (u.friends || []).map((id) => pubUser(findUser(id))).filter(Boolean),
    blockedList: (u.blocked || []).map((id) => pubUser(findUser(id))).filter(Boolean),
    showReadReceipts: !!u.showReadReceipts,
    lockEnabled: !!u.lockEnabled,
  });
}

function isBlockedBy(targetId, actorId) {
  const target = findUser(targetId);
  return !!(target && target.blocked && target.blocked.includes(actorId));
}

function blockedEither(aId, bId) {
  return isBlockedBy(aId, bId) || isBlockedBy(bId, aId);
}

function makeFriendCode() {
  let code;
  do {
    code = 'MH-' + crypto.randomBytes(4).toString('hex').toUpperCase();
  } while (db.users.some((u) => u.friendCode === code) || Object.values(db.pending).some((p) => p.friendCode === code));
  return code;
}

function makeCode() {
  return String(crypto.randomInt(100000, 1000000));
}

/* ------------------------------------------------------------------ e-posta */

let mailTransport = null;
let mailChecked = false;

function mailConfigured() {
  return !!(process.env.RESEND_API_KEY || (process.env.SMTP_HOST && process.env.SMTP_USER));
}

async function sendMail(to, subject, text) {
  try {
    if (process.env.RESEND_API_KEY) {
      const from = process.env.MAIL_FROM || 'Muhabbet <onboarding@resend.dev>';
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + process.env.RESEND_API_KEY,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ from, to: [to], subject, text }),
      });
      if (!r.ok) {
        console.warn('Resend gönderim hatası:', r.status, (await r.text()).slice(0, 300));
        return false;
      }
      return true;
    }
    if (process.env.SMTP_HOST && process.env.SMTP_USER) {
      if (!mailChecked) {
        mailChecked = true;
        const nodemailer = require('nodemailer');
        mailTransport = nodemailer.createTransport({
          host: process.env.SMTP_HOST,
          port: Number(process.env.SMTP_PORT || 587),
          secure: Number(process.env.SMTP_PORT || 587) === 465,
          auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || '' },
        });
      }
      await mailTransport.sendMail({
        from: process.env.MAIL_FROM || process.env.SMTP_USER,
        to,
        subject,
        text,
      });
      return true;
    }
  } catch (e) {
    console.warn('E-posta gönderilemedi:', e.message);
  }
  return false;
}

/* ------------------------------------------------------- conversation rules */

function convAccess(conv, userId) {
  if (!conv || !conv.members.includes(userId)) return false;
  if (conv.type === 'dm') {
    const otherId = conv.members.find((id) => id !== userId);
    if (blockedEither(otherId, userId)) return false; // engel varsa kişisel sohbet iki taraftan da gizlenir
  }
  return true;
}

function canSeeMessage(conv, msg, viewerId) {
  if (msg.to && msg.to.length) {
    if (msg.userId !== viewerId && !msg.to.includes(viewerId)) return false;
  }
  if (conv.type === 'group' && msg.userId !== viewerId) {
    if (isBlockedBy(msg.userId, viewerId)) return false;
  }
  return true;
}

function msgView(m) {
  return {
    id: m.id,
    convId: m.convId,
    userId: m.userId,
    text: m.deleted ? '' : m.text,
    time: m.time,
    editedAt: m.editedAt || null,
    deleted: !!m.deleted,
    to: m.to || null,
    readBy: m.readBy || {},
  };
}

function convView(conv, me) {
  const members = conv.members.map(findUser).filter(Boolean).map((u) => {
    if (conv.type === 'group' && u.id !== me.id && isBlockedBy(u.id, me.id)) return null;
    return pubUser(u);
  }).filter(Boolean);
  const list = db.messages[conv.id] || [];
  let last = null;
  for (let i = list.length - 1; i >= 0; i--) {
    if (canSeeMessage(conv, list[i], me.id)) { last = msgView(list[i]); break; }
  }
  const lastRead = (conv.lastRead && conv.lastRead[me.id]) || 0;
  let unread = 0;
  for (const m of list) {
    if (m.time > lastRead && m.userId !== me.id && canSeeMessage(conv, m, me.id)) unread++;
  }
  return {
    id: conv.id,
    type: conv.type,
    name: conv.type === 'group' ? conv.name : null,
    avatar: conv.type === 'group' ? (conv.avatar || null) : null,
    members,
    admins: conv.admins || [],
    adminsOnly: !!conv.adminsOnly,
    muted: !!(conv.mutes && conv.mutes[me.id]),
    createdBy: conv.createdBy,
    createdAt: conv.createdAt,
    lastMessage: last,
    unread,
    myBan: !!(conv.memberBans && conv.memberBans[me.id]),
  };
}

function findDm(a, b) {
  return db.conversations.find((c) => c.type === 'dm' && c.members.length === 2 && c.members.includes(a) && c.members.includes(b)) || null;
}

function pushMessage(convId, msg) {
  if (!db.messages[convId]) db.messages[convId] = [];
  db.messages[convId].push(msg);
  if (db.messages[convId].length > MAX_MESSAGES_PER_CONV) {
    db.messages[convId] = db.messages[convId].slice(-MAX_MESSAGES_PER_CONV);
  }
}

/* ------------------------------------------------------------------ push */

async function pushToUser(userId, payload) {
  const subs = db.pushSubs[userId];
  if (!subs || !subs.length) return;
  const body = JSON.stringify(payload);
  const keep = [];
  for (const sub of subs) {
    try {
      await webpush.sendNotification(sub, body, { TTL: 3600 });
      keep.push(sub);
    } catch (e) {
      const code = e && e.statusCode;
      if (code === 404 || code === 410) continue; // abonelik ölmüş
      keep.push(sub);
    }
  }
  if (keep.length !== subs.length) {
    db.pushSubs[userId] = keep;
    saveDb();
  }
}

/* ------------------------------------------------------------------ sockets */

/** @type {Map<string, Map<string, number>>} userId -> (socketId -> 1) */
const userSockets = new Map();

function onlineIdsFor(viewerId) {
  const ids = [];
  for (const [uidKey, socks] of userSockets) {
    if (!socks.size) continue;
    const u = findUser(uidKey);
    if (u && u.showOnline) ids.push(uidKey);
  }
  return ids;
}

function broadcastPresence() {
  for (const [, sockets] of io.of('/').sockets) {
    const uidKey = sockets.data && sockets.data.userId;
    if (!uidKey) continue;
    sockets.emit('presence', onlineIdsFor(uidKey));
  }
}

function emitToUser(userId, event, data) {
  io.to('user:' + userId).emit(event, data);
}

function emitConvUpdate(conv) {
  for (const id of conv.members) emitToUser(id, 'conv:update', { convId: conv.id });
}

io.use((socket, next) => {
  const token = socket.handshake.auth && socket.handshake.auth.token;
  const s = token && db.sessions[token];
  if (!s) return next(new Error('auth'));
  const u = findUser(s.userId);
  if (!u) return next(new Error('auth'));
  const headers = socket.handshake.headers || {};
  const dev = String((socket.handshake.auth && socket.handshake.auth.deviceId) || String(parseCookies({ headers }).mh_dev || ''));
  if (s.deviceId && dev && s.deviceId !== dev) return next(new Error('auth'));
  socket.data.userId = u.id;
  next();
});

io.on('connection', (socket) => {
  const uidKey = socket.data.userId;
  socket.join('user:' + uidKey);
  if (!userSockets.has(uidKey)) userSockets.set(uidKey, new Map());
  userSockets.get(uidKey).set(socket.id, 1);
  broadcastPresence();

  socket.on('typing', (payload) => {
    if (!payload || typeof payload.convId !== 'string') return;
    const conv = findConv(payload.convId);
    const me = findUser(uidKey);
    if (!conv || !me || !convAccess(conv, uidKey)) return;
    for (const mid of conv.members) {
      if (mid === uidKey || !convAccess(conv, mid)) continue;
      emitToUser(mid, 'typing', {
        convId: conv.id,
        userId: uidKey,
        name: me.firstName + ' ' + me.lastName,
        typing: !!payload.typing,
      });
    }
  });

  socket.on('disconnect', () => {
    const m = userSockets.get(uidKey);
    if (m) {
      m.delete(socket.id);
      if (!m.size) userSockets.delete(uidKey);
    }
    broadcastPresence();
  });
});

/* ------------------------------------------------------------------ express */

app.use(express.json({ limit: '3mb' }));

/* ---- uygulama simgeleri (PNG, dinamik üretim) ---- */

const ICON_CACHE = {};
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function makeIcon(size) {
  if (ICON_CACHE[size]) return ICON_CACHE[size];
  const zlib = require('zlib');
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const r = 0.075, bx0 = 0.20, bx1 = 0.80, by0 = 0.26, by1 = 0.68;
  const dots = [[0.365, 0.47], [0.50, 0.47], [0.635, 0.47]];
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size, i = y * (size * 4 + 1) + 1 + x * 4;
      let R = Math.round(99 + (139 - 99) * (u + v) / 2);
      let G = Math.round(102 + (92 - 102) * (u + v) / 2);
      let B = Math.round(241 + (246 - 241) * (u + v) / 2);
      const cx = Math.min(Math.max(u, bx0 + r), bx1 - r);
      const cy = Math.min(Math.max(v, by0 + r), by1 - r);
      const inRect = Math.hypot(u - cx, v - cy) <= r;
      const inTail = v > by1 - 0.02 && v < 0.80 && u > 0.28 && u < 0.44 && (u - 0.28) < (0.80 - v) * 0.9;
      if (inRect || inTail) {
        let dot = false;
        for (const d of dots) if (Math.hypot(u - d[0], v - d[1]) < 0.04) dot = true;
        if (dot) { R = 99; G = 102; B = 241; } else { R = 255; G = 255; B = 255; }
      }
      raw[i] = R; raw[i + 1] = G; raw[i + 2] = B; raw[i + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
  ICON_CACHE[size] = png;
  return png;
}
app.get('/icon-192.png', (_req, res) => {
  res.set('Content-Type', 'image/png').set('Cache-Control', 'public, max-age=86400').send(makeIcon(192));
});
app.get('/icon-512.png', (_req, res) => {
  res.set('Content-Type', 'image/png').set('Cache-Control', 'public, max-age=86400').send(makeIcon(512));
});

app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (_req, res) => {
  res.json({ ok: true, online: userSockets.size, users: db.users.length, uptime: Math.round(process.uptime()) });
});

app.get('/api/config', (_req, res) => {
  res.json({ vapidPublicKey: vapidKeys.publicKey, emailConfigured: mailConfigured() });
});

/* ---- auth middleware ---- */

function auth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  const s = token && db.sessions[token];
  if (!s) return res.status(401).json({ error: 'Giriş yapmalısın.', code: 'AUTH' });
  const user = findUser(s.userId);
  if (!user) return res.status(401).json({ error: 'Hesap bulunamadı.', code: 'AUTH' });
  const ip = clientIp(req);
  const dev = deviceOf(req);
  if (dev) {
    if (!s.deviceId) {
      // Eski oturum: cihaza bağla.
      s.deviceId = dev;
      s.ip = ip;
      saveDb();
    } else if (s.deviceId !== dev) {
      // Aynı oturum başka bir cihazdan kullanılmak isteniyor.
      delete db.sessions[token];
      saveDb();
      return res.status(401).json({
        error: 'Hesabına başka bir cihazdan giriş denendi. Güvenlik için şifrenle tekrar giriş yap.',
        code: 'NEW_IP',
      });
    } else if (s.ip !== ip) {
      // Aynı cihaz, ağ değişti (ör. Wi-Fi → mobil veri): oturum devam eder.
      s.ip = ip;
      saveDb();
    }
  } else if (s.ip !== ip && networkOf(s.ip) !== networkOf(ip)) {
    delete db.sessions[token];
    saveDb();
    return res.status(401).json({
      error: 'Farklı bir ağdan giriş algılandı. Güvenlik için şifrenle tekrar giriş yap.',
      code: 'NEW_IP',
    });
  }
  req.user = user;
  req.token = token;
  req.ipAddr = ip;
  next();
}

function createSession(userId, ip, deviceId) {
  const token = crypto.randomBytes(32).toString('hex');
  db.sessions[token] = { userId, ip, deviceId: deviceId || '', createdAt: now() };
  saveDb();
  return token;
}

function fail(res, status, error) {
  return res.status(status).json({ error });
}

/* ---- kayıt ---- */

app.post('/api/register', async (req, res) => {
  const b = req.body || {};
  const firstName = cleanName(b.firstName);
  const lastName = cleanName(b.lastName);
  const age = Number(b.age);
  const email = String(b.email || '').trim();
  const emailLower = normEmail(email);

  if (!firstName) return fail(res, 400, 'İsim 2-30 karakter olmalı (harf, boşluk, nokta, tire).');
  if (!lastName) return fail(res, 400, 'Soyisim 2-30 karakter olmalı.');
  if (!Number.isInteger(age) || age < 13 || age > 120) return fail(res, 400, 'Yaş 13-120 arasında bir sayı olmalı.');
  if (!emailOk(email)) return fail(res, 400, 'Geçerli bir e-posta adresi gir.');
  const pwErr = passwordProblem(b.password);
  if (pwErr) return fail(res, 400, pwErr);
  if (b.password !== b.password2) return fail(res, 400, 'Şifreler eşleşmiyor.');
  if (findUserByEmail(email)) return fail(res, 409, 'Bu e-posta ile bir hesap var. Giriş yapmayı dene.');

  const { salt, hash } = hashPassword(b.password);
  const code = makeCode();
  db.pending[emailLower] = {
    firstName, lastName, age, email, emailLower,
    pwSalt: salt, pwHash: hash,
    code, expires: now() + CODE_TTL, attempts: 0,
    friendCode: makeFriendCode(),
  };
  saveDb();

  const sent = await sendMail(
    email,
    'Muhabbet — E-posta doğrulama kodun',
    `Merhaba ${firstName},\n\nMuhabbet hesabını doğrulamak için kodun: ${code}\n\nKod 15 dakika geçerlidir. Bu isteği sen yapmadıysan bu e-postayı yok say.\n\nMuhabbet`
  );
  res.json({ ok: true, needVerify: true, email, emailConfigured: sent, devCode: sent ? undefined : code });
});

app.post('/api/register/resend', async (req, res) => {
  const emailLower = normEmail((req.body || {}).email);
  const p = db.pending[emailLower];
  if (!p) return fail(res, 404, 'Doğrulama bekleyen bir kayıt bulunamadı.');
  p.code = makeCode();
  p.expires = now() + CODE_TTL;
  p.attempts = 0;
  saveDb();
  const sent = await sendMail(p.email, 'Muhabbet — E-posta doğrulama kodun', `Doğrulama kodun: ${p.code}\n\nKod 15 dakika geçerlidir.`);
  res.json({ ok: true, emailConfigured: sent, devCode: sent ? undefined : p.code });
});

app.post('/api/register/verify', (req, res) => {
  const emailLower = normEmail((req.body || {}).email);
  const code = String((req.body || {}).code || '').trim();
  const p = db.pending[emailLower];
  if (!p) return fail(res, 404, 'Doğrulama bekleyen bir kayıt bulunamadı. Baştan kayıt ol.');
  if (p.expires < now()) return fail(res, 410, 'Kodun süresi doldu. Yeni kod iste.');
  if (p.attempts >= 6) return fail(res, 429, 'Çok fazla hatalı deneme. Yeni kod iste.');
  if (p.code !== code) {
    p.attempts++;
    saveDb();
    return fail(res, 400, 'Kod hatalı. Tekrar kontrol et.');
  }
  if (findUserByEmail(p.email)) {
    delete db.pending[emailLower];
    saveDb();
    return fail(res, 409, 'Bu e-posta ile bir hesap var. Giriş yapmayı dene.');
  }
  const user = {
    id: uid(),
    firstName: p.firstName,
    lastName: p.lastName,
    age: p.age,
    email: p.email,
    emailLower,
    pwSalt: p.pwSalt,
    pwHash: p.pwHash,
    color: colorFor(p.firstName + p.lastName),
    avatar: null,
    friendCode: p.friendCode || makeFriendCode(),
    friends: [],
    blocked: [],
    showOnline: true,
    showReadReceipts: true,
    lockEnabled: false,
    lockSalt: null,
    lockHash: null,
    knownIps: [],
    createdAt: now(),
  };
  db.users.push(user);
  delete db.pending[emailLower];
  const ip = clientIp(req);
  user.knownIps.push(ip);
  const token = createSession(user.id, ip, ensureDevice(req, res));
  saveDb();
  res.json({ ok: true, token, user: selfUser(user), newIp: false });
});

/* ---- giriş ---- */

app.post('/api/login', async (req, res) => {
  const email = normEmail((req.body || {}).email);
  const password = String((req.body || {}).password || '');
  const user = findUserByEmail(email);
  if (!user || !verifyPassword(password, user.pwSalt, user.pwHash)) {
    return fail(res, 401, 'E-posta veya şifre hatalı.');
  }
  const ip = clientIp(req);
  const known = user.knownIps || [];
  const net = networkOf(ip);
  const newIp = known.length > 0 && !known.some((k) => networkOf(k) === net);
  if (!known.includes(ip)) {
    user.knownIps = known.concat(ip).slice(-30);
  }
  const token = createSession(user.id, ip, ensureDevice(req, res));
  saveDb();

  let mailSent = false;
  let mail = null;
  if (newIp) {
    mailSent = await sendMail(
      user.email,
      'Muhabbet — Yeni giriş uyarısı',
      `Merhaba ${user.firstName},\n\nHesabına farklı bir IP adresinden giriş yapıldı.\n\nIP adresi: ${ip}\nZaman: ${new Date().toLocaleString('tr-TR')}\n\nBu sen değilsen şifreni hemen değiştir.\n\nMuhabbet`
    );
    mail = { sent: mailSent };
    emitToUser(user.id, 'security:alert', {
      ip,
      time: now(),
      mailSent,
      message: `Hesabına farklı bir IP adresinden giriş yapıldı: ${ip}`,
    });
  }
  res.json({ ok: true, token, user: selfUser(user), newIp, ip, mailSent });
});

app.post('/api/logout', auth, (req, res) => {
  delete db.sessions[req.token];
  saveDb();
  res.json({ ok: true });
});

app.get('/api/me', auth, (req, res) => {
  res.json({ ok: true, user: selfUser(req.user) });
});

/* ---- profil / ayarlar ---- */

app.patch('/api/me', auth, (req, res) => {
  const b = req.body || {};
  const u = req.user;
  if (b.firstName !== undefined) {
    const v = cleanName(b.firstName);
    if (!v) return fail(res, 400, 'İsim 2-30 karakter olmalı.');
    u.firstName = v;
  }
  if (b.lastName !== undefined) {
    const v = cleanName(b.lastName);
    if (!v) return fail(res, 400, 'Soyisim 2-30 karakter olmalı.');
    u.lastName = v;
  }
  saveDb();
  for (const c of db.conversations) if (c.members.includes(u.id)) emitConvUpdate(c);
  res.json({ ok: true, user: selfUser(u) });
});

app.post('/api/me/avatar', auth, (req, res) => {
  const data = (req.body || {}).dataUrl;
  if (data === null || data === '') {
    req.user.avatar = null;
    saveDb();
    return res.json({ ok: true, user: selfUser(req.user) });
  }
  if (typeof data !== 'string' || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(data) || data.length > 1200000) {
    return fail(res, 400, 'Geçersiz fotoğraf. PNG, JPEG veya WEBP yükle.');
  }
  req.user.avatar = data;
  saveDb();
  for (const c of db.conversations) if (c.members.includes(req.user.id)) emitConvUpdate(c);
  res.json({ ok: true, user: selfUser(req.user) });
});

app.patch('/api/me/privacy', auth, (req, res) => {
  const b = req.body || {};
  const u = req.user;
  if (typeof b.showOnline === 'boolean') u.showOnline = b.showOnline;
  if (typeof b.showReadReceipts === 'boolean') u.showReadReceipts = b.showReadReceipts;
  if (!u.showReadReceipts) {
    // Kapatıldığında eski görüldü bilgileri de silinir.
    for (const convId of Object.keys(db.messages)) {
      for (const m of db.messages[convId]) {
        if (m.readBy && m.readBy[u.id]) delete m.readBy[u.id];
      }
    }
  }
  saveDb();
  broadcastPresence();
  if (!u.showReadReceipts) {
    for (const c of db.conversations) if (c.members.includes(u.id)) emitConvUpdate(c);
  }
  res.json({ ok: true, user: selfUser(u) });
});

app.post('/api/me/email/request', auth, async (req, res) => {
  const b = req.body || {};
  const newEmail = String(b.newEmail || '').trim();
  if (!emailOk(newEmail)) return fail(res, 400, 'Geçerli bir e-posta adresi gir.');
  if (normEmail(newEmail) === req.user.emailLower) return fail(res, 400, 'Bu zaten mevcut e-posta adresin.');
  if (findUserByEmail(newEmail)) return fail(res, 409, 'Bu e-posta başka bir hesapta kullanılıyor.');
  if (!verifyPassword(String(b.password || ''), req.user.pwSalt, req.user.pwHash)) {
    return fail(res, 403, 'Hesap şifresi hatalı.');
  }
  const code = makeCode();
  db.codes[req.user.id + ':email'] = { code, expires: now() + CODE_TTL, attempts: 0, newEmail };
  saveDb();
  const sent = await sendMail(
    newEmail,
    'Muhabbet — E-posta değiştirme kodun',
    `Merhaba ${req.user.firstName},\n\nMuhabbet hesabının e-posta adresini değiştirmek için kodun: ${code}\n\nKod 15 dakika geçerlidir.`
  );
  res.json({ ok: true, emailConfigured: sent, devCode: sent ? undefined : code });
});

app.post('/api/me/email/confirm', auth, (req, res) => {
  const b = req.body || {};
  const entry = db.codes[req.user.id + ':email'];
  if (!entry) return fail(res, 400, 'Önce yeni e-posta için kod iste.');
  if (entry.expires < now()) return fail(res, 410, 'Kodun süresi doldu. Yeni kod iste.');
  if (entry.attempts >= 6) return fail(res, 429, 'Çok fazla hatalı deneme. Yeni kod iste.');
  if (entry.code !== String(b.code || '').trim()) {
    entry.attempts++;
    saveDb();
    return fail(res, 400, 'Kod hatalı.');
  }
  if (findUserByEmail(entry.newEmail)) {
    delete db.codes[req.user.id + ':email'];
    saveDb();
    return fail(res, 409, 'Bu e-posta başka bir hesapta kullanılıyor.');
  }
  req.user.email = entry.newEmail;
  req.user.emailLower = normEmail(entry.newEmail);
  delete db.codes[req.user.id + ':email'];
  saveDb();
  res.json({ ok: true, user: selfUser(req.user) });
});

app.post('/api/me/password/request', auth, async (req, res) => {
  const b = req.body || {};
  if (!verifyPassword(String(b.currentPassword || ''), req.user.pwSalt, req.user.pwHash)) {
    return fail(res, 403, 'Mevcut şifre hatalı.');
  }
  const pwErr = passwordProblem(b.newPassword);
  if (pwErr) return fail(res, 400, pwErr);
  if (b.newPassword !== b.newPassword2) return fail(res, 400, 'Yeni şifreler eşleşmiyor.');
  const code = makeCode();
  db.codes[req.user.id + ':password'] = { code, expires: now() + CODE_TTL, attempts: 0 };
  saveDb();
  const sent = await sendMail(
    req.user.email,
    'Muhabbet — Şifre değiştirme kodun',
    `Merhaba ${req.user.firstName},\n\nMuhabbet hesabının şifresini değiştirmek için kodun: ${code}\n\nKod 15 dakika geçerlidir. Bu isteği sen yapmadıysan şifreni değiştirme ve hesabını kontrol et.`
  );
  res.json({ ok: true, emailConfigured: sent, devCode: sent ? undefined : code });
});

app.post('/api/me/password/confirm', auth, (req, res) => {
  const b = req.body || {};
  const entry = db.codes[req.user.id + ':password'];
  if (!entry) return fail(res, 400, 'Önce şifre değişikliği için kod iste.');
  if (entry.expires < now()) return fail(res, 410, 'Kodun süresi doldu. Yeni kod iste.');
  if (entry.attempts >= 6) return fail(res, 429, 'Çok fazla hatalı deneme. Yeni kod iste.');
  if (entry.code !== String(b.code || '').trim()) {
    entry.attempts++;
    saveDb();
    return fail(res, 400, 'Kod hatalı.');
  }
  const pwErr = passwordProblem(b.newPassword);
  if (pwErr) return fail(res, 400, pwErr);
  const { salt, hash } = hashPassword(b.newPassword);
  req.user.pwSalt = salt;
  req.user.pwHash = hash;
  delete db.codes[req.user.id + ':password'];
  // Diğer oturumları kapat, mevcut oturum kalsın.
  for (const t of Object.keys(db.sessions)) {
    if (db.sessions[t].userId === req.user.id && t !== req.token) delete db.sessions[t];
  }
  saveDb();
  res.json({ ok: true, user: selfUser(req.user) });
});

/* ---- uygulama kilidi ---- */

app.post('/api/me/lock', auth, (req, res) => {
  const b = req.body || {};
  const u = req.user;
  if (!verifyPassword(String(b.accountPassword || ''), u.pwSalt, u.pwHash)) {
    return fail(res, 403, 'Hesap şifresi hatalı.');
  }
  if (b.enabled === false) {
    u.lockEnabled = false;
    u.lockSalt = null;
    u.lockHash = null;
    saveDb();
    return res.json({ ok: true, user: selfUser(u) });
  }
  const pw = passwordProblem(b.appPassword);
  if (pw) return fail(res, 400, pw);
  if (b.appPassword !== b.appPassword2) return fail(res, 400, 'Uygulama şifreleri eşleşmiyor.');
  const { salt, hash } = hashPassword(b.appPassword);
  u.lockSalt = salt;
  u.lockHash = hash;
  u.lockEnabled = true;
  saveDb();
  res.json({ ok: true, user: selfUser(u) });
});

app.post('/api/me/lock/verify', auth, (req, res) => {
  const u = req.user;
  if (!u.lockEnabled) return res.json({ ok: true });
  if (!verifyPassword(String((req.body || {}).password || ''), u.lockSalt, u.lockHash)) {
    return fail(res, 403, 'Uygulama şifresi hatalı.');
  }
  res.json({ ok: true });
});

/* ---- push bildirimleri ---- */

app.get('/api/push/key', (_req, res) => res.json({ publicKey: vapidKeys.publicKey }));

app.post('/api/push/subscribe', auth, (req, res) => {
  const sub = (req.body || {}).subscription;
  if (!sub || !sub.endpoint || !sub.keys) return fail(res, 400, 'Geçersiz bildirim aboneliği.');
  const list = db.pushSubs[req.user.id] || [];
  if (!list.some((s) => s.endpoint === sub.endpoint)) list.push(sub);
  db.pushSubs[req.user.id] = list.slice(-10);
  saveDb();
  res.json({ ok: true });
});

app.post('/api/push/unsubscribe', auth, (req, res) => {
  const endpoint = (req.body || {}).endpoint;
  db.pushSubs[req.user.id] = (db.pushSubs[req.user.id] || []).filter((s) => s.endpoint !== endpoint);
  saveDb();
  res.json({ ok: true });
});

/* ---- kullanıcı arama / arkadaş / engel ---- */

app.get('/api/users/search', auth, (req, res) => {
  const q = String(req.query.q || '').trim().toLocaleLowerCase('tr-TR');
  if (q.length < 2) return res.json({ ok: true, users: [] });
  const me = req.user;
  const out = [];
  for (const u of db.users) {
    if (u.id === me.id) continue;
    if (blockedEither(me.id, u.id)) continue;
    const full = (u.firstName + ' ' + u.lastName).toLocaleLowerCase('tr-TR');
    const match = full.includes(q) || u.friendCode.toLowerCase() === q || u.emailLower === q;
    if (match) out.push(pubUser(u));
    if (out.length >= 20) break;
  }
  res.json({ ok: true, users: out });
});

app.post('/api/friends/add', auth, (req, res) => {
  const code = String((req.body || {}).code || '').trim().toUpperCase();
  const byId = String((req.body || {}).userId || '');
  const me = req.user;
  let target = null;
  if (byId) {
    target = findUser(byId);
  } else {
    if (!code) return fail(res, 400, 'Arkadaşlık kodu gir.');
    if (code === me.friendCode) return fail(res, 400, 'Kendi arkadaşlık kodunu ekleyemezsin.');
    target = db.users.find((u) => u.friendCode === code);
  }
  if (!target) return fail(res, 404, 'Bu koda ait kullanıcı bulunamadı.');
  if (blockedEither(me.id, target.id)) return fail(res, 403, 'Bu kullanıcıyla işlem yapılamaz.');
  if (me.friends.includes(target.id)) return fail(res, 409, 'Bu kişi zaten arkadaşın.');
  me.friends.push(target.id);
  if (!target.friends.includes(me.id)) target.friends.push(me.id);
  saveDb();
  emitToUser(target.id, 'conv:update', {});
  res.json({ ok: true, user: pubUser(target), me: selfUser(me) });
});

app.post('/api/friends/remove', auth, (req, res) => {
  const id = String((req.body || {}).id || '');
  const me = req.user;
  me.friends = me.friends.filter((x) => x !== id);
  const other = findUser(id);
  if (other) other.friends = other.friends.filter((x) => x !== me.id);
  saveDb();
  if (other) emitToUser(other.id, 'friend:update', {});
  res.json({ ok: true, me: selfUser(me) });
});

app.post('/api/block', auth, (req, res) => {
  const id = String((req.body || {}).id || '');
  if (id === req.user.id) return fail(res, 400, 'Kendini engelleyemezsin.');
  const target = findUser(id);
  if (!target) return fail(res, 404, 'Kullanıcı bulunamadı.');
  if (!req.user.blocked.includes(id)) req.user.blocked.push(id);
  req.user.friends = req.user.friends.filter((x) => x !== id);
  target.friends = target.friends.filter((x) => x !== req.user.id);
  saveDb();
  emitToUser(id, 'conv:update', {});
  emitToUser(id, 'friend:update', {});
  res.json({ ok: true, me: selfUser(req.user) });
});

app.post('/api/block/remove', auth, (req, res) => {
  const id = String((req.body || {}).id || '');
  req.user.blocked = req.user.blocked.filter((x) => x !== id);
  saveDb();
  res.json({ ok: true, me: selfUser(req.user) });
});

/* ---- sohbet listesi ---- */

app.get('/api/conversations', auth, (req, res) => {
  const me = req.user;
  const list = [];
  for (const c of db.conversations) {
    if (!c.members.includes(me.id)) continue;
    if (!convAccess(c, me.id)) continue;
    list.push(convView(c, me));
  }
  list.sort((a, b) => {
    const ta = a.lastMessage ? a.lastMessage.time : a.createdAt;
    const tb = b.lastMessage ? b.lastMessage.time : b.createdAt;
    return tb - ta;
  });
  res.json({ ok: true, conversations: list });
});

app.post('/api/dm', auth, (req, res) => {
  const targetId = String((req.body || {}).userId || '');
  const me = req.user;
  if (targetId === me.id) return fail(res, 400, 'Kendinle kişisel sohbet açamazsın.');
  const target = findUser(targetId);
  if (!target) return fail(res, 404, 'Kullanıcı bulunamadı.');
  if (blockedEither(me.id, target.id)) return fail(res, 403, 'Bu kullanıcıyla sohbet açılamaz.');
  let conv = findDm(me.id, target.id);
  if (!conv) {
    conv = {
      id: uid(),
      type: 'dm',
      members: [me.id, target.id],
      createdBy: me.id,
      createdAt: now(),
      mutes: {},
      lastRead: {},
    };
    db.conversations.push(conv);
    db.messages[conv.id] = [];
    saveDb();
    emitToUser(target.id, 'conv:update', {});
  }
  res.json({ ok: true, conversation: convView(conv, me) });
});

/* ---- gruplar ---- */

app.post('/api/groups', auth, (req, res) => {
  const b = req.body || {};
  const me = req.user;
  const name = typeof b.name === 'string' ? b.name.replace(/\s+/g, ' ').trim() : '';
  if (name.length < 1 || name.length > 40) return fail(res, 400, 'Grup adı 1-40 karakter olmalı.');
  const ids = Array.isArray(b.memberIds) ? b.memberIds.filter((x) => typeof x === 'string' && x !== me.id) : [];
  const members = [me.id];
  for (const id of ids) {
    const u = findUser(id);
    if (!u || members.includes(id)) continue;
    if (blockedEither(me.id, id)) continue; // engellenen kişi gruba eklenemez
    members.push(id);
  }
  const conv = {
    id: uid(),
    type: 'group',
    name,
    avatar: null,
    members,
    admins: [me.id],
    createdBy: me.id,
    createdAt: now(),
    adminsOnly: false,
    memberBans: {},
    mutes: {},
    lastRead: {},
  };
  db.conversations.push(conv);
  db.messages[conv.id] = [];
  saveDb();
  for (const id of members) emitToUser(id, 'conv:update', {});
  res.json({ ok: true, conversation: convView(conv, me) });
});

function groupAdmin(conv, user) {
  return conv && conv.type === 'group' && (conv.admins || []).includes(user.id);
}

app.get('/api/groups/:id/info', auth, (req, res) => {
  const conv = findConv(req.params.id);
  const me = req.user;
  if (!conv || conv.type !== 'group' || !conv.members.includes(me.id)) return fail(res, 404, 'Grup bulunamadı.');
  const members = conv.members.map(findUser).filter(Boolean).map((u) => {
    const hidden = u.id !== me.id && isBlockedBy(u.id, me.id);
    return Object.assign(pubUser(u), {
      hidden,
      admin: (conv.admins || []).includes(u.id),
      sendBan: !!(conv.memberBans && conv.memberBans[u.id]),
    });
  });
  res.json({ ok: true, conversation: convView(conv, me), memberDetails: members, isAdmin: groupAdmin(conv, me) });
});

app.patch('/api/groups/:id', auth, (req, res) => {
  const conv = findConv(req.params.id);
  const me = req.user;
  if (!conv || conv.type !== 'group' || !conv.members.includes(me.id)) return fail(res, 404, 'Grup bulunamadı.');
  if (!groupAdmin(conv, me)) return fail(res, 403, 'Bu işlem için grup yöneticisi olmalısın.');
  const b = req.body || {};
  if (b.name !== undefined) {
    const name = typeof b.name === 'string' ? b.name.replace(/\s+/g, ' ').trim() : '';
    if (name.length < 1 || name.length > 40) return fail(res, 400, 'Grup adı 1-40 karakter olmalı.');
    conv.name = name;
  }
  if (b.avatar !== undefined) {
    if (b.avatar === null || b.avatar === '') conv.avatar = null;
    else if (typeof b.avatar === 'string' && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(b.avatar) && b.avatar.length <= 1200000) conv.avatar = b.avatar;
    else return fail(res, 400, 'Geçersiz fotoğraf.');
  }
  if (typeof b.adminsOnly === 'boolean') conv.adminsOnly = b.adminsOnly;
  saveDb();
  emitConvUpdate(conv);
  res.json({ ok: true, conversation: convView(conv, me) });
});

app.post('/api/groups/:id/members', auth, (req, res) => {
  const conv = findConv(req.params.id);
  const me = req.user;
  if (!conv || conv.type !== 'group' || !conv.members.includes(me.id)) return fail(res, 404, 'Grup bulunamadı.');
  const targetId = String((req.body || {}).userId || '');
  const target = findUser(targetId);
  if (!target) return fail(res, 404, 'Kullanıcı bulunamadı.');
  if (conv.members.includes(targetId)) return fail(res, 409, 'Bu kişi zaten grupta.');
  if (isBlockedBy(targetId, me.id) || isBlockedBy(me.id, targetId)) {
    return fail(res, 403, 'Bu kişi gruba eklenmez.');
  }
  conv.members.push(targetId);
  saveDb();
  emitConvUpdate(conv);
  res.json({ ok: true, conversation: convView(conv, me) });
});

app.delete('/api/groups/:id/members/:userId', auth, (req, res) => {
  const conv = findConv(req.params.id);
  const me = req.user;
  if (!conv || conv.type !== 'group' || !conv.members.includes(me.id)) return fail(res, 404, 'Grup bulunamadı.');
  const targetId = req.params.userId;
  if (targetId === me.id) {
    // gruptan ayrıl
    conv.members = conv.members.filter((x) => x !== me.id);
    conv.admins = (conv.admins || []).filter((x) => x !== me.id);
    if (conv.memberBans) delete conv.memberBans[me.id];
    if (!conv.members.length) {
      db.conversations = db.conversations.filter((c) => c.id !== conv.id);
      delete db.messages[conv.id];
    } else if (!conv.admins.length) {
      conv.admins = [conv.members[0]];
    }
    saveDb();
    emitToUser(me.id, 'conv:removed', { convId: conv.id });
    if (conv.members.length) emitConvUpdate(conv);
    return res.json({ ok: true });
  }
  if (!groupAdmin(conv, me)) return fail(res, 403, 'Üye çıkarmak için grup yöneticisi olmalısın.');
  if (!conv.members.includes(targetId)) return fail(res, 404, 'Üye bulunamadı.');
  conv.members = conv.members.filter((x) => x !== targetId);
  conv.admins = (conv.admins || []).filter((x) => x !== targetId);
  if (conv.memberBans) delete conv.memberBans[targetId];
  saveDb();
  emitToUser(targetId, 'conv:removed', { convId: conv.id });
  emitConvUpdate(conv);
  res.json({ ok: true });
});

app.patch('/api/groups/:id/members/:userId', auth, (req, res) => {
  const conv = findConv(req.params.id);
  const me = req.user;
  if (!conv || conv.type !== 'group' || !conv.members.includes(me.id)) return fail(res, 404, 'Grup bulunamadı.');
  if (!groupAdmin(conv, me)) return fail(res, 403, 'Bu işlem için grup yöneticisi olmalısın.');
  const targetId = req.params.userId;
  if (!conv.members.includes(targetId)) return fail(res, 404, 'Üye bulunamadı.');
  if (targetId === me.id) return fail(res, 400, 'Kendine bu işlemi uygulayamazsın.');
  const b = req.body || {};
  if (typeof b.sendBan === 'boolean') {
    conv.memberBans = conv.memberBans || {};
    if (b.sendBan) conv.memberBans[targetId] = true;
    else delete conv.memberBans[targetId];
  }
  saveDb();
  emitConvUpdate(conv);
  res.json({ ok: true, conversation: convView(conv, me) });
});

app.delete('/api/groups/:id', auth, (req, res) => {
  const conv = findConv(req.params.id);
  const me = req.user;
  if (!conv || conv.type !== 'group' || !conv.members.includes(me.id)) return fail(res, 404, 'Grup bulunamadı.');
  if (!groupAdmin(conv, me)) return fail(res, 403, 'Grubu silmek için grup yöneticisi olmalısın.');
  const members = conv.members.slice();
  db.conversations = db.conversations.filter((c) => c.id !== conv.id);
  delete db.messages[conv.id];
  saveDb();
  for (const id of members) emitToUser(id, 'conv:removed', { convId: conv.id });
  res.json({ ok: true });
});

/* ---- susturma ---- */

app.post('/api/conversations/:id/mute', auth, (req, res) => {
  const conv = findConv(req.params.id);
  const me = req.user;
  if (!conv || !convAccess(conv, me.id)) return fail(res, 404, 'Sohbet bulunamadı.');
  const muted = !!(req.body || {}).muted;
  conv.mutes = conv.mutes || {};
  if (muted) conv.mutes[me.id] = true;
  else delete conv.mutes[me.id];
  saveDb();
  res.json({ ok: true, conversation: convView(conv, me) });
});

/* ---- mesajlar ---- */

app.get('/api/conversations/:id/messages', auth, (req, res) => {
  const conv = findConv(req.params.id);
  const me = req.user;
  if (!conv || !convAccess(conv, me.id)) return fail(res, 404, 'Sohbet bulunamadı.');
  const q = String(req.query.search || '').trim().toLocaleLowerCase('tr-TR');
  let list = (db.messages[conv.id] || []).filter((m) => canSeeMessage(conv, m, me.id) && !m.deleted);
  if (q) list = list.filter((m) => m.text.toLocaleLowerCase('tr-TR').includes(q));
  const out = list.slice(-200).map(msgView);
  res.json({
    ok: true,
    messages: out,
    conversation: convView(conv, me),
    myBan: !!(conv.memberBans && conv.memberBans[me.id]),
    adminsOnly: !!conv.adminsOnly,
    isAdmin: groupAdmin(conv, me),
  });
});

app.post('/api/conversations/:id/messages', auth, (req, res) => {
  const conv = findConv(req.params.id);
  const me = req.user;
  const reply = (s, o) => res.status(s).json(o);
  if (!conv || !convAccess(conv, me.id)) return fail(res, 404, 'Sohbet bulunamadı.');

  let text = typeof (req.body || {}).text === 'string' ? req.body.text.replace(/\r\n/g, '\n').trim() : '';
  if (!text) return fail(res, 400, 'Boş mesaj gönderilemez.');
  if (text.length > MAX_MESSAGE_LENGTH) return fail(res, 400, `Mesaj en fazla ${MAX_MESSAGE_LENGTH} karakter olabilir.`);

  if (conv.type === 'dm') {
    if (blockedEither(me.id, conv.members.find((id) => id !== me.id))) {
      return fail(res, 403, 'Bu kişiye mesaj gönderemezsin.');
    }
  }

  let to = null;
  if (conv.type === 'group') {
    const admin = groupAdmin(conv, me);
    if (conv.memberBans && conv.memberBans[me.id] && !admin) {
      return fail(res, 403, 'Bu grupta mesaj gönderme yasağın var.');
    }
    if (conv.adminsOnly && !admin) {
      return fail(res, 403, 'Bu grupta sadece yöneticiler mesaj gönderebilir.');
    }
    if (/^\/msg\s+/i.test(text)) {
      const rest = text.replace(/^\/msg\s+/i, '');
      const ci = rest.indexOf(':');
      if (ci < 0) return fail(res, 400, 'Özel mesaj biçimi: /msg İsim Soyisim, İkinci Kişi: mesajın');
      const names = rest.slice(0, ci).split(',').map((s) => s.trim().replace(/^@/, '')).filter(Boolean);
      const bodyText = rest.slice(ci + 1).trim();
      if (!names.length || !bodyText) return fail(res, 400, 'Özel mesaj biçimi: /msg İsim Soyisim, İkinci Kişi: mesajın');
      const ids = [];
      for (const nm of names) {
        const low = nm.toLocaleLowerCase('tr-TR');
        const target = conv.members.map(findUser).filter(Boolean).find((u) =>
          u.id !== me.id && !isBlockedBy(u.id, me.id) && (
            (u.firstName + ' ' + u.lastName).toLocaleLowerCase('tr-TR') === low ||
            u.firstName.toLocaleLowerCase('tr-TR') === low ||
            u.friendCode.toLowerCase() === low
          )
        );
        if (!target) return fail(res, 400, `Grupta "${nm}" adlı bir üye bulunamadı.`);
        if (!ids.includes(target.id)) ids.push(target.id);
      }
      if (!ids.length) return fail(res, 400, 'En az bir alıcı seç.');
      if (bodyText.length > MAX_MESSAGE_LENGTH) return fail(res, 400, `Mesaj en fazla ${MAX_MESSAGE_LENGTH} karakter olabilir.`);
      to = ids;
      text = bodyText;
    }
  }

  const msg = {
    id: uid(),
    convId: conv.id,
    userId: me.id,
    text,
    time: now(),
    editedAt: null,
    deleted: false,
    to,
    readBy: me.showReadReceipts ? { [me.id]: now() } : {},
  };
  pushMessage(conv.id, msg);
  saveDb();

  for (const mid of conv.members) {
    if (!convAccess(conv, mid)) continue;
    if (!canSeeMessage(conv, msg, mid)) continue;
    emitToUser(mid, 'message:new', { convId: conv.id, message: msgView(msg) });
    emitToUser(mid, 'conv:update', { convId: conv.id });
  }

  // Push bildirimi (susturulmuş sohbetler hariç)
  for (const mid of conv.members) {
    if (mid === me.id) continue;
    if (!convAccess(conv, mid)) continue;
    if (!canSeeMessage(conv, msg, mid)) continue;
    if (conv.mutes && conv.mutes[mid]) continue;
    const senderName = me.firstName + ' ' + me.lastName;
    const title = conv.type === 'group' ? `${conv.name} — ${senderName}` : senderName;
    const bodyText = to ? 'Sana özel mesaj: ' + text : text;
    pushToUser(mid, { title, body: bodyText.slice(0, 180), convId: conv.id, url: '/' });
  }

  res.json({ ok: true, message: msgView(msg) });
});

app.patch('/api/messages/:convId/:msgId', auth, (req, res) => {
  const conv = findConv(req.params.convId);
  const me = req.user;
  if (!conv || !convAccess(conv, me.id)) return fail(res, 404, 'Sohbet bulunamadı.');
  const list = db.messages[conv.id] || [];
  const msg = list.find((m) => m.id === req.params.msgId);
  if (!msg) return fail(res, 404, 'Mesaj bulunamadı.');
  if (msg.userId !== me.id) return fail(res, 403, 'Sadece kendi mesajını düzenleyebilirsin.');
  if (msg.deleted) return fail(res, 400, 'Silinmiş mesaj düzenlenemez.');
  const text = typeof (req.body || {}).text === 'string' ? req.body.text.replace(/\r\n/g, '\n').trim() : '';
  if (!text) return fail(res, 400, 'Mesaj boş olamaz.');
  if (text.length > MAX_MESSAGE_LENGTH) return fail(res, 400, 'Mesaj çok uzun.');
  msg.text = text;
  msg.editedAt = now();
  saveDb();
  for (const mid of conv.members) {
    if (convAccess(conv, mid) && canSeeMessage(conv, msg, mid)) {
      emitToUser(mid, 'message:update', { convId: conv.id, message: msgView(msg) });
    }
  }
  res.json({ ok: true, message: msgView(msg) });
});

app.delete('/api/messages/:convId/:msgId', auth, (req, res) => {
  const conv = findConv(req.params.convId);
  const me = req.user;
  if (!conv || !convAccess(conv, me.id)) return fail(res, 404, 'Sohbet bulunamadı.');
  const list = db.messages[conv.id] || [];
  const msg = list.find((m) => m.id === req.params.msgId);
  if (!msg) return fail(res, 404, 'Mesaj bulunamadı.');
  if (msg.userId !== me.id) return fail(res, 403, 'Sadece kendi mesajını silebilirsin.');
  msg.deleted = true;
  msg.text = '';
  msg.editedAt = null;
  saveDb();
  for (const mid of conv.members) {
    if (convAccess(conv, mid) && canSeeMessage(conv, msg, mid)) {
      emitToUser(mid, 'message:update', { convId: conv.id, message: msgView(msg) });
    }
  }
  res.json({ ok: true, message: msgView(msg) });
});

app.post('/api/conversations/:id/read', auth, (req, res) => {
  const conv = findConv(req.params.id);
  const me = req.user;
  if (!conv || !convAccess(conv, me.id)) return fail(res, 404, 'Sohbet bulunamadı.');
  const t = now();
  conv.lastRead = conv.lastRead || {};
  conv.lastRead[me.id] = t;
  if (me.showReadReceipts) {
    for (const m of db.messages[conv.id] || []) {
      if (m.userId !== me.id && m.time <= t && canSeeMessage(conv, m, me.id)) {
        m.readBy = m.readBy || {};
        if (!m.readBy[me.id]) m.readBy[me.id] = t;
      }
    }
    for (const mid of conv.members) {
      if (mid === me.id || !convAccess(conv, mid)) continue;
      emitToUser(mid, 'read:update', { convId: conv.id, userId: me.id, time: t });
    }
  }
  saveDb();
  res.json({ ok: true });
});

/* ---- 404 / hata ---- */

app.use('/api', (_req, res) => res.status(404).json({ error: 'Bulunamadı.' }));

/* ------------------------------------------------------------------- start */

loadDb();

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Muhabbet sunucusu ${PORT} portunda çalışıyor.`);
});
