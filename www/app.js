/* ===== AviaDoX: uygulama (Firebase Auth + Firestore + Güvenli Çevrimdışı Giriş + Otomatik GPX Senkronu + Mobil Bildirimler) ===== */
const fbReady = () => typeof AVDB !== "undefined" && AVDB.isReady();
const OFFLINE_CACHE_KEY = "aviadox-offline-cache-v1";
const OFFLINE_SNAP_PREFIX = "aviadox-offline-snap-v1:";
const OFFLINE_AUTH_KEY = "aviadox-offline-auth-v1";
const OFFLINE_LAST_USER_KEY = "aviadox-last-username-v1";
const OFFLINE_SIGNED_OUT_KEY = "aviadox-signed-out-v1";
const SPLASH_START = Date.now();
let _reconnecting = false;
let _companyDirCache = [];

function withTimeout(promise, ms, label) {
  let timer = null;
  return Promise.race([
    Promise.resolve(promise),
    new Promise((_, rej) => {
      timer = setTimeout(() => rej(new Error(label || "İnternet bağlantısı zaman aşımına uğradı.")), ms);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

const dayN = d => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || ""));
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(d);
};
const daysTo = d => Math.round((dayN(d) - new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate())) / 864e5);
const fd = x => x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, "0") + "-" + String(x.getDate()).padStart(2, "0");

const S = {
  user: null, profile: null, co: null, company: null, logoUrl: "", avatarUrl: "", avatarMap: {},
  tab: "dash", bal: null, person: 0, menu: 0, month: fd(new Date()).slice(0, 7), busy: false,
  offline: false, offlineGuest: false, cachedAt: 0,
  demo: false, demoFlights: [], demoExams: [], demoExamAttempts: [],
  isSuperAdmin: false, saTab: "companies", saCompanies: [], saSearch: "", saFilter: "all", saEditing: null, saCredEdit: null, saCreated: null, saErr: "", saLoading: false,
  saErrLogs: [], saErrLoaded: false, saErrLoading: false, saErrSearch: "", saErrStatus: "all", saErrSource: "all", saErrSeverity: "all", saErrInspect: null, saLiveAlert: null,
  saAnnouncements: [], announcements: [],
  people: [], allStaff: [], docs: [], balloons: [], logs: [], bdocs: [], mlogs: [], profiles: [], joins: [], camoCos: [],
  trs: [], trf: [], trLoaded: false, trLoading: false, trErr: "", trm: null, trc: null, trd: null, tre: null, trv: "cal", trOpen: 0, trMenuOpen: null, plMenuOpen: null, akMenuOpen: null,
  pwResetUid: null, pwResetResult: null,
  auditLogs: [], auditLoaded: false, auditLoading: false, auditErr: "", auditSearch: "", auditAction: "all",
};

const CT = ["İşletme El Kitabı", "İşletme Şartları", "Balon Sigorta Evrakları", "CAO Anlaşmaları", "Balon Telsiz Ruhsatları", "Balon Tescil", "Balon Uçuşa Elverişlilik Evrakları"];
const PT = ["Dil Yeterlilik Belgesi", "Pilot Lisansı", "Sağlık Sertifikası", "Mezuniyet Diploması", "İlk Yardım Belgesi", "KDM Belgeleri"];
const ROLES = ["Pilot", "Gözlemci Pilot", "Yer Ekibi"];
const ROLE_TO_DB = { "Pilot": "pilot", "Gözlemci Pilot": "copilot", "Co-Pilot": "copilot", "Yer Ekibi": "ground" };
const ROLE_FROM_DB = { pilot: "Pilot", copilot: "Gözlemci Pilot", ground: "Yer Ekibi", reservation: "Yer Ekibi", other: "Yer Ekibi" };
const STATUS_TO_DB = { u: "flew", i: "leave", c: "field_cancel", n: "pre_cancel" };
const STATUS_FROM_DB = { flew: "u", leave: "i", field_cancel: "c", pre_cancel: "n" };
const ST = { u: ["✈️", "Uçtu"], i: ["🏖️", "İzinli"], c: ["🚫", "Alana gidildi, iptal"], n: ["❌", "Önceden iptal, alana gidilmedi"] };
const TITLES = { dash: "Panel", co: "Şirket Evrakları", pe: "Personel Evrakları", bk: "Balon Bakımı", pl: "Çizelge", pl_f: "Uçuş Çizelgesi", pl_w: "Çalışma Saati", an: "Duyurular", fl: "Flight Log", wx: "Hava Durumu", sm: "Slot Merkezi", tr: "Eğitimler", ex: "Online Sınav", cm: "Şirketler", ak: "Ayarlar", ak_u: "Kullanıcı Ayarı", ak_a: "Denetim Kaydı", ak_p: "Profil Ayarları", ak_s: "Slot Ayarı", ak_f: "Flight Log Ayarı", ak_i: "Sorun Bildir" };

/* ---------- yardımcılar ---------- */
const ROLE_PRIORITY = ["admin", "flight_mgr", "quality_mgr", "ground_mgr", "camo_admin", "staff"];
const MGR_ASSIGNABLE_ROLES = ["admin", "flight_mgr", "ground_mgr", "quality_mgr"];
const ROLE_NAMES = { admin: "Veriden sorumlu yönetici", flight_mgr: "Uçuş işletme yöneticisi", ground_mgr: "Yer işletme yöneticisi", quality_mgr: "Kalite yöneticisi", camo_admin: "CAMO yöneticisi", staff: "Kullanıcı" };
const POLICY_VER = () => String((typeof AERODOX !== "undefined" && AERODOX.POLICY_VERSION) || "1");
function userRolesOf(p) {
  if (!p) return ["staff"];
  const raw = [];
  if (Array.isArray(p.roles)) raw.push(...p.roles);
  if (p.role) raw.push(p.role);
  const valid = [...new Set(raw.filter(r => ROLE_PRIORITY.includes(r)))];
  const mgrs = valid.filter(r => r !== "staff");
  return mgrs.length ? ROLE_PRIORITY.filter(r => mgrs.includes(r)) : ["staff"];
}
function hasUserRole(p, r) { return userRolesOf(p).includes(r); }
function userMgrRolesOf(p) { return userRolesOf(p).filter(r => r !== "staff"); }
function formatRoleSummary(p, staffRec) {
  const mgrs = userMgrRolesOf(p).map(r => ROLE_NAMES[r] || r);
  const op = staffRec && staffRec.r ? staffRec.r : "";
  const parts = [];
  if (mgrs.length) parts.push(...mgrs);
  if (op) parts.push(op);
  return parts.length ? parts.join(" · ") : "Kullanıcı";
}
const myRoles = () => userRolesOf(S.profile);
const myRole = () => myRoles()[0] || "staff";
const hasRole = r => myRoles().includes(r);
const hasAnyRole = arr => arr.some(r => myRoles().includes(r));
const isAdmin = () => hasRole("admin");
const isCamo = () => hasRole("camo_admin") && !hasRole("admin");
const isMgr = () => myRoles().some(r => r !== "staff");
const myStaff = () => (S.user ? S.people.find(x => x.u === S.user.id) : null) || null;
const canViewAllFlights = () => isAdmin() || !!(S.profile && S.profile.canViewAllFlights);
const canTraining = () => hasAnyRole(["admin", "quality_mgr"]);
const canManageUsers = () => hasAnyRole(["admin", "quality_mgr"]);
const canEditMaint = () => hasAnyRole(["admin", "ground_mgr"]);
const canEditSched = () => isAdmin() || !!(S.profile && S.profile.canEditSchedule);
const canViewSched = () => canEditSched() || hasAnyRole(["flight_mgr", "quality_mgr"]);
const canManageAnnouncements = () => hasAnyRole(["admin", "flight_mgr", "ground_mgr"]);
const canEditCo = () => hasAnyRole(["admin", "quality_mgr"]);
const canEditStaffRec = person => hasAnyRole(["admin", "quality_mgr"]) || (hasRole("ground_mgr") && (!person || person.r === "Yer Ekibi"));
const canDeleteStaff = () => hasAnyRole(["admin", "flight_mgr", "ground_mgr"]);
const canViewUsersTab = () => canManageUsers() || canDeleteStaff();
const canViewAuditLogs = () => hasAnyRole(["admin", "flight_mgr", "ground_mgr", "quality_mgr"]);
const canEditPDoc = person => !!person && canEditStaffRec(person);
const canDelDoc = d => d.k === "co" ? canEditCo() : canEditPDoc(S.allStaff.find(x => x.id === d.sid));
const $ = h => { document.body.classList.remove("hasside"); const el = document.getElementById("app"); if (el) el.innerHTML = h; };
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const jsEsc = s => String(s == null ? "" : s).replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/"/g, "&quot;").replace(/</g, "\\x3c").replace(/>/g, "\\x3e");
const val = id => { const e = document.getElementById(id); return e ? e.value : ""; };
const fileOf = id => { const e = document.getElementById(id); return e && e.files ? e.files[0] : null; };
const uuid = () => (typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === "x" ? r : (r & 3 | 8)).toString(16); }));
const extOf = n => {
  const s = String(n || "");
  const dot = s.lastIndexOf(".");
  if (dot <= 0 || dot === s.length - 1) return "bin";
  return (s.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8)) || "bin";
};
const nm = sid => (S.allStaff.find(x => x.id === sid) || { n: "(silinmiş)" }).n;

let _balCid = 0;
const BAL = z => {
  const cid = "bc" + z + "_" + (++_balCid);
  return `<svg width="${z}" height="${Math.round(z * 1.2)}" viewBox="0 0 100 120" style="display:block;margin:0 auto" xmlns="http://www.w3.org/2000/svg"><defs><clipPath id="${cid}"><path d="M50 4C22 4 8 26 8 46c0 20 14 34 28 44h28c14-10 28-24 28-44C92 26 78 4 50 4z"/></clipPath></defs><g clip-path="url(#${cid})">${[0, 1, 2, 3, 4, 5, 6].map(i => `<rect x="${8 + i * 12.15}" y="0" width="12.2" height="100" fill="${["#e03131", "#fff", "#f59f00"][i % 3]}"/>`).join("")}</g><path d="M50 4C22 4 8 26 8 46c0 20 14 34 28 44h28c14-10 28-24 28-44C92 26 78 4 50 4z" fill="none" stroke="#7a2e0e" stroke-width="2"/><path d="M36 90l5 12M64 90l-5 12M50 90v12" stroke="#7a2e0e" stroke-width="1.5"/><ellipse cx="50" cy="95" rx="3" ry="5" fill="#ffd43b"/><rect x="39" y="102" width="22" height="14" rx="2" fill="#a0652a" stroke="#6b3f17"/><path d="M39 109h22M45 102v14M55 102v14" stroke="#6b3f17" stroke-width="1"/></svg>`;
};
const AERO = z => `<svg width="${z}" height="${Math.round(z * 7 / 6)}" viewBox="0 0 120 140" style="display:block;margin:0 auto" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="AviaDoX"><path d="M60 6C28 6 10 30 10 54c0 22 16 38 32 50h36c16-12 32-28 32-50C110 30 92 6 60 6z" style="fill:var(--pr)"/><path d="M60 6C46 22 40 40 42 104M60 6c14 16 20 34 18 98" fill="none" stroke="#fff" stroke-opacity=".18" stroke-width="2"/><path d="M39 34l42 50" stroke="#8ec5ff" stroke-width="9" stroke-linecap="round"/><path d="M81 34L39 84" stroke="#fff" stroke-width="9" stroke-linecap="round"/><path d="M44 104l6 12M76 104l-6 12" style="stroke:var(--pr)" stroke-width="2.5" stroke-linecap="round"/><path d="M45 119a3 3 0 0 1 3-3h18l9 9v8a3 3 0 0 1-3 3H48a3 3 0 0 1-3-3z" fill="#fff" style="stroke:var(--pr)" stroke-width="3" stroke-linejoin="round"/><path d="M66 116v9h9" fill="none" style="stroke:var(--pr)" stroke-width="2.5" stroke-linejoin="round"/><path d="M51 128h18M51 133h10" stroke="#8ec5ff" stroke-width="2.5" stroke-linecap="round"/></svg>`;

/* ---------- açılış GIF splash ekranı ---------- */
let _splashHidden = false;
function hideSplash() {
  if (_splashHidden) return;
  _splashHidden = true;
  const elapsed = Date.now() - SPLASH_START;
  const wait = Math.max(0, 1100 - elapsed);
  setTimeout(() => {
    const el = document.getElementById("splash");
    if (el) {
      el.classList.add("hide");
      setTimeout(() => { if (el.parentNode) el.remove(); }, 500);
    }
    try {
      const C = window.Capacitor;
      if (C && C.Plugins && C.Plugins.SplashScreen && typeof C.Plugins.SplashScreen.hide === "function") {
        C.Plugins.SplashScreen.hide().catch(() => {});
      }
    } catch (_) {}
  }, wait);
}

/* ---------- güvenli harici URL açıcı (iOS SFSafariViewController / Android Chrome Custom Tabs) ---------- */
async function openExternalUrl(url) {
  if (typeof url !== "string" || !/^https:\/\//i.test(url)) {
    throw new Error("Geçersiz belge bağlantısı.");
  }
  try {
    const C = window.Capacitor;
    const Br = C && C.isNativePlatform && C.isNativePlatform()
      ? ((C.Plugins && C.Plugins.Browser) || (C.registerPlugin ? C.registerPlugin("Browser") : null))
      : null;
    if (Br && typeof Br.open === "function") {
      await Br.open({ url });
      return;
    }
  } catch (_) {}
  const w = window.open(url, "_blank", "noopener,noreferrer");
  if (!w) location.href = url;
}

function errMsg(e) {
  const code = String((e && e.code) || "");
  const m = String((e && (e.message || e.error_description)) || e || "Bilinmeyen hata");
  if (code === "auth/invalid-credential" || code === "auth/wrong-password" || code === "auth/user-not-found" || /invalid-credential|wrong-password|user-not-found/i.test(m)) {
    return "Kullanıcı adı veya parola hatalı.";
  }
  if (code === "auth/credential-already-in-use" || /credential-already-in-use/i.test(m)) {
    return "Bu Google hesabı zaten başka bir AviaDoX hesabına bağlı.";
  }
  if (code === "auth/provider-already-linked" || /provider-already-linked/i.test(m)) {
    return "Bu hesap zaten bir Google hesabına bağlı.";
  }
  if (code === "auth/no-such-provider" || /no-such-provider/i.test(m)) {
    return "Bağlı Google hesabı bulunamadı.";
  }
  if (code === "auth/email-already-in-use" || /email-already-in-use/i.test(m)) {
    return "Bu kullanıcı adı veya e-posta zaten kayıtlı. Başka bir bilgi deneyin veya mevcut hesabınızla giriş yapın.";
  }
  if (code === "auth/operation-not-allowed" || /operation-not-allowed/i.test(m)) {
    return "Firebase Console > Authentication > Sign-in method bölümünden 'Email/Password' girişini etkinleştirin.";
  }
  if (code === "auth/weak-password" || /weak-password/i.test(m)) {
    return "Parola çok zayıf: en az 8 karakterli daha güçlü bir parola seçin.";
  }
  if (code === "auth/requires-recent-login" || /requires-recent-login/i.test(m)) {
    return "Güvenlik gereği bu işlem için çıkış yapıp yeniden giriş yapmanız gerekir.";
  }
  if (code === "auth/too-many-requests" || /too-many-requests/i.test(m)) {
    return "Çok fazla deneme yapıldı. Lütfen birkaç dakika sonra tekrar deneyin.";
  }
  if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request" || /popup-closed-by-user|user canceled|user cancelled|canceled the sign-in|cancelled the sign-in|GetCredentialCancellationException|ASAuthorizationError.*1001/i.test(m)) {
    return "Google giriş penceresi kapatıldı.";
  }
  if (/NoCredentialException|no credentials available/i.test(m)) {
    return "Cihazda oturum açılmış bir Google hesabı bulunamadı.";
  }
  if (/DEVELOPER_ERROR|10:|invalid_client|missing.*URL scheme|CFBundleURLSchemes/i.test(m)) {
    return "Google OAuth uygulama yapılandırması eksik veya eşleşmiyor (iOS REVERSED_CLIENT_ID veya Android SHA-1 kontrol edin).";
  }
  if (code === "auth/popup-blocked" || /popup-blocked/i.test(m)) {
    return "Tarayıcı Google giriş penceresini engelledi. Açılır pencereye izin verip tekrar deneyin.";
  }
  if (code === "auth/unauthorized-domain" || /unauthorized-domain/i.test(m)) {
    return "Bu alan adı Firebase Authentication yetkili alan adlarında tanımlı değil.";
  }
  if (code === "permission-denied" || /permission-denied|Missing or insufficient permissions|not authorized/i.test(m)) {
    return "Bu işlem için yetkiniz yok.";
  }
  if (code === "unavailable" || code === "auth/network-request-failed" || /Failed to fetch|NetworkError|Load failed|network|timeout|offline|client is offline/i.test(m)) {
    return "İnternet bağlantısı yok veya sunucuya ulaşılamıyor.";
  }
  return m;
}
let toastT = null;
function toast(msg, bad) {
  let t = document.getElementById("toast");
  if (!t) { t = document.createElement("div"); t.id = "toast"; document.body.appendChild(t); }
  t.className = "toast" + (bad ? " bad" : "");
  t.textContent = msg;
  clearTimeout(toastT);
  toastT = setTimeout(() => t.remove(), bad ? 6000 : 3500);
}
function requireOnline() {
  if (S.demo) {
    toast("Tanıtım demosu salt-okunur moddadır (Online Sınav ve 3D Uçuş Simülatörünü etkileşimli deneyebilirsiniz).");
    return false;
  }
  if (S.offline || !fbReady() || !navigator.onLine) {
    toast("Çevrimdışı modda bu işlem yapılamaz. İnternet bağlanınca tekrar deneyin.", true);
    return false;
  }
  return true;
}
function appConfirm(message, opts) {
  return new Promise(resolve => {
    const old = document.getElementById("app-confirm-bd");
    if (old) old.remove();
    const o = opts || {};
    const title = o.title || "Onay";
    const okLabel = o.confirmLabel || "Evet, Onayla";
    const noLabel = o.cancelLabel || "Vazgeç";
    const danger = o.danger !== false;
    const bd = document.createElement("div");
    bd.id = "app-confirm-bd";
    bd.className = "ex-modal-bd";
    bd.innerHTML = `<div class="card ex-modal" role="dialog" aria-modal="true">
      <b style="font-size:17px">${esc(title)}</b>
      <p class="mu" style="margin:8px 0 14px;line-height:1.45">${esc(message)}</p>
      <div class="ex-modal-acts">
        <button type="button" class="sec" id="app-cfm-no">${esc(noLabel)}</button>
        <button type="button" class="${danger ? "ex-danger-btn" : ""}" id="app-cfm-ok">${esc(okLabel)}</button>
      </div>
    </div>`;
    let done = false;
    const finish = val => {
      if (done) return;
      done = true;
      document.removeEventListener("keydown", onKey);
      bd.remove();
      resolve(val);
    };
    const onKey = e => { if (e.key === "Escape") finish(false); };
    bd.addEventListener("click", e => { if (e.target === bd) finish(false); });
    bd.querySelector("#app-cfm-no").addEventListener("click", () => finish(false));
    bd.querySelector("#app-cfm-ok").addEventListener("click", () => finish(true));
    document.addEventListener("keydown", onKey);
    document.body.appendChild(bd);
  });
}
async function run(fn) {
  if (S.busy) return;
  S.busy = true;
  try { await fn(); } catch (e) { console.error(e); toast(errMsg(e), true); } finally { S.busy = false; }
}

