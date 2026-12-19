'use strict';

const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3001;

const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'messages.json');

const CHANNELS = [
  { id: 'genel', name: 'genel', topic: 'Her şeyden biraz — tanışma ve sohbet' },
  { id: 'teknoloji', name: 'teknoloji', topic: 'Kod, donanım ve yapay zeka' },
  { id: 'oyun', name: 'oyun', topic: 'Oyunlar, takımlar ve turnuvalar' },
  { id: 'muzik', name: 'müzik', topic: 'Şarkı önerileri ve çalma listeleri' },
];
const CHANNEL_IDS = new Set(CHANNELS.map((c) => c.id));

const AVATAR_COLORS = [
  '#6366f1', '#ec4899', '#f59e0b', '#10b981',
  '#3b82f6', '#8b5cf6', '#ef4444', '#14b8a6',
];

const MAX_HISTORY = 200;
const MAX_MESSAGE_LENGTH = 1000;
const MAX_USERNAME_LENGTH = 20;

let messages = {};
const users = new Map();

app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (_req, res) => {
  res.json({ ok: true, online: users.size, uptime: Math.round(process.uptime()) });
});

function colorFor(name) {
  let hash = 0;
  for (const ch of name) {
    hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  }
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

function sanitizeUsername(value) {
  if (typeof value !== 'string') return null;
  const name = value.replace(/\s+/g, ' ').trim();
  if (name.length < 2 || name.length > MAX_USERNAME_LENGTH) return null;
  if (!/^[\p{L}\p{N} _.\-]+$/u.test(name)) return null;
  return name;
}

function getHistory(channel) {
  return (messages[channel] || []).slice(-MAX_HISTORY);
}

function seed() {
  const now = Date.now();
  const mk = (username, text, minutesAgo, channel) => ({
    id: crypto.randomUUID(),
    channel,
    type: 'user',
    userId: 'seed-' + username.toLowerCase(),
    username,
    color: colorFor(username),
    text,
    time: now - minutesAgo * 60000,
  });

  messages = {
    genel: [
      mk('Selin', 'Günaydın herkese ☀️ Bugün nasıl gidiyor?', 95, 'genel'),
      mk('Mert', 'Günaydın! Kahveyle başladık bakalım ☕', 92, 'genel'),
      mk('Deniz', 'Bu akşam film gecesi var mı? 🎬', 40, 'genel'),
      mk('Selin', 'Olabilir! Listeye öneri bırakın 👇', 38, 'genel'),
    ],
    teknoloji: [
      mk('Kaan', 'Yeni sürüm gerçekten hızlı olmuş, deneyen var mı?', 70, 'teknoloji'),
      mk('Ece', 'Denedim, açılış süresi yarıya indi 🚀', 64, 'teknoloji'),
    ],
    oyun: [
      mk('Burak', 'Akşam 21.00’de turnuva var, katılan? 🎮', 55, 'oyun'),
      mk('Ada', 'Ben varım! Takımı kuralım.', 50, 'oyun'),
    ],
    muzik: [
      mk('Zeynep', 'Haftanın şarkısı önerisi: lo-fi bir şeyler 🎧', 30, 'muzik'),
    ],
  };
}

function loadMessages() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        messages = parsed;
        return;
      }
    }
  } catch (err) {
    console.warn('Mesajlar yüklenemedi, örnek veriler kullanılıyor:', err.message);
  }
  seed();
}

function saveMessages() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(DATA_FILE, JSON.stringify(messages));
  } catch (err) {
    console.warn('Mesajlar kaydedilemedi:', err.message);
  }
}

function pushMessage(channel, message) {
  if (!messages[channel]) messages[channel] = [];
  messages[channel].push(message);
  if (messages[channel].length > MAX_HISTORY) {
    messages[channel] = messages[channel].slice(-MAX_HISTORY);
  }
  saveMessages();
}

function systemMessage(channel, text) {
  return { id: crypto.randomUUID(), channel, type: 'system', text, time: Date.now() };
}

function broadcastSystem(channel, text) {
  const msg = systemMessage(channel, text);
  pushMessage(channel, msg);
  io.emit('message:new', msg);
}

