import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const root = process.cwd();
const vendorDir = path.join(root, 'www', 'vendor');
fs.mkdirSync(vendorDir, { recursive: true });

// 1. Copy firebase-applet-config.json into www/vendor/firebase-config.json so the browser/Capacitor app can import or load it offline
const cfgSrc = path.join(root, 'firebase-applet-config.json');
if (!fs.existsSync(cfgSrc)) {
  throw new Error('firebase-applet-config.json bulunamadi! Once Firebase kurulumunu tamamlayin.');
}
const firebaseCfg = JSON.parse(fs.readFileSync(cfgSrc, 'utf8'));

// Optional native Google OAuth IDs (populated by scripts/configure-ios-google-oauth.mjs or CI env vars)
let nativeOAuth = {
  webClientId: String(firebaseCfg.oAuthClientId || '').trim(),
  iosClientId: String(process.env.IOS_GOOGLE_CLIENT_ID || '').trim(),
  iosReversedClientId: String(process.env.IOS_GOOGLE_REVERSED_CLIENT_ID || '').trim(),
};
const nativeOAuthPath = path.join(vendorDir, 'native-oauth.json');
if (fs.existsSync(nativeOAuthPath)) {
  try {
    const fileOAuth = JSON.parse(fs.readFileSync(nativeOAuthPath, 'utf8'));
    nativeOAuth = {
      webClientId: String(fileOAuth.webClientId || nativeOAuth.webClientId || '').trim(),
      iosClientId: String(nativeOAuth.iosClientId || fileOAuth.iosClientId || '').trim(),
      iosReversedClientId: String(nativeOAuth.iosReversedClientId || fileOAuth.iosReversedClientId || '').trim(),
    };
  } catch (_) {}
}
const repoIosPlist = path.join(root, 'ios-config', 'GoogleService-Info.plist');
if ((!nativeOAuth.iosClientId || !nativeOAuth.iosReversedClientId) && fs.existsSync(repoIosPlist)) {
  try {
    const xml = fs.readFileSync(repoIosPlist, 'utf8');
    const getKey = (k) => {
      const m = xml.match(new RegExp(`<key>\\s*${k}\\s*</key>\\s*<string>([^<]*)</string>`, 'i'));
      return m ? m[1].trim() : '';
    };
    if (!nativeOAuth.iosClientId) nativeOAuth.iosClientId = getKey('CLIENT_ID');
    if (!nativeOAuth.iosReversedClientId) nativeOAuth.iosReversedClientId = getKey('REVERSED_CLIENT_ID');
  } catch (_) {}
}
if (!nativeOAuth.iosReversedClientId && nativeOAuth.iosClientId.endsWith('.apps.googleusercontent.com')) {
  const prefix = nativeOAuth.iosClientId.slice(0, -'.apps.googleusercontent.com'.length);
  if (prefix) nativeOAuth.iosReversedClientId = `com.googleusercontent.apps.${prefix}`;
}