/* ---------- cihaz içi güvenli çevrimdışı kimlik doğrulama (PBKDF2-SHA256 — düz metin parola saklanmaz) ---------- */
function normUserKey(u) {
  return String(u || "").trim().toLowerCase();
}
function bytesToHex(bytes) {
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}
function hexToBytes(hex) {
  const s = String(hex || "");
  const out = new Uint8Array(Math.floor(s.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16) || 0;
  return out;
}
function constEq(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function deriveOfflineHash(password, saltHex, iterations) {
  if (typeof crypto === "undefined" || !crypto.subtle) {
    throw new Error("Bu cihazda güvenli özetleme desteklenmiyor.");
  }
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(String(password)), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: hexToBytes(saltHex), iterations: iterations || 120000 },
    key,
    256
  );
  return bytesToHex(new Uint8Array(bits));
}
function readOfflineAuthList() {
  try {
    const raw = localStorage.getItem(OFFLINE_AUTH_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch (_) {
    return [];
  }
}
function writeOfflineAuthList(arr) {
  try {
    localStorage.setItem(OFFLINE_AUTH_KEY, JSON.stringify(arr || []));
  } catch (_) {}
}
async function saveOfflineCredential(username, email, password, uid, co) {
  if (!uid || !password) return;
  try {
    const salt = new Uint8Array(16);
    crypto.getRandomValues(salt);
    const saltHex = bytesToHex(salt);
    const iter = 120000;
    const hash = await deriveOfflineHash(password, saltHex, iter);
    const uNorm = normUserKey(username);
    const eNorm = normUserKey(email);
    const shortU = eNorm.includes("@") ? eNorm.split("@")[0] : uNorm;
    const list = readOfflineAuthList().filter(x => x && x.uid !== uid);
    list.push({ uid, co: co || null, u: uNorm || shortU, shortU, email: eNorm, salt: saltHex, iter, hash, savedAt: Date.now() });
    writeOfflineAuthList(list);
    if (uNorm || shortU) {
      try { localStorage.setItem(OFFLINE_LAST_USER_KEY, uNorm || shortU); } catch (_) {}
    }
  } catch (_) {}
}
function updateOfflineCredentialCompany(uid, co) {
  if (!uid || !co) return;
  try {
    const list = readOfflineAuthList();
    let changed = false;
    for (const r of list) {
      if (r && r.uid === uid && r.co !== co) { r.co = co; changed = true; }
    }
    if (changed) writeOfflineAuthList(list);
  } catch (_) {}
}
async function verifyOfflineCredential(username, password) {
  const key = normUserKey(username);
  if (!key || !password) return { status: "empty" };
  const list = readOfflineAuthList();
  const domain = (typeof AERODOX !== "undefined" && AERODOX.AUTH_DOMAIN) ? String(AERODOX.AUTH_DOMAIN).toLowerCase() : "";
  const fullEmail = key.includes("@") ? key : (domain ? key + "@" + domain : key);
  const rec = list.find(x => x && (x.u === key || x.shortU === key || x.email === key || x.email === fullEmail));
  if (!rec) return { status: "not_found" };
  try {
    const calc = await deriveOfflineHash(password, rec.salt, rec.iter || 120000);
    if (constEq(calc, rec.hash)) return { status: "ok", rec };
    return { status: "bad_password" };
  } catch (_) {
    return { status: "error" };
  }
}
function clearOfflineCredential(uid) {
  try {
    if (!uid) {
      localStorage.removeItem(OFFLINE_AUTH_KEY);
      localStorage.removeItem(OFFLINE_LAST_USER_KEY);
      return;
    }
    const list = readOfflineAuthList().filter(x => x && x.uid !== uid);
    writeOfflineAuthList(list);
  } catch (_) {}
}
function hasOfflineCredential(uid) {
  const list = readOfflineAuthList();
  return uid ? list.some(x => x && x.uid === uid) : list.length > 0;
}
function hasOfflineCredentialForInput(username) {
  const key = normUserKey(username);
  if (!key) return false;
  const list = readOfflineAuthList();
  const domain = (typeof AERODOX !== "undefined" && AERODOX.AUTH_DOMAIN) ? String(AERODOX.AUTH_DOMAIN).toLowerCase() : "";
  const fullEmail = key.includes("@") ? key : (domain ? key + "@" + domain : key);
  return list.some(x => x && (x.u === key || x.shortU === key || x.email === key || x.email === fullEmail));
}

/* ---------- çevrimdışı oturum önbelleği ---------- */
function saveOfflineSnapshot() {
  if (!S.user || !S.company || S.offlineGuest || S.demo || S.isSuperAdmin) return;
  try {
    const slimDoc = x => ({ id: x.id, k: x.k, sid: x.sid, t: x.t, d: x.d, f: x.f, mime: x.mime || "" });
    const slimBdoc = x => ({ id: x.id, b: x.b, t: x.t, d: x.d, f: x.f, mime: x.mime || "" });
    const slimCo = { id: S.company.id, name: S.company.name };
    const slimProf = S.profile ? { ...S.profile, avatarData: "" } : null;
    const snap = {
      savedAt: Date.now(),
      user: { id: S.user.id, email: S.user.email },
      profile: slimProf,
      co: S.co,
      company: slimCo,
      allStaff: S.allStaff,
      people: S.people,
      docs: (S.docs || []).map(slimDoc),
      balloons: S.balloons,
      logs: S.logs,
      mlogs: S.mlogs,
      bdocs: (S.bdocs || []).map(slimBdoc),
      camoCos: S.camoCos,
      announcements: (S.announcements || []).slice(0, 60),
    };
    const json = JSON.stringify(snap);
    localStorage.setItem(OFFLINE_CACHE_KEY, json);
    localStorage.setItem(OFFLINE_SNAP_PREFIX + S.user.id, json);
    updateOfflineCredentialCompany(S.user.id, S.co);
  } catch (_) {}
}
function readOfflineSnapshot(uid) {
  try {
    if (uid) {
      const per = localStorage.getItem(OFFLINE_SNAP_PREFIX + uid);
      if (per) {
        const s = JSON.parse(per);
        if (s && s.user && s.company) return s;
      }
    }
    const raw = localStorage.getItem(OFFLINE_CACHE_KEY);
    if (!raw) return null;
    const snap = JSON.parse(raw);
    if (!snap || !snap.user || !snap.company) return null;
    if (uid && snap.user.id !== uid) return null;
    return snap;
  } catch (_) {
    return null;
  }
}
function clearOfflineSnapshot(uid) {
  try {
    if (uid) localStorage.removeItem(OFFLINE_SNAP_PREFIX + uid);
    localStorage.removeItem(OFFLINE_CACHE_KEY);
  } catch (_) {}
}
function bootFromSnapshot(snap, fromLogin) {
  S.user = snap.user;
  S.profile = snap.profile;
  S.co = snap.co;
  S.company = snap.company;
  S.allStaff = snap.allStaff || [];
  S.people = snap.people || [];
  S.docs = snap.docs || [];
  S.balloons = snap.balloons || [];
  S.logs = snap.logs || [];
  S.mlogs = snap.mlogs || [];
  S.bdocs = snap.bdocs || [];
  S.camoCos = snap.camoCos || [];
  S.announcements = snap.announcements || [];
  S.profiles = [];
  S.joins = [];
  S.offline = true;
  S.offlineGuest = false;
  S.cachedAt = snap.savedAt || 0;
  if (typeof AVANN !== "undefined" && typeof AVANN.setOfflineContext === "function") {
    const me = myStaff();
    AVANN.setOfflineContext({
      uid: S.user.id,
      coId: S.co,
      companyName: (S.company && S.company.name) || "",
      userName: (S.profile && S.profile.full_name) || S.user.email || "Kullanıcı",
      userRole: formatRoleSummary(S.profile, me),
      onRender: () => { if (S.tab === "dash" || S.tab === "an") render(); },
    });
  }
  S.tab = isCamo() ? "cm" : "fl";
  S.menu = 0; S.person = 0; S.pv = 0; S.bal = null; S.cmCo = null; S.cmBal = null;
  S.month = fd(new Date()).slice(0, 7);
  try { localStorage.removeItem(OFFLINE_SIGNED_OUT_KEY); } catch (_) {}
  render();
  hideSplash();
  toast(fromLogin
    ? "Çevrimdışı giriş yapıldı. İnternet gelince GPX kayıtları otomatik senkronize edilir."
    : "Çevrimdışı modda açıldı. Flight Log (GPX) tam çalışır.");
}
function enterOfflineMode() {
  const snap = readOfflineSnapshot();
  if (snap) {
    bootFromSnapshot(snap, false);
    return;
  }
  S.user = { id: "offline", email: "çevrimdışı" };
  S.profile = { id: "offline", full_name: "Çevrimdışı Pilot", role: "staff" };
  S.co = "offline";
  S.company = { id: "offline", name: "Çevrimdışı Mod" };
  S.allStaff = []; S.people = []; S.docs = []; S.balloons = []; S.logs = []; S.mlogs = []; S.bdocs = []; S.profiles = []; S.joins = []; S.camoCos = [];
  S.offline = true;
  S.offlineGuest = true;
  S.cachedAt = 0;
  S.tab = "fl";
  S.menu = 0; S.bal = null;
  render();
  hideSplash();
  toast("İnternetsiz Flight Log modu açıldı. İnternet gelince giriş yaptığınızda kayıtlar aktarılır.");
}
async function syncOfflineFlightsNow(showEmptyToast) {
  if (!fbReady() || !navigator.onLine || S.offline || S.offlineGuest || !S.user || !S.co) return { syncedCount: 0, failedCount: 0, remainingCount: 0 };
  if (typeof FL === "undefined" || typeof FL.syncPending !== "function") return { syncedCount: 0, failedCount: 0, remainingCount: 0 };
  const res = await FL.syncPending(S.co, S.user.id);
  if (res.syncedCount > 0) {
    toast(`${res.syncedCount} çevrimdışı uçuş kaydı sunucu ile senkronize edildi.`);
  } else if (showEmptyToast) {
    toast(res.failedCount > 0 ? "Bazı uçuş kayıtları senkronize edilemedi; tekrar denenecek." : "Bekleyen çevrimdışı uçuş kaydı yok.");
  }
  return res;
}
async function autoReconnectAndSync(manual) {
  if (_reconnecting) return;
  if (!fbReady() || !navigator.onLine) {
    if (manual) toast("Hâlâ internet bağlantısı yok.", true);
    return;
  }
  _reconnecting = true;
  try {
    const sessUser = await AVDB.waitForAuthReady(4500);
    if (sessUser) {
      const running = typeof FL !== "undefined" && FL.running && FL.running();
      if (running && S.user && S.user.id === sessUser.id) {
        S.offline = false;
        S.offlineGuest = false;
        const bar = document.querySelector(".offline-bar");
        if (bar) bar.remove();
        await syncOfflineFlightsNow(false);
        if (manual) toast("Bağlantı yenilendi (aktif GPX kaydı kesilmedi).");
      } else {
        const keepTab = S.tab;
        await bootWith(sessUser, keepTab);
        if (manual) toast("Bağlantı yenilendi ve kayıtlar senkronize edildi.");
      }
    } else if (S.offline) {
      const pending = (typeof FL !== "undefined" && FL.pendingCount) ? await FL.pendingCount(S.co, S.user && S.user.id) : 0;
      if (manual) {
        S.offline = false;
        S.offlineGuest = false;
        loginView(pending > 0
          ? `İnternet bağlandı. Bekleyen ${pending} uçuş kaydını sunucuya aktarmak için giriş yapın.`
          : "İnternet bağlandı. Çevrimiçi giriş yapabilirsiniz.");
      } else if (pending > 0) {
        toast(`İnternet geldi: ${pending} bekleyen uçuş kaydını aktarmak için üstteki Bağlan düğmesine dokunun.`);
      }
    }
  } catch (e) {
    if (manual) toast(errMsg(e), true);
  } finally {
    _reconnecting = false;
  }
}
async function tryReconnect() {
  await autoReconnectAndSync(true);
}

/* ---------- veri yükleme (Firebase Firestore) ---------- */
async function loadAll() {
  const d = new Date(); d.setMonth(d.getMonth() - 24); const since = fd(d);
  const [st, dc, bl, lg, pf, ml, jr, bd, cc] = await Promise.all([
    AVDB.listStaff(S.co),
    AVDB.listDocuments(S.co),
    AVDB.listBalloons(S.co),
    AVDB.listDutyLogs(S.co, since),
    canViewUsersTab() ? AVDB.listProfiles(S.co) : Promise.resolve([]),
    AVDB.listMaintenanceLogs(S.co).catch(() => []),
    canManageUsers() ? AVDB.listPendingJoinRequests(S.co).catch(() => []) : Promise.resolve([]),
    AVDB.listBalloonDocs(S.co).catch(() => []),
    isCamo() ? AVDB.listCompanyDirectory().catch(() => []) : Promise.resolve([]),
  ]);
  S.bdocs = bd.map(x => ({ id: x.id, b: x.balloon_id, t: x.doc_type, d: x.expires_on || "", f: x.file_name || "", mime: x.file_mime || "", data: x.file_data || "" }));
  S.camoCos = cc;
  S.allStaff = st.map(x => ({ id: x.id, n: x.full_name, r: ROLE_FROM_DB[x.job_title] || "Yer Ekibi", on: x.active !== false, u: x.user_id || null, o: x.sort_order == null ? 9999 : Number(x.sort_order) }));
  S.profiles = pf; S.joins = jr; S.mlogs = ml.map(mapM);
  S.people = S.allStaff.filter(x => x.on);
  S.docs = dc.filter(x => x.scope !== "company" || CT.includes(x.doc_type)).map(x => ({ id: x.id, k: x.scope === "company" ? "co" : "pe", sid: x.staff_id || null, t: x.doc_type, d: x.expires_on || "", f: x.file_name || "", mime: x.file_mime || "", data: x.file_data || "" }));
  S.balloons = bl.map(mapB);
  S.logs = lg.map(x => ({ id: x.id, d: x.log_date, sid: x.staff_id, w: Number(x.duty_hours) || 0, f: Number(x.flight_hours) || 0, sh: x.shift || "", s: STATUS_FROM_DB[x.status] || "u" }));
  if (S.person >= S.people.length) S.person = 0;
  saveOfflineSnapshot();
  if (typeof AVNOTIF !== "undefined" && AVNOTIF.syncExpiryReminders) AVNOTIF.syncExpiryReminders(S).catch(() => {});
}
async function loadAvatar() {
  S.avatarUrl = (S.profile && S.profile.avatarData) || "";
}
async function loadAvatars() {
  S.avatarMap = {};
  (S.profiles || []).forEach(x => { if (x && x.avatarData) S.avatarMap[x.id] = x.avatarData; });
}
async function loadLogo() {
  S.logoUrl = (S.company && S.company.logoData) || "";
}

/* ---------- giriş / çıkış ---------- */
function resetSessionState() {
  if (typeof SLOT !== "undefined" && typeof SLOT.stop === "function") SLOT.stop();
  if (typeof AVERR !== "undefined" && typeof AVERR.stopAdminWatch === "function") AVERR.stopAdminWatch();
  if (typeof AVANN !== "undefined" && typeof AVANN.stopWatch === "function") AVANN.stopWatch();
  S.user = S.profile = S.company = null;
  S.co = null; S.logoUrl = ""; S.avatarUrl = ""; S.avatarMap = {};
  S.offline = false; S.offlineGuest = false; S.cachedAt = 0;
  S.demo = false; S.demoFlights = []; S.demoExams = []; S.demoExamAttempts = [];
  S.isSuperAdmin = false; S.saTab = "companies"; S.saCompanies = []; S.saSearch = ""; S.saFilter = "all"; S.saEditing = null; S.saCredEdit = null; S.saCreated = null; S.saErr = ""; S.saLoading = false;
  S.saErrLogs = []; S.saErrLoaded = false; S.saErrLoading = false; S.saErrSearch = ""; S.saErrStatus = "all"; S.saErrSource = "all"; S.saErrSeverity = "all"; S.saErrInspect = null; S.saLiveAlert = null;
  S.saAnnouncements = []; S.announcements = [];
  S.people = []; S.allStaff = []; S.docs = []; S.balloons = []; S.logs = [];
  S.bdocs = []; S.mlogs = []; S.profiles = []; S.joins = []; S.camoCos = [];
  S.trs = []; S.trf = []; S.trLoaded = false; S.trLoading = false; S.trErr = "";
  S.auditLogs = []; S.auditLoaded = false; S.auditLoading = false; S.auditErr = ""; S.auditSearch = ""; S.auditAction = "all";
  S.bal = null; S.person = 0; S.pv = 0; S.menu = 0; S.cmCo = null; S.cmBal = null; S.plMenuOpen = null; S.akMenuOpen = null;
  S.pwResetUid = null; S.pwResetResult = null;
}

function fmtMoney(amount, currency) {
  const n = Number(amount);
  if (!isFinite(n)) return "—";
  const sym = currency === "EUR" ? "€" : currency === "USD" ? "$" : "₺";
  return `${Math.round(n).toLocaleString("tr-TR")} ${sym}`;
}

function fmtDateTimeTR(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso).slice(0, 10);
  const p = x => String(x).padStart(2, "0");
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function enterDemoMode() {
  if (typeof AVDEMO === "undefined" || typeof AVDEMO.createDemoData !== "function") {
    toast("Demo modülü yüklenemedi.", true);
    return;
  }
  const d = AVDEMO.createDemoData();
  resetSessionState();
  S.demo = true;
  S.user = d.user;
  S.profile = d.profile;
  S.co = d.company.id;
  S.company = d.company;
  S.allStaff = d.allStaff;
  S.people = d.people;
  S.profiles = d.profiles;
  S.joins = d.joins;
  S.docs = d.docs;
  S.balloons = d.balloons;
  S.bdocs = d.bdocs;
  S.mlogs = d.mlogs;
  S.logs = d.logs;
  S.trs = d.trs;
  S.trf = d.trf;
  S.trLoaded = true;
  S.demoFlights = d.flights;
  S.demoExams = d.exams;
  S.demoExamAttempts = d.examAttempts;
  S.announcements = d.announcements || [];
  if (typeof AVANN !== "undefined") {
    if (typeof AVANN.setDemoContext === "function") {
      AVANN.setDemoContext({
        uid: S.user.id,
        coId: S.co,
        companyName: S.company.name || "",
        userName: S.profile.full_name || S.user.email || "Demo Kullanıcı",
        userRole: formatRoleSummary(S.profile, myStaff()),
        demoReads: d.announcementReads || [],
        onRender: () => { if (S.tab === "dash" || S.tab === "an") render(); },
      });
    }
    if (d.announcementFiles) AVANN.registerDemoFiles(d.announcementFiles);
  }
  S.tab = "dash";
  S.month = fd(new Date()).slice(0, 7);
  render();
  hideSplash();
  toast("Canlı tanıtım demosu açıldı — tüm modülleri serbestçe inceleyebilirsiniz.");
}

async function exitDemoMode() {
  if (typeof FL !== "undefined") await FL.teardown().catch(() => {});
  const wasSa = fbReady() && AVDB.currentUser() && AVDB.isSuperAdminUser(AVDB.currentUser());
  resetSessionState();
  if (wasSa) {
    await bootWith(AVDB.currentUser());
    return;
  }
  loginView();
}

const GOOGLE_ICON = `<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>`;

function loginView(msg) {
  const hasCache = !!readOfflineSnapshot();
  const hasCred = hasOfflineCredential();
  let lastUser = val("u");
  if (!lastUser) {
    try { lastUser = localStorage.getItem(OFFLINE_LAST_USER_KEY) || ""; } catch (_) {}
  }
  const offHint = (!navigator.onLine && hasCred)
    ? `<p class="mu" style="text-align:center;margin:0 0 12px;color:var(--wa)">📡 İnternet kapalı — kayıtlı kullanıcı adı ve parolanızla çevrimdışı giriş yapabilirsiniz.</p>`
    : "";
  $(`<div class="wrap login"><div class="logo">${AERO(96)}</div><div class="wm"><span>Avia</span><b>DoX</b></div>
<p class="mu" style="text-align:center;margin:2px 0 16px">Balon operasyonları için evrak, bakım, sınav ve uçuş takibi</p>${offHint}
<input id="u" placeholder="Kullanıcı adı veya e-posta" autocapitalize="none" autocorrect="off" autocomplete="username" value="${esc(lastUser)}">
<input id="p" type="password" placeholder="Parola" autocomplete="current-password" onkeydown="if(event.key==='Enter')doLogin()">
<div class="err" id="e">${esc(msg || "")}</div>
<button id="lb" onclick="doLogin()">${!navigator.onLine && hasCred ? "Giriş Yap (Çevrimdışı)" : "Giriş Yap"}</button>
<button type="button" id="glb" class="btn-google" onclick="doGoogleLogin()">${GOOGLE_ICON}<span>Google ile Giriş Yap</span></button>
<div class="login-sep">Tanıtım &amp; İnceleme</div>
<div class="demo-cta-box">
  <button type="button" class="btn-demo" onclick="enterDemoMode()">🚀 Canlı Demoyu İncele (Giriş Gerektirmez)</button>
  <div class="demo-cta-sub">Örnek Kapadokya balon işletmesi · Slot Sayısı: 6 · 3D Uçuş Simülatörü &amp; Online Sınav dahil</div>
</div>
<button class="sec" onclick="enterOfflineMode()">${hasCache ? "📡 Çevrimdışı Devam Et (Kayıtlı Oturum)" : "🛰️ İnternetsiz Devam Et (Çevrimdışı Flight Log)"}</button>
<button class="sec" onclick="signupView()">Hesabın yok mu? Mevcut şirkete katıl</button>
<p style="text-align:center;margin-top:14px"><a href="#" onclick="privPage(loginView,'pol');return false">Gizlilik Politikası</a> · <a href="#" onclick="privPage(loginView,'ayd');return false">Aydınlatma Metni</a> · <a href="#" onclick="privPage(loginView,'riza');return false">Açık Rıza</a></p>${I18N.controls(true)}</div>`);
  hideSplash();
}

async function doGoogleLogin() {
  const err = document.getElementById("e"), btn = document.getElementById("glb");
  const setLabel = (txt) => {
    const sp = btn && btn.isConnected ? btn.querySelector("span") : null;
    if (sp) sp.textContent = txt;
  };
  if (!fbReady() || !navigator.onLine) {
    if (err) err.textContent = "Google ile giriş yapmak için internet bağlantısı gerekir.";
    return;
  }
  if (err) err.textContent = "";
  if (btn) { btn.disabled = true; setLabel("Google bağlantısı açılıyor…"); }
  try {
    const user = await AVDB.signInWithGoogle((stage) => {
      if (stage === "firebase") setLabel("Oturum açılıyor…");
    });
    if (!user || !user.id) {
      throw new Error("Google oturumu başlatılamadı. Tekrar deneyin.");
    }
    try { localStorage.removeItem(OFFLINE_SIGNED_OUT_KEY); } catch (_) {}
    await bootWith(user);
  } catch (e) {
    console.error("Google login error:", e);
    const msg = errMsg(e);
    if (err) err.textContent = msg;
    toast(msg, true);
  } finally {
    if (btn && btn.isConnected) { btn.disabled = false; setLabel("Google ile Giriş Yap"); }
  }
}

const consentBlock = back => `<label style="display:flex;gap:10px;align-items:flex-start;margin:10px 0;font-size:14px"><input id="ck-a" type="checkbox" style="width:auto;margin:3px 0 0"><span><b>Okudum, anladım:</b> <a href="#" onclick="privPage(${back},'ayd');return false">KVKK Aydınlatma Metni</a> ve <a href="#" onclick="privPage(${back},'pol');return false">Gizlilik Politikası</a> metinlerini okudum, anladım.</span></label>
<div class="mu" style="margin:10px 0 2px"><a href="#" onclick="privPage(${back},'riza');return false">Açık Rıza Beyanı</a> — aşağıdaki her rıza ayrıdır:</div>
<label style="display:flex;gap:10px;align-items:flex-start;margin:6px 0;font-size:14px"><input id="ck-x" type="checkbox" style="width:auto;margin:3px 0 0"><span><b>Açık rıza 1:</b> Verilerimin Türkiye dışındaki sunucularda saklanmasına ve yurt dışındaki hizmet sağlayıcılara aktarılmasına açık rıza veriyorum.</span></label>
<label style="display:flex;gap:10px;align-items:flex-start;margin:6px 0;font-size:14px"><input id="ck-h" type="checkbox" style="width:auto;margin:3px 0 0"><span><b>Açık rıza 2:</b> Sağlık sertifikası gibi sağlık verisi niteliğindeki belgelerimin işletme yöneticileri tarafından yüklenip işlenmesine açık rıza veriyorum.</span></label>`;

function consentOk() {
  const g = id => { const e = document.getElementById(id); return e && e.checked; };
  if (!g("ck-a")) return "Devam etmek için Aydınlatma Metni ve Gizlilik Politikası'nı okuduğunuzu işaretleyin.";
  if (!g("ck-x")) return "Devam etmek için yurt dışına aktarım için açık rıza (Açık rıza 1) vermelisiniz.";
  if (!g("ck-h")) return "Devam etmek için özel nitelikli veri için açık rıza (Açık rıza 2) vermelisiniz.";
  return "";
}

let _privBack = null;
function privBack() {
  const fn = _privBack;
  _privBack = null;
  if (typeof fn === "function") fn(); else render();
}
function privPage(back, kind) {
  _privBack = typeof back === "function" ? back : render;
  $(`<div class="wrap" style="padding-bottom:40px"><button class="sec" style="width:auto" onclick="privBack()">‹ Geri</button><div style="margin-top:8px">${typeof privHtml === "function" ? privHtml(kind) : ""}</div></div>`);
}

async function loadCompanyList(targetId) {
  if (!fbReady() || !navigator.onLine) return;
  try {
    const list = await AVDB.listCompanyDirectory();
    _companyDirCache = list || [];
    if (!_companyDirCache.length) return;
    const id = targetId || "sc";
    const el = document.getElementById(id); if (!el || el.tagName === "SELECT") return;
    const cur = el.value, sel = document.createElement("select"); sel.id = id;
    sel.innerHTML = `<option value="">Şirketini seç</option>` + _companyDirCache.map(c => `<option value="${esc(c.id)}"${c.id === cur || c.name === cur ? " selected" : ""}>${esc(c.name)}</option>`).join("");
    el.replaceWith(sel);
  } catch (_) {}
}

function resolveSelectedCompany(inputVal) {
  const raw = String(inputVal || "").trim();
  if (!raw) return null;
  const byId = _companyDirCache.find(c => c.id === raw);
  if (byId) return byId;
  const lower = raw.toLocaleLowerCase("tr");
  return _companyDirCache.find(c => String(c.name || "").trim().toLocaleLowerCase("tr") === lower) || null;
}

function signupView(msg) {
  $(`<div class="wrap login"><div class="logo">${AERO(72)}</div><div class="wm"><span>Avia</span><b>DoX</b></div>
<p class="mu" style="text-align:center;margin:2px 0 14px">Çalıştığın şirkete katılmak için hesap oluştur. Yeni şirket açılışı yalnızca AviaDoX Platform Yöneticisi tarafından yapılır.</p>
<input id="sn" placeholder="Ad Soyad" autocomplete="name" value="${esc(val("sn"))}">
<div id="sc-wrap"><input id="sc" placeholder="Çalıştığın şirketin adı (listeden seç)" value="${esc(val("sc"))}"></div>
<input id="su" placeholder="Kullanıcı adı (küçük harf, rakam, . _ -)" autocapitalize="none" autocorrect="off" autocomplete="username" value="${esc(val("su"))}">
<input id="sp1" type="password" placeholder="Parola (en az 8 karakter)" autocomplete="new-password">
<input id="sp2" type="password" placeholder="Parola (tekrar)" autocomplete="new-password" onkeydown="if(event.key==='Enter')doSignup()">
${consentBlock("signupView")}<div class="err" id="e">${esc(msg || "")}</div><button id="lb" onclick="doSignup()">Başvuru Oluştur</button><button class="sec" onclick="loginView()">‹ Girişe dön</button></div>`);
  loadCompanyList("sc");
}

async function doSignup() {
  const fn = val("sn").trim().replace(/\s+/g, " ");
  const cnRaw = val("sc").trim();
  const un = val("su").trim().toLowerCase(), p1 = val("sp1"), p2 = val("sp2");
  const err = document.getElementById("e"), btn = document.getElementById("lb");
  if (!fn || !cnRaw || !un || !p1) { err.textContent = "Tüm alanları doldurun."; return; }
  { const ce = consentOk(); if (ce) { err.textContent = ce; return; } }
  if (!/^[a-z0-9._-]{3,30}$/.test(un)) { err.textContent = "Kullanıcı adı 3-30 karakter olmalı; sadece küçük harf (a-z), rakam ve . _ - kullanın. Türkçe karakter ve boşluk olmaz."; return; }
  if (p1.length < 8) { err.textContent = "Parola en az 8 karakter olmalı."; return; }
  if (p1 !== p2) { err.textContent = "Parolalar aynı değil."; return; }
  if (!fbReady() || !navigator.onLine) { err.textContent = "Kayıt olmak için internet bağlantısı gerekir."; return; }
  if (!_companyDirCache.length) {
    try { _companyDirCache = await AVDB.listCompanyDirectory(); } catch (_) {}
  }
  const matchedCo = resolveSelectedCompany(cnRaw);
  if (!matchedCo) {
    err.textContent = "Seçilen şirket sistemde bulunamadı. Yeni şirket açılışı için Platform Yöneticisi ile iletişime geçin.";
    return;
  }
  btn.disabled = true; btn.textContent = "Kaydediliyor…"; err.textContent = "";
  try {
    const email = un + "@" + AERODOX.AUTH_DOMAIN;
    const user = await AVDB.signUp(email, p1, fn);
    S.user = user;
    await saveOfflineCredential(un, email, p1, user.id, null);
    try {
      await AVDB.createJoinRequest(user, matchedCo.id, matchedCo.name, fn, POLICY_VER());
    } catch (e2) {
      S.joinErr = errMsg(e2);
    }
    await bootWith(user);
  } catch (e) {
    err.textContent = errMsg(e);
  } finally {
    if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = "Başvuru Oluştur"; }
  }
}

function gateView(user, req, msg) {
  let body;
  const isGoogle = !!(user && user.googleLinked);
  const gEmail = (user && (user.googleEmail || user.email)) || "";
  const defaultName = (user && ((user.user_metadata && user.user_metadata.full_name) || user.displayName)) || "";
  if (req && req.status === "pending") {
    body = `<p style="text-align:center"><b>Başvurun alındı.</b></p><p class="mu" style="text-align:center">${esc(req.company || req.company_name)} şirketinin yöneticisi hesabını onayladığında giriş yapabileceksin. Onaydan sonra aşağıdaki Yenile düğmesine bas.</p><button onclick="bootWith(S.user)">Yenile</button>`;
  } else if (isGoogle) {
    body = `${gEmail ? `<p class="mu" style="text-align:center;margin:0 0 10px">Google hesabı: <b>${esc(gEmail)}</b></p>` : ""}
<div class="card" style="text-align:left">
  <b>🔗 Mevcut AviaDoX Hesabımı Bağla</b>
  <div class="mu" style="margin:6px 0 10px;font-size:13px">Zaten bir kullanıcı adı ve parolanız varsa aşağıdan giriş yaparak bu Google hesabını mevcut hesabınıza bağlayabilirsiniz.</div>
  <input id="gl-u" placeholder="Mevcut kullanıcı adı veya e-posta" autocapitalize="none" autocorrect="off" autocomplete="username">
  <input id="gl-p" type="password" placeholder="Mevcut parolanız" autocomplete="current-password" onkeydown="if(event.key==='Enter')gateLinkExisting()">
  <div class="err" id="gl-e"></div>
  <button type="button" id="gl-b" onclick="gateLinkExisting()">Mevcut Hesabımı Google ile Bağla</button>
</div>
<div class="card" style="text-align:left">
  <b>🏢 Mevcut Şirkete Katılım Başvurusu</b>
  <div class="mu" style="margin:6px 0 10px;font-size:13px">${req && req.status === "rejected" ? "Başvurun reddedildi. Şirket adını kontrol edip tekrar başvurabilirsin." : "AviaDoX hesabınız yoksa çalıştığınız şirketi seçip katılım başvurusu gönderebilirsiniz. Yeni şirket açılışı yalnızca Platform Yöneticisi tarafından yapılır."}</div>
  <input id="gfn" placeholder="Ad Soyad" autocomplete="name" value="${esc(defaultName)}">
  <input id="gc" placeholder="Mevcut şirket seç">
  <div class="err" id="e">${esc(msg || "")}</div>
  <button type="button" onclick="run(gateApply)">Mevcut Şirkete Başvur</button>
</div>`;
  } else {
    body = `<p class="mu" style="text-align:center">${req && req.status === "rejected" ? "Başvurun reddedildi. Şirket adını kontrol edip tekrar başvurabilirsin." : "Hesabın henüz bir şirkete bağlı değil. Çalıştığın şirketi seçip katılım başvurusu gönderebilirsin. Yeni şirket açılışı yalnızca Platform Yöneticisi tarafından yapılır."}</p>
<input id="gc" placeholder="Mevcut şirket seç"><div class="err" id="e">${esc(msg || "")}</div><button onclick="run(gateApply)">Mevcut Şirkete Başvur</button>`;
  }
  $(`<div class="wrap login"><div class="logo">${AERO(72)}</div><div class="wm"><span>Avia</span><b>DoX</b></div><div style="height:10px"></div>${body}<button class="sec" onclick="gateOut()">Çıkış</button></div>`);
  if (!req || req.status !== "pending") loadCompanyList("gc");
  hideSplash();
}
async function gateLinkExisting() {
  const err = document.getElementById("gl-e"), btn = document.getElementById("gl-b");
  const u = val("gl-u").trim(), p = val("gl-p");
  if (!u || !p) { if (err) err.textContent = "Kullanıcı adı ve parolayı girin."; return; }
  if (!fbReady() || !navigator.onLine) { if (err) err.textContent = "Bu işlem için internet bağlantısı gerekir."; return; }
  if (err) err.textContent = "";
  if (btn) { btn.disabled = true; btn.textContent = "Hesap doğrulanıyor ve bağlanıyor…"; }
  try {
    const res = await AVDB.linkExistingAccountToCurrentGoogle(u, p, AERODOX.AUTH_DOMAIN);
    try { localStorage.removeItem(OFFLINE_SIGNED_OUT_KEY); } catch (_) {}
    if (res && res.user && res.user.id) {
      await saveOfflineCredential(u, res.email || res.user.email, p, res.user.id, null);
    }
    await bootWith(res.user);
    if (res && res.linked) {
      toast("Google hesabınız mevcut hesabınıza bağlandı ✔");
    } else {
      toast("Mevcut hesabınıza giriş yapıldı. Google bağlantısını Ayarlar > Profil Ayarları bölümünden tamamlayabilirsiniz.", true);
    }
  } catch (e) {
    if (err) err.textContent = errMsg(e);
  } finally {
    if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = "Mevcut Hesabımı Google ile Bağla"; }
  }
}
async function gateApply() {
  if (!requireOnline()) return;
  const gfn = val("gfn").trim().replace(/\s+/g, " ");
  const fn = gfn || (S.user.user_metadata && S.user.user_metadata.full_name) || S.user.displayName || (S.user.email || "").split("@")[0];
  if (!fn) return gateView(S.user, null, "Ad Soyad girin.");
  const cn = val("gc").trim(); if (!cn) return gateView(S.user, null, "Şirket adını seçin.");
  if (!_companyDirCache.length) {
    try { _companyDirCache = await AVDB.listCompanyDirectory(); } catch (_) {}
  }
  const matched = resolveSelectedCompany(cn);
  if (!matched) return gateView(S.user, null, "Şirket bulunamadı. Şirketiniz henüz tanımlanmadıysa Platform Yöneticisi ile iletişime geçin.");
  await AVDB.createJoinRequest(S.user, matched.id, matched.name, fn, POLICY_VER());
  await bootWith(S.user);
}
async function gateOut() {
  if (typeof SLOT !== "undefined" && typeof SLOT.stop === "function") SLOT.stop();
  if (typeof AVERR !== "undefined" && typeof AVERR.stopAdminWatch === "function") AVERR.stopAdminWatch();
  if (typeof AVANN !== "undefined" && typeof AVANN.stopWatch === "function") AVANN.stopWatch();
  if (fbReady()) await AVDB.signOut().catch(() => {});
  resetSessionState();
  loginView();
}

async function tryOfflinePasswordLogin(u, p, errEl) {
  const res = await verifyOfflineCredential(u, p);
  if (res.status === "ok" && res.rec) {
    const snap = readOfflineSnapshot(res.rec.uid) || readOfflineSnapshot();
    if (snap && snap.user && snap.user.id === res.rec.uid) {
      bootFromSnapshot(snap, true);
      return true;
    }
    // Önbellek yoksa bile kimliği doğrulanmış kullanıcıya kendi DB'siyle Flight Log aç
    bootFromSnapshot({
      savedAt: res.rec.savedAt || Date.now(),
      user: { id: res.rec.uid, email: res.rec.email || u },
      profile: { id: res.rec.uid, full_name: res.rec.u || u, role: "staff" },
      co: res.rec.co || "offline",
      company: { id: res.rec.co || "offline", name: "AviaDoX (Çevrimdışı)" },
      allStaff: [], people: [], docs: [], balloons: [], logs: [], mlogs: [], bdocs: [], camoCos: [],
    }, true);
    return true;
  }
  if (res.status === "bad_password") {
    errEl.textContent = "Kullanıcı adı veya parola hatalı (çevrimdışı doğrulama).";
    return false;
  }
  errEl.textContent = "Bu hesap cihazda kayıtlı değil. Çevrimdışı giriş için önce internet varken bir kez giriş yapın (veya aşağıdan İnternetsiz Devam Et'e basın).";
  return false;
}

async function doLogin() {
  const u = val("u").trim(), p = val("p");
  const err = document.getElementById("e"), btn = document.getElementById("lb");
  if (!u || !p) { err.textContent = "Kullanıcı adı ve parolayı girin."; return; }
  err.textContent = "";
  if (!fbReady() || !navigator.onLine) {
    btn.disabled = true; btn.textContent = "Doğrulanıyor…";
    try {
      await tryOfflinePasswordLogin(u, p, err);
    } finally {
      if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = "Giriş Yap (Çevrimdışı)"; }
    }
    return;
  }
  btn.disabled = true; btn.textContent = "Giriş yapılıyor…";
  try {
    const email = u.includes("@")
      ? u
      : await AVDB.resolveLoginEmail(u.toLowerCase(), AERODOX.AUTH_DOMAIN);
    const user = await withTimeout(
      AVDB.signIn(email, p),
      15000,
      "İnternet bağlantısı zaman aşımına uğradı."
    );
    try { localStorage.removeItem(OFFLINE_SIGNED_OUT_KEY); } catch (_) {}
    await saveOfflineCredential(u, email, p, user.id, null);
    await bootWith(user);
  } catch (e) {
    const m = errMsg(e);
    if (/internet|ulaşılamıyor|zaman aşımı/i.test(m) && (!navigator.onLine || hasOfflineCredentialForInput(u))) {
      await tryOfflinePasswordLogin(u, p, err);
    } else {
      err.textContent = m;
    }
  } finally {
    if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = "Giriş Yap"; }
  }
}

async function bootWith(user, preferredTab) {
  if (!fbReady() || !navigator.onLine) {
    const snap = readOfflineSnapshot(user && user.id) || readOfflineSnapshot();
    if (snap) { bootFromSnapshot(snap, false); return; }
    enterOfflineMode();
    return;
  }
  $('<p class="ld">Veriler yükleniyor…</p>');
  try {
    await withTimeout(boot(user, preferredTab), 20000, "Sunucuya erişilemiyor (zaman aşımı).");
  } catch (e) {
    console.error(e);
    const m = errMsg(e);
    if (/internet|ulaşılamıyor|zaman aşımı|timeout/i.test(m)) {
      const snap = readOfflineSnapshot(user && user.id) || readOfflineSnapshot();
      if (snap) { bootFromSnapshot(snap, false); return; }
      offlineView(m, user);
      return;
    }
    if (fbReady()) await AVDB.signOut().catch(() => {});
    resetSessionState();
    loginView(m);
  }
}

function offlineView(msg, user) {
  window.__retryUser = user;
  $(`<div class="wrap login"><div class="logo">${AERO(80)}</div><p class="mu" style="text-align:center">${esc(msg)}</p><button onclick="bootWith(window.__retryUser)">Tekrar dene</button><button class="sec" onclick="enterOfflineMode()">🛰️ İnternetsiz Devam Et (Flight Log)</button></div>`);
  hideSplash();
}

function consentView(msg) {
  $(`<div class="wrap login"><div class="logo">${AERO(72)}</div><div class="wm"><span>Avia</span><b>DoX</b></div>
<h2 style="text-align:center">Gizlilik ve KVKK Onayı</h2>
<p class="mu" style="text-align:center">Devam etmeden önce Aydınlatma Metni'ni ve Gizlilik Politikası'nı okuduğunuzu onaylamanız ve açık rızalarınızı ayrı ayrı vermeniz gerekir. Uygulama hesap bilgilerinizi, personel evraklarınızı ve (yalnızca Flight Log'da Start ile Stop arasında) konumunuzu işler.</p>
${consentBlock("consentView")}
<div class="err" id="e">${esc(msg || "")}</div><button id="lb" onclick="doConsent()">Kabul ediyorum ve devam et</button><button class="sec" onclick="logout()">Kabul etmiyorum (çıkış)</button></div>`);
  hideSplash();
}

async function doConsent() {
  const err = document.getElementById("e"), btn = document.getElementById("lb");
  const ce = consentOk(); if (ce) { err.textContent = ce; return; }
  if (!requireOnline()) return;
  btn.disabled = true;
  try {
    await AVDB.updateOwnProfile(S.user.id, {
      consent_version: POLICY_VER(),
      explicit_version: POLICY_VER(),
      loc_consent: false,
    });
    await bootWith(S.user);
  } catch (e) {
    err.textContent = errMsg(e);
  } finally {
    if (btn && btn.isConnected) btn.disabled = false;
  }
}

/* ---------- Platform Süper Admin Paneli (Yalnızca Şirket & Yönetici Yönetimi) ---------- */
function saVerifyView(user, msg) {
  $(`<div class="wrap login"><div class="logo">${AERO(72)}</div><div class="wm"><span>Avia</span><b>DoX</b></div>
<h2 style="text-align:center">Platform Admin E-posta Doğrulaması</h2>
<p class="mu" style="text-align:center"><b>${esc(user.email)}</b> yetkili platform yöneticisi olarak tanındı; ancak Firestore güvenlik kuralları gereği e-posta adresinin doğrulanmış olması gerekir. Google ile giriş yaptığınızda doğrulama otomatik tamamlanır.</p>
<div class="err" id="e">${esc(msg || "")}</div>
<button type="button" class="btn-google" onclick="doGoogleLogin()">${GOOGLE_ICON}<span>Google ile Giriş Yap (Anında Doğrula)</span></button>
<button onclick="run(saSendVerify)">Doğrulama E-postası Gönder</button>
<button class="sec" onclick="run(saRecheckVerify)">↻ Doğruladım, Yeniden Kontrol Et</button>
<button class="sec" onclick="logout()">Çıkış</button></div>`);
  hideSplash();
}

async function saSendVerify() {
  await AVDB.sendVerificationEmail();
  toast("Doğrulama bağlantısı e-posta adresinize gönderildi.");
}

async function saRecheckVerify() {
  const u = await AVDB.reloadCurrentUser();
  if (u && u.emailVerified) {
    await bootWith(u);
  } else {
    toast("E-posta henüz doğrulanmamış görünüyor. Gelen kutunuzdaki bağlantıya tıklayın veya Google ile giriş yapın.", true);
  }
}

function suspendedView(co) {
  $(`<div class="wrap login"><div class="logo">${AERO(72)}</div><div class="wm"><span>Avia</span><b>DoX</b></div>
<div class="card" style="border-color:var(--er);text-align:center;margin-top:10px">
  <b style="font-size:17px;color:var(--er)">Şirket Lisansı Askıya Alındı</b>
  <p class="mu" style="margin:8px 0 0;line-height:1.5"><b>${esc(co.name)}</b> işletmesinin yıllık AviaDoX lisansı şu an pasif / askıda görünüyor. Erişimin yeniden açılması için lütfen Platform Yöneticisi ile iletişime geçin.</p>
</div>
<button class="sec" onclick="logout()">Çıkış Yap</button></div>`);
  hideSplash();
}

async function loadSuperAdminCompanies() {
  S.saLoading = true;
  S.saErr = "";
  try {
    S.saCompanies = await AVDB.listAllCompanies();
  } catch (e) {
    S.saErr = errMsg(e);
    S.saCompanies = S.saCompanies || [];
  } finally {
    S.saLoading = false;
  }
}

function saGeneratePassword() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$";
  let out = "";
  const arr = new Uint32Array(12);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 1e9);
  }
  for (let i = 0; i < arr.length; i++) out += chars[arr[i] % chars.length];
  const el = document.getElementById("sa-mgr-pass");
  if (el) { el.value = out; el.type = "text"; }
}

function saSuggestUsername(companyNameOrMgr) {
  const cur = document.getElementById("sa-mgr-user");
  if (!cur || cur.dataset.touched === "1") return;
  const trMap = { "ç": "c", "ğ": "g", "ı": "i", "i": "i", "ö": "o", "ş": "s", "ü": "u", "Ç": "c", "Ğ": "g", "İ": "i", "I": "i", "Ö": "o", "Ş": "s", "Ü": "u" };
  const slug = String(companyNameOrMgr || "")
    .replace(/[çğıiöşüÇĞİIÖŞÜ]/g, c => trMap[c] || c)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ".")
    .replace(/^\.+|\.+$/g, "")
    .slice(0, 24);
  if (slug.length >= 3) cur.value = slug;
}

async function saCreateCompany() {
  if (!fbReady() || !navigator.onLine) return toast("İnternet bağlantısı gerekir.", true);
  const companyName = val("sa-co-name").trim();
  const dailySlotLimit = val("sa-slots").trim();
  const annualPrice = val("sa-price").trim();
  const currency = val("sa-curr") || "TRY";
  const notes = val("sa-notes").trim();
  const managerName = val("sa-mgr-name").trim();
  const managerUsername = val("sa-mgr-user").trim().toLowerCase();
  const managerPassword = val("sa-mgr-pass");

  if (!companyName) return toast("Şirket adını girin.", true);
  if (!dailySlotLimit || Number(dailySlotLimit) < 1) return toast("Slot sayısını girin (en az 1).", true);
  if (annualPrice === "" || Number(annualPrice) < 0) return toast("Yıllık ücret tutarını girin.", true);
  if (!managerName) return toast("Şirket yöneticisinin ad soyad bilgisini girin.", true);
  if (!/^[a-z0-9._-]{3,30}$/.test(managerUsername)) return toast("Yönetici kullanıcı adı 3-30 karakter olmalı; yalnızca küçük harf (a-z), rakam ve . _ - kullanılabilir.", true);
  if (!managerPassword || managerPassword.length < 8) return toast("Yönetici parolası en az 8 karakter olmalıdır.", true);

  const btn = document.getElementById("sa-create-btn");
  if (btn) { btn.disabled = true; btn.textContent = "Oluşturuluyor…"; }
  try {
    const created = await AVDB.provisionCompanyAndManager({
      companyName,
      dailySlotLimit: Number(dailySlotLimit),
      annualPrice: Number(annualPrice),
      currency,
      notes,
      managerName,
      managerUsername,
      managerPassword,
      authDomain: AERODOX.AUTH_DOMAIN,
      policyVer: POLICY_VER(),
    });
    S.saCreated = created;
    await loadSuperAdminCompanies();
    superAdminView();
    toast(`${created.companyName} ve yönetici hesabı oluşturuldu ✔`);
    window.scrollTo({ top: 0, behavior: "smooth" });
  } catch (e) {
    toast(errMsg(e), true);
  } finally {
    if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = "🏢 Şirketi ve Yöneticiyi Oluştur"; }
  }
}

async function saCopyCreds() {
  const c = S.saCreated;
  if (!c) return;
  const lines = [
    c.mode === "updated" ? `AviaDoX Güncel Şirket Yönetici Giriş Bilgileri` : `AviaDoX Şirket Yönetici Giriş Bilgileri`,
    `Şirket: ${c.companyName}`,
    `Yönetici: ${c.managerName}`,
    `Kullanıcı Adı: ${c.managerUsername}`,
    c.passwordChanged ? `Parola: ${c.managerPassword}` : `Parola: (Mevcut parola korundu)`,
  ];
  if (c.dailySlotLimit != null) lines.push(`Slot Sayısı: ${c.dailySlotLimit}`);
  if (c.annualPrice != null) lines.push(`Yıllık Lisans Tutarı: ${fmtMoney(c.annualPrice, c.currency || "TRY")} / yıl`);
  try {
    await navigator.clipboard.writeText(lines.join("\n"));
    toast("Yönetici giriş bilgileri panoya kopyalandı ✔");
  } catch (_) {
    toast("Kopyalama desteklenmedi; bilgileri ekrandan seçip kopyalayabilirsiniz.", true);
  }
}

function saOpenEdit(coId) {
  const co = (S.saCompanies || []).find(x => x.id === coId);
  if (!co) return;
  S.saCredEdit = null;
  S.saEditing = {
    id: co.id,
    name: co.name || "",
    daily_slot_limit: co.daily_slot_limit != null ? co.daily_slot_limit : 1,
    annual_price: co.annual_price != null ? co.annual_price : 0,
    currency: co.currency || "TRY",
    status: co.status === "suspended" ? "suspended" : "active",
    manager_name: co.manager_name || "",
    notes: co.notes || "",
  };
  superAdminView();
}

function saCloseEdit() {
  S.saEditing = null;
  superAdminView();
}

async function saOpenCredEdit(coId) {
  const co = (S.saCompanies || []).find(x => x.id === coId);
  if (!co) return;
  S.saEditing = null;
  let mgrName = co.manager_name || "";
  let mgrUser = co.manager_username || "";
  if ((!mgrUser || !co.manager_uid) && fbReady() && navigator.onLine) {
    try {
      const p = await AVDB.getCompanyManagerInfo(co.id, co.manager_uid || "");
      if (p) {
        if (!mgrName && p.full_name) mgrName = p.full_name;
        if (!mgrUser) mgrUser = p.username || (p.email && p.email.includes("@") ? p.email.split("@")[0] : "");
      }
    } catch (_) {}
  }
  S.saCredEdit = {
    id: co.id,
    companyName: co.name || "",
    managerName: mgrName,
    oldUsername: mgrUser,
    err: "",
    saving: false,
  };
  superAdminView();
}

function saCloseCredEdit() {
  S.saCredEdit = null;
  superAdminView();
}

function saGenCredPassword() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$";
  let out = "";
  const arr = new Uint32Array(12);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 1e9);
  }
  for (let i = 0; i < arr.length; i++) out += chars[arr[i] % chars.length];
  const el = document.getElementById("sa-cr-pass");
  if (el) { el.value = out; el.type = "text"; }
}

async function saSaveCredEdit() {
  if (!S.saCredEdit) return;
  if (!fbReady() || !navigator.onLine) return toast("İnternet bağlantısı gerekir.", true);
  const coId = S.saCredEdit.id;
  const managerName = val("sa-cr-name").trim();
  const newUsername = val("sa-cr-user").trim().toLowerCase();
  const newPassword = val("sa-cr-pass");
  const errEl = document.getElementById("sa-cr-err");
  const btn = document.getElementById("sa-cr-save");

  const setErr = (m) => { if (errEl) errEl.textContent = m || ""; };
  setErr("");
  if (!/^[a-z0-9._-]{3,30}$/.test(newUsername)) {
    return setErr("Kullanıcı adı 3-30 karakter olmalı; yalnızca küçük harf (a-z), rakam ve . _ - kullanılabilir.");
  }
  if (newPassword && newPassword.length < 8) {
    return setErr("Yeni parola en az 8 karakter olmalıdır.");
  }
  if (newUsername === String(S.saCredEdit.oldUsername || "").trim().toLowerCase() && !newPassword) {
    return setErr("Değişiklik yapmak için kullanıcı adını değiştirin veya yeni bir parola girin.");
  }

  if (btn) { btn.disabled = true; btn.textContent = "Güncelleniyor…"; }
  try {
    const res = await AVDB.updateCompanyManagerCredentials({
      companyId: coId,
      managerName,
      newUsername,
      newPassword,
      authDomain: AERODOX.AUTH_DOMAIN,
      policyVer: POLICY_VER(),
    });
    S.saCredEdit = null;
    S.saCreated = res;
    await loadSuperAdminCompanies();
    superAdminView();
    toast(
      res.passwordChanged && res.usernameChanged
        ? "Yönetici kullanıcı adı ve şifresi güncellendi, eski erişim kapatıldı ✔"
        : res.passwordChanged
          ? "Yönetici şifresi güncellendi, eski şifre iptal edildi ✔"
          : "Yönetici kullanıcı adı güncellendi, eski kullanıcı adı kapatıldı ✔"
    );
    window.scrollTo({ top: 0, behavior: "smooth" });
  } catch (e) {
    setErr(errMsg(e));
  } finally {
    if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = "Kaydet ve Eski Erişimi Kapat"; }
  }
}

async function saSaveEdit() {
  if (!S.saEditing) return;
  const id = S.saEditing.id;
  const patch = {
    name: val("sa-ed-name").trim(),
    daily_slot_limit: Number(val("sa-ed-slots")),
    annual_price: Number(val("sa-ed-price")),
    currency: val("sa-ed-curr") || "TRY",
    status: val("sa-ed-status") === "suspended" ? "suspended" : "active",
    manager_name: val("sa-ed-mgr").trim(),
    notes: val("sa-ed-notes").trim(),
  };
  await AVDB.updateCompanySubscription(id, patch);
  S.saEditing = null;
  await loadSuperAdminCompanies();
  superAdminView();
  toast("Şirket lisans bilgileri güncellendi ✔");
}

async function saToggleStatus(coId) {
  const co = (S.saCompanies || []).find(x => x.id === coId);
  if (!co) return;
  const nextStatus = co.status === "suspended" ? "active" : "suspended";
  const ok = await appConfirm(
    nextStatus === "suspended"
      ? `"${co.name}" şirketinin erişimi askıya alınsın mı? Şirket kullanıcıları yeniden aktif edilene kadar giriş yapamaz.`
      : `"${co.name}" şirketi yeniden aktif edilsin mi?`,
    {
      title: nextStatus === "suspended" ? "Şirketi Askıya Al" : "Şirketi Aktif Et",
      confirmLabel: nextStatus === "suspended" ? "Askıya Al" : "Aktif Et",
      danger: nextStatus === "suspended",
    }
  );
  if (!ok) return;
  await AVDB.updateCompanySubscription(coId, { status: nextStatus });
  await loadSuperAdminCompanies();
  superAdminView();
  toast(nextStatus === "suspended" ? "Şirket askıya alındı" : "Şirket yeniden aktif edildi ✔");
}

const EM_SOURCE_LBL = {
  js_crash: "JS Çökme",
  firestore: "Firestore",
  api_slot: "API / Slot",
  user_report: "Kullanıcı Raporu",
};
const EM_SEV_LBL = {
  critical: "Kritik",
  error: "Hata",
  warning: "Uyarı",
  info: "Bilgi",
};
const EM_STATUS_LBL = {
  open: "Açık",
  investigating: "İnceleniyor",
  resolved: "Çözüldü",
  ignored: "Yoksayıldı",
};

