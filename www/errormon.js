/* ===== AviaDoX Hata İzleme, Otomatik Çökme Günlüğü & Canlı Admin Bildirim Modülü (window.AVERR) ===== */
const AVERR = (() => {
  "use strict";

  const QUEUE_KEY = "aviadox-errlog-queue-v1";
  const SEEN_PREFIX = "aviadox-sa-errseen-";
  const NOTIF_PREFIX = "aviadox-sa-errnotif-";
  const MAX_QUEUE = 30;
  const DEDUP_WINDOW_MS = 60000;
  const MAX_AUTO_PER_MIN = 15;

  const recentFingerprints = new Map();
  let autoWindowStart = Date.now();
  let autoWindowCount = 0;
  let isSending = false;
  let flushing = false;

  // Super Admin live watcher state
  let adminUnsub = null;
  let adminInitialized = false;
  let adminKnownIds = new Set();
  let adminUid = "";

  function platformName() {
    try {
      const C = window.Capacitor;
      if (C && typeof C.getPlatform === "function") {
        const p = C.getPlatform();
        if (p === "ios" || p === "android") return p;
      }
    } catch (_) {}
    return "web";
  }

  function appVersion() {
    return (typeof AERODOX !== "undefined" && AERODOX.APP_VERSION) || "1.2.0";
  }

  function deviceSummary() {
    try {
      const ua = String(navigator.userAgent || "").replace(/\s+/g, " ").trim();
      const lang = navigator.language || "";
      const vp = `${window.innerWidth || 0}x${window.innerHeight || 0}`;
      return `${platformName()} · ${vp} · ${lang} · ${ua}`.slice(0, 260);
    } catch (_) {
      return platformName();
    }
  }

  function scrubSensitive(str) {
    return String(str == null ? "" : str)
      .replace(/(password|parola|passwd|token|authorization|secret|apikey|api_key)\s*[:=]\s*["']?[^"'\s,&;]{3,}["']?/gi, "$1:[GİZLENDİ]")
      .replace(/Bearer\s+[A-Za-z0-9._-]{10,}/gi, "Bearer [GİZLENDİ]");
  }

  function currentContext() {
    const ctx = {
      route_tab: "",
      company_id: "",
      company_name: "",
      user_name: "",
      user_role: "",
    };
    try {
      if (typeof S !== "undefined" && S) {
        if (S.isSuperAdmin) {
          ctx.route_tab = S.saTab === "errors" ? "sa:errors" : "sa:companies";
          ctx.user_role = "super_admin";
          ctx.user_name = (S.user && (S.user.displayName || S.user.email)) || "";
        } else {
          ctx.route_tab = S.tab || "";
          ctx.company_id = S.co || (S.company && S.company.id) || "";
          ctx.company_name = (S.company && S.company.name) || "";
          ctx.user_name = (S.profile && S.profile.full_name) || (S.user && (S.user.displayName || S.user.email)) || "";
          ctx.user_role = (S.profile && S.profile.role) || "";
        }
      }
    } catch (_) {}
    return ctx;
  }

  function isIgnoredNoise(msg) {
    const s = String(msg || "");
    if (!s) return true;
    if (/ResizeObserver loop/i.test(s)) return true;
    if (/WebSocket|HMR|vite|__vite/i.test(s)) return true;
    if (/Script error\.?$/i.test(s.trim())) return true;
    if (/AbortError|The user aborted a request/i.test(s)) return true;
    return false;
  }

  function loadQueue() {
    try {
      const raw = JSON.parse(localStorage.getItem(QUEUE_KEY) || "[]");
      return Array.isArray(raw) ? raw : [];
    } catch (_) {
      return [];
    }
  }

  function saveQueue(list) {
    try {
      localStorage.setItem(QUEUE_KEY, JSON.stringify((list || []).slice(-MAX_QUEUE)));
    } catch (_) {}
  }

  function enqueue(entry) {
    const q = loadQueue();
    q.push(entry);
    while (q.length > MAX_QUEUE) q.shift();
    saveQueue(q);
  }

  function canSendToCloud() {
    return (
      typeof AVDB !== "undefined" &&
      AVDB.isReady() &&
      !!AVDB.currentUser() &&
      navigator.onLine &&
      !(typeof S !== "undefined" && S && (S.demo || S.offlineGuest))
    );
  }

  function buildPayload(opts) {
    const ctx = currentContext();
    const rawTitle = scrubSensitive(opts.title || "Uygulama Hatası").trim();
    const rawMsg = scrubSensitive(opts.message || rawTitle).trim();
    const rawStack = scrubSensitive(opts.stack || "").trim();
    return {
      source: opts.source || "js_crash",
      severity: opts.severity || "error",
      category: String(opts.category || "").trim().slice(0, 80),
      title: (rawTitle || "Uygulama Hatası").slice(0, 160),
      message: (rawMsg || rawTitle || "Bilinmeyen hata").slice(0, 1000),
      stack: rawStack.slice(0, 4000),
      route_tab: String(opts.route_tab != null ? opts.route_tab : ctx.route_tab).slice(0, 40),
      company_id: String(opts.company_id != null ? opts.company_id : ctx.company_id).slice(0, 128),
      company_name: String(opts.company_name != null ? opts.company_name : ctx.company_name).slice(0, 120),
      user_name: String(opts.user_name != null ? opts.user_name : ctx.user_name).slice(0, 120),
      user_role: String(opts.user_role != null ? opts.user_role : ctx.user_role).slice(0, 40),
      platform: platformName(),
      app_version: appVersion(),
      device_info: deviceSummary(),
      occurred_at: opts.occurred_at || new Date().toISOString(),
    };
  }

  function checkAutoRateAndDedup(source, message) {
    const now = Date.now();
    if (now - autoWindowStart > 60000) {
      autoWindowStart = now;
      autoWindowCount = 0;
    }
    if (autoWindowCount >= MAX_AUTO_PER_MIN) return false;
    const fp = `${source}::${String(message || "").slice(0, 140)}`;
    const prev = recentFingerprints.get(fp) || 0;
    if (now - prev < DEDUP_WINDOW_MS) return false;
    recentFingerprints.set(fp, now);
    if (recentFingerprints.size > 80) {
      for (const [k, t] of recentFingerprints.entries()) {
        if (now - t > DEDUP_WINDOW_MS) recentFingerprints.delete(k);
      }
    }
    autoWindowCount++;
    return true;
  }

  async function sendPayload(payload, allowQueue) {
    if (isSending) {
      if (allowQueue) enqueue(payload);
      return { queued: true };
    }
    if (!canSendToCloud()) {
      if (allowQueue) enqueue(payload);
      return { queued: true };
    }
    isSending = true;
    try {
      const created = await AVDB.createErrorLog(payload);
      return { queued: false, id: created && created.id ? created.id : "" };
    } catch (_) {
      if (allowQueue) enqueue(payload);
      return { queued: true };
    } finally {
      isSending = false;
    }
  }

  function capture(opts) {
    try {
      if (typeof S !== "undefined" && S && S.demo) return;
      const source = (opts && opts.source) || "js_crash";
      const message = String((opts && opts.message) || (opts && opts.title) || "").trim();
      if (source !== "user_report" && isIgnoredNoise(message)) return;
      if (source !== "user_report" && !checkAutoRateAndDedup(source, message)) return;
      const payload = buildPayload(opts || {});
      sendPayload(payload, true).catch(() => {});
    } catch (_) {}
  }

  function captureFirestoreError(err, opType, path) {
    try {
      const p = String(path || "");
      if (p.startsWith("error_logs")) return;
      const msg = err && err.message ? err.message : String(err || "Firestore hatası");
      const code = err && err.code ? String(err.code) : "";
      capture({
        source: "firestore",
        severity: /permission-denied/i.test(code + " " + msg) ? "critical" : "error",
        category: `Firestore · ${opType || "op"}`,
        title: `Firestore ${String(opType || "islem").toUpperCase()}: ${p || "belge"}`,
        message: code ? `[${code}] ${msg}` : msg,
        stack: (err && err.stack) ? err.stack : `operationType=${opType || ""}\npath=${p}`,
      });
    } catch (_) {}
  }

  function captureApiError(endpoint, err, extra) {
    try {
      const msg = err && err.message ? err.message : String(err || "API erişim hatası");
      capture({
        source: "api_slot",
        severity: "warning",
        category: "API / Slot Merkezi",
        title: `API / Slot Hatası: ${endpoint || "/api/slot"}`,
        message: msg,
        stack: extra ? String(extra) : ((err && err.stack) || ""),
      });
    } catch (_) {}
  }

  async function submitUserReport({ category, title, message }) {
    const cleanTitle = String(title || "").trim();
    const cleanMsg = String(message || "").trim();
    if (cleanTitle.length < 3) throw new Error("Lütfen en az 3 karakterlik kısa bir başlık yazın.");
    if (cleanMsg.length < 10) throw new Error("Lütfen sorunu en az 10 karakter ile açıklayın.");
    const payload = buildPayload({
      source: "user_report",
      severity: "error",
      category: String(category || "Kullanıcı Raporu").trim(),
      title: cleanTitle,
      message: cleanMsg,
      stack: "",
    });
    return await sendPayload(payload, true);
  }

  async function flushQueue() {
    if (flushing || !canSendToCloud()) return 0;
    const items = loadQueue();
    if (!items.length) return 0;
    flushing = true;
    let sent = 0;
    const remaining = [];
    try {
      for (let i = 0; i < items.length; i++) {
        try {
          await AVDB.createErrorLog(items[i]);
          sent++;
        } catch (_) {
          remaining.push(...items.slice(i));
          break;
        }
      }
      saveQueue(remaining);
    } finally {
      flushing = false;
    }
    return sent;
  }

  /* ---------- Global JS Crash Listeners ---------- */
  if (typeof window !== "undefined") {
    window.addEventListener("error", (ev) => {
      try {
        const msg = (ev && ev.message) || (ev && ev.error && ev.error.message) || "";
        if (isIgnoredNoise(msg)) return;
        const loc = ev && ev.filename ? `${ev.filename}:${ev.lineno || 0}:${ev.colno || 0}` : "";
        const stack = (ev && ev.error && ev.error.stack) || loc;
        capture({
          source: "js_crash",
          severity: "critical",
          category: "JavaScript Çökmesi",
          title: msg.slice(0, 120) || "JavaScript Çalışma Zamanı Hatası",
          message: loc ? `${msg} (${loc})` : msg,
          stack,
        });
      } catch (_) {}
    });

    window.addEventListener("unhandledrejection", (ev) => {
      try {
        const r = ev && ev.reason;
        const msg = (r && r.message) ? r.message : String(r || "");
        if (isIgnoredNoise(msg)) return;
        // Skip structured FirestoreErrorInfo already captured in runOp
        if (msg.startsWith('{"error":') && msg.includes('"operationType"')) return;
        capture({
          source: "js_crash",
          severity: "error",
          category: "Yakalanmamış Promise Hatası",
          title: msg.slice(0, 120) || "Promise Reddedildi",
          message: msg,
          stack: (r && r.stack) ? r.stack : "",
        });
      } catch (_) {}
    });

    window.addEventListener("online", () => {
      flushQueue().catch(() => {});
    });
  }

  /* ---------- Super Admin Live Watch, Unread Tracking & Device Notifications ---------- */
  function seenKey(uid) { return SEEN_PREFIX + (uid || "admin"); }
  function notifKey(uid) { return NOTIF_PREFIX + (uid || "admin"); }

  function getLastSeenMs(uid) {
    try { return Number(localStorage.getItem(seenKey(uid)) || 0) || 0; } catch (_) { return 0; }
  }

  function rowTimeMs(row) {
    const iso = (row && (row.created_at || row.occurred_at)) || "";
    const t = Date.parse(iso);
    return Number.isFinite(t) ? t : 0;
  }

  function markAdminSeen(uid, rows) {
    if (!uid) return;
    let latest = Date.now();
    if (Array.isArray(rows) && rows.length) {
      const maxRow = rows.reduce((m, r) => Math.max(m, rowTimeMs(r)), 0);
      if (maxRow > latest) latest = maxRow;
    }
    try { localStorage.setItem(seenKey(uid), String(latest)); } catch (_) {}
  }

  function countUnread(uid, rows) {
    if (!uid || !Array.isArray(rows)) return { total: 0, reports: 0 };
    const lastSeen = getLastSeenMs(uid);
    let total = 0;
    let reports = 0;
    for (const r of rows) {
      if (r.status === "resolved" || r.status === "ignored") continue;
      if (rowTimeMs(r) > lastSeen) {
        total++;
        if (r.source === "user_report") reports++;
      }
    }
    return { total, reports };
  }

  function isAdminNotifOn(uid) {
    if (!uid) return false;
    try {
      if (localStorage.getItem(notifKey(uid)) !== "1") return false;
    } catch (_) {
      return false;
    }
    const isNative = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
    if (isNative) return true;
    return typeof Notification !== "undefined" && Notification.permission === "granted";
  }

  async function toggleAdminNotif(uid) {
    if (!uid) return { enabled: false };
    const currentlyOn = isAdminNotifOn(uid);
    if (currentlyOn) {
      try { localStorage.setItem(notifKey(uid), "0"); } catch (_) {}
      return { enabled: false, message: "Hata & sorun bildirim uyarıları kapatıldı" };
    }
    const isNative = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
    if (isNative && typeof AVNOTIF !== "undefined" && typeof AVNOTIF.ensureLocalPermission === "function") {
      const ok = await AVNOTIF.ensureLocalPermission(true);
      if (!ok) throw new Error("Cihaz bildirim izni verilmedi.");
      try { localStorage.setItem(notifKey(uid), "1"); } catch (_) {}
      return { enabled: true, message: "Cihaz bildirimleri açıldı ✔" };
    }
    if (typeof Notification === "undefined") {
      throw new Error("Bu tarayıcı masaüstü bildirimini desteklemiyor.");
    }
    let perm = Notification.permission;
    if (perm !== "granted") {
      perm = await Notification.requestPermission();
    }
    if (perm !== "granted") {
      throw new Error("Bildirim izni verilmedi. Tarayıcı ayarlarından izin verin.");
    }
    try { localStorage.setItem(notifKey(uid), "1"); } catch (_) {}
    return { enabled: true, message: "Tarayıcı bildirimleri açıldı ✔" };
  }

  function notifyAdminDevice(uid, row) {
    if (!row || !isAdminNotifOn(uid)) return;
    const isReport = row.source === "user_report";
    const prefix = isReport ? "Yeni Sorun Bildirimi" : "Kritik Sistem Hatası";
    const who = [row.company_name, row.user_name].filter(Boolean).join(" · ");
    const title = `AviaDoX · ${prefix}`;
    const body = `${who ? who + " — " : ""}${row.title || row.message || ""}`.slice(0, 180);
    if (typeof AVNOTIF !== "undefined" && typeof AVNOTIF.showSlotAlert === "function") {
      AVNOTIF.showSlotAlert(title, body, false).catch(() => {});
      return;
    }
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      try {
        new Notification(title, { body, tag: "aviadox-err-" + row.id, icon: "icons/icon-192.png" });
      } catch (_) {}
    }
  }

  function stopAdminWatch() {
    if (typeof adminUnsub === "function") {
      try { adminUnsub(); } catch (_) {}
    }
    adminUnsub = null;
    adminInitialized = false;
    adminKnownIds = new Set();
    adminUid = "";
  }

  function startAdminWatch({ uid, onRows, onNewAlert }) {
    stopAdminWatch();
    if (!uid || typeof AVDB === "undefined" || !AVDB.isReady() || !AVDB.currentUser()) return;
    adminUid = uid;
    adminInitialized = false;
    adminKnownIds = new Set();
    adminUnsub = AVDB.watchErrorLogs((rows) => {
      const list = Array.isArray(rows) ? rows : [];
      if (!adminInitialized) {
        adminInitialized = true;
        list.forEach((r) => { if (r && r.id) adminKnownIds.add(r.id); });
        if (typeof onRows === "function") onRows(list);
        return;
      }
      const newlyAdded = [];
      for (const r of list) {
        if (r && r.id && !adminKnownIds.has(r.id)) {
          adminKnownIds.add(r.id);
          newlyAdded.push(r);
        }
      }
      if (typeof onRows === "function") onRows(list);
      const alertCandidate = newlyAdded.find((r) => r.source === "user_report")
        || newlyAdded.find((r) => r.severity === "critical");
      if (alertCandidate) {
        notifyAdminDevice(adminUid, alertCandidate);
        if (typeof onNewAlert === "function") onNewAlert(alertCandidate);
      }
    }, 250);
  }

  /* ---------- CSV & JSON Export ---------- */
  function triggerDownload(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      a.remove();
      URL.revokeObjectURL(url);
    }, 1000);
  }

  function csvCell(v) {
    const s = String(v == null ? "" : v).replace(/\r?\n/g, " ");
    return `"${s.replace(/"/g, '""')}"`;
  }

  function exportCsv(rows) {
    const headers = [
      "ID", "Tarih", "Kaynak", "Önem", "Durum", "Kategori", "Başlık", "Mesaj",
      "Şirket", "Kullanıcı", "Rol", "Sekme", "Platform", "Sürüm", "Admin Notu", "Çözüm Tarihi", "Stack"
    ];
    const lines = [headers.map(csvCell).join(",")];
    (rows || []).forEach((r) => {
      lines.push([
        r.id, r.occurred_at || r.created_at, r.source, r.severity, r.status,
        r.category, r.title, r.message, r.company_name, r.user_name, r.user_role,
        r.route_tab, r.platform, r.app_version, r.admin_note, r.resolved_at, r.stack
      ].map(csvCell).join(","));
    });
    const stamp = new Date().toISOString().slice(0, 10);
    triggerDownload(`aviadox-hata-izleme-${stamp}.csv`, "\uFEFF" + lines.join("\r\n"), "text/csv;charset=utf-8");
  }

  function exportJson(rows) {
    const stamp = new Date().toISOString().slice(0, 10);
    triggerDownload(`aviadox-hata-izleme-${stamp}.json`, JSON.stringify(rows || [], null, 2), "application/json;charset=utf-8");
  }

  return {
    capture,
    captureFirestoreError,
    captureApiError,
    submitUserReport,
    flushQueue,
    getQueueCount: () => loadQueue().length,
    startAdminWatch,
    stopAdminWatch,
    markAdminSeen,
    countUnread,
    isAdminNotifOn,
    toggleAdminNotif,
    exportCsv,
    exportJson,
  };
})();