// 2. Build self-contained offline-ready Firebase browser bundle (window.AVFB)
const fbEntryCode = `
import { initializeApp, getApps, deleteApp } from 'firebase/app';
import {
  getAuth,
  initializeAuth,
  GoogleAuthProvider,
  EmailAuthProvider,
  signInWithPopup,
  signInWithCredential,
  linkWithPopup,
  linkWithCredential,
  unlink,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  signOut,
  updatePassword,
  updateProfile,
  onAuthStateChanged,
  deleteUser,
  indexedDBLocalPersistence,
  browserLocalPersistence,
  inMemoryPersistence,
  browserPopupRedirectResolver,
  setPersistence,
} from 'firebase/auth';
import { SocialLogin } from '@capgo/capacitor-social-login';
import {
  getFirestore,
  initializeFirestore,
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  writeBatch,
  serverTimestamp,
  deleteField,
  Timestamp,
} from 'firebase/firestore';

const firebaseConfig = ${JSON.stringify(firebaseCfg)};
const nativeOAuthConfig = ${JSON.stringify(nativeOAuth)};

const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
const isNativeCap = typeof window !== 'undefined'
  && window.Capacitor
  && typeof window.Capacitor.isNativePlatform === 'function'
  && window.Capacitor.isNativePlatform();

let db;
if (isNativeCap) {
  try {
    db = initializeFirestore(app, {
      experimentalForceLongPolling: true,
      useFetchStreams: false,
    }, firebaseConfig.firestoreDatabaseId);
  } catch (_) {
    db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
} else {
  db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
}

let auth;
try {
  if (isNativeCap) {
    // iOS WKWebView (capacitor://localhost) ortaminda indexedDBLocalPersistence
    // oturum kaydi sirasinda sonsuz kilitlenmeye (deadlock) yol acar; yalnizca localStorage kullan.
    auth = initializeAuth(app, {
      persistence: browserLocalPersistence,
    });
  } else {
    auth = initializeAuth(app, {
      persistence: [indexedDBLocalPersistence, browserLocalPersistence],
      popupRedirectResolver: browserPopupRedirectResolver,
    });
  }
} catch (_) {
  auth = getAuth(app);
  setPersistence(auth, browserLocalPersistence).catch(() => {});
}

function getIsolatedAuth(secApp) {
  try {
    return initializeAuth(secApp, { persistence: inMemoryPersistence });
  } catch (_) {
    return getAuth(secApp);
  }
}

async function createAuthUserIsolated(email, password, displayName) {
  const secName = 'provision_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
  const secApp = initializeApp(firebaseConfig, secName);
  const secAuth = getIsolatedAuth(secApp);
  try {
    const cred = await createUserWithEmailAndPassword(secAuth, email, password);
    if (displayName) {
      await updateProfile(cred.user, { displayName }).catch(() => {});
    }
    const uid = cred.user.uid;
    const userEmail = cred.user.email || email;
    await signOut(secAuth).catch(() => {});
    return { uid, email: userEmail, displayName: displayName || '' };
  } finally {
    await deleteApp(secApp).catch(() => {});
  }
}

async function verifyCredentialsIsolated(email, password) {
  const secName = 'verify_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
  const secApp = initializeApp(firebaseConfig, secName);
  const secAuth = getIsolatedAuth(secApp);
  try {
    const cred = await signInWithEmailAndPassword(secAuth, email, password);
    const out = {
      uid: cred.user.uid,
      email: cred.user.email || email,
      providers: Array.isArray(cred.user.providerData) ? cred.user.providerData.map((p) => p.providerId) : [],
    };
    await signOut(secAuth).catch(() => {});
    return out;
  } finally {
    await deleteApp(secApp).catch(() => {});
  }
}

const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
};

function handleFirestoreError(error, operationType, path) {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser ? auth.currentUser.uid : null,
      email: auth.currentUser ? auth.currentUser.email : null,
      emailVerified: auth.currentUser ? auth.currentUser.emailVerified : null,
      isAnonymous: auth.currentUser ? auth.currentUser.isAnonymous : null,
      tenantId: auth.currentUser ? auth.currentUser.tenantId : null,
      providerInfo: auth.currentUser && auth.currentUser.providerData
        ? auth.currentUser.providerData.map((p) => ({
            providerId: p.providerId,
            email: p.email,
          }))
        : [],
    },
    operationType,
    path: path || null,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
    return false;
  }
}

window.AVFB = {
  config: firebaseConfig,
  oauth: nativeOAuthConfig,
  socialLogin: SocialLogin,
  app,
  auth,
  db,
  OperationType,
  handleFirestoreError,
  testConnection,
  authApi: {
    GoogleAuthProvider,
    EmailAuthProvider,
    browserPopupRedirectResolver,
    signInWithPopup,
    signInWithCredential,
    linkWithPopup,
    linkWithCredential,
    unlink,
    signInWithEmailAndPassword,
    createUserWithEmailAndPassword,
    createAuthUserIsolated,
    verifyCredentialsIsolated,
    sendEmailVerification,
    signOut,
    updatePassword,
    updateProfile,
    onAuthStateChanged,
    deleteUser,
  },
  fsApi: {
    collection,
    doc,
    getDoc,
    getDocFromServer,
    getDocs,
    setDoc,
    addDoc,
    updateDoc,
    deleteDoc,
    query,
    where,
    orderBy,
    limit,
    onSnapshot,
    writeBatch,
    serverTimestamp,
    deleteField,
    Timestamp,
  },
};
`;

await build({
  stdin: {
    contents: fbEntryCode,
    resolveDir: root,
    loader: 'js',
  },
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2022', 'safari15', 'chrome100'],
  outfile: path.join(vendorDir, 'firebase-bundle.js'),
});

// 3. Build offline-ready SheetJS (xlsx) browser bundle (window.XLSX)
const xlsxEntryCode = `
import * as XLSX from 'xlsx';
window.XLSX = XLSX;
`;

await build({
  stdin: {
    contents: xlsxEntryCode,
    resolveDir: root,
    loader: 'js',
  },
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2022', 'safari15', 'chrome100'],
  outfile: path.join(vendorDir, 'xlsx-bundle.js'),
});

const fbSz = fs.statSync(path.join(vendorDir, 'firebase-bundle.js')).size;
const xlsxSz = fs.statSync(path.join(vendorDir, 'xlsx-bundle.js')).size;
console.log(`Firebase bundle -> www/vendor/firebase-bundle.js (${fbSz} bytes)`);
console.log(`XLSX bundle     -> www/vendor/xlsx-bundle.js (${xlsxSz} bytes)`);