function saStartErrorWatch() {
  if (!S.isSuperAdmin || !S.user || !S.user.id || typeof AVERR === "undefined") return;
  S.saErrLoading = !S.saErrLoaded;
  AVERR.startAdminWatch({
    uid: S.user.id,
    onRows: (rows) => {
      S.saErrLogs = rows || [];
      S.saErrLoaded = true;
      S.saErrLoading = false;
      if (S.saTab === "errors") {
        AVERR.markAdminSeen(S.user.id, S.saErrLogs);
      }
      if (S.saErrInspect) {
        const fresh = S.saErrLogs.find(x => x.id === S.saErrInspect.id);
        if (!fresh) S.saErrInspect = null;
      }
      if (S.isSuperAdmin && !S.demo) superAdminView();
    },
    onNewAlert: (row) => {
      S.saLiveAlert = row;
      if (S.isSuperAdmin && !S.demo) {
        superAdminView();
        const isRep = row.source === "user_report";
        toast(`${isRep ? "Yeni sorun bildirimi" : "Kritik hata"}: ${row.title || row.message}`, !isRep);
      }
    },
  });
}

async function saLoadErrorLogs() {
  if (!S.isSuperAdmin || !fbReady()) return;
  S.saErrLoading = true;
  try {
    S.saErrLogs = await AVDB.listErrorLogs(250);
    S.saErrLoaded = true;
    S.saErr = "";
    if (S.saTab === "errors" && S.user && typeof AVERR !== "undefined") {
      AVERR.markAdminSeen(S.user.id, S.saErrLogs);
    }
  } catch (e) {
    S.saErr = errMsg(e);
  } finally {
    S.saErrLoading = false;
  }
}

function saStartAnnWatch() {
  if (!S.isSuperAdmin || typeof AVANN === "undefined") return;
  AVANN.startPlatformWatch(
    (rows) => {
      S.saAnnouncements = rows || [];
      if (!S.isSuperAdmin || S.demo) return;
      if (S.saTab === "announcements") {
        superAdminView();
      } else {
        const el = document.getElementById("sa-ann-tab-cnt");
        if (el) el.textContent = String(S.saAnnouncements.filter(a => AVANN.isActiveAndValid(a)).length);
      }
    },
    () => {
      if (S.isSuperAdmin && !S.demo && S.saTab === "announcements") superAdminView();
    }
  );
}

function saRefreshAnnCoPicker() {
  if (typeof AVANN === "undefined") return;
  const q = AVANN.getPlatCoQuery().trim().toLocaleLowerCase("tr");
  const filtered = (S.saCompanies || []).filter(c => !q || String(c.name || "").toLocaleLowerCase("tr").includes(q));
  const host = document.getElementById("sa-ann-co-checks");
  if (host) host.innerHTML = AVANN.renderPlatformCoCheckboxes(filtered);
  saRefreshAnnCoCount();
}

function saRefreshAnnCoCount() {
  if (typeof AVANN === "undefined") return;
  const sel = AVANN.getPlatTargetSelection();
  const cnt = document.getElementById("sa-ann-co-cnt");
  if (cnt) cnt.textContent = String(sel.selectedIds.length);
}

async function saPublishAnnouncement() {
  if (!S.isSuperAdmin || !fbReady() || typeof AVANN === "undefined") return;
  const title = val("sa-ann-title").trim();
  const body = val("sa-ann-body").trim();
  const category = val("sa-ann-cat") || "announcement";
  const expires_at = val("sa-ann-exp") || "";
  const sel = AVANN.getPlatTargetSelection();
  if (!title) return toast("Duyuru başlığı girin.", true);
  if (!body) return toast("Duyuru metnini girin.", true);
  if (!sel.targetAll && !sel.selectedIds.length) {
    return toast("En az bir hedef şirket seçin veya 'Tüm Şirketler' seçeneğini kullanın.", true);
  }
  const btn = document.getElementById("sa-ann-send");
  if (btn) { btn.disabled = true; btn.textContent = "Yayınlanıyor…"; }
  try {
    const files = AVANN.getPendingFiles("platform");
    const created = await AVDB.createAnnouncement({
      scope: "platform",
      company_id: "",
      target_all_companies: sel.targetAll,
      target_company_ids: sel.targetAll ? [] : sel.selectedIds,
      target_group: "managers",
      category,
      title,
      body,
      expires_at,
      created_by: S.user.id,
      created_by_name: "AviaDoX Platform Yönetimi",
      files,
    });
    AVANN.clearPendingFiles("platform");
    AVANN.dispatchRemotePush(created).catch(() => {});
    superAdminView();
    toast("Platform duyurusu yayınlandı ve şirket yetkililerine bildirildi ✔");
  } finally {
    if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = "📢 Duyuruyu Yayınla ve Bildir"; }
  }
}

async function saToggleAnnouncement(id, active) {
  if (!S.isSuperAdmin || !id) return;
  await AVDB.updateAnnouncement(id, { active: !!active });
  toast(active ? "Duyuru yeniden yayına alındı ✔" : "Duyuru yayından kaldırıldı");
}

async function saDeleteAnnouncement(id) {
  if (!S.isSuperAdmin || !id) return;
  const ann = (S.saAnnouncements || []).find(a => a.id === id);
  const ok = await appConfirm("Bu platform duyurusu ve ekli dosyaları kalıcı olarak silinsin mi?", {
    title: "Duyuruyu Sil",
    confirmLabel: "Kalıcı Sil",
    danger: true,
  });
  if (!ok) return;
  const fids = ann && Array.isArray(ann.attachments) ? ann.attachments.map(x => x.id).filter(Boolean) : [];
  const rids = typeof AVANN !== "undefined" && typeof AVANN.getReadDocIdsForAnnouncement === "function"
    ? AVANN.getReadDocIdsForAnnouncement(id)
    : [];
  await AVDB.deleteAnnouncement(id, fids, rids);
  toast("Duyuru silindi");
}

function saSetTab(tab) {
  S.saTab = (tab === "errors" || tab === "announcements") ? tab : "companies";
  if (S.saTab === "errors" && S.user && typeof AVERR !== "undefined") {
    AVERR.markAdminSeen(S.user.id, S.saErrLogs);
    if (!S.saErrLoaded) saLoadErrorLogs().then(() => { if (S.isSuperAdmin && !S.demo) superAdminView(); });
  }
  superAdminView();
}

async function saToggleErrNotif() {
  if (!S.isSuperAdmin || !S.user || typeof AVERR === "undefined") return;
  try {
    const res = await AVERR.toggleAdminNotif(S.user.id);
    superAdminView();
    if (res && res.message) toast(res.message);
  } catch (e) {
    toast(errMsg(e), true);
  }
}

function saOpenErrInspect(id) {
  const row = (S.saErrLogs || []).find(x => x.id === id);
  if (!row) return;
  S.saTab = "errors";
  S.saLiveAlert = null;
  S.saErrInspect = {
    id: row.id,
    status: row.status || "open",
    admin_note: row.admin_note || "",
  };
  if (S.user && typeof AVERR !== "undefined") AVERR.markAdminSeen(S.user.id, S.saErrLogs);
  superAdminView();
}

function saCloseErrInspect() {
  S.saErrInspect = null;
  superAdminView();
}

async function saSaveErrTriage() {
  if (!S.saErrInspect || !S.isSuperAdmin) return;
  const id = S.saErrInspect.id;
  const status = val("em-tr-status") || "open";
  const admin_note = val("em-tr-note");
  await AVDB.updateErrorLog(id, { status, admin_note });
  const target = (S.saErrLogs || []).find(x => x.id === id);
  if (target) {
    target.status = status;
    target.admin_note = admin_note;
    if (status === "resolved") target.resolved_at = new Date().toISOString();
    else target.resolved_at = "";
  }
  S.saErrInspect = null;
  superAdminView();
  toast("Hata kaydı güncellendi ✔");
}

async function saDeleteErrLog(id) {
  if (!S.isSuperAdmin || !id) return;
  const ok = await appConfirm("Bu hata/rapor kaydı kalıcı olarak silinsin mi?", {
    title: "Kaydı Sil",
    confirmLabel: "Sil",
    danger: true,
  });
  if (!ok) return;
  await AVDB.deleteErrorLog(id);
  S.saErrLogs = (S.saErrLogs || []).filter(x => x.id !== id);
  if (S.saErrInspect && S.saErrInspect.id === id) S.saErrInspect = null;
  superAdminView();
  toast("Kayıt silindi");
}

async function saClearResolvedErrs() {
  if (!S.isSuperAdmin) return;
  const resolved = (S.saErrLogs || []).filter(x => x.status === "resolved" || x.status === "ignored");
  if (!resolved.length) return toast("Temizlenecek çözülmüş veya yoksayılmış kayıt yok.");
  const ok = await appConfirm(`${resolved.length} adet çözülmüş / yoksayılmış kayıt kalıcı olarak silinsin mi?`, {
    title: "Çözülenleri Temizle",
    confirmLabel: "Kalıcı Sil",
    danger: true,
  });
  if (!ok) return;
  const n = await AVDB.deleteErrorLogsBatch(resolved.map(x => x.id));
  const rmSet = new Set(resolved.map(x => x.id));
  S.saErrLogs = (S.saErrLogs || []).filter(x => !rmSet.has(x.id));
  superAdminView();
  toast(`${n} kayıt temizlendi ✔`);
}

function saGetFilteredErrLogs() {
  const list = S.saErrLogs || [];
  const q = String(S.saErrSearch || "").trim().toLocaleLowerCase("tr");
  return list.filter(r => {
    if (S.saErrStatus !== "all" && (r.status || "open") !== S.saErrStatus) return false;
    if (S.saErrSource !== "all" && r.source !== S.saErrSource) return false;
    if (S.saErrSeverity !== "all" && r.severity !== S.saErrSeverity) return false;
    if (!q) return true;
    const hay = `${r.title || ""} ${r.message || ""} ${r.category || ""} ${r.company_name || ""} ${r.user_name || ""} ${r.route_tab || ""} ${r.stack || ""} ${r.admin_note || ""}`.toLocaleLowerCase("tr");
    return hay.includes(q);
  });
}

function saExportErrs(fmt) {
  if (typeof AVERR === "undefined") return;
  const rows = saGetFilteredErrLogs();
  if (!rows.length) return toast("Dışa aktarılacak kayıt bulunamadı.", true);
  if (fmt === "json") AVERR.exportJson(rows);
  else AVERR.exportCsv(rows);
  toast(`${rows.length} kayıt ${fmt.toUpperCase()} olarak indirildi ✔`);
}

async function saCopyStack(id) {
  const row = (S.saErrLogs || []).find(x => x.id === id);
  if (!row) return;
  const txt = `${row.title || ""}\n${row.message || ""}\n\n${row.stack || ""}`.trim();
  try {
    await navigator.clipboard.writeText(txt);
    toast("Hata detayı panoya kopyalandı ✔");
  } catch (_) {
    toast("Kopyalama başarısız — metni elle seçebilirsiniz.", true);
  }
}

function saBuildErrRowsHtml(filtered, totalCount) {
  if (S.saErrLoading && !S.saErrLoaded) {
    return `<div class="card mu" style="text-align:center;padding:28px 16px">Hata günlükleri yükleniyor…</div>`;
  }
  if (!filtered.length) {
    return `<div class="card mu" style="text-align:center;padding:28px 16px">${totalCount ? "Seçili filtrelere uyan kayıt bulunamadı." : "Henüz kaydedilmiş sistem hatası veya kullanıcı sorun bildirimi yok."}</div>`;
  }
  const lastSeen = (S.user && typeof AVERR !== "undefined")
    ? Number(localStorage.getItem("aviadox-sa-errseen-" + S.user.id) || 0) || 0
    : 0;
  return `<div class="em-list">${filtered.map(r => {
    const tIso = r.occurred_at || r.created_at || "";
    const tMs = Date.parse(tIso) || 0;
    const unread = (r.status === "open" || r.status === "investigating") && tMs > lastSeen;
    const sevCls = `em-sev-${esc(r.severity || "error")}`;
    const stCls = `em-st-${esc(r.status || "open")}`;
    const who = [r.company_name, r.user_name].filter(Boolean).join(" · ") || "Bilinmeyen kaynak";
    return `<button type="button" class="em-row${unread ? " is-unread" : ""}" onclick="saOpenErrInspect('${jsEsc(r.id)}')">
      <div class="em-row-top">
        <div class="em-row-title">${esc(r.title || "Hata Kaydı")}</div>
        <div class="em-row-time">${esc(fmtDateTimeTR(tIso))}</div>
      </div>
      <div class="em-row-msg">${esc(r.message || "")}</div>
      <div class="em-row-meta">
        <span class="${stCls}">${esc(EM_STATUS_LBL[r.status] || "Açık")}</span>
        <span class="em-sep">·</span>
        <span class="${sevCls}">${esc(EM_SEV_LBL[r.severity] || "Hata")}</span>
        <span class="em-sep">·</span>
        <span>${esc(EM_SOURCE_LBL[r.source] || r.source || "Sistem")}</span>
        ${r.category ? `<span class="em-sep">·</span><span>${esc(r.category)}</span>` : ""}
        <span class="em-sep">·</span>
        <span>${esc(who)}</span>
        ${r.platform ? `<span class="em-sep">·</span><span>${esc(r.platform)}</span>` : ""}
        ${r.admin_note ? `<span class="em-sep">·</span><span>Not eklendi</span>` : ""}
      </div>
    </button>`;
  }).join("")}</div>`;
}

function saUpdateErrList() {
  const all = S.saErrLogs || [];
  const filtered = saGetFilteredErrLogs();
  const cnt = document.getElementById("em-count");
  if (cnt) cnt.textContent = `(${filtered.length}/${all.length})`;
  const host = document.getElementById("em-list-host");
  if (host) host.innerHTML = saBuildErrRowsHtml(filtered, all.length);
}

function saBuildErrorMonitoringHtml() {
  const all = S.saErrLogs || [];
  const openList = all.filter(r => (r.status || "open") === "open" || r.status === "investigating");
  const resolvedList = all.filter(r => r.status === "resolved");
  const reportsOpen = all.filter(r => r.source === "user_report" && (r.status || "open") !== "resolved" && r.status !== "ignored");
  const critList = all.filter(r => r.severity === "critical" || r.source === "js_crash");
  const dayAgo = Date.now() - 86400000;
  const crit24 = critList.filter(r => (Date.parse(r.occurred_at || r.created_at || "") || 0) >= dayAgo).length;
  const resPct = all.length ? Math.round((resolvedList.length / all.length) * 100) : 0;
  const filtered = saGetFilteredErrLogs();

  const statusCounts = {
    all: all.length,
    open: all.filter(r => (r.status || "open") === "open").length,
    investigating: all.filter(r => r.status === "investigating").length,
    resolved: resolvedList.length,
    ignored: all.filter(r => r.status === "ignored").length,
  };

  const stBtn = (k, lbl) => `<button type="button" class="${S.saErrStatus === k ? "on" : ""}" onclick="S.saErrStatus='${k}';superAdminView()">${lbl} (${statusCounts[k]})</button>`;

  return `<section class="sa-kpis">
      <div class="sa-kpi"><div class="sa-kpi-lbl">Açık Hata</div><div class="sa-kpi-val" style="color:${openList.length ? "var(--er)" : "var(--tx)"}">${openList.length}</div><div class="sa-kpi-sub">${all.length} toplam kayıt</div></div>
      <div class="sa-kpi"><div class="sa-kpi-lbl">Kritik / Çökme</div><div class="sa-kpi-val" style="color:${crit24 ? "var(--er)" : "var(--tx)"}">${critList.length}</div><div class="sa-kpi-sub">son 24 saatte ${crit24}</div></div>
      <div class="sa-kpi"><div class="sa-kpi-lbl">Kullanıcı Raporu</div><div class="sa-kpi-val" style="color:${reportsOpen.length ? "var(--pr)" : "var(--tx)"}">${reportsOpen.length}</div><div class="sa-kpi-sub">bekleyen sorun bildirimi</div></div>
      <div class="sa-kpi"><div class="sa-kpi-lbl">Çözülen</div><div class="sa-kpi-val" style="color:var(--ok)">${resolvedList.length}</div><div class="sa-kpi-sub">%${resPct} çözüm oranı</div></div>
    </section>
    <div class="em-controls">
      <div class="em-seg-row">
        <div class="em-segs" role="tablist" aria-label="Hata durumu filtresi">
          ${stBtn("all", "Tümü")}
          ${stBtn("open", "Açık")}
          ${stBtn("investigating", "İnceleniyor")}
          ${stBtn("resolved", "Çözüldü")}
          ${stBtn("ignored", "Yoksayıldı")}
        </div>
        <div class="em-export-acts">
          <button type="button" class="sec" onclick="saExportErrs('csv')">CSV İndir</button>
          <button type="button" class="sec" onclick="saExportErrs('json')">JSON İndir</button>
          <button type="button" class="sec" onclick="run(saClearResolvedErrs)">Çözülenleri Temizle</button>
        </div>
      </div>
      <div class="em-filter-row">
        <input id="em-q" placeholder="Mesaj, başlık, kullanıcı, şirket veya stack ara…" value="${esc(S.saErrSearch)}" oninput="S.saErrSearch=this.value;saUpdateErrList()">
        <select aria-label="Kaynak filtresi" onchange="S.saErrSource=this.value;saUpdateErrList()">
          <option value="all"${S.saErrSource === "all" ? " selected" : ""}>Tüm Kaynaklar</option>
          <option value="user_report"${S.saErrSource === "user_report" ? " selected" : ""}>Kullanıcı Raporu</option>
          <option value="js_crash"${S.saErrSource === "js_crash" ? " selected" : ""}>JS Çökme</option>
          <option value="firestore"${S.saErrSource === "firestore" ? " selected" : ""}>Firestore</option>
          <option value="api_slot"${S.saErrSource === "api_slot" ? " selected" : ""}>API / Slot</option>
        </select>
        <select aria-label="Önem filtresi" onchange="S.saErrSeverity=this.value;saUpdateErrList()">
          <option value="all"${S.saErrSeverity === "all" ? " selected" : ""}>Tüm Önemler</option>
          <option value="critical"${S.saErrSeverity === "critical" ? " selected" : ""}>Kritik</option>
          <option value="error"${S.saErrSeverity === "error" ? " selected" : ""}>Hata</option>
          <option value="warning"${S.saErrSeverity === "warning" ? " selected" : ""}>Uyarı</option>
          <option value="info"${S.saErrSeverity === "info" ? " selected" : ""}>Bilgi</option>
        </select>
      </div>
    </div>
    <div class="sa-card-head" style="margin-bottom:8px">
      <b style="font-size:16px">Hata ve Rapor Kayıtları <span id="em-count" class="mu" style="font-weight:600;font-variant-numeric:tabular-nums">(${filtered.length}/${all.length})</span></b>
    </div>
    <div id="em-list-host">${saBuildErrRowsHtml(filtered, all.length)}</div>`;
}

function saBuildErrInspectModal() {
  if (!S.saErrInspect) return "";
  const r = (S.saErrLogs || []).find(x => x.id === S.saErrInspect.id);
  if (!r) return "";
  const st = r.status || "open";
  return `<div class="ex-modal-bd" onclick="if(event.target===this)saCloseErrInspect()">
    <div class="card ex-modal em-modal" role="dialog" aria-modal="true" aria-label="Hata Kaydı Detayı">
      <div class="row" style="margin-bottom:6px">
        <b style="font-size:17px">${esc(r.title || "Hata Detayı")}</b>
        <button type="button" class="sec" style="width:auto;margin:0;padding:4px 10px" onclick="saCloseErrInspect()">✕</button>
      </div>
      <div class="em-detail-grid">
        <div><span>Kaynak</span><b>${esc(EM_SOURCE_LBL[r.source] || r.source || "—")}</b></div>
        <div><span>Önem</span><b class="em-sev-${esc(r.severity || "error")}">${esc(EM_SEV_LBL[r.severity] || "Hata")}</b></div>
        <div><span>Kategori</span><b>${esc(r.category || "—")}</b></div>
        <div><span>Zaman</span><b>${esc(fmtDateTimeTR(r.occurred_at || r.created_at))}</b></div>
        <div><span>Şirket</span><b>${esc(r.company_name || "—")}</b></div>
        <div><span>Kullanıcı / Rol</span><b>${esc(r.user_name || r.user_id || "—")}${r.user_role ? ` (${esc(r.user_role)})` : ""}</b></div>
        <div><span>Sekme</span><b>${esc(r.route_tab || "—")}</b></div>
        <div><span>Platform / Sürüm</span><b>${esc(r.platform || "web")} · v${esc(r.app_version || "1.2.0")}</b></div>
      </div>
      ${r.device_info ? `<div class="mu" style="font-size:12px;margin-bottom:10px;word-break:break-word">Cihaz: ${esc(r.device_info)}</div>` : ""}
      <div class="mu" style="font-size:12px;font-weight:600;margin-bottom:4px">Açıklama / Hata Mesajı</div>
      <div class="em-msg-box">${esc(r.message || "—")}</div>
      ${r.stack ? `<div class="row" style="margin-bottom:4px"><span class="mu" style="font-size:12px;font-weight:600">Stack Trace / Teknik Bağlam</span><button type="button" class="sec" style="width:auto;margin:0;padding:4px 10px;font-size:12px" onclick="saCopyStack('${jsEsc(r.id)}')">Kopyala</button></div><pre class="em-stack">${esc(r.stack)}</pre>` : ""}
      <div class="sa-form-grid" style="margin-top:6px">
        <div>
          <label class="mu" for="em-tr-status">Durum</label>
          <select id="em-tr-status">
            <option value="open"${st === "open" ? " selected" : ""}>Açık</option>
            <option value="investigating"${st === "investigating" ? " selected" : ""}>İnceleniyor</option>
            <option value="resolved"${st === "resolved" ? " selected" : ""}>Çözüldü</option>
            <option value="ignored"${st === "ignored" ? " selected" : ""}>Yoksayıldı</option>
          </select>
        </div>
        <div>
          <label class="mu">Çözüm Tarihi</label>
          <input disabled value="${esc(r.resolved_at ? fmtDateTimeTR(r.resolved_at) : "Henüz çözülmedi")}">
        </div>
      </div>
      <label class="mu" for="em-tr-note">Admin Notu</label>
      <textarea id="em-tr-note" rows="3" placeholder="İnceleme veya çözüm notu yazın…">${esc(r.admin_note || "")}</textarea>
      <div class="ex-modal-acts" style="margin-top:6px;justify-content:space-between">
        <button type="button" class="sec" style="color:var(--er);border-color:var(--er)" onclick="run(()=>saDeleteErrLog('${jsEsc(r.id)}'))">Kaydı Sil</button>
        <div style="display:flex;gap:8px">
          <button type="button" class="sec" onclick="saCloseErrInspect()">Kapat</button>
          <button type="button" onclick="run(saSaveErrTriage)">Kaydet</button>
        </div>
      </div>
    </div>
  </div>`;
}

async function saRefresh() {
  if (S.saTab === "errors") {
    await saLoadErrorLogs();
    superAdminView();
    toast("Hata kayıtları yenilendi");
    return;
  }
  await loadSuperAdminCompanies();
  superAdminView();
  toast(S.saTab === "announcements" ? "Duyurular ve şirket listesi yenilendi" : "Şirket listesi yenilendi");
}

function saGetFilteredCompanies() {
  const list = S.saCompanies || [];
  const q = String(S.saSearch || "").trim().toLocaleLowerCase("tr");
  return list.filter(c => {
    if (S.saFilter === "active" && c.status === "suspended") return false;
    if (S.saFilter === "suspended" && c.status !== "suspended") return false;
    if (!q) return true;
    const hay = `${c.name || ""} ${c.manager_name || ""} ${c.manager_username || ""} ${c.notes || ""}`.toLocaleLowerCase("tr");
    return hay.includes(q);
  });
}

function saBuildCompanyRows(filtered, totalCount) {
  if (!filtered.length) {
    return `<div class="card mu" style="text-align:center;padding:28px 16px">${totalCount ? "Aramanıza uygun şirket bulunamadı." : "Henüz eklenmiş şirket yok. Sol taraftaki formdan ilk şirketi ve yöneticisini ekleyebilirsiniz."}</div>`;
  }
  return filtered.map(c => {
    const susp = c.status === "suspended";
    const slots = c.daily_slot_limit != null ? `${c.daily_slot_limit}` : "Tanımlanmadı";
    const price = c.annual_price != null ? `${fmtMoney(c.annual_price, c.currency || "TRY")} / yıl` : "Tanımlanmadı";
    const mgrName = c.manager_name || "—";
    const mgrUser = c.manager_username ? `@${c.manager_username}` : "";
    const added = fmtDateTimeTR(c.created_at);
    return `<div class="sa-co-item${susp ? " is-susp" : ""}">
      <div class="sa-co-top">
        <div>
          <div class="sa-co-name">🏢 ${esc(c.name || "(adsız)")}</div>
          <div class="mu" style="margin-top:2px">Eklenme: ${esc(added)}</div>
        </div>
        <span class="badge ${susp ? "er" : "ok"}">${susp ? "Askıda" : "Aktif"}</span>
      </div>
      <div class="sa-co-meta">
        <div class="sa-meta-cell"><span>Şirket Yöneticisi</span><b>${esc(mgrName)}${mgrUser ? ` <span class="mu" style="font-weight:500">${esc(mgrUser)}</span>` : ""}</b></div>
        <div class="sa-meta-cell"><span>Slot Sayısı</span><b>${esc(slots)}</b></div>
        <div class="sa-meta-cell"><span>Yıllık Ücretlendirme</span><b>${esc(price)}</b></div>
      </div>
      ${c.notes ? `<div class="mu" style="margin-top:8px;font-size:13px">📝 ${esc(c.notes)}</div>` : ""}
      <div class="sa-co-acts">
        <button type="button" class="sec" onclick="run(()=>saOpenCredEdit('${jsEsc(c.id)}'))">🔑 Kullanıcı Adı / Şifre</button>
        <button type="button" class="sec" onclick="saOpenEdit('${jsEsc(c.id)}')">✏️ Slot &amp; Ücret Düzenle</button>
        <button type="button" class="sec" style="color:${susp ? "var(--ok)" : "var(--er)"};border-color:${susp ? "var(--ok)" : "var(--er)"}" onclick="run(()=>saToggleStatus('${jsEsc(c.id)}'))">${susp ? "▶ Aktif Et" : "⏸ Askıya Al"}</button>
      </div>
    </div>`;
  }).join("");
}

function saUpdateCompanyList() {
  const list = S.saCompanies || [];
  const filtered = saGetFilteredCompanies();
  const countEl = document.getElementById("sa-co-count");
  if (countEl) countEl.textContent = `(${filtered.length}/${list.length})`;
  const listEl = document.getElementById("sa-co-list");
  if (listEl) listEl.innerHTML = saBuildCompanyRows(filtered, list.length);
}

function superAdminView() {
  const list = S.saCompanies || [];
  const activeCos = list.filter(c => c.status !== "suspended");
  const suspCos = list.filter(c => c.status === "suspended");
  const totalSlots = activeCos.reduce((sum, c) => sum + (Number(c.daily_slot_limit) || 0), 0);
  const revByCurr = {};
  activeCos.forEach(c => {
    const cur = c.currency || "TRY";
    const pr = Number(c.annual_price) || 0;
    if (pr > 0) revByCurr[cur] = (revByCurr[cur] || 0) + pr;
  });
  const revEntries = Object.entries(revByCurr);
  const revMain = revEntries.length ? revEntries.map(([cur, val]) => fmtMoney(val, cur)).join(" + ") : "0 ₺";
  const filtered = saGetFilteredCompanies();

  const createdBox = S.saCreated ? `<div class="sa-creds-box">
    <div class="row">
      <b>${S.saCreated.mode === "updated" ? "✅ Yönetici Giriş Bilgileri Güncellendi" : "✅ Yeni Şirket ve Yönetici Hesabı Oluşturuldu"}</b>
      <button type="button" class="sec" style="width:auto;margin:0;padding:4px 10px;font-size:12px" onclick="S.saCreated=null;superAdminView()">Kapat</button>
    </div>
    <div class="mu" style="margin-top:4px">${S.saCreated.mode === "updated" ? "Eski giriş bilgilerinin erişimi anında kapatıldı. Yeni bilgileri şirket yöneticisine iletebilirsiniz." : "Bu giriş bilgilerini şirket yöneticisine iletebilirsiniz. Güvenlik gereği parola yalnızca bu ekranda görüntülenir."}</div>
    <div class="sa-creds-grid">
      <div class="sa-cred-item"><span>Şirket</span><b>${esc(S.saCreated.companyName)}</b></div>
      <div class="sa-cred-item"><span>Yönetici Ad Soyad</span><b>${esc(S.saCreated.managerName)}</b></div>
      <div class="sa-cred-item"><span>Kullanıcı Adı</span><b>${esc(S.saCreated.managerUsername)}</b></div>
      <div class="sa-cred-item"><span>Parola</span><b>${S.saCreated.passwordChanged === false ? "Mevcut parola korundu" : esc(S.saCreated.managerPassword)}</b></div>
      ${S.saCreated.dailySlotLimit != null ? `<div class="sa-cred-item"><span>Slot Sayısı</span><b>${esc(S.saCreated.dailySlotLimit)}</b></div>` : ""}
      ${S.saCreated.annualPrice != null ? `<div class="sa-cred-item"><span>Yıllık Ücret</span><b>${esc(fmtMoney(S.saCreated.annualPrice, S.saCreated.currency || "TRY"))} / yıl</b></div>` : ""}
    </div>
    <button type="button" style="width:auto;margin:0;padding:9px 14px;font-size:13px" onclick="saCopyCreds()">📋 Giriş Bilgilerini Kopyala</button>
  </div>` : "";

  const credModal = S.saCredEdit ? `<div class="ex-modal-bd" onclick="if(event.target===this)saCloseCredEdit()">
    <div class="card ex-modal sa-modal" role="dialog" aria-modal="true">
      <div class="row" style="margin-bottom:8px"><b style="font-size:17px">🔑 Yönetici Kullanıcı Adı &amp; Şifre</b><button type="button" class="sec" style="width:auto;margin:0;padding:4px 10px" onclick="saCloseCredEdit()">✕</button></div>
      <div class="mu" style="margin-bottom:10px;line-height:1.45"><b>${esc(S.saCredEdit.companyName)}</b>${S.saCredEdit.oldUsername ? ` · Mevcut kullanıcı adı: <b>@${esc(S.saCredEdit.oldUsername)}</b>` : ""}</div>
      <label class="mu" for="sa-cr-name">Yönetici Ad Soyad</label>
      <input id="sa-cr-name" value="${esc(S.saCredEdit.managerName)}" placeholder="Yönetici Ad Soyad">
      <label class="mu" for="sa-cr-user">Yönetici Kullanıcı Adı (küçük harf, rakam, . _ -)</label>
      <input id="sa-cr-user" autocapitalize="none" autocorrect="off" value="${esc(S.saCredEdit.oldUsername)}" placeholder="Örn. goreme.admin">
      <label class="mu" for="sa-cr-pass">Yeni Parola (boş bırakırsanız mevcut parola korunur)</label>
      <div class="sa-pass-row">
        <input id="sa-cr-pass" type="text" autocomplete="new-password" placeholder="En az 8 karakter (isteğe bağlı)">
        <button type="button" class="sec" onclick="saGenCredPassword()">🎲 Üret</button>
      </div>
      <div class="mu" style="margin:6px 0 4px;padding:8px 10px;border-radius:8px;background:var(--bg);font-size:12.5px;line-height:1.4">⚠️ Kaydedildiğinde eski kullanıcı adı ve/veya eski şifre ile şirket erişimi <b>anında kapatılır</b>.</div>
      <div class="err" id="sa-cr-err">${esc(S.saCredEdit.err || "")}</div>
      <div class="ex-modal-acts" style="margin-top:6px">
        <button type="button" class="sec" onclick="saCloseCredEdit()">Vazgeç</button>
        <button type="button" id="sa-cr-save" onclick="saSaveCredEdit()">Kaydet ve Eski Erişimi Kapat</button>
      </div>
    </div>
  </div>` : "";

  const editModal = S.saEditing ? `<div class="ex-modal-bd" onclick="if(event.target===this)saCloseEdit()">
    <div class="card ex-modal sa-modal" role="dialog" aria-modal="true">
      <div class="row" style="margin-bottom:8px"><b style="font-size:17px">✏️ Şirket &amp; Lisans Düzenle</b><button type="button" class="sec" style="width:auto;margin:0;padding:4px 10px" onclick="saCloseEdit()">✕</button></div>
      <label class="mu">Şirket Adı</label>
      <input id="sa-ed-name" value="${esc(S.saEditing.name)}">
      <label class="mu">Yönetici Ad Soyad</label>
      <input id="sa-ed-mgr" value="${esc(S.saEditing.manager_name)}">
      <div class="sa-form-grid">
        <div>
          <label class="mu">Slot Sayısı</label>
          <input id="sa-ed-slots" type="number" min="1" max="500" step="1" value="${esc(S.saEditing.daily_slot_limit)}">
        </div>
        <div>
          <label class="mu">Durum</label>
          <select id="sa-ed-status">
            <option value="active"${S.saEditing.status === "active" ? " selected" : ""}>Aktif</option>
            <option value="suspended"${S.saEditing.status === "suspended" ? " selected" : ""}>Askıda</option>
          </select>
        </div>
      </div>
      <div class="sa-form-grid">
        <div>
          <label class="mu">Yıllık Ücret Tutarı</label>
          <input id="sa-ed-price" type="number" min="0" step="any" value="${esc(S.saEditing.annual_price)}">
        </div>
        <div>
          <label class="mu">Para Birimi (Yıllık)</label>
          <select id="sa-ed-curr">
            <option value="TRY"${S.saEditing.currency === "TRY" ? " selected" : ""}>TRY (₺)</option>
            <option value="EUR"${S.saEditing.currency === "EUR" ? " selected" : ""}>EUR (€)</option>
            <option value="USD"${S.saEditing.currency === "USD" ? " selected" : ""}>USD ($)</option>
          </select>
        </div>
      </div>
      <label class="mu">Not (isteğe bağlı)</label>
      <textarea id="sa-ed-notes" rows="2">${esc(S.saEditing.notes)}</textarea>
      <div class="ex-modal-acts" style="margin-top:6px">
        <button type="button" class="sec" onclick="saCloseEdit()">Vazgeç</button>
        <button type="button" onclick="run(saSaveEdit)">Kaydet</button>
      </div>
    </div>
  </div>` : "";

  const rowsHtml = saBuildCompanyRows(filtered, list.length);
  const openErrCount = (S.saErrLogs || []).filter(r => (r.status || "open") === "open" || r.status === "investigating").length;
  const unreadInfo = (S.user && typeof AVERR !== "undefined") ? AVERR.countUnread(S.user.id, S.saErrLogs) : { total: 0, reports: 0 };
  const notifOn = !!(S.user && typeof AVERR !== "undefined" && AVERR.isAdminNotifOn(S.user.id));
  const errModal = saBuildErrInspectModal();
  const liveAlertHtml = S.saLiveAlert ? `<div class="em-alert-bar" role="status">
    <div class="em-alert-main">
      <div class="em-alert-title">${S.saLiveAlert.source === "user_report" ? "Yeni Sorun Bildirimi" : "Yeni Kritik Sistem Hatası"}: ${esc(S.saLiveAlert.title || S.saLiveAlert.message)}</div>
      <div class="em-alert-meta">${esc([S.saLiveAlert.company_name, S.saLiveAlert.user_name, fmtDateTimeTR(S.saLiveAlert.occurred_at || S.saLiveAlert.created_at)].filter(Boolean).join(" · "))}</div>
    </div>
    <div class="em-alert-acts">
      <button type="button" onclick="saOpenErrInspect('${jsEsc(S.saLiveAlert.id)}')">İncele</button>
      <button type="button" class="sec" onclick="S.saLiveAlert=null;superAdminView()">Kapat</button>
    </div>
  </div>` : "";

  const companiesBody = `<section class="sa-kpis">
      <div class="sa-kpi"><div class="sa-kpi-lbl">Toplam Şirket</div><div class="sa-kpi-val">${list.length}</div><div class="sa-kpi-sub">${activeCos.length} aktif</div></div>
      <div class="sa-kpi"><div class="sa-kpi-lbl">Toplam Slot Sayısı</div><div class="sa-kpi-val">${totalSlots}</div><div class="sa-kpi-sub">aktif şirketler</div></div>
      <div class="sa-kpi"><div class="sa-kpi-lbl">Yıllık Toplam Tutar</div><div class="sa-kpi-val" style="font-size:20px">${esc(revMain)}</div><div class="sa-kpi-sub">aktif yıllık lisanslar</div></div>
      <div class="sa-kpi"><div class="sa-kpi-lbl">Askıda</div><div class="sa-kpi-val" style="color:${suspCos.length ? "var(--er)" : "var(--tx)"}">${suspCos.length}</div><div class="sa-kpi-sub">pasif işletme</div></div>
    </section>
    <div class="sa-layout">
      <section class="card">
        <div class="sa-card-head"><b style="font-size:17px">➕ Yeni Şirket ve Yönetici Ekle</b></div>
        <div class="mu" style="margin-bottom:8px;line-height:1.45">Bu panel yalnızca yeni şirket tanımlamak ve şirket yöneticisi hesabı açmak içindir. Ücretlendirme <b>Slot Sayısı</b>na göre yıllık belirlenir.</div>
        <div class="sa-sec-lbl">1. Şirket &amp; Slot Bilgisi</div>
        <label class="mu" for="sa-co-name">Şirket Adı</label>
        <input id="sa-co-name" placeholder="Örn. Göreme Balon Havacılık" oninput="saSuggestUsername(this.value)">
        <label class="mu" for="sa-slots">Slot Sayısı</label>
        <input id="sa-slots" type="number" min="1" max="500" step="1" inputmode="numeric" placeholder="Örn. 5">
        <div class="sa-form-grid">
          <div>
            <label class="mu" for="sa-price">Yıllık Ücret Tutarı</label>
            <input id="sa-price" type="number" min="0" step="any" inputmode="decimal" placeholder="Örn. 150000">
          </div>
          <div>
            <label class="mu" for="sa-curr">Para Birimi (Yıllık)</label>
            <select id="sa-curr">
              <option value="TRY">TRY (₺ / Yıl)</option>
              <option value="EUR">EUR (€ / Yıl)</option>
              <option value="USD">USD ($ / Yıl)</option>
            </select>
          </div>
        </div>
        <label class="mu" for="sa-notes">Not (isteğe bağlı)</label>
        <input id="sa-notes" placeholder="Örn. 2026 sezon sözleşmesi">

        <div class="sa-sec-lbl">2. Şirket Yöneticisi Hesabı</div>
        <label class="mu" for="sa-mgr-name">Yönetici Ad Soyad</label>
        <input id="sa-mgr-name" placeholder="Örn. Mehmet Demir">
        <label class="mu" for="sa-mgr-user">Yönetici Kullanıcı Adı (küçük harf, rakam, . _ -)</label>
        <input id="sa-mgr-user" autocapitalize="none" autocorrect="off" placeholder="Örn. goreme.admin" oninput="this.dataset.touched='1'">
        <label class="mu" for="sa-mgr-pass">Başlangıç Parolası (en az 8 karakter)</label>
        <div class="sa-pass-row">
          <input id="sa-mgr-pass" type="text" autocomplete="new-password" placeholder="En az 8 karakter">
          <button type="button" class="sec" onclick="saGeneratePassword()">🎲 Üret</button>
        </div>
        <button type="button" id="sa-create-btn" onclick="run(saCreateCompany)">🏢 Şirketi ve Yöneticiyi Oluştur</button>
      </section>

      <section>
        <div class="sa-card-head">
          <b style="font-size:17px">📋 Eklenen Şirketler <span id="sa-co-count">(${filtered.length}/${list.length})</span></b>
        </div>
        <div class="sa-toolbar">
          <input id="sa-q" placeholder="Şirket adı veya yönetici ara…" value="${esc(S.saSearch)}" oninput="S.saSearch=this.value;saUpdateCompanyList()">
          <select onchange="S.saFilter=this.value;saUpdateCompanyList()">
            <option value="all"${S.saFilter === "all" ? " selected" : ""}>Tümü (${list.length})</option>
            <option value="active"${S.saFilter === "active" ? " selected" : ""}>Aktif (${activeCos.length})</option>
            <option value="suspended"${S.saFilter === "suspended" ? " selected" : ""}>Askıda (${suspCos.length})</option>
          </select>
        </div>
        <div id="sa-co-list" class="sa-co-list">${rowsHtml}</div>
      </section>
    </div>`;

  const tabCountLabel = unreadInfo.total > 0
    ? `${openErrCount} · ${unreadInfo.total} yeni`
    : `${openErrCount}`;

  $(`<header class="sa-header">
    <div class="sa-header-in">
      <div class="sa-brand">
        ${AERO(34)}
        <div>
          <div class="sa-brand-title">AviaDoX · Platform Yönetim Paneli</div>
          <div class="sa-brand-sub">Yetkili Firebase Admin: ${esc(S.user && S.user.email)}</div>
        </div>
      </div>
      <div class="sa-head-acts">
        <button type="button" class="sec" onclick="enterDemoMode()">🚀 Demoyu Gör</button>
        <button type="button" class="sec" onclick="run(saRefresh)">↻ Yenile</button>
        <button type="button" class="sec" onclick="logout()">Çıkış</button>
      </div>
    </div>
  </header>
  <main class="sa-wrap">
    <div class="sa-nav-bar">
      <div class="sa-tabs" role="tablist" aria-label="Platform Yönetim Sekmeleri">
        <button type="button" role="tab" aria-selected="${S.saTab === "companies"}" class="${S.saTab === "companies" ? "on" : ""}" onclick="saSetTab('companies')">Şirketler<span class="sa-tab-count">${list.length}</span></button>
        <button type="button" role="tab" aria-selected="${S.saTab === "errors"}" class="${S.saTab === "errors" ? "on" : ""}" onclick="saSetTab('errors')">Hata İzleme<span class="sa-tab-count">${esc(tabCountLabel)}</span></button>
        <button type="button" role="tab" aria-selected="${S.saTab === "announcements"}" class="${S.saTab === "announcements" ? "on" : ""}" onclick="saSetTab('announcements')">Duyurular<span id="sa-ann-tab-cnt" class="sa-tab-count">${typeof AVANN !== "undefined" ? (S.saAnnouncements || []).filter(a => AVANN.isActiveAndValid(a)).length : 0}</span></button>
      </div>
      <button type="button" class="sec sa-notif-btn${notifOn ? " is-on" : ""}" onclick="saToggleErrNotif()">${notifOn ? "🔔 Bildirimler Açık" : "🔕 Bildirimleri Aç"}</button>
    </div>
    ${liveAlertHtml}
    ${S.saErr ? `<div class="card" style="border-color:var(--er);color:var(--er)">${esc(S.saErr)}</div>` : ""}
    ${S.saTab === "companies" ? createdBox : ""}
    ${S.saTab === "errors"
      ? saBuildErrorMonitoringHtml()
      : (S.saTab === "announcements" && typeof AVANN !== "undefined"
        ? AVANN.renderPlatformTab(S.saCompanies, S.saAnnouncements)
        : companiesBody)}
  </main>${editModal}${credModal}${errModal}`);
  if (S.saTab === "announcements" && typeof AVANN !== "undefined") AVANN.hydrateInlineImages();
  hideSplash();
}

