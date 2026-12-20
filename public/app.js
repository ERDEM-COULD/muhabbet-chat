(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const EMOJIS = ['😀', '😂', '🥰', '😎', '🤔', '😅', '😭', '😡', '👍', '👏', '🙏', '🔥', '❤️', '✨', '🎉', '☕', '🚀', '🎮', '🎧', '🎬', '🍕', '🌙', '☀️', '💯'];

  const S = {
    token: '',
    user: null,
    conversations: [],
    convId: null,
    conv: null,
    messages: [],
    online: new Set(),
    users: new Map(),
    typing: new Map(),
    typingSent: false,
    typingTimer: null,
    msgSearch: '',
    editingId: null,
    verifyEmail: '',
    cfg: { vapidPublicKey: '', emailConfigured: false, iceServers: null },
    call: null,
    socket: null,
    deferredInstall: null,
    refreshTimer: null,
    myFriendCode: '',
    deviceId: '',
  };

  try { S.token = localStorage.getItem('muhabbet:token') || ''; } catch (e) {}

  function getDeviceId() {
    try {
      let d = localStorage.getItem('muhabbet:device');
      if (!d) {
        d = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : (Math.random().toString(36).slice(2) + Date.now().toString(36));
        localStorage.setItem('muhabbet:device', d);
      }
      return d;
    } catch (e) { return ''; }
  }
  S.deviceId = getDeviceId();

  /* ================================================================ API */

  async function api(path, opts) {
    opts = opts || {};
    const headers = { 'Content-Type': 'application/json' };
    if (S.token) headers.Authorization = 'Bearer ' + S.token;
    if (S.deviceId) headers['X-Device-Id'] = S.deviceId;
    let res;
    try {
      res = await fetch('/api' + path, {
        method: opts.method || 'GET',
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      });
    } catch (e) {
      throw new Error('Sunucuya ulaşılamadı. İnternetini kontrol et.');
    }
    let data = {};
    try { data = await res.json(); } catch (e) {}
    if (!res.ok) {
      const err = new Error(data.error || ('İstek başarısız (' + res.status + ').'));
      err.status = res.status;
      err.code = data.code;
      if (res.status === 401 && !opts.noLogout) forceLogout(data.error || 'Tekrar giriş yap.');
      throw err;
    }
    return data;
  }

  /* ============================================================ yardımcı */

  function initials(name) {
    return String(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w.charAt(0)).join('').toLocaleUpperCase('tr-TR') || '?';
  }
  function fmtTime(ts) { return new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit' }).format(new Date(ts)); }
  function fmtListTime(ts) {
    const d = new Date(ts);
    const t = new Date();
    if (d.toDateString() === t.toDateString()) return fmtTime(ts);
    return new Intl.DateTimeFormat('tr-TR', { day: '2-digit', month: '2-digit' }).format(d);
  }
  function dayKey(ts) { const d = new Date(ts); return d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate(); }
  function dayLabel(ts) {
    const d = new Date(ts);
    const t = new Date();
    const start = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const diff = Math.round((start(t) - start(d)) / 86400000);
    if (diff === 0) return 'Bugün';
    if (diff === 1) return 'Dün';
    return new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' }).format(d);
  }

  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.add('hidden'), 3200);
  }

  function showBanner(msg, ms) {
    const b = $('banner');
    b.textContent = msg;
    b.classList.remove('hidden');
    clearTimeout(showBanner._t);
    showBanner._t = setTimeout(() => b.classList.add('hidden'), ms || 10000);
  }

  function userById(id) { return S.users.get(id) || null; }
  function cacheUsers(list) { (list || []).forEach((u) => { if (u && u.id) S.users.set(u.id, u); }); }

  function avatarHtml(u, cls) {
    cls = cls || '';
    if (!u) return '<span class="avatar ' + cls + '" style="background:#9ca3af">?</span>';
    const color = u.color || '#6366f1';
    const content = u.avatar ? '<img src="' + esc(u.avatar) + '" alt="">' : esc(initials(u.fullName || (u.firstName || '') + ' ' + (u.lastName || '')));
    return '<span class="avatar ' + cls + '" style="background:' + esc(color) + '">' + content + '</span>';
  }
  function dotHtml(u) {
    if (!u || !u.showOnline) return '';
    return '<span class="presence-dot ' + (S.online.has(u.id) ? 'online' : 'offline') + '"></span>';
  }
  function avatarWithDot(u, cls) {
    return '<span class="avatar-wrap">' + avatarHtml(u, cls) + dotHtml(u) + '</span>';
  }
  function groupAvatarHtml(conv, cls) {
    cls = cls || '';
    if (conv.avatar) return '<span class="avatar ' + cls + '"><img src="' + esc(conv.avatar) + '" alt=""></span>';
    return '<span class="avatar group ' + cls + '">' + esc(initials(conv.name || 'Grup')) + '</span>';
  }

  function currentConv() { return S.conversations.find((c) => c.id === S.convId) || null; }
  function otherMember(conv) {
    if (!conv || conv.type !== 'dm') return null;
    return conv.members.find((m) => m.id !== S.user.id) || null;
  }
  function convTitle(conv) {
    if (!conv) return '';
    if (conv.type === 'group') return conv.name;
    const o = otherMember(conv);
    return o ? o.fullName : 'Kişisel sohbet';
  }
  function convAvatarHtml(conv, cls) {
    if (conv.type === 'group') return groupAvatarHtml(conv, cls);
    return avatarWithDot(otherMember(conv), cls);
  }
  function isAdminOf(conv) { return !!(conv && conv.admins && conv.admins.includes(S.user.id)); }

  function replaceConv(view) {
    const i = S.conversations.findIndex((c) => c.id === view.id);
    if (i >= 0) S.conversations[i] = view; else S.conversations.push(view);
    S.conversations.sort((a, b) => {
      const ta = a.lastMessage ? a.lastMessage.time : a.createdAt;
      const tb = b.lastMessage ? b.lastMessage.time : b.createdAt;
      return tb - ta;
    });
  }

  function readImageResized(file, maxSize, cb) {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        cv.getContext('2d').drawImage(img, 0, 0, w, h);
        try { cb(cv.toDataURL('image/jpeg', 0.85)); } catch (e) { cb(null); }
      };
      img.onerror = () => cb(null);
      img.src = reader.result;
    };
    reader.onerror = () => cb(null);
    reader.readAsDataURL(file);
  }

  /* ============================================================ oturum */

  function showAuthTab(mode) {
    $('tabLogin').classList.toggle('active', mode === 'login');
    $('tabRegister').classList.toggle('active', mode === 'register');
    $('loginForm').classList.toggle('hidden', mode !== 'login');
    $('registerForm').classList.toggle('hidden', mode !== 'register');
    $('verifyForm').classList.add('hidden');
    $('authTabs').classList.remove('hidden');
    $('authSub').textContent = mode === 'login'
      ? 'Hesabına giriş yap ve sohbete devam et.'
      : 'Yeni bir hesap oluştur. E-posta adresin kod ile doğrulanır.';
    $('loginError').textContent = '';
    $('regError').textContent = '';
  }

  function setAuthNotice(msg, type) {
    const n = $('authNotice');
    if (!msg) { n.classList.add('hidden'); n.textContent = ''; return; }
    n.className = 'notice' + (type ? ' ' + type : '');
    n.textContent = msg;
  }

  function showAuth(msg) {
    closeModal();
    $('app').classList.add('hidden');
    $('authScreen').classList.remove('hidden');
    showAuthTab('login');
    setAuthNotice(msg || '');
    updateInstallNote();
  }

  function forceLogout(msg) {
    S.token = '';
    try { localStorage.removeItem('muhabbet:token'); } catch (e) {}
    if (S.socket) { S.socket.removeAllListeners(); S.socket.disconnect(); S.socket = null; }
    S.user = null; S.conversations = []; S.convId = null; S.conv = null; S.messages = [];
    S.online = new Set(); S.users = new Map(); S.typing.clear(); S.editingId = null; S.msgSearch = '';
    if (S.call) cleanupCall();
    closeModal();
    showAuth(msg || '');
  }

  async function logout() {
    try { await api('/logout', { method: 'POST', body: {}, noLogout: true }); } catch (e) {}
    forceLogout('Çıkış yaptın.');
  }

  function showDevNote(id, devCode) {
    const n = $(id);
    if (!n) return;
    if (devCode) {
      n.className = 'notice warn';
      n.innerHTML = 'E-posta servisi bağlı değil. Doğrulama kodun: <b>' + esc(devCode) + '</b>';
    } else {
      n.className = 'notice hidden';
      n.textContent = '';
    }
  }

  function showVerify(email, devCode) {
    $('authTabs').classList.add('hidden');
    $('loginForm').classList.add('hidden');
    $('registerForm').classList.add('hidden');
    $('verifyForm').classList.remove('hidden');
    $('authSub').textContent = 'E-posta adresini doğrula.';
    $('verifyText').textContent = email + ' adresine 6 haneli bir doğrulama kodu gönderdik. Kodu aşağıya gir.';
    S.verifyEmail = email;
    $('verifyCode').value = '';
    $('verifyError').textContent = '';
    showDevNote('verifyDevNote', devCode);
    $('verifyCode').focus();
  }

  function renderMe() {
    $('meAvatarWrap').innerHTML = avatarWithDot(S.user, 'small');
    $('meName').textContent = S.user.fullName;
  }

  /* ============================================================ uygulama */

  function showApp() {
    $('authScreen').classList.add('hidden');
    $('app').classList.remove('hidden');
    renderMe();
    renderMessages();
    updateChatHeader();
    renderConvList();
    connectSocket();
    loadConversations();
  }

  function enterApp() {
    cacheUsers(S.user.friendsList || []);
    cacheUsers(S.user.blockedList || []);
    showApp();
    // Uygulama açılınca bildirim iznini iste ve cihazı bildirimlere kaydet.
    setTimeout(syncPushOnStart, 600);
  }

  function openSidebar() { $('app').classList.add('sidebar-open'); }
  function closeSidebar() { $('app').classList.remove('sidebar-open'); }

  /* --------------------------------------------------------- sohbet listesi */

  function renderConvList() {
    const q = ($('convSearch').value || '').trim().toLocaleLowerCase('tr-TR');
    const list = S.conversations.filter((c) => {
      if (!q) return true;
      const t = convTitle(c).toLocaleLowerCase('tr-TR');
      if (t.includes(q)) return true;
      if (c.type === 'group') return c.members.some((m) => (m.fullName || '').toLocaleLowerCase('tr-TR').includes(q));
      return false;
    });
    if (!list.length) {
      $('convList').innerHTML = '<div class="conv-empty">' + (q ? 'Aramaya uygun sohbet yok.' : 'Henüz sohbet yok.<br>Kişisel sohbet veya grup başlat.') + '</div>';
      return;
    }
    $('convList').innerHTML = list.map((c) => {
      let preview;
      const last = c.lastMessage;
      if (last) {
        if (last.deleted) preview = 'Bu mesaj silindi';
        else {
          let prefix = '';
          if (c.type === 'group') {
            const a = userById(last.userId);
            prefix = (last.userId === S.user.id ? 'Sen' : (a ? a.firstName : 'Biri')) + ': ';
            if (last.to && last.to.length) prefix += 'özel · ';
          }
          preview = prefix + last.text.replace(/\s+/g, ' ');
        }
      } else preview = c.type === 'group' ? 'Grup oluşturuldu' : 'İlk mesajı sen yaz';
      const badge = c.unread ? '<span class="unread-badge">' + (c.unread > 99 ? '99+' : c.unread) + '</span>' : '';
      return '<div class="conv-item' + (c.id === S.convId ? ' active' : '') + '" data-id="' + c.id + '">' +
        convAvatarHtml(c, '') +
        '<div class="conv-info"><div class="conv-top"><span class="conv-name">' + esc(convTitle(c)) + '</span><span class="conv-time">' + (last ? fmtListTime(last.time) : '') + '</span></div>' +
        '<div class="conv-bottom"><span class="conv-sub">' + esc(preview) + '</span>' + (c.muted ? '<span class="muted-mark">🔕</span>' : '') + badge + '</div></div></div>';
    }).join('');
  }

  function updateChatHeader() {
    const c = currentConv();
    const titleEl = $('chatName');
    const subEl = $('chatSub');
    if (!c) {
      $('chatAvatarWrap').innerHTML = '';
      titleEl.textContent = 'Muhabbet';
      subEl.textContent = 'Bir sohbet seç';
      $('chatMuteBtn').classList.add('hidden');
      $('chatInfoBtn').classList.add('hidden');
      $('callAudioBtn').classList.add('hidden');
      $('callVideoBtn').classList.add('hidden');
      $('composer').classList.add('hidden');
      $('composerLock').classList.add('hidden');
      return;
    }
    $('chatAvatarWrap').innerHTML = convAvatarHtml(c, 'small');
    titleEl.textContent = convTitle(c);
    let sub = '';
    if (c.type === 'dm') {
      const o = otherMember(c);
      if (o && o.showOnline) sub = S.online.has(o.id) ? 'Çevrimiçi' : 'Çevrimdışı';
    } else {
      sub = c.members.length + ' üye';
      if (c.adminsOnly) sub += ' · sadece yöneticiler yazabilir';
      if (c.myBan) sub += ' · mesaj yasağın var';
    }
    subEl.textContent = sub;
    const mute = $('chatMuteBtn');
    mute.classList.remove('hidden');
    mute.classList.toggle('active', !!c.muted);
    mute.textContent = c.muted ? '🔕' : '🔔';
    const info = $('chatInfoBtn');
    info.classList.remove('hidden');
    info.textContent = c.type === 'group' ? 'ℹ' : '👤';
    info.title = c.type === 'group' ? 'Grup bilgisi' : 'Kişi bilgisi';
    // Sesli / görüntülü arama kişisel sohbetlerde açık.
    const callPeer = c.type === 'dm' ? otherMember(c) : null;
    const canCall = !!(callPeer && callSupported());
    $('callAudioBtn').classList.toggle('hidden', !canCall);
    $('callVideoBtn').classList.toggle('hidden', !canCall);
    // Dar ekranlarda kişisel sohbette bilgi düğmesi gizlenir (kişi kartında zaten var).
    info.classList.toggle('hide-narrow', c.type === 'dm');
    const locked = c.type === 'group' && (c.myBan || (c.adminsOnly && !isAdminOf(c)));
    $('composer').classList.toggle('hidden', locked);
    const cl = $('composerLock');
    cl.classList.toggle('hidden', !locked);
    if (locked) cl.textContent = c.myBan ? 'Bu grupta mesaj gönderme yasağın var.' : 'Bu grupta sadece yöneticiler mesaj gönderebilir.';
    $('msgInput').placeholder = c.type === 'group' ? (c.name + ' grubuna yaz… (/msg ile özel)' ) : 'Mesaj yaz…';
  }

  /* ------------------------------------------------------------- mesajlar */

  function receiptText(c, m) {
    const eligible = (m.to && m.to.length)
      ? m.to.slice()
      : c.members.map((x) => x.id).filter((id) => id !== S.user.id);
    if (!eligible.length) return '';
    const readers = eligible.filter((id) => m.readBy && m.readBy[id]);
    if (c.type === 'dm') return readers.length ? 'Görüldü' : 'İletildi';
    return readers.length ? 'Görüldü (' + readers.length + '/' + eligible.length + ')' : 'İletildi';
  }

  function renderMessages() {
    const box = $('messages');
    const c = currentConv();
    if (!c) {
      box.innerHTML = '<div class="empty-chat"><div class="empty-icon">💬</div><h3>Hoş geldin!</h3><p>Soldan bir sohbet seç veya yeni bir kişisel sohbet ya da grup başlat.</p></div>';
      return;
    }
    let list = S.messages.slice();
    if (S.msgSearch) {
      const q = S.msgSearch.toLocaleLowerCase('tr-TR');
      list = list.filter((m) => !m.deleted && m.text.toLocaleLowerCase('tr-TR').includes(q));
    }
    if (!list.length) {
      box.innerHTML = '<div class="empty-state">' + (S.msgSearch ? 'Aramaya uygun mesaj bulunamadı.' : 'Bu sohbette henüz mesaj yok. İlk mesajı sen yaz!') + '</div>';
      return;
    }
    let html = '';
    let prev = null;
    let lastDay = '';
    list.forEach((m) => {
      if (m.deleted) { html += '<div class="msg-tomb">Bu mesaj silindi</div>'; prev = null; return; }
      const dk = dayKey(m.time);
      if (dk !== lastDay) {
        html += '<div class="day-sep"><span>' + esc(dayLabel(m.time)) + '</span></div>';
        lastDay = dk;
        prev = null;
      }
      const own = m.userId === S.user.id;
      const author = own ? S.user : (userById(m.userId) || { fullName: 'Bilinmeyen', color: '#9ca3af' });
      const grouped = !!(prev && prev.userId === m.userId && (m.time - prev.time) < 3 * 60000);
      html += '<div class="msg' + (own ? ' own' : '') + (grouped ? ' grouped' : '') + '" data-id="' + m.id + '">';
      html += '<span class="msg-avatar" data-uid="' + esc(m.userId) + '">' + avatarHtml(author, 'small') + '</span>';
      html += '<div class="msg-body">';
      html += '<div class="msg-meta"><strong class="msg-name" data-uid="' + esc(m.userId) + '">' + esc(own ? 'Sen' : author.fullName) + '</strong><span class="msg-time">' + fmtTime(m.time) + '</span></div>';
      if (S.editingId === m.id) {
        html += '<div class="msg-edit-box"><textarea id="editInput" maxlength="2000">' + esc(m.text) + '</textarea><div class="edit-btns"><button type="button" class="btn-sm" data-act="edit-cancel">Vazgeç</button><button type="button" class="btn-sm primary" data-act="edit-save" data-id="' + m.id + '">Kaydet</button></div></div>';
      } else {
        let priv = '';
        if (m.to && m.to.length) {
          priv = '<div class="priv-tag">Özel · ' + esc(m.to.map((id) => { const u = userById(id); return u ? u.firstName : '?'; }).join(', ')) + '</div>';
        }
        html += '<div class="bubble">' + priv + esc(m.text) + (m.editedAt ? ' <span class="edited-tag">(düzenlendi)</span>' : '') + '</div>';
      }
      if (own) {
        const r = receiptText(c, m);
        if (r) html += '<div class="receipt">' + esc(r) + '</div>';
        if (S.editingId !== m.id) {
          html += '<div class="msg-actions"><button type="button" data-act="edit" data-id="' + m.id + '">✎ Düzenle</button><button type="button" data-act="delete" data-id="' + m.id + '">🗑 Sil</button></div>';
        }
      }
      html += '</div></div>';
      prev = m;
    });
    box.innerHTML = html;
    if (!S.editingId) requestAnimationFrame(() => { box.scrollTop = box.scrollHeight; });
  }

  function upsertMessage(m) {
    if (!m) return;
    const i = S.messages.findIndex((x) => x.id === m.id);
    if (i >= 0) S.messages[i] = m; else S.messages.push(m);
    S.messages.sort((a, b) => a.time - b.time);
  }

  function markRead() {
    const c = currentConv();
    if (!c || !S.convId) return;
    if (c.unread) { c.unread = 0; renderConvList(); }
    api('/conversations/' + S.convId + '/read', { method: 'POST', body: {} }).catch(() => {});
  }

  async function openConv(id) {
    if (!S.user) return;
    S.convId = id;
    S.editingId = null;
    S.msgSearch = '';
    S.typing.clear();
    renderTyping();
    $('msgSearch').value = '';
    $('chatSearchBar').classList.add('hidden');
    closeSidebar();
    renderConvList();
    try {
      const d = await api('/conversations/' + id + '/messages');
      if (S.convId !== id) return;
      S.messages = d.messages || [];
      S.conv = d.conversation;
      cacheUsers(d.conversation.members);
      replaceConv(d.conversation);
      updateChatHeader();
      renderMessages();
      markRead();
      sendClientState();
    } catch (e) {
      toast(e.message);
      S.convId = null; S.conv = null; S.messages = [];
      updateChatHeader(); renderMessages();
    }
  }

  async function loadConversations() {
    if (!S.user) return;
    try {
      const d = await api('/conversations');
      S.conversations = d.conversations || [];
      S.conversations.forEach((c) => cacheUsers(c.members));
      if (S.convId) {
        const cur = S.conversations.find((c) => c.id === S.convId);
        if (cur) S.conv = cur;
        else { S.convId = null; S.conv = null; S.messages = []; renderMessages(); }
      }
      renderConvList();
      updateChatHeader();
    } catch (e) {}
  }

  function scheduleConvRefresh() {
    clearTimeout(S.refreshTimer);
    S.refreshTimer = setTimeout(loadConversations, 250);
  }

  async function refreshMe() {
    try {
      const d = await api('/me');
      S.user = d.user;
      cacheUsers(S.user.friendsList || []);
      cacheUsers(S.user.blockedList || []);
      renderMe();
      updateChatHeader();
    } catch (e) {}
  }

  /* --------------------------------------------------------------- yazıyor */

  function renderTyping() {
    const names = [];
    S.typing.forEach((t) => { if (t.convId === S.convId) names.push(t.name.split(' ')[0]); });
    const el = $('typingIndicator');
    if (!names.length) { el.classList.add('hidden'); return; }
    let text;
    if (names.length === 1) text = names[0] + ' yazıyor';
    else if (names.length === 2) text = names[0] + ' ve ' + names[1] + ' yazıyor';
    else text = names.length + ' kişi yazıyor';
    $('typingText').textContent = text + '…';
    el.classList.remove('hidden');
  }
  function setTyping(convId, userId, name) {
    const key = convId + ':' + userId;
    const old = S.typing.get(key);
    if (old) clearTimeout(old.timer);
    const timer = setTimeout(() => { S.typing.delete(key); renderTyping(); }, 4500);
    S.typing.set(key, { convId, userId, name, timer });
    renderTyping();
  }
  function clearTypingFor(convId, userId) {
    const key = convId + ':' + userId;
    const t = S.typing.get(key);
    if (t) { clearTimeout(t.timer); S.typing.delete(key); renderTyping(); }
  }

  function stopTyping() {
    clearTimeout(S.typingTimer);
    if (S.typingSent && S.socket && S.socket.connected) S.socket.emit('typing', { convId: S.convId, typing: false });
    S.typingSent = false;
  }

  /* --------------------------------------------------------------- mesajlar */

  async function sendMessage() {
    const c = currentConv();
    if (!c || !S.convId) return;
    const text = $('msgInput').value.trim();
    if (!text) return;
    stopTyping();
    try {
      const d = await api('/conversations/' + S.convId + '/messages', { method: 'POST', body: { text } });
      $('msgInput').value = '';
      autoGrow();
      upsertMessage(d.message);
      if (!S.editingId) renderMessages();
      scheduleConvRefresh();
    } catch (e) {
      toast(e.message);
    }
  }

  async function saveEdit(id) {
    const ta = $('editInput');
    if (!ta) return;
    const text = ta.value.trim();
    if (!text) { toast('Mesaj boş olamaz.'); return; }
    try {
      const d = await api('/messages/' + S.convId + '/' + id, { method: 'PATCH', body: { text } });
      S.editingId = null;
      upsertMessage(d.message);
      renderMessages();
      scheduleConvRefresh();
    } catch (e) { toast(e.message); }
  }

  async function deleteMessage(id) {
    try {
      const d = await api('/messages/' + S.convId + '/' + id, { method: 'DELETE' });
      S.editingId = null;
      upsertMessage(d.message);
      renderMessages();
      scheduleConvRefresh();
    } catch (e) { toast(e.message); }
  }

  /* ---------------------------------------------------------- modallar */

  let modalEscBound = false;

  function closeModal() { $('modalRoot').innerHTML = ''; }
  function openModal(opts) {
    closeModal();
    const ov = document.createElement('div');
    ov.className = 'modal-overlay';
    ov.innerHTML = '<div class="modal ' + (opts.cls || '') + '"><div class="modal-head"><h3>' + esc(opts.title || '') + '</h3><button type="button" class="icon-btn light modal-close" aria-label="Kapat">✕</button></div><div class="modal-body">' + (opts.body || '') + '</div>' + (opts.footer ? '<div class="modal-foot">' + opts.footer + '</div>' : '') + '</div>';
    $('modalRoot').appendChild(ov);
    ov.addEventListener('click', (e) => { if (e.target === ov) closeModal(); });
    ov.querySelector('.modal-close').addEventListener('click', closeModal);
    if (!modalEscBound) {
      modalEscBound = true;
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { closeModal(); $('emojiPanel').classList.add('hidden'); closeSidebar(); }
      });
    }
    return ov;
  }

  function switchRow(id, title, desc, checked, disabled) {
    return '<label class="switch-row"><div><strong>' + esc(title) + '</strong><span class="desc">' + esc(desc) + '</span></div><span class="switch"><input type="checkbox" id="' + id + '"' + (checked ? ' checked' : '') + (disabled ? ' disabled' : '') + '><i></i></span></label>';
  }

  /* ---------------------------------------------------------- kullanıcı kartı */

  function openUserCard(uid) {
    if (!uid || !S.user) return;
    if (uid === S.user.id) { openSettings('profile'); return; }
    const u = userById(uid);
    if (!u) return;
    cacheUsers([u]);
    const isFriend = (S.user.friends || []).includes(uid);
    const isBlocked = (S.user.blocked || []).includes(uid);
    const ov = openModal({
      title: 'Profil',
      body: '<div style="text-align:center;padding:6px 0 12px">' + avatarWithDot(u, 'large') +
        '<h2 style="margin:10px 0 2px;font-size:19px">' + esc(u.fullName) + '</h2>' +
        (u.showOnline ? '<p class="hint" style="margin:0">' + (S.online.has(u.id) ? 'Şu an çevrimiçi' : 'Şu an çevrimdışı') + '</p>' : '') +
        '</div><div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;padding-bottom:6px">' +
        (isBlocked ? '' : '<button type="button" class="btn-sm primary" id="cardDm">Mesaj gönder</button>') +
        (isBlocked || !callSupported() ? '' : '<button type="button" class="btn-sm primary" id="cardCallAudio">📞 Sesli ara</button>') +
        (isBlocked || !callSupported() ? '' : '<button type="button" class="btn-sm primary" id="cardCallVideo">📹 Görüntülü ara</button>') +
        (isBlocked ? '' : '<button type="button" class="btn-sm" id="cardFriend">' + (isFriend ? 'Arkadaşlıktan çıkar' : 'Arkadaş ekle') + '</button>') +
        (isBlocked ? '<button type="button" class="btn-sm" id="cardUnblock">Engeli kaldır</button>' : '<button type="button" class="btn-sm danger" id="cardBlock">Engelle</button>') +
        '</div>',
    });
    const dm = ov.querySelector('#cardDm');
    if (dm) dm.addEventListener('click', () => startDm(uid));
    const ca = ov.querySelector('#cardCallAudio');
    if (ca) ca.addEventListener('click', () => callUser(uid, 'audio'));
    const cv = ov.querySelector('#cardCallVideo');
    if (cv) cv.addEventListener('click', () => callUser(uid, 'video'));
    const fr = ov.querySelector('#cardFriend');
    if (fr) fr.addEventListener('click', async () => {
      try {
        if (isFriend) {
          const d = await api('/friends/remove', { method: 'POST', body: { id: uid } });
          S.user = d.me; cacheUsers(S.user.friendsList || []); renderMe();
          toast('Arkadaşlıktan çıkarıldı.');
        } else {
          const d = await api('/friends/add', { method: 'POST', body: { userId: uid } });
          S.user = d.me; cacheUsers(S.user.friendsList || []); renderMe();
          toast('Arkadaş eklendi.');
        }
        openUserCard(uid);
      } catch (e) { toast(e.message); }
    });
    const blk = ov.querySelector('#cardBlock');
    if (blk) blk.addEventListener('click', async () => {
      if (!confirm(u.fullName + ' engellensin mi? Engellenen kişi sana mesaj atamaz, seni göremez ve seni gruba ekleyemez.')) return;
      try {
        const d = await api('/block', { method: 'POST', body: { id: uid } });
        S.user = d.me; cacheUsers(S.user.blockedList || []); renderMe();
        toast('Kişi engellendi.');
        await loadConversations();
        openUserCard(uid);
      } catch (e) { toast(e.message); }
    });
    const un = ov.querySelector('#cardUnblock');
    if (un) un.addEventListener('click', async () => {
      try {
        const d = await api('/block/remove', { method: 'POST', body: { id: uid } });
        S.user = d.me; cacheUsers(S.user.blockedList || []); renderMe();
        toast('Engel kaldırıldı.');
        openUserCard(uid);
      } catch (e) { toast(e.message); }
    });
  }

  async function startDm(uid) {
    try {
      const d = await api('/dm', { method: 'POST', body: { userId: uid } });
      closeModal();
      await loadConversations();
      openConv(d.conversation.id);
    } catch (e) { toast(e.message); }
  }

  /* ---------------------------------------------------------- yeni sohbet */

  function userActionRow(u, opts) {
    opts = opts || {};
    const isFriend = (S.user.friends || []).includes(u.id);
    let btns = '<button type="button" class="btn-sm primary" data-dm="' + u.id + '">Mesaj</button>';
    if (!opts.noAdd) btns += isFriend
      ? '<button type="button" class="btn-sm" disabled>Arkadaş</button>'
      : '<button type="button" class="btn-sm" data-addfriend="' + u.id + '">Arkadaş ekle</button>';
    return '<div class="user-row">' + avatarWithDot(u, 'small') +
      '<div class="u-info"><div class="u-name">' + esc(u.fullName) + '</div><div class="u-sub">' + (u.showOnline ? (S.online.has(u.id) ? 'Çevrimiçi' : 'Çevrimdışı') : '') + '</div></div>' +
      '<div class="u-actions">' + btns + '</div></div>';
  }

  function bindUserRows(root) {
    root.querySelectorAll('[data-dm]').forEach((b) => b.addEventListener('click', () => startDm(b.getAttribute('data-dm'))));
    root.querySelectorAll('[data-addfriend]').forEach((b) => b.addEventListener('click', async () => {
      try {
        const d = await api('/friends/add', { method: 'POST', body: { userId: b.getAttribute('data-addfriend') } });
        S.user = d.me; cacheUsers(S.user.friendsList || []); renderMe();
        toast('Arkadaş eklendi.');
        openNewChat();
      } catch (e) { toast(e.message); }
    }));
  }

  function openNewChat() {
    const friends = (S.user.friendsList || []).filter((u) => !(S.user.blocked || []).includes(u.id));
    const ov = openModal({
      title: 'Yeni sohbet',
      body: '<div class="field"><label for="userSearchInput">Kişi ara</label><input id="userSearchInput" type="text" placeholder="İsim veya arkadaşlık kodu" autocomplete="off"></div>' +
        '<div id="userSearchResults"></div>' +
        '<div class="section-title">Arkadaşların</div>' +
        '<div id="friendsPickList">' + (friends.length ? friends.map((f) => userActionRow(f, { noAdd: true })).join('') : '<p class="hint">Henüz arkadaşın yok. Ayarlar → Arkadaşlar bölümünden kod ile ekleyebilirsin.</p>') + '</div>',
    });
    bindUserRows(ov);
    let t = null;
    ov.querySelector('#userSearchInput').addEventListener('input', function () {
      clearTimeout(t);
      const v = this.value.trim();
      const box = ov.querySelector('#userSearchResults');
      if (v.length < 2) { box.innerHTML = ''; return; }
      t = setTimeout(async () => {
        try {
          const d = await api('/users/search?q=' + encodeURIComponent(v));
          cacheUsers(d.users);
          const list = d.users.filter((u) => !(S.user.blocked || []).includes(u.id));
          box.innerHTML = list.length ? '<div class="section-title">Sonuçlar</div>' + list.map((u) => userActionRow(u)).join('') : '<p class="hint">Kimse bulunamadı.</p>';
          bindUserRows(box);
        } catch (e) { box.innerHTML = '<p class="hint">' + esc(e.message) + '</p>'; }
      }, 250);
    });
  }

  /* ---------------------------------------------------------- yeni grup */

  function openNewGroup() {
    const friends = (S.user.friendsList || []).filter((u) => !(S.user.blocked || []).includes(u.id));
    const selected = new Set();
    const row = (u) => '<label class="user-row" style="cursor:pointer;margin:0">' +
      '<input type="checkbox" data-pick="' + u.id + '" style="width:auto;flex-shrink:0">' +
      avatarWithDot(u, 'small') +
      '<div class="u-info"><div class="u-name">' + esc(u.fullName) + '</div></div></label>';
    const ov = openModal({
      title: 'Yeni grup',
      body: '<div class="field"><label>Grup adı</label><input id="groupNameInput" type="text" maxlength="40" placeholder="Grup adı"></div>' +
        '<label>Üye ekle</label>' +
        '<input id="groupMemberSearch" type="text" placeholder="İsim veya arkadaşlık kodu ara" autocomplete="off">' +
        '<div id="groupMemberResults"></div>' +
        '<div class="section-title">Arkadaşların</div>' +
        '<div id="groupFriendsList">' + (friends.length ? friends.map(row).join('') : '<p class="hint">Arkadaş listen boş. Yukarıdan arayıp ekleyebilirsin.</p>') + '</div>' +
        '<p class="hint" id="groupSelCount">0 kişi seçildi</p>' +
        '<button type="button" class="btn-primary" id="groupCreateBtn">Grubu Oluştur</button>',
    });
    function syncPicks() {
      ov.querySelectorAll('input[data-pick]').forEach((cb) => { cb.checked = selected.has(cb.getAttribute('data-pick')); });
      ov.querySelector('#groupSelCount').textContent = selected.size + ' kişi seçildi';
    }
    ov.addEventListener('change', (e) => {
      const cb = e.target.closest('input[data-pick]');
      if (!cb) return;
      const id = cb.getAttribute('data-pick');
      if (cb.checked) selected.add(id); else selected.delete(id);
      syncPicks();
    });
    let t = null;
    ov.querySelector('#groupMemberSearch').addEventListener('input', function () {
      clearTimeout(t);
      const v = this.value.trim();
      const box = ov.querySelector('#groupMemberResults');
      if (v.length < 2) { box.innerHTML = ''; return; }
      t = setTimeout(async () => {
        try {
          const d = await api('/users/search?q=' + encodeURIComponent(v));
          cacheUsers(d.users);
          const list = d.users.filter((u) => !(S.user.blocked || []).includes(u.id));
          box.innerHTML = list.length ? '<div class="section-title">Sonuçlar</div>' + list.map(row).join('') : '<p class="hint">Kimse bulunamadı.</p>';
          syncPicks();
        } catch (e) { box.innerHTML = '<p class="hint">' + esc(e.message) + '</p>'; }
      }, 250);
    });
    ov.querySelector('#groupCreateBtn').addEventListener('click', async () => {
      const name = ov.querySelector('#groupNameInput').value.trim();
      if (!name) { toast('Grup adı gir.'); return; }
      try {
        const d = await api('/groups', { method: 'POST', body: { name, memberIds: Array.from(selected) } });
        closeModal();
        await loadConversations();
        openConv(d.conversation.id);
      } catch (e) { toast(e.message); }
    });
  }

  /* ---------------------------------------------------------- grup bilgisi */

  async function openGroupInfo(convId) {
    let d;
    try { d = await api('/groups/' + convId + '/info'); } catch (e) { toast(e.message); return; }
    const c = d.conversation;
    const isAdmin = d.isAdmin;
    const details = d.memberDetails || [];
    replaceConv(c);
    cacheUsers(details);
    renderConvList();
    updateChatHeader();

    let body = '';
    if (isAdmin) {
      body += '<div class="group-avatar-edit"><span id="gAvatarPrev">' + groupAvatarHtml(c, 'large') + '</span><div class="avatar-actions">' +
        '<label class="btn-sm" style="margin:0;cursor:pointer">Grup Fotoğrafı Seç<input type="file" id="gAvatarFile" accept="image/*" style="display:none"></label>' +
        (c.avatar ? '<button type="button" class="btn-sm danger" id="gAvatarRemove" style="margin-top:6px">Fotoğrafı Kaldır</button>' : '') +
        '</div></div>';
      body += '<div class="field"><label>Grup adı</label><div class="code-row"><input id="gNameInput" type="text" maxlength="40" value="' + esc(c.name) + '"><button type="button" class="btn-sm primary" id="gNameSave">Kaydet</button></div></div>';
    }
    body += switchRow('gMuteSwitch', 'Bildirimleri sustur', 'Bu grup için bildirim alma (sadece sana özel).', !!c.muted);
    if (isAdmin) body += switchRow('gAdminsOnly', 'Grup geneli mesaj engeli', 'Açıkken sadece grup yöneticileri mesaj gönderebilir.', !!c.adminsOnly);
    const visibleMembers = details.filter((m) => !m.hidden);
    body += '<div class="section-title">Üyeler (' + visibleMembers.length + ')</div>';
    body += visibleMembers.map((m) => {
      let badges = '';
      if (m.admin) badges += '<span class="badge-role">Yönetici</span>';
      if (m.id === S.user.id) badges += '<span class="badge-role me">Sen</span>';
      if (m.sendBan) badges += '<span class="badge-role ban">Mesaj yasağı</span>';
      let actions = '';
      if (m.id !== S.user.id) {
        actions += '<button type="button" class="btn-sm" data-gmsg="' + m.id + '">Mesaj</button>';
        if (isAdmin && !m.admin) {
          actions += '<button type="button" class="btn-sm" data-gban="' + m.id + '" data-ban="' + (m.sendBan ? '0' : '1') + '">' + (m.sendBan ? 'Yasağı Kaldır' : 'Mesaj Yasağı') + '</button>';
          actions += '<button type="button" class="btn-sm danger" data-gkick="' + m.id + '">At</button>';
        }
      }
      return '<div class="user-row"><span data-card="' + m.id + '" style="cursor:pointer">' + avatarWithDot(m, 'small') + '</span>' +
        '<div class="u-info"><div class="u-name" data-card="' + m.id + '" style="cursor:pointer">' + esc(m.fullName) + badges + '</div></div>' +
        (actions ? '<div class="u-actions">' + actions + '</div>' : '') + '</div>';
    }).join('');
    body += '<div class="section-title">Üye ekle</div><div class="code-row"><input id="gAddSearch" type="text" placeholder="İsim veya arkadaşlık kodu" autocomplete="off"><button type="button" class="btn-sm primary" id="gAddBtn">Ara</button></div><div id="gAddResults"></div>';
    body += '<div class="divider"></div><div style="display:flex;gap:8px;flex-wrap:wrap">' +
      (isAdmin ? '<button type="button" class="btn-sm danger" id="gDeleteBtn">Grubu Sil</button>' : '') +
      '<button type="button" class="btn-sm danger" id="gLeaveBtn">Gruptan Ayrıl</button></div>';

    const ov = openModal({ title: 'Grup Bilgisi', cls: 'wide', body });
    const reopen = async () => { await loadConversations(); openGroupInfo(convId); };

    const nameSave = ov.querySelector('#gNameSave');
    if (nameSave) nameSave.addEventListener('click', async () => {
      const name = ov.querySelector('#gNameInput').value.trim();
      try { await api('/groups/' + convId, { method: 'PATCH', body: { name } }); toast('Grup adı güncellendi.'); reopen(); } catch (e) { toast(e.message); }
    });
    const avFile = ov.querySelector('#gAvatarFile');
    if (avFile) avFile.addEventListener('change', function () {
      const f = this.files[0]; if (!f) return;
      readImageResized(f, 256, async (dataUrl) => {
        if (!dataUrl) { toast('Fotoğraf okunamadı.'); return; }
        try { await api('/groups/' + convId, { method: 'PATCH', body: { avatar: dataUrl } }); toast('Grup fotoğrafı güncellendi.'); reopen(); } catch (e) { toast(e.message); }
      });
    });
    const avRm = ov.querySelector('#gAvatarRemove');
    if (avRm) avRm.addEventListener('click', async () => {
      try { await api('/groups/' + convId, { method: 'PATCH', body: { avatar: null } }); toast('Grup fotoğrafı kaldırıldı.'); reopen(); } catch (e) { toast(e.message); }
    });
    ov.querySelector('#gMuteSwitch').addEventListener('change', async function () {
      try {
        const r = await api('/conversations/' + convId + '/mute', { method: 'POST', body: { muted: this.checked } });
        replaceConv(r.conversation); renderConvList(); updateChatHeader();
        toast(this.checked ? 'Grup bildirimleri susturuldu.' : 'Grup bildirimleri açıldı.');
      } catch (e) { toast(e.message); }
    });
    const ao = ov.querySelector('#gAdminsOnly');
    if (ao) ao.addEventListener('change', async function () {
      try { await api('/groups/' + convId, { method: 'PATCH', body: { adminsOnly: this.checked } }); toast(this.checked ? 'Grup geneli mesaj engeli açıldı.' : 'Grup geneli mesaj engeli kapatıldı.'); reopen(); } catch (e) { toast(e.message); }
    });
    ov.querySelectorAll('[data-card]').forEach((el) => el.addEventListener('click', () => openUserCard(el.getAttribute('data-card'))));
    ov.querySelectorAll('[data-gmsg]').forEach((b) => b.addEventListener('click', () => startDm(b.getAttribute('data-gmsg'))));
    ov.querySelectorAll('[data-gban]').forEach((b) => b.addEventListener('click', async () => {
      const uid = b.getAttribute('data-gban');
      const ban = b.getAttribute('data-ban') === '1';
      try { await api('/groups/' + convId + '/members/' + uid, { method: 'PATCH', body: { sendBan: ban } }); toast(ban ? 'Üyeye mesaj yasağı kondu.' : 'Mesaj yasağı kaldırıldı.'); reopen(); } catch (e) { toast(e.message); }
    }));
    ov.querySelectorAll('[data-gkick]').forEach((b) => b.addEventListener('click', async () => {
      const uid = b.getAttribute('data-gkick');
      const u = userById(uid);
      if (!confirm((u ? u.fullName : 'Üye') + ' gruptan çıkarılsın mı?')) return;
      try { await api('/groups/' + convId + '/members/' + uid, { method: 'DELETE' }); toast('Üye gruptan çıkarıldı.'); reopen(); } catch (e) { toast(e.message); }
    }));
    ov.querySelector('#gAddBtn').addEventListener('click', async () => {
      const q = ov.querySelector('#gAddSearch').value.trim();
      const box = ov.querySelector('#gAddResults');
      if (q.length < 2) { box.innerHTML = '<p class="hint">En az 2 karakter gir.</p>'; return; }
      try {
        const r = await api('/users/search?q=' + encodeURIComponent(q));
        cacheUsers(r.users);
        const list = r.users.filter((u) => !c.members.some((m) => m.id === u.id));
        box.innerHTML = list.length ? list.map((u) => '<div class="user-row">' + avatarHtml(u, 'small') + '<div class="u-info"><div class="u-name">' + esc(u.fullName) + '</div></div><div class="u-actions"><button type="button" class="btn-sm primary" data-gadd="' + u.id + '">Gruba Ekle</button></div></div>').join('') : '<p class="hint">Uygun kişi bulunamadı.</p>';
        box.querySelectorAll('[data-gadd]').forEach((b) => b.addEventListener('click', async () => {
          try { await api('/groups/' + convId + '/members', { method: 'POST', body: { userId: b.getAttribute('data-gadd') } }); toast('Üye eklendi.'); reopen(); } catch (e) { toast(e.message); }
        }));
      } catch (e) { box.innerHTML = '<p class="hint">' + esc(e.message) + '</p>'; }
    });
    ov.querySelector('#gLeaveBtn').addEventListener('click', async () => {
      if (!confirm('Bu gruptan ayrılmak istediğine emin misin?')) return;
      try {
        await api('/groups/' + convId + '/members/' + S.user.id, { method: 'DELETE' });
        closeModal();
        if (S.convId === convId) { S.convId = null; S.conv = null; S.messages = []; renderMessages(); }
        await loadConversations();
        toast('Gruptan ayrıldın.');
      } catch (e) { toast(e.message); }
    });
    const del = ov.querySelector('#gDeleteBtn');
    if (del) del.addEventListener('click', async () => {
      if (!confirm('Grup ve mesajları herkes için silinecek. Emin misin?')) return;
      try {
        await api('/groups/' + convId, { method: 'DELETE' });
        closeModal();
        if (S.convId === convId) { S.convId = null; S.conv = null; S.messages = []; renderMessages(); }
        await loadConversations();
        toast('Grup silindi.');
      } catch (e) { toast(e.message); }
    });
  }

  /* ---------------------------------------------------------- ayarlar */

  function openSettings(tab) {
    const tabs = [
      ['profile', 'Profil'], ['account', 'Hesap'], ['privacy', 'Gizlilik'],
      ['push', 'Bildirimler'], ['friends', 'Arkadaşlar'], ['blocked', 'Engellenenler'],
    ];
    const ov = openModal({
      title: 'Ayarlar',
      cls: 'wide',
      body: '<div class="tabs" id="settingsTabs">' + tabs.map((t) => '<button type="button" class="tab" data-stab="' + t[0] + '">' + t[1] + '</button>').join('') + '</div>' +
        '<div id="settingsBody"></div>',
    });
    ov.querySelectorAll('[data-stab]').forEach((b) => b.addEventListener('click', () => renderSettingsTab(b.getAttribute('data-stab'))));
    renderSettingsTab(tab || 'profile');
  }

  function renderSettingsTab(tab) {
    const root = $('modalRoot');
    if (!root) return;
    root.querySelectorAll('[data-stab]').forEach((b) => b.classList.toggle('active', b.getAttribute('data-stab') === tab));
    const el = $('settingsBody');
    if (!el) return;
    if (tab === 'profile') settingsProfile(el);
    else if (tab === 'account') settingsAccount(el);
    else if (tab === 'privacy') settingsPrivacy(el);
    else if (tab === 'push') settingsPush(el);
    else if (tab === 'friends') settingsFriends(el);
    else if (tab === 'blocked') settingsBlocked(el);
  }

  function settingsProfile(el) {
    el.innerHTML =
      '<div class="avatar-edit"><span>' + avatarHtml(S.user, 'large') + '</span><div class="avatar-actions">' +
      '<label class="btn-sm" style="margin:0;cursor:pointer">Fotoğraf Seç<input type="file" id="avatarFile" accept="image/*" style="display:none"></label>' +
      (S.user.avatar ? '<button type="button" class="btn-sm danger" id="avatarRemove">Fotoğrafı Kaldır</button>' : '') +
      '</div></div>' +
      '<div class="field"><label>İsim</label><input id="setFirstName" type="text" maxlength="30" value="' + esc(S.user.firstName) + '"></div>' +
      '<div class="field"><label>Soyisim</label><input id="setLastName" type="text" maxlength="30" value="' + esc(S.user.lastName) + '"></div>' +
      '<button type="button" class="btn-primary" id="profileSave">Kaydet</button>' +
      '<div class="divider"></div><button type="button" class="btn-sm danger" id="logoutBtn">Çıkış Yap</button>';

    $('avatarFile').addEventListener('change', function () {
      const f = this.files[0]; if (!f) return;
      readImageResized(f, 256, async (dataUrl) => {
        if (!dataUrl) { toast('Fotoğraf okunamadı.'); return; }
        try {
          const d = await api('/me/avatar', { method: 'POST', body: { dataUrl } });
          S.user = d.user; renderMe(); renderSettingsTab('profile'); scheduleConvRefresh();
          toast('Profil fotoğrafı güncellendi.');
        } catch (e) { toast(e.message); }
      });
    });
    const rm = $('avatarRemove');
    if (rm) rm.addEventListener('click', async () => {
      try {
        const d = await api('/me/avatar', { method: 'POST', body: { dataUrl: null } });
        S.user = d.user; renderMe(); renderSettingsTab('profile'); scheduleConvRefresh();
        toast('Profil fotoğrafı kaldırıldı.');
      } catch (e) { toast(e.message); }
    });
    $('profileSave').addEventListener('click', async () => {
      try {
        const d = await api('/me', { method: 'PATCH', body: { firstName: $('setFirstName').value.trim(), lastName: $('setLastName').value.trim() } });
        S.user = d.user; renderMe(); scheduleConvRefresh();
        toast('Bilgilerin güncellendi.');
      } catch (e) { toast(e.message); }
    });
    $('logoutBtn').addEventListener('click', () => { if (confirm('Çıkış yapmak istediğine emin misin?')) logout(); });
  }

  function settingsAccount(el) {
    el.innerHTML =
      '<div class="section-title">E-posta değiştir</div>' +
      '<div class="infobox">Mevcut e-posta: <b>' + esc(S.user.email) + '</b></div>' +
      '<div class="field"><label>Yeni e-posta</label><input id="newEmail" type="email" placeholder="yeni@mail.com"></div>' +
      '<div class="field"><label>Hesap şifren</label><input id="accPwForEmail" type="password" placeholder="Şifren" autocomplete="current-password"></div>' +
      '<button type="button" class="btn-sm primary" id="emailSend">Doğrulama Kodu Gönder</button>' +
      '<div id="emailStep2" class="hidden"><div class="infobox" id="emailInfo"></div><div class="field"><label>E-postana gelen kod</label><input id="emailCode" type="text" maxlength="6" class="code-input" inputmode="numeric"></div><button type="button" class="btn-sm primary" id="emailConfirm">E-postayı Değiştir</button></div>' +
      '<div class="divider"></div>' +
      '<div class="section-title">Şifre değiştir</div>' +
      '<div class="field"><label>Mevcut şifre</label><input id="curPw" type="password" autocomplete="current-password"></div>' +
      '<div class="row-2"><div class="field"><label>Yeni şifre</label><input id="newPw" type="password" autocomplete="new-password"></div><div class="field"><label>Yeni şifre (tekrar)</label><input id="newPw2" type="password" autocomplete="new-password"></div></div>' +
      '<p class="hint">En az 8 karakter, bir büyük harf, bir küçük harf ve bir rakam.</p>' +
      '<button type="button" class="btn-sm primary" id="pwSend">Doğrulama Kodu Gönder</button>' +
      '<div id="pwStep2" class="hidden"><div class="infobox" id="pwInfo"></div><div class="field"><label>E-postana gelen kod</label><input id="pwCode" type="text" maxlength="6" class="code-input" inputmode="numeric"></div><button type="button" class="btn-sm primary" id="pwConfirm">Şifreyi Değiştir</button></div>';

    function codeInfo(boxId, d, okText) {
      const b = $(boxId);
      b.innerHTML = d.devCode
        ? 'E-posta servisi bağlı değil. Doğrulama kodun: <b>' + esc(d.devCode) + '</b>'
        : esc(okText);
    }

    $('emailSend').addEventListener('click', async () => {
      try {
        const d = await api('/me/email/request', { method: 'POST', body: { newEmail: $('newEmail').value.trim(), password: $('accPwForEmail').value } });
        $('emailStep2').classList.remove('hidden');
        codeInfo('emailInfo', d, 'Doğrulama kodu yeni e-posta adresine gönderildi.');
      } catch (e) { toast(e.message); }
    });
    $('emailConfirm').addEventListener('click', async () => {
      try {
        const d = await api('/me/email/confirm', { method: 'POST', body: { code: $('emailCode').value.trim() } });
        S.user = d.user;
        toast('E-posta adresin güncellendi.');
        renderSettingsTab('account');
      } catch (e) { toast(e.message); }
    });
    $('pwSend').addEventListener('click', async () => {
      try {
        const d = await api('/me/password/request', { method: 'POST', body: { currentPassword: $('curPw').value, newPassword: $('newPw').value, newPassword2: $('newPw2').value } });
        $('pwStep2').classList.remove('hidden');
        codeInfo('pwInfo', d, 'Doğrulama kodu e-posta adresine gönderildi.');
      } catch (e) { toast(e.message); }
    });
    $('pwConfirm').addEventListener('click', async () => {
      try {
        await api('/me/password/confirm', { method: 'POST', body: { code: $('pwCode').value.trim(), newPassword: $('newPw').value } });
        toast('Şifren değiştirildi. Diğer cihazlardaki oturumlar kapatıldı.');
        renderSettingsTab('account');
      } catch (e) { toast(e.message); }
    });
  }

  function settingsPrivacy(el) {
    el.innerHTML =
      switchRow('swOnline', 'Çevrimiçi bilgisi', 'Kapalıysa kimse çevrimiçi olup olmadığını göremez, profilinde nokta görünmez.', !!S.user.showOnline) +
      switchRow('swReceipts', 'Görüldü bilgisi', 'Kapalıysa okuduğun mesajlar için karşı tarafa "Görüldü" gösterilmez.', !!S.user.showReadReceipts) +
      '<p class="hint">Değişiklikler hemen uygulanır.</p>';
    async function save() {
      try {
        const d = await api('/me/privacy', { method: 'PATCH', body: { showOnline: $('swOnline').checked, showReadReceipts: $('swReceipts').checked } });
        S.user = d.user; renderMe(); updateChatHeader();
        toast('Gizlilik ayarların kaydedildi.');
      } catch (e) { toast(e.message); }
    }
    $('swOnline').addEventListener('change', save);
    $('swReceipts').addEventListener('change', save);
  }

  function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(base64);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  function pushSupported() {
    return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  }

  // İzin verilmişse cihaz aboneliğini alır ve sunucuya kaydeder.
  async function subscribePush() {
    if (!pushSupported() || !S.user) return false;
    if (Notification.permission !== 'granted') return false;
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const key = S.cfg.vapidPublicKey;
      if (!key) return false;
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(key) });
    }
    await api('/push/subscribe', { method: 'POST', body: { subscription: sub } });
    return true;
  }

  async function enablePush() {
    if (!pushSupported()) throw new Error('Bu tarayıcı bildirimleri desteklemiyor.');
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') throw new Error('Bildirim izni verilmedi.');
    const ok = await subscribePush();
    if (!ok) throw new Error('Bildirim aboneliği oluşturulamadı.');
  }

  // Uygulama açılınca bildirim iznini ister; izin verilirse bildirimler yukarıdan gelir.
  async function syncPushOnStart() {
    if (!pushSupported() || !S.user) return;
    try {
      if (Notification.permission === 'granted') { await subscribePush(); return; }
      if (Notification.permission === 'default') {
        const perm = await Notification.requestPermission();
        if (perm === 'granted') {
          await subscribePush();
          toast('Bildirimler açıldı. Artık yukarıdan bildirim alacaksın.');
        } else if (perm === 'denied') {
          showBanner('Bildirim izni kapalı. Tarayıcı veya telefon ayarlarından izin verebilirsin.', 9000);
        }
      }
    } catch (e) {}
  }

  async function disablePush() {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      try { await api('/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }); } catch (e) {}
      await sub.unsubscribe();
    }
  }

  function settingsPush(el) {
    el.innerHTML =
      '<div class="infobox" id="pushStatus">Kontrol ediliyor…</div>' +
      '<p class="hint">Bildirimler uygulama kapalıyken de gelir. İzin vermen gerekir. Bildirimleri susturduğun sohbetler için bildirim gelmez.</p>' +
      '<div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap"><button type="button" class="btn-sm primary" id="pushEnable">Bildirimleri Aç</button><button type="button" class="btn-sm" id="pushDisable">Bildirimleri Kapat</button></div>' +
      '<p class="hint">Not: iPhone\'da bildirimler için uygulamanın Ana Ekrana eklenmiş olması gerekir.</p>';
    (async () => {
      const st = $('pushStatus');
      if (!st) return;
      if (!pushSupported()) { st.textContent = 'Bu tarayıcı push bildirimlerini desteklemiyor.'; return; }
      try {
        if (Notification.permission === 'denied') {
          st.innerHTML = 'Bildirim izni bu cihazda <b>engellenmiş</b>. Tarayıcı veya telefon ayarlarından Muhabbet için bildirimlere izin ver.';
          return;
        }
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.getSubscription();
        st.innerHTML = (Notification.permission === 'granted' && sub)
          ? 'Bildirimler bu cihazda <b>açık</b>. Mesaj ve arama bildirimleri uygulama kapalıyken de gelir.'
          : 'Bildirimler bu cihazda <b>kapalı</b>.';
      } catch (e) { st.textContent = 'Durum okunamadı: ' + e.message; }
    })();
    $('pushEnable').addEventListener('click', async () => {
      try { await enablePush(); toast('Bildirimler açıldı.'); renderSettingsTab('push'); } catch (e) { toast(e.message || 'Bildirimler açılamadı.'); }
    });
    $('pushDisable').addEventListener('click', async () => {
      try { await disablePush(); toast('Bildirimler kapatıldı.'); renderSettingsTab('push'); } catch (e) { toast(e.message); }
    });
  }

  function settingsFriends(el) {
    const friends = S.user.friendsList || [];
    el.innerHTML =
      '<div class="section-title">Arkadaşlık kodun</div>' +
      '<div class="code-row"><input id="myFriendCode" type="text" readonly value="' + esc(S.user.friendCode) + '"><button type="button" class="btn-sm" id="copyCode">Kopyala</button></div>' +
      '<p class="hint">Bu kodu arkadaşlarına ver; seni ekleyebilsinler.</p>' +
      '<div class="section-title">Kod ile arkadaş ekle</div>' +
      '<div class="code-row"><input id="friendCodeInput" type="text" placeholder="MH-XXXXXXXX" autocomplete="off"><button type="button" class="btn-sm primary" id="friendAddBtn">Ekle</button></div>' +
      '<div class="section-title">Arkadaşların (' + friends.length + ')</div>' +
      (friends.length ? friends.map((f) =>
        '<div class="user-row">' + avatarWithDot(f, 'small') +
        '<div class="u-info"><div class="u-name">' + esc(f.fullName) + '</div></div>' +
        '<div class="u-actions"><button type="button" class="btn-sm primary" data-fdm="' + f.id + '">Mesaj</button><button type="button" class="btn-sm danger" data-fremove="' + f.id + '">Çıkar</button></div></div>'
      ).join('') : '<p class="hint">Henüz arkadaşın yok.</p>');

    $('copyCode').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(S.user.friendCode); toast('Arkadaşlık kodu kopyalandı.'); }
      catch (e) { const inp = $('myFriendCode'); inp.select(); try { document.execCommand('copy'); toast('Kopyalandı.'); } catch (err) { toast('Kopyalanamadı.'); } }
    });
    $('friendAddBtn').addEventListener('click', async () => {
      try {
        const d = await api('/friends/add', { method: 'POST', body: { code: $('friendCodeInput').value.trim() } });
        S.user = d.me; cacheUsers(S.user.friendsList || []); renderMe();
        toast(d.user.fullName + ' arkadaş eklendi.');
        renderSettingsTab('friends');
      } catch (e) { toast(e.message); }
    });
    el.querySelectorAll('[data-fdm]').forEach((b) => b.addEventListener('click', () => startDm(b.getAttribute('data-fdm'))));
    el.querySelectorAll('[data-fremove]').forEach((b) => b.addEventListener('click', async () => {
      try {
        const d = await api('/friends/remove', { method: 'POST', body: { id: b.getAttribute('data-fremove') } });
        S.user = d.me; cacheUsers(S.user.friendsList || []); renderMe();
        toast('Arkadaşlıktan çıkarıldı.');
        renderSettingsTab('friends');
      } catch (e) { toast(e.message); }
    }));
  }

  function settingsBlocked(el) {
    const blocked = S.user.blockedList || [];
    el.innerHTML =
      '<p class="hint" style="margin-top:0">Engellediğin kişiler sana mesaj atamaz, seni göremez, seni gruba ekleyemez. Gruptaki mesajlarını ve grup bilgilerini göremezler.</p><div class="divider"></div>' +
      (blocked.length ? blocked.map((b) =>
        '<div class="user-row">' + avatarHtml(b, 'small') +
        '<div class="u-info"><div class="u-name">' + esc(b.fullName) + '</div></div>' +
        '<div class="u-actions"><button type="button" class="btn-sm" data-unblock="' + b.id + '">Engeli Kaldır</button></div></div>'
      ).join('') : '<p class="hint">Engellenen kişi yok.</p>');
    el.querySelectorAll('[data-unblock]').forEach((b) => b.addEventListener('click', async () => {
      try {
        const d = await api('/block/remove', { method: 'POST', body: { id: b.getAttribute('data-unblock') } });
        S.user = d.me; cacheUsers(S.user.blockedList || []); renderMe();
        toast('Engel kaldırıldı.');
        renderSettingsTab('blocked');
      } catch (e) { toast(e.message); }
    }));
  }

  /* ============================================================ aramalar (WebRTC) */

  const CALL_RING_MS = 45000;
  let audioCtx = null;

  function callSupported() {
    return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.RTCPeerConnection);
  }

  function iceConfig() {
    if (S.cfg && Array.isArray(S.cfg.iceServers) && S.cfg.iceServers.length) return { iceServers: S.cfg.iceServers };
    return { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }] };
  }

  function sendClientState() {
    if (!S.socket || !S.socket.connected || !S.user) return;
    let active = false;
    try { active = !document.hidden && document.hasFocus(); } catch (e) {}
    S.socket.emit('client:state', { active, convId: S.convId || null });
  }

  function fmtDur(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }

  function tryPlayBeep() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      audioCtx = audioCtx || new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const t0 = audioCtx.currentTime;
      for (let i = 0; i < 2; i++) {
        const o = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        o.type = 'sine';
        o.frequency.value = i === 0 ? 740 : 880;
        g.gain.setValueAtTime(0.0001, t0 + i * 0.28);
        g.gain.exponentialRampToValueAtTime(0.18, t0 + i * 0.28 + 0.03);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.28 + 0.22);
        o.connect(g).connect(audioCtx.destination);
        o.start(t0 + i * 0.28);
        o.stop(t0 + i * 0.28 + 0.25);
      }
    } catch (e) {}
  }

  function stopRinging(c) {
    if (!c) return;
    clearInterval(c.beepTimer);
    clearInterval(c.vibTimer);
    clearTimeout(c.expireTimer);
    try { if (navigator.vibrate) navigator.vibrate(0); } catch (e) {}
  }

  function startRinging(c) {
    stopRinging(c);
    c.ringStart = Date.now();
    tryPlayBeep();
    c.beepTimer = setInterval(tryPlayBeep, 2200);
    try {
      if (navigator.vibrate) {
        navigator.vibrate([400, 250, 400]);
        c.vibTimer = setInterval(() => { try { navigator.vibrate([400, 250, 400]); } catch (e) {} }, 2200);
      }
    } catch (e) {}
    c.expireTimer = setTimeout(() => {
      const cur = S.call;
      if (!cur || cur.id !== c.id || cur.state !== 'ringing') return;
      if (cur.dir === 'in') declineCall();
      else { toast('Cevap yok.'); endCall(cur.id); }
    }, CALL_RING_MS);
  }

  function renderCallUi() {
    const ov = $('callOverlay');
    const c = S.call;
    if (!c) {
      ov.classList.add('hidden');
      $('callRemoteVideo').srcObject = null;
      $('callLocalVideo').srcObject = null;
      $('callMuteBtn').textContent = '🎤';
      $('callCamBtn').textContent = '📷';
      return;
    }
    ov.classList.remove('hidden');
    $('callAvatarWrap').innerHTML = c.peerUser ? avatarWithDot(c.peerUser, 'large') : '';
    $('callName').textContent = c.peerName || 'Arama';
    if (c.state === 'active') $('callStatus').textContent = fmtDur(Date.now() - (c.startedAt || Date.now()));
    else if (c.state === 'ringing' && c.dir === 'in') $('callStatus').textContent = (c.media === 'video' ? 'Görüntülü' : 'Sesli') + ' arama geliyor…';
    else if (c.state === 'ringing') $('callStatus').textContent = 'Aranıyor…';
    else $('callStatus').textContent = 'Bağlanıyor…';

    const incoming = c.dir === 'in' && c.state === 'ringing';
    $('callAcceptBtn').classList.toggle('hidden', !incoming);
    $('callMuteBtn').classList.toggle('hidden', incoming);
    $('callCamBtn').classList.toggle('hidden', incoming || c.media !== 'video');
    $('callEndBtn').setAttribute('title', incoming ? 'Reddet' : 'Kapat');

    const remoteV = $('callRemoteVideo');
    const hasRemoteVideo = c.media === 'video' && !!c.remoteHasVideo;
    remoteV.classList.toggle('audio-only', !hasRemoteVideo);
    $('callAvatarBox').classList.toggle('hidden', hasRemoteVideo);
    $('callLocalVideo').classList.toggle('hidden', c.media !== 'video' || !c.localStream);
    $('callMuteBtn').textContent = c.muted ? '🔇' : '🎤';
    $('callMuteBtn').classList.toggle('off', !!c.muted);
    $('callCamBtn').textContent = c.camOff ? '🚫' : '📷';
    $('callCamBtn').classList.toggle('off', !!c.camOff);
  }

  function cleanupCall() {
    const c = S.call;
    if (!c) return;
    stopRinging(c);
    clearInterval(c.durTimer);
    try {
      if (c.pc) {
        c.pc.onicecandidate = null;
        c.pc.ontrack = null;
        c.pc.onconnectionstatechange = null;
        c.pc.close();
      }
    } catch (e) {}
    try { if (c.localStream) c.localStream.getTracks().forEach((t) => t.stop()); } catch (e) {}
    S.call = null;
    renderCallUi();
  }

  function callConnected(c) {
    if (!S.call || S.call !== c) return;
    if (c.state !== 'active') {
      stopRinging(c);
      c.state = 'active';
      c.startedAt = Date.now();
      clearInterval(c.durTimer);
      c.durTimer = setInterval(() => { if (S.call === c && c.state === 'active') $('callStatus').textContent = fmtDur(Date.now() - c.startedAt); }, 1000);
    }
    renderCallUi();
  }

  function createPeer(c) {
    const pc = new RTCPeerConnection(iceConfig());
    c.pc = pc;
    try { c.localStream.getTracks().forEach((t) => pc.addTrack(t, c.localStream)); } catch (e) {}
    c.remoteStream = new MediaStream();
    $('callRemoteVideo').srcObject = c.remoteStream;
    try { $('callRemoteVideo').play().catch(() => {}); } catch (e) {}

    pc.ontrack = (ev) => {
      try {
        if (ev.streams && ev.streams[0]) {
          ev.streams[0].getTracks().forEach((t) => { if (!c.remoteStream.getTracks().some((x) => x.id === t.id)) c.remoteStream.addTrack(t); });
        } else if (ev.track) {
          c.remoteStream.addTrack(ev.track);
        }
        c.remoteHasVideo = c.remoteStream.getVideoTracks().some((t) => t.readyState === 'live');
      } catch (e) {}
      try { $('callRemoteVideo').play().catch(() => {}); } catch (e) {}
      callConnected(c);
    };
    pc.onicecandidate = (ev) => {
      if (ev.candidate && S.socket) S.socket.emit('rtc:signal', { callId: c.id, data: { candidate: ev.candidate } });
    };
    pc.onconnectionstatechange = () => {
      if (!S.call || S.call !== c) return;
      if (pc.connectionState === 'connected') callConnected(c);
      else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') endCall(c.id);
    };
    return pc;
  }

  async function startCallUI(conv, media) {
    if (!callSupported()) { toast('Bu cihaz sesli/görüntülü aramayı desteklemiyor.'); return; }
    if (S.call) { toast('Zaten bir aramadasın.'); return; }
    if (!conv || conv.type !== 'dm') { toast('Arama kişisel sohbetlerde yapılabilir.'); return; }
    const other = otherMember(conv);
    if (!other) return;
    if (!S.socket || !S.socket.connected) { toast('Sunucuya bağlanılamadı.'); return; }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: media === 'video' });
    } catch (e) {
      toast(media === 'video' ? 'Kamera veya mikrofon izni alınamadı.' : 'Mikrofon izni alınamadı.');
      return;
    }
    const user = userById(other.id) || other;
    const id = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : ('c-' + Date.now() + '-' + Math.random().toString(36).slice(2));
    const c = {
      id, convId: conv.id, peer: other.id, peerUser: user, peerName: user.fullName || convTitle(conv),
      media: media === 'video' ? 'video' : 'audio', dir: 'out', state: 'ringing',
      localStream: stream, muted: false, camOff: false, startedAt: 0, remoteHasVideo: false,
    };
    S.call = c;
    $('callLocalVideo').srcObject = stream;
    $('callLocalVideo').muted = true;
    try { $('callLocalVideo').play().catch(() => {}); } catch (e) {}
    renderCallUi();
    startRinging(c);
    S.socket.emit('call:start', { callId: id, convId: conv.id, to: other.id, media: c.media });
  }

  function onIncomingCall(d) {
    if (!d || !d.callId || !S.user) return;
    if (S.call) {
      if (S.call.id !== d.callId && S.socket) S.socket.emit('call:decline', { callId: d.callId, reason: 'busy' });
      return;
    }
    const from = d.from || {};
    if (from.id) cacheUsers([from]);
    const user = from.id ? (userById(from.id) || from) : null;
    S.call = {
      id: d.callId, convId: d.convId, peer: from.id || null, peerUser: user, peerName: from.fullName || 'Bilinmeyen',
      media: d.media === 'video' ? 'video' : 'audio', dir: 'in', state: 'ringing',
      localStream: null, muted: false, camOff: false, startedAt: 0, remoteHasVideo: false,
    };
    renderCallUi();
    startRinging(S.call);
  }

  async function acceptCall() {
    const c = S.call;
    if (!c || c.dir !== 'in' || c.state !== 'ringing') return;
    if (!callSupported()) { toast('Bu cihaz aramayı desteklemiyor.'); declineCall(); return; }
    try {
      c.localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: c.media === 'video' });
    } catch (e) {
      toast(c.media === 'video' ? 'Kamera veya mikrofon izni alınamadı.' : 'Mikrofon izni alınamadı.');
      declineCall();
      return;
    }
    if (!S.call || S.call !== c) { try { c.localStream.getTracks().forEach((t) => t.stop()); } catch (e) {} return; }
    stopRinging(c);
    c.state = 'connecting';
    $('callLocalVideo').srcObject = c.localStream;
    $('callLocalVideo').muted = true;
    try { $('callLocalVideo').play().catch(() => {}); } catch (e) {}
    renderCallUi();
    if (S.socket) S.socket.emit('call:accept', { callId: c.id });
    if (S.convId !== c.convId) openConv(c.convId);
  }

  function declineCall() {
    const c = S.call;
    if (!c) return;
    if (S.socket) {
      if (c.dir === 'in') S.socket.emit('call:decline', { callId: c.id });
      else S.socket.emit('call:end', { callId: c.id });
    }
    cleanupCall();
  }

  function endCall(callId) {
    const c = S.call;
    if (!c) return;
    if (callId && c.id !== callId) return;
    if (S.socket) S.socket.emit('call:end', { callId: c.id });
    cleanupCall();
  }

  async function handleSignal(d) {
    const c = S.call;
    if (!c || !d || d.callId !== c.id) return;
    const data = d.data || {};
    try {
      if (data.sdp) {
        if (data.sdp.type === 'offer') {
          if (!c.pc) createPeer(c);
          await c.pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
          const answer = await c.pc.createAnswer();
          await c.pc.setLocalDescription(answer);
          if (S.socket) S.socket.emit('rtc:signal', { callId: c.id, data: { sdp: c.pc.localDescription } });
        } else if (data.sdp.type === 'answer') {
          if (c.pc && !c.pc.currentRemoteDescription) await c.pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
        }
      } else if (data.candidate && c.pc) {
        try { await c.pc.addIceCandidate(new RTCIceCandidate(data.candidate)); } catch (e) {}
      }
    } catch (e) {
      console.warn('Arama sinyali hatası:', e);
    }
  }

  async function callUser(uid, media) {
    try {
      const d = await api('/dm', { method: 'POST', body: { userId: uid } });
      closeModal();
      await loadConversations();
      await openConv(d.conversation.id);
      const c = currentConv();
      if (c) startCallUI(c, media);
    } catch (e) { toast(e.message); }
  }

  /* ---------------------------------------------------------- socket */

  function connectSocket() {
    if (S.socket) { S.socket.removeAllListeners(); S.socket.disconnect(); }
    S.socket = io({ auth: { token: S.token, deviceId: S.deviceId } });
    S.socket.on('connect', () => {
      sendClientState();
      subscribePush().catch(() => {});
    });
    S.socket.on('connect_error', (err) => {
      if (err && /auth/i.test(err.message || '')) forceLogout('Oturumun sona erdi. Tekrar giriş yap.');
    });
    S.socket.on('presence', (ids) => {
      S.online = new Set(ids || []);
      renderConvList();
      updateChatHeader();
    });
    S.socket.on('message:new', (d) => {
      if (!d || !d.message) return;
      if (d.convId === S.convId) {
        upsertMessage(d.message);
        if (!S.editingId) renderMessages();
        if (d.message.userId !== S.user.id) clearTypingFor(d.convId, d.message.userId);
        if (document.hasFocus() && d.message.userId !== S.user.id) markRead();
      } else if (d.message.userId !== S.user.id) {
        const cur = S.conversations.find((c) => c.id === d.convId);
        if (cur) { cur.unread = (cur.unread || 0) + 1; }
      }
      scheduleConvRefresh();
    });
    S.socket.on('message:update', (d) => {
      if (!d) return;
      if (d.convId === S.convId) { upsertMessage(d.message); if (!S.editingId) renderMessages(); }
      scheduleConvRefresh();
    });
    S.socket.on('read:update', (d) => {
      if (!d || d.convId !== S.convId) return;
      let changed = false;
      S.messages.forEach((m) => {
        if (m.userId !== d.userId && m.time <= d.time) {
          m.readBy = m.readBy || {};
          if (!m.readBy[d.userId]) { m.readBy[d.userId] = d.time; changed = true; }
        }
      });
      if (changed && !S.editingId) renderMessages();
    });
    S.socket.on('typing', (d) => {
      if (!d || d.convId !== S.convId || d.userId === S.user.id) return;
      if (d.typing) setTyping(d.convId, d.userId, d.name); else clearTypingFor(d.convId, d.userId);
    });
    S.socket.on('conv:update', () => scheduleConvRefresh());
    S.socket.on('conv:removed', (d) => {
      if (d && d.convId === S.convId) {
        S.convId = null; S.conv = null; S.messages = [];
        renderMessages(); updateChatHeader();
      }
      scheduleConvRefresh();
    });
    S.socket.on('friend:update', () => refreshMe());
    S.socket.on('security:alert', (d) => {
      if (!d) return;
      showBanner('⚠ ' + d.message + (d.mailSent ? ' — E-posta ile bilgi gönderildi.' : ' — E-posta servisi bağlı değil.'), 15000);
      toast(d.message);
    });

    /* arama olayları */
    S.socket.on('call:incoming', (d) => onIncomingCall(d));
    S.socket.on('call:accepted', async (d) => {
      const c = S.call;
      if (!c || !d || d.callId !== c.id || c.dir !== 'out') return;
      stopRinging(c);
      c.state = 'connecting';
      renderCallUi();
      try {
        if (!c.pc) createPeer(c);
        const offer = await c.pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: c.media === 'video' });
        await c.pc.setLocalDescription(offer);
        if (S.socket) S.socket.emit('rtc:signal', { callId: c.id, data: { sdp: c.pc.localDescription } });
      } catch (e) {
        toast('Arama başlatılamadı.');
        endCall(c.id);
      }
    });
    S.socket.on('rtc:signal', (d) => handleSignal(d));
    S.socket.on('call:declined', (d) => {
      const c = S.call;
      if (!c || !d || d.callId !== c.id) return;
      toast(d.reason === 'busy' ? c.peerName + ' şu an başka bir aramada.' : c.peerName + ' aramayı reddetti.');
      cleanupCall();
    });
    S.socket.on('call:ended', (d) => {
      const c = S.call;
      if (!c || !d || d.callId !== c.id) return;
      if (c.state !== 'active' && c.dir === 'out') toast(d.reason === 'missed' ? 'Cevap yok.' : 'Arama sona erdi.');
      cleanupCall();
    });
  }

  /* ---------------------------------------------------------- kurulum / SW */

  function updateInstallNote() {
    const standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone;
    if (standalone) {
      $('installBtn').classList.add('hidden');
      $('installNote').textContent = 'Uygulama olarak çalışıyorsun.';
      return;
    }
    if (S.deferredInstall) {
      $('installBtn').classList.remove('hidden');
      $('installNote').textContent = '';
    } else {
      $('installNote').textContent = 'Telefonda: tarayıcı menüsünden "Ana ekrana ekle" veya "Uygulamayı yükle" seçeneğini kullan. Bilgisayarda: adres çubuğundaki kur simgesini kullan.';
    }
  }

  function registerSw() {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('/sw.js').catch(() => {});
    navigator.serviceWorker.addEventListener('message', (e) => {
      const m = e.data || {};
      if (m.type === 'open-conv' && m.convId && S.user) openConv(m.convId);
      else if (m.type === 'open-call' && m.callId && S.socket) S.socket.emit('call:fetch', { callId: m.callId });
      else if (m.type === 'call-decline' && m.callId) {
        if (S.socket) S.socket.emit('call:decline', { callId: m.callId });
        if (S.call && S.call.id === m.callId) cleanupCall();
      } else if (m.type === 'resubscribe-push') subscribePush().catch(() => {});
    });
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      S.deferredInstall = e;
      updateInstallNote();
    });
    window.addEventListener('appinstalled', () => {
      S.deferredInstall = null;
      updateInstallNote();
      toast('Uygulama kuruldu.');
    });
  }

  /* ---------------------------------------------------------- statik olaylar */

  function autoGrow() {
    const ta = $('msgInput');
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight, 130) + 'px';
  }

  function bindStatic() {
    /* giriş / kayıt */
    $('tabLogin').addEventListener('click', () => { setAuthNotice(''); showAuthTab('login'); });
    $('tabRegister').addEventListener('click', () => { setAuthNotice(''); showAuthTab('register'); });
    $('backBtn').addEventListener('click', () => { showAuthTab('login'); });

    $('loginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      $('loginError').textContent = '';
      const email = $('loginEmail').value.trim();
      const password = $('loginPassword').value;
      if (!email || !password) { $('loginError').textContent = 'E-posta ve şifre gir.'; return; }
      $('loginBtn').disabled = true;
      try {
        const d = await api('/login', { method: 'POST', body: { email, password }, noLogout: true });
        S.token = d.token;
        try { localStorage.setItem('muhabbet:token', S.token); } catch (err) {}
        S.user = d.user;
        $('loginPassword').value = '';
        enterApp();
        if (d.newIp) {
          showBanner('⚠ Farklı bir IP adresinden giriş yapıldı: ' + d.ip + (d.mailSent ? ' — E-posta ile bilgi gönderildi.' : ' — E-posta servisi bağlı değil.'), 15000);
        }
      } catch (err) {
        $('loginError').textContent = err.message;
      } finally { $('loginBtn').disabled = false; }
    });

    $('regPassword').addEventListener('input', function () {
      const v = this.value;
      let score = 0;
      if (v.length >= 8) score++;
      if (/[a-zçğıöşü]/.test(v) && /[A-ZÇĞİÖŞÜ]/.test(v)) score++;
      if (/[0-9]/.test(v)) score++;
      if (v.length >= 12 || /[^A-Za-z0-9]/.test(v)) score++;
      $('pwStrength').className = 'pw-strength' + (v ? ' s' + score : '');
    });

    $('registerForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      $('regError').textContent = '';
      const body = {
        firstName: $('regFirstName').value.trim(),
        lastName: $('regLastName').value.trim(),
        age: Number($('regAge').value),
        email: $('regEmail').value.trim(),
        password: $('regPassword').value,
        password2: $('regPassword2').value,
      };
      if (!body.firstName || !body.lastName) { $('regError').textContent = 'İsim ve soyisim gir.'; return; }
      if (!body.age) { $('regError').textContent = 'Yaş gir.'; return; }
      if (!body.email) { $('regError').textContent = 'E-posta gir.'; return; }
      if (!body.password) { $('regError').textContent = 'Şifre belirle.'; return; }
      if (body.password !== body.password2) { $('regError').textContent = 'Şifreler eşleşmiyor.'; return; }
      $('regBtn').disabled = true;
      try {
        const d = await api('/register', { method: 'POST', body, noLogout: true });
        showVerify(body.email, d.devCode);
        if (d.emailConfigured) setAuthNotice('');
      } catch (err) {
        $('regError').textContent = err.message;
      } finally { $('regBtn').disabled = false; }
    });

    $('verifyForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      $('verifyError').textContent = '';
      const code = $('verifyCode').value.trim();
      if (!/^[0-9]{6}$/.test(code)) { $('verifyError').textContent = '6 haneli kodu gir.'; return; }
      $('verifyBtn').disabled = true;
      try {
        const d = await api('/register/verify', { method: 'POST', body: { email: S.verifyEmail, code }, noLogout: true });
        S.token = d.token;
        try { localStorage.setItem('muhabbet:token', S.token); } catch (err) {}
        S.user = d.user;
        setAuthNotice('');
        enterApp();
        toast('Hoş geldin, ' + S.user.firstName + '!');
      } catch (err) {
        $('verifyError').textContent = err.message;
      } finally { $('verifyBtn').disabled = false; }
    });

    $('resendBtn').addEventListener('click', async () => {
      try {
        const d = await api('/register/resend', { method: 'POST', body: { email: S.verifyEmail }, noLogout: true });
        showDevNote('verifyDevNote', d.devCode);
        $('verifyError').textContent = '';
        toast('Yeni kod gönderildi.');
      } catch (err) { $('verifyError').textContent = err.message; }
    });

    /* kenar çubuğu */
    $('meBtn').addEventListener('click', () => openSettings('profile'));
    $('settingsBtn').addEventListener('click', () => openSettings('profile'));
    $('newChatBtn').addEventListener('click', openNewChat);
    $('newGroupBtn').addEventListener('click', openNewGroup);
    $('convSearch').addEventListener('input', renderConvList);
    $('convList').addEventListener('click', (e) => {
      const item = e.target.closest('.conv-item');
      if (item) openConv(item.getAttribute('data-id'));
    });
    $('menuBtn').addEventListener('click', openSidebar);
    $('sidebarOverlay').addEventListener('click', closeSidebar);

    /* sohbet başlığı */
    $('chatSearchBtn').addEventListener('click', () => {
      const bar = $('chatSearchBar');
      bar.classList.toggle('hidden');
      if (!bar.classList.contains('hidden')) $('msgSearch').focus();
      else { S.msgSearch = ''; $('msgSearch').value = ''; renderMessages(); }
    });
    $('msgSearch').addEventListener('input', function () { S.msgSearch = this.value.trim(); renderMessages(); });
    $('msgSearchClose').addEventListener('click', () => {
      $('chatSearchBar').classList.add('hidden');
      S.msgSearch = ''; $('msgSearch').value = ''; renderMessages();
    });
    $('chatMuteBtn').addEventListener('click', async () => {
      const c = currentConv();
      if (!c) return;
      try {
        const d = await api('/conversations/' + c.id + '/mute', { method: 'POST', body: { muted: !c.muted } });
        replaceConv(d.conversation); renderConvList(); updateChatHeader();
        toast(d.conversation.muted ? 'Bildirimler susturuldu.' : 'Bildirimler açıldı.');
      } catch (e) { toast(e.message); }
    });
    $('chatInfoBtn').addEventListener('click', () => {
      const c = currentConv();
      if (!c) return;
      if (c.type === 'group') openGroupInfo(c.id);
      else { const o = otherMember(c); if (o) openUserCard(o.id); }
    });

    /* mesajlar */
    $('messages').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-act]');
      if (btn) {
        const act = btn.getAttribute('data-act');
        const id = btn.getAttribute('data-id');
        if (act === 'edit') {
          S.editingId = id;
          renderMessages();
          const ta = $('editInput');
          if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
        } else if (act === 'delete') {
          if (confirm('Bu mesajı silmek istediğine emin misin?')) deleteMessage(id);
        } else if (act === 'edit-cancel') {
          S.editingId = null; renderMessages();
        } else if (act === 'edit-save') {
          saveEdit(id);
        }
        return;
      }
      const uidEl = e.target.closest('[data-uid]');
      if (uidEl) {
        const uid = uidEl.getAttribute('data-uid');
        if (uid === S.user.id) openSettings('profile');
        else if (uid) openUserCard(uid);
      }
    });

    /* yazma alanı */
    $('composer').addEventListener('submit', (e) => { e.preventDefault(); sendMessage(); });
    $('msgInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); }
    });
    $('msgInput').addEventListener('input', () => {
      autoGrow();
      if (!S.user || !S.socket || !S.socket.connected || !S.convId) return;
      if ($('msgInput').value.trim()) {
        if (!S.typingSent) { S.typingSent = true; S.socket.emit('typing', { convId: S.convId, typing: true }); }
        clearTimeout(S.typingTimer);
        S.typingTimer = setTimeout(stopTyping, 1500);
      } else stopTyping();
    });

    /* emoji */
    $('emojiBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      $('emojiPanel').classList.toggle('hidden');
    });
    EMOJIS.forEach((emoji) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'emoji';
      b.textContent = emoji;
      b.addEventListener('click', () => {
        const input = $('msgInput');
        const start = input.selectionStart == null ? input.value.length : input.selectionStart;
        const end = input.selectionEnd == null ? input.value.length : input.selectionEnd;
        input.value = input.value.slice(0, start) + emoji + input.value.slice(end);
        input.focus();
        try { input.selectionStart = input.selectionEnd = start + emoji.length; } catch (e) {}
        autoGrow();
        $('emojiPanel').classList.add('hidden');
      });
      $('emojiPanel').appendChild(b);
    });
    document.addEventListener('click', (e) => {
      const p = $('emojiPanel');
      if (!p.classList.contains('hidden') && !p.contains(e.target) && e.target !== $('emojiBtn')) p.classList.add('hidden');
    });

    /* kurulum */
    $('installBtn').addEventListener('click', async () => {
      if (!S.deferredInstall) { updateInstallNote(); return; }
      S.deferredInstall.prompt();
      try {
        const ch = await S.deferredInstall.userChoice;
        if (ch && ch.outcome === 'accepted') $('installBtn').classList.add('hidden');
      } catch (e) {}
      S.deferredInstall = null;
      updateInstallNote();
    });

    /* arama düğmeleri */
    $('callAudioBtn').addEventListener('click', () => { const c = currentConv(); if (c) startCallUI(c, 'audio'); });
    $('callVideoBtn').addEventListener('click', () => { const c = currentConv(); if (c) startCallUI(c, 'video'); });
    $('callAcceptBtn').addEventListener('click', acceptCall);
    $('callEndBtn').addEventListener('click', () => {
      const c = S.call;
      if (!c) return;
      if (c.dir === 'in' && c.state === 'ringing') declineCall();
      else endCall(c.id);
    });
    $('callMuteBtn').addEventListener('click', () => {
      const c = S.call;
      if (!c || !c.localStream) return;
      c.muted = !c.muted;
      c.localStream.getAudioTracks().forEach((t) => { t.enabled = !c.muted; });
      renderCallUi();
    });
    $('callCamBtn').addEventListener('click', () => {
      const c = S.call;
      if (!c || !c.localStream) return;
      c.camOff = !c.camOff;
      c.localStream.getVideoTracks().forEach((t) => { t.enabled = !c.camOff; });
      renderCallUi();
    });

    /* ilk dokunuşta bildirim izni (bazı tarayıcılar kullanıcı etkileşimi ister) */
    let pushGestureBound = false;
    if (!pushGestureBound) {
      pushGestureBound = true;
      document.addEventListener('pointerdown', () => {
        if (S.user && pushSupported() && Notification.permission === 'default') syncPushOnStart();
      }, { passive: true });
    }

    /* odak / görünürlük */
    window.addEventListener('focus', () => { if (S.user && S.convId) markRead(); sendClientState(); });
    window.addEventListener('blur', () => sendClientState());
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && S.user && S.convId) markRead();
      sendClientState();
    });
  }

  /* ---------------------------------------------------------- başlat */

  async function init() {
    bindStatic();
    registerSw();
    try { S.cfg = await api('/config', { noLogout: true }); } catch (e) {}
    updateInstallNote();
    // Bildirimden gelen arama bağlantısındaki parametreyi temizle.
    try {
      if (location.search && /[?&]call=/.test(location.search)) history.replaceState(null, '', location.pathname);
    } catch (e) {}

    if (S.token) {
      try {
        const d = await api('/me', { noLogout: true });
        S.user = d.user;
        enterApp();
        return;
      } catch (e) {
        forceLogout(e && e.message ? e.message : '');
        return;
      }
    }
    showAuth();
  }

  init();
})();
