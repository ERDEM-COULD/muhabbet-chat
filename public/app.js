(function () {
  'use strict';

  var socket = io();
  var $ = function (id) { return document.getElementById(id); };

  var els = {
    loginScreen: $('loginScreen'),
    loginForm: $('loginForm'),
    nickname: $('nickname'),
    loginError: $('loginError'),
    loginBtn: $('loginBtn'),
    app: $('app'),
    sidebarOverlay: $('sidebarOverlay'),
    channelList: $('channelList'),
    onlineList: $('onlineList'),
    onlineCount: $('onlineCount'),
    meAvatar: $('meAvatar'),
    meName: $('meName'),
    leaveBtn: $('leaveBtn'),
    menuBtn: $('menuBtn'),
    channelTitle: $('channelTitle'),
    channelTopic: $('channelTopic'),
    connStatus: $('connStatus'),
    connText: $('connText'),
    connBanner: $('connBanner'),
    messages: $('messages'),
    typingIndicator: $('typingIndicator'),
    typingText: $('typingText'),
    composer: $('composer'),
    msgInput: $('msgInput'),
    sendBtn: $('sendBtn'),
    emojiBtn: $('emojiBtn'),
    emojiPanel: $('emojiPanel')
  };

  var state = {
    user: null,
    channels: [],
    channel: 'genel',
    online: [],
    unread: {},
    lastMsg: null,
    typing: new Map(),
    typingSent: false,
    typingTimer: null,
    joining: false
  };

  var AVATAR_COLORS = [
    '#6366f1', '#ec4899', '#f59e0b', '#10b981',
    '#3b82f6', '#8b5cf6', '#ef4444', '#14b8a6'
  ];

  var EMOJIS = [
    '😀', '😂', '🥰', '😎', '🤔', '😅',
    '😭', '😡', '👍', '👏', '🙏', '🔥',
    '❤️', '✨', '🎉', '☕', '🚀', '🎮',
    '🎧', '🎬', '🍕', '🌙', '☀️', '💯'
  ];

  var timeFmt = new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit' });
  var dateFmt = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function initials(name) {
    return name.trim().split(/\s+/).slice(0, 2)
      .map(function (w) { return w.charAt(0); })
      .join('')
      .toLocaleUpperCase('tr-TR');
  }

  function fallbackColor(name) {
    var hash = 0;
    for (var i = 0; i < name.length; i++) {
      hash = (hash * 31 + name.codePointAt(i)) >>> 0;
    }
    return AVATAR_COLORS[hash % AVATAR_COLORS.length];
  }

  function avatarNode(name, color, extraClass) {
    var a = el('div', 'avatar' + (extraClass ? ' ' + extraClass : ''), initials(name));
    a.style.background = color || fallbackColor(name);
    return a;
  }

  function dayKey(ts) {
    var d = new Date(ts);
    return d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate();
  }

  function dayLabel(ts) {
    var d = new Date(ts);
    var today = new Date();
    var startOf = function (x) { return new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(); };
    var diff = Math.round((startOf(today) - startOf(d)) / 86400000);
    if (diff === 0) return 'Bugün';
    if (diff === 1) return 'Dün';
    return dateFmt.format(d);
  }

  function formatTime(ts) {
    return timeFmt.format(new Date(ts));
  }

  function isOwn(msg) {
    return !!(state.user && msg.username === state.user.username);
  }

  function nearBottom() {
    var c = els.messages;
    return c.scrollHeight - c.scrollTop - c.clientHeight < 140;
  }

  function scrollToBottom() {
    requestAnimationFrame(function () {
      els.messages.scrollTop = els.messages.scrollHeight;
    });
  }

  function appendDaySeparator(ts) {
    var sep = el('div', 'day-sep');
    sep.appendChild(el('span', null, dayLabel(ts)));
    els.messages.appendChild(sep);
  }

  function renderMessage(msg, history) {
    var prev = state.lastMsg;
    var stick = nearBottom();

    if (!prev || dayKey(prev.time) !== dayKey(msg.time)) {
      appendDaySeparator(msg.time);
    }

    if (msg.type === 'system') {
      els.messages.appendChild(el('div', 'system-msg', msg.text));
      state.lastMsg = msg;
      if (!history && stick) scrollToBottom();
      return;
    }

    var own = isOwn(msg);
    var grouped = !!prev && prev.type === 'user' && prev.username === msg.username &&
      msg.time - prev.time < 3 * 60000 && dayKey(prev.time) === dayKey(msg.time);

    var row = el('div', 'msg' + (own ? ' own' : '') + (grouped ? ' grouped' : ''));
    row.dataset.id = msg.id;
    row.appendChild(avatarNode(msg.username, msg.color));

    var body = el('div', 'msg-body');
    var meta = el('div', 'msg-meta');
    meta.appendChild(el('strong', 'msg-name', own ? 'Sen' : msg.username));
    meta.appendChild(el('span', 'msg-time', formatTime(msg.time)));
    body.appendChild(meta);
    body.appendChild(el('div', 'bubble', msg.text));
    row.appendChild(body);

    els.messages.appendChild(row);
    state.lastMsg = msg;

    if (!history && (own || stick)) scrollToBottom();
  }

  function renderHistory(list) {
    els.messages.innerHTML = '';
    state.lastMsg = null;
    if (!list || !list.length) {
      els.messages.appendChild(el('div', 'empty-state', 'Bu odada henüz mesaj yok. İlk mesajı sen yaz!'));
      return;
    }
    list.forEach(function (m) { renderMessage(m, true); });
    scrollToBottom();
  }

  function renderChannels() {
    els.channelList.innerHTML = '';
    state.channels.forEach(function (ch) {
      var active = ch.id === state.channel;
      var btn = el('button', 'channel' + (active ? ' active' : ''));
      btn.type = 'button';
      btn.appendChild(el('span', 'hash', '#'));
      btn.appendChild(el('span', 'channel-name', ch.name));
      var unread = state.unread[ch.id] || 0;
      if (!active && unread > 0) {
        btn.appendChild(el('span', 'badge', unread > 99 ? '99+' : String(unread)));
      }
      btn.addEventListener('click', function () { switchChannel(ch.id); });
      els.channelList.appendChild(btn);
    });
  }

  function renderOnline() {
    els.onlineList.innerHTML = '';
    els.onlineCount.textContent = String(state.online.length);
    var sorted = state.online.slice().sort(function (a, b) {
      return a.username.localeCompare(b.username, 'tr');
    });
    sorted.forEach(function (u) {
      var li = el('li', 'online-user');
      var wrap = el('div', 'online-avatar-wrap');
      wrap.appendChild(avatarNode(u.username, u.color, 'small'));
      wrap.appendChild(el('span', 'presence-dot'));
      li.appendChild(wrap);

      var info = el('div', 'online-info');
      var isMe = state.user && u.username === state.user.username;
      info.appendChild(el('strong', null, u.username + (isMe ? ' (sen)' : '')));
      var ch = state.channels.find(function (c) { return c.id === u.channel; });
      info.appendChild(el('span', null, ch ? '#' + ch.name : ''));
      li.appendChild(info);
      els.onlineList.appendChild(li);
    });
  }

  function updateHeader() {
    var ch = state.channels.find(function (c) { return c.id === state.channel; });
    els.channelTitle.textContent = ch ? '# ' + ch.name : '# ' + state.channel;
    els.channelTopic.textContent = ch ? ch.topic : '';
    els.msgInput.placeholder = ch ? '#' + ch.name + ' odasına yaz…' : 'Mesaj yaz…';
  }

  function updateConn(online) {
    els.connBanner.classList.toggle('hidden', online);
    els.connStatus.classList.toggle('offline', !online);
    els.connText.textContent = online ? 'Çevrimiçi' : 'Bağlantı yok';
    els.sendBtn.disabled = !online;
  }

  function openSidebar() { els.app.classList.add('sidebar-open'); }
  function closeSidebar() { els.app.classList.remove('sidebar-open'); }

  function renderTyping() {
    var names = Array.from(state.typing.keys());
    if (!names.length) {
      els.typingIndicator.classList.add('hidden');
      return;
    }
    var text;
    if (names.length === 1) text = names[0] + ' yazıyor';
    else if (names.length === 2) text = names[0] + ' ve ' + names[1] + ' yazıyor';
    else text = names.length + ' kişi yazıyor';
    els.typingText.textContent = text + '…';
    els.typingIndicator.classList.remove('hidden');
  }

  function setTyping(name) {
    var existing = state.typing.get(name);
    if (existing) clearTimeout(existing);
    var timer = setTimeout(function () {
      state.typing.delete(name);
      renderTyping();
    }, 4000);
    state.typing.set(name, timer);
    renderTyping();
  }

  function clearTyping(name) {
    var timer = state.typing.get(name);
    if (timer) clearTimeout(timer);
    if (state.typing.delete(name)) renderTyping();
  }

  function resetTyping() {
    state.typing.forEach(function (timer) { clearTimeout(timer); });
    state.typing.clear();
    renderTyping();
  }

  function switchChannel(id) {
    closeSidebar();
    if (id === state.channel) return;
    if (!state.user) return;

    socket.emit('channel:switch', { channel: id }, function (res) {
      if (!res || !res.ok) return;
      state.channel = res.channel;
      state.unread[state.channel] = 0;
      resetTyping();
      renderChannels();
      updateHeader();
      renderHistory(res.history);
    });
  }

  function setLoginBusy(busy) {
    state.joining = busy;
    els.loginBtn.disabled = busy;
  }

  function join(username, channel, silent, done) {
    if (!socket.connected) {
      if (done) done({ ok: false, error: 'Sunucuya bağlanılıyor, lütfen bir an bekleyin…' });
      return;
    }
    socket.timeout(6000).emit('join', {
      username: username,
      channel: channel,
      silent: silent
    }, function (err, res) {
      if (err || !res) {
        if (done) done({ ok: false, error: 'Sunucuya ulaşılamadı. Yeniden deneyin.' });
        return;
      }
      if (done) done(res);
    });
  }

  function enterApp(res) {
    state.user = res.user;
    state.channels = res.channels || [];
    state.channel = res.user.channel;
    state.online = res.online || [];
    state.unread = {};

    els.loginScreen.classList.add('hidden');
    els.app.classList.remove('hidden');

    els.meName.textContent = res.user.username;
    els.meAvatar.textContent = initials(res.user.username);
    els.meAvatar.style.background = res.user.color;

    updateConn(true);
    renderChannels();
    updateHeader();
    renderOnline();
    renderHistory(res.history);
    try { localStorage.setItem('muhabbet:name', res.user.username); } catch (e) {}
    els.msgInput.focus();
  }

  els.loginForm.addEventListener('submit', function (e) {
    e.preventDefault();
    if (state.joining) return;
    var username = els.nickname.value.replace(/\s+/g, ' ').trim();
    els.loginError.textContent = '';

    if (username.length < 2) {
      els.loginError.textContent = 'Takma adın en az 2 karakter olmalı.';
      els.nickname.focus();
      return;
    }

    setLoginBusy(true);
    join(username, 'genel', false, function (res) {
      setLoginBusy(false);
      if (!res.ok) {
        els.loginError.textContent = res.error || 'Sohbete katılınamadı.';
        els.nickname.focus();
        return;
      }
      enterApp(res);
    });
  });

  els.leaveBtn.addEventListener('click', function () {
    stopTyping();
    socket.disconnect();
    window.location.reload();
  });

  function autoGrow() {
    els.msgInput.style.height = 'auto';
    els.msgInput.style.height = Math.min(els.msgInput.scrollHeight, 120) + 'px';
  }

  function stopTyping() {
    clearTimeout(state.typingTimer);
    if (state.typingSent && socket.connected) socket.emit('typing', { typing: false });
    state.typingSent = false;
  }

  function sendMessage() {
    var text = els.msgInput.value.trim();
    if (!text || !state.user || !socket.connected) return;

    socket.emit('message:send', { text: text }, function (res) {
      if (res && !res.ok && res.error) {
        els.connBanner.textContent = res.error;
        els.connBanner.classList.remove('hidden');
        setTimeout(function () { updateConn(socket.connected); }, 2500);
      }
    });

    els.msgInput.value = '';
    autoGrow();
    stopTyping();
    els.msgInput.focus();
  }

  els.composer.addEventListener('submit', function (e) {
    e.preventDefault();
    sendMessage();
  });

  els.msgInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  });

  els.msgInput.addEventListener('input', function () {
    autoGrow();
    if (!state.user || !socket.connected) return;
    if (els.msgInput.value.trim()) {
      if (!state.typingSent) {
        state.typingSent = true;
        socket.emit('typing', { typing: true });
      }
      clearTimeout(state.typingTimer);
      state.typingTimer = setTimeout(stopTyping, 1500);
    } else {
      stopTyping();
    }
  });

  EMOJIS.forEach(function (emoji) {
    var btn = el('button', 'emoji', emoji);
    btn.type = 'button';
    btn.addEventListener('click', function () {
      var input = els.msgInput;
      var start = input.selectionStart == null ? input.value.length : input.selectionStart;
      var end = input.selectionEnd == null ? input.value.length : input.selectionEnd;
      input.value = input.value.slice(0, start) + emoji + input.value.slice(end);
      input.focus();
      try {
        input.selectionStart = input.selectionEnd = start + emoji.length;
      } catch (e) {}
      autoGrow();
      els.emojiPanel.classList.add('hidden');
    });
    els.emojiPanel.appendChild(btn);
  });

  els.emojiBtn.addEventListener('click', function (e) {
    e.stopPropagation();
    els.emojiPanel.classList.toggle('hidden');
  });

  document.addEventListener('click', function (e) {
    if (!els.emojiPanel.classList.contains('hidden') &&
        !els.emojiPanel.contains(e.target) &&
        e.target !== els.emojiBtn) {
      els.emojiPanel.classList.add('hidden');
    }
  });

  els.menuBtn.addEventListener('click', openSidebar);
  els.sidebarOverlay.addEventListener('click', closeSidebar);
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      els.emojiPanel.classList.add('hidden');
      closeSidebar();
    }
  });

  socket.on('connect', function () {
    updateConn(true);
    if (!state.user) return;

    join(state.user.username, state.channel, true, function (res) {
      if (res && res.ok) {
        state.user = res.user;
        state.channel = res.user.channel;
        state.online = res.online || [];
        renderOnline();
        renderChannels();
        updateHeader();
        renderHistory(res.history);
      } else {
        state.user = null;
        els.app.classList.add('hidden');
        els.loginScreen.classList.remove('hidden');
        els.loginError.textContent = (res && res.error) || 'Tekrar giriş yapın.';
      }
    });
  });

  socket.on('disconnect', function () {
    updateConn(false);
  });

  socket.on('presence', function (list) {
    state.online = list || [];
    if (state.user) renderOnline();
  });

  socket.on('message:new', function (msg) {
    if (!state.user) return;

    if (msg.channel === state.channel) {
      renderMessage(msg, false);
      if (msg.type === 'user' && !isOwn(msg)) clearTyping(msg.username);
      return;
    }

    if (msg.type === 'user') {
      state.unread[msg.channel] = (state.unread[msg.channel] || 0) + 1;
      renderChannels();
    }
  });

  socket.on('typing', function (data) {
    if (!data || !state.user) return;
    if (data.channel !== state.channel) return;
    if (data.username === state.user.username) return;
    if (data.typing) setTyping(data.username);
    else clearTyping(data.username);
  });

  try {
    var saved = localStorage.getItem('muhabbet:name');
    if (saved && !els.nickname.value) els.nickname.value = saved;
  } catch (e) {}

  els.nickname.focus();
})();