async function boot(user, preferredTab) {
  S.user = user;
  S.offline = false;
  S.offlineGuest = false;
  S.demo = false;

  // Yetkili Firebase Platform Süper Admin kontrolü: sadece şirket & yönetici ekleme/listeleme paneline girer
  if (AVDB.isSuperAdminUser(user)) {
    S.isSuperAdmin = true;
    S.co = null;
    S.company = null;
    S.profile = null;
    if (!user.emailVerified) {
      saVerifyView(user);
      return;
    }
    await loadSuperAdminCompanies();
    saStartErrorWatch();
    saStartAnnWatch();
    if (typeof AVERR !== "undefined" && typeof AVERR.flushQueue === "function") AVERR.flushQueue().catch(() => {});
    superAdminView();
    return;
  }

  S.isSuperAdmin = false;
  if (typeof AVERR !== "undefined" && typeof AVERR.stopAdminWatch === "function") AVERR.stopAdminWatch();
  if (typeof AVANN !== "undefined" && typeof AVANN.stopWatch === "function") AVANN.stopWatch();
  const pr = await AVDB.getProfile(user.id);
  if (!pr) {
    const rq = await AVDB.getMyJoinRequest(user.id).catch(() => null);
    const m = S.joinErr; S.joinErr = "";
    gateView(user, rq || null, m);
    return;
  }
  S.profile = pr; S.co = pr.company_id;
  updateOfflineCredentialCompany(user.id, S.co);
  const co = await AVDB.getCompany(S.co);
  if (!co) throw new Error("Şirket kaydı bulunamadı.");
  S.company = co;
  if (co.status === "suspended") {
    suspendedView(co);
    return;
  }
  if ("consent_version" in pr && ("explicit_version" in pr ? (pr.consent_version !== POLICY_VER() || pr.explicit_version !== POLICY_VER()) : pr.consent_version !== POLICY_VER())) { consentView(); return; }
  await loadAll();
  await loadLogo().catch(() => {});
  await loadAvatar().catch(() => {});
  if (canViewUsersTab()) await loadAvatars().catch(() => {});
  S.trLoaded = false; S.trs = []; S.trf = []; S.trm = null;
  const defaultTab = isCamo() ? "cm" : "dash";
  S.tab = (preferredTab && TITLES[preferredTab] && !(isCamo() && !["cm", "ak"].includes(preferredTab))) ? preferredTab : defaultTab;
  S.cmCo = null; S.cmBal = null; S.menu = 0; S.person = 0; S.pv = 0; S.month = fd(new Date()).slice(0, 7);
  render();
  hideSplash();
  startUserAnnWatch();
  syncOwnAuthMode(user).catch(() => {});
  // Çevrimdışı iken kaydedilmiş tüm bekleyen GPX ve hata kayıtlarını arka planda otomatik sunucuya yükle
  syncOfflineFlightsNow(false).catch(() => {});
  if (typeof AVERR !== "undefined" && typeof AVERR.flushQueue === "function") AVERR.flushQueue().catch(() => {});
}

async function syncOwnAuthMode(userObj) {
  if (S.demo || S.offline || !fbReady() || !S.profile) return;
  const u = userObj || AVDB.currentUser() || S.user;
  if (!u || !u.id || u.id !== S.profile.id) return;
  const domain = "@" + String((typeof AERODOX !== "undefined" && AERODOX.AUTH_DOMAIN) || "aerodox.app").toLowerCase();
  const hasGoogle = !!u.googleLinked;
  const hasPw = !!u.passwordLinked;
  const mode = hasGoogle && hasPw ? "both" : (hasGoogle ? "google" : "password");
  const rawEmail = String(u.googleEmail || u.email || "").trim();
  const gEmail = hasGoogle && rawEmail && !rawEmail.toLowerCase().endsWith(domain) ? rawEmail.slice(0, 160) : (hasGoogle ? String(u.googleEmail || "").trim().slice(0, 160) : "");
  if (S.profile.auth_mode === mode && String(S.profile.google_email || "") === gEmail) return;
  await AVDB.updateOwnProfile(u.id, { auth_mode: mode, google_email: gEmail });
  S.profile.auth_mode = mode;
  S.profile.google_email = gEmail;
  const p = (S.profiles || []).find(x => x.id === u.id);
  if (p) { p.auth_mode = mode; p.google_email = gEmail; }
}

async function logout() {
  if (S.demo) {
    await exitDemoMode();
    return;
  }
  if (typeof FL !== "undefined" && FL.running() && !FL.armLogout()) { S.tab = "fl"; S.menu = 0; render(); return; }
  if (typeof FL !== "undefined") await FL.teardown();
  if (typeof SLOT !== "undefined" && typeof SLOT.stop === "function") SLOT.stop();
  if (typeof AVERR !== "undefined" && typeof AVERR.stopAdminWatch === "function") AVERR.stopAdminWatch();
  if (typeof AVANN !== "undefined" && typeof AVANN.stopWatch === "function") AVANN.stopWatch();
  if (typeof AVNOTIF !== "undefined" && AVNOTIF.clearReminders) await AVNOTIF.clearReminders().catch(() => {});
  if (fbReady() && !S.offlineGuest && navigator.onLine) {
    await withTimeout(AVDB.signOut(), 3000, "").catch(() => {});
  }
  try { localStorage.setItem(OFFLINE_SIGNED_OUT_KEY, "1"); } catch (_) {}
  resetSessionState();
  loginView();
}

async function clearDeviceOfflineData() {
  if (!(await appConfirm("Bu cihazda kayıtlı çevrimdışı kullanıcı adı/parola doğrulaması ve önbellek temizlensin mi? (Bekleyen GPX kayıtlarınız silinmez.)", { title: "Çevrimdışı Veriyi Temizle", confirmLabel: "Evet, Temizle" }))) return;
  clearOfflineCredential(S.user && S.user.id);
  clearOfflineSnapshot(S.user && S.user.id);
  render();
  toast("Cihazdaki çevrimdışı giriş bilgisi temizlendi.");
}

async function initApp() {
  if (typeof AVNOTIF !== "undefined" && AVNOTIF.init) {
    AVNOTIF.init({
      onTap: (tab) => {
        if (!S.user || !S.company) return;
        if (TITLES[tab]) {
          S.tab = tab;
          S.menu = 0;
          render();
        }
      },
    }).catch(() => {});
  }
  window.addEventListener("online", () => {
    if (S.offline) {
      autoReconnectAndSync(false);
    } else if (S.user && !S.offlineGuest) {
      syncOfflineFlightsNow(false).catch(() => {});
      if (typeof AVANN !== "undefined" && typeof AVANN.flushPendingReads === "function") AVANN.flushPendingReads();
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && navigator.onLine) {
      if (S.offline) {
        autoReconnectAndSync(false);
      } else if (S.user && !S.offlineGuest) {
        syncOfflineFlightsNow(false).catch(() => {});
        if (typeof AVANN !== "undefined" && typeof AVANN.flushPendingReads === "function") AVANN.flushPendingReads();
      }
    }
  });

  const signedOut = (() => { try { return localStorage.getItem(OFFLINE_SIGNED_OUT_KEY) === "1"; } catch (_) { return false; } })();

  if (fbReady()) {
    AVDB.onAuthChange(u => {
      if (!u && S.user && !S.offline && !S.demo) {
        if (typeof FL !== "undefined") FL.teardown();
        resetSessionState();
        loginView();
      }
    });
  }

  // 1) Cihaz açıkça çevrimdışıysa hiç ağ beklemeden (< 100 ms) önbellekten veya giriş ekranından aç!
  if (!fbReady() || !navigator.onLine) {
    if (!signedOut) {
      const snap = readOfflineSnapshot();
      if (snap) { bootFromSnapshot(snap, false); return; }
    }
    loginView();
    return;
  }

  // 2) Çevrimiçi görünüyorsa bile iOS WKWebView'da asılı kalmaması için 3.5 sn zaman aşımıyla oturum al
  try {
    const user = await AVDB.waitForAuthReady(3500);
    if (user) {
      await bootWith(user);
      return;
    }
  } catch (_) {
    if (!signedOut) {
      const snap = readOfflineSnapshot();
      if (snap) { bootFromSnapshot(snap, false); return; }
    }
  }
  loginView();
}

/* ---------- tarih / durum yardımcıları ---------- */
function st(d) {
  if (!d) return ["ok", "Süresiz"];
  const k = daysTo(d);
  return k < 0 ? ["er", "Süresi doldu"] : k < 30 ? ["wa", k + " gün kaldı"] : ["ok", "Geçerli"];
}
const mn = x => { const [y, m] = String(x).split("-"); return (["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"][Number(m) - 1] || "") + " " + y; };
const r1 = x => Math.round(x * 10) / 10;
const toMin = v => { v = Number(v) || 0; const h = Math.floor(v + 1e-9); return h * 60 + Math.round((v - h) * 100); };
const badHM = v => { v = Number(v) || 0; const h = Math.floor(v + 1e-9); return Math.round((v - h) * 100) > 59; };
const fmtHM = m => String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
function mon(s) { const [y, m, d] = String(s).split("-").map(Number), x = new Date(y, m - 1, d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return fd(x); }
function wc(sid, wk, add) {
  const L = S.logs.filter(l => l.sid === sid && l.d && mon(l.d) === wk); let r = "";
  L.forEach(l => { if (l.s === "n" && l.d > r) r = l.d; });
  const s = new Set(); L.forEach(l => { if (((l.s === "u" && l.f > 0) || l.s === "c") && l.d > r) s.add(l.d); });
  if (add && add > r) s.add(add);
  return s.size;
}
function aggDayLogs(sid, d) {
  const list = S.logs.filter(l => l.sid === sid && l.d === d);
  if (!list.length) return { count: 0, s: "u", w: 0, f: 0, sh: "" };
  const pr = { u: 4, c: 3, i: 2, n: 1 };
  const co = isCo(sid);
  let s = "n", wMin = 0, fVal = 0, sh = "";
  list.forEach(l => {
    if ((pr[l.s] || 0) >= (pr[s] || 0)) s = l.s;
    wMin += toMin(l.w);
    fVal += co ? (Number(l.f) || 0) : toMin(l.f);
    if (!sh && l.sh) sh = l.sh;
  });
  const minToDec = m => Number(Math.floor(m / 60) + "." + String(m % 60).padStart(2, "0"));
  return {
    count: list.length,
    s,
    w: wMin > 0 ? minToDec(wMin) : 0,
    f: co ? (fVal > 0 ? 1 : 0) : (fVal > 0 ? minToDec(fVal) : 0),
    sh,
  };
}
function wAlerts() {
  const wk = mon(fd(new Date())), o = [];
  [...new Set(S.logs.map(l => l.sid))].forEach(sid => {
    const n = wc(sid, wk), p = nm(sid);
    if (n > 6) o.push(["er", p + ": haftalık 6 gün limiti aşıldı (" + n + " gün)"]);
    else if (n === 6) o.push(["er", p + ": bu hafta 6 gün doldu, artık uçamaz"]);
    else if (n === 5) o.push(["wa", p + ": bu hafta 5 gün uçtu, 1 gün hakkı kaldı"]);
  });
  return o;
}

const BI = (sz = 22) => `<svg viewBox="0 0 120 142" width="${sz}" height="${Math.round(sz * 142 / 120)}" aria-hidden="true" style="vertical-align:-5px;margin-right:6px;flex:none"><path d="M60 6C28 6 10 30 10 54c0 22 16 38 32 50h36c16-12 32-28 32-50C110 30 92 6 60 6z" fill="#0b3d91"/><path d="M39 34l42 50" stroke="#8ec5ff" stroke-width="10" stroke-linecap="round"/><path d="M81 34L39 84" stroke="#fff" stroke-width="10" stroke-linecap="round"/><path d="M44 104l6 12M76 104l-6 12" stroke="#0b3d91" stroke-width="3" stroke-linecap="round"/><rect x="44" y="116" width="32" height="20" rx="4" fill="#8ec5ff" stroke="#0b3d91" stroke-width="3"/></svg>`;
const MK = { preventive: "Önleyici", corrective: "Düzeltici" };
const mapM = x => ({ id: x.id, b: x.balloon_id, r: x.balloon_reg || "", w: x.work || "", k: x.kind, d: x.done_on || "" });
const CAMOS = [["kbbm", "Kapadokya Balon Bakım Merkezi"], ["khtm", "Kapadokya Havacılık Teknolojileri Merkezi"]];
const camoName = id => (CAMOS.find(c => c[0] === id) || [0, ""])[1];
const mapB = x => ({ id: x.id, r: x.registration, h: Number(x.hours_since_100h) || 0, a: x.annual_due, t: Number(x.total_hours) || 0, lm: x.last_maint_date, arc: x.arc_start, ts: x.temp_sensor_code || "", br: x.brand || "", md: x.model || "", ft: x.fuel_tanks || "", bu: x.burner_serial || "", ins: x.insurance_start, camo: x.camo || "", co: x.company_id });
function bkInfo(b) { return { h: Math.round((100 - b.h) * 10) / 10, dl: b.a ? daysTo(b.a) : 999 }; }
function mAlerts() {
  const o = [];
  S.balloons.forEach(b => {
    const i = bkInfo(b);
    if (i.h <= 10) o.push([i.h <= 0 ? "er" : "wa", b.r + ": 100 saatlik bakım " + (i.h <= 0 ? "gecikti (" + (-i.h) + " saat aşıldı)" : "için " + i.h + " saat kaldı")]);
    if (b.a && i.dl <= 10) o.push([i.dl < 0 ? "er" : "wa", b.r + ": yıllık bakım " + (i.dl < 0 ? (-i.dl) + " gün gecikti" : "için " + i.dl + " gün kaldı")]);
  });
  if (canManageUsers() && S.joins && S.joins.length) o.push(["wa", S.joins.length + " kişi şirkete katılmak için onayınızı bekliyor (Personel > Katılım istekleri)"]);
  if (canViewSched()) o.push(...wAlerts());
  return o.length ? `<div style="margin-top:14px">${o.map(x => `<div class="card row" style="border-color:var(--${x[0]})"><span>🔔 ${esc(x[1])}</span><span class="badge ${x[0]}">${x[0] === "er" ? "Acil" : "Yaklaşıyor"}</span></div>`).join("")}</div>` : "";
}

/* ---------- Duyurular (Şirket içi + Anlık Bildirim İzleyici) ---------- */
function startUserAnnWatch() {
  if (S.demo || S.offline || !S.user || !S.co || typeof AVANN === "undefined") return;
  const stRec = myStaff();
  const roleLabel = formatRoleSummary(S.profile, stRec);
  AVANN.syncPushToken({
    uid: S.user.id,
    coId: S.co,
    role: myRole(),
    roles: myRoles(),
    staffGroup: (stRec && stRec.r) || "",
  });
  AVANN.startUserWatch({
    uid: S.user.id,
    coId: S.co,
    companyName: (S.company && S.company.name) || "",
    userName: (S.profile && S.profile.full_name) || S.user.email || "Kullanıcı",
    userRole: roleLabel,
    isCompanyManager: isMgr(),
    canManageAnnouncements: canManageAnnouncements(),
    getProfile: () => S.profile,
    getStaff: () => myStaff(),
    onRender: () => {
      if (!S.user || !S.company || S.isSuperAdmin || S.demo) return;
      if (S.tab === "dash" || S.tab === "an") render();
    },
    onUpdate: (items) => {
      S.announcements = items || [];
      saveOfflineSnapshot();
      if (!S.user || !S.company || S.isSuperAdmin || S.demo) return;
      if (S.tab === "dash" || S.tab === "an") render();
    },
    onReadsUpdate: () => {
      if (!S.user || !S.company || S.isSuperAdmin || S.demo) return;
      if (S.tab === "dash" || S.tab === "an") render();
    },
  });
}

function anView() {
  if (typeof AVANN === "undefined") return '<div class="card mu" style="margin-top:14px">Duyuru modülü yüklenemedi.</div>';
  return AVANN.renderCompanyTab(S.announcements, S.co, canManageAnnouncements());
}

async function coPublishAnnouncement() {
  if (!requireOnline() || !canManageAnnouncements() || typeof AVANN === "undefined") return;
  const title = val("co-ann-title").trim();
  const body = val("co-ann-body").trim();
  const target_group = val("co-ann-group") || "all";
  const category = val("co-ann-cat") || "announcement";
  const expires_at = val("co-ann-exp") || "";
  if (!title) return toast("Duyuru başlığı girin.", true);
  if (!body) return toast("Duyuru içeriğini girin.", true);
  const btn = document.getElementById("co-ann-send");
  if (btn) { btn.disabled = true; btn.textContent = "Yayınlanıyor…"; }
  try {
    const files = AVANN.getPendingFiles("company");
    const created = await AVDB.createAnnouncement({
      scope: "company",
      company_id: S.co,
      target_all_companies: false,
      target_company_ids: [],
      target_group,
      category,
      title,
      body,
      expires_at,
      created_by: S.user.id,
      created_by_name: (S.profile && S.profile.full_name) || S.user.email || "Yönetici",
      files,
    });
    AVANN.clearPendingFiles("company");
    AVANN.dispatchRemotePush(created).catch(() => {});
    render();
    toast("Şirket duyurusu yayınlandı ve çalışanlara bildirildi ✔");
  } finally {
    if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = "📢 Duyuruyu Yayınla ve Bildir"; }
  }
}

async function coToggleAnnouncement(id, active) {
  if (!requireOnline() || !canManageAnnouncements() || !id) return;
  await AVDB.updateAnnouncement(id, { active: !!active });
  toast(active ? "Duyuru yeniden yayına alındı ✔" : "Duyuru yayından kaldırıldı");
}

async function coDeleteAnnouncement(id) {
  if (!requireOnline() || !canManageAnnouncements() || !id) return;
  const ann = (S.announcements || []).find(a => a.id === id);
  const ok = await appConfirm("Bu şirket duyurusu ve ekli dosyaları kalıcı olarak silinsin mi?", {
    title: "Duyuruyu Sil",
    confirmLabel: "Kalıcı Sil",
    danger: true,
  });
  if (!ok) return;
  const fids = ann && Array.isArray(ann.attachments) ? ann.attachments.map(x => x.id).filter(Boolean) : [];
  const rids = typeof AVANN !== "undefined" && typeof AVANN.getReadDocIdsForAnnouncement === "function"
    ? AVANN.getReadDocIdsForAnnouncement(id)
    : [];
  await AVDB.deleteAnnouncement(id, fids, rids);
  toast("Duyuru silindi");
}

/* ---------- ekranlar ---------- */
function avatarBox(sz, url, name) {
  if (url === undefined) url = S.avatarUrl;
  const ini = (name || (S.profile && S.profile.full_name) || (S.user && S.user.email) || "?").trim().split(/\s+/).map(w => w[0]).slice(0, 2).join("").toUpperCase();
  return url
    ? `<img src="${esc(url)}" alt="" style="width:${sz}px;height:${sz}px;border-radius:50%;object-fit:cover;flex:none">`
    : `<div style="width:${sz}px;height:${sz}px;border-radius:50%;background:var(--pr);color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:${Math.round(sz / 2.6)}px;flex:none">${esc(ini)}</div>`;
}
function profBox() {
  const me = myStaff();
  const job = formatRoleSummary(S.profile, me);
  return `<div class="card panel-prof-card"><div class="panel-avatar-wrap">${avatarBox(64)}</div><div class="panel-hero-name">${esc(S.profile.full_name || S.user.email)}</div><div class="panel-hero-sub">${esc(job)}</div></div>`;
}
function logoBox() {
  const slotBadge = S.company && S.company.daily_slot_limit
    ? `<div class="panel-co-chips"><span class="lic-chip">🎈 Slot: ${esc(S.company.daily_slot_limit)}</span><span class="lic-chip">📅 Yıllık Lisans</span></div>`
    : "";
  return `<div class="card panel-co-card"><div class="panel-logo-wrap">${S.logoUrl ? `<img src="${esc(S.logoUrl)}" alt="">` : BAL(54)}</div><div class="panel-hero-name">${esc(S.company.name)}</div>${slotBadge}</div>`;
}
function dismissPanelAnnouncement(id) {
  if (!id || typeof AVANN === "undefined" || typeof AVANN.dismissAnnouncement !== "function") return;
  const uid = (S.profile && S.profile.id) || (S.user && S.user.id) || "";
  if (uid) AVANN.dismissAnnouncement(uid, id);
  render();
  toast("Okundu olarak işaretlendi");
}
function isTrMenuOpen() {
  if (S.trMenuOpen === true) return true;
  if (S.trMenuOpen === false) return false;
  return S.tab === "tr" || S.tab === "ex";
}
function toggleTrMenu() {
  S.trMenuOpen = !isTrMenuOpen();
  render();
}
function isPlMenuOpen() {
  if (S.plMenuOpen === true) return true;
  if (S.plMenuOpen === false) return false;
  return S.tab === "pl" || S.tab === "pl_f" || S.tab === "pl_w";
}
function togglePlMenu() {
  S.plMenuOpen = !isPlMenuOpen();
  render();
}
function isAkMenuOpen() {
  if (S.akMenuOpen === true) return true;
  if (S.akMenuOpen === false) return false;
  return ["ak", "ak_u", "ak_a", "ak_p", "ak_s", "ak_f", "ak_i"].includes(S.tab);
}
function toggleAkMenu() {
  S.akMenuOpen = !isAkMenuOpen();
  render();
}
function akSubItems() {
  const out = [];
  if (!S.offlineGuest && !isCamo() && canViewUsersTab()) out.push(["ak_u", "👥", "Kullanıcı Ayarı"]);
  if (!S.offlineGuest && !isCamo() && canViewAuditLogs()) out.push(["ak_a", "📋", "Denetim Kaydı"]);
  if (!S.offlineGuest) out.push(["ak_p", "👤", "Profil Ayarları"]);
  if (!isCamo()) out.push(["ak_s", "🚩", "Slot Ayarı"]);
  if (!isCamo()) out.push(["ak_f", "🛰️", "Flight Log Ayarı"]);
  if (!S.offlineGuest) out.push(["ak_i", "🛠️", "Sorun Bildir"]);
  return out;
}
function navBtns() {
  const items = S.offlineGuest
    ? [["fl", "🛰️", "Flight Log"], ["wx", "🌤️", "Hava Durumu"], ["ak_group", "⚙️", "Ayarlar"]]
    : isCamo()
      ? [["cm", "🏢", "Şirketler"], ["ak_group", "⚙️", "Ayarlar"]]
      : [
          ["dash", "📊", "Panel"],
          ["an", "📢", "Duyurular"],
          ["co", "🏢", "Şirket"],
          ["pe", "👥", "Personel"],
          ["bk", "🔧", "Bakım"],
          ["wx", "🌤️", "Hava Durumu"],
          ["sm", "🚩", "Slot Merkezi"],
          ["tr_group", "🎓", "Eğitimler"],
          ["pl_group", "⏱️", "Çizelge"],
          ["fl", "🛰️", "Flight Log"],
          ["ak_group", "⚙️", "Ayarlar"],
        ].filter(t => (t[0] !== "pl_group" || canViewSched()) && (t[0] !== "an" || canManageAnnouncements()));
  const trOpen = isTrMenuOpen();
  const trActive = S.tab === "tr" || S.tab === "ex";
  const plOpen = isPlMenuOpen();
  const plActive = S.tab === "pl" || S.tab === "pl_f" || S.tab === "pl_w";
  const akOpen = isAkMenuOpen();
  const akActive = ["ak", "ak_u", "ak_a", "ak_p", "ak_s", "ak_f", "ak_i"].includes(S.tab);
  const akSubs = akSubItems();
  return items.map(t => {
    if (t[0] === "tr_group") {
      return `<div class="nav-sub-wrap">
        <button type="button" class="nav-parent ${trActive ? "on" : ""}" onclick="toggleTrMenu()" aria-expanded="${trOpen ? "true" : "false"}">
          <span>${t[1]} ${t[2]}</span><span class="nav-caret">${trOpen ? "▾" : "▸"}</span>
        </button>
        ${trOpen ? `<div class="nav-sub">
          <button type="button" class="${S.tab === "tr" ? "on" : ""}" onclick="S.tab='tr';S.trMenuOpen=true;S.bal=null;S.pv=0;S.menu=0;render()">📅 Eğitim Planı</button>
          <button type="button" class="${S.tab === "ex" ? "on" : ""}" onclick="S.tab='ex';S.trMenuOpen=true;S.bal=null;S.pv=0;S.menu=0;render()">📝 Online Sınav</button>
        </div>` : ""}
      </div>`;
    }
    if (t[0] === "pl_group") {
      return `<div class="nav-sub-wrap">
        <div class="nav-parent-row ${plActive ? "on" : ""}">
          <button type="button" class="nav-parent-main ${S.tab === "pl" ? "on" : ""}" onclick="S.tab='pl';S.plMenuOpen=true;S.bal=null;S.pv=0;S.menu=0;render()">
            <span>${t[1]} ${t[2]}</span>
          </button>
          <button type="button" class="nav-parent-caret" onclick="togglePlMenu()" aria-label="Çizelge alt menüsünü aç/kapat" aria-expanded="${plOpen ? "true" : "false"}">${plOpen ? "▾" : "▸"}</button>
        </div>
        ${plOpen ? `<div class="nav-sub">
          <button type="button" class="${S.tab === "pl_f" ? "on" : ""}" onclick="S.tab='pl_f';S.plMenuOpen=true;S.bal=null;S.pv=0;S.menu=0;render()">✈️ Uçuş Çizelgesi</button>
          <button type="button" class="${S.tab === "pl_w" ? "on" : ""}" onclick="S.tab='pl_w';S.plMenuOpen=true;S.bal=null;S.pv=0;S.menu=0;render()">🕓 Çalışma Saati</button>
        </div>` : ""}
      </div>`;
    }
    if (t[0] === "ak_group") {
      return `<div class="nav-sub-wrap">
        <div class="nav-parent-row ${akActive ? "on" : ""}">
          <button type="button" class="nav-parent-main ${S.tab === "ak" ? "on" : ""}" onclick="S.tab='ak';S.akMenuOpen=true;S.bal=null;S.pv=0;S.menu=0;render()">
            <span>${t[1]} ${t[2]}</span>
          </button>
          <button type="button" class="nav-parent-caret" onclick="toggleAkMenu()" aria-label="Ayarlar alt menüsünü aç/kapat" aria-expanded="${akOpen ? "true" : "false"}">${akOpen ? "▾" : "▸"}</button>
        </div>
        ${akOpen ? `<div class="nav-sub">
          ${akSubs.map(sub => `<button type="button" class="${S.tab === sub[0] ? "on" : ""}" onclick="S.tab='${sub[0]}';S.akMenuOpen=true;S.bal=null;S.pv=0;S.menu=0;render()">${sub[1]} ${sub[2]}</button>`).join("")}
        </div>` : ""}
      </div>`;
    }
    return `<button type="button" class="${S.tab === t[0] ? "on" : ""}" onclick="S.tab='${t[0]}';S.bal=null;S.pv=0;S.menu=0;render()">${t[1]} ${t[2]}</button>`;
  }).join("");
}
function nav() {
  return `<div class="bd" onclick="S.menu=0;render()"></div><div class="dr"><b style="padding:0 12px 8px">Menü</b>${navBtns()}</div>`;
}
function sideNav() {
  return `<aside class="side"><div class="wm" style="font-size:28px;text-align:left;padding:4px 12px 14px;margin:0"><span>Avia</span><b>DoX</b></div>${navBtns()}<div style="flex:1"></div><button onclick="logout()">↩ ${S.demo || S.offlineGuest ? "Giriş ekranı" : "Çıkış"}</button></aside>`;
}
function render() {
  if (!S.user || !S.company) return;
  if (location.hash === "#sm" && !S.offlineGuest) {
    S.tab = "sm";
    try { history.replaceState(null, "", location.pathname + location.search); } catch (_) {}
  }
  if (typeof SLOT !== "undefined" && !isCamo() && !S.demo) SLOT.start();
  if (["pl", "pl_f", "pl_w"].includes(S.tab) && !canViewSched()) S.tab = "dash";
  if (S.tab === "an" && !canManageAnnouncements()) S.tab = "dash";
  if (S.tab === "ak_u" && (!canViewUsersTab() || isCamo() || S.offlineGuest)) S.tab = "ak";
  if (S.tab === "ak_a" && (!canViewAuditLogs() || isCamo() || S.offlineGuest)) S.tab = "ak";
  if (isCamo() && !["cm", "ak", "ak_p", "ak_i"].includes(S.tab)) S.tab = "cm";
  if (S.offlineGuest && !["fl", "wx", "ak", "ak_s", "ak_f"].includes(S.tab)) S.tab = "fl";
  const demoBar = S.demo
    ? `<div class="demo-bar"><span>🚀 Tanıtım Demosu · Slot Sayısı: ${esc(S.company.daily_slot_limit || 6)} · Yıllık Lisans Örneği — Değişiklikler kaydedilmez</span><button type="button" onclick="exitDemoMode()">Giriş Ekranına Dön</button></div>`
    : "";
  const offBar = S.offline
    ? `<div class="offline-bar"><span>📡 Çevrimdışı mod${S.offlineGuest ? " (Flight Log)" : " (önbellek)"}</span><button onclick="tryReconnect()">↻ Bağlan</button></div>`
    : "";
  const headRoleText = (isMgr() || myStaff()) ? " · " + formatRoleSummary(S.profile, myStaff()) : "";
  const head = `<header class="app-header"><div class="app-header-in"><div class="cn"><span class="cb">AviaDoX</span><span>🏢 ${esc(S.company.name)}</span></div>${demoBar}${offBar}<div class="top"><button class="hb" onclick="S.menu=1;render()">☰</button><div style="flex:1;min-width:0"><h1>${TITLES[S.tab] || "AviaDoX"}</h1><div class="mu">Hoş geldin, ${esc(S.profile.full_name || S.user.email)}${esc(headRoleText)}</div></div><button class="sec" onclick="logout()">${S.demo || S.offlineGuest ? "Giriş" : "Çıkış"}</button></div></div></header>`;
  let b = "";
  if (S.tab === "dash") b = dashView();
  else if (S.tab === "an") b = anView();
  else if (S.tab === "bk") b = S.bal ? balView() : bkView();
  else if (S.tab === "pl") b = plOverviewView();
  else if (S.tab === "pl_f") b = plFlightView();
  else if (S.tab === "pl_w") b = plWorkView();
  else if (S.tab === "fl") b = '<div id="flhost"></div>';
  else if (S.tab === "wx") b = '<div id="wxhost"></div>';
  else if (S.tab === "sm") b = '<div id="smhost"></div>';
  else if (S.tab === "ex") b = '<div id="exhost"></div>';
  else if (S.tab === "cm") b = cmView();
  else if (S.tab === "tr") b = trView();
  else if (S.tab === "ak") b = setView();
  else if (S.tab === "ak_u") b = setUsersView();
  else if (S.tab === "ak_a") b = setAuditLogView();
  else if (S.tab === "ak_p") b = setProfileView();
  else if (S.tab === "ak_s") b = setSlotView();
  else if (S.tab === "ak_f") b = setFlightLogView();
  else if (S.tab === "ak_i") b = setIssueView();
  else if (S.tab === "pe") b = peView();
  else b = coView();
  $(`${sideNav()}${head}<main class="wrap app-main">${b}</main>${S.menu ? nav() : ""}`);
  document.body.classList.add("hasside");
  if (S.tab === "dash" && typeof AVANN !== "undefined") AVANN.hydrateInlineImages();
  if (S.tab === "pl_f") coSync();
  if (S.tab === "sm" && typeof SLOT !== "undefined") SLOT.mount(document.getElementById("smhost"));
  if (S.tab === "wx" && typeof WX !== "undefined") WX.mount(document.getElementById("wxhost"));
  if (S.tab === "fl" && typeof FL !== "undefined") FL.mount(document.getElementById("flhost"), S.co);
  if (S.tab === "ex" && typeof EXAMS !== "undefined") EXAMS.mount(document.getElementById("exhost"));
  if (S.tab === "tr" && !S.trLoaded && !S.trLoading && !S.offline && !S.demo) loadTr();
  if (S.tab === "ak_a" && !S.auditLoaded && !S.auditLoading && !S.offline && !S.demo) loadAuditLogs();
}

