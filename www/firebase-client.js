/* ===== AviaDoX Firebase Data & Auth Layer (window.AVDB) ===== */
const AVDB = (() => {
  "use strict";

  function fb() {
    if (typeof window === "undefined" || !window.AVFB) return null;
    return window.AVFB;
  }

  function isReady() {
    return !!fb();
  }

  function normUser(u) {
    if (!u) return null;
    const pdata = Array.isArray(u.providerData) ? u.providerData : [];
    const providers = pdata.map((p) => p && p.providerId).filter(Boolean);
    const googleProv = pdata.find((p) => p && p.providerId === "google.com") || null;
    return {
      id: u.uid,
      uid: u.uid,
      email: u.email || "",
      displayName: u.displayName || "",
      emailVerified: !!u.emailVerified,
      providers,
      googleLinked: providers.includes("google.com"),
      passwordLinked: providers.includes("password"),
      googleEmail: (googleProv && googleProv.email) || "",
      user_metadata: { full_name: u.displayName || "" },
    };
  }

  function newId() {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
    return "id_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 10);
  }

  function tsToIso(v) {
    if (!v) return "";
    if (typeof v === "string") return v;
    if (typeof v.toDate === "function") return v.toDate().toISOString();
    if (typeof v.seconds === "number") return new Date(v.seconds * 1000).toISOString();
    return "";
  }

  function docOut(snap) {
    const d = snap.data() || {};
    const out = { ...d, id: snap.id };
    if (out.createdAt) out.created_at = tsToIso(out.createdAt);
    if (out.updatedAt) out.updated_at_iso = tsToIso(out.updatedAt);
    return out;
  }

  async function runOp(opType, path, fn) {
    const F = fb();
    if (!F) throw new Error("Firebase istemcisi yüklenemedi.");
    try {
      return await fn(F);
    } catch (e) {
      if (e && e.code && /permission-denied|unauthenticated|failed-precondition/i.test(String(e.code))) {
        if (typeof AVERR !== "undefined" && typeof AVERR.captureFirestoreError === "function" && !String(path || "").startsWith("error_logs")) {
          try { AVERR.captureFirestoreError(e, opType, path); } catch (_) {}
        }
        F.handleFirestoreError(e, opType, path);
      }
      throw e;
    }
  }

  /* ---------- Startup Connection Validation ---------- */
  let _connTested = false;
  function ensureConnectionTest() {
    if (_connTested) return;
    _connTested = true;
    const F = fb();
    if (F && typeof F.testConnection === "function") {
      F.testConnection().catch(() => {});
    }
  }

  /* ---------- Auth API ---------- */
  function currentUser() {
    const F = fb();
    return F && F.auth.currentUser ? normUser(F.auth.currentUser) : null;
  }

  function waitForAuthReady(timeoutMs) {
    const F = fb();
    if (!F) return Promise.resolve(null);
    ensureConnectionTest();
    return new Promise((resolve) => {
      let done = false;
      const finish = (u) => {
        if (done) return;
        done = true;
        clearTimeout(t);
        try { unsub(); } catch (_) {}
        resolve(normUser(u));
      };
      const t = setTimeout(() => finish(F.auth.currentUser), timeoutMs || 3500);
      const unsub = F.authApi.onAuthStateChanged(F.auth, (u) => finish(u), () => finish(null));
    });
  }

  function onAuthChange(cb) {
    const F = fb();
    if (!F) return () => {};
    return F.authApi.onAuthStateChanged(F.auth, (u) => cb(normUser(u)));
  }

  async function signIn(email, password) {
    const F = fb();
    if (!F) throw new Error("Firebase hazır değil.");
    ensureConnectionTest();
    const cred = await F.authApi.signInWithEmailAndPassword(F.auth, email, password);
    return normUser(cred.user);
  }

  async function signUp(email, password, fullName) {
    const F = fb();
    if (!F) throw new Error("Firebase hazır değil.");
    ensureConnectionTest();
    const cred = await F.authApi.createUserWithEmailAndPassword(F.auth, email, password);
    if (fullName) {
      await F.authApi.updateProfile(cred.user, { displayName: fullName }).catch(() => {});
    }
    return normUser(cred.user);
  }

  function superAdminEmails() {
    const list = (typeof AERODOX !== "undefined" && Array.isArray(AERODOX.SUPER_ADMIN_EMAILS) && AERODOX.SUPER_ADMIN_EMAILS.length)
      ? AERODOX.SUPER_ADMIN_EMAILS
      : [((typeof AERODOX !== "undefined" && AERODOX.SUPER_ADMIN_EMAIL) || "pckobat@gmail.com"), "yandi.eray@gmail.com"];
    return list.map((e) => String(e || "").trim().toLowerCase()).filter(Boolean);
  }

  function isSuperAdminUser(u) {
    if (!u || !u.email) return false;
    return superAdminEmails().includes(String(u.email).trim().toLowerCase());
  }

  let _socialLoginInitPromise = null;
  let _nativeOAuthCache = null;

  function isNativePlatform() {
    try {
      return !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === "function" && window.Capacitor.isNativePlatform());
    } catch (_) {
      return false;
    }
  }

  function nativePlatform() {
    try {
      if (window.Capacitor && typeof window.Capacitor.getPlatform === "function") {
        return String(window.Capacitor.getPlatform() || "web").toLowerCase();
      }
    } catch (_) {}
    return "web";
  }

  function withAuthTimeout(promise, ms, message) {
    let timer = null;
    return Promise.race([
      promise,
      new Promise((_, rej) => {
        timer = setTimeout(() => rej(new Error(message || "Google giriş işlemi zaman aşımına uğradı. Tekrar deneyin.")), ms);
      }),
    ]).finally(() => {
      if (timer) clearTimeout(timer);
    });
  }

  async function resolveNativeOAuth(F) {
    if (_nativeOAuthCache) return _nativeOAuthCache;
    const out = {
      webClientId: String((F.oauth && F.oauth.webClientId) || (F.config && F.config.oAuthClientId) || "").trim(),
      iosClientId: String((F.oauth && F.oauth.iosClientId) || (typeof AERODOX !== "undefined" && AERODOX.IOS_GOOGLE_CLIENT_ID) || "").trim(),
      iosReversedClientId: String((F.oauth && F.oauth.iosReversedClientId) || "").trim(),
    };
    if (!out.iosClientId || !out.webClientId) {
      try {
        const res = await fetch("vendor/native-oauth.json", { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          if (!out.webClientId && data && data.webClientId) out.webClientId = String(data.webClientId).trim();
          if (!out.iosClientId && data && data.iosClientId) out.iosClientId = String(data.iosClientId).trim();
          if (!out.iosReversedClientId && data && data.iosReversedClientId) out.iosReversedClientId = String(data.iosReversedClientId).trim();
        }
      } catch (_) {}
    }
    _nativeOAuthCache = out;
    return out;
  }

  function getSocialLoginPlugin(F) {
    if (F && F.socialLogin && typeof F.socialLogin.login === "function") return F.socialLogin;
    if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.SocialLogin) {
      return window.Capacitor.Plugins.SocialLogin;
    }
    return null;
  }

  async function getNativeGoogleCredential(F) {
    const plugin = getSocialLoginPlugin(F);
    if (!plugin) {
      throw new Error("Yerel Google Sign-In eklentisi bu derlemede hazır değil. Lütfen güncel uygulama paketini kurun.");
    }
    const platform = nativePlatform();
    const oauth = await resolveNativeOAuth(F);

    if (platform === "ios" && !oauth.iosClientId) {
      throw new Error(
        "iOS Google ile giriş henüz yapılandırılmamış. GitHub/Codemagic gizli değişkenlerine GOOGLE_SERVICE_INFO_PLIST_B64 (veya IOS_GOOGLE_CLIENT_ID) ekleyip .ipa paketini yeniden derleyin."
      );
    }
    if (platform === "android" && !oauth.webClientId) {
      throw new Error("Android Google ile giriş için Web OAuth Client ID bulunamadı.");
    }

    if (!_socialLoginInitPromise) {
      const googleCfg = { mode: "online" };
      if (oauth.webClientId) googleCfg.webClientId = oauth.webClientId;
      if (platform === "ios") {
        googleCfg.iOSClientId = oauth.iosClientId;
        if (oauth.webClientId) googleCfg.iOSServerClientId = oauth.webClientId;
      }
      _socialLoginInitPromise = plugin.initialize({ google: googleCfg }).catch((err) => {
        _socialLoginInitPromise = null;
        throw err;
      });
    }
    await withAuthTimeout(_socialLoginInitPromise, 15000, "Yerel Google Sign-In başlatılamadı.");

    const loginOptions = platform === "ios"
      ? { forcePrompt: true }
      : { style: "standard" };

    const response = await withAuthTimeout(
      plugin.login({ provider: "google", options: loginOptions }),
      90000,
      "Google giriş ekranı zaman aşımına uğradı. Tekrar deneyin."
    );

    const resObj = (response && response.result) || response || {};
    const idToken = String(resObj.idToken || (resObj.authentication && resObj.authentication.idToken) || "").trim();
    const accessToken = String(
      (resObj.accessToken && typeof resObj.accessToken === "object" ? resObj.accessToken.token : resObj.accessToken) || ""
    ).trim();

    if (!idToken) {
      throw new Error("Google hesabından kimlik doğrulama belirteci (idToken) alınamadı.");
    }

    return F.authApi.GoogleAuthProvider.credential(idToken, accessToken || null);
  }

  async function signInWithGoogleNative(F, onStage) {
    if (typeof onStage === "function") onStage("google");
    const credential = await getNativeGoogleCredential(F);
    if (typeof onStage === "function") onStage("firebase");
    const cred = await withAuthTimeout(
      F.authApi.signInWithCredential(F.auth, credential),
      20000,
      "Firebase Google oturumu tamamlanamadı. İnternet bağlantınızı kontrol edip tekrar deneyin."
    );
    return normUser(cred.user);
  }

  async function signInWithGoogle(onStage) {
    const F = fb();
    if (!F) throw new Error("Firebase hazır değil.");
    ensureConnectionTest();
    if (isNativePlatform()) {
      return await signInWithGoogleNative(F, onStage);
    }
    if (typeof onStage === "function") onStage("google");
    const provider = new F.authApi.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    const cred = await withAuthTimeout(
      F.authApi.signInWithPopup(F.auth, provider, F.authApi.browserPopupRedirectResolver),
      90000,
      "Google giriş penceresi yanıt vermedi. Tekrar deneyin."
    );
    return normUser(cred.user);
  }

  async function linkGoogleAccount(loginHint) {
    const F = fb();
    if (!F || !F.auth.currentUser) throw new Error("Oturum bulunamadı.");
    ensureConnectionTest();
    const curNorm = normUser(F.auth.currentUser);
    if (curNorm && curNorm.googleLinked) {
      const err = new Error("Bu hesap zaten bir Google hesabına bağlı.");
      err.code = "auth/provider-already-linked";
      throw err;
    }
    if (isNativePlatform()) {
      const credential = await getNativeGoogleCredential(F);
      const cred = await withAuthTimeout(
        F.authApi.linkWithCredential(F.auth.currentUser, credential),
        30000,
        "Google hesabı bağlanamadı. İnternet bağlantınızı kontrol edip tekrar deneyin."
      );
      return normUser(cred.user);
    }
    const provider = new F.authApi.GoogleAuthProvider();
    const params = { prompt: "select_account" };
    if (loginHint) params.login_hint = String(loginHint).trim();
    provider.setCustomParameters(params);
    const cred = await withAuthTimeout(
      F.authApi.linkWithPopup(F.auth.currentUser, provider, F.authApi.browserPopupRedirectResolver),
      90000,
      "Google hesap bağlama penceresi yanıt vermedi. Tekrar deneyin."
    );
    return normUser(cred.user);
  }

  async function unlinkGoogleAccount() {
    const F = fb();
    if (!F || !F.auth.currentUser) throw new Error("Oturum bulunamadı.");
    const curNorm = normUser(F.auth.currentUser);
    if (!curNorm || !curNorm.googleLinked) {
      const err = new Error("Bağlı Google hesabı bulunamadı.");
      err.code = "auth/no-such-provider";
      throw err;
    }
    if (!curNorm.passwordLinked) {
      throw new Error("Google bağlantısını kaldırmadan önce hesabınıza bir parola belirlemelisiniz.");
    }
    await F.authApi.unlink(F.auth.currentUser, "google.com");
    if (isNativePlatform()) {
      const plugin = getSocialLoginPlugin(F);
      if (plugin && typeof plugin.logout === "function") {
        await plugin.logout({ provider: "google" }).catch(() => {});
      }
    }
    return normUser(F.auth.currentUser);
  }

  async function linkExistingAccountToCurrentGoogle(rawUsername, password, authDomain) {
    const F = fb();
    if (!F || !F.auth.currentUser) throw new Error("Aktif Google oturumu bulunamadı.");
    if (typeof F.authApi.verifyCredentialsIsolated !== "function") {
      throw new Error("Hesap bağlama özelliği bu derlemede hazır değil. Lütfen sayfayı yenileyin.");
    }
    const googleUser = F.auth.currentUser;
    const googleNorm = normUser(googleUser);
    const existingProfile = await getProfile(googleUser.uid).catch(() => null);
    if (existingProfile) {
      throw new Error("Bu Google hesabı zaten bir şirket profiline bağlı.");
    }

    const uClean = String(rawUsername || "").trim();
    const domain = String(authDomain || (typeof AERODOX !== "undefined" && AERODOX.AUTH_DOMAIN) || "aerodox.app");
    if (!uClean || !password) throw new Error("Kullanıcı adı ve parolayı girin.");

    const targetEmail = uClean.includes("@")
      ? uClean
      : await resolveLoginEmail(uClean.toLowerCase(), domain);

    // 1. Mevcut kullanıcı adı ve parolayı ayrı Firebase örneğinde doğrula (Google oturumunu bozmadan)
    await withAuthTimeout(
      F.authApi.verifyCredentialsIsolated(targetEmail, password),
      15000,
      "İnternet bağlantısı zaman aşımına uğradı."
    );

    const googleEmail = (googleNorm && googleNorm.googleEmail) || googleUser.email || "";

    // 2. Profilsiz geçici Google kaydını silerek Google kimliğini serbest bırak
    await F.authApi.deleteUser(googleUser);

    // 3. Mevcut AviaDoX hesabına giriş yap
    const signedIn = await withAuthTimeout(
      F.authApi.signInWithEmailAndPassword(F.auth, targetEmail, password),
      15000,
      "Mevcut hesaba giriş yapılırken bağlantı zaman aşımına uğradı."
    );

    // 4. Google hesabını mevcut hesaba bağla
    try {
      const linkedUser = await linkGoogleAccount(googleEmail);
      return { user: linkedUser, email: targetEmail, linked: true };
    } catch (linkErr) {
      return { user: normUser(signedIn.user), email: targetEmail, linked: false, linkError: linkErr };
    }
  }

  async function sendVerificationEmail() {
    const F = fb();
    if (!F || !F.auth.currentUser) throw new Error("Oturum bulunamadı.");
    await F.authApi.sendEmailVerification(F.auth.currentUser);
  }

  async function reloadCurrentUser() {
    const F = fb();
    if (!F || !F.auth.currentUser) return null;
    if (typeof F.auth.currentUser.reload === "function") {
      await F.auth.currentUser.reload();
    }
    return normUser(F.auth.currentUser);
  }

  const activeListeners = new Set();
  function trackUnsub(unsub) {
    if (typeof unsub !== "function") return () => {};
    const wrapped = () => {
      activeListeners.delete(wrapped);
      try { unsub(); } catch (_) {}
    };
    activeListeners.add(wrapped);
    return wrapped;
  }
  function detachAllListeners() {
    for (const unsub of Array.from(activeListeners)) {
      try { unsub(); } catch (_) {}
    }
    activeListeners.clear();
  }

  async function signOut() {
    detachAllListeners();
    const F = fb();
    if (!F) return;
    if (isNativePlatform()) {
      const plugin = getSocialLoginPlugin(F);
      if (plugin && typeof plugin.logout === "function") {
        await plugin.logout({ provider: "google" }).catch(() => {});
      }
    }
    await F.authApi.signOut(F.auth);
  }

  async function changePassword(newPassword) {
    const F = fb();
    if (!F || !F.auth.currentUser) throw new Error("Oturum bulunamadı.");
    const curNorm = normUser(F.auth.currentUser);
    if (curNorm && !curNorm.passwordLinked && F.authApi.EmailAuthProvider && F.authApi.linkWithCredential && F.auth.currentUser.email) {
      const cred = F.authApi.EmailAuthProvider.credential(F.auth.currentUser.email, newPassword);
      await F.authApi.linkWithCredential(F.auth.currentUser, cred);
    } else {
      await F.authApi.updatePassword(F.auth.currentUser, newPassword);
    }
    return normUser(F.auth.currentUser);
  }

  async function deleteAuthUser() {
    const F = fb();
    if (!F || !F.auth.currentUser) return;
    await F.authApi.deleteUser(F.auth.currentUser);
  }

  /* ---------- Binary & Image Helpers (Firestore-safe) ---------- */
  async function compressImageToDataUrl(file, maxDim, quality, maxLen) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((res, rej) => {
        const i = new Image();
        i.onload = () => res(i);
        i.onerror = () => rej(new Error("Görsel okunamadı. Lütfen geçerli bir JPG veya PNG seçin."));
        i.src = url;
      });
      let w = img.width || 1, h = img.height || 1;
      const limitDim = maxDim || 1200;
      if (w > limitDim || h > limitDim) {
        const scale = Math.min(limitDim / w, limitDim / h);
        w = Math.max(1, Math.round(w * scale));
        h = Math.max(1, Math.round(h * scale));
      }
      const c = document.createElement("canvas");
      c.width = w; c.height = h;
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      let q = quality || 0.8;
      let out = c.toDataURL("image/jpeg", q);
      const limitBytes = maxLen || 450000;
      while (out.length > limitBytes && q > 0.35) {
        q -= 0.12;
        out = c.toDataURL("image/jpeg", q);
      }
      if (out.length > limitBytes) {
        const c2 = document.createElement("canvas");
        c2.width = Math.max(1, Math.round(w * 0.65));
        c2.height = Math.max(1, Math.round(h * 0.65));
        const ctx2 = c2.getContext("2d");
        ctx2.fillStyle = "#ffffff";
        ctx2.fillRect(0, 0, c2.width, c2.height);
        ctx2.drawImage(c, 0, 0, c2.width, c2.height);
        out = c2.toDataURL("image/jpeg", 0.72);
      }
      return out;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function fileToStoredData(file, maxLen) {
    const limitChars = maxLen || 820000;
    if (file.type && /^image\//i.test(file.type)) {
      const dataUrl = await compressImageToDataUrl(file, 1400, 0.82, limitChars);
      return { dataUrl, mime: "image/jpeg" };
    }
    if (file.size > 600000) {
      throw new Error(`${file.name}: PDF/belge boyutu Firestore için en fazla ~580 KB olabilir. Lütfen dosyayı sıkıştırın veya görsel olarak yükleyin.`);
    }
    const dataUrl = await new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => res(String(fr.result || ""));
      fr.onerror = () => rej(new Error("Dosya okunamadı."));
      fr.readAsDataURL(file);
    });
    if (dataUrl.length > limitChars) {
      throw new Error(`${file.name}: Dosya çok büyük. Lütfen daha küçük bir dosya seçin.`);
    }
    return { dataUrl, mime: file.type || "application/octet-stream" };
  }

  function dataUrlToBlob(dataUrl, fallbackMime) {
    const m = /^data:([^;,]+)?;base64,(.+)$/.exec(String(dataUrl || ""));
    if (!m) throw new Error("Geçersiz dosya verisi.");
    const mime = m[1] || fallbackMime || "application/octet-stream";
    const bin = atob(m[2]);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return new Blob([u8], { type: mime });
  }

  async function openStoredFile(dataUrl, fileName, fileMime) {
    if (!dataUrl) throw new Error("Dosya verisi bulunamadı.");
    const C = window.Capacitor;
    const isNative = !!(C && C.isNativePlatform && C.isNativePlatform());
    if (isNative) {
      const Fs = (C.Plugins && C.Plugins.Filesystem) || (C.registerPlugin && C.registerPlugin("Filesystem"));
      const Sh = (C.Plugins && C.Plugins.Share) || (C.registerPlugin && C.registerPlugin("Share"));
      const m = /^data:[^;]+;base64,(.+)$/.exec(String(dataUrl));
      if (Fs && Sh && m) {
        const safeName = String(fileName || "belge.bin").replace(/[^a-zA-Z0-9._-]/g, "_");
        const r = await Fs.writeFile({ path: safeName, data: m[1], directory: "CACHE" });
        await Sh.share({ title: safeName, url: r.uri, dialogTitle: safeName });
        return;
      }
    }
    const blob = dataUrlToBlob(dataUrl, fileMime);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    if (/^(image\/|application\/pdf)/i.test(blob.type)) {
      a.target = "_blank";
      a.rel = "noopener noreferrer";
    } else {
      a.download = fileName || "belge";
    }
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  /* ---------- Companies & Directory ---------- */
  async function listCompanyDirectory() {
    return runOp("list", "company_directory", async ({ db, fsApi }) => {
      const snap = await fsApi.getDocs(fsApi.collection(db, "company_directory"));
      return snap.docs.map(docOut).sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "tr"));
    });
  }

  async function getCompany(coId) {
    return runOp("get", `companies/${coId}`, async ({ db, fsApi }) => {
      const snap = await fsApi.getDoc(fsApi.doc(db, "companies", coId));
      return snap.exists() ? docOut(snap) : null;
    });
  }

  async function createCompanyWithAdmin(companyName, user, fullName, username, policyVer) {
    const coId = newId();
    const nowName = String(companyName || "").trim();
    const fn = String(fullName || user.displayName || username || "Yönetici").trim();
    const un = String(username || (user.email || "").split("@")[0] || "").trim().toLowerCase();
    return runOp("write", `companies/${coId}`, async ({ db, fsApi }) => {
      const batch = fsApi.writeBatch(db);
      const ts = fsApi.serverTimestamp();
      batch.set(fsApi.doc(db, "companies", coId), {
        name: nowName,
        createdBy: user.id,
        createdAt: ts,
        updatedAt: ts,
      });
      batch.set(fsApi.doc(db, "company_directory", coId), {
        name: nowName,
        createdAt: ts,
      });
      batch.set(fsApi.doc(db, "profiles", user.id), {
        full_name: fn,
        username: un,
        email: user.email || "",
        company_id: coId,
        role: "admin",
        canViewAllFlights: true,
        consent_version: String(policyVer || "1"),
        explicit_version: String(policyVer || "1"),
        loc_consent: false,
        createdAt: ts,
        updatedAt: ts,
      });
      await batch.commit();
      return { companyId: coId };
    });
  }

  async function listAllCompanies() {
    return runOp("list", "companies", async ({ db, fsApi }) => {
      const snap = await fsApi.getDocs(fsApi.collection(db, "companies"));
      return snap.docs
        .map(docOut)
        .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
    });
  }

  function makeAuthKey(prefix) {
    const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
    let rand = "";
    const arr = new Uint8Array(12);
    if (typeof crypto !== "undefined" && crypto.getRandomValues) {
      crypto.getRandomValues(arr);
    } else {
      for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256);
    }
    for (let i = 0; i < arr.length; i++) rand += chars[arr[i] % chars.length];
    return (prefix || "mgr_") + rand;
  }

  async function resolveLoginEmail(rawUsername, authDomain) {
    const un = String(rawUsername || "").trim().toLowerCase();
    const domain = String(authDomain || (typeof AERODOX !== "undefined" && AERODOX.AUTH_DOMAIN) || "aerodox.app");
    if (!un) return "";
    if (un.includes("@")) return un;
    if (!/^[a-z0-9._-]{1,80}$/.test(un)) return `${un}@${domain}`;
    const F = fb();
    if (!F) return `${un}@${domain}`;

    // 1. Önce doğrudan Firestore REST API (tek hafif HTTPS isteği, ~150 ms; iOS WKWebView soğuk başlangıç gecikmesini önler)
    const projectId = F.config && F.config.projectId;
    const dbId = (F.config && F.config.firestoreDatabaseId) || "(default)";
    if (projectId && typeof fetch === "function") {
      try {
        const restUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(dbId)}/documents/login_aliases/${encodeURIComponent(un)}`;
        const res = await withAuthTimeout(
          fetch(restUrl, { method: "GET", cache: "no-store" }),
          6000,
          "İnternet bağlantısı zaman aşımına uğradı."
        );
        if (res.status === 404) {
          return `${un}@${domain}`;
        }
        if (res.ok) {
          const data = await res.json();
          const fields = (data && data.fields) || {};
          if (fields.active && fields.active.booleanValue === false) {
            throw new Error("Kullanıcı adı veya parola hatalı.");
          }
          const authKey = fields.auth_key && fields.auth_key.stringValue;
          if (authKey && typeof authKey === "string") {
            return `${authKey}@${domain}`;
          }
          return `${un}@${domain}`;
        }
      } catch (e) {
        if (e && e.message === "Kullanıcı adı veya parola hatalı.") throw e;
        // REST çağrısı başarısızsa aşağıdaki SDK yedeğini dene
      }
    }

    // 2. Firestore SDK yedeği (yalnızca belge gerçekten yoksa standart e-postaya düş; ağ zaman aşımında gerçek hatayı yükselt)
    const snap = await withAuthTimeout(
      F.fsApi.getDoc(F.fsApi.doc(F.db, "login_aliases", un)),
      6000,
      "İnternet bağlantısı zaman aşımına uğradı."
    );
    if (snap.exists()) {
      const d = snap.data() || {};
      if (d.active === false) {
        throw new Error("Kullanıcı adı veya parola hatalı.");
      }
      if (d.auth_key && typeof d.auth_key === "string") {
        return `${d.auth_key}@${domain}`;
      }
    }
    return `${un}@${domain}`;
  }

  async function isUsernameClaimed(username, excludeCompanyId) {
    const F = fb();
    if (!F) return false;
    try {
      const aliasSnap = await F.fsApi.getDoc(F.fsApi.doc(F.db, "login_aliases", username));
      if (aliasSnap.exists()) {
        const ad = aliasSnap.data() || {};
        if (ad.active === true) return true;
      }
    } catch (_) {}
    try {
      const cos = await listAllCompanies();
      if (cos.some(c => c.id !== excludeCompanyId && String(c.manager_username || "").trim().toLowerCase() === username)) {
        return true;
      }
    } catch (_) {}
    return false;
  }

  async function getCompanyManagerInfo(coId, fallbackUid) {
    return runOp("get", `profiles/company:${coId}`, async ({ db, fsApi }) => {
      if (fallbackUid) {
        try {
          const snap = await fsApi.getDoc(fsApi.doc(db, "profiles", fallbackUid));
          if (snap.exists()) return docOut(snap);
        } catch (_) {}
      }
      const q = fsApi.query(fsApi.collection(db, "profiles"), fsApi.where("company_id", "==", coId));
      const snap = await fsApi.getDocs(q);
      const list = snap.docs.map(docOut);
      return list.find(p => p.role === "admin" || (Array.isArray(p.roles) && p.roles.includes("admin"))) || list[0] || null;
    });
  }

  async function provisionCompanyAndManager(opts) {
    const F = fb();
    if (!F || !F.auth.currentUser) throw new Error("Platform yöneticisi oturumu bulunamadı.");
    const adminUid = F.auth.currentUser.uid;
    const companyName = String(opts.companyName || "").trim().replace(/\s+/g, " ");
    const managerName = String(opts.managerName || "").trim().replace(/\s+/g, " ");
    const rawUsername = String(opts.managerUsername || "").trim().toLowerCase();
    const managerPassword = String(opts.managerPassword || "");
    const dailySlotLimit = Math.round(Number(opts.dailySlotLimit));
    const annualPrice = Number(opts.annualPrice);
    const currency = ["TRY", "EUR", "USD"].includes(opts.currency) ? opts.currency : "TRY";
    const notes = String(opts.notes || "").trim().slice(0, 500);
    const domain = String(opts.authDomain || (typeof AERODOX !== "undefined" && AERODOX.AUTH_DOMAIN) || "aerodox.app");
    const policyVer = String(opts.policyVer || (typeof AERODOX !== "undefined" && AERODOX.POLICY_VERSION) || "1");

    if (!companyName || companyName.length > 120) throw new Error("Geçerli bir şirket adı girin.");
    if (!managerName || managerName.length > 120) throw new Error("Şirket yöneticisinin ad soyad bilgisini girin.");
    if (!/^[a-z0-9._-]{3,30}$/.test(rawUsername)) {
      throw new Error("Yönetici kullanıcı adı 3-30 karakter olmalı; yalnızca küçük harf (a-z), rakam ve . _ - kullanılabilir.");
    }
    if (managerPassword.length < 8) throw new Error("Yönetici parolası en az 8 karakter olmalı.");
    if (!Number.isInteger(dailySlotLimit) || dailySlotLimit < 1 || dailySlotLimit > 500) {
      throw new Error("Slot sayısı 1 ile 500 arasında tam sayı olmalı.");
    }
    if (!isFinite(annualPrice) || annualPrice < 0 || annualPrice > 100000000) {
      throw new Error("Geçerli bir yıllık ücret tutarı girin.");
    }

    if (await isUsernameClaimed(rawUsername, null)) {
      throw new Error("Bu yönetici kullanıcı adı zaten başka bir şirkette kullanılıyor.");
    }

    const authKey = makeAuthKey();
    const managerEmail = `${authKey}@${domain}`;
    const createdAuth = await F.authApi.createAuthUserIsolated(managerEmail, managerPassword, managerName);
    const coId = newId();

    return runOp("write", `companies/${coId}`, async ({ db, fsApi }) => {
      const batch = fsApi.writeBatch(db);
      const ts = fsApi.serverTimestamp();
      batch.set(fsApi.doc(db, "companies", coId), {
        name: companyName,
        daily_slot_limit: dailySlotLimit,
        annual_price: annualPrice,
        currency,
        billing_cycle: "yearly",
        manager_uid: createdAuth.uid,
        manager_name: managerName,
        manager_username: rawUsername,
        status: "active",
        notes,
        createdBy: adminUid,
        createdAt: ts,
        updatedAt: ts,
      });
      batch.set(fsApi.doc(db, "company_directory", coId), {
        name: companyName,
        createdAt: ts,
      });
      batch.set(fsApi.doc(db, "profiles", createdAuth.uid), {
        full_name: managerName,
        username: rawUsername,
        email: managerEmail,
        company_id: coId,
        role: "admin",
        canViewAllFlights: true,
        auth_mode: "password",
        google_email: "",
        consent_version: policyVer,
        explicit_version: policyVer,
        loc_consent: false,
        createdAt: ts,
        updatedAt: ts,
      });
      batch.set(fsApi.doc(db, "login_aliases", rawUsername), {
        auth_key: authKey,
        company_id: coId,
        active: true,
        updatedAt: ts,
      });
      await batch.commit();
      return {
        mode: "created",
        companyId: coId,
        companyName,
        dailySlotLimit,
        annualPrice,
        currency,
        managerUid: createdAuth.uid,
        managerName,
        managerUsername: rawUsername,
        managerEmail,
        managerPassword,
        passwordChanged: true,
        usernameChanged: true,
        notes,
        status: "active",
        created_at: new Date().toISOString(),
      };
    });
  }

  async function updateCompanyManagerCredentials(opts) {
    const F = fb();
    if (!F || !F.auth.currentUser) throw new Error("Platform yöneticisi oturumu bulunamadı.");
    const coId = String(opts.companyId || "").trim();
    const newUsername = String(opts.newUsername || "").trim().toLowerCase();
    const newPassword = String(opts.newPassword || "");
    const overrideMgrName = String(opts.managerName || "").trim().replace(/\s+/g, " ");
    const domain = String(opts.authDomain || (typeof AERODOX !== "undefined" && AERODOX.AUTH_DOMAIN) || "aerodox.app");
    const policyVer = String(opts.policyVer || (typeof AERODOX !== "undefined" && AERODOX.POLICY_VERSION) || "1");

    if (!coId) throw new Error("Şirket bulunamadı.");
    if (!/^[a-z0-9._-]{3,30}$/.test(newUsername)) {
      throw new Error("Kullanıcı adı 3-30 karakter olmalı; yalnızca küçük harf (a-z), rakam ve . _ - kullanılabilir.");
    }
    if (newPassword && newPassword.length < 8) {
      throw new Error("Yeni parola en az 8 karakter olmalıdır.");
    }

    const co = await getCompany(coId);
    if (!co) throw new Error("Şirket kaydı bulunamadı.");

    const oldProfile = await getCompanyManagerInfo(coId, co.manager_uid || "");
    const oldUid = (oldProfile && oldProfile.id) || co.manager_uid || "";
    const oldUsername = String((oldProfile && oldProfile.username) || co.manager_username || "").trim().toLowerCase();
    const finalMgrName = overrideMgrName || (oldProfile && oldProfile.full_name) || co.manager_name || "Şirket Yöneticisi";
    const usernameChanged = newUsername !== oldUsername;
    const passwordChanged = newPassword.length > 0;

    if (!usernameChanged && !passwordChanged) {
      throw new Error("Değişiklik yapmak için yeni bir kullanıcı adı veya yeni bir parola girin.");
    }

    if (usernameChanged && (await isUsernameClaimed(newUsername, coId))) {
      throw new Error("Bu kullanıcı adı başka bir yönetici tarafından kullanılıyor.");
    }

    // Durum A: Parola değişiyor (aynı kullanıcı adıyla veya yeni kullanıcı adıyla)
    // İzole yeni Auth hesabı oluştur + tek atomik batch ile yeni profili yaz + eski profili sil (anında iptal)
    if (passwordChanged) {
      const newAuthKey = makeAuthKey();
      const newAuthEmail = `${newAuthKey}@${domain}`;
      const createdAuth = await F.authApi.createAuthUserIsolated(newAuthEmail, newPassword, finalMgrName);

      // Eski yönetici bir personel kartına bağlıysa yeni UID'e aktar
      let linkedStaffIds = [];
      if (oldUid) {
        try {
          const stSnap = await F.fsApi.getDocs(
            F.fsApi.query(F.fsApi.collection(F.db, "staff"), F.fsApi.where("company_id", "==", coId))
          );
          linkedStaffIds = stSnap.docs
            .filter(d => (d.data() || {}).user_id === oldUid)
            .map(d => d.id);
        } catch (_) {}
      }

      return runOp("write", `companies/${coId}/manager_credentials`, async ({ db, fsApi }) => {
        const batch = fsApi.writeBatch(db);
        const ts = fsApi.serverTimestamp();
        const nextProfile = {
          full_name: finalMgrName,
          username: newUsername,
          email: newAuthEmail,
          company_id: coId,
          role: "admin",
          canViewAllFlights: true,
          auth_mode: "password",
          google_email: "",
          consent_version: String((oldProfile && oldProfile.consent_version) || policyVer),
          explicit_version: String((oldProfile && oldProfile.explicit_version) || policyVer),
          loc_consent: !!(oldProfile && oldProfile.loc_consent),
          createdAt: ts,
          updatedAt: ts,
        };
        if (oldProfile && Array.isArray(oldProfile.roles) && oldProfile.roles.length) nextProfile.roles = oldProfile.roles;
        if (oldProfile && oldProfile.avatarData) nextProfile.avatarData = oldProfile.avatarData;

        batch.set(fsApi.doc(db, "profiles", createdAuth.uid), nextProfile);
        batch.update(fsApi.doc(db, "companies", coId), {
          manager_uid: createdAuth.uid,
          manager_name: finalMgrName,
          manager_username: newUsername,
          updatedAt: ts,
        });
        batch.set(fsApi.doc(db, "login_aliases", newUsername), {
          auth_key: newAuthKey,
          company_id: coId,
          active: true,
          updatedAt: ts,
        });
        if (oldUsername && oldUsername !== newUsername) {
          batch.set(fsApi.doc(db, "login_aliases", oldUsername), {
            auth_key: "",
            company_id: coId,
            active: false,
            updatedAt: ts,
          });
        }
        if (oldUid && oldUid !== createdAuth.uid) {
          batch.delete(fsApi.doc(db, "profiles", oldUid));
        }
        linkedStaffIds.forEach(sid => {
          batch.update(fsApi.doc(db, "staff", sid), {
            user_id: createdAuth.uid,
            updatedAt: ts,
          });
        });

        await batch.commit();
        return {
          mode: "updated",
          companyId: coId,
          companyName: co.name || "",
          dailySlotLimit: co.daily_slot_limit,
          annualPrice: co.annual_price,
          currency: co.currency || "TRY",
          managerUid: createdAuth.uid,
          managerName: finalMgrName,
          managerUsername: newUsername,
          managerPassword: newPassword,
          passwordChanged: true,
          usernameChanged,
        };
      });
    }

    // Durum B: Yalnızca kullanıcı adı değişiyor (mevcut parola korunur, eski kullanıcı adı kapatılır)
    if (!oldUid || !oldProfile) {
      throw new Error("Bu şirkette mevcut bir yönetici hesabı bulunamadı; ilk tanımlama için yeni parola da girin.");
    }
    const existingAuthKey = String(
      (oldProfile.email && oldProfile.email.includes("@") ? oldProfile.email.split("@")[0] : "") || oldUsername
    ).trim().toLowerCase();
    if (!existingAuthKey || !/^[a-z0-9._-]+$/.test(existingAuthKey)) {
      throw new Error("Mevcut yönetici giriş anahtarı okunamadı; lütfen yeni bir parola da belirleyin.");
    }

    return runOp("write", `companies/${coId}/manager_username`, async ({ db, fsApi }) => {
      const batch = fsApi.writeBatch(db);
      const ts = fsApi.serverTimestamp();
      batch.set(fsApi.doc(db, "login_aliases", newUsername), {
        auth_key: existingAuthKey,
        company_id: coId,
        active: true,
        updatedAt: ts,
      });
      if (oldUsername && oldUsername !== newUsername) {
        batch.set(fsApi.doc(db, "login_aliases", oldUsername), {
          auth_key: "",
          company_id: coId,
          active: false,
          updatedAt: ts,
        });
      }
      batch.update(fsApi.doc(db, "profiles", oldUid), {
        username: newUsername,
        full_name: finalMgrName,
        updatedAt: ts,
      });
      batch.update(fsApi.doc(db, "companies", coId), {
        manager_uid: oldUid,
        manager_name: finalMgrName,
        manager_username: newUsername,
        updatedAt: ts,
      });
      await batch.commit();
      return {
        mode: "updated",
        companyId: coId,
        companyName: co.name || "",
        dailySlotLimit: co.daily_slot_limit,
        annualPrice: co.annual_price,
        currency: co.currency || "TRY",
        managerUid: oldUid,
        managerName: finalMgrName,
        managerUsername: newUsername,
        managerPassword: "",
        passwordChanged: false,
        usernameChanged: true,
      };
    });
  }

  async function updateCompanySubscription(coId, fields) {
    const clean = {
      billing_cycle: "yearly",
    };
    if ("name" in fields) {
      const nm = String(fields.name || "").trim().replace(/\s+/g, " ");
      if (!nm || nm.length > 120) throw new Error("Geçerli bir şirket adı girin.");
      clean.name = nm;
    }
    if ("daily_slot_limit" in fields) {
      const slot = Math.round(Number(fields.daily_slot_limit));
      if (!Number.isInteger(slot) || slot < 1 || slot > 500) {
        throw new Error("Slot sayısı 1 ile 500 arasında olmalı.");
      }
      clean.daily_slot_limit = slot;
    }
    if ("annual_price" in fields) {
      const price = Number(fields.annual_price);
      if (!isFinite(price) || price < 0 || price > 100000000) {
        throw new Error("Geçerli bir yıllık ücret tutarı girin.");
      }
      clean.annual_price = price;
    }
    if ("currency" in fields) {
      clean.currency = ["TRY", "EUR", "USD"].includes(fields.currency) ? fields.currency : "TRY";
    }
    if ("status" in fields) {
      clean.status = fields.status === "suspended" ? "suspended" : "active";
    }
    if ("manager_name" in fields) {
      clean.manager_name = String(fields.manager_name || "").trim().slice(0, 120);
    }
    if ("notes" in fields) {
      clean.notes = String(fields.notes || "").trim().slice(0, 500);
    }

    return runOp("update", `companies/${coId}`, async ({ db, fsApi }) => {
      const ts = fsApi.serverTimestamp();
      await fsApi.updateDoc(fsApi.doc(db, "companies", coId), {
        ...clean,
        updatedAt: ts,
      });
      if (clean.name) {
        try {
          await fsApi.updateDoc(fsApi.doc(db, "company_directory", coId), { name: clean.name });
        } catch (_) {
          await fsApi.setDoc(fsApi.doc(db, "company_directory", coId), { name: clean.name, createdAt: ts }).catch(() => {});
        }
      }
      const snap = await fsApi.getDoc(fsApi.doc(db, "companies", coId));
      return snap.exists() ? docOut(snap) : { id: coId, ...clean };
    });
  }

  async function updateCompanyLogo(coId, dataUrl) {
    return runOp("update", `companies/${coId}`, async ({ db, fsApi }) => {
      await fsApi.updateDoc(fsApi.doc(db, "companies", coId), {
        logoData: dataUrl || "",
        updatedAt: fsApi.serverTimestamp(),
      });
    });
  }

  async function updateCompanyKml(coId, kmlText) {
    return runOp("update", `companies/${coId}`, async ({ db, fsApi }) => {
      await fsApi.updateDoc(fsApi.doc(db, "companies", coId), {
        kmlText: kmlText || "",
        updatedAt: fsApi.serverTimestamp(),
      });
    });
  }

  /* ---------- Profiles & Permissions ---------- */
  async function getProfile(uid) {
    return runOp("get", `profiles/${uid}`, async ({ db, fsApi }) => {
      const snap = await fsApi.getDoc(fsApi.doc(db, "profiles", uid));
      return snap.exists() ? docOut(snap) : null;
    });
  }

  async function listProfiles(coId) {
    return runOp("list", "profiles", async ({ db, fsApi }) => {
      const q = fsApi.query(fsApi.collection(db, "profiles"), fsApi.where("company_id", "==", coId));
      const snap = await fsApi.getDocs(q);
      return snap.docs.map(docOut).sort((a, b) => String(a.full_name || "").localeCompare(String(b.full_name || ""), "tr"));
    });
  }

  async function updateOwnProfile(uid, fields) {
    const allowed = {};
    if ("avatarData" in fields) allowed.avatarData = String(fields.avatarData || "");
    if ("consent_version" in fields) allowed.consent_version = String(fields.consent_version || "1");
    if ("explicit_version" in fields) allowed.explicit_version = String(fields.explicit_version || "1");
    if ("loc_consent" in fields) allowed.loc_consent = !!fields.loc_consent;
    if ("auth_mode" in fields && ["password", "google", "both"].includes(fields.auth_mode)) {
      allowed.auth_mode = fields.auth_mode;
    }
    if ("google_email" in fields) {
      allowed.google_email = String(fields.google_email || "").trim().slice(0, 160);
    }
    if (!Object.keys(allowed).length) return;
    return runOp("update", `profiles/${uid}`, async ({ db, fsApi }) => {
      await fsApi.updateDoc(fsApi.doc(db, "profiles", uid), {
        ...allowed,
        updatedAt: fsApi.serverTimestamp(),
      });
    });
  }

  const VALID_PROFILE_ROLES = ["admin", "flight_mgr", "quality_mgr", "ground_mgr", "camo_admin", "staff"];
  function normalizeRolesPayload(roleOrRoles) {
    const raw = Array.isArray(roleOrRoles) ? roleOrRoles : [roleOrRoles];
    const picked = [...new Set(raw.map(r => String(r || "").trim()).filter(r => VALID_PROFILE_ROLES.includes(r)))];
    const mgrs = picked.filter(r => r !== "staff");
    const roles = mgrs.length ? VALID_PROFILE_ROLES.filter(r => mgrs.includes(r)) : ["staff"];
    return { primary: roles[0], roles };
  }

  async function setUserRole(uid, roleOrRoles) {
    const norm = normalizeRolesPayload(roleOrRoles);
    return runOp("update", `profiles/${uid}`, async ({ db, fsApi }) => {
      const patch = { role: norm.primary, roles: norm.roles, updatedAt: fsApi.serverTimestamp() };
      if (norm.roles.includes("admin")) {
        patch.canViewAllFlights = true;
        patch.canEditSchedule = true;
      }
      await fsApi.updateDoc(fsApi.doc(db, "profiles", uid), patch);
      return { role: norm.primary, roles: norm.roles };
    });
  }

  async function setFlightLogAccess(uid, canViewAllFlights) {
    return runOp("update", `profiles/${uid}`, async ({ db, fsApi }) => {
      await fsApi.updateDoc(fsApi.doc(db, "profiles", uid), {
        canViewAllFlights: !!canViewAllFlights,
        updatedAt: fsApi.serverTimestamp(),
      });
    });
  }

  async function setScheduleAccess(uid, canEditSchedule) {
    return runOp("update", `profiles/${uid}`, async ({ db, fsApi }) => {
      await fsApi.updateDoc(fsApi.doc(db, "profiles", uid), {
        canEditSchedule: !!canEditSchedule,
        updatedAt: fsApi.serverTimestamp(),
      });
    });
  }

  async function getIdToken() {
    const F = fb();
    if (!F || !F.auth || !F.auth.currentUser) return "";
    try {
      return await F.auth.currentUser.getIdToken();
    } catch (_) {
      return "";
    }
  }

  const VALID_AUDIT_ACTIONS = ["staff_deleted", "user_access_removed", "staff_duty_removed"];
  function buildAuditLogDoc(entry, ts) {
    const F = fb();
    const uid = String(entry.actor_uid || (F && F.auth && F.auth.currentUser && F.auth.currentUser.uid) || "").trim().slice(0, 128);
    const companyId = String(entry.company_id || "").trim().slice(0, 128);
    const action = VALID_AUDIT_ACTIONS.includes(entry.action) ? entry.action : "staff_deleted";
    const targetType = entry.target_type === "user" ? "user" : "staff";
    const occurredAt = String(entry.occurred_at || new Date().toISOString()).trim().slice(0, 40);
    const docData = {
      company_id: companyId,
      action,
      actor_uid: uid,
      actor_name: (String(entry.actor_name || "Yönetici").trim().slice(0, 120)) || "Yönetici",
      actor_role: (String(entry.actor_role || "Yönetici").trim().slice(0, 80)) || "Yönetici",
      target_type: targetType,
      target_id: (String(entry.target_id || "").trim().slice(0, 128)) || "unknown",
      target_name: (String(entry.target_name || "Personel").trim().slice(0, 120)) || "Personel",
      occurred_at: occurredAt,
      createdAt: ts,
    };
    const targetRole = String(entry.target_role || "").trim().slice(0, 80);
    const targetUserId = String(entry.target_user_id || "").trim().slice(0, 128);
    const details = String(entry.details || "").trim().slice(0, 400);
    if (targetRole) docData.target_role = targetRole;
    if (targetUserId) docData.target_user_id = targetUserId;
    if (details) docData.details = details;
    return docData;
  }

  async function createAuditLog(entry) {
    const id = newId();
    return runOp("create", `audit_logs/${id}`, async ({ db, fsApi }) => {
      const ts = fsApi.serverTimestamp();
      const docData = buildAuditLogDoc(entry || {}, ts);
      await fsApi.setDoc(fsApi.doc(db, "audit_logs", id), docData);
      return { id, ...docData, created_at: docData.occurred_at };
    });
  }

  async function listAuditLogs(coId) {
    return runOp("list", "audit_logs", async ({ db, fsApi }) => {
      const q = fsApi.query(fsApi.collection(db, "audit_logs"), fsApi.where("company_id", "==", coId));
      const snap = await fsApi.getDocs(q);
      return snap.docs
        .map(docOut)
        .sort((a, b) => String(b.created_at || b.occurred_at || "").localeCompare(String(a.created_at || a.occurred_at || "")));
    });
  }

  async function removeUserProfile(uid, audit) {
    return runOp("delete", `profiles/${uid}`, async ({ db, fsApi }) => {
      if (audit && audit.company_id) {
        const logId = newId();
        const ts = fsApi.serverTimestamp();
        const batch = fsApi.writeBatch(db);
        const logData = buildAuditLogDoc({ ...audit, action: "user_access_removed", target_type: "user", target_id: uid }, ts);
        batch.delete(fsApi.doc(db, "profiles", uid));
        batch.set(fsApi.doc(db, "audit_logs", logId), logData);
        await batch.commit();
        return { id: logId, ...logData, created_at: logData.occurred_at };
      }
      await fsApi.deleteDoc(fsApi.doc(db, "profiles", uid));
      return null;
    });
  }

  async function resetCompanyUserPassword(opts) {
    const F = fb();
    if (!F || !F.auth.currentUser) throw new Error("Yönetici oturumu bulunamadı.");
    const coId = String(opts.companyId || "").trim();
    const targetUid = String(opts.targetUid || "").trim();
    const newUsername = String(opts.username || "").trim().toLowerCase();
    const newPassword = String(opts.newPassword || "");
    const domain = String(opts.authDomain || (typeof AERODOX !== "undefined" && AERODOX.AUTH_DOMAIN) || "aerodox.app");
    const policyVer = String(opts.policyVer || (typeof AERODOX !== "undefined" && AERODOX.POLICY_VERSION) || "1");

    if (!coId || !targetUid) throw new Error("Kullanıcı kaydı bulunamadı.");
    if (targetUid === F.auth.currentUser.uid) {
      throw new Error("Kendi parolanızı Ayarlar > Profil Ayarları bölümünden değiştirebilirsiniz.");
    }
    if (!/^[a-z0-9._-]{3,30}$/.test(newUsername)) {
      throw new Error("Kullanıcı adı 3-30 karakter olmalı; yalnızca küçük harf (a-z), rakam ve . _ - kullanılabilir.");
    }
    if (newPassword.length < 8) {
      throw new Error("Yeni parola en az 8 karakter olmalıdır.");
    }

    const oldProfile = await getProfile(targetUid);
    if (!oldProfile || oldProfile.company_id !== coId) {
      throw new Error("Bu kullanıcı şirketinizde bulunamadı.");
    }
    const oldUsername = String(oldProfile.username || "").trim().toLowerCase();

    // Aynı şirkette başka bir personelde bu kullanıcı adı kullanılıyor mu?
    const coProfiles = await listProfiles(coId).catch(() => []);
    if (coProfiles.some(p => p.id !== targetUid && String(p.username || "").trim().toLowerCase() === newUsername)) {
      throw new Error("Bu kullanıcı adı şirketinizde başka bir personelde kullanılıyor.");
    }

    // login_aliases/{newUsername} çakışma ve şirket aidiyeti kontrolü
    try {
      const aliasSnap = await F.fsApi.getDoc(F.fsApi.doc(F.db, "login_aliases", newUsername));
      if (aliasSnap.exists()) {
        const ad = aliasSnap.data() || {};
        if (!ad.company_id) {
          throw new Error("Bu kullanıcı adı sistemde rezerve durumda. Lütfen farklı bir kullanıcı adı belirleyin.");
        }
        if (ad.company_id !== coId) {
          throw new Error("Bu kullanıcı adı başka bir şirkette kullanılıyor.");
        }
      }
    } catch (e) {
      if (e && e.message && /kullanıcı adı/i.test(e.message)) throw e;
    }

    // Eski kullanıcı adı farklıysa ve bu şirkete ait bir alias kaydı varsa pasif et
    let deactivateOldAlias = false;
    if (oldUsername && oldUsername !== newUsername) {
      try {
        const oldAliasSnap = await F.fsApi.getDoc(F.fsApi.doc(F.db, "login_aliases", oldUsername));
        if (oldAliasSnap.exists()) {
          const oad = oldAliasSnap.data() || {};
          if (oad.company_id === coId) deactivateOldAlias = true;
        }
      } catch (_) {}
    }

    const newAuthKey = makeAuthKey("usr_");
    const newAuthEmail = `${newAuthKey}@${domain}`;
    const createdAuth = await F.authApi.createAuthUserIsolated(
      newAuthEmail,
      newPassword,
      oldProfile.full_name || newUsername
    );

    // Bağlı personel kartlarını yeni UID'e taşı
    let linkedStaffIds = [];
    try {
      const stSnap = await F.fsApi.getDocs(
        F.fsApi.query(F.fsApi.collection(F.db, "staff"), F.fsApi.where("company_id", "==", coId))
      );
      linkedStaffIds = stSnap.docs
        .filter(d => (d.data() || {}).user_id === targetUid)
        .map(d => d.id);
    } catch (_) {}

    return runOp("write", `profiles/${createdAuth.uid}`, async ({ db, fsApi }) => {
      const batch = fsApi.writeBatch(db);
      const ts = fsApi.serverTimestamp();
      const nextProfile = {
        full_name: String(oldProfile.full_name || newUsername).trim().slice(0, 120),
        username: newUsername,
        email: newAuthEmail,
        company_id: coId,
        role: VALID_PROFILE_ROLES.includes(oldProfile.role) ? oldProfile.role : "staff",
        canViewAllFlights: !!oldProfile.canViewAllFlights,
        auth_mode: "password",
        google_email: "",
        consent_version: String(oldProfile.consent_version || policyVer),
        explicit_version: String(oldProfile.explicit_version || policyVer),
        loc_consent: !!oldProfile.loc_consent,
        createdAt: ts,
        updatedAt: ts,
      };
      if (Array.isArray(oldProfile.roles) && oldProfile.roles.length) {
        nextProfile.roles = normalizeRolesPayload(oldProfile.roles).roles;
      }
      if (oldProfile.camo) nextProfile.camo = String(oldProfile.camo).slice(0, 80);
      if ("canEditSchedule" in oldProfile) nextProfile.canEditSchedule = !!oldProfile.canEditSchedule;
      if (oldProfile.avatarData) nextProfile.avatarData = oldProfile.avatarData;

      batch.set(fsApi.doc(db, "profiles", createdAuth.uid), nextProfile);
      batch.set(fsApi.doc(db, "login_aliases", newUsername), {
        auth_key: newAuthKey,
        company_id: coId,
        active: true,
        updatedAt: ts,
      });
      if (deactivateOldAlias) {
        batch.set(fsApi.doc(db, "login_aliases", oldUsername), {
          auth_key: "",
          company_id: coId,
          active: false,
          updatedAt: ts,
        });
      }
      if (targetUid !== createdAuth.uid) {
        batch.delete(fsApi.doc(db, "profiles", targetUid));
      }
      linkedStaffIds.forEach(sid => {
        batch.update(fsApi.doc(db, "staff", sid), {
          user_id: createdAuth.uid,
          updatedAt: ts,
        });
      });

      await batch.commit();
      return {
        oldUid: targetUid,
        newUid: createdAuth.uid,
        username: newUsername,
        newPassword,
        fullName: nextProfile.full_name,
        wasGoogle: oldProfile.auth_mode === "google" || oldProfile.auth_mode === "both",
      };
    });
  }

  /* ---------- Join Requests ---------- */
  async function createJoinRequest(user, companyId, companyName, fullName, policyVer) {
    const id = newId();
    const un = String((user.email || "").split("@")[0] || "user").toLowerCase();
    return runOp("create", `join_requests/${id}`, async ({ db, fsApi }) => {
      const ts = fsApi.serverTimestamp();
      await fsApi.setDoc(fsApi.doc(db, "join_requests", id), {
        user_id: user.id,
        username: un,
        full_name: String(fullName || un).trim(),
        company_id: companyId,
        company_name: String(companyName || "").trim(),
        status: "pending",
        consent_version: String(policyVer || "1"),
        explicit_version: String(policyVer || "1"),
        createdAt: ts,
        updatedAt: ts,
      });
      return id;
    });
  }

  async function getMyJoinRequest(uid) {
    return runOp("list", "join_requests", async ({ db, fsApi }) => {
      const q = fsApi.query(fsApi.collection(db, "join_requests"), fsApi.where("user_id", "==", uid));
      const snap = await fsApi.getDocs(q);
      const list = snap.docs.map(docOut).sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
      const r = list[0] || null;
      return r ? { ...r, company: r.company_name } : null;
    });
  }

  async function listPendingJoinRequests(coId) {
    return runOp("list", "join_requests", async ({ db, fsApi }) => {
      const q = fsApi.query(fsApi.collection(db, "join_requests"), fsApi.where("company_id", "==", coId));
      const snap = await fsApi.getDocs(q);
      return snap.docs.map(docOut)
        .filter(x => x.status === "pending")
        .sort((a, b) => String(a.created_at || "").localeCompare(String(b.created_at || "")));
    });
  }

  async function approveJoinRequest(req, jobDb) {
    return runOp("write", `join_requests/${req.id}`, async ({ db, fsApi }) => {
      const batch = fsApi.writeBatch(db);
      const ts = fsApi.serverTimestamp();
      batch.set(fsApi.doc(db, "profiles", req.user_id), {
        full_name: req.full_name,
        username: req.username || "",
        email: req.username ? `${req.username}@${(typeof AERODOX !== "undefined" && AERODOX.AUTH_DOMAIN) || "aerodox.app"}` : "",
        company_id: req.company_id,
        role: "staff",
        canViewAllFlights: false,
        consent_version: req.consent_version || "1",
        explicit_version: req.explicit_version || "1",
        loc_consent: false,
        createdAt: ts,
        updatedAt: ts,
      });
      if (jobDb && ["pilot", "copilot", "ground"].includes(jobDb)) {
        const sid = newId();
        batch.set(fsApi.doc(db, "staff", sid), {
          company_id: req.company_id,
          full_name: req.full_name,
          job_title: jobDb,
          active: true,
          user_id: req.user_id,
          sort_order: 9999,
          createdAt: ts,
          updatedAt: ts,
        });
      }
      batch.update(fsApi.doc(db, "join_requests", req.id), {
        status: "approved",
        updatedAt: ts,
      });
      await batch.commit();
    });
  }

  async function rejectJoinRequest(reqId) {
    return runOp("update", `join_requests/${reqId}`, async ({ db, fsApi }) => {
      await fsApi.updateDoc(fsApi.doc(db, "join_requests", reqId), {
        status: "rejected",
        updatedAt: fsApi.serverTimestamp(),
      });
    });
  }

  /* ---------- Staff ---------- */
  async function listStaff(coId) {
    return runOp("list", "staff", async ({ db, fsApi }) => {
      const q = fsApi.query(fsApi.collection(db, "staff"), fsApi.where("company_id", "==", coId));
      const snap = await fsApi.getDocs(q);
      return snap.docs.map(docOut).sort((a, b) => String(a.created_at || "").localeCompare(String(b.created_at || "")));
    });
  }

  async function addStaff(coId, fullName, jobTitle, userId) {
    const id = newId();
    const jt = ["pilot", "copilot", "ground"].includes(jobTitle) ? jobTitle : "ground";
    return runOp("create", `staff/${id}`, async ({ db, fsApi }) => {
      const ts = fsApi.serverTimestamp();
      const row = {
        company_id: coId,
        full_name: String(fullName || "Personel").trim().slice(0, 120) || "Personel",
        job_title: jt,
        active: true,
        sort_order: 9999,
        createdAt: ts,
        updatedAt: ts,
      };
      if (userId) row.user_id = String(userId).trim().slice(0, 128);
      await fsApi.setDoc(fsApi.doc(db, "staff", id), row);
      return { id, ...row };
    });
  }

  async function updateStaff(id, patch) {
    const clean = {};
    if ("full_name" in patch) clean.full_name = String(patch.full_name || "");
    if ("job_title" in patch) clean.job_title = ["pilot", "copilot", "ground"].includes(patch.job_title) ? patch.job_title : "ground";
    if ("active" in patch) clean.active = !!patch.active;
    if ("sort_order" in patch) clean.sort_order = Number(patch.sort_order) || 9999;
    if ("user_id" in patch) clean.user_id = patch.user_id ? String(patch.user_id) : "";
    return runOp("update", `staff/${id}`, async ({ db, fsApi }) => {
      await fsApi.updateDoc(fsApi.doc(db, "staff", id), {
        ...clean,
        updatedAt: fsApi.serverTimestamp(),
      });
    });
  }

  async function deleteStaffWithAudit(staffId, audit) {
    const logId = newId();
    return runOp("write", `staff/${staffId}`, async ({ db, fsApi }) => {
      const ts = fsApi.serverTimestamp();
      const batch = fsApi.writeBatch(db);
      const action = audit && audit.action === "staff_duty_removed" ? "staff_duty_removed" : "staff_deleted";
      const logData = buildAuditLogDoc({ ...(audit || {}), action, target_type: "staff", target_id: staffId }, ts);
      batch.update(fsApi.doc(db, "staff", staffId), {
        active: false,
        user_id: "",
        updatedAt: ts,
      });
      batch.set(fsApi.doc(db, "audit_logs", logId), logData);
      await batch.commit();
      return { id: logId, ...logData, created_at: logData.occurred_at };
    });
  }

  /* ---------- Documents ---------- */
  async function listDocuments(coId) {
    return runOp("list", "documents", async ({ db, fsApi }) => {
      const q = fsApi.query(fsApi.collection(db, "documents"), fsApi.where("company_id", "==", coId));
      const snap = await fsApi.getDocs(q);
      return snap.docs.map(docOut).sort((a, b) => String(a.created_at || "").localeCompare(String(b.created_at || "")));
    });
  }

  async function addDocument(row) {
    const id = newId();
    return runOp("create", `documents/${id}`, async ({ db, fsApi }) => {
      const docData = {
        company_id: row.company_id,
        scope: row.scope,
        doc_type: row.doc_type,
        file_name: row.file_name,
        file_mime: row.file_mime || "application/octet-stream",
        file_data: row.file_data,
        uploaded_by: row.uploaded_by,
        createdAt: fsApi.serverTimestamp(),
      };
      if (row.staff_id) docData.staff_id = row.staff_id;
      if (row.expires_on) docData.expires_on = row.expires_on;
      await fsApi.setDoc(fsApi.doc(db, "documents", id), docData);
      return { id, ...docData };
    });
  }

  async function deleteDocument(id) {
    return runOp("delete", `documents/${id}`, async ({ db, fsApi }) => {
      await fsApi.deleteDoc(fsApi.doc(db, "documents", id));
    });
  }

  /* ---------- Balloons, Balloon Docs, Maintenance Logs ---------- */
  async function listBalloons(coId) {
    return runOp("list", "balloons", async ({ db, fsApi }) => {
      const q = fsApi.query(fsApi.collection(db, "balloons"), fsApi.where("company_id", "==", coId));
      const snap = await fsApi.getDocs(q);
      return snap.docs.map(docOut).sort((a, b) => String(a.registration || "").localeCompare(String(b.registration || ""), "tr"));
    });
  }

  async function addBalloon(row) {
    const id = newId();
    return runOp("create", `balloons/${id}`, async ({ db, fsApi }) => {
      const ts = fsApi.serverTimestamp();
      const docData = {
        company_id: row.company_id,
        registration: row.registration,
        total_hours: Number(row.total_hours) || 0,
        hours_since_100h: Number(row.hours_since_100h) || 0,
        annual_due: row.annual_due || "",
        createdAt: ts,
        updatedAt: ts,
      };
      await fsApi.setDoc(fsApi.doc(db, "balloons", id), docData);
      return { id, ...docData };
    });
  }

  async function updateBalloon(id, fields) {
    const clean = {};
    const strKeys = ["registration", "last_maint_date", "annual_due", "arc_start", "temp_sensor_code", "brand", "model", "fuel_tanks", "burner_serial", "insurance_start", "camo"];
    for (const k of strKeys) {
      if (k in fields) clean[k] = fields[k] == null ? "" : String(fields[k]);
    }
    if ("total_hours" in fields) clean.total_hours = Number(fields.total_hours) || 0;
    if ("hours_since_100h" in fields) clean.hours_since_100h = Number(fields.hours_since_100h) || 0;
    return runOp("update", `balloons/${id}`, async ({ db, fsApi }) => {
      await fsApi.updateDoc(fsApi.doc(db, "balloons", id), {
        ...clean,
        updatedAt: fsApi.serverTimestamp(),
      });
      const snap = await fsApi.getDoc(fsApi.doc(db, "balloons", id));
      return snap.exists() ? docOut(snap) : { id, ...clean };
    });
  }

  async function deleteBalloon(id) {
    return runOp("delete", `balloons/${id}`, async ({ db, fsApi }) => {
      await fsApi.deleteDoc(fsApi.doc(db, "balloons", id));
    });
  }

  async function listBalloonDocs(coId) {
    return runOp("list", "balloon_docs", async ({ db, fsApi }) => {
      const q = fsApi.query(fsApi.collection(db, "balloon_docs"), fsApi.where("company_id", "==", coId));
      const snap = await fsApi.getDocs(q);
      return snap.docs.map(docOut);
    });
  }

  async function addBalloonDoc(row) {
    const id = newId();
    return runOp("create", `balloon_docs/${id}`, async ({ db, fsApi }) => {
      const docData = {
        company_id: row.company_id,
        balloon_id: row.balloon_id,
        doc_type: row.doc_type,
        file_name: row.file_name,
        file_mime: row.file_mime || "application/octet-stream",
        file_data: row.file_data,
        uploaded_by: row.uploaded_by,
        createdAt: fsApi.serverTimestamp(),
      };
      if (row.expires_on) docData.expires_on = row.expires_on;
      await fsApi.setDoc(fsApi.doc(db, "balloon_docs", id), docData);
      return { id, ...docData };
    });
  }

  async function deleteBalloonDoc(id) {
    return runOp("delete", `balloon_docs/${id}`, async ({ db, fsApi }) => {
      await fsApi.deleteDoc(fsApi.doc(db, "balloon_docs", id));
    });
  }

  async function listMaintenanceLogs(coId) {
    return runOp("list", "maintenance_logs", async ({ db, fsApi }) => {
      const q = fsApi.query(fsApi.collection(db, "maintenance_logs"), fsApi.where("company_id", "==", coId));
      const snap = await fsApi.getDocs(q);
      return snap.docs.map(docOut).sort((a, b) => String(b.done_on || "").localeCompare(String(a.done_on || "")));
    });
  }

  async function addMaintenanceLog(row) {
    const id = newId();
    return runOp("create", `maintenance_logs/${id}`, async ({ db, fsApi }) => {
      const ts = fsApi.serverTimestamp();
      const docData = {
        company_id: row.company_id,
        balloon_id: row.balloon_id,
        balloon_reg: row.balloon_reg,
        work: row.work,
        kind: row.kind === "corrective" ? "corrective" : "preventive",
        done_on: row.done_on,
        createdAt: ts,
        updatedAt: ts,
      };
      await fsApi.setDoc(fsApi.doc(db, "maintenance_logs", id), docData);
      return { id, ...docData };
    });
  }

  async function updateMaintenanceLog(id, row) {
    return runOp("update", `maintenance_logs/${id}`, async ({ db, fsApi }) => {
      const patch = {
        balloon_id: row.balloon_id,
        balloon_reg: row.balloon_reg,
        work: row.work,
        kind: row.kind === "corrective" ? "corrective" : "preventive",
        done_on: row.done_on,
        updatedAt: fsApi.serverTimestamp(),
      };
      await fsApi.updateDoc(fsApi.doc(db, "maintenance_logs", id), patch);
      return { id, ...patch };
    });
  }

  async function deleteMaintenanceLog(id) {
    return runOp("delete", `maintenance_logs/${id}`, async ({ db, fsApi }) => {
      await fsApi.deleteDoc(fsApi.doc(db, "maintenance_logs", id));
    });
  }

  /* ---------- Duty Logs ---------- */
  async function listDutyLogs(coId, sinceDate) {
    return runOp("list", "duty_logs", async ({ db, fsApi }) => {
      const q = fsApi.query(fsApi.collection(db, "duty_logs"), fsApi.where("company_id", "==", coId));
      const snap = await fsApi.getDocs(q);
      return snap.docs.map(docOut)
        .filter(x => !sinceDate || String(x.log_date || "") >= sinceDate)
        .sort((a, b) => String(a.log_date || "").localeCompare(String(b.log_date || "")));
    });
  }

  async function addDutyLog(row) {
    const id = newId();
    return runOp("create", `duty_logs/${id}`, async ({ db, fsApi }) => {
      const docData = {
        company_id: row.company_id,
        staff_id: row.staff_id,
        log_date: row.log_date,
        status: row.status,
        duty_hours: Number(row.duty_hours) || 0,
        flight_hours: Number(row.flight_hours) || 0,
        createdAt: fsApi.serverTimestamp(),
      };
      if (row.shift) docData.shift = row.shift;
      await fsApi.setDoc(fsApi.doc(db, "duty_logs", id), docData);
      return { id, ...docData };
    });
  }

  async function deleteDutyLogs(ids) {
    if (!ids || !ids.length) return;
    return runOp("delete", "duty_logs", async ({ db, fsApi }) => {
      const batch = fsApi.writeBatch(db);
      for (const id of ids) batch.delete(fsApi.doc(db, "duty_logs", id));
      await batch.commit();
    });
  }

  /* ---------- Trainings ---------- */
  async function listTrainings(coId) {
    return runOp("list", "trainings", async ({ db, fsApi }) => {
      const q = fsApi.query(fsApi.collection(db, "trainings"), fsApi.where("company_id", "==", coId));
      const snap = await fsApi.getDocs(q);
      return snap.docs.map(docOut).sort((a, b) => String(b.trained_on || "").localeCompare(String(a.trained_on || "")));
    });
  }

  async function addTraining(row) {
    const id = newId();
    return runOp("create", `trainings/${id}`, async ({ db, fsApi }) => {
      const ts = fsApi.serverTimestamp();
      const docData = {
        company_id: row.company_id,
        title: row.title,
        trained_on: row.trained_on,
        trainer: row.trainer || "",
        notes: row.notes || "",
        created_by: row.created_by,
        createdAt: ts,
        updatedAt: ts,
      };
      await fsApi.setDoc(fsApi.doc(db, "trainings", id), docData);
      return { id, ...docData };
    });
  }

  async function updateTraining(id, patch) {
    return runOp("update", `trainings/${id}`, async ({ db, fsApi }) => {
      await fsApi.updateDoc(fsApi.doc(db, "trainings", id), {
        title: patch.title,
        trained_on: patch.trained_on,
        trainer: patch.trainer || "",
        notes: patch.notes || "",
        updatedAt: fsApi.serverTimestamp(),
      });
    });
  }

  async function deleteTraining(id, fileIds) {
    return runOp("delete", `trainings/${id}`, async ({ db, fsApi }) => {
      const batch = fsApi.writeBatch(db);
      batch.delete(fsApi.doc(db, "trainings", id));
      for (const fid of (fileIds || [])) batch.delete(fsApi.doc(db, "training_files", fid));
      await batch.commit();
    });
  }

  async function listTrainingFiles(coId) {
    return runOp("list", "training_files", async ({ db, fsApi }) => {
      const q = fsApi.query(fsApi.collection(db, "training_files"), fsApi.where("company_id", "==", coId));
      const snap = await fsApi.getDocs(q);
      return snap.docs.map(docOut);
    });
  }

  async function addTrainingFile(row) {
    const id = newId();
    return runOp("create", `training_files/${id}`, async ({ db, fsApi }) => {
      const docData = {
        company_id: row.company_id,
        training_id: row.training_id,
        file_name: row.file_name,
        file_mime: row.file_mime || "application/octet-stream",
        file_data: row.file_data,
        uploaded_by: row.uploaded_by,
        createdAt: fsApi.serverTimestamp(),
      };
      await fsApi.setDoc(fsApi.doc(db, "training_files", id), docData);
      return { id, ...docData };
    });
  }

  async function deleteTrainingFile(id) {
    return runOp("delete", `training_files/${id}`, async ({ db, fsApi }) => {
      await fsApi.deleteDoc(fsApi.doc(db, "training_files", id));
    });
  }

  /* ---------- Flights, Flight Files & Live Pos ---------- */
  async function saveFlight(meta, filePayload) {
    return runOp("write", `flights/${meta.id}`, async ({ db, fsApi }) => {
      const ts = fsApi.serverTimestamp();
      const flightDoc = {
        company_id: meta.company_id,
        pilot_user: meta.pilot_user,
        pilot_name: meta.pilot_name || "Pilot",
        balloon_reg: meta.balloon_reg || "",
        name: meta.name,
        started_at: meta.started_at,
        ended_at: meta.ended_at,
        duration_sec: Number(meta.duration_sec) || 0,
        distance_m: Number(meta.distance_m) || 0,
        point_count: Number(meta.point_count) || 0,
        sim: false,
        createdAt: ts,
        updatedAt: ts,
      };
      if (meta.max_alt != null && isFinite(meta.max_alt)) flightDoc.max_alt = Number(meta.max_alt);
      const batch = fsApi.writeBatch(db);
      batch.set(fsApi.doc(db, "flights", meta.id), flightDoc);
      batch.set(fsApi.doc(db, "flight_files", meta.id), {
        company_id: meta.company_id,
        pilot_user: meta.pilot_user,
        encoding: filePayload.encoding,
        gpx_data: filePayload.gpx_data,
        updatedAt: ts,
      });
      await batch.commit();
    });
  }

  async function updateFlight(meta, filePayload) {
    return runOp("write", `flights/${meta.id}`, async ({ db, fsApi }) => {
      const ts = fsApi.serverTimestamp();
      const patch = {
        name: meta.name,
        started_at: meta.started_at,
        ended_at: meta.ended_at,
        duration_sec: Number(meta.duration_sec) || 0,
        distance_m: Number(meta.distance_m) || 0,
        point_count: Number(meta.point_count) || 0,
        updatedAt: ts,
      };
      if (meta.max_alt != null && isFinite(meta.max_alt)) patch.max_alt = Number(meta.max_alt);
      if (meta.balloon_reg != null) patch.balloon_reg = String(meta.balloon_reg || "");
      const batch = fsApi.writeBatch(db);
      batch.update(fsApi.doc(db, "flights", meta.id), patch);
      if (filePayload) {
        batch.update(fsApi.doc(db, "flight_files", meta.id), {
          encoding: filePayload.encoding,
          gpx_data: filePayload.gpx_data,
          updatedAt: ts,
        });
      }
      await batch.commit();
    });
  }

  async function listFlights(coId, uid, canViewAll, cutoffIso) {
    return runOp("list", "flights", async ({ db, fsApi }) => {
      const q = canViewAll
        ? fsApi.query(fsApi.collection(db, "flights"), fsApi.where("company_id", "==", coId))
        : fsApi.query(fsApi.collection(db, "flights"), fsApi.where("pilot_user", "==", uid));
      const snap = await fsApi.getDocs(q);
      return snap.docs.map(docOut)
        .filter(x => (!coId || x.company_id === coId) && (!cutoffIso || String(x.started_at || "") >= cutoffIso))
        .sort((a, b) => String(b.started_at || "").localeCompare(String(a.started_at || "")))
        .slice(0, 500);
    });
  }

  async function getFlightFile(flightId) {
    return runOp("get", `flight_files/${flightId}`, async ({ db, fsApi }) => {
      const snap = await fsApi.getDoc(fsApi.doc(db, "flight_files", flightId));
      return snap.exists() ? docOut(snap) : null;
    });
  }

  async function deleteFlight(flightId) {
    return runOp("delete", `flights/${flightId}`, async ({ db, fsApi }) => {
      const batch = fsApi.writeBatch(db);
      batch.delete(fsApi.doc(db, "flights", flightId));
      batch.delete(fsApi.doc(db, "flight_files", flightId));
      await batch.commit();
    });
  }

  async function purgeOldFlights(coId, uid, canViewAll, cutoffIso) {
    return runOp("delete", "flights", async ({ db, fsApi }) => {
      const q = canViewAll
        ? fsApi.query(fsApi.collection(db, "flights"), fsApi.where("company_id", "==", coId))
        : fsApi.query(fsApi.collection(db, "flights"), fsApi.where("pilot_user", "==", uid));
      const snap = await fsApi.getDocs(q);
      const old = snap.docs.map(docOut).filter(x => x.started_at && x.started_at < cutoffIso).slice(0, 100);
      if (!old.length) return 0;
      const batch = fsApi.writeBatch(db);
      for (const f of old) {
        batch.delete(fsApi.doc(db, "flights", f.id));
        batch.delete(fsApi.doc(db, "flight_files", f.id));
      }
      await batch.commit();
      return old.length;
    });
  }

  async function upsertLivePos(uid, data) {
    return runOp("write", `live_pos/${uid}`, async ({ db, fsApi }) => {
      const docData = {
        user_id: uid,
        company_id: data.company_id,
        name: data.name || "Pilot",
        lat: Number(data.lat),
        lon: Number(data.lon),
        callsign: data.callsign || "",
        updated_at: data.updated_at || new Date().toISOString(),
      };
      if (data.alt != null && isFinite(data.alt)) docData.alt = Number(data.alt);
      if (data.speed != null && isFinite(data.speed)) docData.speed = Number(data.speed);
      if (data.heading != null && isFinite(data.heading)) docData.heading = Number(data.heading);
      await fsApi.setDoc(fsApi.doc(db, "live_pos", uid), docData);
    });
  }

  async function deleteLivePos(uid) {
    return runOp("delete", `live_pos/${uid}`, async ({ db, fsApi }) => {
      await fsApi.deleteDoc(fsApi.doc(db, "live_pos", uid));
    });
  }

  function watchLivePos(coId, onData) {
    const F = fb();
    if (!F || !F.auth.currentUser || !coId) return () => {};
    const q = F.fsApi.query(F.fsApi.collection(F.db, "live_pos"), F.fsApi.where("company_id", "==", coId));
    return trackUnsub(F.fsApi.onSnapshot(
      q,
      (snap) => onData(snap.docs.map(docOut)),
      (err) => {
        if (!F.auth.currentUser) return;
        try { F.handleFirestoreError(err, "list", "live_pos"); } catch (_) {}
      }
    ));
  }

  /* ---------- Slot Merkezi & Push Tokens ---------- */
  async function getSlotStatus() {
    const F = fb();
    if (!F || !F.auth.currentUser) return null;
    return runOp("get", "slot_status/current", async ({ db, fsApi }) => {
      const snap = await fsApi.getDoc(fsApi.doc(db, "slot_status", "current"));
      return snap.exists() ? docOut(snap) : null;
    });
  }

  async function setSlotStatus(data, sigStr, source) {
    const F = fb();
    if (!F || !F.auth.currentUser) return;
    return runOp("write", "slot_status/current", async ({ db, fsApi }) => {
      await fsApi.setDoc(fsApi.doc(db, "slot_status", "current"), {
        data,
        sig: String(sigStr || "").slice(0, 1900),
        updated_at: new Date().toISOString(),
        source: String(source || "device").slice(0, 40),
      });
    });
  }

  function watchSlotStatus(onData) {
    const F = fb();
    if (!F || !F.auth.currentUser) return () => {};
    return trackUnsub(F.fsApi.onSnapshot(
      F.fsApi.doc(F.db, "slot_status", "current"),
      (snap) => { if (snap.exists()) onData(docOut(snap)); },
      (err) => {
        if (!F.auth.currentUser) return;
        try { F.handleFirestoreError(err, "get", "slot_status/current"); } catch (_) {}
      }
    ));
  }

  async function savePushToken(uid, payload) {
    return runOp("write", `push_tokens/${uid}`, async ({ db, fsApi }) => {
      const docData = {
        user_id: uid,
        company_id: payload.company_id || "",
        platform: ["ios", "android", "web"].includes(payload.platform) ? payload.platform : "web",
        token: payload.token || "",
        slot_enabled: payload.slot_enabled !== false,
        announcements_enabled: payload.announcements_enabled !== false,
        updatedAt: fsApi.serverTimestamp(),
      };
      if (payload.role) docData.role = String(payload.role).slice(0, 40);
      if (Array.isArray(payload.roles) && payload.roles.length) {
        docData.roles = normalizeRolesPayload(payload.roles).roles;
      }
      if (payload.staff_group) docData.staff_group = String(payload.staff_group).slice(0, 40);
      if (payload.slot_cfg && typeof payload.slot_cfg === "object") {
        docData.slot_cfg = payload.slot_cfg;
      }
      await fsApi.setDoc(fsApi.doc(db, "push_tokens", uid), docData);
    });
  }

  /* ---------- İki Kademeli Duyuru & Güncelleme Sistemi (Announcements & Files) ---------- */
  async function createAnnouncement(payload, rawFiles) {
    const F = fb();
    if (!F || !F.auth.currentUser) throw new Error("Oturum bulunamadı.");
    const uid = F.auth.currentUser.uid;
    const annId = newId();
    const scope = payload.scope === "platform" ? "platform" : "company";
    const coId = scope === "platform" ? "" : String(payload.company_id || "").trim();
    const targetAllCompanies = scope === "platform" ? !!payload.target_all_companies : false;
    const targetCompanyIds = scope === "platform" && !targetAllCompanies
      ? [...new Set((payload.target_company_ids || []).map(x => String(x || "").trim()).filter(Boolean))].slice(0, 200)
      : [];
    const validGroups = ["managers", "all", "pilot_group", "pilot", "copilot", "ground"];
    const targetGroup = scope === "platform"
      ? "managers"
      : (validGroups.includes(payload.target_group) ? payload.target_group : "all");
    const validCats = ["announcement", "update", "urgent"];
    const category = validCats.includes(payload.category) ? payload.category : "announcement";
    const title = String(payload.title || "").trim().slice(0, 160);
    const body = String(payload.body || "").trim().slice(0, 4000);
    if (!title || !body) throw new Error("Duyuru başlığı ve içeriği zorunludur.");
    if (scope === "platform" && !targetAllCompanies && !targetCompanyIds.length) {
      throw new Error("En az bir şirket seçin veya Tüm Şirketler seçeneğini işaretleyin.");
    }
    const expiresAt = String(payload.expires_at || "").trim().slice(0, 32);
    const createdIso = new Date().toISOString();

    const files = Array.isArray(rawFiles) ? rawFiles.slice(0, 4) : [];
    const uploadedMeta = [];
    const uploadedIds = [];

    try {
      for (const f of files) {
        const stored = await fileToStoredData(f, 820000);
        const fid = newId();
        const isImg = /^image\//i.test(stored.mime || f.type || "");
        await runOp("create", `announcement_files/${fid}`, async ({ db, fsApi }) => {
          await fsApi.setDoc(fsApi.doc(db, "announcement_files", fid), {
            announcement_id: annId,
            scope,
            company_id: coId,
            target_all_companies: targetAllCompanies,
            target_company_ids: targetCompanyIds,
            file_name: String(f.name || "ek").slice(0, 200),
            file_mime: String(stored.mime || "application/octet-stream").slice(0, 120),
            file_data: stored.dataUrl,
            file_size: Number(f.size) || stored.dataUrl.length,
            uploaded_by: uid,
            createdAt: fsApi.serverTimestamp(),
          });
        });
        uploadedIds.push(fid);
        uploadedMeta.push({
          id: fid,
          name: String(f.name || "ek").slice(0, 200),
          mime: String(stored.mime || "application/octet-stream").slice(0, 120),
          size: Number(f.size) || 0,
          is_image: isImg,
        });
      }

      const docData = {
        scope,
        company_id: coId,
        target_all_companies: targetAllCompanies,
        target_company_ids: targetCompanyIds,
        target_group: targetGroup,
        category,
        title,
        body,
        expires_at: expiresAt,
        active: true,
        attachments: uploadedMeta,
        created_by: uid,
        created_by_name: String(payload.created_by_name || "Yetkili").trim().slice(0, 120) || "Yetkili",
        created_by_role: String(payload.created_by_role || (scope === "platform" ? "super_admin" : "admin")).slice(0, 40),
        created_at_iso: createdIso,
        createdAt: F.fsApi.serverTimestamp(),
        updatedAt: F.fsApi.serverTimestamp(),
      };

      await runOp("create", `announcements/${annId}`, async ({ db, fsApi }) => {
        await fsApi.setDoc(fsApi.doc(db, "announcements", annId), docData);
      });
      return { id: annId, ...docData, created_at: createdIso };
    } catch (e) {
      // Cleanup partial attachment uploads if announcement doc write failed
      for (const fid of uploadedIds) {
        try {
          await F.fsApi.deleteDoc(F.fsApi.doc(F.db, "announcement_files", fid));
        } catch (_) {}
      }
      throw e;
    }
  }

  async function updateAnnouncement(id, patch) {
    return runOp("update", `announcements/${id}`, async ({ db, fsApi }) => {
      const upd = { updatedAt: fsApi.serverTimestamp() };
      if ("active" in patch) upd.active = !!patch.active;
      if ("title" in patch) upd.title = String(patch.title || "").trim().slice(0, 160);
      if ("body" in patch) upd.body = String(patch.body || "").trim().slice(0, 4000);
      if ("expires_at" in patch) upd.expires_at = String(patch.expires_at || "").trim().slice(0, 32);
      if ("category" in patch && ["announcement", "update", "urgent"].includes(patch.category)) {
        upd.category = patch.category;
      }
      await fsApi.updateDoc(fsApi.doc(db, "announcements", id), upd);
    });
  }

  async function deleteAnnouncement(id, attachmentIds, readIds) {
    return runOp("delete", `announcements/${id}`, async ({ db, fsApi }) => {
      const batch = fsApi.writeBatch(db);
      batch.delete(fsApi.doc(db, "announcements", id));
      for (const fid of (attachmentIds || [])) {
        if (fid) batch.delete(fsApi.doc(db, "announcement_files", fid));
      }
      for (const rid of (readIds || []).slice(0, 400)) {
        if (rid) batch.delete(fsApi.doc(db, "announcement_reads", rid));
      }
      await batch.commit();
    });
  }

  async function getAnnouncementFile(fileId) {
    return runOp("get", `announcement_files/${fileId}`, async ({ db, fsApi }) => {
      const snap = await fsApi.getDoc(fsApi.doc(db, "announcement_files", fileId));
      return snap.exists() ? docOut(snap) : null;
    });
  }

  function watchPlatformAnnouncements(onData) {
    const F = fb();
    if (!F || !F.auth.currentUser || !isSuperAdminUser(normUser(F.auth.currentUser))) return () => {};
    const q = F.fsApi.query(
      F.fsApi.collection(F.db, "announcements"),
      F.fsApi.where("scope", "==", "platform")
    );
    return trackUnsub(F.fsApi.onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map(docOut)
          .sort((a, b) => String(b.created_at_iso || b.created_at || "").localeCompare(String(a.created_at_iso || a.created_at || "")));
        onData(list);
      },
      (err) => {
        if (!F.auth.currentUser) return;
        try { F.handleFirestoreError(err, "list", "announcements"); } catch (_) {}
      }
    ));
  }

  function watchMyAnnouncements(coId, isCompanyManager, onData) {
    const F = fb();
    if (!F || !F.auth.currentUser || !coId) return () => {};
    const buckets = { company: [], platAll: [], platCo: [] };
    const emit = () => {
      const byId = new Map();
      [...buckets.platAll, ...buckets.platCo, ...buckets.company].forEach((row) => {
        if (row && row.id) byId.set(row.id, row);
      });
      const merged = [...byId.values()].sort((a, b) =>
        String(b.created_at_iso || b.created_at || "").localeCompare(String(a.created_at_iso || a.created_at || ""))
      );
      onData(merged);
    };

    const unsubs = [];
    // Tek alanlı sorgular: bileşik dizin (composite index) gerektirmez, tüm Firestore sürümlerinde anında çalışır.
    const qCo = F.fsApi.query(
      F.fsApi.collection(F.db, "announcements"),
      F.fsApi.where("company_id", "==", coId)
    );
    unsubs.push(trackUnsub(F.fsApi.onSnapshot(
      qCo,
      (snap) => {
        buckets.company = snap.docs.map(docOut).filter((r) => r && r.scope === "company");
        emit();
      },
      (err) => {
        if (!F.auth.currentUser) return;
        try { F.handleFirestoreError(err, "list", "announcements/company"); } catch (_) {}
      }
    )));

    if (isCompanyManager) {
      const qPlatAll = F.fsApi.query(
        F.fsApi.collection(F.db, "announcements"),
        F.fsApi.where("target_all_companies", "==", true)
      );
      unsubs.push(trackUnsub(F.fsApi.onSnapshot(
        qPlatAll,
        (snap) => {
          buckets.platAll = snap.docs.map(docOut).filter((r) => r && r.scope === "platform");
          emit();
        },
        (err) => {
          if (!F.auth.currentUser) return;
          try { F.handleFirestoreError(err, "list", "announcements/platform_all"); } catch (_) {}
        }
      )));

      const qPlatCo = F.fsApi.query(
        F.fsApi.collection(F.db, "announcements"),
        F.fsApi.where("target_company_ids", "array-contains", coId)
      );
      unsubs.push(trackUnsub(F.fsApi.onSnapshot(
        qPlatCo,
        (snap) => {
          buckets.platCo = snap.docs.map(docOut).filter((r) => r && r.scope === "platform");
          emit();
        },
        (err) => {
          if (!F.auth.currentUser) return;
          try { F.handleFirestoreError(err, "list", "announcements/platform_company"); } catch (_) {}
        }
      )));
    }

    return () => {
      unsubs.forEach((fn) => { try { fn(); } catch (_) {} });
    };
  }

  /* ---------- Kullanıcı Bazlı Duyuru Okundu Durumu (announcement_reads) ---------- */
  const announcementReadQueue = new Map();

  async function markAnnouncementRead(payload) {
    const F = fb();
    if (!F || !F.auth.currentUser) return null;
    const uid = F.auth.currentUser.uid;
    const annId = String((payload && payload.announcement_id) || "").trim();
    const coId = String((payload && payload.company_id) || "").trim();
    if (!annId || !coId || !/^[a-zA-Z0-9_.-]+$/.test(annId)) return null;
    const readId = `${annId}_${uid}`;
    if (readId.length > 128) return null;
    const scope = payload.scope === "platform" ? "platform" : "company";
    const userName = String(payload.user_name || F.auth.currentUser.email || "Kullanıcı").trim().slice(0, 120) || "Kullanıcı";
    const userRole = String(payload.user_role || "Personel").trim().slice(0, 40) || "Personel";
    const companyName = String(payload.company_name || "").trim().slice(0, 120);
    const dismissed = !!payload.dismissed;
    const nowIso = String(payload.read_at_iso || new Date().toISOString()).slice(0, 40);

    const prev = announcementReadQueue.get(readId) || Promise.resolve();
    const task = prev.catch(() => {}).then(() => runOp("write", `announcement_reads/${readId}`, async ({ db, fsApi }) => {
      const ref = fsApi.doc(db, "announcement_reads", readId);
      const snap = await fsApi.getDoc(ref);
      if (snap.exists()) {
        const cur = snap.data() || {};
        const upd = {
          read: true,
          dismissed: dismissed || !!cur.dismissed,
          user_name: userName,
          user_role: userRole,
          company_name: companyName || String(cur.company_name || "").slice(0, 120),
          read_at_iso: String(cur.read_at_iso || nowIso).slice(0, 40),
          updatedAt: fsApi.serverTimestamp(),
        };
        await fsApi.updateDoc(ref, upd);
        return { id: readId, ...cur, ...upd };
      }
      const docData = {
        announcement_id: annId,
        scope,
        company_id: coId,
        company_name: companyName,
        user_id: uid,
        user_name: userName,
        user_role: userRole,
        read: true,
        dismissed,
        read_at_iso: nowIso,
        readAt: fsApi.serverTimestamp(),
        updatedAt: fsApi.serverTimestamp(),
      };
      await fsApi.setDoc(ref, docData);
      return { id: readId, ...docData };
    }));
    announcementReadQueue.set(readId, task);
    task.finally(() => {
      if (announcementReadQueue.get(readId) === task) announcementReadQueue.delete(readId);
    });
    return task;
  }

  function watchMyAnnouncementReads(uid, onData) {
    const F = fb();
    if (!F || !F.auth.currentUser || !uid) return () => {};
    const q = F.fsApi.query(
      F.fsApi.collection(F.db, "announcement_reads"),
      F.fsApi.where("user_id", "==", uid)
    );
    return trackUnsub(F.fsApi.onSnapshot(
      q,
      (snap) => {
        onData(snap.docs.map(docOut));
      },
      (err) => {
        if (!F.auth.currentUser) return;
        try { F.handleFirestoreError(err, "list", "announcement_reads/mine"); } catch (_) {}
      }
    ));
  }

  function watchCompanyAnnouncementReads(coId, onData) {
    const F = fb();
    if (!F || !F.auth.currentUser || !coId) return () => {};
    const q = F.fsApi.query(
      F.fsApi.collection(F.db, "announcement_reads"),
      F.fsApi.where("company_id", "==", coId)
    );
    return trackUnsub(F.fsApi.onSnapshot(
      q,
      (snap) => {
        onData(snap.docs.map(docOut));
      },
      (err) => {
        if (!F.auth.currentUser) return;
        try { F.handleFirestoreError(err, "list", "announcement_reads/company"); } catch (_) {}
      }
    ));
  }

  function watchPlatformAnnouncementReads(onData) {
    const F = fb();
    if (!F || !F.auth.currentUser || !isSuperAdminUser(normUser(F.auth.currentUser))) return () => {};
    const q = F.fsApi.query(
      F.fsApi.collection(F.db, "announcement_reads"),
      F.fsApi.where("scope", "==", "platform")
    );
    return trackUnsub(F.fsApi.onSnapshot(
      q,
      (snap) => {
        onData(snap.docs.map(docOut));
      },
      (err) => {
        if (!F.auth.currentUser) return;
        try { F.handleFirestoreError(err, "list", "announcement_reads/platform"); } catch (_) {}
      }
    ));
  }

  async function deletePushToken(uid) {
    return runOp("delete", `push_tokens/${uid}`, async ({ db, fsApi }) => {
      await fsApi.deleteDoc(fsApi.doc(db, "push_tokens", uid));
    });
  }

  /* ---------- Hata İzleme & Kullanıcı Sorun Bildirimleri (Error Monitoring) ---------- */
  async function createErrorLog(payload) {
    const F = fb();
    if (!F || !F.auth.currentUser) return null;
    const uid = F.auth.currentUser.uid;
    const id = newId();
    const validSources = ["js_crash", "firestore", "api_slot", "user_report"];
    const validSev = ["critical", "error", "warning", "info"];
    const validPlat = ["web", "android", "ios"];
    const source = validSources.includes(payload && payload.source) ? payload.source : "js_crash";
    const severity = validSev.includes(payload && payload.severity) ? payload.severity : "error";
    const platform = validPlat.includes(payload && payload.platform) ? payload.platform : "web";
    const cleanStr = (v, max) => String(v == null ? "" : v).replace(/\u0000/g, "").trim().slice(0, max);
    const title = cleanStr(payload && payload.title, 160) || "Uygulama Hatası";
    const message = cleanStr(payload && payload.message, 1000) || title;
    const occurredAt = cleanStr(payload && payload.occurred_at, 40) || new Date().toISOString();
    const docData = {
      source,
      severity,
      category: cleanStr(payload && payload.category, 80),
      title,
      message,
      stack: cleanStr(payload && payload.stack, 4000),
      route_tab: cleanStr(payload && payload.route_tab, 40),
      company_id: cleanStr(payload && payload.company_id, 128),
      company_name: cleanStr(payload && payload.company_name, 120),
      user_id: uid,
      user_name: cleanStr(payload && payload.user_name, 120),
      user_role: cleanStr(payload && payload.user_role, 40),
      platform,
      app_version: cleanStr(payload && payload.app_version, 32),
      device_info: cleanStr(payload && payload.device_info, 260),
      occurred_at: occurredAt,
      status: "open",
      admin_note: "",
      resolved_at: "",
      createdAt: F.fsApi.serverTimestamp(),
      updatedAt: F.fsApi.serverTimestamp(),
    };
    await F.fsApi.setDoc(F.fsApi.doc(F.db, "error_logs", id), docData);
    return { id, ...docData, created_at: occurredAt };
  }

  async function listErrorLogs(maxCount) {
    const F = fb();
    if (!F || !F.auth.currentUser || !isSuperAdminUser(normUser(F.auth.currentUser))) return [];
    return runOp("list", "error_logs", async ({ db, fsApi }) => {
      const q = fsApi.query(
        fsApi.collection(db, "error_logs"),
        fsApi.orderBy("createdAt", "desc"),
        fsApi.limit(maxCount || 250)
      );
      const snap = await fsApi.getDocs(q);
      return snap.docs.map(docOut);
    });
  }

  function watchErrorLogs(onData, maxCount) {
    const F = fb();
    if (!F || !F.auth.currentUser || !isSuperAdminUser(normUser(F.auth.currentUser))) return () => {};
    const q = F.fsApi.query(
      F.fsApi.collection(F.db, "error_logs"),
      F.fsApi.orderBy("createdAt", "desc"),
      F.fsApi.limit(maxCount || 250)
    );
    return trackUnsub(F.fsApi.onSnapshot(
      q,
      (snap) => onData(snap.docs.map(docOut)),
      (err) => {
        if (!F.auth.currentUser) return;
        try { F.handleFirestoreError(err, "list", "error_logs"); } catch (_) {}
      }
    ));
  }

  async function updateErrorLog(id, patch) {
    return runOp("update", `error_logs/${id}`, async ({ db, fsApi }) => {
      const validStatuses = ["open", "investigating", "resolved", "ignored"];
      const status = validStatuses.includes(patch && patch.status) ? patch.status : "open";
      const adminNote = String(patch && patch.admin_note != null ? patch.admin_note : "").slice(0, 2000);
      const resolvedAt = status === "resolved"
        ? (String(patch && patch.resolved_at || "").slice(0, 40) || new Date().toISOString())
        : "";
      await fsApi.updateDoc(fsApi.doc(db, "error_logs", id), {
        status,
        admin_note: adminNote,
        resolved_at: resolvedAt,
        updatedAt: fsApi.serverTimestamp(),
      });
    });
  }

  async function deleteErrorLog(id) {
    return runOp("delete", `error_logs/${id}`, async ({ db, fsApi }) => {
      await fsApi.deleteDoc(fsApi.doc(db, "error_logs", id));
    });
  }

  async function deleteErrorLogsBatch(ids) {
    const arr = Array.isArray(ids) ? ids.filter(Boolean) : [];
    if (!arr.length) return 0;
    return runOp("delete", "error_logs", async ({ db, fsApi }) => {
      let deleted = 0;
      for (let i = 0; i < arr.length; i += 400) {
        const chunk = arr.slice(i, i + 400);
        const batch = fsApi.writeBatch(db);
        chunk.forEach((id) => batch.delete(fsApi.doc(db, "error_logs", id)));
        await batch.commit();
        deleted += chunk.length;
      }
      return deleted;
    });
  }

  /* ---------- Online Sınav (Exams, Exam Media, Exam Attempts) ---------- */
  async function listExams(coId) {
    return runOp("list", "exams", async ({ db, fsApi }) => {
      const q = fsApi.query(fsApi.collection(db, "exams"), fsApi.where("company_id", "==", coId));
      const snap = await fsApi.getDocs(q);
      return snap.docs.map(docOut).sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
    });
  }

  async function saveExam(exam, isNew) {
    const id = exam.id || newId();
    const groups = (exam.target_groups || []).filter(g => ["Pilot", "Gözlemci Pilot", "Yer Ekibi"].includes(g));
    return runOp(isNew ? "create" : "update", `exams/${id}`, async ({ db, fsApi }) => {
      const ts = fsApi.serverTimestamp();
      const base = {
        company_id: exam.company_id,
        title: String(exam.title || "").trim().slice(0, 200),
        description: String(exam.description || "").trim().slice(0, 1000),
        pass_score: Math.max(0, Math.min(100, Math.round(Number(exam.pass_score) || 70))),
        duration_min: Math.max(0, Math.min(240, Math.round(Number(exam.duration_min) || 0))),
        target_groups: groups.length ? groups : ["Pilot"],
        active: exam.active !== false,
        questions: exam.questions || [],
        updatedAt: ts,
      };
      if (isNew) {
        await fsApi.setDoc(fsApi.doc(db, "exams", id), {
          ...base,
          created_by: exam.created_by,
          createdAt: ts,
        });
      } else {
        await fsApi.updateDoc(fsApi.doc(db, "exams", id), base);
      }
      return id;
    });
  }

  async function deleteExam(examId) {
    return runOp("delete", `exams/${examId}`, async ({ db, fsApi }) => {
      await fsApi.deleteDoc(fsApi.doc(db, "exams", examId));
    });
  }

  async function uploadExamJpg(coId, examId, uid, file) {
    const nameLower = String(file.name || "").toLowerCase();
    const mimeLower = String(file.type || "").toLowerCase();
    const isJpg = mimeLower === "image/jpeg" || mimeLower === "image/jpg" || /\.jpe?g$/i.test(nameLower);
    if (!isJpg) {
      throw new Error("Sınav görselleri yalnızca JPG (.jpg / .jpeg) formatında olabilir.");
    }
    const dataUrl = await compressImageToDataUrl(file, 1200, 0.78, 450000);
    const id = newId();
    return runOp("create", `exam_media/${id}`, async ({ db, fsApi }) => {
      await fsApi.setDoc(fsApi.doc(db, "exam_media", id), {
        company_id: coId,
        exam_id: examId,
        mime: "image/jpeg",
        data_url: dataUrl,
        created_by: uid,
        createdAt: fsApi.serverTimestamp(),
      });
      return { id, data_url: dataUrl };
    });
  }

  async function getExamMediaMap(coId, mediaIds) {
    const unique = [...new Set((mediaIds || []).filter(Boolean))];
    const map = {};
    if (!unique.length) return map;
    return runOp("get", "exam_media", async ({ db, fsApi }) => {
      await Promise.all(unique.map(async (mid) => {
        try {
          const snap = await fsApi.getDoc(fsApi.doc(db, "exam_media", mid));
          if (snap.exists()) {
            const d = snap.data();
            if (d && d.data_url) map[mid] = d.data_url;
          }
        } catch (_) {}
      }));
      return map;
    });
  }

  async function submitExamAttempt(attempt) {
    const id = newId();
    return runOp("create", `exam_attempts/${id}`, async ({ db, fsApi }) => {
      const docData = {
        company_id: attempt.company_id,
        exam_id: attempt.exam_id,
        exam_title: String(attempt.exam_title || "").slice(0, 200),
        user_id: attempt.user_id,
        staff_name: String(attempt.staff_name || "Personel").slice(0, 120),
        staff_group: ["Pilot", "Gözlemci Pilot", "Yer Ekibi", "Yönetici"].includes(attempt.staff_group) ? attempt.staff_group : "Yer Ekibi",
        answers: Array.isArray(attempt.answers) ? attempt.answers : [],
        correct_count: Math.max(0, Number(attempt.correct_count) || 0),
        total_questions: Math.max(1, Number(attempt.total_questions) || 1),
        score: Math.max(0, Math.min(100, Number(attempt.score) || 0)),
        pass_score: Math.max(0, Math.min(100, Number(attempt.pass_score) || 70)),
        passed: !!attempt.passed,
        submitted_at: attempt.submitted_at || new Date().toISOString(),
        createdAt: fsApi.serverTimestamp(),
      };
      await fsApi.setDoc(fsApi.doc(db, "exam_attempts", id), docData);
      return { id, ...docData };
    });
  }

  async function listExamAttempts(coId, uid, isMgrView) {
    return runOp("list", "exam_attempts", async ({ db, fsApi }) => {
      const q = isMgrView
        ? fsApi.query(fsApi.collection(db, "exam_attempts"), fsApi.where("company_id", "==", coId))
        : fsApi.query(fsApi.collection(db, "exam_attempts"), fsApi.where("user_id", "==", uid));
      const snap = await fsApi.getDocs(q);
      return snap.docs.map(docOut)
        .filter(x => !coId || x.company_id === coId)
        .sort((a, b) => String(b.submitted_at || "").localeCompare(String(a.submitted_at || "")));
    });
  }

  async function deleteExamAttempt(id) {
    return runOp("delete", `exam_attempts/${id}`, async ({ db, fsApi }) => {
      await fsApi.deleteDoc(fsApi.doc(db, "exam_attempts", id));
    });
  }

  /* ---------- Tam Şirket Yedekleme & Eksik Kayıtları Geri Yükleme (Yalnızca Admin) ---------- */
  async function listCompanyAnnouncements(coId) {
    return runOp("list", "announcements", async ({ db, fsApi }) => {
      const q = fsApi.query(
        fsApi.collection(db, "announcements"),
        fsApi.where("company_id", "==", coId)
      );
      const snap = await fsApi.getDocs(q);
      return snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .filter((a) => a.scope === "company");
    });
  }

  async function exportCompanyBackup(coId) {
    if (!coId) throw new Error("Şirket kimliği bulunamadı.");
    const [
      company,
      staff,
      documents,
      balloons,
      balloon_docs,
      maintenance_logs,
      duty_logs,
      trainings,
      training_files,
      exams,
      announcements,
    ] = await Promise.all([
      getCompany(coId).catch(() => null),
      listStaff(coId).catch(() => []),
      listDocuments(coId).catch(() => []),
      listBalloons(coId).catch(() => []),
      listBalloonDocs(coId).catch(() => []),
      listMaintenanceLogs(coId).catch(() => []),
      listDutyLogs(coId).catch(() => []),
      listTrainings(coId).catch(() => []),
      listTrainingFiles(coId).catch(() => []),
      listExams(coId).catch(() => []),
      listCompanyAnnouncements(coId).catch(() => []),
    ]);
    return {
      format: "aviadox-company-backup",
      version: 2,
      exported_at: new Date().toISOString(),
      company: company ? {
        id: company.id || coId,
        name: company.name || "",
        logoData: company.logoData || "",
        kmlText: company.kmlText || "",
      } : { id: coId, name: "", logoData: "", kmlText: "" },
      staff: staff || [],
      documents: documents || [],
      balloons: balloons || [],
      balloon_docs: balloon_docs || [],
      maintenance_logs: maintenance_logs || [],
      duty_logs: duty_logs || [],
      trainings: trainings || [],
      training_files: training_files || [],
      exams: exams || [],
      announcements: announcements || [],
    };
  }

  async function restoreCompanyBackup(coId, uid, payload) {
    if (!payload || typeof payload !== "object") throw new Error("Geçersiz JSON dosyası.");
    const norm = (v) => String(v == null ? "" : v).trim().toLocaleLowerCase("tr-TR");
    const normJob = (j) => {
      const s = String(j || "").toLowerCase();
      if (s === "pilot") return "pilot";
      if (s === "copilot" || s === "co-pilot" || s.includes("gözlemci")) return "copilot";
      return "ground";
    };

    const [
      curCo,
      exStaff,
      exDocs,
      exBalloons,
      exBDocs,
      exMLogs,
      exDuty,
      exTrainings,
      exTFiles,
      exExams,
      exAnns,
    ] = await Promise.all([
      getCompany(coId).catch(() => null),
      listStaff(coId).catch(() => []),
      listDocuments(coId).catch(() => []),
      listBalloons(coId).catch(() => []),
      listBalloonDocs(coId).catch(() => []),
      listMaintenanceLogs(coId).catch(() => []),
      listDutyLogs(coId).catch(() => []),
      listTrainings(coId).catch(() => []),
      listTrainingFiles(coId).catch(() => []),
      listExams(coId).catch(() => []),
      listCompanyAnnouncements(coId).catch(() => []),
    ]);

    const added = {
      company_assets: 0, staff: 0, documents: 0, balloons: 0, balloon_docs: 0,
      maintenance_logs: 0, duty_logs: 0, trainings: 0, training_files: 0, exams: 0, announcements: 0,
    };
    const skipped = {
      company_assets: 0, staff: 0, documents: 0, balloons: 0, balloon_docs: 0,
      maintenance_logs: 0, duty_logs: 0, trainings: 0, training_files: 0, exams: 0, announcements: 0,
    };

    // 1. Şirket logosu ve KML (yalnızca mevcut şirkette boşsa ekle)
    if (payload.company && typeof payload.company === "object") {
      if (payload.company.logoData && (!curCo || !curCo.logoData)) {
        await updateCompanyLogo(coId, String(payload.company.logoData));
        added.company_assets++;
      } else if (payload.company.logoData) {
        skipped.company_assets++;
      }
      if (payload.company.kmlText && (!curCo || !curCo.kmlText)) {
        await updateCompanyKml(coId, String(payload.company.kmlText));
        added.company_assets++;
      } else if (payload.company.kmlText) {
        skipped.company_assets++;
      }
    }

    // 2. Personel (mevcutlara dokunma, eksikleri ekle)
    const staffKeyMap = new Map();
    const staffIdMap = {};
    (exStaff || []).forEach((s) => {
      const k = `${norm(s.full_name)}|${normJob(s.job_title)}`;
      staffKeyMap.set(k, s.id);
      staffIdMap[s.id] = s.id;
    });
    if (Array.isArray(payload.staff)) {
      for (const s of payload.staff) {
        if (!s || !s.full_name) continue;
        const job = normJob(s.job_title);
        const k = `${norm(s.full_name)}|${job}`;
        if (staffKeyMap.has(k)) {
          if (s.id) staffIdMap[s.id] = staffKeyMap.get(k);
          skipped.staff++;
          continue;
        }
        const created = await addStaff(coId, String(s.full_name).trim(), job);
        staffKeyMap.set(k, created.id);
        if (s.id) staffIdMap[s.id] = created.id;
        if (s.active === false || s.sort_order != null) {
          await updateStaff(created.id, {
            active: s.active !== false,
            sort_order: s.sort_order != null ? Number(s.sort_order) : 9999,
          });
        }
        added.staff++;
      }
    }

    // 3. Balonlar (tescil bazlı)
    const balKeyMap = new Map();
    const balloonIdMap = {};
    (exBalloons || []).forEach((b) => {
      const k = norm(b.registration);
      balKeyMap.set(k, b.id);
      balloonIdMap[b.id] = b.id;
    });
    if (Array.isArray(payload.balloons)) {
      for (const b of payload.balloons) {
        if (!b || !b.registration) continue;
        const k = norm(b.registration);
        if (balKeyMap.has(k)) {
          if (b.id) balloonIdMap[b.id] = balKeyMap.get(k);
          skipped.balloons++;
          continue;
        }
        const created = await addBalloon({
          company_id: coId,
          registration: String(b.registration).trim(),
          total_hours: Number(b.total_hours) || 0,
          hours_since_100h: Number(b.hours_since_100h) || 0,
          annual_due: b.annual_due || "",
        });
        balKeyMap.set(k, created.id);
        if (b.id) balloonIdMap[b.id] = created.id;
        await updateBalloon(created.id, {
          last_maint_date: b.last_maint_date || "",
          arc_start: b.arc_start || "",
          temp_sensor_code: b.temp_sensor_code || "",
          brand: b.brand || "",
          model: b.model || "",
          fuel_tanks: b.fuel_tanks || "",
          burner_serial: b.burner_serial || "",
          insurance_start: b.insurance_start || "",
          camo: b.camo || "",
        });
        added.balloons++;
      }
    }

    // 4. Şirket & Personel Evrakları
    const docKeySet = new Set(
      (exDocs || []).map((d) => `${d.scope || "company"}|${d.staff_id || ""}|${norm(d.doc_type)}|${norm(d.file_name)}|${d.expires_on || ""}`)
    );
    if (Array.isArray(payload.documents)) {
      for (const d of payload.documents) {
        if (!d || !d.doc_type) continue;
        const sc = d.scope === "staff" ? "staff" : "company";
        const sid = sc === "staff" ? ((d.staff_id && staffIdMap[d.staff_id]) || d.staff_id || "") : "";
        const k = `${sc}|${sid}|${norm(d.doc_type)}|${norm(d.file_name)}|${d.expires_on || ""}`;
        if (docKeySet.has(k)) { skipped.documents++; continue; }
        await addDocument({
          company_id: coId,
          scope: sc,
          staff_id: sid,
          doc_type: String(d.doc_type),
          expires_on: d.expires_on || "",
          file_name: d.file_name || "evrak",
          file_mime: d.file_mime || "application/octet-stream",
          file_data: d.file_data || "",
          uploaded_by: uid,
        });
        docKeySet.add(k);
        added.documents++;
      }
    }

    // 5. Balon Evrakları
    const bdocKeySet = new Set(
      (exBDocs || []).map((d) => `${d.balloon_id || ""}|${norm(d.doc_type)}|${norm(d.file_name)}|${d.expires_on || ""}`)
    );
    if (Array.isArray(payload.balloon_docs)) {
      for (const d of payload.balloon_docs) {
        if (!d || !d.doc_type) continue;
        const bid = (d.balloon_id && balloonIdMap[d.balloon_id]) || d.balloon_id || "";
        if (!bid) continue;
        const k = `${bid}|${norm(d.doc_type)}|${norm(d.file_name)}|${d.expires_on || ""}`;
        if (bdocKeySet.has(k)) { skipped.balloon_docs++; continue; }
        await addBalloonDoc({
          company_id: coId,
          balloon_id: bid,
          doc_type: String(d.doc_type),
          expires_on: d.expires_on || "",
          file_name: d.file_name || "balon_evrak",
          file_mime: d.file_mime || "application/octet-stream",
          file_data: d.file_data || "",
          uploaded_by: uid,
        });
        bdocKeySet.add(k);
        added.balloon_docs++;
      }
    }

    // 6. Bakım Kayıtları
    const mlogKeySet = new Set(
      (exMLogs || []).map((m) => `${m.balloon_id || ""}|${String(m.done_on || "").slice(0, 10)}|${m.kind || "preventive"}|${norm(m.work)}`)
    );
    if (Array.isArray(payload.maintenance_logs)) {
      for (const m of payload.maintenance_logs) {
        if (!m || !m.work || !m.done_on) continue;
        const bid = (m.balloon_id && balloonIdMap[m.balloon_id]) || m.balloon_id || "imported";
        const kind = m.kind === "corrective" ? "corrective" : "preventive";
        const doneOn = String(m.done_on).slice(0, 10);
        const k = `${bid}|${doneOn}|${kind}|${norm(m.work)}`;
        if (mlogKeySet.has(k)) { skipped.maintenance_logs++; continue; }
        await addMaintenanceLog({
          company_id: coId,
          balloon_id: bid,
          balloon_reg: m.balloon_reg || "BALON",
          work: String(m.work).slice(0, 500),
          kind,
          done_on: doneOn,
        });
        mlogKeySet.add(k);
        added.maintenance_logs++;
      }
    }

    // 7. Uçuş & Çalışma Çizelgesi Kayıtları
    const dutyKeySet = new Set(
      (exDuty || []).map((l) => `${l.staff_id || ""}|${String(l.log_date || "").slice(0, 10)}|${l.status || "flew"}|${Number(l.duty_hours) || 0}|${Number(l.flight_hours) || 0}`)
    );
    if (Array.isArray(payload.duty_logs)) {
      for (const l of payload.duty_logs) {
        if (!l || !l.log_date || !l.staff_id) continue;
        const sid = staffIdMap[l.staff_id] || l.staff_id;
        const logDate = String(l.log_date).slice(0, 10);
        const st = ["flew", "leave", "field_cancel", "pre_cancel"].includes(l.status) ? l.status : "flew";
        const dh = Number(l.duty_hours) || 0;
        const fh = Number(l.flight_hours) || 0;
        const k = `${sid}|${logDate}|${st}|${dh}|${fh}`;
        if (dutyKeySet.has(k)) { skipped.duty_logs++; continue; }
        await addDutyLog({
          company_id: coId,
          staff_id: sid,
          log_date: logDate,
          status: st,
          duty_hours: dh,
          flight_hours: fh,
          shift: l.shift || "",
        });
        dutyKeySet.add(k);
        added.duty_logs++;
      }
    }

    // 8. Eğitimler ve Eğitim Evrakları
    const trKeyMap = new Map();
    const trainingIdMap = {};
    (exTrainings || []).forEach((t) => {
      const k = `${norm(t.title)}|${String(t.trained_on || "").slice(0, 10)}`;
      trKeyMap.set(k, t.id);
      trainingIdMap[t.id] = t.id;
    });
    if (Array.isArray(payload.trainings)) {
      for (const t of payload.trainings) {
        if (!t || !t.title || !t.trained_on) continue;
        const dStr = String(t.trained_on).slice(0, 10);
        const k = `${norm(t.title)}|${dStr}`;
        if (trKeyMap.has(k)) {
          if (t.id) trainingIdMap[t.id] = trKeyMap.get(k);
          skipped.trainings++;
          continue;
        }
        const created = await addTraining({
          company_id: coId,
          title: String(t.title).slice(0, 200),
          trained_on: dStr,
          trainer: t.trainer || "",
          notes: t.notes || "",
          created_by: uid,
        });
        trKeyMap.set(k, created.id);
        if (t.id) trainingIdMap[t.id] = created.id;
        added.trainings++;
      }
    }

    const tfKeySet = new Set(
      (exTFiles || []).map((f) => `${f.training_id || ""}|${norm(f.file_name)}`)
    );
    if (Array.isArray(payload.training_files)) {
      for (const f of payload.training_files) {
        if (!f || !f.file_name) continue;
        const tid = (f.training_id && trainingIdMap[f.training_id]) || f.training_id || "";
        if (!tid) continue;
        const k = `${tid}|${norm(f.file_name)}`;
        if (tfKeySet.has(k)) { skipped.training_files++; continue; }
        await addTrainingFile({
          company_id: coId,
          training_id: tid,
          file_name: String(f.file_name),
          file_mime: f.file_mime || "application/octet-stream",
          file_data: f.file_data || "",
          uploaded_by: uid,
        });
        tfKeySet.add(k);
        added.training_files++;
      }
    }

    // 9. Online Sınavlar
    const examKeySet = new Set((exExams || []).map((e) => norm(e.title)));
    if (Array.isArray(payload.exams)) {
      for (const e of payload.exams) {
        if (!e || !e.title) continue;
        const k = norm(e.title);
        if (examKeySet.has(k)) { skipped.exams++; continue; }
        const copy = { ...e };
        delete copy.id;
        copy.company_id = coId;
        copy.created_by = uid;
        await saveExam(copy);
        examKeySet.add(k);
        added.exams++;
      }
    }

    // 10. Şirket İçi Duyurular
    const annKeySet = new Set(
      (exAnns || []).map((a) => `${norm(a.title)}|${norm(a.body).slice(0, 120)}`)
    );
    if (Array.isArray(payload.announcements)) {
      for (const a of payload.announcements) {
        if (!a || !a.title || !a.body || (a.scope && a.scope !== "company")) continue;
        const k = `${norm(a.title)}|${norm(a.body).slice(0, 120)}`;
        if (annKeySet.has(k)) { skipped.announcements++; continue; }
        await createAnnouncement({
          scope: "company",
          company_id: coId,
          target_all_companies: false,
          target_company_ids: [],
          target_group: a.target_group || "all",
          category: a.category || "announcement",
          title: String(a.title).slice(0, 160),
          body: String(a.body).slice(0, 4000),
          active: a.active !== false,
          expires_at: a.expires_at || "",
          created_by: uid,
          created_by_name: a.created_by_name || "",
          files: [],
        });
        annKeySet.add(k);
        added.announcements++;
      }
    }

    const totalAdded = Object.values(added).reduce((s, n) => s + n, 0);
    const totalSkipped = Object.values(skipped).reduce((s, n) => s + n, 0);
    return { added, skipped, totalAdded, totalSkipped };
  }

  async function importSupabaseBackup(coId, uid, payload) {
    const res = await restoreCompanyBackup(coId, uid, payload);
    return res.added;
  }

  return {
    isReady,
    newId,
    currentUser,
    waitForAuthReady,
    onAuthChange,
    signIn,
    signInWithGoogle,
    linkGoogleAccount,
    unlinkGoogleAccount,
    linkExistingAccountToCurrentGoogle,
    sendVerificationEmail,
    reloadCurrentUser,
    isSuperAdminUser,
    signUp,
    signOut,
    detachAllListeners,
    changePassword,
    deleteAuthUser,
    compressImageToDataUrl,
    fileToStoredData,
    openStoredFile,
    listCompanyDirectory,
    listAllCompanies,
    getCompany,
    createCompanyWithAdmin,
    resolveLoginEmail,
    getCompanyManagerInfo,
    provisionCompanyAndManager,
    updateCompanyManagerCredentials,
    updateCompanySubscription,
    updateCompanyLogo,
    updateCompanyKml,
    getProfile,
    listProfiles,
    updateOwnProfile,
    setUserRole,
    setUserRoles: setUserRole,
    setFlightLogAccess,
    setScheduleAccess,
    getIdToken,
    removeUserProfile,
    resetCompanyUserPassword,
    createJoinRequest,
    getMyJoinRequest,
    listPendingJoinRequests,
    approveJoinRequest,
    rejectJoinRequest,
    listStaff,
    addStaff,
    updateStaff,
    deleteStaffWithAudit,
    createAuditLog,
    listAuditLogs,
    listDocuments,
    addDocument,
    deleteDocument,
    listBalloons,
    addBalloon,
    updateBalloon,
    deleteBalloon,
    listBalloonDocs,
    addBalloonDoc,
    deleteBalloonDoc,
    listMaintenanceLogs,
    addMaintenanceLog,
    updateMaintenanceLog,
    deleteMaintenanceLog,
    listDutyLogs,
    addDutyLog,
    deleteDutyLogs,
    listTrainings,
    addTraining,
    updateTraining,
    deleteTraining,
    listTrainingFiles,
    addTrainingFile,
    deleteTrainingFile,
    saveFlight,
    updateFlight,
    listFlights,
    getFlightFile,
    deleteFlight,
    purgeOldFlights,
    upsertLivePos,
    deleteLivePos,
    watchLivePos,
    getSlotStatus,
    setSlotStatus,
    watchSlotStatus,
    savePushToken,
    deletePushToken,
    listExams,
    saveExam,
    deleteExam,
    uploadExamJpg,
    getExamMediaMap,
    submitExamAttempt,
    listExamAttempts,
    deleteExamAttempt,
    createErrorLog,
    listErrorLogs,
    watchErrorLogs,
    updateErrorLog,
    deleteErrorLog,
    deleteErrorLogsBatch,
    createAnnouncement,
    updateAnnouncement,
    deleteAnnouncement,
    getAnnouncementFile,
    watchPlatformAnnouncements,
    watchMyAnnouncements,
    markAnnouncementRead,
    watchMyAnnouncementReads,
    watchCompanyAnnouncementReads,
    watchPlatformAnnouncementReads,
    listCompanyAnnouncements,
    exportCompanyBackup,
    restoreCompanyBackup,
    importSupabaseBackup,
  };
})();
