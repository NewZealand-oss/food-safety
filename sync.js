/* دليل الجودة - مزامنة البيانات وتسجيل الدخول (Supabase) */
(function () {
  'use strict';
  var URL_ = 'https://iusuuobeiwponolanfiq.supabase.co';
  var KEY = 'sb_publishable_mMfzJpGd4F5FVTO8i6UWmA_mrtljBH4';
  var LS = window.localStorage;
  var _set = Storage.prototype.setItem, _rm = Storage.prototype.removeItem, _get = Storage.prototype.getItem;
  var isK = function (k) { return /^(qg1|ghee-db1)$/.test(k) || k.indexOf('qgf|') === 0; };
  function jg(k, d) { try { var v = JSON.parse(_get.call(LS, k)); return v == null ? d : v; } catch (e) { return d; } }
  function js(k, v) { _set.call(LS, k, JSON.stringify(v)); }

  var INT = false, sess = jg('qg-sess', null), role = jg('qg-role', null);
  var meta = jg('qg-meta', {}), seen = jg('qg-seen', []), pend = {}, timer = null, state = 'saved';
  var RO = function () { return !(role === 'admin' || role === 'editor'); };

  /* ---------- حماية الكتابة وربطها بالمزامنة ---------- */
  Storage.prototype.setItem = function (k, v) {
    if (this === LS && isK(k) && !INT) {
      if (RO()) return;
      _set.call(this, k, v); meta[k] = Date.now(); js('qg-meta', meta); queue(k); return;
    }
    return _set.call(this, k, v);
  };
  Storage.prototype.removeItem = function (k) {
    if (this === LS && isK(k) && !INT) {
      if (RO()) return;
      _rm.call(this, k); delete meta[k]; js('qg-meta', meta); queue(k); return;
    }
    return _rm.call(this, k);
  };

  /* ---------- واجهة الطلبات ---------- */
  function setSess(j, email) {
    sess = { at: j.access_token, rt: j.refresh_token, exp: j.expires_at || (Date.now() / 1000 + j.expires_in), email: email };
    js('qg-sess', sess);
  }
  async function tok() {
    if (!sess) throw new Error('noauth');
    if (sess.exp - Date.now() / 1000 < 60) {
      var r = await fetch(URL_ + '/auth/v1/token?grant_type=refresh_token', {
        method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: sess.rt })
      });
      if (!r.ok) { if (r.status >= 400 && r.status < 500) logout(); throw new Error('expired'); }
      setSess(await r.json(), sess.email);
    }
    return sess.at;
  }
  async function api(method, path, body, extra) {
    var t = await tok();
    var h = Object.assign({ apikey: KEY, Authorization: 'Bearer ' + t }, extra || {});
    return fetch(URL_ + path, { method: method, headers: h, body: body, keepalive: typeof body === 'string' && body.length < 60000 });
  }

  /* ---------- حفظ التعديلات على المخزن ---------- */
  function queue(k) {
    pend[k] = 1; state = 'saving'; ui();
    clearTimeout(timer); timer = setTimeout(flush, 800);
  }
  async function flush() {
    var ks = Object.keys(pend); if (!ks.length) { state = 'saved'; ui(); return; }
    var up = [], del = [], pushed = {};
    ks.forEach(function (k) {
      var v = _get.call(LS, k);
      if (v === null) del.push(k); else { pushed[k] = v; up.push({ k: k, v: v, updated_at: new Date().toISOString() }); }
    });
    try {
      if (up.length) {
        var r = await api('POST', '/rest/v1/kv?on_conflict=k', JSON.stringify(up), { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' });
        if (!r.ok) throw new Error('up');
      }
      for (var i = 0; i < del.length; i++) {
        var d = await api('DELETE', '/rest/v1/kv?k=eq.' + encodeURIComponent(del[i]));
        if (!d.ok) throw new Error('del');
      }
      var again = false;
      ks.forEach(function (k) {
        var cur = _get.call(LS, k);
        if (cur === null ? del.indexOf(k) > -1 : cur === pushed[k]) {
          delete pend[k];
          if (cur === null) seen = seen.filter(function (x) { return x !== k; });
          else if (seen.indexOf(k) < 0) seen.push(k);
        } else again = true;
      });
      js('qg-seen', seen);
      state = again ? 'saving' : 'saved'; ui();
      if (again) { clearTimeout(timer); timer = setTimeout(flush, 500); }
    } catch (e) {
      state = 'offline'; ui(); clearTimeout(timer); timer = setTimeout(flush, 10000);
    }
  }

  /* ---------- جلب البيانات من المخزن ---------- */
  function applyLocal(k, v, rt) { INT = true; _set.call(LS, k, v); INT = false; meta[k] = rt; }
  async function pull() {
    var r = await api('GET', '/rest/v1/kv?select=k,v,updated_at');
    if (!r.ok) throw new Error('pull');
    var rows = await r.json(), rem = {}, changed = false;
    rows.forEach(function (x) {
      if (!isK(x.k)) return;
      rem[x.k] = 1;
      var lv = _get.call(LS, x.k), rt = Date.parse(x.updated_at) || 0;
      if (lv === null) { applyLocal(x.k, x.v, rt); changed = true; }
      else if (lv !== x.v) {
        if (RO() || (!pend[x.k] && rt > (meta[x.k] || 0))) { applyLocal(x.k, x.v, rt); changed = true; }
        else pend[x.k] = 1;
      }
      if (seen.indexOf(x.k) < 0) seen.push(x.k);
    });
    var lk = []; for (var i = 0; i < LS.length; i++) lk.push(LS.key(i));
    lk.forEach(function (k) {
      if (!isK(k) || rem[k]) return;
      if (seen.indexOf(k) > -1) {
        if (!pend[k]) { INT = true; _rm.call(LS, k); INT = false; seen = seen.filter(function (z) { return z !== k; }); changed = true; }
      } else if (!RO()) pend[k] = 1;
    });
    js('qg-seen', seen); js('qg-meta', meta);
    if (Object.keys(pend).length) { state = 'saving'; ui(); flush(); }
    return changed;
  }
  function canReload() {
    if (RO()) return true;
    if (Object.keys(pend).length) return false;
    var a = document.activeElement;
    return !(a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)));
  }
  function reloadOnce() {
    var last = +sessionStorage.getItem('qg-rl') || 0;
    if (Date.now() - last < 4000) return;
    sessionStorage.setItem('qg-rl', Date.now()); location.reload();
  }
  function sync() {
    if (!sess) return;
    pull().then(function (ch) { if (ch && canReload()) reloadOnce(); }).catch(function () { state = 'offline'; ui(); });
  }

  /* ---------- الدخول والخروج ---------- */
  async function login(u, p) {
    u = (u || '').trim().toLowerCase();
    var email = u.indexOf('@') > -1 ? u : u + '@example.com';
    var r = await fetch(URL_ + '/auth/v1/token?grant_type=password', {
      method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email, password: p })
    });
    if (!r.ok) throw new Error('bad');
    setSess(await r.json(), email);
    var rr = await api('GET', '/rest/v1/roles?select=role');
    if (!rr.ok) { logout(true); throw new Error('rolefail:' + rr.status); }
    var a = await rr.json();
    role = (a && a[0] && a[0].role) || 'none';
    if (role === 'none') { logout(true); throw new Error('norole'); }
    js('qg-role', role);
    await pull();
  }
  function logout(noReload) {
    ['qg-sess', 'qg-role', 'qg-meta', 'qg-seen'].forEach(function (k) { _rm.call(LS, k); });
    var lk = []; for (var i = 0; i < LS.length; i++) lk.push(LS.key(i));
    lk.forEach(function (k) { if (isK(k)) _rm.call(LS, k); });
    sess = null; role = null;
    if (!noReload) location.reload();
  }

  /* ---------- الواجهة ---------- */
  function ui() {
    var e = document.getElementById('qg-st'); if (!e) return;
    e.textContent = state === 'saved' ? '✓ محفوظ' : state === 'saving' ? '… جاري الحفظ' : '⚠ لم يُحفظ (لا اتصال)';
    e.style.color = state === 'offline' ? '#ffb4a9' : '#b8f0d2';
  }
  function roleAr() { return role === 'admin' ? 'مدير' : role === 'editor' ? 'تعديل' : 'قراءة فقط'; }
  function addCss(css) { var s = document.createElement('style'); s.textContent = css; document.head.appendChild(s); }

  var P = location.pathname, ro = '';
  if (/forms\.html$/.test(P)) {
    ro = 'button[onclick^="addRow"],button[onclick^="delRow"],#clr{display:none!important}td[contenteditable],.v[contenteditable],td.yn{pointer-events:none}';
  } else if (/ghee-audit\.html$/.test(P)) {
    ro = '#b-save,#b-new,#b-sample,[data-del]{display:none!important}.opt,.dch,#m-auditor,#m-date,#m-shift,#m-type,.ans textarea,.ans input,.lines input{pointer-events:none}';
  } else {
    ro = 'label:has(input[type=file]),[onclick*="addItem"],[onclick*="V.edit"],[onclick*="V.cf"],[onclick*="delF"],[onclick*="delI"],[onclick*="saveF"],[onclick*="impo"],[onclick*="wipe"],[onclick*="migF"],[onclick*="go(\'up\')"],.card:has(#nn){display:none!important}input[data-k]{pointer-events:none}';
  }
  if (sess && RO()) {
    addCss(ro);
    document.addEventListener('DOMContentLoaded', function () {
      new MutationObserver(function () {
        document.querySelectorAll('[contenteditable=true]').forEach(function (e) { e.setAttribute('contenteditable', 'false'); });
      }).observe(document.body, { childList: true, subtree: true });
    });
  }
  addCss('@media print{#qg-pill{display:none!important}}');

  function loginBox() {
    var d = document.createElement('div');
    d.id = 'qg-login';
    d.setAttribute('dir', 'rtl');
    d.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#f4f2ea;display:grid;place-items:center;font-family:Cairo,Tahoma,sans-serif;padding:18px';
    d.innerHTML = '<form id="qg-f" style="background:#fff;border:1px solid #ddd7c8;border-radius:20px;padding:26px;width:100%;max-width:360px;color:#241a3a">' +
      '<div style="text-align:center;margin-bottom:14px"><div style="font-size:20px;font-weight:800">دليل الجودة</div><div style="font-size:13px;color:#6d6784">مصنع نيوزلاندا الحلوب</div></div>' +
      '<label style="font-size:12px;color:#6d6784">اسم المستخدم</label>' +
      '<input id="qg-u" autocomplete="username" autocapitalize="none" style="width:100%;margin:4px 0 12px;padding:11px;border:1px solid #ddd7c8;border-radius:12px;font:inherit;direction:ltr;text-align:left" placeholder="mahmoud">' +
      '<label style="font-size:12px;color:#6d6784">كلمة السر</label>' +
      '<input id="qg-p" type="password" autocomplete="current-password" style="width:100%;margin:4px 0 12px;padding:11px;border:1px solid #ddd7c8;border-radius:12px;font:inherit;direction:ltr;text-align:left">' +
      '<div id="qg-e" style="color:#b8362b;font-size:13px;min-height:18px;margin-bottom:6px"></div>' +
      '<button id="qg-b" type="submit" style="width:100%;border:0;border-radius:12px;padding:12px;background:#4f2b8a;color:#fff;font:inherit;font-weight:700;cursor:pointer">دخول</button></form>';
    document.body.appendChild(d);
    document.getElementById('qg-f').addEventListener('submit', async function (ev) {
      ev.preventDefault();
      var b = document.getElementById('qg-b'), e = document.getElementById('qg-e');
      b.disabled = true; b.textContent = 'جاري الدخول...'; e.textContent = '';
      try {
        await login(document.getElementById('qg-u').value, document.getElementById('qg-p').value);
        sessionStorage.setItem('qg-rl', Date.now()); location.reload();
      } catch (er) {
        e.textContent = er.message.indexOf('rolefail') === 0 ? 'تعذر قراءة الصلاحيات من المخزن (' + er.message.split(':')[1] + '). شغّل كود الـ grant في SQL Editor.' : er.message === 'norole' ? 'الحساب غير مضاف في جدول الصلاحيات (roles) بنفس الإيميل.' : er.message === 'bad' ? 'اسم المستخدم أو كلمة السر غير صحيحة.' : 'تعذر الاتصال. تأكد من الإنترنت وحاول مرة أخرى.';
        b.disabled = false; b.textContent = 'دخول';
      }
    });
  }
  function pill() {
    var d = document.createElement('div');
    d.id = 'qg-pill';
    d.style.cssText = 'position:fixed;top:4px;left:50%;transform:translateX(-50%);z-index:9000;background:#241a3aee;color:#fff;border-radius:99px;padding:3px 12px;font:600 11px Cairo,Tahoma,sans-serif;display:flex;gap:10px;align-items:center;white-space:nowrap';
    d.innerHTML = '<span>👤 ' + sess.email.split('@')[0] + ' · ' + roleAr() + '</span><span id="qg-st"></span><button id="qg-x" style="background:none;border:0;color:#d9c9ff;font:inherit;cursor:pointer;text-decoration:underline">خروج</button>';
    document.body.appendChild(d);
    document.getElementById('qg-x').onclick = function () { logout(); };
    ui();
  }

  document.addEventListener('DOMContentLoaded', function () {
    if (!sess) { loginBox(); return; }
    pill(); sync();
    setInterval(sync, 30000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) sync(); });
  });
  window.addEventListener('pagehide', function () { if (Object.keys(pend).length) flush(); });

  /* ---------- الملفات ---------- */
  async function upload(id, blob) {
    var r = await api('POST', '/storage/v1/object/files/' + encodeURIComponent(id), blob, { 'x-upsert': 'true', 'Content-Type': blob.type || 'application/octet-stream' });
    if (!r.ok) throw new Error('upload');
  }
  async function download(id) {
    if (!sess) return null;
    var r = await api('GET', '/storage/v1/object/authenticated/files/' + encodeURIComponent(id));
    return r.ok ? await r.blob() : null;
  }
  async function remove(id) { try { await api('DELETE', '/storage/v1/object/files/' + encodeURIComponent(id)); } catch (e) { } }

  window.QG = { upload: upload, download: download, remove: remove, role: function () { return role; }, logout: logout };
})();