/* ---------- Eğitimler ---------- */
async function loadTr() {
  if (!fbReady() || S.offline) return;
  S.trLoading = true;
  try {
    const [a, b] = await Promise.all([
      AVDB.listTrainings(S.co),
      canTraining() ? AVDB.listTrainingFiles(S.co) : Promise.resolve([]),
    ]);
    S.trs = a || []; S.trf = b || []; S.trLoaded = true; S.trErr = "";
  } catch (e) { S.trErr = errMsg(e); S.trLoaded = true; S.trs = S.trs || []; S.trf = S.trf || []; }
  S.trLoading = false; if (S.tab === "tr") render();
}
function trCard(t) {
  const ro = !canTraining();
  const trf = S.trf || [], fs = trf.filter(f => f.training_id === t.id), dl = d => { const [y, m, g] = String(d || "").split("-"); return g && m && y ? g + "." + m + "." + y : ""; };
  const fut = t.trained_on > fd(new Date());
  const tid = jsEsc(t.id);
  if (ro) return `<div class="card"><div class="row"><b>${esc(t.title)}</b><span class="mu">${esc(dl(t.trained_on))}</span></div><div style="margin-top:4px"><span class="badge ${fut ? "wa" : "ok"}">${fut ? "Planlandı" : "Yapıldı"}</span></div>${t.trainer ? `<div class="mu" style="margin-top:4px">Eğitmen: ${esc(t.trainer)}</div>` : ""}${t.notes ? `<div class="mu" style="margin-top:4px;white-space:pre-wrap">${esc(t.notes)}</div>` : ""}</div>`;
  if (S.tre === t.id) return `<div class="card"><b>✏️ Eğitimi düzenle</b>
<label class="mu">Eğitim adı</label><input id="et-t" value="${esc(t.title)}">
<label class="mu">Tarih</label><input id="et-d" type="date" value="${esc(t.trained_on)}">
<label class="mu">Eğitmen / eğitimi veren kişi</label><input id="et-e" value="${esc(t.trainer || "")}">
<label class="mu">Not</label><textarea id="et-n" rows="2">${esc(t.notes || "")}</textarea>
<button onclick="run(()=>trSave('${tid}'))">Kaydet</button><button class="sec" onclick="S.tre=null;render()">Vazgeç</button></div>`;
  return `<div class="card"><div class="row"><b>${esc(t.title)}</b><span class="mu">${esc(dl(t.trained_on))}</span></div>
<div style="margin-top:4px"><span class="badge ${fut ? "wa" : "ok"}">${fut ? "Planlandı" : "Yapıldı"}</span></div>
${t.trainer ? `<div class="mu" style="margin-top:4px">Eğitmen: ${esc(t.trainer)}</div>` : ""}${t.notes ? `<div class="mu" style="margin-top:4px;white-space:pre-wrap">${esc(t.notes)}</div>` : ""}
${fs.map(f => { const fid = jsEsc(f.id); return `<div class="row" style="margin-top:8px"><span>📄 ${esc(f.file_name || "evrak")}</span><span><button class="sec" style="width:auto;margin:0 4px 0 0;padding:6px 10px" onclick="run(()=>trView1('${fid}'))">Aç</button><button class="sec" style="width:auto;margin:0;padding:6px 10px" onclick="run(()=>trDelFile('${fid}'))">Sil</button></span></div>`; }).join("")}
<div style="margin-top:10px"><input id="tf-${esc(t.id)}" type="file" accept=".pdf,image/*,.doc,.docx,.ppt,.pptx,.xls,.xlsx" multiple><button class="sec" onclick="run(()=>trUpload('${tid}'))">Evrak yükle</button></div>
<button class="sec" style="margin-top:6px" onclick="S.tre='${tid}';render()">✏️ Düzenle</button><button class="sec" style="margin-top:6px" onclick="run(()=>trDel('${tid}'))">Eğitimi sil</button></div>`;
}
function trAddForm(d) {
  return `<details class="card" ${S.trOpen ? "open" : ""}><summary><b>➕ Yeni eğitim ekle / planla</b></summary>
<label class="mu">Eğitim adı</label><input id="tt" placeholder="Örn. Acil durum tatbikatı">
<label class="mu">Tarih</label><input id="td" type="date" value="${esc(d || fd(new Date()))}">
<label class="mu">Eğitmen / eğitimi veren kişi (isteğe bağlı)</label><input id="te">
<label class="mu">Not (isteğe bağlı)</label><textarea id="tn" rows="2"></textarea>
<button onclick="run(trAdd)">Kaydet</button></details>`;
}
function trCal() {
  const trs = S.trs || [], today = fd(new Date());
  if (!S.trc) S.trc = today.slice(0, 7);
  const [y, m] = S.trc.split("-").map(Number), first = new Date(y, m - 1, 1), n = new Date(y, m, 0).getDate(), off = (first.getDay() + 6) % 7;
  const step = k => { const d = new Date(y, m - 1 + k, 1); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0"); };
  const by = {}; trs.forEach(t => { if (t.trained_on && t.trained_on.slice(0, 7) === S.trc) (by[t.trained_on] = by[t.trained_on] || []).push(t); });
  let cells = ""; for (let i = 0; i < off; i++) cells += `<div></div>`;
  for (let g = 1; g <= n; g++) {
    const ds = S.trc + "-" + String(g).padStart(2, "0"), L = by[ds] || [], sel = S.trd === ds;
    cells += `<div onclick="S.trd='${jsEsc(ds)}';S.trOpen=0;render()" style="min-height:62px;padding:3px;border:1px solid ${sel ? "var(--pr)" : "var(--bd)"};border-radius:8px;cursor:pointer;overflow:hidden;${ds === today ? "background:rgba(11,61,145,.12)" : ""}"><div style="font-size:12px;font-weight:700">${g}</div>${L.slice(0, 2).map(t => `<div style="font-size:10px;line-height:1.2;background:${t.trained_on > today ? "#f08a24" : "#2e9e5b"};color:#fff;border-radius:4px;padding:1px 3px;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(t.title)}</div>`).join("")}${L.length > 2 ? `<div style="font-size:10px" class="mu">+${L.length - 2}</div>` : ""}</div>`;
  }
  const sel = S.trd && S.trd.slice(0, 7) === S.trc ? S.trd : null, dayL = sel ? (by[sel] || []) : [];
  const upc = trs.filter(t => t.trained_on && t.trained_on >= today).sort((a, b) => a.trained_on < b.trained_on ? -1 : 1).slice(0, 8);
  return `<div class="row" style="margin:12px 0 8px"><button class="sec" style="width:auto;margin:0" onclick="S.trc='${jsEsc(step(-1))}';S.trd=null;render()">‹</button><b>${esc(mn(S.trc))}</b><button class="sec" style="width:auto;margin:0" onclick="S.trc='${jsEsc(step(1))}';S.trd=null;render()">›</button></div>
<div style="display:grid;grid-template-columns:repeat(7,1fr);gap:4px;text-align:center;font-size:11px" class="mu">${["Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"].map(x => `<div>${x}</div>`).join("")}</div>
<div style="display:grid;grid-template-columns:repeat(7,1fr);gap:4px;margin-top:4px">${cells}</div>
<div class="mu" style="margin:6px 0"><span style="color:#f08a24">■</span> Planlanan <span style="color:#2e9e5b">■</span> Yapılan ${canTraining() ? "· Güne dokunup o güne eğitim ekleyebilirsiniz." : "· Güne dokunarak o günün eğitimlerini görebilirsiniz."}</div>
${sel ? `<h2>${esc(sel.split("-").reverse().join("."))}</h2>${dayL.map(trCard).join("") || '<p class="mu">Bu gün için eğitim yok.</p>'}${canTraining() ? trAddForm(sel) : ""}` : ""}
${upc.length ? `<h2>Yaklaşan eğitimler</h2>${upc.map(t => `<div class="card" style="cursor:pointer" onclick="S.trc='${jsEsc(t.trained_on.slice(0, 7))}';S.trd='${jsEsc(t.trained_on)}';render()"><div class="row"><b>${esc(t.title)}</b><span class="mu">${esc(t.trained_on.split("-").reverse().join("."))}</span></div>${t.trainer ? `<div class="mu">Eğitmen: ${esc(t.trainer)}</div>` : ""}</div>`).join("")}` : ""}`;
}
function trView() {
  if (S.offline && !S.trLoaded) return `<p class="mu" style="margin-top:14px">Çevrimdışı modda eğitim kayıtları yüklenemedi.</p>`;
  if (!S.trLoaded) return `<p class="ld">Yükleniyor…</p>`;
  const trs = S.trs || [], cur = fd(new Date()).slice(0, 7);
  if (!canTraining()) return `<div style="margin-top:14px">${S.trErr ? `<p class="mu" style="color:var(--er)">${esc(S.trErr)}</p>` : ""}${trCal()}</div>`;
  if (!["list", "cal"].includes(S.trv)) S.trv = "cal";
  const chips = tabChips([["cal", "📅 Takvim / Plan"], ["list", "📋 Liste"]], S.trv, "S.trv");
  const err = S.trErr ? `<p class="mu" style="color:var(--er)">${esc(S.trErr)}</p>` : "";
  if (S.trv === "cal") return `<div style="margin-top:14px">${chips}${err}${trCal()}${S.trd ? "" : trAddForm()}</div>`;
  const cnt = {}; trs.forEach(t => { if (!t.trained_on) return; const k = t.trained_on.slice(0, 7); cnt[k] = (cnt[k] || 0) + 1; });
  const ms = Object.keys(cnt); if (!ms.includes(cur)) ms.push(cur); ms.sort().reverse();
  if (!S.trm || (!ms.includes(S.trm) && S.trm !== "all")) S.trm = cur;
  const list = trs.filter(t => S.trm === "all" || (t.trained_on && t.trained_on.slice(0, 7) === S.trm)).sort((a, b) => a.trained_on < b.trained_on ? -1 : 1);
  const sel = `<select onchange="S.trm=this.value;render()"><option value="all" ${S.trm === "all" ? "selected" : ""}>Tüm aylar</option>${ms.map(x => `<option value="${esc(x)}" ${x === S.trm ? "selected" : ""}>${esc(mn(x))} (${cnt[x] || 0} eğitim)${x === cur ? " · bu ay" : ""}</option>`).join("")}</select>`;
  return `<div style="margin-top:14px">${chips}${err}${trAddForm()}
<div class="row" style="margin:14px 0 8px"><h2 style="margin:0">${S.trm === "all" ? "Tüm eğitimler" : esc(mn(S.trm))}</h2></div>${sel}
${list.map(trCard).join("") || `<p class="mu" style="margin-top:12px">Bu ay için eğitim yok.</p>`}</div>`;
}
async function trSave(id) {
  if (!requireOnline() || !canTraining()) return;
  const t = S.trs.find(x => x.id === id); if (!t) return;
  const title = val("et-t").trim(), d = val("et-d"); if (!title) return toast("Eğitim adını girin.", true); if (!d) return toast("Tarih seçin.", true);
  const f = { title, trained_on: d, trainer: val("et-e").trim(), notes: val("et-n").trim() };
  await AVDB.updateTraining(id, f);
  Object.assign(t, f); S.tre = null; S.trc = d.slice(0, 7); S.trd = d; render(); toast("Eğitim güncellendi");
}
async function trAdd() {
  if (!requireOnline() || !canTraining()) return;
  const title = val("tt").trim(), d = val("td");
  if (!title) return toast("Eğitim adını girin.", true); if (!d) return toast("Tarih seçin.", true);
  const data = await AVDB.addTraining({ company_id: S.co, title, trained_on: d, trainer: val("te").trim(), notes: val("tn").trim(), created_by: S.user.id });
  S.trs.push(data); S.trm = d.slice(0, 7); S.trc = d.slice(0, 7); if (S.trv === "cal") S.trd = d; S.trOpen = 0; render(); toast("Eğitim eklendi");
}
async function trUpload(id) {
  if (!requireOnline() || !canTraining()) return;
  const el = document.getElementById("tf-" + id), fs = el && el.files ? [...el.files] : [];
  if (!fs.length) return toast("Lütfen dosya seçin.", true);
  for (const f of fs) {
    const stored = await AVDB.fileToStoredData(f);
    const data = await AVDB.addTrainingFile({
      training_id: id,
      company_id: S.co,
      file_name: f.name,
      file_mime: stored.mime,
      file_data: stored.dataUrl,
      uploaded_by: S.user.id,
    });
    S.trf.push(data);
  }
  render(); toast("Evrak yüklendi");
}
async function trView1(id) {
  const f = S.trf.find(x => x.id === id); if (!f) return;
  await AVDB.openStoredFile(f.file_data, f.file_name, f.file_mime);
}
async function trDelFile(id) {
  if (!requireOnline() || !canTraining()) return;
  const f = S.trf.find(x => x.id === id);
  if (!f || !(await appConfirm("Bu evrak silinsin mi? Geri alınamaz.", { title: "Evrakı Sil", confirmLabel: "Evet, Sil" }))) return;
  await AVDB.deleteTrainingFile(id);
  S.trf = S.trf.filter(x => x.id !== id); render(); toast("Evrak silindi");
}
async function trDel(id) {
  if (!requireOnline() || !canTraining()) return;
  const t = S.trs.find(x => x.id === id);
  if (!t || !(await appConfirm("Bu eğitim ve tüm evrakları silinsin mi? Geri alınamaz.", { title: "Eğitimi Sil", confirmLabel: "Evet, Sil" }))) return;
  const fids = S.trf.filter(x => x.training_id === id).map(x => x.id);
  await AVDB.deleteTraining(id, fids);
  S.trs = S.trs.filter(x => x.id !== id); S.trf = S.trf.filter(x => x.training_id !== id); render(); toast("Eğitim silindi");
}

function dashView() {
  const c = S.docs.filter(d => d.k === "co").length, p = S.docs.filter(d => d.k === "pe").length;
  const ex = S.docs.filter(d => st(d.d)[0] === "er" && d.d), so = S.docs.filter(d => st(d.d)[0] === "wa");
  const who = d => d.k === "co" ? "Şirket" : nm(d.sid);
  const annHtml = typeof AVANN !== "undefined" ? AVANN.renderPanelCards(S.announcements, S.profile, myStaff(), S.co) : "";
  return `${annHtml}<div class="panel-hero-row">${profBox()}${logoBox()}</div>${mAlerts()}<div class="grid" style="margin-top:14px"><div class="card stat"><b>${c}</b><span class="mu">Şirket evrakı</span></div>
  <div class="card stat"><b>${p}</b><span class="mu">Personel evrakı</span></div>
  <div class="card stat"><b style="color:var(--wa)">${so.length}</b><span class="mu">30 gün içinde dolacak</span></div>
  <div class="card stat"><b style="color:var(--er)">${ex.length}</b><span class="mu">Süresi dolmuş</span></div></div>
  <h2>Dikkat gerektirenler</h2>${[...ex, ...so].map(d => `<div class="card row"><div>${esc(d.t)}<div class="mu">${esc(who(d))} · ${esc(d.d)}</div></div><span class="badge ${st(d.d)[0]}">${st(d.d)[1]}</span></div>`).join("") || '<p class="mu">Şu an uyarı yok.</p>'}`;
}

function personHead(person) {
  if (!person) return "";
  const pr = (S.profiles || []).find(x => x.id === person.u);
  const url = pr && S.avatarMap ? S.avatarMap[pr.id] : "";
  return `<div class="card" style="display:flex;align-items:center;gap:14px">${avatarBox(64, url, person.n)}<div style="min-width:0"><b style="font-size:16px">${esc(person.n)}</b><div class="mu">${esc(person.r)}${pr ? " · hesap: " + esc(pr.full_name || "") : " · giriş hesabı bağlı değil"}</div></div></div>`;
}
function linkCard(person) {
  if (!person) return "";
  const linked = (S.profiles || []).find(x => x.id === person.u);
  const used = new Set(S.allStaff.filter(x => x.u && x.id !== person.id).map(x => x.u));
  const opts = (S.profiles || []).filter(x => !used.has(x.id)).map(x => `<option value="${esc(x.id)}" ${x.id === person.u ? "selected" : ""}>${esc(x.full_name || "(adsız)")}${x.role === "admin" ? " · yönetici" : ""}</option>`).join("");
  return `<details class="card"><summary><b>🔗 Giriş hesabı</b> <span class="mu">${linked ? "· " + esc(linked.full_name) : "· bağlı değil"}</span></summary><div class="mu" style="margin:8px 0">Bu kişinin giriş hesabını seç. Bağlanan kullanıcı sadece bu kişinin evraklarını görür ve yükleyebilir.</div><select id="lk"><option value="">Bağlı değil</option>${opts}</select><button onclick="run(()=>linkP('${jsEsc(person.id)}'))">Kaydet</button></details>`;
}

function coView() {
  const adm = canEditCo();
  if (!CT.includes(S.ct)) S.ct = CT[0];
  const of = t => S.docs.filter(d => d.k === "co" && d.t === t);
  const chips = CT.map((t, i) => {
    const n = of(t).length, bad = of(t).some(d => d.d && st(d.d)[0] === "er");
    return `<button class="${t === S.ct ? "" : "sec"}" style="width:auto;margin:0;padding:8px 12px;font-size:13px" onclick="S.ct=CT[${i}];render()">${esc(t)}${n ? " · " + n : ""}${bad ? " ⚠" : ""}</button>`;
  }).join("");
  const list = of(S.ct);
  return `<div style="margin-top:14px"><div style="display:flex;flex-wrap:wrap;gap:8px">${chips}</div>
<h2>${esc(S.ct)}</h2>
${list.map(d => { const did = jsEsc(d.id); return `<div class="card"><div class="row"><b>${esc(d.f || d.t)}</b><span class="badge ${st(d.d)[0]}">${st(d.d)[1]}</span></div>
<div class="mu">${d.d ? "Bitiş: " + esc(d.d) : "Bitiş tarihi yok"}</div>
<div class="row"><button class="sec" style="width:auto;margin:8px 0 0" onclick="run(()=>viewDoc('${did}'))">Görüntüle</button>${adm ? `<button class="x" onclick="run(()=>delDoc('${did}'))">🗑 Evrakı sil</button>` : ""}</div></div>`; }).join("") || '<p class="mu">Bu kategoride evrak yok.</p>'}
${adm ? `<details class="card"><summary><b>➕ Bu kategoriye evrak yükle</b></summary><div style="height:8px"></div><input id="t" type="hidden" value="${esc(S.ct)}">
<label class="mu">Bitiş tarihi (isteğe bağlı)</label><input id="d" type="date"><input id="f" type="file" accept=".pdf,image/*"><button onclick="run(()=>up('co'))">Yükle</button></details>` : ""}</div>`;
}

function pBadge(p) {
  const ds = S.docs.filter(d => d.k === "pe" && d.sid === p.id);
  const miss = PT.filter(t => !ds.some(d => d.t === t)).length;
  const bad = ds.some(d => d.d && st(d.d)[0] === "er"), soon = ds.some(d => d.d && st(d.d)[0] === "wa");
  return bad ? '<span class="badge er">Süresi dolmuş</span>' : soon ? '<span class="badge wa">Yakında dolacak</span>' : miss ? `<span class="badge er">${miss} eksik</span>` : '<span class="badge ok">Tamam</span>';
}
function peView() {
  const adm = isMgr();
  if (!adm) {
    const me = myStaff();
    return me ? peDetail(me, false) : '<div class="card mu" style="margin-top:14px">Hesabınız henüz bir personel kaydına bağlanmamış. Lütfen yöneticinize başvurun.</div>';
  }
  const person = S.people[S.person];
  if (S.pv && person) return peDetail(person, true);
  const showJoins = canManageUsers();
  const hasPendingJoins = showJoins && S.joins && S.joins.length > 0;
  return `<div style="margin-top:14px">${hasPendingJoins ? joinCard() : ""}${S.people.map((x, i) => `<button class="sec" style="text-align:left;display:flex;align-items:center;justify-content:space-between;gap:8px" onclick="S.person=${i};S.pv=1;S.pt=null;render()"><span><b>${esc(x.n)}</b><br><span class="mu">${esc(x.r)}</span></span>${pBadge(x)}</button>`).join("") || '<p class="mu">Henüz personel yok.</p>'}${pAdd(false)}${showJoins && !hasPendingJoins ? joinCard() : ""}</div>`;
}
function peDetail(person, adm) {
  const sid = person.id;
  if (!PT.includes(S.pt)) S.pt = PT[0];
  const of = t => S.docs.filter(d => d.k === "pe" && d.sid === sid && d.t === t);
  const chips = PT.map((t, i) => {
    const n = of(t).length, bad = of(t).some(d => d.d && st(d.d)[0] === "er");
    return `<button class="${t === S.pt ? "" : "sec"}" style="width:auto;margin:0;padding:8px 12px;font-size:13px" onclick="S.pt=PT[${i}];render()">${esc(t)}${n ? " · " + n : " · eksik"}${bad ? " ⚠" : ""}</button>`;
  }).join("");
  const list = of(S.pt);
  return `<div style="margin-top:14px">${adm ? `<button class="sec" style="width:auto;margin:0 0 12px" onclick="S.pv=0;render()">‹ Personel listesi</button>` : ""}${personHead(person)}
<div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:4px">${chips}</div>
<h2>${esc(S.pt)}</h2>
${list.map(d => { const did = jsEsc(d.id); return `<div class="card"><div class="row"><b>${esc(d.f || d.t)}</b><span class="badge ${st(d.d)[0]}">${st(d.d)[1]}</span></div>
<div class="mu">${d.d ? "Bitiş: " + esc(d.d) : "Bitiş tarihi yok"}</div>
<div class="row"><button class="sec" style="width:auto;margin:8px 0 0" onclick="run(()=>viewDoc('${did}'))">Görüntüle</button>${canEditPDoc(person) ? `<button class="x" onclick="run(()=>delDoc('${did}'))">🗑 Evrakı sil</button>` : ""}</div></div>`; }).join("") || '<p class="mu">Bu kategoride evrak yok.</p>'}
${canEditPDoc(person) || person.u === S.user.id ? `<details class="card"><summary><b>➕ Bu kategoriye evrak yükle</b></summary><div style="height:8px"></div><input id="t" type="hidden" value="${esc(S.pt)}">
<label class="mu">Bitiş tarihi (isteğe bağlı)</label><input id="d" type="date"><input id="f" type="file" accept=".pdf,image/*"><button onclick="run(()=>up('pe'))">Yükle</button></details>` : ""}
${canManageUsers() ? linkCard(person) : ""}</div>`;
}
function pAdd() {
  if (!canEditStaffRec(null)) return "";
  const groundOnly = hasRole("ground_mgr") && !hasAnyRole(["admin", "quality_mgr"]);
  const roles = groundOnly ? ["Yer Ekibi"] : ROLES;
  return `<details class="card"><summary><b>➕ Pilot / personel ekle</b></summary><div style="height:10px"></div><input id="pn" placeholder="Ad Soyad"><select id="pr">${roles.map(x => `<option>${esc(x)}</option>`).join("")}</select><button onclick="run(addP)">Ekle</button></details>${S.people.length ? `<details class="card"><summary><b>🔁 Unvan değiştir (Pilot / Gözlemci Pilot / Yer Ekibi)</b></summary><div style="height:10px"></div><select id="rp">${S.people.map(x => `<option value="${esc(x.id)}">${esc(x.n)} — ${esc(x.r)}</option>`).join("")}</select><select id="rr">${roles.map(x => `<option>${esc(x)}</option>`).join("")}</select><button onclick="run(setStaffTitle)">Kaydet</button></details>` : ""}`;
}
function tabChips(items, cur, setter) {
  return `<div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px">${items.map(([k, t]) => `<button class="${k === cur ? "" : "sec"}" style="width:auto;margin:0;padding:8px 12px;font-size:13px" onclick="${setter}='${jsEsc(k)}';render()">${esc(t)}</button>`).join("")}</div>`;
}
function bkView() {
  if (!["per", "bal", "mon", "camo"].includes(S.bk)) S.bk = "per";
  const chips = tabChips([["per", "Periyodik bakım"], ["bal", "Balonlar"], ["mon", "Aylık bakım çizelgesi"], ["camo", "🤝 Anlaşmalı CAMO"]], S.bk, "S.bk");
  return `<div style="margin-top:14px">${chips}${S.bk === "per" ? perView() : S.bk === "bal" ? balListView() : S.bk === "camo" ? camoView() : monView()}</div>`;
}

/* ---------- Balon evrakları + CAMO ---------- */
const BDOC_TYPES = ["Balon sigortası", "Azot tüpleri manometre kalibrasyonu", "Balon logbook kapak ve son uçuş sayfası", "Tescil sertifikası", "Uçuşa elverişlilik sertifikası", "Uçuşa elverişlilik gözden geçirme sertifikası", "İşletme şartları", "İşletme ruhsatı", "Hava bandı telsiz ruhsatı", "Yakıt tankı bakım raporları"];
function bdocCard(b, ad) {
  const all = (S.bdocs || []).filter(x => x.b === b.id);
  const bid = jsEsc(b.id);
  const rows = BDOC_TYPES.map((t, i) => {
    const fs = all.filter(x => x.t === t), bad = fs.some(x => x.d && st(x.d)[0] === "er");
    return `<details style="border-top:1px solid var(--bd);padding:8px 0"><summary style="cursor:pointer"><span>${esc(t)}</span> <span class="badge ${fs.length ? (bad ? "er" : "ok") : "wa"}">${fs.length ? fs.length + " evrak" + (bad ? " ⚠" : "") : "Yok"}</span></summary>
${fs.map(f => { const fid = jsEsc(f.id); return `<div class="row" style="margin-top:8px"><span>📄 ${esc(f.f || "evrak")}${f.d ? `<br><span class="mu">Bitiş: ${esc(f.d)}</span>` : ""}</span><span><button class="sec" style="width:auto;margin:0 4px 0 0;padding:6px 10px" onclick="run(()=>openBdoc('${fid}'))">Aç</button>${ad ? `<button class="sec" style="width:auto;margin:0;padding:6px 10px" onclick="run(()=>delBdoc('${fid}'))">Sil</button>` : ""}</span></div>`; }).join("") || '<div class="mu" style="margin-top:6px">Henüz evrak yüklenmemiş.</div>'}
${ad ? `<div style="margin-top:10px"><label class="mu">Bitiş tarihi (isteğe bağlı)</label><input id="bd-d-${esc(b.id)}-${i}" type="date"><input id="bd-f-${esc(b.id)}-${i}" type="file" accept=".pdf,image/*" multiple><button class="sec" onclick="run(()=>upBdoc('${bid}',${i}))">Yükle</button></div>` : ""}</details>`;
  }).join("");
  return `<div class="card"><b>📁 Balon evrakları</b><div class="mu" style="margin:4px 0 6px">${ad ? "Bu balona ait evrakları türüne göre yükleyin." : "Bu balona ait evraklar."}${ad && b.camo ? " Anlaşmalı CAMO bu evrakları görebilir." : ""}</div>${rows}</div>`;
}
async function openBdoc(id) {
  const x = (S.bdocs || []).find(v => v.id === id);
  if (!x || !x.data) { toast("Belge içeriği çevrimdışı önbellekte yok; internete bağlanın.", true); return; }
  await AVDB.openStoredFile(x.data, x.f, x.mime);
}
async function upBdoc(bid, i) {
  if (!requireOnline() || !canEditMaint()) return;
  const el = document.getElementById(`bd-f-${bid}-${i}`), fs = el && el.files ? [...el.files] : [], d = val(`bd-d-${bid}-${i}`) || "";
  if (!fs.length) return toast("Lütfen dosya seçin.", true);
  for (const f of fs) {
    const stored = await AVDB.fileToStoredData(f);
    const data = await AVDB.addBalloonDoc({
      company_id: S.co,
      balloon_id: bid,
      doc_type: BDOC_TYPES[i],
      expires_on: d,
      file_name: f.name,
      file_mime: stored.mime,
      file_data: stored.dataUrl,
      uploaded_by: S.user.id,
    });
    S.bdocs.push({ id: data.id, b: bid, t: data.doc_type, d: data.expires_on || "", f: f.name, mime: stored.mime, data: stored.dataUrl });
  }
  saveOfflineSnapshot();
  render(); toast("Evrak yüklendi");
}
async function delBdoc(id) {
  if (!requireOnline()) return;
  const x = (S.bdocs || []).find(v => v.id === id);
  if (!x || !canEditMaint() || !(await appConfirm("Bu evrak silinsin mi? Geri alınamaz.", { title: "Evrakı Sil", confirmLabel: "Evet, Sil" }))) return;
  await AVDB.deleteBalloonDoc(id);
  S.bdocs = S.bdocs.filter(v => v.id !== id);
  saveOfflineSnapshot();
  render(); toast("Evrak silindi");
}

function cmView() {
  const mine = camoName(S.profile.camo);
  const cos = (S.camoCos || []).filter(c => S.balloons.some(b => b.co === c.id));
  const head = `<div class="mu" style="margin:14px 0 6px">${esc(mine)} · anlaşmalı olduğunuz şirketler</div>`;
  if (S.cmBal) {
    const b = S.balloons.find(x => x.id === S.cmBal);
    if (b) {
      const co = (S.camoCos || []).find(c => c.id === b.co), n = bkInfo(b), ml = (S.mlogs || []).filter(m => m.b === b.id);
      const info = [["Balon marka adı", b.br], ["Balon tip / model", b.md], ["Isı sensörü kodu", b.ts], ["Yakıt tankı seri numaraları", b.ft], ["Burner seri numarası", b.bu]];
      return `<div style="margin-top:14px"><button class="sec" onclick="S.cmBal=null;render()">‹ ${esc(co ? co.name : "Balonlar")}</button>
<div class="card"><b style="font-size:18px;display:flex;align-items:center">${BI(28)}${esc(b.r)}</b><div class="mu" style="margin-top:4px">Şirket: ${esc(co ? co.name : "-")}</div>
<div class="row" style="margin-top:8px"><span>Güncel toplam uçuş saati</span><b>${b.t} sa</b></div>
<div class="row" style="margin-top:6px"><span>100 saatlik bakıma kalan</span><b>${n.h} saat</b></div>
<div class="row" style="margin-top:6px"><span>Bu bakımdan beri</span><b>${b.h} sa</b></div>
<div class="row" style="margin-top:6px"><span>Son bakım tarihi</span><b>${b.lm ? esc(b.lm) : "-"}</b></div></div>
<div class="card"><b>📋 Balon bilgileri</b><div style="height:6px"></div>${info.map(x => `<div style="margin:8px 0"><div class="mu">${x[0]}</div><div>${x[1] ? esc(x[1]).replace(/\n/g, "<br>") : "-"}</div></div>`).join("")}</div>
${ml.length ? `<div class="card"><b>🔧 Bakım kayıtları</b>${ml.slice(0, 30).map(m => `<div style="border-top:1px solid var(--bd);padding:8px 0"><div>${esc(m.w)}</div><div class="mu">${esc(m.d)} · ${m.k === "corrective" ? "Düzeltici" : "Önleyici"}</div></div>`).join("")}</div>` : ""}
${bdocCard(b, false)}</div>`;
    }
    S.cmBal = null;
  }
  if (S.cmCo) {
    const co = cos.find(c => c.id === S.cmCo), bs = S.balloons.filter(b => b.co === S.cmCo);
    if (co) return `<div style="margin-top:14px"><button class="sec" onclick="S.cmCo=null;render()">‹ Şirketler</button><h2>${esc(co.name)}</h2><div class="mu" style="margin-bottom:8px">${esc(mine)} ile anlaşmalı balonlar</div>
${bs.map(b => { const n = bkInfo(b); return `<div class="card" style="cursor:pointer" onclick="S.cmBal='${jsEsc(b.id)}';render()"><div class="row"><b style="display:flex;align-items:center">${BI(22)}${esc(b.r)} ›</b><span class="mu">${esc([b.br, b.md].filter(Boolean).join(" "))}</span></div><div class="mu" style="margin-top:4px">Toplam ${b.t} sa · 100 saatlik bakıma ${n.h} sa kaldı</div></div>`; }).join("")}</div>`;
    S.cmCo = null;
  }
  return `<div style="margin-top:14px">${head}${cos.map(c => { const k = S.balloons.filter(b => b.co === c.id).length; return `<div class="card" style="cursor:pointer" onclick="S.cmCo='${jsEsc(c.id)}';render()"><div class="row"><b>🏢 ${esc(c.name)} ›</b><span class="mu">${k} balon</span></div></div>`; }).join("") || '<p class="mu">Henüz sizinle anlaşmalı balon yok. Balon işletmeleri balonlarına sizi CAMO olarak atadığında burada görünür.</p>'}</div>`;
}
function camoView() {
  const ad = canEditMaint();
  const cards = CAMOS.map(([id, n]) => {
    const bs = S.balloons.filter(b => b.camo === id);
    return `<div class="card"><b>🤝 ${esc(n)}</b><div class="mu" style="margin:4px 0">Anlaşmalı CAMO · ${bs.length} balon</div>${bs.map(b => `<div class="row" style="margin-top:6px;cursor:pointer" onclick="S.bal='${jsEsc(b.id)}';render()"><span style="display:flex;align-items:center">${BI(20)}${esc(b.r)} ›</span></div>`).join("") || '<div class="mu">Atanmış balon yok.</div>'}</div>`;
  }).join("");
  const un = S.balloons.filter(b => !camoName(b.camo));
  const asg = `<div class="card"><b>Balon – CAMO ataması</b><div class="mu" style="margin:4px 0 8px">Her balon için anlaşmalı CAMO seçin.${ad ? "" : " (Yalnızca görüntüleme.)"}</div>${S.balloons.map(b => `<div class="row" style="margin-top:8px"><span style="display:flex;align-items:center">${BI(20)}${esc(b.r)}</span>${ad ? `<select style="width:auto;max-width:60%" onchange="run(()=>setCamo('${jsEsc(b.id)}',this.value))"><option value="">Atanmadı</option>${CAMOS.map(c => `<option value="${esc(c[0])}" ${b.camo === c[0] ? "selected" : ""}>${esc(c[1])}</option>`).join("")}</select>` : `<span class="mu">${esc(camoName(b.camo) || "Atanmadı")}</span>`}</div>`).join("") || '<p class="mu">Henüz balon yok.</p>'}</div>`;
  return `<div style="margin-top:14px">${cards}${un.length ? `<div class="mu" style="margin:0 0 10px">CAMO atanmamış balon: ${un.length}</div>` : ""}${asg}</div>`;
}
async function setCamo(id, v) {
  if (!requireOnline() || !canEditMaint()) return;
  await AVDB.updateBalloon(id, { camo: v || "" });
  const b = S.balloons.find(x => x.id === id); if (b) b.camo = v || "";
  saveOfflineSnapshot();
  render(); toast("CAMO ataması kaydedildi");
}
function perView() {
  const sum = S.balloons.map(b => {
    const n = bkInfo(b), c1 = n.h <= 0 ? "er" : n.h <= 10 ? "wa" : "ok", c2 = n.dl < 0 ? "er" : n.dl <= 10 ? "wa" : "ok";
    return `<div style="border-top:1px solid var(--bd);padding:10px 0"><div class="row"><b style="display:flex;align-items:center;cursor:pointer" onclick="S.bal='${jsEsc(b.id)}';render()">${BI(22)}${esc(b.r)} ›</b><span class="badge ${c1}">${n.h <= 0 ? "Bakım gecikti" : n.h + " saat kaldı"}</span></div>
<div class="grid" style="margin-top:6px;gap:6px;font-size:13px"><div><span class="mu">Güncel uçuş saati</span><br><b>${b.t} sa</b></div><div><span class="mu">Son bakım</span><br><b>${b.lm ? esc(b.lm) : "-"}</b></div>
<div><span class="mu">Bu bakımdan beri</span><br><b>${b.h} sa</b></div><div><span class="mu">Yıllık bakım</span><br><span class="badge ${c2}">${b.a ? esc(b.a) : "-"}</span></div></div></div>`;
  }).join("");
  return `<div class="card"><b>🔧 100 saatlik bakım çizelgesi</b><div class="mu" style="margin:4px 0 8px">Kalan süre 10 saat veya 10 günün altına inince panelde bildirim çıkar. Ayrıntı için balonun adına dokun.</div>${S.balloons.length ? sum : '<p class="mu">Henüz balon yok.</p>'}</div>`;
}
function balListView() {
  return `${S.balloons.map(b => `<button class="sec" style="text-align:left" onclick="S.bal='${jsEsc(b.id)}';render()"><span style="display:flex;align-items:center">${BI(22)}${esc(b.r)}</span></button>`).join("") || '<p class="mu">Henüz balon yok.</p>'}
<div class="card" ${canEditMaint() ? "" : "hidden"} style="margin-top:14px"><b>➕ Balon ekle</b><div style="height:8px"></div>
<input id="br" placeholder="Tescil (örn. TC-ABC)">
<label class="mu">Güncel toplam uçuş saati</label><input id="bt" type="number" min="0" step="0.1" value="0">
<label class="mu">Son 100 saatlik bakımdan beri uçulan saat</label><input id="bh" type="number" min="0" step="0.1" value="0">
<label class="mu">Yıllık bakım bitiş tarihi</label><input id="ba" type="date">
<button onclick="run(addB)">Balon ekle</button></div>`;
}
function mForm(pre, m) {
  const bs = S.balloons.map(b => `<option value="${esc(b.id)}" ${m && m.b === b.id ? "selected" : ""}>${esc(b.r)}</option>`).join("");
  return `<label class="mu">Balon (tescil)</label><select id="${pre}b">${bs}</select>
<label class="mu">Yapılan bakım</label><input id="${pre}w" placeholder="Örn. 100 saatlik bakım, burner conta değişimi" value="${m ? esc(m.w) : ""}">
<label class="mu">Bakım türü</label><select id="${pre}k"><option value="preventive" ${m && m.k === "preventive" ? "selected" : ""}>Önleyici bakım</option><option value="corrective" ${m && m.k === "corrective" ? "selected" : ""}>Düzeltici bakım</option></select>
<label class="mu">Bakım işlem tarihi</label><input id="${pre}d" type="date" value="${m ? esc(m.d) : fd(new Date())}">`;
}
function monView() {
  const adm = canEditMaint(), cur = fd(new Date()).slice(0, 7);
  const ms = [...new Set([cur, ...S.mlogs.filter(x => x.d).map(x => x.d.slice(0, 7))])].sort().reverse();
  if (!ms.includes(S.bm)) S.bm = cur;
  const rows = S.mlogs.filter(x => x.d && x.d.slice(0, 7) === S.bm).sort((a, b) => a.d.localeCompare(b.d));
  const regOf = x => { const b = S.balloons.find(y => y.id === x.b); return b ? b.r : (x.r || "?"); };
  const nP = rows.filter(x => x.k === "preventive").length, nC = rows.length - nP;
  const edit = adm && S.editM ? S.mlogs.find(x => x.id === S.editM) : null;
  return `<select onchange="S.bm=this.value;S.editM=null;render()">${ms.map(x => `<option value="${esc(x)}" ${x === S.bm ? "selected" : ""}>${esc(mn(x))}${x === cur ? " (güncel)" : " (arşiv)"}</option>`).join("")}</select>
<h2>${esc(mn(S.bm))} bakım çizelgesi</h2>
<div class="mu" style="margin-bottom:8px">Toplam ${rows.length} kayıt · ${nP} önleyici · ${nC} düzeltici</div>
${edit ? `<div class="card"><b>✏️ Kaydı düzenle</b><div style="height:8px"></div>${mForm("x", edit)}<button onclick="run(()=>saveM('${jsEsc(edit.id)}'))">Kaydet</button><button class="sec" onclick="S.editM=null;render()">Vazgeç</button><button class="x" onclick="run(()=>delM('${jsEsc(edit.id)}'))">🗑 Kaydı sil</button></div>` : ""}
${rows.length ? `<div style="overflow-x:auto"><table class="gt" style="width:100%;font-size:13px"><tr><th>Tarih</th><th>Balon</th><th>Yapılan bakım</th><th>Tür</th>${adm ? "<th></th>" : ""}</tr>${rows.map(x => `<tr><td style="white-space:nowrap">${esc(x.d.slice(8))}.${esc(x.d.slice(5, 7))}</td><td style="white-space:nowrap"><b>${esc(regOf(x))}</b></td><td style="text-align:left;min-width:120px">${esc(x.w)}</td><td><span class="badge ${x.k === "preventive" ? "ok" : "wa"}">${MK[x.k] || "-"}</span></td>${adm ? `<td><button class="sec" style="width:auto;margin:0;padding:4px 8px" onclick="S.editM='${jsEsc(x.id)}';render()">✏️</button></td>` : ""}</tr>`).join("")}</table></div>` : '<p class="mu">Bu ay bakım kaydı yok.</p>'}
${adm ? `<details class="card" style="margin-top:12px"><summary><b>➕ Bakım kaydı ekle</b></summary><div style="height:8px"></div>${S.balloons.length ? mForm("m") + '<button onclick="run(addM)">Kaydet</button>' : '<p class="mu">Önce Balonlar sekmesinden balon ekleyin.</p>'}</details>` : ""}`;
}
function balView() {
  const b = S.balloons.find(x => x.id === S.bal); if (!b) { S.bal = null; return bkView(); }
  const n = bkInfo(b), c1 = n.h <= 0 ? "er" : n.h <= 10 ? "wa" : "ok", c2 = n.dl < 0 ? "er" : n.dl <= 10 ? "wa" : "ok", t = c => c === "ok" ? "İyi" : c === "wa" ? "Yaklaşıyor" : "Gecikti";
  const info = [["Uçuşa elverişlilik başlangıç tarihi", b.arc], ["Isı sensörü kodu", b.ts], ["Balon marka adı", b.br], ["Balon tip / model", b.md], ["Yakıt tankı seri numaraları", b.ft], ["Burner seri numarası", b.bu], ["Balon sigorta başlangıç tarihi", b.ins]];
  const ad = canEditMaint();
  const bid = jsEsc(b.id);
  return `<div style="margin-top:14px"><button class="sec" onclick="S.bal=null;render()">‹ Balon listesi</button>
<div class="card"><div class="row"><b style="font-size:18px;display:flex;align-items:center">${BI(28)}${esc(b.r)}</b></div>
<div class="row" style="margin-top:8px"><span>Güncel toplam uçuş saati</span><b>${b.t} sa</b></div>
<div class="row" style="margin-top:6px"><span>100 saatlik bakıma kalan: ${n.h} saat</span><span class="badge ${c1}">${t(c1)}</span></div>
<div class="row" style="margin-top:6px"><span>Son bakım tarihi: ${b.lm ? esc(b.lm) : "-"}</span></div>
<div class="row" style="margin-top:6px"><span>Anlaşmalı CAMO: ${esc(camoName(b.camo) || "atanmadı")}</span></div>
<div class="row" style="margin-top:6px"><span>Yıllık bakım: ${b.a ? esc(b.a) + " (" + n.dl + " gün)" : "tarih yok"}</span><span class="badge ${c2}">${t(c2)}</span></div>
${ad ? `<input id="fh${esc(b.id)}" type="number" min="0" step="0.1" placeholder="Uçuş saati ekle" style="margin-top:10px">
<button onclick="run(()=>addH('${bid}'))">Saat ekle</button>
<button class="sec" onclick="run(()=>done100('${bid}'))">100 saatlik bakım yapıldı</button>
<button class="sec" onclick="run(()=>doneY('${bid}'))">Yıllık bakım yapıldı (+1 yıl)</button>` : ""}</div>
<div class="card"><b>📋 Balon bilgileri</b><div style="height:6px"></div>${info.map(x => `<div style="margin:8px 0"><div class="mu">${x[0]}</div><div>${x[1] ? esc(x[1]).replace(/\n/g, "<br>") : "-"}</div></div>`).join("")}</div>
${bdocCard(b, ad)}
${ad ? `<details class="card"><summary><b>✏️ Bilgileri düzenle (yönetici)</b></summary><div style="height:10px"></div>
<label class="mu">Tescil</label><input id="er" value="${esc(b.r)}">
<label class="mu">Güncel toplam uçuş saati</label><input id="et" type="number" min="0" step="0.1" value="${b.t}">
<label class="mu">100 saatlik bakımdan beri uçulan saat</label><input id="eh" type="number" min="0" step="0.1" value="${b.h}">
<label class="mu">Son bakım tarihi</label><input id="el" type="date" value="${esc(b.lm || "")}">
<label class="mu">Yıllık bakım bitiş tarihi</label><input id="ea" type="date" value="${esc(b.a || "")}">
<label class="mu">Uçuşa elverişlilik başlangıç tarihi</label><input id="ec" type="date" value="${esc(b.arc || "")}">
<label class="mu">Isı sensörü kodu</label><input id="es" value="${esc(b.ts)}">
<label class="mu">Balon marka adı</label><input id="eb" value="${esc(b.br)}">
<label class="mu">Balon tip / model</label><input id="em" value="${esc(b.md)}">
<label class="mu">Yakıt tankı seri numaraları (her satıra bir tane)</label><textarea id="ef" rows="4" style="width:100%;font:inherit;padding:10px;border:1px solid var(--bd);border-radius:10px;background:var(--card);color:var(--tx);box-sizing:border-box">${esc(b.ft)}</textarea>
<label class="mu">Burner seri numarası</label><input id="eu" value="${esc(b.bu)}">
<label class="mu">Balon sigorta başlangıç tarihi</label><input id="ei" type="date" value="${esc(b.ins || "")}">
<button onclick="run(()=>saveB('${bid}'))">Kaydet</button>
<button class="x" onclick="run(()=>delB('${bid}'))">🗑 Balonu çıkar</button></details>` : ""}</div>`;
}

function isPilotRole(r) {
  return r === "Pilot" || r === "Gözlemci Pilot" || r === "Co-Pilot";
}
function plPilotsAndSids(rows) {
  const pil = S.people.filter(x => isPilotRole(x.r));
  const ord = id => { const x = S.allStaff.find(p => p.id === id); return x ? x.o : 99999; };
  const rowPilotIds = (rows || []).map(l => l.sid).filter(sid => {
    const rec = S.allStaff.find(p => p.id === sid);
    return !rec || isPilotRole(rec.r);
  });
  const sids = [...new Set([...pil.map(x => x.id), ...rowPilotIds])].sort((a, b) => ord(a) - ord(b));
  return { pil, sids };
}
function plMonthMeta() {
  const cur = fd(new Date()).slice(0, 7);
  const ms = [...new Set([cur, ...S.logs.filter(l => l.d).map(l => l.d.slice(0, 7))])].sort().reverse();
  if (!ms.includes(S.month)) S.month = cur;
  const m = S.month;
  const ed = m === cur;
  const rows = S.logs.filter(l => l.d && l.d.slice(0, 7) === m).sort((a, b) => b.d.localeCompare(a.d));
  const [y, mo] = cur.split("-"), last = String(new Date(y, mo, 0).getDate()).padStart(2, "0"), today = fd(new Date());
  return { cur, ms, m, ed, rows, last, today };
}
function wInfo(sids) {
  const wk = mon(fd(new Date()));
  return `<div class="card"><b>📅 Bu hafta uçuş günleri</b><div class="mu" style="margin:4px 0 8px">Kural: haftada en fazla 6 gün. Uçuş girilen günler ile alana gidilen iptal günleri sayılır; uçuşsuz çalışma saati bu sayacı artırmaz. 5. günde uyarı verilir. Bir gün önceden iptal (❌) günü sayacı sıfırlar.</div>${sids.length ? sids.map(sid => { const n = wc(sid, wk), c = n >= 6 ? "er" : n === 5 ? "wa" : "ok"; return `<div class="row" style="margin-bottom:6px"><span>${esc(nm(sid))}</span><span class="badge ${c}">${n} / 6 gün</span></div>`; }).join("") : '<p class="mu">Henüz Pilot veya Gözlemci Pilot kaydı yok.</p>'}</div>`;
}
function grid(m, sids, rows, mode) {
  const [y, mo] = m.split("-"), n = new Date(y, mo, 0).getDate(), pr = { u: 4, c: 3, i: 2, n: 1 }, c = {}, hv = {}, hasF = {}, ed = m === fd(new Date()).slice(0, 7) && canEditSched(), F = mode !== "w", key = F ? "f" : "w";
  rows.forEach(l => {
    const k = l.sid + "|" + Number(l.d.slice(8));
    if (!c[k] || pr[l.s] > pr[c[k]]) c[k] = l.s;
    if (l.s === "u" && l.f > 0) hasF[k] = true;
    hv[k] = (hv[k] || 0) + (F && isCo(l.sid) ? l[key] : toMin(l[key]));
  });
  const days = Array.from({ length: n }, (_, i) => i + 1), tt = {};
  rows.forEach(l => { tt[l.sid] = (tt[l.sid] || 0) + (F && isCo(l.sid) ? l[key] : toMin(l[key])); });
  const tc = 'style="text-align:center;font-weight:700;white-space:nowrap;padding:4px 8px"';
  const cell = k => {
    if (hv[k] > 0) return F && isCo(k.split("|")[0]) ? hv[k] : fmtHM(hv[k]);
    if (!F && hasF[k]) return '<span class="gt-chk" aria-label="Çalıştı">✓</span>';
    return c[k] && c[k] !== "u" ? ST[c[k]][0] : "";
  };
  const cellTitle = k => {
    if (!F && !(hv[k] > 0) && hasF[k]) return ed ? "Uçuş nedeniyle çalıştı — çalışma saati girmek için dokun" : "Uçuş nedeniyle çalıştı";
    return ed ? "Düzenle / ekle" : "";
  };
  const legendExtra = F ? "" : "✓ Uçuş nedeniyle çalıştı (çalışma saati girilmedi) · ";
  return `<h2>${esc(mn(m))} ${F ? "uçuş saati" : "çalışma saati"} çizelgesi</h2><div style="overflow-x:auto"><table class="gt"><tr><th class="nm"></th>${days.map(d => `<th>${d}</th>`).join("")}<th ${tc}>${F ? "Uçuş saati toplamı" : "Çalışma saati toplamı"}</th></tr>${sids.map(sid => `<tr><td class="nm">${esc(nm(sid))}</td>${days.map(d => { const k = sid + "|" + d; const ttl = cellTitle(k); return ed ? `<td style="cursor:pointer" title="${esc(ttl)}" onclick="cellEdit('${jsEsc(sid)}',${d},'${F ? "f" : "w"}')">${cell(k)}</td>` : `<td${ttl ? ` title="${esc(ttl)}"` : ""}>${cell(k)}</td>`; }).join("")}<td ${tc}>${F && isCo(sid) ? (tt[sid] || 0) + " gün" : fmtHM(tt[sid] || 0) + " sa"}</td></tr>`).join("")}</table></div><p class="mu">${ed ? "Girmek, düzeltmek veya silmek için tablodaki hücreye dokun. " : ""}Rakamlar o gün girilen saattir. ${legendExtra}🏖️ İzinli · 🚫 Alana gidildi, uçuş iptal · ❌ Önceden iptal, alana gidilmedi</p>`;
}

function plSelfQuickAddBanner() {
  if (S.offlineGuest || isCamo() || !isMgr() || !canManageUsers()) return "";
  const me = myStaff();
  if (me && isPilotRole(me.r)) return "";
  return `<div class="card pl-self-banner">
    <div><b>✈️ Çizelgede kendi adınız görünmüyor mu?</b>
    <div class="mu" style="margin-top:4px">Uçan bir yöneticiyseniz kendinizi tek dokunuşla Pilot veya Gözlemci Pilot olarak personel kayıtlarına ve çizelgeye ekleyebilirsiniz.</div></div>
    <div class="pl-self-acts">
      <button type="button" class="sec" onclick="run(()=>quickAddSelfAsPilot('Pilot'))">✈️ Beni Pilot Olarak Ekle</button>
      <button type="button" class="sec" onclick="run(()=>quickAddSelfAsPilot('Gözlemci Pilot'))">🧑‍✈️ Gözlemci Pilot Olarak Ekle</button>
    </div>
  </div>`;
}

function plOverviewView() {
  const { cur, rows, last, today } = plMonthMeta();
  const { pil, sids } = plPilotsAndSids(rows);
  const canEd = canEditSched();
  const quickLinks = `<div class="pl-quick-links">
    <button type="button" class="sec" onclick="S.tab='pl_f';S.plMenuOpen=true;render()">✈️ Uçuş Çizelgesini Aç</button>
    <button type="button" class="sec" onclick="S.tab='pl_w';S.plMenuOpen=true;render()">🕓 Çalışma Saati</button>
  </div>`;
  const ordCard = `<div class="card"><b>↕ Çizelge isim sıra değişikliği</b><div class="mu" style="margin:4px 0 8px">Pilot ve Gözlemci Pilotların Uçuş ve Çalışma Saati çizelgelerindeki görünüm sırasını belirleyin.${canEd ? "" : " (Yalnızca Şirket Yöneticisi veya yetkilendirdiği kişi değiştirebilir.)"}</div>${sids.length ? sids.map((id, i) => `<div class="row" style="display:flex;align-items:center;gap:8px;padding:4px 0"><span style="flex:1">${i + 1}. ${esc(nm(id))}</span>${canEd ? `<button class="sec" style="width:auto;margin:0;padding:4px 12px" ${i ? "" : "disabled"} onclick="run(()=>moveP('${jsEsc(id)}',-1))">▲</button><button class="sec" style="width:auto;margin:0;padding:4px 12px" ${i < sids.length - 1 ? "" : "disabled"} onclick="run(()=>moveP('${jsEsc(id)}',1))">▼</button>` : ""}</div>`).join("") : '<p class="mu">Henüz Pilot veya Gözlemci Pilot yok.</p>'}</div>`;
  const bulkCard = canEd
    ? `<div class="card"><b>🗓 Toplu izin / iptal</b><div class="mu" style="margin:4px 0 8px">Seçilen tarih aralığı ve pilotlar için toplu izin veya iptal durumu işleyin.</div><div class="mu">Başlangıç - bitiş tarihi</div><input id="bd1" type="date" value="${today}" min="${cur}-01" max="${cur}-${last}"><input id="bd2" type="date" value="${today}" min="${cur}-01" max="${cur}-${last}"><select id="bs"><option value="i">🏖️ İzinli</option><option value="n">❌ Önceden iptal (alana gidilmedi)</option><option value="c">🚫 Alana gidildi, uçuş iptal</option></select><div style="margin:8px 0">${pil.length ? pil.map(x => `<label style="display:block;padding:3px 0"><input type="checkbox" class="bp" value="${esc(x.id)}" checked style="width:auto;margin-right:8px">${esc(x.n)}${x.r === "Gözlemci Pilot" || x.r === "Co-Pilot" ? " (Gözlemci Pilot)" : ""}</label>`).join("") : '<p class="mu">Pilot bulunamadı.</p>'}</div><button onclick="run(bulkMark)">Seçililere uygula</button></div>`
    : `<div class="card mu"><b>🗓 Toplu izin / iptal</b><div style="margin-top:6px">Çizelge veri girişi ve toplu izin işlemi yalnızca Şirket Yöneticisi veya yöneticinin Ayarlar &gt; Kullanıcı Ayarı bölümünden yetkilendirdiği kişi tarafından yapılabilir.</div></div>`;
  return `<div style="margin-top:14px">${plSelfQuickAddBanner()}${quickLinks}${wInfo(sids)}${ordCard}${bulkCard}</div>`;
}

function plFlightView() {
  const { cur, ms, m, ed, rows, last, today } = plMonthMeta();
  const { pil, sids } = plPilotsAndSids(rows);
  const canEd = canEditSched();
  const tot = {};
  rows.forEach(l => {
    const t = tot[l.sid] = tot[l.sid] || { f: 0, g: new Set() };
    t.f += isCo(l.sid) ? l.f : toMin(l.f);
    if (l.s === "u" && l.f > 0) t.g.add(l.d);
  });
  const form = canEd
    ? `<div class="card"><b>✈️ Günlük uçuş kaydı</b><div style="height:8px"></div><input id="pd" type="date" value="${today}" min="${cur}-01" max="${cur}-${last}"><select id="pp" onchange="coSync()">${pil.map(x => `<option value="${esc(x.id)}">${esc(x.n)}${x.r === "Gözlemci Pilot" || x.r === "Co-Pilot" ? " (Gözlemci Pilot)" : ""}</option>`).join("")}</select><select id="ps" onchange="coSync()"><option value="u">✈️ Uçtu</option><option value="i">🏖️ İzinli</option><option value="c">🚫 Alana gidildi, uçuş iptal</option><option value="n">❌ Önceden iptal (alana gidilmedi)</option></select><input id="pf" type="number" title="Gözlemci Pilot: uçtuysa 1" min="0" step="any" placeholder="Uçuş süresi (SS.DD, örn. 01.05)"><button onclick="run(addFlightL)">Uçuş Kaydını Kaydet</button></div>`
    : `<div class="card mu">👁️ Salt okunur görünüm — uçuş verisi girişi yalnızca Şirket Yöneticisi veya yetkilendirdiği kişi tarafından yapılabilir.</div>`;
  const sum = Object.keys(tot).filter(sid => sids.includes(sid)).map(sid => {
    const t = tot[sid];
    return `<div class="card"><b>${esc(nm(sid))}</b><div class="grid" style="margin-top:8px"><div><b>${t.g.size}</b><div class="mu">uçuş günü</div></div><div><b>${isCo(sid) ? t.f : fmtHM(t.f)}</b><div class="mu">${isCo(sid) ? "uçuş günü (Gözlemci Pilot)" : "uçuş sa."}</div></div></div></div>`;
  }).join("");
  const flightRows = rows.filter(l => sids.includes(l.sid) && (l.f > 0 || l.s !== "u"));
  const list = flightRows.map(l => `<div class="card row"><div><b>${esc(nm(l.sid))}</b><div class="mu">${esc(l.d)} · ${ST[l.s].join(" ")} · uçuş ${isCo(l.sid) ? l.f + " gün" : fmtHM(toMin(l.f)) + " sa"}</div></div>${ed && canEd ? `<button class="x" onclick="run(()=>delFlightL('${jsEsc(l.id)}'))">Sil</button>` : ""}</div>`).join("");
  return `<div style="margin-top:14px">${plSelfQuickAddBanner()}<select onchange="S.month=this.value;render()">${ms.map(x => `<option value="${esc(x)}" ${x === m ? "selected" : ""}>${esc(mn(x))}${x === cur ? " (güncel)" : " (arşiv)"}</option>`).join("")}</select>${grid(m, sids, rows, "f")}${ed ? form : '<div class="card mu">📁 Arşivlenmiş ay: sadece görüntülenir.</div>'}<h2>${esc(mn(m))} uçuş özeti</h2>${sum || '<p class="mu">Bu ay uçuş kaydı yok.</p>'}<h2>Günlük uçuş kayıtları</h2>${list || '<p class="mu">Uçuş kaydı yok.</p>'}</div>`;
}

function plWorkView() {
  const { cur, ms, m, ed, rows, last, today } = plMonthMeta();
  const { pil, sids } = plPilotsAndSids(rows);
  const canEd = canEditSched();
  const tot = {};
  rows.forEach(l => {
    const t = tot[l.sid] = tot[l.sid] || { w: 0, g: new Set() };
    t.w += toMin(l.w);
    if (l.f > 0 || l.w > 0 || l.s === "c") t.g.add(l.d);
  });
  const form = canEd
    ? `<div class="card"><b>🕓 Günlük çalışma saati kaydı</b><div style="height:8px"></div><input id="wd" type="date" value="${today}" min="${cur}-01" max="${cur}-${last}"><select id="wp">${pil.map(x => `<option value="${esc(x.id)}">${esc(x.n)}${x.r === "Gözlemci Pilot" || x.r === "Co-Pilot" ? " (Gözlemci Pilot)" : ""}</option>`).join("")}</select><select id="ws"><option value="u">✈️ Görevde / Uçtu</option><option value="c">🚫 Alana gidildi, uçuş iptal</option><option value="i">🏖️ İzinli</option><option value="n">❌ Önceden iptal (alana gidilmedi)</option></select><select id="wsh" onchange="shiftPick(this.value,'ww')"><option value="">Giriş-çıkış saati (seçiniz)</option>${SHIFTS.map(x => `<option value="${esc(x)}">${esc(x.replace("-", " - "))}</option>`).join("")}</select><input id="ww" type="number" min="0" step="any" placeholder="Çalışma süresi (SS.DD, örn. 04.00)"><button onclick="run(addWorkL)">Çalışma Kaydını Kaydet</button></div>`
    : `<div class="card mu">👁️ Salt okunur görünüm — çalışma saati verisi girişi yalnızca Şirket Yöneticisi veya yetkilendirdiği kişi tarafından yapılabilir.</div>`;
  const sum = Object.keys(tot).filter(sid => sids.includes(sid)).map(sid => {
    const t = tot[sid];
    return `<div class="card"><b>${esc(nm(sid))}</b><div class="grid" style="margin-top:8px"><div><b>${t.g.size}</b><div class="mu">görev günü</div></div><div><b>${fmtHM(t.w)}</b><div class="mu">toplam çalışma sa.</div></div></div></div>`;
  }).join("");
  const workRows = rows.filter(l => sids.includes(l.sid) && (l.w > 0 || l.f > 0 || l.sh || l.s !== "u"));
  const list = workRows.map(l => {
    const flightOnly = l.w === 0 && !l.sh && l.s === "u" && l.f > 0;
    const sub = flightOnly
      ? `${esc(l.d)} · ✈️ Uçtu · ✓ Uçuş nedeniyle çalıştı (çalışma saati girilmedi)`
      : `${esc(l.d)} · ${ST[l.s].join(" ")} · ${l.sh ? "giriş-çıkış " + esc(l.sh.replace("-", " - ")) + " · " : ""}çalışma ${fmtHM(toMin(l.w))} sa${l.f > 0 ? " · uçuş var (1 görev günü)" : ""}`;
    const act = ed && canEd
      ? (flightOnly
        ? `<button class="sec" style="width:auto;margin:0;padding:6px 10px;font-size:13px;white-space:nowrap" onclick="cellEdit('${jsEsc(l.sid)}',${Number(l.d.slice(8))},'w')">Saat ekle</button>`
        : `<button class="x" onclick="run(()=>delWorkL('${jsEsc(l.id)}'))">Sil</button>`)
      : "";
    return `<div class="card row"><div><b>${esc(nm(l.sid))}</b><div class="mu">${sub}</div></div>${act}</div>`;
  }).join("");
  return `<div style="margin-top:14px">${plSelfQuickAddBanner()}<select onchange="S.month=this.value;render()">${ms.map(x => `<option value="${esc(x)}" ${x === m ? "selected" : ""}>${esc(mn(x))}${x === cur ? " (güncel)" : " (arşiv)"}</option>`).join("")}</select>${grid(m, sids, rows, "w")}${ed ? form : '<div class="card mu">📁 Arşivlenmiş ay: sadece görüntülenir.</div>'}<h2>${esc(mn(m))} çalışma saati özeti</h2>${sum || '<p class="mu">Bu ay çalışma kaydı yok.</p>'}<h2>Günlük çalışma saati kayıtları</h2>${list || '<p class="mu">Çalışma kaydı yok.</p>'}</div>`;
}

function joinCard() {
  const rows = (S.joins || []).map(j => `<div class="card" style="margin:8px 0"><b>${esc(j.full_name)}</b><div class="mu">Kullanıcı adı: ${esc(j.username || "")} · ${esc((j.created_at || "").slice(0, 10))}</div><select id="jb${esc(j.id)}"><option value="">Personel kaydı oluşturma</option>${ROLES.map(r => `<option>${esc(r)}</option>`).join("")}</select><button onclick="run(()=>approveJ('${jsEsc(j.id)}'))">Onayla</button><button class="x" onclick="run(()=>rejectJ('${jsEsc(j.id)}'))">Reddet</button></div>`).join("");
  return `<div class="card"><b>📨 Katılım istekleri${S.joins && S.joins.length ? " (" + S.joins.length + ")" : ""}</b><div class="mu" style="margin:6px 0">Çalışanlar kayıt olurken listeden şirketi seçer: <b>${esc(S.company.name)}</b>. Onayladığın kişi normal kullanıcı olarak girer. Bir rol seçersen personel kaydı da açılır ve hesaba otomatik bağlanır.</div>${rows || '<p class="mu">Bekleyen istek yok.</p>'}</div>`;
}
function profileAuthInfo(u) {
  const domain = "@" + String((typeof AERODOX !== "undefined" && AERODOX.AUTH_DOMAIN) || "aerodox.app").toLowerCase();
  const rawUn = String((u && u.username) || "").trim().toLowerCase();
  const email = String((u && u.email) || "").trim().toLowerCase();
  const username = rawUn || (email && email.endsWith(domain) ? email.slice(0, -domain.length) : "");
  const explicitMode = u && ["password", "google", "both"].includes(u.auth_mode) ? u.auth_mode : "";
  const mode = explicitMode || (email && !email.endsWith(domain) ? "google" : "password");
  const googleEmail = String((u && u.google_email) || (mode === "google" && email && !email.endsWith(domain) ? email : "") || "").trim();
  return { username, mode, googleEmail };
}
function suggestUsername(u) {
  const info = profileAuthInfo(u);
  if (info.username && /^[a-z0-9._-]{3,30}$/.test(info.username)) return info.username;
  const map = { ç: "c", ğ: "g", ı: "i", İ: "i", ö: "o", ş: "s", ü: "u" };
  const src = (info.googleEmail ? info.googleEmail.split("@")[0] : "") || (u && u.full_name) || "user";
  let clean = String(src).toLocaleLowerCase("tr-TR").replace(/[çğıöşü]/g, ch => map[ch] || ch).replace(/[^a-z0-9._-]+/g, ".").replace(/^\.+|\.+$/g, "").slice(0, 30);
  if (clean.length < 3) clean = (clean + "usr").slice(0, 6);
  return clean;
}
function genRandomPw() {
  const chars = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const arr = new Uint8Array(10);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) crypto.getRandomValues(arr);
  else for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256);
  let out = "";
  for (let i = 0; i < arr.length; i++) out += chars[arr[i] % chars.length];
  return out;
}
function openUserPwReset(uid) {
  if (!isAdmin()) return;
  S.pwResetUid = S.pwResetUid === uid ? null : uid;
  render();
}
function closeUserPwReset() {
  S.pwResetUid = null;
  render();
}
function genUserPwReset() {
  const el = document.getElementById("upw-p1");
  if (!el) return;
  el.value = genRandomPw();
  el.type = "text";
}
async function copyUserPwResult() {
  const r = S.pwResetResult;
  if (!r) return;
  const txt = `AviaDoX Giriş Bilgileri\nAd Soyad: ${r.fullName}\nKullanıcı Adı: ${r.username}\nYeni Parola: ${r.newPassword}`;
  try {
    await navigator.clipboard.writeText(txt);
    toast("Giriş bilgileri panoya kopyalandı ✔");
  } catch (_) {
    toast("Panoya kopyalanamadı — bilgileri ekrandan elle kopyalayabilirsiniz.", true);
  }
}
async function saveUserPwReset(uid) {
  if (!requireOnline() || !isAdmin()) return;
  const u = (S.profiles || []).find(x => x.id === uid);
  if (!u) return;
  const un = val("upw-un").trim().toLowerCase();
  const pw = val("upw-p1");
  if (!/^[a-z0-9._-]{3,30}$/.test(un)) {
    return toast("Kullanıcı adı 3-30 karakter olmalı; yalnızca küçük harf (a-z), rakam ve . _ - kullanılabilir.", true);
  }
  if (pw.length < 8) {
    return toast("Yeni parola en az 8 karakter olmalıdır.", true);
  }
  const info = profileAuthInfo(u);
  const confirmMsg = info.mode === "google"
    ? `${u.full_name || "Bu kullanıcı"} Google girişinden Kullanıcı Adı + Parola (@${un}) girişine geçirilsin mi? Mevcut Google bağlantısı kesilir; yeni şifreyle giriş yaptıktan sonra isterse Profil Ayarları'ndan yeniden bağlayabilir.`
    : (info.mode === "both"
      ? `${u.full_name || "Bu kullanıcı"} (@${un}) için yeni parola tanımlansın mı? Önceki parola ve Google bağlantısı geçersiz olur; yeni şifreyle giriş yaptıktan sonra Google hesabını yeniden bağlayabilir.`
      : `${u.full_name || "Bu kullanıcı"} (@${un}) için yeni parola tanımlansın mı? Önceki parola anında geçersiz olur.`);
  const ok = await appConfirm(confirmMsg, { title: "Şifre Değişikliği Onayı", confirmLabel: "Evet, Güncelle", danger: false });
  if (!ok) return;
  const res = await AVDB.resetCompanyUserPassword({
    companyId: S.co,
    targetUid: uid,
    username: un,
    newPassword: pw,
    authDomain: AERODOX.AUTH_DOMAIN,
    policyVer: POLICY_VER(),
  });
  S.pwResetUid = null;
  S.pwResetResult = res;
  await loadAll();
  await loadAvatars().catch(() => {});
  render();
  toast(`${res.fullName || un} için yeni giriş bilgileri oluşturuldu ✔`);
}
function usersCard() {
  const me = S.user.id;
  const adminCount = (S.profiles || []).filter(p => hasUserRole(p, "admin")).length;
  const pwResultCard = isAdmin() && S.pwResetResult
    ? `<div class="u-pw-res">
        <div class="row"><b>✅ Yeni Giriş Bilgileri Hazır</b><button type="button" class="sec" style="width:auto;margin:0;padding:4px 10px;font-size:12px" onclick="S.pwResetResult=null;render()">Kapat</button></div>
        <div class="mu" style="margin:4px 0 8px">Bu parola güvenlik gereği yalnızca bir kez gösterilir. Lütfen personele güvenli bir kanaldan iletin.</div>
        <div class="u-pw-kv"><span>Personel</span><b>${esc(S.pwResetResult.fullName || "")}</b></div>
        <div class="u-pw-kv"><span>Kullanıcı adı</span><code>@${esc(S.pwResetResult.username || "")}</code></div>
        <div class="u-pw-kv"><span>Yeni parola</span><code>${esc(S.pwResetResult.newPassword || "")}</code></div>
        ${S.pwResetResult.wasGoogle ? `<div class="mu" style="margin-top:6px;font-size:12px">ℹ️ Önceki Google bağlantısı sıfırlandı; kullanıcı yeni şifresiyle giriş yaptıktan sonra isterse Profil Ayarları'ndan Google hesabını yeniden bağlayabilir.</div>` : ""}
        <button type="button" class="sec" style="margin-top:8px" onclick="copyUserPwResult()">📋 Bilgileri Kopyala</button>
      </div>`
    : "";
  const rows = (S.profiles || []).map(u => {
    const sf = S.people.find(x => x.u === u.id) || null;
    const self = u.id === me, uid = jsEsc(u.id);
    const uRoles = userRolesOf(u);
    const uMgrRoles = userMgrRolesOf(u);
    const uIsAdmin = uRoles.includes("admin");
    const uIsCamo = uRoles.includes("camo_admin") && !uIsAdmin;
    const canEditRoles = canManageUsers() && !uIsCamo && (!uIsAdmin || isAdmin());
    const canEditOpDuty = canManageUsers() && !uIsCamo;
    const authInfo = profileAuthInfo(u);
    const badges = [
      ...(uMgrRoles.length
        ? uMgrRoles.map(r => `<span class="badge wa">${esc(ROLE_NAMES[r] || r)}</span>`)
        : [`<span class="badge ok">Kullanıcı</span>`]),
      ...(sf ? [`<span class="badge pr">${sf.r === "Pilot" ? "✈️ " : sf.r === "Gözlemci Pilot" ? "🧑‍✈️ " : "🚐 "}${esc(sf.r)}</span>`] : []),
    ].join("");
    const authBadgeHtml = authInfo.mode === "google"
      ? `<span class="u-auth-chip is-google">G Google ile giriş${authInfo.googleEmail ? " · " + esc(authInfo.googleEmail) : ""}</span>`
      : (authInfo.mode === "both"
        ? `<span class="u-auth-chip is-google">G Google + 🔑 Şifre${authInfo.googleEmail ? " · " + esc(authInfo.googleEmail) : ""}</span>`
        : `<span class="u-auth-chip">🔑 Şifre ile giriş</span>`);
    const credRow = isAdmin()
      ? `<div class="u-cred-row">${authInfo.username ? `<span class="u-cred-chip">@${esc(authInfo.username)}</span>` : `<span class="u-cred-chip is-muted">Kullanıcı adı yok</span>`}${authBadgeHtml}</div>`
      : "";
    const opSub = sf
      ? (isPilotRole(sf.r) ? `${sf.r} · personel kaydı bağlı · çizelgede görünür` : `${sf.r} · personel kaydı bağlı`)
      : "Operasyonel görev atanmadı (çizelgede görünmez)";
    const flPermRow = uIsAdmin
      ? `<div class="mu u-perm-note">🛰️ Tüm pilot uçuş kayıtlarını görebilir &amp; izleyebilir (Yönetici)</div>`
      : (isAdmin()
        ? `<label class="u-perm-row"><input type="checkbox" ${u.canViewAllFlights ? "checked" : ""} onchange="run(()=>toggleFlightAccess('${uid}',this.checked))"><span>🛰️ Tüm pilot uçuş kayıtlarını (Flight Log) görebilir &amp; izleyebilir</span></label>`
        : (u.canViewAllFlights ? `<div class="mu u-perm-note">🛰️ Tüm pilot uçuş kayıtlarını görme yetkisi var</div>` : ""));
    const schedPermRow = uIsAdmin
      ? `<div class="mu u-perm-note">⏱️ Çizelge veri girişi ve düzenleme yetkisi var (Yönetici)</div>`
      : (isAdmin()
        ? `<label class="u-perm-row"><input type="checkbox" ${u.canEditSchedule ? "checked" : ""} onchange="run(()=>toggleScheduleAccess('${uid}',this.checked))"><span>⏱️ Çizelge veri girişi ve düzenleme yetkisi (Uçuş &amp; Çalışma Saati)</span></label>`
        : (u.canEditSchedule ? `<div class="mu u-perm-note">⏱️ Çizelge veri girişi ve düzenleme yetkisi var</div>` : ""));
    const roleSection = canEditRoles
      ? `<div class="u-sec-lbl">Yönetim Yetkileri (Birden fazla seçilebilir)</div>
         <div class="u-role-grid">${MGR_ASSIGNABLE_ROLES.map(rKey => {
           const checked = uRoles.includes(rKey);
           const lockedAdmin = rKey === "admin" && (!isAdmin() || (checked && adminCount <= 1));
           const dis = lockedAdmin;
           return `<label class="u-role-chip${checked ? " on" : ""}${dis ? " dis" : ""}"${lockedAdmin && checked ? ' title="Şirkette en az bir Veriden Sorumlu Yönetici kalmalıdır."' : ""}>
             <input type="checkbox" ${checked ? "checked" : ""} ${dis ? "disabled" : ""} onchange="run(()=>toggleUserRole('${uid}','${rKey}',this.checked))">
             <span>${esc(ROLE_NAMES[rKey])}</span>
           </label>`;
         }).join("")}</div>`
      : "";
    const curDuty = sf ? (sf.r === "Co-Pilot" ? "Gözlemci Pilot" : sf.r) : "";
    const canResetPw = isAdmin() && !self && !uIsCamo;
    const pwBtnHtml = canResetPw
      ? `<button type="button" class="sec u-pw-btn" onclick="openUserPwReset('${uid}')">${authInfo.mode === "google" ? "🔑 Giriş / Şifre Yönetimi" : "🔑 Şifre Değiştir"}</button>`
      : "";
    const pwPanelHtml = canResetPw && S.pwResetUid === u.id
      ? `<div class="u-pw-box">
          ${authInfo.mode === "google"
            ? `<div class="u-pw-note"><b>ℹ️ Google ile Giriş Yapan Kullanıcı</b><div style="margin-top:4px">Bu personel Google hesabı ile giriş yapıyor; Google şifresi buradan değiştirilemez. İsterseniz aşağıdan şirket kontrolünde <b>Kullanıcı Adı + Şifre</b> girişine geçirebilirsiniz. (Mevcut Google bağlantısı kesilir; kullanıcı yeni şifresiyle giriş yaptıktan sonra isterse Profil Ayarları'ndan yeniden bağlayabilir.)</div></div>`
            : (authInfo.mode === "both"
              ? `<div class="u-pw-note"><b>⚠️ Google Hesabı Bağlı</b><div style="margin-top:4px">Şifre yenilendiğinde önceki parola ve Google bağlantısı sıfırlanır. Kullanıcı yeni şifresiyle giriş yaptıktan sonra Profil Ayarları'ndan Google hesabını yeniden bağlayabilir.</div></div>`
              : `<div class="mu" style="margin-bottom:8px;font-size:12.5px">Yeni parola kaydedildiğinde eski parola anında geçersiz olur.</div>`)}
          <label class="mu">Kullanıcı adı</label>
          <input id="upw-un" value="${esc(suggestUsername(u))}" autocapitalize="none" autocorrect="off" placeholder="ör. ahmet.yilmaz">
          <label class="mu">Yeni parola (en az 8 karakter)</label>
          <input id="upw-p1" type="text" autocomplete="new-password" placeholder="En az 8 karakter">
          <div class="u-pw-acts">
            <button type="button" class="sec" onclick="genUserPwReset()">🎲 Rastgele Üret</button>
            <button type="button" onclick="run(()=>saveUserPwReset('${uid}'))">${authInfo.mode === "google" ? "Kullanıcı Adı + Şifreye Geçir" : "Yeni Şifreyi Kaydet"}</button>
            <button type="button" class="sec" onclick="closeUserPwReset()">Vazgeç</button>
          </div>
        </div>`
      : "";
    const removeAccessBtn = !self && canManageUsers() && (!uIsAdmin || isAdmin())
      ? `<button class="x" onclick="run(()=>removeU('${uid}'))">Erişimi kaldır</button>`
      : "";
    const delStaffBtn = sf && canDeleteStaff()
      ? `<button type="button" class="btn-del-staff" onclick="run(()=>delP('${jsEsc(sf.id)}'))">ÇIKAR/SİL</button>`
      : "";
    const opDutySection = canEditOpDuty
      ? `<div class="u-sec-lbl">Operasyonel Görev (Personel &amp; Çizelge)</div>
         <div class="u-op-row">
           <select onchange="run(()=>setUserOperationalDuty('${uid}',this.value))">
             <option value=""${!curDuty ? " selected" : ""}>Operasyonel görev yok</option>
             <option value="Pilot"${curDuty === "Pilot" ? " selected" : ""}>✈️ Pilot (Çizelgede görünür)</option>
             <option value="Gözlemci Pilot"${curDuty === "Gözlemci Pilot" ? " selected" : ""}>🧑‍✈️ Gözlemci Pilot (Çizelgede görünür)</option>
             <option value="Yer Ekibi"${curDuty === "Yer Ekibi" ? " selected" : ""}>🚐 Yer Ekibi (Personel evraklarında)</option>
           </select>
           ${pwBtnHtml}
           ${removeAccessBtn}
           ${delStaffBtn}
         </div>`
      : (pwBtnHtml || removeAccessBtn || delStaffBtn ? `<div class="u-op-row" style="margin-top:8px;justify-content:flex-end">${pwBtnHtml}${removeAccessBtn}${delStaffBtn}</div>` : "");
    return `<div style="border-top:1px solid var(--bd);padding:12px 0"><div style="display:flex;align-items:flex-start;gap:10px">${avatarBox(40, S.avatarMap && S.avatarMap[u.id], u.full_name)}<div style="min-width:0;flex:1"><b>${esc(u.full_name || "(adsız)")}${self ? " (sen)" : ""}</b>${credRow}<div class="mu" style="font-size:13px">${esc(opSub)}</div><div class="u-badges">${badges}</div></div></div>
${roleSection}
${opDutySection}
${pwPanelHtml}
${flPermRow}
${schedPermRow}</div>`;
  }).join("");
  return `<div class="card"><b>👥 Kullanıcılar (${(S.profiles || []).length})</b><div class="mu" style="margin:6px 0">${canManageUsers() ? "Bir kullanıcıya birden fazla yönetim yetkisi ve yanında operasyonel görev (Pilot / Gözlemci Pilot / Yer Ekibi) verebilirsiniz. Pilot veya Gözlemci Pilot seçildiğinde personel kaydı otomatik açılır ve kişi çizelgede hemen görünür." : "Bağlı personel kayıtlarını buradaki ÇIKAR/SİL düğmesi ile aktif personel listesinden çıkarabilirsiniz (geçmiş kayıtlar ve evraklar arşivde saklanır)."}${isAdmin() ? " Şirket yöneticisi olarak personel kullanıcı adlarını görebilir ve şifre değişikliği yapabilirsiniz." : ""}</div>${pwResultCard}${rows || '<p class="mu">Kullanıcı yok.</p>'}</div>`;
}
async function toggleFlightAccess(id, allowed) {
  if (!requireOnline() || !isAdmin()) return;
  const u = S.profiles.find(x => x.id === id); if (!u) return;
  await AVDB.setFlightLogAccess(id, !!allowed);
  u.canViewAllFlights = !!allowed;
  render();
  toast(allowed ? `${u.full_name || "Kullanıcı"} tüm pilot uçuş kayıtlarını görebilir ve izleyebilir.` : `${u.full_name || "Kullanıcı"} yalnızca kendi uçuş kayıtlarını görebilir.`);
}
async function toggleScheduleAccess(id, allowed) {
  if (!requireOnline() || !isAdmin()) return;
  const u = S.profiles.find(x => x.id === id); if (!u) return;
  await AVDB.setScheduleAccess(id, !!allowed);
  u.canEditSchedule = !!allowed;
  render();
  toast(allowed ? `${u.full_name || "Kullanıcı"} artık çizelge veri girişi ve düzenleme yapabilir.` : `${u.full_name || "Kullanıcı"} için çizelge düzenleme yetkisi kaldırıldı.`);
}
async function toggleUserRole(id, roleKey, checked) {
  if (!requireOnline() || !canManageUsers()) return;
  if (!MGR_ASSIGNABLE_ROLES.includes(roleKey)) return;
  if (roleKey === "admin" && !isAdmin()) return;
  const u = S.profiles.find(x => x.id === id); if (!u) return;
  const curRoles = userRolesOf(u);
  if (curRoles.includes("camo_admin") && !curRoles.includes("admin")) return;
  if (curRoles.includes("admin") && !isAdmin()) return;
  const mgrSet = new Set(curRoles.filter(r => r !== "staff"));
  if (checked) mgrSet.add(roleKey);
  else mgrSet.delete(roleKey);
  if (!checked && roleKey === "admin") {
    const otherAdmins = (S.profiles || []).filter(p => p.id !== id && hasUserRole(p, "admin"));
    if (otherAdmins.length === 0) {
      render();
      return toast("Şirkette en az bir Veriden Sorumlu Yönetici kalmalıdır.", true);
    }
  }
  const nextRoles = mgrSet.size ? ROLE_PRIORITY.filter(r => mgrSet.has(r)) : ["staff"];
  const saved = await AVDB.setUserRole(id, nextRoles);
  u.role = (saved && saved.role) || nextRoles[0];
  u.roles = (saved && saved.roles) || nextRoles;
  if (u.roles.includes("admin")) {
    u.canViewAllFlights = true;
    u.canEditSchedule = true;
  }
  if (S.user && id === S.user.id && S.profile) {
    S.profile.role = u.role;
    S.profile.roles = u.roles;
    if (u.roles.includes("admin")) {
      S.profile.canViewAllFlights = true;
      S.profile.canEditSchedule = true;
    }
    startUserAnnWatch();
  }
  saveOfflineSnapshot();
  render();
  toast("Yetkiler güncellendi ✔");
}
async function setRole(id, role) {
  if (!requireOnline() || !canManageUsers()) return;
  if (role === "camo_admin" || (role === "admin" && !isAdmin())) return;
  const u = S.profiles.find(x => x.id === id); if (!u) return;
  const nextRoles = role === "staff" ? ["staff"] : [role];
  const saved = await AVDB.setUserRole(id, nextRoles);
  u.role = (saved && saved.role) || nextRoles[0];
  u.roles = (saved && saved.roles) || nextRoles;
  if (u.roles.includes("admin")) {
    u.canViewAllFlights = true;
    u.canEditSchedule = true;
  }
  saveOfflineSnapshot();
  render(); toast("Rol güncellendi");
}
function normTrName(s) {
  return String(s || "").trim().replace(/\s+/g, " ").toLocaleLowerCase("tr-TR");
}
function makeAuditMeta(action, target) {
  const actorName = (S.profile && S.profile.full_name) || (S.user && (S.user.displayName || S.user.email)) || "Yönetici";
  const actorRole = formatRoleSummary(S.profile, myStaff());
  return {
    company_id: S.co,
    action,
    actor_uid: (S.user && S.user.id) || "",
    actor_name: actorName,
    actor_role: actorRole,
    target_type: (target && target.target_type) || "staff",
    target_id: (target && target.target_id) || "",
    target_name: (target && target.target_name) || "Personel",
    target_role: (target && target.target_role) || "",
    target_user_id: (target && target.target_user_id) || "",
    details: (target && target.details) || "",
    occurred_at: new Date().toISOString(),
  };
}
function pushLocalAuditLog(entry) {
  if (!entry) return;
  S.auditLogs = [entry, ...(S.auditLogs || []).filter(x => x.id !== entry.id)];
}
async function setUserOperationalDuty(id, dutyLabel) {
  if (!requireOnline() || !canManageUsers()) return;
  const u = S.profiles.find(x => x.id === id) || (S.user && S.user.id === id ? S.profile : null);
  if (!u) return;
  const existingLinked = S.allStaff.find(x => x.u === id) || null;
  if (!dutyLabel) {
    if (!existingLinked) return;
    const ok = await appConfirm(
      `${u.full_name || "Bu kullanıcı"} için operasyonel görev (${existingLinked.r}) kaldırılsın mı? Geçmiş uçuş ve evrak kayıtları silinmez; yalnızca aktif personel ve çizelge listesinden çıkarılır.`,
      { title: "Operasyonel Görevi Kaldır", confirmLabel: "Evet, Kaldır", danger: false }
    );
    if (!ok) { render(); return; }
    const auditMeta = makeAuditMeta("staff_duty_removed", {
      target_type: "staff",
      target_id: existingLinked.id,
      target_name: existingLinked.n || u.full_name || "Personel",
      target_role: existingLinked.r || "",
      target_user_id: id,
      details: u.username ? `Kullanıcı adı: @${u.username}` : "",
    });
    const savedLog = await AVDB.deleteStaffWithAudit(existingLinked.id, auditMeta);
    pushLocalAuditLog(savedLog);
    existingLinked.u = null;
    existingLinked.on = false;
    S.people = S.allStaff.filter(x => x.on);
    if (S.user && id === S.user.id) startUserAnnWatch();
    saveOfflineSnapshot();
    render();
    toast("Operasyonel görev kaldırıldı (geçmiş kayıtlar korundu)");
    return;
  }
  if (!ROLES.includes(dutyLabel)) return;
  const dbTitle = ROLE_TO_DB[dutyLabel] || "ground";
  let target = existingLinked;
  if (target) {
    await AVDB.updateStaff(target.id, { job_title: dbTitle, active: true, user_id: id });
    target.r = dutyLabel;
    target.on = true;
    target.u = id;
  } else {
    const key = normTrName(u.full_name);
    const unlinkedMatch = key ? S.allStaff.find(x => !x.u && normTrName(x.n) === key) : null;
    if (unlinkedMatch) {
      await AVDB.updateStaff(unlinkedMatch.id, { user_id: id, job_title: dbTitle, active: true });
      unlinkedMatch.u = id;
      unlinkedMatch.r = dutyLabel;
      unlinkedMatch.on = true;
      target = unlinkedMatch;
    } else {
      const created = await AVDB.addStaff(S.co, (u.full_name || "Personel").trim(), dbTitle, id);
      target = { id: created.id, n: created.full_name, r: dutyLabel, on: true, u: id, o: 9999 };
      S.allStaff.push(target);
    }
  }
  S.people = S.allStaff.filter(x => x.on);
  if (S.user && id === S.user.id) startUserAnnWatch();
  saveOfflineSnapshot();
  render();
  toast(
    isPilotRole(dutyLabel)
      ? `${u.full_name || "Kullanıcı"} "${dutyLabel}" olarak eklendi — artık çizelgede ve personel evraklarında görünür ✔`
      : `${u.full_name || "Kullanıcı"} "${dutyLabel}" olarak personel kayıtlarına bağlandı ✔`
  );
}
async function quickAddSelfAsPilot(dutyLabel) {
  if (!S.user || !S.user.id) return;
  await setUserOperationalDuty(S.user.id, dutyLabel === "Gözlemci Pilot" ? "Gözlemci Pilot" : "Pilot");
}
async function removeU(id) {
  if (!requireOnline() || !canManageUsers()) return;
  const u = S.profiles.find(x => x.id === id); if (!u) return;
  if (S.user && id === S.user.id) return;
  if (hasUserRole(u, "admin") && !isAdmin()) return;
  if (!(await appConfirm((u.full_name || "Bu kullanıcı") + " için şirkete erişim kaldırılsın mı? Giriş yapabilir ama hiçbir veriyi göremez.", { title: "Erişimi Kaldır", confirmLabel: "Evet, Kaldır" }))) return;
  const linkedStaff = S.allStaff.find(p => p.u === id) || null;
  const auditMeta = makeAuditMeta("user_access_removed", {
    target_type: "user",
    target_id: id,
    target_name: u.full_name || u.username || "Kullanıcı",
    target_role: formatRoleSummary(u, linkedStaff),
    target_user_id: id,
    details: u.username ? `Kullanıcı adı: @${u.username}` : (u.google_email ? `Google: ${u.google_email}` : ""),
  });
  const savedLog = await AVDB.removeUserProfile(id, auditMeta);
  pushLocalAuditLog(savedLog);
  await loadAll(); await loadAvatars().catch(() => {}); render(); toast("Erişim kaldırıldı");
}
async function approveJ(id) {
  if (!requireOnline() || !canManageUsers()) return;
  const req = (S.joins || []).find(x => x.id === id); if (!req) return;
  await AVDB.approveJoinRequest(req, ROLE_TO_DB[val("jb" + id)] || null);
  await loadAll(); await loadAvatars().catch(() => {}); render(); toast("Kullanıcı onaylandı");
}
async function rejectJ(id) {
  if (!requireOnline() || !canManageUsers() || !(await appConfirm("Bu başvuru reddedilsin mi?", { title: "Başvuruyu Reddet", confirmLabel: "Evet, Reddet" }))) return;
  await AVDB.rejectJoinRequest(id);
  S.joins = S.joins.filter(x => x.id !== id); render(); toast("Başvuru reddedildi");
}
const SLOT_CFG_STORAGE_KEY = "aviadox-slot-cfg-v1";
function getSlotSettings() {
  if (typeof SLOT !== "undefined" && typeof SLOT.getConfig === "function") {
    return SLOT.getConfig();
  }
  const def = { enabled: true, intervalMin: 2, preSunriseMin: 45, stopAfter: "08:00" };
  try {
    const raw = JSON.parse(localStorage.getItem(SLOT_CFG_STORAGE_KEY) || "null");
    if (!raw || typeof raw !== "object") return def;
    const stopOk = /^([01]?\d|2[0-3]):[0-5]\d$/.test(String(raw.stopAfter || "").trim());
    return {
      enabled: raw.enabled !== false,
      intervalMin: Math.max(1, Math.min(30, Math.round(Number(raw.intervalMin) || 2))),
      preSunriseMin: Math.max(0, Math.min(180, Math.round(raw.preSunriseMin == null || raw.preSunriseMin === "" ? 45 : Number(raw.preSunriseMin)))),
      stopAfter: stopOk ? String(raw.stopAfter).trim().padStart(5, "0") : "08:00",
    };
  } catch (_) {
    return def;
  }
}
function slotSettingsCard() {
  const c = getSlotSettings();
  const hasSlot = typeof SLOT !== "undefined";
  const statusHtml = hasSlot && typeof SLOT.scheduleStatusLine === "function"
    ? SLOT.scheduleStatusLine()
    : (c.enabled
      ? `🟢 Otomatik kontrol aktif · Gün doğumundan ${c.preSunriseMin} dk önce başlar, her ${c.intervalMin} dk kontrol eder (${esc(c.stopAfter)} sonrası tüm bölgeler Uçulmaz olunca durur)`
      : "⚪ Otomatik Slot kontrolü kapalı");
  const notifOn = hasSlot && typeof SLOT.isNotifOn === "function" && SLOT.isNotifOn();
  return `<div class="card" id="slot-cfg-card"><b>🚩 Slot Merkezi Kontrol Ayarları</b>
<div class="mu" style="margin:4px 0 10px">Kapadokya gün doğumundan önce belirlediğiniz dakikada başlar, seçtiğiniz sıklıkta doğrudan kontrol eder ve bitiş saatinden sonra tüm bölgeler Uçulmaz olunca durur.</div>
<label style="display:flex;align-items:center;gap:10px;font-size:15px;font-weight:600;margin-bottom:10px;cursor:pointer">
  <input id="sl-en" type="checkbox" ${c.enabled ? "checked" : ""} style="width:auto;margin:0;padding:0;transform:scale(1.2)">
  <span>Otomatik Slot kontrolü açık</span>
</label>
<div class="grid" style="margin-bottom:4px">
  <div><label class="mu" for="sl-int">Kontrol sıklığı (dk)</label><input id="sl-int" type="number" min="1" max="30" inputmode="numeric" value="${c.intervalMin}"></div>
  <div><label class="mu" for="sl-pre">Gün doğumundan önce (dk)</label><input id="sl-pre" type="number" min="0" max="180" inputmode="numeric" value="${c.preSunriseMin}"></div>
</div>
<label class="mu" for="sl-stop">Bitiş kontrol saati (TR — tüm bölgeler Uçulmaz olunca dur)</label>
<input id="sl-stop" type="time" value="${esc(c.stopAfter)}">
<div class="mu" style="margin:2px 0 10px;padding:8px 10px;border-radius:8px;background:var(--bg)">${statusHtml}</div>
<button onclick="saveSlotSettings()">Kaydet</button>
${hasSlot ? `<div style="display:flex;gap:8px;flex-wrap:wrap">
  <button class="sec" style="flex:1;min-width:140px" onclick="run(toggleSlotNotif)">${notifOn ? "🔕 Bildirimleri Kapat" : "🔔 Bildirimleri Aç"}</button>
  <button class="sec" style="flex:1;min-width:140px" onclick="SLOT.testNotif()">🔔 Test Bildirimi</button>
  <button class="sec" style="flex:1;min-width:140px" onclick="SLOT.refresh()">↻ Şimdi Kontrol Et</button>
</div>` : ""}
</div>`;
}
function saveSlotSettings() {
  const enEl = document.getElementById("sl-en");
  const intEl = document.getElementById("sl-int");
  const preEl = document.getElementById("sl-pre");
  const stopEl = document.getElementById("sl-stop");
  if (!enEl || !intEl || !preEl || !stopEl) return;
  const next = {
    enabled: !!enEl.checked,
    intervalMin: Math.max(1, Math.min(30, Math.round(Number(intEl.value) || 2))),
    preSunriseMin: Math.max(0, Math.min(180, Math.round(preEl.value === "" ? 45 : Number(preEl.value)))),
    stopAfter: /^([01]?\d|2[0-3]):[0-5]\d$/.test(String(stopEl.value || "").trim()) ? String(stopEl.value).trim().padStart(5, "0") : "08:00",
  };
  if (typeof SLOT !== "undefined" && typeof SLOT.saveCfg === "function") {
    SLOT.saveCfg(next);
    if (next.enabled && typeof SLOT.windowState === "function" && SLOT.windowState(Date.now()).phase === "active") {
      SLOT.refresh().catch(() => {});
    }
  } else {
    try { localStorage.setItem(SLOT_CFG_STORAGE_KEY, JSON.stringify(next)); } catch (_) {}
  }
  render();
  toast(next.enabled ? `Slot kontrolü kaydedildi (her ${next.intervalMin} dk · gün doğumu − ${next.preSunriseMin} dk)` : "Otomatik Slot kontrolü kapatıldı");
}
async function toggleSlotNotif() {
  if (typeof SLOT === "undefined") return;
  const on = typeof SLOT.isNotifOn === "function" && SLOT.isNotifOn();
  if (on) await SLOT.off();
  else await SLOT.on();
  render();
}
function backupRestoreCard() {
  return `<div class="card"><b>💾 Yedekleme ve Geri Yükleme</b>
<div class="mu" style="margin:6px 0 10px">Şirketinizin tüm operasyon verilerini (personel, şirket ve personel evrakları, balonlar, balon evrakları, bakım kayıtları, uçuş ve çalışma çizelgeleri, eğitimler, online sınavlar, şirket duyuruları, logo ve KML) tek JSON dosyası olarak yedekleyebilirsiniz.</div>
<button type="button" onclick="run(exportCompanyBackupJson)">⬇️ Tüm Verileri Yedekle (JSON İndir)</button>
<div style="border-top:1px solid var(--bd);margin:14px 0 10px;padding-top:10px">
  <b>📤 Yedekten Geri Yükle (Yalnızca Eksikler)</b>
  <div class="mu" style="margin:6px 0 8px">AviaDoX tam yedeği veya eski Supabase JSON yedeği yükleyebilirsiniz. Mevcut kayıtlara dokunulmaz, yalnızca eksik olan yeni kayıtlar eklenir.</div>
  <input id="bk-imp" type="file" accept=".json,application/json">
  <button type="button" class="sec" onclick="run(restoreCompanyBackupJson)">📥 Yedekten Eksik Kayıtları Yükle</button>
</div></div>`;
}
async function downloadJsonFile(filename, jsonString) {
  const cap = window.Capacitor;
  const isNative = !!(cap && cap.isNativePlatform && cap.isNativePlatform());
  if (isNative && cap.Plugins && cap.Plugins.Filesystem) {
    try {
      const fs = cap.Plugins.Filesystem;
      const res = await fs.writeFile({
        path: filename,
        data: jsonString,
        directory: "CACHE",
        encoding: "utf8",
      });
      if (cap.Plugins.Share && typeof cap.Plugins.Share.share === "function") {
        await cap.Plugins.Share.share({
          title: filename,
          url: res.uri,
          dialogTitle: "Yedeği Kaydet veya Paylaş",
        });
        return;
      }
    } catch (_) {}
  }
  const blob = new Blob([jsonString], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 1500);
}
async function exportCompanyBackupJson() {
  if (!requireOnline() || !isAdmin()) return;
  const data = await AVDB.exportCompanyBackup(S.co);
  const safeCo = String((S.company && S.company.name) || "Sirket").replace(/[^A-Za-z0-9ÇĞİÖŞÜçğıöşü_-]+/g, "_").slice(0, 40) || "Sirket";
  const fileName = `AviaDoX-Yedek-${safeCo}-${fd(new Date())}.json`;
  await downloadJsonFile(fileName, JSON.stringify(data, null, 2));
  toast(`Yedek hazırlandı: ${fileName}`);
}
async function restoreCompanyBackupJson() {
  if (!requireOnline() || !isAdmin()) return;
  const f = fileOf("bk-imp");
  if (!f) return toast("Lütfen JSON yedek dosyasını seçin.", true);
  const txt = await f.text();
  let parsed;
  try { parsed = JSON.parse(txt); } catch (_) { return toast("Geçersiz JSON dosyası.", true); }
  const ok = await appConfirm(
    "Seçilen yedek dosyasındaki yalnızca eksik olan yeni kayıtlar şirketinize eklenecektir. Mevcut kayıtlarınıza dokunulmaz. Devam edilsin mi?",
    { title: "Yedekten Geri Yükle", confirmLabel: "Evet, Eksikleri Yükle", danger: false }
  );
  if (!ok) return;
  const res = await AVDB.restoreCompanyBackup(S.co, S.user.id, parsed);
  const inp = document.getElementById("bk-imp");
  if (inp) inp.value = "";
  await loadAll();
  S.trLoaded = false;
  await loadLogo().catch(() => {});
  render();
  toast(`Geri yükleme tamamlandı: ${res.totalAdded} yeni kayıt eklendi, ${res.totalSkipped} mevcut kayıt korundu.`);
}
function issueReportCard() {
  const queued = (typeof AVERR !== "undefined" && typeof AVERR.getQueueCount === "function") ? AVERR.getQueueCount() : 0;
  return `<div class="card"><b>🛠️ Sorun Bildir</b>
<div class="mu" style="margin:6px 0 10px">Uygulamada karşılaştığınız hata, yavaşlık veya aksaklıkları doğrudan AviaDoX teknik yönetimine iletin.${S.demo ? " (Tanıtım demosunda bildirimler gönderilmez.)" : ""}</div>
<label class="mu" for="ir-cat">Kategori</label>
<select id="ir-cat">
  <option value="Uygulama Hatası / Çökme">Uygulama Hatası / Çökme</option>
  <option value="Uçuş Kaydı / GPX">Uçuş Kaydı / GPX</option>
  <option value="Slot Merkezi / Hava Durumu">Slot Merkezi / Hava Durumu</option>
  <option value="Online Sınav">Online Sınav</option>
  <option value="Evrak / Bakım / Çizelge">Evrak / Bakım / Çizelge</option>
  <option value="Diğer">Diğer</option>
</select>
<label class="mu" for="ir-title">Konu Başlığı</label>
<input id="ir-title" maxlength="140" placeholder="Örn. Slot Merkezi ekranı açılmıyor">
<label class="mu" for="ir-msg">Açıklama</label>
<textarea id="ir-msg" rows="3" maxlength="950" placeholder="Hangi ekranda ne yaptığınızı ve aldığınız uyarıyı kısaca yazın…"></textarea>
<button type="button" onclick="run(submitIssueReport)">Sorun Bildirimi Gönder</button>
${queued ? `<div class="mu" style="margin-top:6px;font-size:12px">Çevrimdışı kuyrukta bekleyen ${queued} kayıt var; bağlantı sağlanınca otomatik gönderilecek.</div>` : ""}
</div>`;
}

async function submitIssueReport() {
  if (S.demo) return toast("Tanıtım demosunda sorun bildirimi gönderilmez.", true);
  if (typeof AVERR === "undefined" || typeof AVERR.submitUserReport !== "function") {
    return toast("Sorun bildirimi modülü hazır değil.", true);
  }
  const category = val("ir-cat") || "Diğer";
  const title = val("ir-title").trim();
  const message = val("ir-msg").trim();
  const res = await AVERR.submitUserReport({ category, title, message });
  const tEl = document.getElementById("ir-title");
  const mEl = document.getElementById("ir-msg");
  if (tEl) tEl.value = "";
  if (mEl) mEl.value = "";
  toast(res && res.queued
    ? "İnternet yok — sorun bildiriminiz kuyruğa alındı, bağlantı gelince iletilecek."
    : "Sorun bildiriminiz yöneticilere iletildi ✔");
}

function akQuickLinks() {
  const subs = akSubItems();
  if (!subs.length) return "";
  return `<div class="pl-quick-links">${subs.map(sub =>
    `<button type="button" class="sec" onclick="S.tab='${sub[0]}';S.akMenuOpen=true;render()">${sub[1]} ${sub[2]}</button>`
  ).join("")}</div>`;
}

function setView() {
  const adm = isAdmin();
  const demoCard = S.demo
    ? `<div class="card" style="border-color:var(--pr)"><b>🚀 Tanıtım Demosu</b><div class="mu" style="margin:6px 0">Örnek Kapadokya balon işletmesi verileriyle geziniyorsunuz. Hiçbir değişiklik veritabanına yazılmaz.</div><button onclick="exitDemoMode()">Giriş Ekranına Dön</button></div>`
    : "";
  const licCard = !S.offlineGuest && S.company && S.company.daily_slot_limit
    ? `<div class="card"><b>🎈 Şirket Lisans &amp; Slot Bilgisi</b>
<div class="row" style="margin-top:8px"><span class="mu">Slot Sayısı</span><b>${esc(S.company.daily_slot_limit)}</b></div>
<div class="row" style="margin-top:6px"><span class="mu">Faturalandırma dönemi</span><b>Yıllık</b></div>
${adm && S.company.annual_price != null ? `<div class="row" style="margin-top:6px"><span class="mu">Yıllık lisans tutarı</span><b>${esc(fmtMoney(S.company.annual_price, S.company.currency || "TRY"))} / yıl</b></div>` : ""}
<div class="mu" style="margin-top:8px;font-size:12px">Slot sayısı ve yıllık lisans değişiklikleri AviaDoX Platform Yöneticisi tarafından yapılır.</div></div>`
    : "";
  const logoCard = !S.offlineGuest && adm
    ? `<div class="card"><b>🖼️ Şirket logosu</b><div class="mu" style="margin:4px 0 8px">Panelde görünür. PNG veya JPG, en fazla 2 MB.</div><input id="lg" type="file" accept="image/*"><button onclick="run(setLogo)">Logoyu yükle</button></div>`
    : "";
  const backupCard = !S.offlineGuest && adm && !S.demo ? backupRestoreCard() : "";
  const privacyCard = `<div class="card"><b>🔒 Gizlilik</b><div class="mu" style="margin:6px 0">Hangi verileri neden işlediğimizi ve haklarını okuyabilirsin.</div><button class="sec" onclick="privPage(render,'pol')">Gizlilik Politikası</button><button class="sec" onclick="privPage(render,'ayd')">KVKK Aydınlatma Metni</button><button class="sec" onclick="privPage(render,'riza')">Açık Rıza Beyanı</button></div>`;
  return `<div style="margin-top:14px">${demoCard}${akQuickLinks()}${licCard}${logoCard}${I18N.controls(false)}${backupCard}${privacyCard}</div>`;
}

function unlinkedStaffCard() {
  if (!canDeleteStaff()) return "";
  const unlinked = (S.people || []).filter(p => !p.u);
  if (!unlinked.length) return "";
  return `<div class="card"><b>👥 Hesaba Bağlı Olmayan Personeller (${unlinked.length})</b><div class="mu" style="margin:6px 0">Giriş hesabı bağlı olmayan aktif personel kayıtlarını buradan çıkarabilirsiniz. Geçmiş çizelge kayıtları ve yüklenmiş evrakları arşivde saklanır.</div>${unlinked.map(p => `<div class="row" style="border-top:1px solid var(--bd);padding:10px 0;gap:10px"><div><b>${esc(p.n)}</b><div class="mu" style="font-size:13px">${esc(p.r)} · giriş hesabı bağlı değil</div></div><button type="button" class="btn-del-staff" onclick="run(()=>delP('${jsEsc(p.id)}'))">ÇIKAR/SİL</button></div>`).join("")}</div>`;
}

function setUsersView() {
  if (!canViewUsersTab()) return setView();
  const addInfo = canManageUsers()
    ? `<div class="card"><b>👤 Yeni kullanıcı ekleme</b><div class="mu" style="margin-top:6px">Çalışanlar giriş ekranında "Mevcut şirkete katıl" bölümünden şirketi seçerek başvurur. Personel sekmesindeki Katılım istekleri bölümünden onaylarsın.</div></div>`
    : "";
  const auditShortcut = canViewAuditLogs()
    ? `<div class="card audit-shortcut-card"><div class="row" style="gap:10px;flex-wrap:wrap"><div><b>📋 Denetim Kaydı (Audit Log)</b><div class="mu" style="font-size:13px;margin-top:3px">Personel silme ve erişim kaldırma işlemlerinin tarih, saat ve yönetici kayıtlarını görüntüleyin.</div></div><button type="button" class="sec" style="width:auto;margin:0;white-space:nowrap" onclick="S.tab='ak_a';S.akMenuOpen=true;render()">📋 Kayıtları Gör</button></div></div>`
    : "";
  return `<div style="margin-top:14px">${addInfo}${usersCard()}${unlinkedStaffCard()}${auditShortcut}</div>`;
}

async function loadAuditLogs(force) {
  if (!fbReady() || S.offline || S.demo || !canViewAuditLogs() || !S.co) return;
  if (S.auditLoading && !force) return;
  S.auditLoading = true;
  if (S.tab === "ak_a") render();
  try {
    const rows = await AVDB.listAuditLogs(S.co);
    S.auditLogs = Array.isArray(rows) ? rows : [];
    S.auditLoaded = true;
    S.auditErr = "";
  } catch (e) {
    S.auditErr = errMsg(e);
    S.auditLoaded = true;
  }
  S.auditLoading = false;
  if (S.tab === "ak_a") render();
}

function fmtAuditDateTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso).slice(0, 19).replace("T", " ");
  const pad = n => String(n).padStart(2, "0");
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function auditActionMeta(action) {
  if (action === "staff_deleted") return { label: "Personel Silindi", cls: "is-del" };
  if (action === "user_access_removed") return { label: "Erişim Kaldırıldı", cls: "is-warn" };
  if (action === "staff_duty_removed") return { label: "Görev Kaldırıldı", cls: "is-muted" };
  return { label: action || "İşlem", cls: "is-muted" };
}

function filteredAuditLogs() {
  const q = String(S.auditSearch || "").trim().toLocaleLowerCase("tr-TR");
  const act = S.auditAction || "all";
  return (S.auditLogs || []).filter(row => {
    if (act !== "all" && row.action !== act) return false;
    if (!q) return true;
    const hay = [row.actor_name, row.actor_role, row.target_name, row.target_role, row.details]
      .filter(Boolean).join(" ").toLocaleLowerCase("tr-TR");
    return hay.includes(q);
  });
}

function setAuditSearch(v) {
  S.auditSearch = String(v || "");
  const listEl = document.getElementById("audit-list-host");
  if (listEl) {
    listEl.innerHTML = renderAuditLogsBody();
  } else {
    render();
  }
}

function exportAuditLogsCsv() {
  const rows = filteredAuditLogs();
  if (!rows.length) return toast("Dışa aktarılacak denetim kaydı yok.", true);
  const escCsv = s => '"' + String(s == null ? "" : s).replace(/"/g, '""') + '"';
  const header = ["Tarih/Saat", "İşlem", "İşlemi Yapan Yönetici", "Yönetici Yetkisi", "Silinen / İşlem Yapılan Personel", "Personel Görevi", "Detay"];
  const lines = [header.map(escCsv).join(",")];
  rows.forEach(r => {
    lines.push([
      fmtAuditDateTime(r.created_at || r.occurred_at),
      auditActionMeta(r.action).label,
      r.actor_name || "",
      r.actor_role || "",
      r.target_name || "",
      r.target_role || "",
      r.details || "",
    ].map(escCsv).join(","));
  });
  const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `aviadox-denetim-kaydi-${fd(new Date())}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  toast("Denetim kaydı CSV olarak indirildi ✔");
}

