/* ===== AviaDoX İki Kademeli Duyuru & Güncelleme Sistemi (window.AVANN) =====
 *  - Platform Süper Admin (pckobat@gmail.com, yandi.eray@gmail.com) → Tüm / Seçili Şirket Yetkilileri
 *  - Şirket Yöneticileri (admin, flight_mgr, ground_mgr) → Tümü / Pilotlar / Pilot / Gözlemci Pilot / Yer Ekibi
 *  - Panelde kapatılamaz sabit kırmızı zemin üzerine beyaz duyuru kartları
 *  - Android (APK), iOS (IPA) ve Web anlık yerel bildirim + kapalı uygulama FCM push hazırlığı
 */
const AVANN = (() => {
  "use strict";

  const SEEN_PREFIX = "aviadox-ann-seen-v1:";
  const DISMISSED_PREFIX = "aviadox-ann-dismissed-v1:";
  const READS_CACHE_PREFIX = "aviadox-ann-reads-v1:";
  const MAX_ATTACH = 4;

  const CAT_LABELS = {
    announcement: "Duyuru",
    update: "Güncelleme Bilgisi",
    urgent: "Acil Bildirim",
  };

  const GROUP_LABELS = {
    managers: "Şirket Yetkilileri",
    all: "Tüm Çalışanlar",
    pilot_group: "Pilotlar (Pilot & Gözlemci)",
    pilot: "Pilotlar",
    copilot: "Gözlemci Pilotlar",
    ground: "Yer Ekibi",
  };

  const state = {
    unsub: null,
    myReadsUnsub: null,
    mgrReadsUnsub: null,
    fileCache: new Map(),      // fileId -> { file_data, file_name, file_mime }
    myReads: new Map(),        // annId -> readDoc
    allReadsByAnn: new Map(),  // annId -> readDoc[]
    lastAnnouncements: new Map(), // annId -> ann
    pendingFiles: {
      platform: [],            // File[]
      company: [],             // File[]
    },
    drafts: {
      platform: { title: "", body: "", category: "announcement", expires_at: "" },
      company: { title: "", body: "", category: "announcement", target_group: "all", expires_at: "" },
    },
    platSelectedCos: new Set(),
    platTargetAll: true,
    platCoQuery: "",
    lightboxId: null,
    expandedIds: new Set(),
    sessionOpenedIds: new Set(),
    openStatsIds: new Set(),
    showReadInPanel: false,
    ctx: null,                 // { uid, coId, companyName, userName, userRole, isDemo, onRender }
    pushTokenBound: false,
    lastTokenCtx: null,
  };

  function setDraft(scopeKey, field, val) {
    const key = scopeKey === "platform" ? "platform" : "company";
    state.drafts[key][field] = String(val == null ? "" : val);
  }

  function clearDraft(scopeKey) {
    const key = scopeKey === "platform" ? "platform" : "company";
    state.drafts[key] = key === "platform"
      ? { title: "", body: "", category: "announcement", expires_at: "" }
      : { title: "", body: "", category: "announcement", target_group: "all", expires_at: "" };
  }

  function escHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[c]));
  }

  function jsStr(s) {
    return String(s == null ? "" : s)
      .replace(/\\/g, "\\\\")
      .replace(/'/g, "\\'")
      .replace(/"/g, "&quot;")
      .replace(/</g, "\\x3c")
      .replace(/>/g, "\\x3e");
  }

  function fmtDateTR(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso).slice(0, 10);
    const p = (n) => String(n).padStart(2, "0");
    return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function fmtBytes(n) {
    const v = Number(n) || 0;
    if (!v) return "";
    if (v < 1024) return `${v} B`;
    if (v < 1024 * 1024) return `${Math.round(v / 1024)} KB`;
    return `${(v / (1024 * 1024)).toFixed(1)} MB`;
  }

  function todayYmd() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  function isExpired(ann) {
    const exp = String((ann && ann.expires_at) || "").trim();
    if (!exp || exp.length < 10) return false;
    return exp.slice(0, 10) < todayYmd();
  }

  function isActiveAndValid(ann) {
    return !!(ann && ann.active !== false && !isExpired(ann));
  }

  function getLegacyDismissedSet(uid) {
    const out = new Set();
    if (!uid) return out;
    try {
      const raw = JSON.parse(localStorage.getItem(DISMISSED_PREFIX + uid) || "[]");
      if (Array.isArray(raw)) raw.forEach((id) => { if (id) out.add(String(id)); });
    } catch (_) {}
    return out;
  }

  function loadLocalReadsMap(uid) {
    const out = {};
    if (!uid) return out;
    try {
      const raw = JSON.parse(localStorage.getItem(READS_CACHE_PREFIX + uid) || "{}");
      if (raw && typeof raw === "object") return raw;
    } catch (_) {}
    return out;
  }

  function saveLocalReadsMap(uid, mapObj) {
    if (!uid || !mapObj) return;
    try {
      const keys = Object.keys(mapObj);
      if (keys.length > 400) {
        keys.sort((a, b) => String((mapObj[b] && mapObj[b].read_at_iso) || "").localeCompare(String((mapObj[a] && mapObj[a].read_at_iso) || "")));
        keys.slice(400).forEach((k) => { delete mapObj[k]; });
      }
      localStorage.setItem(READS_CACHE_PREFIX + uid, JSON.stringify(mapObj));
    } catch (_) {}
  }

  function hydrateLocalReads(uid) {
    state.myReads.clear();
    if (!uid) return;
    const cached = loadLocalReadsMap(uid);
    Object.keys(cached).forEach((annId) => {
      if (cached[annId] && cached[annId].read) state.myReads.set(String(annId), cached[annId]);
    });
    // Eski yerel kapatma kayıtlarını geri getirilebilir 'okundu' durumuna dönüştür
    getLegacyDismissedSet(uid).forEach((annId) => {
      if (!state.myReads.has(annId)) {
        state.myReads.set(annId, {
          announcement_id: annId,
          user_id: uid,
          read: true,
          dismissed: true,
          read_at_iso: "",
          legacy: true,
        });
      }
    });
  }

  function indexAllReads(rows) {
    state.allReadsByAnn.clear();
    (Array.isArray(rows) ? rows : []).forEach((r) => {
      if (!r || !r.announcement_id || !r.read) return;
      const aid = String(r.announcement_id);
      if (!state.allReadsByAnn.has(aid)) state.allReadsByAnn.set(aid, []);
      state.allReadsByAnn.get(aid).push(r);
    });
    state.allReadsByAnn.forEach((arr) => {
      arr.sort((a, b) => String(b.read_at_iso || "").localeCompare(String(a.read_at_iso || "")));
    });
  }

  function upsertIntoAllReads(rec) {
    if (!rec || !rec.announcement_id || !rec.user_id) return;
    const aid = String(rec.announcement_id);
    const list = state.allReadsByAnn.get(aid) || [];
    const idx = list.findIndex((x) => x.user_id === rec.user_id);
    if (idx >= 0) list[idx] = { ...list[idx], ...rec };
    else list.unshift(rec);
    list.sort((a, b) => String(b.read_at_iso || "").localeCompare(String(a.read_at_iso || "")));
    state.allReadsByAnn.set(aid, list);
  }

  function getReadRecord(uid, annId) {
    const key = String(annId || "");
    if (!key) return null;
    if (state.myReads.has(key)) return state.myReads.get(key);
    if (uid) {
      const local = loadLocalReadsMap(uid);
      if (local[key] && local[key].read) {
        state.myReads.set(key, local[key]);
        return local[key];
      }
      if (getLegacyDismissedSet(uid).has(key)) {
        const rec = { announcement_id: key, user_id: uid, read: true, dismissed: true, read_at_iso: "", legacy: true };
        state.myReads.set(key, rec);
        return rec;
      }
    }
    return null;
  }

  function isReadByUser(uid, annId) {
    const rec = getReadRecord(uid, annId);
    return !!(rec && rec.read);
  }

  function isDismissed(uid, annId) {
    const rec = getReadRecord(uid, annId);
    return !!(rec && rec.dismissed);
  }

  function triggerRender() {
    if (state.ctx && typeof state.ctx.onRender === "function") {
      state.ctx.onRender();
    } else if (typeof window.render === "function") {
      window.render();
    }
  }

  function recordRead(annId, dismissed, explicitUid) {
    const id = String(annId || "");
    if (!id) return Promise.resolve(null);
    const ctx = state.ctx || {};
    const uid = String(explicitUid || ctx.uid || "");
    const ann = state.lastAnnouncements.get(id) || {};
    const existing = state.myReads.get(id);
    const nowIso = (existing && existing.read_at_iso) || new Date().toISOString();
    const nextDismissed = !!dismissed || !!(existing && existing.dismissed);
    const coId = String(ctx.coId || ann.company_id || "");
    const rec = {
      id: uid ? `${id}_${uid}` : id,
      announcement_id: id,
      scope: ann.scope === "platform" ? "platform" : "company",
      company_id: coId,
      company_name: String(ctx.companyName || ""),
      user_id: uid,
      user_name: String(ctx.userName || "Kullanıcı"),
      user_role: String(ctx.userRole || "Personel"),
      read: true,
      dismissed: nextDismissed,
      read_at_iso: nowIso,
      pendingSync: !ctx.isDemo,
    };

    state.myReads.set(id, rec);
    if (uid) {
      const local = loadLocalReadsMap(uid);
      local[id] = rec;
      saveLocalReadsMap(uid, local);
    }
    upsertIntoAllReads(rec);

    if (ctx.isDemo || !uid || !coId || typeof AVDB === "undefined" || !AVDB.isReady() || typeof AVDB.markAnnouncementRead !== "function") {
      return Promise.resolve(rec);
    }
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      return Promise.resolve(rec);
    }

    return AVDB.markAnnouncementRead({
      announcement_id: id,
      scope: rec.scope,
      company_id: coId,
      company_name: rec.company_name,
      user_name: rec.user_name,
      user_role: rec.user_role,
      dismissed: nextDismissed,
      read_at_iso: nowIso,
    }).then((saved) => {
      const synced = { ...rec, ...(saved || {}), pendingSync: false };
      state.myReads.set(id, synced);
      const local = loadLocalReadsMap(uid);
      local[id] = synced;
      saveLocalReadsMap(uid, local);
      return synced;
    }).catch(() => rec);
  }

  function flushPendingReads() {
    const ctx = state.ctx || {};
    if (ctx.isDemo || !ctx.uid || !ctx.coId || typeof AVDB === "undefined" || !AVDB.isReady() || typeof AVDB.markAnnouncementRead !== "function") return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    const local = loadLocalReadsMap(ctx.uid);
    Object.keys(local).forEach((annId) => {
      const item = local[annId];
      if (!item || !item.pendingSync) return;
      AVDB.markAnnouncementRead({
        announcement_id: annId,
        scope: item.scope === "platform" ? "platform" : "company",
        company_id: item.company_id || ctx.coId,
        company_name: item.company_name || ctx.companyName || "",
        user_name: item.user_name || ctx.userName || "Kullanıcı",
        user_role: item.user_role || ctx.userRole || "Personel",
        dismissed: !!item.dismissed,
        read_at_iso: item.read_at_iso || new Date().toISOString(),
      }).then(() => {
        const cur = loadLocalReadsMap(ctx.uid);
        if (cur[annId]) {
          cur[annId].pendingSync = false;
          saveLocalReadsMap(ctx.uid, cur);
        }
      }).catch(() => {});
    });
  }

  function dismissAnnouncement(uid, annId) {
    if (!annId) return;
    const key = String(annId);
    state.expandedIds.delete(key);
    state.sessionOpenedIds.delete(key);
    recordRead(key, true, uid);
  }

  function matchesUserForPanel(ann, profile, staffRec, companyId) {
    if (!ann || !isActiveAndValid(ann)) return false;
    const rawRoles = [];
    if (profile && Array.isArray(profile.roles)) rawRoles.push(...profile.roles);
    if (profile && profile.role) rawRoles.push(profile.role);
    const roles = [...new Set(rawRoles.filter(Boolean))];
    if (!roles.length) roles.push("staff");
    const isMgrRole = roles.some(r => r !== "staff");

    if (ann.scope === "platform") {
      if (!isMgrRole) return false;
      if (ann.target_all_companies) return true;
      return Array.isArray(ann.target_company_ids) && ann.target_company_ids.includes(companyId);
    }

    if (ann.scope === "company") {
      if (ann.company_id !== companyId) return false;
      const g = ann.target_group || "all";
      if (g === "all") return true;
      if (roles.includes("admin")) return true;
      if (profile && ann.created_by && ann.created_by === profile.id) return true;
      const sr = (staffRec && staffRec.r) || "";
      if (g === "pilot_group") return sr === "Pilot" || sr === "Gözlemci Pilot" || sr === "Co-Pilot" || roles.includes("flight_mgr");
      if (g === "pilot") return sr === "Pilot" || roles.includes("flight_mgr");
      if (g === "copilot") return sr === "Gözlemci Pilot" || sr === "Co-Pilot" || roles.includes("flight_mgr");
      if (g === "ground") return sr === "Yer Ekibi" || roles.includes("ground_mgr");
    }
    return false;
  }

  function getSeenIso(uid) {
    if (!uid) return "";
    try { return localStorage.getItem(SEEN_PREFIX + uid) || ""; } catch (_) { return ""; }
  }

  function setSeenIso(uid, iso) {
    if (!uid || !iso) return;
    try { localStorage.setItem(SEEN_PREFIX + uid, iso); } catch (_) {}
  }

  function stopWatch() {
    if (typeof state.unsub === "function") {
      try { state.unsub(); } catch (_) {}
    }
    if (typeof state.myReadsUnsub === "function") {
      try { state.myReadsUnsub(); } catch (_) {}
    }
    if (typeof state.mgrReadsUnsub === "function") {
      try { state.mgrReadsUnsub(); } catch (_) {}
    }
    state.unsub = null;
    state.myReadsUnsub = null;
    state.mgrReadsUnsub = null;
    state.expandedIds.clear();
    state.sessionOpenedIds.clear();
    state.openStatsIds.clear();
    state.showReadInPanel = false;
    state.myReads.clear();
    state.allReadsByAnn.clear();
    state.lastAnnouncements.clear();
    state.ctx = null;
  }

  function setDemoContext(opts) {
    stopWatch();
    if (!opts) return;
    state.ctx = {
      uid: String(opts.uid || ""),
      coId: String(opts.coId || ""),
      companyName: String(opts.companyName || ""),
      userName: String(opts.userName || "Demo Kullanıcı"),
      userRole: String(opts.userRole || "Yönetici"),
      isDemo: true,
      onRender: typeof opts.onRender === "function" ? opts.onRender : null,
    };
    if (Array.isArray(opts.demoReads)) {
      indexAllReads(opts.demoReads);
      opts.demoReads.forEach((r) => {
        if (r && r.user_id === state.ctx.uid && r.read) {
          state.myReads.set(String(r.announcement_id), r);
        }
      });
    }
  }

  function setOfflineContext(opts) {
    if (!opts || !opts.uid) return;
    state.ctx = {
      uid: String(opts.uid),
      coId: String(opts.coId || ""),
      companyName: String(opts.companyName || ""),
      userName: String(opts.userName || "Kullanıcı"),
      userRole: String(opts.userRole || "Personel"),
      isDemo: false,
      onRender: typeof opts.onRender === "function" ? opts.onRender : null,
    };
    hydrateLocalReads(state.ctx.uid);
  }

  function startPlatformWatch(onUpdate, onReadsUpdate) {
    stopWatch();
    if (typeof AVDB === "undefined" || !AVDB.isReady()) return;
    state.unsub = AVDB.watchPlatformAnnouncements((list) => {
      (list || []).forEach((a) => { if (a && a.id) state.lastAnnouncements.set(String(a.id), a); });
      if (typeof onUpdate === "function") onUpdate(list || []);
    });
    if (typeof AVDB.watchPlatformAnnouncementReads === "function") {
      state.mgrReadsUnsub = AVDB.watchPlatformAnnouncementReads((rows) => {
        indexAllReads(rows);
        if (typeof onReadsUpdate === "function") onReadsUpdate(rows || []);
      });
    }
  }

  function startUserWatch(opts) {
    stopWatch();
    if (typeof AVDB === "undefined" || !AVDB.isReady() || !opts || !opts.coId || !opts.uid) return;
    const uid = String(opts.uid);
    const isMgr = !!opts.isCompanyManager;
    const canMgrAnn = !!opts.canManageAnnouncements;
    state.ctx = {
      uid,
      coId: String(opts.coId),
      companyName: String(opts.companyName || ""),
      userName: String(opts.userName || "Kullanıcı"),
      userRole: String(opts.userRole || "Personel"),
      isDemo: false,
      onRender: typeof opts.onRender === "function" ? opts.onRender : null,
    };
    hydrateLocalReads(uid);
    flushPendingReads();

    let firstSnap = true;
    const notifiedIds = new Set();

    state.unsub = AVDB.watchMyAnnouncements(opts.coId, isMgr, (list) => {
      const items = Array.isArray(list) ? list : [];
      items.forEach((a) => { if (a && a.id) state.lastAnnouncements.set(String(a.id), a); });
      const matching = items.filter((a) => matchesUserForPanel(a, opts.getProfile(), opts.getStaff(), opts.coId) && !isReadByUser(uid, a.id));
      const seenIso = getSeenIso(uid);
      let newestIso = seenIso;

      matching.forEach((a) => {
        const ts = String(a.created_at_iso || a.created_at || "");
        if (ts > newestIso) newestIso = ts;
      });

      if (firstSnap) {
        firstSnap = false;
        if (!seenIso) {
          setSeenIso(uid, newestIso || new Date().toISOString());
        } else {
          const fresh = matching.filter((a) => {
            const ts = String(a.created_at_iso || a.created_at || "");
            return ts > seenIso && a.created_by !== uid && !notifiedIds.has(a.id);
          });
          if (fresh.length) {
            const top = fresh[0];
            notifiedIds.add(top.id);
            notifyIncoming(top);
            setSeenIso(uid, newestIso);
          }
        }
      } else {
        const fresh = matching.filter((a) => {
          const ts = String(a.created_at_iso || a.created_at || "");
          return (!seenIso || ts > seenIso) && a.created_by !== uid && !notifiedIds.has(a.id);
        });
        fresh.slice(0, 3).forEach((a) => {
          notifiedIds.add(a.id);
          notifyIncoming(a);
        });
        if (newestIso && newestIso > seenIso) setSeenIso(uid, newestIso);
      }

      if (typeof opts.onUpdate === "function") opts.onUpdate(items);
    });

    if (typeof AVDB.watchMyAnnouncementReads === "function") {
      state.myReadsUnsub = AVDB.watchMyAnnouncementReads(uid, (rows) => {
        const local = loadLocalReadsMap(uid);
        const mergedMap = new Map();
        // Keep pending offline writes + legacy dismissals while preferring live Firestore docs
        Object.keys(local).forEach((aid) => {
          if (local[aid] && local[aid].pendingSync) mergedMap.set(aid, local[aid]);
        });
        getLegacyDismissedSet(uid).forEach((aid) => {
          if (!mergedMap.has(aid)) {
            mergedMap.set(aid, { announcement_id: aid, user_id: uid, read: true, dismissed: true, read_at_iso: "", legacy: true });
          }
        });
        (Array.isArray(rows) ? rows : []).forEach((r) => {
          if (r && r.announcement_id && r.read) {
            const aid = String(r.announcement_id);
            mergedMap.set(aid, { ...r, pendingSync: false });
            local[aid] = { ...r, pendingSync: false };
          }
        });
        state.myReads = mergedMap;
        saveLocalReadsMap(uid, local);
        if (typeof opts.onReadsUpdate === "function") opts.onReadsUpdate(rows || []);
      });
    }

    if (canMgrAnn && typeof AVDB.watchCompanyAnnouncementReads === "function") {
      state.mgrReadsUnsub = AVDB.watchCompanyAnnouncementReads(opts.coId, (rows) => {
        indexAllReads(rows);
        if (typeof opts.onReadsUpdate === "function") opts.onReadsUpdate(rows || []);
      });
    }
  }

  function notifyIncoming(ann) {
    if (!ann) return;
    const prefix = ann.scope === "platform"
      ? (ann.category === "update" ? "📢 AviaDoX Güncelleme" : "📢 AviaDoX Platform Duyurusu")
      : (ann.category === "urgent" ? "🚨 Acil Şirket Duyurusu" : "📢 Şirket Duyurusu");
    const title = `${prefix}: ${ann.title || ""}`;
    const body = String(ann.body || "").replace(/\s+/g, " ").trim().slice(0, 220);

    if (typeof AVNOTIF !== "undefined" && typeof AVNOTIF.showAnnouncementAlert === "function") {
      AVNOTIF.showAnnouncementAlert({ id: ann.id, title, body, askPerm: false }).catch(() => {});
    }
    if (typeof window.toast === "function") {
      window.toast(`${prefix} — ${ann.title}`);
    }
  }

  function detectPlatform() {
    try {
      const C = window.Capacitor;
      if (C && C.isNativePlatform && C.isNativePlatform()) {
        const p = C.getPlatform ? C.getPlatform() : "";
        if (p === "ios" || p === "android") return p;
      }
    } catch (_) {}
    return "web";
  }

  async function persistPushToken(token, ctx) {
    if (!ctx || !ctx.uid || !ctx.coId || typeof AVDB === "undefined" || !AVDB.isReady()) return;
    const plat = detectPlatform();
    if (plat === "web" && !token) return;
    try {
      await AVDB.savePushToken(ctx.uid, {
        company_id: ctx.coId,
        role: ctx.role || "staff",
        roles: Array.isArray(ctx.roles) && ctx.roles.length ? ctx.roles : [ctx.role || "staff"],
        staff_group: ctx.staffGroup || "",
        platform: plat,
        token: token || "",
        slot_enabled: true,
        announcements_enabled: true,
      });
    } catch (_) {}
  }

  function syncPushToken(ctx) {
    state.lastTokenCtx = ctx || null;
    if (!ctx || !ctx.uid || !ctx.coId) return;
    if (typeof AVNOTIF === "undefined") return;
    if (!state.pushTokenBound && typeof AVNOTIF.onToken === "function") {
      state.pushTokenBound = true;
      AVNOTIF.onToken((tok) => {
        if (state.lastTokenCtx && tok) {
          persistPushToken(tok, state.lastTokenCtx);
        }
      });
    }
    const existingTok = typeof AVNOTIF.getPushToken === "function" ? AVNOTIF.getPushToken() : "";
    if (existingTok) persistPushToken(existingTok, ctx);
    // iOS/Android yerel bildirim kanalını ve iznini hazırlamak için
    if (detectPlatform() !== "web" && typeof AVNOTIF.ensureLocalPermission === "function") {
      AVNOTIF.ensureLocalPermission(false).catch(() => {});
    }
  }

  async function dispatchRemotePush(ann) {
    if (!ann || typeof AVDB === "undefined" || typeof AVDB.getIdToken !== "function") return null;
    try {
      const idToken = await AVDB.getIdToken();
      if (!idToken) return null;
      const prefix = ann.scope === "platform"
        ? (ann.category === "update" ? "AviaDoX Güncelleme" : "AviaDoX Duyuru")
        : (ann.category === "urgent" ? "Acil Şirket Duyurusu" : "Şirket Duyurusu");
      const res = await fetch("/api/push/announcement", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + idToken,
        },
        body: JSON.stringify({
          announcementId: ann.id || "",
          scope: ann.scope,
          companyId: ann.company_id || "",
          targetAllCompanies: !!ann.target_all_companies,
          targetCompanyIds: ann.target_company_ids || [],
          targetGroup: ann.target_group || "all",
          category: ann.category || "announcement",
          title: `${prefix}: ${ann.title || ""}`,
          body: String(ann.body || "").slice(0, 240),
        }),
      });
      if (!res.ok) return null;
      const ct = String((res.headers && res.headers.get("content-type")) || "").toLowerCase();
      const raw = await res.text().catch(() => "");
      if (!raw || /^\s*</.test(raw) || (ct && !ct.includes("json"))) return null;
      return JSON.parse(raw);
    } catch (_) {
      return null;
    }
  }

  /* ---------- Ek Dosya & Görsel Yükleme / Önizleme ---------- */
  function registerDemoFiles(filesMap) {
    if (!filesMap || typeof filesMap !== "object") return;
    Object.entries(filesMap).forEach(([id, rec]) => {
      if (id && rec && rec.file_data) state.fileCache.set(id, rec);
    });
  }

  async function loadAttachment(fileId) {
    if (!fileId) return null;
    if (state.fileCache.has(fileId)) return state.fileCache.get(fileId);
    if (typeof AVDB === "undefined" || !AVDB.isReady()) return null;
    const rec = await AVDB.getAnnouncementFile(fileId);
    if (rec && rec.file_data) {
      state.fileCache.set(fileId, rec);
      return rec;
    }
    return null;
  }

  function hydrateInlineImages(container) {
    const root = container || document;
    const imgs = root.querySelectorAll("img[data-ann-img]");
    imgs.forEach((img) => {
      if (img.closest && img.closest(".ann-detail[hidden]")) return;
      const fid = img.getAttribute("data-ann-img");
      if (!fid || img.dataset.loaded === "1") return;
      img.dataset.loaded = "1";
      loadAttachment(fid).then((rec) => {
        if (rec && rec.file_data) {
          img.src = rec.file_data;
          img.classList.add("is-ready");
        }
      }).catch(() => {});
    });
  }

  async function openFile(fileId, fallbackName, fallbackMime) {
    const rec = await loadAttachment(fileId);
    if (!rec || !rec.file_data) {
      if (typeof window.toast === "function") window.toast("Dosya yüklenemedi.", true);
      return;
    }
    if (/^image\//i.test(rec.file_mime || fallbackMime || "")) {
      openLightbox(fileId, rec);
      return;
    }
    if (typeof AVDB !== "undefined" && typeof AVDB.openStoredFile === "function") {
      await AVDB.openStoredFile(rec.file_data, rec.file_name || fallbackName || "ek", rec.file_mime || fallbackMime);
    }
  }

  function openLightbox(fileId, preloadedRec) {
    const existing = document.getElementById("ann-lightbox");
    if (existing) existing.remove();
    const wrap = document.createElement("div");
    wrap.id = "ann-lightbox";
    wrap.className = "ann-lightbox";
    wrap.setAttribute("role", "dialog");
    wrap.setAttribute("aria-modal", "true");
    wrap.innerHTML = `<div class="ann-lb-inner">
      <div class="ann-lb-bar">
        <span id="ann-lb-name" class="ann-lb-name">Görsel Önizleme</span>
        <div class="ann-lb-acts">
          <button type="button" id="ann-lb-dl" class="sec">İndir / Paylaş</button>
          <button type="button" id="ann-lb-close" class="sec">✕ Kapat</button>
        </div>
      </div>
      <div class="ann-lb-body"><div class="ann-lb-ld">Yükleniyor…</div></div>
    </div>`;
    wrap.onclick = (ev) => { if (ev.target === wrap) wrap.remove(); };
    document.body.appendChild(wrap);
    document.getElementById("ann-lb-close").onclick = () => wrap.remove();

    const show = (rec) => {
      if (!rec || !rec.file_data) {
        const b = wrap.querySelector(".ann-lb-body");
        if (b) b.innerHTML = '<div class="ann-lb-ld">Görsel yüklenemedi.</div>';
        return;
      }
      const nmEl = document.getElementById("ann-lb-name");
      if (nmEl) nmEl.textContent = rec.file_name || "Görsel";
      const b = wrap.querySelector(".ann-lb-body");
      if (b) {
        b.innerHTML = "";
        const img = document.createElement("img");
        img.src = rec.file_data;
        img.alt = rec.file_name || "Duyuru görseli";
        img.referrerPolicy = "no-referrer";
        b.appendChild(img);
      }
      const dl = document.getElementById("ann-lb-dl");
      if (dl) {
        dl.onclick = () => {
          if (typeof AVDB !== "undefined" && typeof AVDB.openStoredFile === "function") {
            AVDB.openStoredFile(rec.file_data, rec.file_name || "gorsel.jpg", rec.file_mime || "image/jpeg");
          }
        };
      }
    };

    if (preloadedRec && preloadedRec.file_data) {
      show(preloadedRec);
    } else {
      loadAttachment(fileId).then(show).catch(() => show(null));
    }
  }

  /* ---------- Ek Seçim Yönetimi (Platform & Şirket Formları) ---------- */
  function addPendingFiles(scopeKey, fileList, onChanged) {
    const key = scopeKey === "platform" ? "platform" : "company";
    const incoming = Array.from(fileList || []);
    const cur = state.pendingFiles[key];
    for (const f of incoming) {
      if (cur.length >= MAX_ATTACH) {
        if (typeof window.toast === "function") window.toast(`En fazla ${MAX_ATTACH} ek dosya/resim ekleyebilirsiniz.`, true);
        break;
      }
      if (!/^image\//i.test(f.type || "") && f.size > 600000) {
        if (typeof window.toast === "function") window.toast(`${f.name}: Belge boyutu en fazla ~580 KB olabilir.`, true);
        continue;
      }
      cur.push(f);
    }
    if (typeof onChanged === "function") onChanged();
  }

  function removePendingFile(scopeKey, idx, onChanged) {
    const key = scopeKey === "platform" ? "platform" : "company";
    state.pendingFiles[key].splice(idx, 1);
    if (typeof onChanged === "function") onChanged();
  }

  function clearPendingFiles(scopeKey) {
    const key = scopeKey === "platform" ? "platform" : "company";
    state.pendingFiles[key] = [];
    clearDraft(key);
  }

  function getPendingFiles(scopeKey) {
    const key = scopeKey === "platform" ? "platform" : "company";
    return state.pendingFiles[key];
  }

  /* ---------- 1. Panel Mat Kırmızı-Beyaz Akordeon Duyuru Kartları & Okundu Filtresi ---------- */
  function toggleShowReadInPanel() {
    state.showReadInPanel = !state.showReadInPanel;
    triggerRender();
  }

  function togglePanelCard(annId, btnEl) {
    const id = String(annId || "");
    if (!id) return;
    const uid = (state.ctx && state.ctx.uid) || "";
    const willOpen = !state.expandedIds.has(id);

    if (willOpen) {
      state.expandedIds.add(id);
      const alreadyRead = isReadByUser(uid, id);
      if (!alreadyRead) {
        // Okunmamış duyuru açıldığında okurken aniden kaybolmasın, anında Firestore'a okundu yazılsın
        state.sessionOpenedIds.add(id);
        recordRead(id, false, uid);
      }
    } else {
      state.expandedIds.delete(id);
      if (state.sessionOpenedIds.has(id)) {
        state.sessionOpenedIds.delete(id);
        triggerRender();
        return;
      }
    }

    const card = (btnEl && btnEl.closest)
      ? btnEl.closest(".ann-card")
      : document.querySelector(`.ann-card[data-ann-id="${typeof CSS !== "undefined" && CSS.escape ? CSS.escape(id) : id}"]`);
    if (!card) return;

    const toggleBtn = btnEl || card.querySelector(".ann-toggle");
    const detail = card.querySelector(".ann-detail");
    card.classList.toggle("is-open", willOpen);
    if (toggleBtn) toggleBtn.setAttribute("aria-expanded", willOpen ? "true" : "false");
    if (detail) detail.hidden = !willOpen;
    if (willOpen) hydrateInlineImages(card);
  }

  function renderSinglePanelCard(a, isReadStyle, readRec) {
    const idStr = String(a.id || "");
    const isOpen = state.expandedIds.has(idStr);
    const bodyDomId = `ann-body-${idStr.replace(/[^a-zA-Z0-9_-]/g, "_")}`;

    const cat = CAT_LABELS[a.category] || "Duyuru";
    const srcLabel = a.scope === "platform"
      ? `Platform ${cat}`
      : `Şirket ${cat}`;
    const audienceLabel = a.scope === "platform"
      ? (a.target_all_companies ? "Tüm Şirketler" : "Seçili Şirket")
      : (GROUP_LABELS[a.target_group] || "Tüm Çalışanlar");
    const when = fmtDateTR(a.created_at_iso || a.created_at);
    const metaLine = [srcLabel, audienceLabel, a.created_by_name, when].filter(Boolean).join(" · ");

    const atts = Array.isArray(a.attachments) ? a.attachments : [];
    const imgs = atts.filter((x) => x && (x.is_image || /^image\//i.test(x.mime || "")));
    const docs = atts.filter((x) => x && !(x.is_image || /^image\//i.test(x.mime || "")));

    const imgsHtml = imgs.length ? `<div class="ann-img-grid">${imgs.map((im) => {
      const cached = state.fileCache.get(im.id);
      const srcAttr = cached && cached.file_data ? ` src="${escHtml(cached.file_data)}"` : "";
      const readyCls = cached && cached.file_data ? " is-ready" : "";
      return `<button type="button" class="ann-img-thumb" onclick="AVANN.openFile('${jsStr(im.id)}','${jsStr(im.name)}','${jsStr(im.mime)}')" title="Görseli büyüt">
        <img data-ann-img="${escHtml(im.id)}"${srcAttr} class="${readyCls}" alt="${escHtml(im.name || "Duyuru görseli")}" referrerpolicy="no-referrer">
        <span class="ann-img-cap">${escHtml(im.name || "Görsel")}</span>
      </button>`;
    }).join("")}</div>` : "";

    const docsHtml = docs.length ? `<div class="ann-files">${docs.map((dc) => `
      <button type="button" class="ann-file-btn" onclick="run(()=>AVANN.openFile('${jsStr(dc.id)}','${jsStr(dc.name)}','${jsStr(dc.mime)}'))">
        <span>📎 ${escHtml(dc.name || "Dosya")}${dc.size ? ` (${escHtml(fmtBytes(dc.size))})` : ""}</span>
        <span class="ann-file-act">Aç</span>
      </button>`).join("")}</div>` : "";

    const expNote = a.expires_at ? `<div class="ann-exp">Geçerlilik: ${escHtml(a.expires_at)}</div>` : "";
    const readTag = isReadStyle ? `<span class="ann-read-tag">✓ Okundu</span>` : "";
    const readStamp = isReadStyle && readRec && readRec.read_at_iso
      ? `<span class="ann-read-stamp">Okundu: ${escHtml(fmtDateTR(readRec.read_at_iso))}</span>`
      : "";
    const footBtn = isReadStyle
      ? `<button type="button" class="ann-dismiss-btn" onclick="AVANN.togglePanelCard('${jsStr(idStr)}',null)">Kapat</button>`
      : `<button type="button" class="ann-dismiss-btn" onclick="dismissPanelAnnouncement('${jsStr(idStr)}')">✓ Okudum, kapat</button>`;

    return `<article class="ann-card${isReadStyle ? " is-read" : ""}${isOpen ? " is-open" : ""}" data-ann-id="${escHtml(idStr)}" role="region" aria-label="${escHtml(a.title)}">
      <button type="button" class="ann-toggle" aria-expanded="${isOpen ? "true" : "false"}" aria-controls="${escHtml(bodyDomId)}" onclick="AVANN.togglePanelCard('${jsStr(idStr)}',this)">
        <span class="ann-title-wrap">
          <span class="ann-title">${escHtml(a.title)}</span>
          ${readTag}
        </span>
        <span class="ann-chev" aria-hidden="true">▾</span>
      </button>
      <div id="${escHtml(bodyDomId)}" class="ann-detail"${isOpen ? "" : " hidden"}>
        <div class="ann-meta">${escHtml(metaLine)}</div>
        <div class="ann-body">${escHtml(a.body)}</div>
        ${imgsHtml}
        ${docsHtml}
        ${expNote}
        <div class="ann-foot">
          ${readStamp}
          ${footBtn}
        </div>
      </div>
    </article>`;
  }

  function renderPanelCards(allAnnouncements, profile, staffRec, companyId) {
    const uid = String((profile && profile.id) || (state.ctx && state.ctx.uid) || "");
    const eligible = (allAnnouncements || []).filter((a) => matchesUserForPanel(a, profile, staffRec, companyId));
    if (!eligible.length) return "";

    eligible.forEach((a) => {
      if (a && a.id) state.lastAnnouncements.set(String(a.id), a);
    });

    const unread = [];
    const readList = [];
    eligible.forEach((a) => {
      const idStr = String(a.id || "");
      const readRec = getReadRecord(uid, idStr);
      const isRead = !!(readRec && readRec.read);
      if (!isRead || state.sessionOpenedIds.has(idStr)) {
        unread.push(a);
      } else {
        readList.push({ ann: a, readRec });
      }
    });

    const barHtml = readList.length ? `<div class="ann-bar">
      <span class="ann-bar-lbl">${unread.length ? `Aktif Duyurular (${unread.length} okunmamış)` : "Tüm aktif duyurular okundu"}</span>
      <button type="button" class="ann-filter-btn${state.showReadInPanel ? " is-on" : ""}" aria-pressed="${state.showReadInPanel ? "true" : "false"}" onclick="AVANN.toggleShowReadInPanel()">${state.showReadInPanel ? `Okunanları gizle (${readList.length})` : `Okunanları göster (${readList.length})`}</button>
    </div>` : "";

    const unreadHtml = unread.map((a) => renderSinglePanelCard(a, false, null)).join("");
    const readHtml = state.showReadInPanel
      ? readList.map(({ ann, readRec }) => renderSinglePanelCard(ann, true, readRec)).join("")
      : "";

    return `<section class="ann-stack" aria-label="Aktif Duyurular">${barHtml}${unreadHtml}${readHtml}</section>`;
  }

  function getReadersForAnnouncement(annId) {
    return state.allReadsByAnn.get(String(annId || "")) || [];
  }

  function getReadDocIdsForAnnouncement(annId) {
    return getReadersForAnnouncement(annId).map((r) => r && r.id).filter(Boolean);
  }

  function statsDomId(annId) {
    return `ann-stats-${String(annId || "").replace(/[^a-zA-Z0-9_-]/g, "_")}`;
  }

  function toggleReadStats(annId, btnEl) {
    const id = String(annId || "");
    if (!id) return;
    const willOpen = !state.openStatsIds.has(id);
    if (willOpen) state.openStatsIds.add(id);
    else state.openStatsIds.delete(id);

    const panel = document.getElementById(statsDomId(id));
    const readersCount = getReadersForAnnouncement(id).length;
    const lbl = willOpen
      ? (readersCount ? `İstatistikleri Gizle (${readersCount})` : "İstatistikleri Gizle")
      : (readersCount ? `İstatistikleri Göster (${readersCount})` : "İstatistikleri Göster");

    const escId = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(id) : id.replace(/"/g, '\\"');
    const syncedBtns = typeof document !== "undefined" && typeof document.querySelectorAll === "function"
      ? Array.from(document.querySelectorAll(`[data-ann-stats="${escId}"]`))
      : [];
    if (btnEl && !syncedBtns.includes(btnEl)) syncedBtns.push(btnEl);

    syncedBtns.forEach((el) => {
      el.setAttribute("aria-expanded", willOpen ? "true" : "false");
      if (el.classList && typeof el.classList.toggle === "function") {
        el.classList.toggle("is-on", willOpen);
      }
      if (el.classList && typeof el.classList.contains === "function" && el.classList.contains("ann-stats-btn")) {
        el.textContent = lbl;
      } else if (!el.classList || !el.classList.contains("ann-read-badge")) {
        el.textContent = lbl;
      }
    });
    if (panel) {
      panel.hidden = !willOpen;
    }
  }

  function renderReadCountBadgeHtml(annId) {
    const id = String(annId || "");
    const readersCount = getReadersForAnnouncement(id).length;
    const isOpen = state.openStatsIds.has(id);
    const hasReadsCls = readersCount > 0 ? " has-reads" : "";
    return `<button type="button" class="ann-read-badge${hasReadsCls}${isOpen ? " is-on" : ""}" data-ann-stats="${escHtml(id)}" aria-expanded="${isOpen ? "true" : "false"}" aria-controls="${escHtml(statsDomId(id))}" title="Okunma Durumu" onclick="AVANN.toggleReadStats('${jsStr(id)}',this)"><span class="ann-read-badge-ic" aria-hidden="true">👁</span><span>${readersCount} okunma</span></button>`;
  }

  function renderReadStatsButtonHtml(annId) {
    const id = String(annId || "");
    const readersCount = getReadersForAnnouncement(id).length;
    const isOpen = state.openStatsIds.has(id);
    const lbl = isOpen
      ? (readersCount ? `İstatistikleri Gizle (${readersCount})` : "İstatistikleri Gizle")
      : (readersCount ? `İstatistikleri Göster (${readersCount})` : "İstatistikleri Göster");
    return `<button type="button" class="sec ann-stats-btn${isOpen ? " is-on" : ""}" data-ann-stats="${escHtml(id)}" aria-expanded="${isOpen ? "true" : "false"}" aria-controls="${escHtml(statsDomId(id))}" onclick="AVANN.toggleReadStats('${jsStr(id)}',this)">${escHtml(lbl)}</button>`;
  }

  function renderReadStatsPanelHtml(annId, showCompany) {
    const id = String(annId || "");
    const readers = getReadersForAnnouncement(id);
    const isOpen = state.openStatsIds.has(id);
    const countTxt = readers.length ? `${readers.length} kişi okudu` : "Henüz okuyan yok";

    const bodyHtml = readers.length
      ? `<div class="ann-stats-table-wrap">
          <table class="ann-stats-table">
            <thead>
              <tr>
                <th>Kullanıcı</th>
                ${showCompany ? "<th>Şirket</th>" : ""}
                <th>Rol</th>
                <th class="is-num">Okunma Tarihi</th>
              </tr>
            </thead>
            <tbody>
              ${readers.map((r) => `<tr>
                <td class="ann-st-user">${escHtml(r.user_name || "Kullanıcı")}</td>
                ${showCompany ? `<td class="ann-st-co">${escHtml(r.company_name || "—")}</td>` : ""}
                <td class="ann-st-role">${escHtml(r.user_role || "Personel")}</td>
                <td class="ann-st-time is-num">${escHtml(fmtDateTR(r.read_at_iso || r.readAt) || "—")}</td>
              </tr>`).join("")}
            </tbody>
          </table>
        </div>`
      : `<div class="ann-stats-empty">Henüz bu duyuruyu okuyan kullanıcı bulunmuyor.</div>`;

    return `<section id="${escHtml(statsDomId(id))}" class="ann-stats-panel" aria-label="Okunma Durumu"${isOpen ? "" : " hidden"}>
      <div class="ann-stats-head">
        <span class="ann-stats-title">Okunma Durumu</span>
        <span class="ann-stats-count">${escHtml(countTxt)}</span>
      </div>
      ${bodyHtml}
    </section>`;
  }

  /* ---------- 2. Platform Süper Admin Duyuru Sekmesi (Tüm veya Seçili Şirketler) ---------- */
  function setPlatTargetAll(isAll) {
    state.platTargetAll = !!isAll;
  }

  function togglePlatCompany(coId, checked) {
    if (checked) state.platSelectedCos.add(coId);
    else state.platSelectedCos.delete(coId);
  }

  function selectAllPlatCompanies(companies) {
    (companies || []).forEach((c) => state.platSelectedCos.add(c.id));
  }

  function clearPlatCompanies() {
    state.platSelectedCos.clear();
  }

  function getPlatTargetSelection() {
    return {
      targetAll: state.platTargetAll,
      selectedIds: [...state.platSelectedCos],
    };
  }

  function renderPendingChips(scopeKey, rerenderFnName) {
    const files = state.pendingFiles[scopeKey] || [];
    if (!files.length) return "";
    return `<div class="ann-attach-list">${files.map((f, idx) => `
      <div class="ann-attach-item">
        <span>${/^image\//i.test(f.type || "") ? "🖼️" : "📎"} ${escHtml(f.name)} · ${escHtml(fmtBytes(f.size))}</span>
        <button type="button" class="sec" onclick="AVANN.removePendingFile('${scopeKey}',${idx},${rerenderFnName})">Kaldır</button>
      </div>`).join("")}</div>`;
  }

  function renderPlatformTab(companies, announcements) {
    const cos = Array.isArray(companies) ? companies : [];
    const list = Array.isArray(announcements) ? announcements : [];
    const coMap = new Map(cos.map((c) => [c.id, c.name || c.id]));
    const q = state.platCoQuery.trim().toLocaleLowerCase("tr");
    const filteredCos = cos.filter((c) => !q || String(c.name || "").toLocaleLowerCase("tr").includes(q));
    const activeCount = list.filter((a) => isActiveAndValid(a)).length;

    const coPicker = !state.platTargetAll ? `<div class="ann-co-picker">
      <div class="ann-co-picker-head">
        <input id="sa-ann-co-q" placeholder="Şirket ara…" value="${escHtml(state.platCoQuery)}" oninput="AVANN.setPlatCoQuery(this.value);saRefreshAnnCoPicker()">
        <div class="ann-co-picker-acts">
          <button type="button" class="sec" onclick="AVANN.selectAllPlatCompanies(S.saCompanies);superAdminView()">Tümünü Seç</button>
          <button type="button" class="sec" onclick="AVANN.clearPlatCompanies();superAdminView()">Temizle</button>
        </div>
      </div>
      <div id="sa-ann-co-checks" class="ann-co-checks">${renderPlatformCoCheckboxes(filteredCos)}</div>
      <div class="mu" style="font-size:12px;margin-top:6px">Seçili şirket sayısı: <b id="sa-ann-co-cnt">${state.platSelectedCos.size}</b> / ${cos.length}</div>
    </div>` : "";

    const rowsHtml = list.length ? list.map((a) => {
      const activeNow = isActiveAndValid(a);
      const expired = isExpired(a);
      const stText = expired ? "Süresi Doldu" : (a.active ? "Yayında" : "Durduruldu");
      const stCls = activeNow ? "em-st-resolved" : "em-st-ignored";
      const targetTxt = a.target_all_companies
        ? "Tüm Şirket Yetkilileri"
        : `${(a.target_company_ids || []).length} Şirket: ${(a.target_company_ids || []).slice(0, 3).map((id) => coMap.get(id) || id).join(", ")}${(a.target_company_ids || []).length > 3 ? "…" : ""}`;
      const attCnt = Array.isArray(a.attachments) ? a.attachments.length : 0;
      return `<div class="ann-mgmt-row">
        <div class="ann-mgmt-top">
          <b class="ann-mgmt-title">${escHtml(a.title)}</b>
          <div class="ann-mgmt-top-right">
            ${renderReadCountBadgeHtml(a.id)}
            <span class="${stCls}" style="font-size:12.5px;white-space:nowrap">${stText}</span>
          </div>
        </div>
        <div class="ann-mgmt-meta">
          <span>${escHtml(CAT_LABELS[a.category] || "Duyuru")}</span>
          <span class="em-sep">·</span>
          <span>${escHtml(targetTxt)}</span>
          <span class="em-sep">·</span>
          <span>${escHtml(fmtDateTR(a.created_at_iso || a.created_at))}</span>
          ${attCnt ? `<span class="em-sep">·</span><span>${attCnt} ek</span>` : ""}
          ${a.expires_at ? `<span class="em-sep">·</span><span>Bitiş: ${escHtml(a.expires_at)}</span>` : ""}
        </div>
        <div class="ann-mgmt-body">${escHtml(a.body)}</div>
        ${attCnt ? `<div class="ann-mgmt-atts">${a.attachments.map((at) => `<button type="button" class="sec" onclick="run(()=>AVANN.openFile('${jsStr(at.id)}','${jsStr(at.name)}','${jsStr(at.mime)}'))">${at.is_image ? "🖼️" : "📎"} ${escHtml(at.name)}</button>`).join("")}</div>` : ""}
        <div class="ann-mgmt-acts">
          ${renderReadStatsButtonHtml(a.id)}
          <button type="button" class="sec" onclick="run(()=>saToggleAnnouncement('${jsStr(a.id)}',${a.active ? "false" : "true"}))">${a.active ? "⏸ Yayından Kaldır" : "▶ Yeniden Yayınla"}</button>
          <button type="button" class="sec" style="color:var(--er);border-color:var(--er)" onclick="run(()=>saDeleteAnnouncement('${jsStr(a.id)}'))">Sil</button>
        </div>
        ${renderReadStatsPanelHtml(a.id, true)}
      </div>`;
    }).join("") : '<div class="card mu">Henüz platform duyurusu yayınlanmadı.</div>';

    return `<section class="sa-kpis">
      <div class="sa-kpi"><div class="sa-kpi-lbl">Toplam Duyuru</div><div class="sa-kpi-val">${list.length}</div><div class="sa-kpi-sub">platform yayını</div></div>
      <div class="sa-kpi"><div class="sa-kpi-lbl">Aktif Yayında</div><div class="sa-kpi-val" style="color:var(--ok)">${activeCount}</div><div class="sa-kpi-sub">panellerde görünür</div></div>
      <div class="sa-kpi"><div class="sa-kpi-lbl">Hedef Şirket Havuzu</div><div class="sa-kpi-val">${cos.length}</div><div class="sa-kpi-sub">kayıtlı işletme</div></div>
      <div class="sa-kpi"><div class="sa-kpi-lbl">Teslim Kanalı</div><div class="sa-kpi-val" style="font-size:18px">Anlık</div><div class="sa-kpi-sub">Panel + Android/iOS</div></div>
    </section>
    <div class="sa-layout">
      <section class="card ann-composer">
        <div class="sa-card-head"><b style="font-size:17px">📢 Yeni Platform Duyurusu / Güncelleme</b></div>
        <div class="mu" style="margin-bottom:10px;line-height:1.45">Yayınlanan duyurular seçilen şirket yetkililerinin <b>Panel</b> ekranının en üstünde mat kırmızı-beyaz kart olarak görünür ve Android/iOS uygulamalarına anlık bildirim düşer.</div>
        <div class="sa-form-grid">
          <div>
            <label class="mu" for="sa-ann-cat">Tür</label>
            <select id="sa-ann-cat" onchange="AVANN.setDraft('platform','category',this.value)">
              <option value="announcement"${state.drafts.platform.category === "announcement" ? " selected" : ""}>Duyuru</option>
              <option value="update"${state.drafts.platform.category === "update" ? " selected" : ""}>Güncelleme Bilgisi</option>
              <option value="urgent"${state.drafts.platform.category === "urgent" ? " selected" : ""}>Acil Bildirim</option>
            </select>
          </div>
          <div>
            <label class="mu" for="sa-ann-exp">Son Geçerlilik Tarihi (isteğe bağlı)</label>
            <input id="sa-ann-exp" type="date" min="${todayYmd()}" value="${escHtml(state.drafts.platform.expires_at)}" onchange="AVANN.setDraft('platform','expires_at',this.value)">
          </div>
        </div>
        <label class="mu">Hedef Şirket Yetkilileri</label>
        <div class="em-segs" style="margin:4px 0 10px">
          <button type="button" class="${state.platTargetAll ? "on" : ""}" onclick="AVANN.setPlatTargetAll(true);superAdminView()">Tüm Şirketler (${cos.length})</button>
          <button type="button" class="${!state.platTargetAll ? "on" : ""}" onclick="AVANN.setPlatTargetAll(false);superAdminView()">Seçili Şirketler (${state.platSelectedCos.size})</button>
        </div>
        ${coPicker}
        <label class="mu" for="sa-ann-title">Başlık</label>
        <input id="sa-ann-title" maxlength="160" placeholder="Örn. AviaDoX v1.3 Güncellemesi veya SHGM Bilgilendirmesi" value="${escHtml(state.drafts.platform.title)}" oninput="AVANN.setDraft('platform','title',this.value)">
        <label class="mu" for="sa-ann-body">Duyuru / Güncelleme Metni</label>
        <textarea id="sa-ann-body" rows="4" maxlength="4000" placeholder="Şirket yetkililerine iletilecek detaylı bilgiyi yazın…" oninput="AVANN.setDraft('platform','body',this.value)">${escHtml(state.drafts.platform.body)}</textarea>
        <label class="mu" for="sa-ann-files">Resim veya Dosya Ekle (isteğe bağlı · en fazla 4 ek · PDF/belge ≤ 580 KB)</label>
        <input id="sa-ann-files" type="file" accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt" multiple onchange="AVANN.addPendingFiles('platform',this.files,superAdminView);this.value=''">
        ${renderPendingChips("platform", "superAdminView")}
        <button type="button" id="sa-ann-send" onclick="run(saPublishAnnouncement)">📢 Duyuruyu Yayınla ve Bildir</button>
      </section>
      <section>
        <div class="sa-card-head"><b style="font-size:17px">📋 Yayınlanan Platform Duyuruları (${list.length})</b></div>
        <div class="ann-mgmt-list">${rowsHtml}</div>
      </section>
    </div>`;
  }

  function renderPlatformCoCheckboxes(filteredCos) {
    if (!filteredCos.length) return '<div class="mu" style="padding:6px">Eşleşen şirket yok.</div>';
    return filteredCos.map((c) => {
      const chk = state.platSelectedCos.has(c.id) ? " checked" : "";
      return `<label class="ann-co-chk"><input type="checkbox"${chk} onchange="AVANN.togglePlatCompany('${jsStr(c.id)}',this.checked);saRefreshAnnCoCount()"><span>${escHtml(c.name || c.id)}</span></label>`;
    }).join("");
  }

  /* ---------- 3. Şirket Yöneticisi Duyuru Sayfası (Admin, Uçuş İşl., Yer İşl.) ---------- */
  function renderCompanyTab(allAnnouncements, companyId, canManage) {
    const list = (allAnnouncements || []).filter((a) => a.scope === "company" && a.company_id === companyId);
    const rowsHtml = list.length ? list.map((a) => {
      const activeNow = isActiveAndValid(a);
      const expired = isExpired(a);
      const stText = expired ? "Süresi Doldu" : (a.active ? "Yayında" : "Durduruldu");
      const stCls = activeNow ? "em-st-resolved" : "em-st-ignored";
      const attCnt = Array.isArray(a.attachments) ? a.attachments.length : 0;
      return `<div class="ann-mgmt-row">
        <div class="ann-mgmt-top">
          <b class="ann-mgmt-title">${escHtml(a.title)}</b>
          <div class="ann-mgmt-top-right">
            ${canManage ? renderReadCountBadgeHtml(a.id) : ""}
            <span class="${stCls}" style="font-size:12.5px;white-space:nowrap">${stText}</span>
          </div>
        </div>
        <div class="ann-mgmt-meta">
          <span>${escHtml(CAT_LABELS[a.category] || "Duyuru")}</span>
          <span class="em-sep">·</span>
          <span>Hedef: ${escHtml(GROUP_LABELS[a.target_group] || "Tüm Çalışanlar")}</span>
          <span class="em-sep">·</span>
          <span>${escHtml(a.created_by_name || "")}</span>
          <span class="em-sep">·</span>
          <span>${escHtml(fmtDateTR(a.created_at_iso || a.created_at))}</span>
          ${attCnt ? `<span class="em-sep">·</span><span>${attCnt} ek</span>` : ""}
          ${a.expires_at ? `<span class="em-sep">·</span><span>Bitiş: ${escHtml(a.expires_at)}</span>` : ""}
        </div>
        <div class="ann-mgmt-body">${escHtml(a.body)}</div>
        ${attCnt ? `<div class="ann-mgmt-atts">${a.attachments.map((at) => `<button type="button" class="sec" onclick="run(()=>AVANN.openFile('${jsStr(at.id)}','${jsStr(at.name)}','${jsStr(at.mime)}'))">${at.is_image ? "🖼️" : "📎"} ${escHtml(at.name)}</button>`).join("")}</div>` : ""}
        ${canManage ? `<div class="ann-mgmt-acts">
          ${renderReadStatsButtonHtml(a.id)}
          <button type="button" class="sec" onclick="run(()=>coToggleAnnouncement('${jsStr(a.id)}',${a.active ? "false" : "true"}))">${a.active ? "⏸ Yayından Kaldır" : "▶ Yeniden Yayınla"}</button>
          <button type="button" class="sec" style="color:var(--er);border-color:var(--er)" onclick="run(()=>coDeleteAnnouncement('${jsStr(a.id)}'))">Sil</button>
        </div>
        ${renderReadStatsPanelHtml(a.id, false)}` : ""}
      </div>`;
    }).join("") : '<div class="card mu">Henüz şirket içi duyuru yayınlanmadı.</div>';

    const composer = canManage ? `<section class="card ann-composer">
      <b>📢 Yeni Şirket İçi Duyuru Yayınla</b>
      <div class="mu" style="margin:6px 0 10px;line-height:1.45">Seçtiğiniz personel grubunun <b>Panel</b> ekranının en üstünde mat kırmızı-beyaz kart olarak görünür ve Android/iOS cihazlarına anlık bildirim gider.</div>
      <div class="sa-form-grid">
        <div>
          <label class="mu" for="co-ann-group">Hedef Personel Grubu</label>
          <select id="co-ann-group" onchange="AVANN.setDraft('company','target_group',this.value)">
            <option value="all"${state.drafts.company.target_group === "all" ? " selected" : ""}>Tümü (Tüm Şirket Çalışanları)</option>
            <option value="pilot_group"${state.drafts.company.target_group === "pilot_group" ? " selected" : ""}>Pilotlar (Pilot &amp; Gözlemci Pilot)</option>
            <option value="pilot"${state.drafts.company.target_group === "pilot" ? " selected" : ""}>Yalnızca Pilotlar</option>
            <option value="copilot"${state.drafts.company.target_group === "copilot" ? " selected" : ""}>Yalnızca Gözlemci Pilotlar</option>
            <option value="ground"${state.drafts.company.target_group === "ground" ? " selected" : ""}>Yer Ekibi</option>
          </select>
        </div>
        <div>
          <label class="mu" for="co-ann-cat">Tür</label>
          <select id="co-ann-cat" onchange="AVANN.setDraft('company','category',this.value)">
            <option value="announcement"${state.drafts.company.category === "announcement" ? " selected" : ""}>Duyuru</option>
            <option value="update"${state.drafts.company.category === "update" ? " selected" : ""}>Operasyon / Güncelleme</option>
            <option value="urgent"${state.drafts.company.category === "urgent" ? " selected" : ""}>Acil Bildirim</option>
          </select>
        </div>
      </div>
      <label class="mu" for="co-ann-exp">Son Geçerlilik Tarihi (isteğe bağlı)</label>
      <input id="co-ann-exp" type="date" min="${todayYmd()}" value="${escHtml(state.drafts.company.expires_at)}" onchange="AVANN.setDraft('company','expires_at',this.value)">
      <label class="mu" for="co-ann-title">Başlık</label>
      <input id="co-ann-title" maxlength="160" placeholder="Örn. Yarın Sabah Toplanma Saati / Yeni Talimat" value="${escHtml(state.drafts.company.title)}" oninput="AVANN.setDraft('company','title',this.value)">
      <label class="mu" for="co-ann-body">Duyuru İçeriği</label>
      <textarea id="co-ann-body" rows="4" maxlength="4000" placeholder="Çalışanlarınıza iletmek istediğiniz mesajı yazın…" oninput="AVANN.setDraft('company','body',this.value)">${escHtml(state.drafts.company.body)}</textarea>
      <label class="mu" for="co-ann-files">Resim veya Dosya Ekle (isteğe bağlı · en fazla 4 ek · PDF/belge ≤ 580 KB)</label>
      <input id="co-ann-files" type="file" accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt" multiple onchange="AVANN.addPendingFiles('company',this.files,render);this.value=''">
      ${renderPendingChips("company", "render")}
      <button type="button" id="co-ann-send" onclick="run(coPublishAnnouncement)">📢 Duyuruyu Yayınla ve Bildir</button>
    </section>` : "";

    return `<div style="margin-top:14px">${composer}
      <h2>Yayınlanan Şirket Duyuruları (${list.length})</h2>
      <div class="ann-mgmt-list">${rowsHtml}</div>
    </div>`;
  }

  return {
    CAT_LABELS,
    GROUP_LABELS,
    isActiveAndValid,
    isReadByUser,
    isDismissed,
    dismissAnnouncement,
    flushPendingReads,
    matchesUserForPanel,
    setDemoContext,
    setOfflineContext,
    startPlatformWatch,
    startUserWatch,
    stopWatch,
    syncPushToken,
    dispatchRemotePush,
    registerDemoFiles,
    hydrateInlineImages,
    openFile,
    openLightbox,
    addPendingFiles,
    removePendingFile,
    clearPendingFiles,
    getPendingFiles,
    setDraft,
    clearDraft,
    setPlatTargetAll,
    setPlatCoQuery: (q) => { state.platCoQuery = String(q || ""); },
    getPlatCoQuery: () => state.platCoQuery,
    togglePlatCompany,
    selectAllPlatCompanies,
    clearPlatCompanies,
    getPlatTargetSelection,
    renderPlatformCoCheckboxes,
    toggleShowReadInPanel,
    togglePanelCard,
    toggleReadStats,
    getReadersForAnnouncement,
    getReadDocIdsForAnnouncement,
    renderPanelCards,
    renderPlatformTab,
    renderCompanyTab,
  };
})();
window.AVANN = AVANN;
