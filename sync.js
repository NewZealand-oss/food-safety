/*
 * sync.js - login + automatic cloud sync (Supabase) for quality-guide pages.
 * Pages keep using localStorage as before; this file mirrors these keys to the cloud:
 *   qg1, ghee-db1, qgf|<form>|<year>-<month>
 * Load order in each page:  supabase-js (CDN) -> sync.js -> page code (type="text/plain" id="app-js")
 */
(function () {
  "use strict";
  var SUPABASE_URL = "https://iusuuobeiwponolanfiq.supabase.co";
  var SUPABASE_KEY = "sb_publishable_mMfzJpGd4F5FVTO8i6UWmA_mrtljBH4";
  var EMAIL_DOMAIN = "example.com";
  var TRACK = /^(qg1|ghee-db1|qgf\|.+)$/;
  var DIRTY_KEY = "qg:dirty", LINKED_KEY = "qg:linked", ROLE_KEY = "qg:role";

  var LS;
  try { LS = window.localStorage; LS.getItem("x"); } catch (e) { LS = null; }
  var origGet = Storage.prototype.getItem, origSet = Storage.prototype.setItem, origRemove = Storage.prototype.removeItem;
  function rGet(k) { try { return origGet.call(LS, k); } catch (e) { return null; } }
  function rSet(k, v) { try { origSet.call(LS, k, v); return true; } catch (e) { return false; } }
  function rDel(k) { try { origRemove.call(LS, k); } catch (e) {} }

  var client = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
  });
  window.__qgStarted = true;
  var failEl = document.getElementById("qg-fail"); if (failEl) failEl.remove();
  var lastErr = "", role = null, readOnly = false;
  var user = null, shimOn = false, flushing = false, timer = null, retry = null;

  /* ---------- tiny UI ---------- */
  var css = document.createElement("style");
  css.textContent =
    "#qg-ov{position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:#f4f6f8;color:#111;font:15px system-ui,-apple-system,'Segoe UI',Tahoma,sans-serif;direction:rtl}" +
    "#qg-ov .c{width:min(92vw,340px);background:#fff;border-radius:16px;padding:24px;box-shadow:0 8px 30px rgba(0,0,0,.12)}" +
    "#qg-ov h2{margin:0 0 4px;font-size:20px}#qg-ov p{margin:0 0 14px;color:#666;font-size:13px;line-height:1.7}" +
    "#qg-ov input{width:100%;box-sizing:border-box;padding:12px;margin:0 0 10px;border:1px solid #cfd6dd;border-radius:10px;font:inherit;background:#fff;color:#111}" +
    "#qg-ov button{width:100%;padding:12px;border:0;border-radius:10px;font:inherit;font-weight:700;background:#1565c0;color:#fff;cursor:pointer;margin-top:4px}" +
    "#qg-ov button.s{background:#e8edf2;color:#222}#qg-ov .e{color:#c62828;font-size:13px;min-height:18px;margin:0 0 6px}" +
    "@media(prefers-color-scheme:dark){#qg-ov{background:#0b1220;color:#eee}#qg-ov .c{background:#162033}#qg-ov p{color:#9fb0c3}#qg-ov input{background:#0f1a2b;color:#eee;border-color:#2b3b52}#qg-ov button.s{background:#24344d;color:#eee}}" +
    "#qg-badge{position:fixed;top:6px;left:6px;z-index:2147483000;display:flex;gap:6px;align-items:center;font:11px system-ui,sans-serif;background:rgba(20,30,45,.78);color:#fff;border-radius:999px;padding:3px 4px 3px 10px;direction:rtl}" +
    "#qg-badge button{border:0;background:rgba(255,255,255,.2);color:#fff;border-radius:999px;padding:3px 9px;font:inherit;cursor:pointer}@media print{#qg-badge{display:none!important}}";
  document.documentElement.appendChild(css);

  var ov = document.createElement("div");
  ov.id = "qg-ov";
  document.documentElement.appendChild(ov);
  function card(html) { ov.innerHTML = '<div class="c">' + html + "</div>"; return ov; }
  function loading(msg) { card("<h2>" + (msg || "جاري التحميل...") + "</h2>"); }

  function askLogin(errMsg) {
    return new Promise(function (resolve) {
      var canOffline = !!rGet(LINKED_KEY);
      card('<h2>تسجيل الدخول</h2><p>دليل الجودة - مصنع نيوزلاندا الحلوب</p>' +
        '<form id="qg-f"><input id="qg-u" autocomplete="username" placeholder="اسم المستخدم" autocapitalize="none" autocorrect="off">' +
        '<input id="qg-p" type="password" autocomplete="current-password" placeholder="كلمة السر">' +
        '<div class="e" id="qg-e"></div><button type="submit">دخول</button>' +
        (canOffline ? '<button type="button" class="s" id="qg-off">تشغيل بدون اتصال</button>' : "") + "</form>");
      var f = ov.querySelector("#qg-f"), e = ov.querySelector("#qg-e");
      if (errMsg) e.textContent = errMsg;
      f.addEventListener("submit", function (ev) {
        ev.preventDefault();
        var u = ov.querySelector("#qg-u").value, p = ov.querySelector("#qg-p").value;
        if (!u || !p) { e.textContent = "اكتب اسم المستخدم وكلمة السر"; return; }
        e.textContent = "جاري الدخول...";
        client.auth.signInWithPassword({ email: toEmail(u), password: p }).then(function (r) {
          if (r.error) {
            var net = /fetch|network|failed/i.test(r.error.message || "");
            e.textContent = net ? "مفيش اتصال بالإنترنت" : "اسم المستخدم أو كلمة السر غلط";
          } else resolve(r.data.user);
        }, function () { e.textContent = "مفيش اتصال بالإنترنت"; });
      });
      var off = ov.querySelector("#qg-off");
      if (off) off.addEventListener("click", function () { resolve(null); });
    });
  }

  function askConflict() {
    return new Promise(function (resolve) {
      card('<h2>لقينا بيانات مختلفة</h2><p>فيه بيانات على الجهاز ده وبيانات تانية محفوظة على السحابة. تستخدم أنهي؟ (النسخة اللي هتتساب بتتحفظ احتياطيًا على الجهاز)</p>' +
        '<button id="qg-cloud">استخدم بيانات السحابة</button><button class="s" id="qg-local">ارفع بيانات الجهاز ده</button>');
      ov.querySelector("#qg-cloud").onclick = function () { resolve("cloud"); };
      ov.querySelector("#qg-local").onclick = function () { resolve("local"); };
    });
  }

  var badge, badgeTxt;
  function setStatus(s) {
    if (!badgeTxt) return;
    badgeTxt.textContent = s === "ok" ? "☁ متزامن" : s === "busy" ? "☁ ..." : s === "offline" ? "⚠ غير متزامن" : s === "ro" ? "👁 عرض فقط" : "☁";
  }
  function addBadge() {
    badge = document.createElement("div");
    badge.id = "qg-badge";
    badge.innerHTML = '<span id="qg-bt"></span><button type="button">خروج</button>';
    document.body.appendChild(badge);
    badgeTxt = badge.querySelector("#qg-bt");
    badgeTxt.style.cursor = "pointer";
    badgeTxt.onclick = function () { alert(lastErr ? "سبب عدم المزامنة:\n" + lastErr : "كل حاجة متزامنة"); };
    badge.querySelector("button").onclick = logout;
    setStatus(readOnly ? "ro" : getDirtyKeys().length ? "offline" : "ok");
  }

  /* ---------- helpers ---------- */
  function toEmail(u) {
    u = String(u || "").trim().toLowerCase();
    return u.indexOf("@") >= 0 ? u : u + "@" + EMAIL_DOMAIN;
  }
  function getDirty() { try { return JSON.parse(rGet(DIRTY_KEY) || "{}") || {}; } catch (e) { return {}; } }
  function setDirty(o) { rSet(DIRTY_KEY, JSON.stringify(o)); }
  function getDirtyKeys() { return Object.keys(getDirty()); }
  function trackedLocal() {
    var o = {};
    if (!LS) return o;
    for (var i = 0; i < LS.length; i++) {
      var k = LS.key(i);
      if (TRACK.test(k)) o[k] = rGet(k);
    }
    return o;
  }

  /* ---------- sync down (login time) ---------- */
  async function syncDown() {
    var res = await client.from("kv").select("k,v");
    if (res.error) throw res.error;
    var remote = {};
    (res.data || []).forEach(function (r) { remote[r.k] = typeof r.v === "string" ? r.v : JSON.stringify(r.v); });
    var local = trackedLocal(), dirty = getDirty();
    var linked = rGet(LINKED_KEY) === user.id;
    if (readOnly) {
      Object.keys(remote).forEach(function (k) { rSet(k, remote[k]); });
      setDirty({});
      rSet(LINKED_KEY, user.id);
      return;
    }
    var keys = {};
    Object.keys(remote).concat(Object.keys(local)).forEach(function (k) { keys[k] = 1; });
    var push = [], del = [], conflicts = [];
    Object.keys(keys).forEach(function (k) {
      var inR = remote[k] !== undefined, inL = local[k] !== undefined;
      if (dirty[k]) { if (inL) push.push(k); else if (inR) del.push(k); return; }
      if (inR && !inL) rSet(k, remote[k]);
      else if (!inR && inL) push.push(k);
      else if (remote[k] !== local[k]) { if (linked) rSet(k, remote[k]); else conflicts.push(k); }
    });
    if (conflicts.length) {
      var choice = await askConflict();
      loading("جاري المزامنة...");
      conflicts.forEach(function (k) {
        if (choice === "cloud") { rSet("qgbak|" + k, local[k]); rSet(k, remote[k]); }
        else push.push(k);
      });
    }
    var nd = {};
    if (push.length) {
      var rows = push.map(function (k) { return { k: k, v: rGet(k), updated_at: new Date().toISOString() }; });
      var u = await client.from("kv").upsert(rows, { onConflict: "k" });
      if (u.error) { lastErr = u.error.message || String(u.error); push.forEach(function (k) { nd[k] = 1; }); }
    }
    for (var i = 0; i < del.length; i++) {
      var d = await client.from("kv").delete().eq("k", del[i]);
      if (d.error) nd[del[i]] = 1;
    }
    setDirty(nd);
    rSet(LINKED_KEY, user.id);
  }

  /* ---------- sync up (live) ---------- */
  function installShim() {
    if (shimOn || !LS) return;
    shimOn = true;
    Storage.prototype.setItem = function (k, v) {
      origSet.call(this, k, v);
      if (this === LS && TRACK.test(k)) queue(k);
    };
    Storage.prototype.removeItem = function (k) {
      origRemove.call(this, k);
      if (this === LS && TRACK.test(k)) queue(k);
    };
  }
  function queue(k) {
    if (readOnly) return;
    var d = getDirty(); d[k] = 1; setDirty(d);
    setStatus("busy");
    clearTimeout(timer);
    timer = setTimeout(flush, 600);
  }
  async function flush() {
    clearTimeout(timer);
    if (flushing || !user || readOnly) return;
    var keys = getDirtyKeys();
    if (!keys.length) { setStatus("ok"); return; }
    flushing = true;
    var snap = {};
    keys.forEach(function (k) { snap[k] = rGet(k); });
    var ok = true;
    try {
      var up = keys.filter(function (k) { return snap[k] !== null; });
      var dl = keys.filter(function (k) { return snap[k] === null; });
      if (up.length) {
        var r = await client.from("kv").upsert(up.map(function (k) {
          return { k: k, v: snap[k], updated_at: new Date().toISOString() };
        }), { onConflict: "k" });
        if (r.error) throw r.error;
      }
      for (var i = 0; i < dl.length; i++) {
        var x = await client.from("kv").delete().eq("k", dl[i]);
        if (x.error) throw x.error;
      }
      var d = getDirty();
      keys.forEach(function (k) { if (rGet(k) === snap[k]) delete d[k]; });
      setDirty(d);
    } catch (e) {
      lastErr = (e && (e.message || e.details)) || String(e);
      console.warn("sync push failed", e);
      ok = false;
      clearTimeout(retry);
      retry = setTimeout(flush, 15000);
    }
    flushing = false;
    if (getDirtyKeys().length) { if (ok) timer = setTimeout(flush, 300); else setStatus("offline"); }
    else { lastErr = ""; setStatus("ok"); }
  }

  async function logout() {
    await flush();
    if (getDirtyKeys().length && !confirm("فيه تعديلات لسه ما اتحفظتش على السحابة. لو خرجت دلوقتي هتضيع. تخرج برضه؟")) return;
    try { await client.auth.signOut(); } catch (e) {}
    var local = trackedLocal();
    Object.keys(local).forEach(rDel);
    rDel(DIRTY_KEY); rDel(LINKED_KEY);
    location.reload();
  }

  /* ---------- boot ---------- */
  var domReady = new Promise(function (r) {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", r); else r();
  });

  async function boot() {
    loading();
    try {
      var s = await client.auth.getSession();
      user = s.data && s.data.session ? s.data.session.user : null;
    } catch (e) { user = null; }
    if (!user) user = await askLogin();
    if (user) {
      try {
        var rr = await client.rpc("my_role");
        if (rr.error) throw rr.error;
        role = rr.data;
        if (role) rSet(ROLE_KEY, role); else rDel(ROLE_KEY);
      } catch (e) { role = rGet(ROLE_KEY); lastErr = (e && e.message) || String(e); }
      if (!role && !lastErr) {
        card('<h2>الحساب ده مش متسجل بصلاحية</h2><p>كلّم المسؤول عشان يضيف إيميلك في جدول الصلاحيات.</p><button id="qg-out">خروج</button>');
        ov.querySelector("#qg-out").onclick = async function () { try { await client.auth.signOut(); } catch (e) {} location.reload(); };
        return;
      }
      readOnly = role === "viewer";
      loading("جاري المزامنة...");
      try { await syncDown(); } catch (e) { lastErr = (e && (e.message || e.details)) || String(e); console.warn("sync down failed", e); }
      installShim();
    }
    await domReady;
    var src = document.getElementById("app-js");
    if (src) {
      var s2 = document.createElement("script");
      s2.textContent = src.textContent;
      document.body.appendChild(s2);
    }
    ov.remove();
    if (user) {
      addBadge();
      flush();
      window.addEventListener("online", flush);
      document.addEventListener("visibilitychange", function () { if (document.visibilityState === "hidden") flush(); });
      window.addEventListener("pagehide", flush);
      client.auth.onAuthStateChange(function (ev) { if (ev === "SIGNED_OUT" && user) { user = null; setStatus("offline"); } });
    }
  }
  window.Sync = { client: client, flush: flush, logout: logout };
  boot();
})();