function renderAuditLogsBody() {
  if (S.auditLoading && !S.auditLoaded) {
    return `<div class="mu" style="padding:18px 4px">Denetim kayıtları yükleniyor…</div>`;
  }
  if (S.auditErr) {
    return `<div class="mu" style="padding:14px 4px;color:var(--er)">Kayıtlar yüklenemedi: ${esc(S.auditErr)}</div>`;
  }
  const rows = filteredAuditLogs();
  if (!rows.length) {
    return `<div class="mu" style="padding:18px 4px">${(S.auditLogs || []).length ? "Arama/filtre ile eşleşen denetim kaydı bulunamadı." : "Henüz denetim kaydı bulunmuyor. Yöneticiler personel sildiğinde veya erişim kaldırdığında burada otomatik olarak kaydedilir."}</div>`;
  }
  const tableRows = rows.map(r => {
    const am = auditActionMeta(r.action);
    const dt = fmtAuditDateTime(r.created_at || r.occurred_at);
    return `<tr>
      <td class="audit-col-time">${esc(dt)}</td>
      <td><span class="audit-badge ${am.cls}">${esc(am.label)}</span></td>
      <td><div class="audit-primary">${esc(r.actor_name || "Yönetici")}</div><div class="audit-sub">${esc(r.actor_role || "")}</div></td>
      <td><div class="audit-primary">${esc(r.target_name || "Personel")}</div><div class="audit-sub">${esc([r.target_role, r.details].filter(Boolean).join(" · "))}</div></td>
    </tr>`;
  }).join("");
  const mobileCards = rows.map(r => {
    const am = auditActionMeta(r.action);
    const dt = fmtAuditDateTime(r.created_at || r.occurred_at);
    return `<div class="audit-m-item">
      <div class="row" style="gap:8px;margin-bottom:6px">
        <span class="audit-badge ${am.cls}">${esc(am.label)}</span>
        <span class="audit-col-time">${esc(dt)}</span>
      </div>
      <div class="audit-m-row"><span class="mu">Yönetici:</span> <b>${esc(r.actor_name || "Yönetici")}</b>${r.actor_role ? ` <span class="mu">(${esc(r.actor_role)})</span>` : ""}</div>
      <div class="audit-m-row"><span class="mu">Personel:</span> <b>${esc(r.target_name || "Personel")}</b>${r.target_role ? ` <span class="mu">· ${esc(r.target_role)}</span>` : ""}</div>
      ${r.details ? `<div class="audit-sub" style="margin-top:3px">${esc(r.details)}</div>` : ""}
    </div>`;
  }).join("");
  return `<div class="audit-table-wrap">
    <table class="audit-table">
      <thead><tr><th>Tarih &amp; Saat</th><th>İşlem</th><th>İşlemi Yapan Yönetici</th><th>Silinen / İşlem Yapılan Personel</th></tr></thead>
      <tbody>${tableRows}</tbody>
    </table>
  </div>
  <div class="audit-mobile-list">${mobileCards}</div>`;
}