function onlineList() {
  return [...users.values()]
    .map((u) => ({ id: u.id, username: u.username, color: u.color, channel: u.channel }))
    .sort((a, b) => a.username.localeCompare(b.username, 'tr'));
}

function broadcastPresence() {
  io.emit('presence', onlineList());
}

io.on('connection', (socket) => {
  socket.on('join', (payload, cb) => {
    const reply = typeof cb === 'function' ? cb : () => {};
    payload = payload || {};

    if (socket.data.user) {
      return reply({
        ok: true,
        user: socket.data.user,
        channels: CHANNELS,
        history: getHistory(socket.data.user.channel),
        online: onlineList(),
      });
    }

    const username = sanitizeUsername(payload.username);
    if (!username) {
      return reply({
        ok: false,
        error: 'Takma ad 2-20 karakter olmalı. Harf, sayı, boşluk, nokta, tire ve alt çizgi kullanabilirsin.',
      });
    }

    const lower = username.toLocaleLowerCase('tr-TR');
    const taken = [...users.values()].some(
      (u) => u.username.toLocaleLowerCase('tr-TR') === lower
    );
    if (taken) {
      return reply({ ok: false, error: 'Bu takma ad şu an kullanımda. Başka bir ad seç.' });
    }

    const channel = CHANNEL_IDS.has(payload.channel) ? payload.channel : 'genel';
    const user = { id: socket.id, username, color: colorFor(username), channel };
    users.set(socket.id, user);
    socket.data.user = user;
    socket.join(channel);

    reply({
      ok: true,
      user,
      channels: CHANNELS,
      history: getHistory(channel),
      online: onlineList(),
    });

    if (!payload.silent) broadcastSystem(channel, `${username} sohbete katıldı`);
    broadcastPresence();
  });

  socket.on('channel:switch', (payload, cb) => {
    const reply = typeof cb === 'function' ? cb : () => {};
    const user = socket.data.user;
    if (!user) return reply({ ok: false, error: 'Önce sohbete katıl.' });

    const channel = payload && payload.channel;
    if (!CHANNEL_IDS.has(channel)) return reply({ ok: false, error: 'Oda bulunamadı.' });

    if (user.channel !== channel) {
      socket.leave(user.channel);
      socket.join(channel);
      user.channel = channel;
      broadcastPresence();
    }
    reply({ ok: true, channel, history: getHistory(channel) });
  });

  socket.on('message:send', (payload, cb) => {
    const reply = typeof cb === 'function' ? cb : () => {};
    const user = socket.data.user;
    if (!user) return reply({ ok: false, error: 'Önce sohbete katıl.' });

    let text = payload && typeof payload.text === 'string' ? payload.text : '';
    text = text.replace(/\r\n/g, '\n').trim();
    if (!text) return reply({ ok: false, error: 'Boş mesaj gönderilemez.' });
    if (text.length > MAX_MESSAGE_LENGTH) {
      return reply({ ok: false, error: `Mesaj en fazla ${MAX_MESSAGE_LENGTH} karakter olabilir.` });
    }

    const message = {
      id: crypto.randomUUID(),
      channel: user.channel,
      type: 'user',
      userId: user.id,
      username: user.username,
      color: user.color,
      text,
      time: Date.now(),
    };
    pushMessage(user.channel, message);
    io.emit('message:new', message);
    socket.to(user.channel).emit('typing', {
      channel: user.channel,
      username: user.username,
      typing: false,
    });
    reply({ ok: true });
  });

  socket.on('typing', (payload) => {
    const user = socket.data.user;
    if (!user) return;
    socket.to(user.channel).emit('typing', {
      channel: user.channel,
      username: user.username,
      typing: Boolean(payload && payload.typing),
    });
  });

  socket.on('disconnect', () => {
    const user = users.get(socket.id);
    if (!user) return;
    users.delete(socket.id);
    broadcastSystem(user.channel, `${user.username} sohbetten ayrıldı`);
    broadcastPresence();
  });
});

loadMessages();

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Muhabbet sunucusu ${PORT} portunda çalışıyor.`);
});