function setAuditLogView() {
  if (!canViewAuditLogs()) return setView();
  const total = (S.auditLogs || []).length;
  const delCount = (S.auditLogs || []).filter(x => x.action === "staff_deleted").length;
  return `<div style="margin-top:14px">
    <div class="card">
      <div class="row" style="gap:10px;flex-wrap:wrap">
        <div>
          <b>📋 Denetim Kaydı (Audit Log)</b>
          <div class="mu" style="margin-top:4px;font-size:13px">Yöneticilerin personel silme ve erişim kaldırma işlemleri değiştirilemez biçimde kayıt altına alınır.</div>
        </div>
        <div class="audit-head-acts">
          <button type="button" class="sec" onclick="run(()=>loadAuditLogs(true))" ${S.auditLoading ? "disabled" : ""}>↻ Yenile</button>
          <button type="button" class="sec" onclick="exportAuditLogsCsv()">⬇️ CSV İndir</button>
        </div>
      </div>
      <div class="audit-stats">
        <span class="audit-stat-pill">Toplam kayıt: <b>${total}</b></span>
        <span class="audit-stat-pill is-del">Personel silme: <b>${delCount}</b></span>
      </div>
      <div class="audit-bar">
        <input type="search" value="${esc(S.auditSearch || "")}" placeholder="Yönetici veya personel adı ara…" oninput="setAuditSearch(this.value)">
        <select onchange="S.auditAction=this.value;render()">
          <option value="all"${S.auditAction === "all" ? " selected" : ""}>Tüm işlemler</option>
          <option value="staff_deleted"${S.auditAction === "staff_deleted" ? " selected" : ""}>Personel Silindi</option>
          <option value="user_access_removed"${S.auditAction === "user_access_removed" ? " selected" : ""}>Erişim Kaldırıldı</option>
          <option value="staff_duty_removed"${S.auditAction === "staff_duty_removed" ? " selected" : ""}>Görev Kaldırıldı</option>
        </select>
      </div>
      <div id="audit-list-host">${renderAuditLogsBody()}</div>
    </div>
  </div>`;
}

function setProfileView() {
  if (S.offlineGuest) return setView();
  const curU = (fbReady() && AVDB.currentUser()) || S.user || {};
  const gLinked = !!curU.googleLinked;
  const pLinked = curU.passwordLinked !== false;
  const gEmail = curU.googleEmail || (gLinked ? curU.email : "");
  const photoCard = `<div class="card"><b>📷 Profil fotoğrafım</b><div style="display:flex;align-items:center;gap:14px;margin:10px 0">${avatarBox(84)}<div class="mu">Panelde sadece senin hesabında görünür. Kare kırpılır ve küçültülür.</div></div><input id="av" type="file" accept="image/*"><button onclick="run(setAvatar)">Fotoğrafı yükle</button>${S.avatarUrl ? '<button class="sec" onclick="run(delAvatar)">Fotoğrafı kaldır</button>' : ""}</div>`;
  const googleCard = !S.demo
    ? `<div class="card"><b>🔗 Google Hesabı Bağlantısı</b>
<div class="mu" style="margin:6px 0 10px">${gLinked
  ? `Bağlı Google hesabı: <b>${esc(gEmail || curU.email)}</b>. Giriş ekranında "Google ile Giriş Yap" düğmesiyle hesabına tek tıkla girebilirsin.`
  : `Kullanıcı adın ve parolanın yanında Google hesabını bağlayarak tek tıkla giriş yapabilirsin.`}</div>
${gLinked
  ? `${!pLinked ? `<div class="mu" style="margin:0 0 8px;font-size:12px;color:var(--wa)">Google bağlantısını kaldırmak için önce aşağıdan hesabına bir parola belirlemelisin.</div>` : ""}<button type="button" class="x" id="unlink-g-btn" onclick="run(doUnlinkGoogle)">Google Bağlantısını Kaldır</button>`
  : `<button type="button" class="btn-google" id="link-g-btn" onclick="run(doLinkGoogle)">${GOOGLE_ICON}<span>Google Hesabını Bağla</span></button>`}
</div>`
    : "";
  const pwTitle = !pLinked && !S.demo ? "🔑 Parola belirle" : "🔑 Parolamı değiştir";
  const pwBtn = !pLinked && !S.demo ? "Parolayı kaydet" : "Parolayı değiştir";
  const pwCard = `<div class="card"><b>${pwTitle}</b><div style="height:8px"></div>
<input id="pw1" type="password" placeholder="Yeni parola (en az 8 karakter)" autocomplete="new-password"><input id="pw2" type="password" placeholder="Yeni parola (tekrar)" autocomplete="new-password"><button onclick="run(changePw)">${pwBtn}</button></div>`;
  const accCard = `<div class="card"><b>ℹ️ Hesap</b><div class="mu" style="margin-top:6px">${esc(S.user.email)}<br>${esc(S.company.name)} · ${esc(formatRoleSummary(S.profile, myStaff()))}<br>Altyapı: ${S.demo ? "AviaDoX Tanıtım Demosu (Bellek İçi)" : "Google Firebase"}</div></div>`;
  const delCard = !S.demo
    ? `<div class="card"><b>🗑 Hesabımı sil</b><div class="mu" style="margin:6px 0">Giriş hesabın, profilin, fotoğrafın ve uçuş kayıtların kalıcı olarak silinir. Geri alınamaz. Personel kaydın ve evraklar işletmeye aittir, yöneticin siler. Şirketin tek yöneticisiysen önce başka birini yönetici yap.</div><input id="dx" placeholder="Onay için SİL yaz" autocapitalize="characters"><button class="x" onclick="run(deleteAccount)">Hesabımı kalıcı olarak sil</button></div>`
    : "";
  return `<div style="margin-top:14px">${photoCard}${googleCard}${pwCard}${accCard}${delCard}</div>`;
}

function setSlotView() {
  return `<div style="margin-top:14px">${slotSettingsCard()}</div>`;
}

function setFlightLogView() {
  if (S.offlineGuest) {
    return `<div style="margin-top:14px"><div class="card"><b>📡 Çevrimdışı Mod</b><div class="mu" style="margin:6px 0">Şu an internet bağlantısı olmadan yalnızca yerel Flight Log (GPX) kaydı kullanıyorsunuz. İnternet bağlandığında hesabınızla giriş yapabilirsiniz.</div><button onclick="tryReconnect()">↻ Çevrimiçi Girişe Geç</button></div></div>`;
  }
  if (S.demo) {
    return `<div style="margin-top:14px"><div class="card"><b>📡 Çevrimdışı Giriş ve GPX Senkronu</b><div class="mu" style="margin:6px 0">Tanıtım demosunda çevrimdışı oturum ve GPX bulut senkronizasyonu devre dışıdır.</div></div></div>`;
  }
  return `<div style="margin-top:14px"><div class="card"><b>📡 Çevrimdışı Giriş ve GPX Senkronu</b><div class="mu" style="margin:6px 0">${hasOfflineCredential(S.user.id) ? "Bu cihazda çevrimdışı kullanıcı adı/parola doğrulaması aktif (parola düz metin olarak saklanmaz, güvenli özet kullanılır). İnternet gelince bekleyen GPX uçuş kayıtları otomatik sunucuya yüklenir." : "Çevrimdışı giriş için bu cihazda internet varken bir kez kullanıcı adı ve parolanızla giriş yapmanız yeterlidir."}</div><button class="sec" onclick="run(()=>syncOfflineFlightsNow(true))">🔄 Bekleyen GPX Kayıtlarını Senkronize Et</button>${hasOfflineCredential(S.user.id) ? '<button class="x" onclick="clearDeviceOfflineData()">🧹 Bu Cihazdan Çevrimdışı Girişi Sil</button>' : ""}</div></div>`;
}

function setIssueView() {
  if (S.offlineGuest) return setView();
  return `<div style="margin-top:14px">${issueReportCard()}</div>`;
}

/* ---------- işlemler ---------- */
async function up(k) {
  if (!requireOnline()) return;
  const f = fileOf("f"), type = val("t"), exp = val("d");
  const person = isMgr() ? S.people[S.person] : myStaff();
  if (k === "co" && !canEditCo()) return;
  if (k === "pe") {
    if (!person) return toast("Önce personel ekleyin.", true);
    if (!canEditPDoc(person) && person.u !== S.user.id) return;
  }
  if (!f) return toast("Lütfen bir dosya seçin.", true);
  const stored = await AVDB.fileToStoredData(f);
  const data = await AVDB.addDocument({
    company_id: S.co,
    scope: k === "co" ? "company" : "staff",
    staff_id: k === "pe" ? person.id : "",
    doc_type: type,
    expires_on: exp || "",
    file_name: f.name,
    file_mime: stored.mime,
    file_data: stored.dataUrl,
    uploaded_by: S.user.id,
  });
  S.docs.push({ id: data.id, k, sid: data.staff_id || null, t: type, d: data.expires_on || "", f: f.name, mime: stored.mime, data: stored.dataUrl });
  saveOfflineSnapshot();
  render(); toast("Evrak yüklendi");
}
async function viewDoc(id) {
  const d = S.docs.find(x => x.id === id); if (!d) return;
  if (!d.data) { toast("Evrak içeriği çevrimdışı önbellekte yok; internete bağlanın.", true); return; }
  await AVDB.openStoredFile(d.data, d.f || d.t, d.mime);
}
async function delDoc(id) {
  if (!requireOnline()) return;
  const d = S.docs.find(x => x.id === id);
  if (!d || !canDelDoc(d) || !(await appConfirm("Bu evrak silinsin mi? Geri alınamaz.", { title: "Evrakı Sil", confirmLabel: "Evet, Sil" }))) return;
  await AVDB.deleteDocument(id);
  S.docs = S.docs.filter(x => x.id !== id);
  saveOfflineSnapshot();
  render(); toast("Evrak silindi");
}
async function addP() {
  if (!requireOnline() || !canEditStaffRec(null)) return;
  const n = val("pn").trim(); if (!n) return toast("İsim girin.", true);
  const groundOnly = hasRole("ground_mgr") && !hasAnyRole(["admin", "quality_mgr"]);
  const roleVal = groundOnly ? "Yer Ekibi" : val("pr");
  const data = await AVDB.addStaff(S.co, n, ROLE_TO_DB[roleVal] || "ground");
  const x = { id: data.id, n: data.full_name, r: ROLE_FROM_DB[data.job_title] || "Yer Ekibi", on: true, u: null, o: 9999 };
  S.allStaff.push(x); S.people.push(x); S.person = S.people.length - 1; S.pv = 1; S.pt = null;
  saveOfflineSnapshot();
  render(); toast("Eklendi");
}
async function delP(staffId) {
  if (!requireOnline()) return;
  const x = staffId ? S.people.find(p => p.id === staffId) : S.people[S.person];
  if (!x || !canDeleteStaff()) return;
  if (!(await appConfirm(x.n + " personel listesinden silinsin mi? Geçmiş çizelge kayıtları ve yüklenmiş evrakları arşivde saklanır.", { title: "Personeli Sil", confirmLabel: "Evet, Sil" }))) return;
  const linkedProfile = x.u ? (S.profiles || []).find(u => u.id === x.u) : null;
  const details = linkedProfile
    ? (linkedProfile.username ? `Bağlı hesap: @${linkedProfile.username}` : (linkedProfile.google_email ? `Bağlı Google: ${linkedProfile.google_email}` : "Giriş hesabı bağlıydı"))
    : "Giriş hesabı bağlı değildi";
  const auditMeta = makeAuditMeta("staff_deleted", {
    target_type: "staff",
    target_id: x.id,
    target_name: x.n || "Personel",
    target_role: x.r || "",
    target_user_id: x.u || "",
    details,
  });
  const savedLog = await AVDB.deleteStaffWithAudit(x.id, auditMeta);
  pushLocalAuditLog(savedLog);
  x.on = false;
  x.u = null;
  const allRec = S.allStaff.find(p => p.id === x.id);
  if (allRec) { allRec.on = false; allRec.u = null; }
  S.people = S.people.filter(p => p.on);
  S.person = 0; S.pv = 0;
  saveOfflineSnapshot();
  render(); toast("Personel silindi");
}
async function addB() {
  if (!requireOnline() || !canEditMaint()) return;
  const r = val("br").trim(); if (!r) return toast("Tescil girin.", true);
  const data = await AVDB.addBalloon({
    company_id: S.co,
    registration: r,
    hours_since_100h: Math.max(0, parseFloat(val("bh")) || 0),
    total_hours: Math.max(0, parseFloat(val("bt")) || 0),
    annual_due: val("ba") || "",
  });
  S.balloons.push(mapB(data));
  saveOfflineSnapshot();
  render(); toast("Balon eklendi");
}
async function delB(id) {
  if (!requireOnline()) return;
  const b = S.balloons.find(x => x.id === id);
  if (!canEditMaint() || !b || !(await appConfirm(b.r + " balonu listeden çıkarılsın mı?", { title: "Balonu Çıkar", confirmLabel: "Evet, Çıkar" }))) return;
  const bdocIds = (S.bdocs || []).filter(x => x.b === id).map(x => x.id);
  for (const did of bdocIds) {
    await AVDB.deleteBalloonDoc(did).catch(() => {});
  }
  await AVDB.deleteBalloon(id);
  S.bdocs = (S.bdocs || []).filter(x => x.b !== id);
  S.balloons = S.balloons.filter(x => x.id !== id); S.bal = null;
  saveOfflineSnapshot();
  render();
}
async function patchBalloon(id, fields, local) {
  if (!requireOnline() || !canEditMaint()) return false;
  const target = S.balloons.find(x => x.id === id);
  if (!target) return false;
  await AVDB.updateBalloon(id, fields);
  Object.assign(target, local);
  saveOfflineSnapshot();
  render();
  return true;
}
async function addM() {
  if (!requireOnline() || !canEditMaint()) return;
  const w = val("mw").trim(), d = val("md"), bid = val("mb"), b = S.balloons.find(x => x.id === bid);
  if (!b || !w || !d) return toast("Balon, yapılan bakım ve tarih gerekli.", true);
  const data = await AVDB.addMaintenanceLog({ company_id: S.co, balloon_id: bid, balloon_reg: b.r, work: w, kind: val("mk"), done_on: d });
  S.mlogs.push(mapM(data)); S.bm = d.slice(0, 7);
  saveOfflineSnapshot();
  render(); toast("Bakım kaydı eklendi");
}
async function saveM(id) {
  if (!requireOnline() || !canEditMaint()) return;
  const w = val("xw").trim(), d = val("xd"), bid = val("xb"), b = S.balloons.find(x => x.id === bid);
  if (!b || !w || !d) return toast("Balon, yapılan bakım ve tarih gerekli.", true);
  const data = await AVDB.updateMaintenanceLog(id, { balloon_id: bid, balloon_reg: b.r, work: w, kind: val("xk"), done_on: d });
  const cur = S.mlogs.find(x => x.id === id);
  if (cur) Object.assign(cur, mapM(data));
  S.bm = d.slice(0, 7); S.editM = null;
  saveOfflineSnapshot();
  render(); toast("Kayıt güncellendi");
}
async function delM(id) {
  if (!requireOnline() || !canEditMaint() || !(await appConfirm("Bu bakım kaydı silinsin mi?", { title: "Bakım Kaydını Sil", confirmLabel: "Evet, Sil" }))) return;
  await AVDB.deleteMaintenanceLog(id);
  S.mlogs = S.mlogs.filter(x => x.id !== id); S.editM = null;
  saveOfflineSnapshot();
  render(); toast("Kayıt silindi");
}
async function autoLog(id, work, d) {
  try {
    const b = S.balloons.find(x => x.id === id); if (!canEditMaint() || !b) return;
    const data = await AVDB.addMaintenanceLog({ company_id: S.co, balloon_id: id, balloon_reg: b.r, work, kind: "preventive", done_on: d });
    S.mlogs.push(mapM(data));
  } catch (e) { console.warn("bakım kaydı eklenemedi", e); }
}
async function saveB(id) {
  if (!requireOnline() || !canEditMaint()) return;
  const r = val("er").trim(); if (!r) return toast("Tescil boş olamaz.", true);
  const num = k => Math.max(0, parseFloat(val(k)) || 0), tx = k => val(k).trim(), dt = k => val(k) || "";
  const f = { registration: r, total_hours: num("et"), hours_since_100h: num("eh"), last_maint_date: dt("el"), annual_due: dt("ea"), arc_start: dt("ec"), temp_sensor_code: tx("es"), brand: tx("eb"), model: tx("em"), fuel_tanks: tx("ef"), burner_serial: tx("eu"), insurance_start: dt("ei") };
  const data = await AVDB.updateBalloon(id, f);
  const cur = S.balloons.find(x => x.id === id);
  if (cur) Object.assign(cur, mapB(data));
  saveOfflineSnapshot();
  render(); toast("Balon bilgileri kaydedildi");
}
async function addH(id) {
  if (!requireOnline() || !canEditMaint()) return;
  const v = parseFloat(val("fh" + id)); if (!(v > 0)) return;
  const b = S.balloons.find(x => x.id === id); if (!b) return;
  const nh = r1(b.h + v), nt = r1(b.t + v);
  await patchBalloon(id, { hours_since_100h: nh, total_hours: nt }, { h: nh, t: nt });
}
async function done100(id) {
  if (!requireOnline() || !canEditMaint()) return;
  const b = S.balloons.find(x => x.id === id); if (!b) return;
  if (!(await appConfirm(b.r + " için 100 saatlik bakım tamamlandı olarak işaretlensin mi?", { title: "100 Saatlik Bakım", confirmLabel: "Evet, Tamamlandı", danger: false }))) return;
  const d = fd(new Date());
  const ok = await patchBalloon(id, { hours_since_100h: 0, last_maint_date: d }, { h: 0, lm: d });
  if (ok) await autoLog(id, "100 saatlik periyodik bakım", d);
}
async function doneY(id) {
  if (!requireOnline() || !canEditMaint()) return;
  const b = S.balloons.find(x => x.id === id); if (!b) return;
  if (!(await appConfirm(b.r + " için yıllık bakım +1 yıl uzatılsın mı?", { title: "Yıllık Bakım", confirmLabel: "Evet, Uzat", danger: false }))) return;
  const d = new Date(); d.setFullYear(d.getFullYear() + 1); const s = fd(d);
  const ok = await patchBalloon(id, { annual_due: s }, { a: s });
  if (ok) await autoLog(id, "Yıllık periyodik bakım", fd(new Date()));
}

const SHIFTS = ["02.00-06.00", "03.00-07.00", "04.00-08.00", "05.00-09.00", "06.00-10.00"];
function shiftPick(v, targetId) { if (!v) return; const [a, b] = v.split("-").map(x => parseFloat(x)); const w = document.getElementById(targetId || "ww") || document.getElementById("pw"); if (w) w.value = b - a; }
const isCo = sid => { const x = S.people.find(p => p.id === sid); return !!x && (x.r === "Gözlemci Pilot" || x.r === "Co-Pilot"); };
function coSync() { const f = document.getElementById("pf"); if (!f) return; const stVal = val("ps"); const co = isCo(val("pp")) && stVal === "u"; f.style.display = (co || stVal !== "u") ? "none" : ""; if (co) f.value = 1; }
async function setStaffTitle() {
  if (!requireOnline()) return;
  const id = val("rp"), r = val("rr"), x = S.people.find(p => p.id === id);
  if (!x || !canEditStaffRec(x)) return;
  const groundOnly = hasRole("ground_mgr") && !hasAnyRole(["admin", "quality_mgr"]);
  if (groundOnly && r !== "Yer Ekibi") return;
  await AVDB.updateStaff(id, { job_title: ROLE_TO_DB[r] || "ground" });
  x.r = r; const a = S.allStaff.find(p => p.id === id); if (a) a.r = r;
  saveOfflineSnapshot();
  render(); toast("Unvan güncellendi");
}
async function moveP(id, dir) {
  if (!requireOnline() || !canEditSched()) return;
  const cur = S.month;
  const { sids: ids } = plPilotsAndSids(S.logs.filter(l => l.d && l.d.slice(0, 7) === cur));
  const i = ids.indexOf(id), j = i + dir; if (i < 0 || j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  for (let k = 0; k < ids.length; k++) { const x = S.allStaff.find(p => p.id === ids[k]); if (x && x.o !== k + 1) { await AVDB.updateStaff(ids[k], { sort_order: k + 1 }); x.o = k + 1; } }
  saveOfflineSnapshot();
  render();
}
async function insLog(d, sid, s, w, f, sh) {
  if (!requireOnline() || !canEditSched()) return;
  const data = await AVDB.addDutyLog({ company_id: S.co, staff_id: sid, log_date: d, status: STATUS_TO_DB[s], duty_hours: w, flight_hours: f, shift: sh || "" });
  S.logs.push({ id: data.id, d, sid, w, f, s, sh: sh || "" });
}
async function clearDay(sid, d) {
  if (!requireOnline() || !canEditSched()) return;
  const ids = S.logs.filter(l => l.sid === sid && l.d === d).map(l => l.id); if (!ids.length) return;
  await AVDB.deleteDutyLogs(ids);
  S.logs = S.logs.filter(l => !ids.includes(l.id));
}
async function bulkMark() {
  if (!requireOnline() || !canEditSched()) return;
  const a = val("bd1"), b = val("bd2"), s = val("bs"), sids = [...document.querySelectorAll(".bp:checked")].map(x => x.value);
  if (!a || !b || b < a) return toast("Tarih aralığını kontrol edin.", true);
  if (!sids.length) return toast("En az bir kişi seçin.", true);
  const days = []; for (let t = new Date(a + "T12:00:00"); fd(t) <= b; t.setDate(t.getDate() + 1)) days.push(fd(t));
  if (!(await appConfirm(sids.length + " kişi için " + days.length + " gün " + ST[s][1] + " olarak işaretlensin mi? Aynı günlerdeki mevcut kayıtlar değiştirilir.", { title: "Toplu İşaretleme", confirmLabel: "Evet, İşaretle", danger: false }))) return;
  for (const sid of sids) for (const d of days) { await clearDay(sid, d); await insLog(d, sid, s, 0, 0, ""); }
  S.month = a.slice(0, 7);
  saveOfflineSnapshot();
  render();
  toast("Toplu işaretleme tamamlandı ✔");
}
function cellEdit(sid, day, mode) {
  if (!canEditSched() || !requireOnline()) return;
  const F = mode !== "w";
  const d = S.month + "-" + String(day).padStart(2, "0"), e = aggDayLogs(sid, d), co = isCo(sid);
  const old = document.getElementById("cem"); if (old) old.remove();
  const m = document.createElement("div"); m.id = "cem"; m.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:99;display:flex;align-items:center;justify-content:center;padding:16px";
  const fieldsHtml = F
    ? `<select id="ce_s">${Object.keys(ST).map(k => `<option value="${k}" ${k === (e.s || "u") ? "selected" : ""}>${ST[k][0]} ${ST[k][1]}</option>`).join("")}</select>${co ? '<div class="mu" style="margin:6px 0">Gözlemci Pilot uçtuğunda otomatik 1 gün olarak kaydedilir.</div>' : `<input id="ce_f" type="number" min="0" step="any" placeholder="Uçuş süresi (SS.DD, örn. 01.05)" value="${e.f || ""}">`}`
    : `<select id="ce_s">${Object.keys(ST).map(k => `<option value="${k}" ${k === (e.s || "u") ? "selected" : ""}>${ST[k][0]} ${ST[k][1]}</option>`).join("")}</select><select id="ce_sh"><option value="">Giriş-çıkış saati (seçiniz)</option>${SHIFTS.map(x => `<option value="${esc(x)}" ${x === e.sh ? "selected" : ""}>${esc(x.replace("-", " - "))}</option>`).join("")}</select><input id="ce_w" type="number" min="0" step="any" placeholder="Çalışma süresi (SS.DD, örn. 04.00)" value="${e.w || ""}">`;
  const hasDeletable = F ? e.count > 0 : (e.w > 0 || !!e.sh || (e.count > 0 && e.s !== "u"));
  m.innerHTML = `<div class="card" style="max-width:380px;width:100%;max-height:90vh;overflow:auto"><b>${F ? "✈️ Uçuş" : "🕓 Çalışma"} · ${esc(nm(sid))} · ${esc(d)}</b><div style="height:8px"></div>${fieldsHtml}<button id="ce_ok">Kaydet</button>${hasDeletable ? '<button class="x" id="ce_del">Sil</button>' : ""}<button class="sec" id="ce_no">Vazgeç</button></div>`;
  document.body.appendChild(m);
  const shEl = document.getElementById("ce_sh");
  if (shEl) shEl.onchange = () => { if (!shEl.value) return; const [a, b] = shEl.value.split("-").map(parseFloat); const wEl = document.getElementById("ce_w"); if (wEl) wEl.value = b - a; };
  document.getElementById("ce_no").onclick = () => m.remove();
  const dl = document.getElementById("ce_del");
  if (dl) dl.onclick = () => run(async () => {
    if (!(await appConfirm("Bu güne ait kayıt silinsin mi?", { title: "Kaydı Sil", confirmLabel: "Evet, Sil" }))) return;
    if (F && (e.w > 0 || e.sh)) {
      await clearDay(sid, d);
      await insLog(d, sid, e.s === "u" ? "u" : e.s, e.w, 0, e.sh || "");
    } else if (!F && e.f > 0) {
      await clearDay(sid, d);
      await insLog(d, sid, e.s || "u", 0, e.f, "");
    } else {
      await clearDay(sid, d);
    }
    saveOfflineSnapshot(); m.remove(); render();
  });
  document.getElementById("ce_ok").onclick = () => run(async () => {
    const s = val("ce_s"), off = s === "i" || s === "n";
    let w = off ? 0 : (Number(e.w) || 0);
    let f = s === "u" ? (Number(e.f) || 0) : 0;
    let sh = off ? "" : (e.sh || "");
    if (F) {
      f = s === "u" ? (co ? 1 : (parseFloat(val("ce_f")) || 0)) : 0;
      if (s === "u" && !(f > 0)) return toast("Uçuş saatini girin.", true);
      if (badHM(f)) return toast("Dakika kısmı 59'u geçemez (örn. 00.55 = 55 dakika).", true);
      if (!co && w > 0 && toMin(f) > toMin(w)) return toast("Uçuş saati çalışma saatinden büyük olamaz.", true);
    } else {
      w = off ? 0 : (parseFloat(val("ce_w")) || 0);
      sh = off ? "" : val("ce_sh");
      if (!off && !(w > 0)) return toast("Çalışma saatini girin.", true);
      if (badHM(w)) return toast("Dakika kısmı 59'u geçemez (örn. 00.55 = 55 dakika).", true);
      if (!co && f > 0 && w > 0 && toMin(f) > toMin(w)) return toast("Çalışma saati kayıtlı uçuş saatinden küçük olamaz.", true);
    }
    if ((s === "u" && f > 0) || s === "c") {
      const n = wc(sid, mon(d), d), p = nm(sid);
      if (n > 6 && !(await appConfirm(p + " bu hafta " + n + ". gününe girecek. Haftalık 6 gün limiti aşılıyor, yine de kaydedilsin mi?", { title: "Haftalık Limit Uyarısı", confirmLabel: "Yine de Kaydet" }))) return;
    }
    await clearDay(sid, d); await insLog(d, sid, s, w, f, sh); saveOfflineSnapshot(); m.remove(); render();
  });
}
async function addFlightL() {
  if (!requireOnline() || !canEditSched()) return;
  const d = val("pd"), sid = val("pp"), s = val("ps");
  const co = isCo(sid);
  const f = s === "u" ? (co ? 1 : (parseFloat(val("pf")) || 0)) : 0;
  if (!sid) return toast("Önce pilot ekleyin.", true);
  if (!d || (s === "u" && !(f > 0))) return toast("Tarih ve uçuş saatini girin.", true);
  if (badHM(f)) return toast("Dakika kısmı 59'u geçemez (örn. 00.55 = 55 dakika).", true);
  const agg = aggDayLogs(sid, d);
  const off = s === "i" || s === "n";
  const w = off ? 0 : agg.w;
  const sh = off ? "" : agg.sh;
  if (!co && w > 0 && toMin(f) > toMin(w)) return toast("Uçuş saati mevcut çalışma saatinden büyük olamaz.", true);
  if (s === "u" || s === "c") {
    const n = wc(sid, mon(d), d), p = nm(sid);
    if (n > 6 && !(await appConfirm(p + " bu hafta " + n + ". gününe girecek. Haftalık 6 gün limiti aşılıyor, yine de kaydedilsin mi?", { title: "Haftalık Limit Uyarısı", confirmLabel: "Yine de Kaydet" }))) return;
    if (n === 5) toast("Uyarı: " + p + " bu hafta 5. gününe ulaştı. 1 gün hakkı kaldı.", true);
  }
  if (agg.count > 0) await clearDay(sid, d);
  await insLog(d, sid, s, w, f, sh);
  S.month = d.slice(0, 7);
  saveOfflineSnapshot();
  render();
  toast("Uçuş kaydı eklendi ✔");
}
async function addWorkL() {
  if (!requireOnline() || !canEditSched()) return;
  const d = val("wd"), sid = val("wp"), s = val("ws");
  const off = s === "i" || s === "n";
  const sh = off ? "" : val("wsh");
  const w = off ? 0 : (parseFloat(val("ww")) || 0);
  if (!sid) return toast("Önce pilot ekleyin.", true);
  if (!d) return toast("Tarih seçin.", true);
  if (!off && !(w > 0)) return toast("Çalışma saatini girin.", true);
  if (badHM(w)) return toast("Dakika kısmı 59'u geçemez (örn. 00.55 = 55 dakika).", true);
  const agg = aggDayLogs(sid, d);
  const f = s === "u" ? agg.f : 0;
  if (!isCo(sid) && f > 0 && w > 0 && toMin(f) > toMin(w)) return toast("Çalışma saati kayıtlı uçuş saatinden küçük olamaz.", true);
  if (s === "c") {
    const n = wc(sid, mon(d), d), p = nm(sid);
    if (n > 6 && !(await appConfirm(p + " bu hafta " + n + ". gününe girecek. Haftalık 6 gün limiti aşılıyor, yine de kaydedilsin mi?", { title: "Haftalık Limit Uyarısı", confirmLabel: "Yine de Kaydet" }))) return;
    if (n === 5) toast("Uyarı: " + p + " bu hafta 5. gününe ulaştı. 1 gün hakkı kaldı.", true);
  }
  if (agg.count > 0) await clearDay(sid, d);
  await insLog(d, sid, s, w, f, sh);
  S.month = d.slice(0, 7);
  saveOfflineSnapshot();
  render();
  toast("Çalışma kaydı eklendi ✔");
}
async function delFlightL(id) {
  if (!requireOnline() || !canEditSched()) return;
  const l = S.logs.find(x => x.id === id);
  if (!l || !(await appConfirm("Bu uçuş kaydı silinsin mi?", { title: "Uçuş Kaydını Sil", confirmLabel: "Evet, Sil" }))) return;
  const agg = aggDayLogs(l.sid, l.d);
  if (agg.w > 0 || agg.sh) {
    await clearDay(l.sid, l.d);
    await insLog(l.d, l.sid, agg.s === "u" ? "u" : agg.s, agg.w, 0, agg.sh || "");
  } else {
    await clearDay(l.sid, l.d);
  }
  saveOfflineSnapshot();
  render();
  toast("Uçuş kaydı silindi");
}
async function delWorkL(id) {
  if (!requireOnline() || !canEditSched()) return;
  const l = S.logs.find(x => x.id === id);
  if (!l || !(await appConfirm("Bu çalışma saati kaydı silinsin mi?", { title: "Çalışma Kaydını Sil", confirmLabel: "Evet, Sil" }))) return;
  const agg = aggDayLogs(l.sid, l.d);
  if (agg.f > 0) {
    await clearDay(l.sid, l.d);
    await insLog(l.d, l.sid, agg.s || "u", 0, agg.f, "");
  } else {
    await clearDay(l.sid, l.d);
  }
  saveOfflineSnapshot();
  render();
  toast("Çalışma kaydı silindi");
}
async function doLinkGoogle() {
  if (!requireOnline()) return;
  const updated = await AVDB.linkGoogleAccount();
  if (updated) S.user = updated;
  await syncOwnAuthMode(S.user).catch(() => {});
  render();
  toast("Google hesabınız başarıyla bağlandı ✔");
}
async function doUnlinkGoogle() {
  if (!requireOnline()) return;
  const cur = AVDB.currentUser() || S.user;
  if (cur && !cur.passwordLinked) {
    return toast("Google bağlantısını kaldırmadan önce aşağıdan hesabınıza bir parola belirlemelisiniz.", true);
  }
  if (!(await appConfirm("Google hesabı bağlantısı kaldırılsın mı? Mevcut kullanıcı adı ve parolanızla giriş yapmaya devam edebilirsiniz.", { title: "Google Bağlantısını Kaldır", confirmLabel: "Evet, Kaldır" }))) return;
  const updated = await AVDB.unlinkGoogleAccount();
  if (updated) S.user = updated;
  await syncOwnAuthMode(S.user).catch(() => {});
  render();
  toast("Google hesabı bağlantısı kaldırıldı ✔");
}
async function changePw() {
  if (!requireOnline()) return;
  const a = val("pw1"), b = val("pw2");
  if (a.length < 8) return toast("Parola en az 8 karakter olmalı.", true);
  if (a !== b) return toast("Parolalar aynı değil.", true);
  const updated = await AVDB.changePassword(a);
  if (updated) S.user = updated;
  await syncOwnAuthMode(S.user).catch(() => {});
  if (S.user && S.user.id) {
    await saveOfflineCredential(S.user.email, S.user.email, a, S.user.id, S.co);
  }
  render(); toast("Parola güncellendi (çevrimdışı giriş de güncellendi)");
}
async function deleteAccount() {
  if (!requireOnline()) return;
  const t = val("dx").trim().toLocaleUpperCase("tr-TR");
  if (t !== "SİL" && t !== "SIL") return toast("Onay için kutuya SİL yazın.", true);
  if (!(await appConfirm("Hesabın ve uçuş kayıtların kalıcı olarak silinecek. Bu işlem geri alınamaz. Devam edilsin mi?", { title: "Hesabı Kalıcı Olarak Sil", confirmLabel: "Evet, Kalıcı Sil" }))) return;
  const uid = S.user.id, co = S.co;
  if (isAdmin()) {
    const pf = await AVDB.listProfiles(co);
    if ((pf || []).filter(a => hasUserRole(a, "admin") && a.id !== uid).length === 0) {
      throw new Error("Şirketin tek yöneticisi sizsiniz. Önce başka birini yönetici yapın.");
    }
  }
  const myFlights = await AVDB.listFlights(co, uid, false, "").catch(() => []);
  for (const fl of (myFlights || [])) {
    if (fl.pilot_user === uid) await AVDB.deleteFlight(fl.id).catch(() => {});
  }
  await AVDB.deleteLivePos(uid).catch(() => {});
  await AVDB.deletePushToken(uid).catch(() => {});
  await AVDB.removeUserProfile(uid);
  try { await AVDB.deleteAuthUser(); } catch (_) {}
  try { if (typeof FL !== "undefined") await FL.teardown(); indexedDB.deleteDatabase("aerodox-fl-" + co + "-" + uid); } catch (_) {}
  if (typeof AVNOTIF !== "undefined" && AVNOTIF.clearReminders) await AVNOTIF.clearReminders().catch(() => {});
  clearOfflineCredential(uid);
  clearOfflineSnapshot(uid);
  await AVDB.signOut().catch(() => {});
  resetSessionState();
  loginView("Hesabın silindi.");
}
async function setAvatar() {
  if (!requireOnline()) return;
  const f = fileOf("av"); if (!f) return toast("Bir fotoğraf seçin.", true);
  if (f.size > 15e6) return toast("Fotoğraf çok büyük.", true);
  const dataUrl = await AVDB.compressImageToDataUrl(f, 360, 0.82, 220000);
  await AVDB.updateOwnProfile(S.user.id, { avatarData: dataUrl });
  S.profile.avatarData = dataUrl;
  await loadAvatar();
  if (S.avatarMap) S.avatarMap[S.user.id] = S.avatarUrl;
  render(); toast("Fotoğraf güncellendi");
}
async function delAvatar() {
  if (!requireOnline()) return;
  if (!S.profile.avatarData) return;
  await AVDB.updateOwnProfile(S.user.id, { avatarData: "" });
  S.profile.avatarData = ""; S.avatarUrl = "";
  if (S.avatarMap) delete S.avatarMap[S.user.id];
  render(); toast("Fotoğraf kaldırıldı");
}
async function linkP(id) {
  if (!requireOnline() || !canManageUsers()) return;
  const uid = val("lk") || "", x = S.allStaff.find(p => p.id === id); if (!x) return;
  await AVDB.updateStaff(id, { user_id: uid });
  x.u = uid || null;
  saveOfflineSnapshot();
  render(); toast(uid ? "Hesap bağlandı" : "Bağlantı kaldırıldı");
}
async function setLogo() {
  if (!requireOnline() || !isAdmin()) return;
  const f = fileOf("lg"); if (!f) return toast("Bir görsel seçin.", true);
  if (f.size > 4e6) return toast("Logo en fazla 4 MB olmalı.", true);
  const dataUrl = await AVDB.compressImageToDataUrl(f, 480, 0.84, 320000);
  await AVDB.updateCompanyLogo(S.co, dataUrl);
  S.company.logoData = dataUrl;
  await loadLogo(); render(); toast("Logo güncellendi");
}
