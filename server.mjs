import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WWW_DIR = path.join(__dirname, 'www');
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const SUPER_ADMIN_EMAILS = ['pckobat@gmail.com', 'yandi.eray@gmail.com'];

let fbAppletCfg = null;
try {
  fbAppletCfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'firebase-applet-config.json'), 'utf8'));
} catch {
  fbAppletCfg = null;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.gif': 'image/gif',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.xml': 'application/xml; charset=utf-8',
  '.gpx': 'application/gpx+xml; charset=utf-8',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.wav': 'audio/wav',
};

/* ---------- Kapadokya Resmî Slot Merkezi & LTAZ METAR/TAF Sunucu Köprüsü (/api/slot) ---------- */
// Sabit resmî adresler (kullanıcıdan URL alınmaz — SSRF koruması)
const SLOT_OFFICIAL_URL = 'https://shmkapadokya.kapadokya.edu.tr/';
const LTAZ_METAR_URL = 'https://aviationweather.gov/api/data/metar?ids=LTAZ&format=raw';
const LTAZ_TAF_URL = 'https://aviationweather.gov/api/data/taf?ids=LTAZ&format=raw';
const SLOT_CACHE_TTL_MS = 30000;
const SLOT_FRESH_MIN_MS = 5000;
const SLOT_FLAG_LABELS = {
  red: 'UÇULMAZ',
  yellow: 'UÇULMAZ (sarı bayrak)',
  green: 'UÇULABİLİR',
};

let slotCache = { data: null, fetchedAt: '', fetchedMs: 0 };
let slotInFlight = null;

function stripHtmlText(s) {
  return String(s || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function slotFlagFromImg(src) {
  const s = String(src || '').toLowerCase();
  if (!s) return null;
  if (/red|kirmizi/.test(s)) return 'red';
  if (/yellow|sari|orange|amber/.test(s)) return 'yellow';
  if (/green|yesil/.test(s)) return 'green';
  return null;
}

function slotFlagFromTitle(title) {
  const s = String(title || '').toLocaleLowerCase('tr');
  if (!s) return null;
  // Havacılık emniyeti (fail-safe): olumsuz karar her zaman olumludan önce değerlendirilir
  if (/uçul(?:a)?maz|ucul(?:a)?maz|iptal|kırmızı|kirmizi/.test(s)) return 'red';
  if (/sarı|sari|bekle|kısıtlı|kisitli/.test(s)) return 'yellow';
  if (/uçulabilir|uculabilir|yeşil|yesil/.test(s)) return 'green';
  return null;
}

function slotReconcileFlag(imgFlag, titleFlag) {
  if (imgFlag && titleFlag) {
    if (imgFlag === titleFlag) return imgFlag;
    if (imgFlag === 'red' || titleFlag === 'red') return 'red';
    return 'yellow';
  }
  return imgFlag || titleFlag || null;
}

function slotFormatSectorName(raw) {
  const cleaned = String(raw || '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\s+(?:U[CÇ]UL(?:A)?MAZ|U[CÇ]ULAB[İI]L[İI]R|KIRMIZI(?:\s+BAYRAK)?|SARI(?:\s+BAYRAK)?|YE[SŞ][İI]L(?:\s+BAYRAK)?|[İI]PTAL)\b.*$/i, '')
    .trim();
  if (!cleaned) return '';
  const m = /^SEKT[ÖO]R\s+([A-ZÇĞİÖŞÜ0-9]+)$/i.exec(cleaned);
  if (m) return 'Sektör ' + m[1].toLocaleUpperCase('tr');
  return cleaned;
}

function isPlaceholderTaf(txt) {
  const t = String(txt || '').trim();
  if (!t || t.length < 18) return true;
  if (/yükleniyor|yukleniyor|loading|bulunamad|alınamad/i.test(t)) return true;
  return !/\bTAF\b/i.test(t) && !/\bLTAZ\b/i.test(t);
}

function parseOfficialSlotHtml(html) {
  if (!html || typeof html !== 'string') return null;
  const items = [];
  const parts = html.split(/<div[^>]*class="[^"]*\bsector-div\b[^"]*"[^>]*>/i).slice(1);
  for (const rawPart of parts) {
    const block = rawPart.split(/<div[^>]*id="Sektorler"/i)[0];
    const h3m = block.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i);
    const titleRaw = h3m ? stripHtmlText(h3m[1]) : '';
    const imgm = block.match(/<img[^>]*src=["']([^"']*flags\/[^"']+)["']/i);
    const fl = slotReconcileFlag(slotFlagFromImg(imgm ? imgm[1] : ''), slotFlagFromTitle(titleRaw));
    if (!fl) continue;
    const name = slotFormatSectorName(titleRaw) || `Sektör ${items.length + 1}`;
    let desc = '';
    const pMatches = block.matchAll(/<p([^>]*)class="[^"]*\bsector-text\b[^"]*"([^>]*)>([\s\S]*?)<\/p>/gi);
    for (const pm of pMatches) {
      const attrs = (pm[1] || '') + ' ' + (pm[2] || '');
      if (/display\s*:\s*none/i.test(attrs) || /\bhidden\b/i.test(attrs)) continue;
      const txt = stripHtmlText(pm[3]);
      if (txt) { desc = txt; break; }
    }
    const h4s = [...block.matchAll(/<h4[^>]*>([\s\S]*?)<\/h4>/gi)].map(m => stripHtmlText(m[1]));
    let updated = '', valid = '';
    for (let i = 0; i < h4s.length - 1; i++) {
      const k = h4s[i].toLocaleLowerCase('tr');
      if (k.includes('güncelleme') && !updated) updated = h4s[i + 1];
      else if (k.includes('geçerli') && !valid) valid = h4s[i + 1];
    }
    items.push({ name, flag: fl, label: SLOT_FLAG_LABELS[fl] || '', desc, updated, valid });
  }
  // KRİTİK EMNİYET KURALI: Geçerli .sector-div blokları bulunamadıysa ham sayfadan asla bayrak tahmin etme
  if (!items.length) return null;

  let metar = '';
  let taf = '';
  const bottomBlocks = html.split(/<div[^>]*class="[^"]*\bbottom-block\b[^"]*"[^>]*>/i).slice(1);
  for (const blk of bottomBlocks) {
    const headMatch = blk.match(/<(?:div[^>]*class="[^"]*bottom-head[^"]*"|h3|h4)[^>]*>([\s\S]*?)<\/(?:div|h3|h4)>/i);
    const head = headMatch ? stripHtmlText(headMatch[1]).toUpperCase() : '';
    const bodyMatch = blk.match(/<(?:div[^>]*class="[^"]*bottom-text[^"]*"|p)[^>]*>([\s\S]*?)<\/(?:div|p)>/i);
    const body = bodyMatch ? stripHtmlText(bodyMatch[1]) : stripHtmlText(blk).slice(0, 260);
    if (!body) continue;
    if (!metar && (head.includes('METAR') || /\bMETAR\s+LTAZ\b/i.test(body))) {
      const mm = body.match(/\bMETAR\s+LTAZ\s+[A-Z0-9\/\s=+-]{10,200}/i);
      metar = mm ? mm[0].trim() : body;
    } else if (!taf && (head.includes('TAF') || /^TAF\s+/i.test(body))) {
      if (!isPlaceholderTaf(body)) taf = body;
    }
  }

  const fullText = stripHtmlText(html);
  if (!metar) {
    const metarMatch = fullText.match(/\bMETAR\s+LTAZ\s+[A-Z0-9\/\s=+-]{12,180}/);
    if (metarMatch) metar = metarMatch[0].trim();
  }
  if (!taf) {
    const tafMatch = fullText.match(/\bTAF\s+(?:AMD\s+|COR\s+)?LTAZ\s+[A-Z0-9\/\s=+-]{12,260}/);
    if (tafMatch && !isPlaceholderTaf(tafMatch[0])) taf = tafMatch[0].trim();
  }

  const firstUpd = (items.find(i => i.updated) || {}).updated || '';
  const firstVal = (items.find(i => i.valid) || {}).valid || '';
  return {
    items,
    updated: firstUpd || new Date().toLocaleString('tr-TR', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', timeZone: 'Europe/Istanbul' }),
    valid: firstVal,
    metar,
    taf,
    tafErr: '',
    source: 'server',
  };
}

async function fetchFixedText(url, timeoutMs) {
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; AviaDoX/1.0)',
      'Accept': 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8',
      'Cache-Control': 'no-cache',
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.text();
}

async function fetchOfficialSlotSnapshot(forceFresh) {
  const now = Date.now();
  const minAge = forceFresh ? SLOT_FRESH_MIN_MS : SLOT_CACHE_TTL_MS;
  if (slotCache.data && (now - slotCache.fetchedMs) < minAge) {
    return { ok: true, data: slotCache.data, fetchedAt: slotCache.fetchedAt, cached: true };
  }
  if (slotInFlight) return await slotInFlight;

  slotInFlight = (async () => {
    try {
      const html = await fetchFixedText(SLOT_OFFICIAL_URL, 12000);
      const parsed = parseOfficialSlotHtml(html);
      if (!parsed || !parsed.items || !parsed.items.length) {
        throw new Error('Resmî Slot Merkezi sektör bilgisi ayrıştırılamadı.');
      }
      // METAR / TAF eksikse veya resmî sayfada yer tutucuysa aviationweather.gov LTAZ'dan tamamla
      const extras = [];
      if (!parsed.metar) {
        extras.push(
          fetchFixedText(LTAZ_METAR_URL, 7000)
            .then(t => { if (t && t.trim()) parsed.metar = t.trim(); })
            .catch(() => {})
        );
      }
      if (!parsed.taf) {
        extras.push(
          fetchFixedText(LTAZ_TAF_URL, 7000)
            .then(t => {
              const cleaned = String(t || '').trim();
              if (cleaned && !isPlaceholderTaf(cleaned)) parsed.taf = cleaned;
            })
            .catch(e => { parsed.tafErr = e && e.message ? e.message : ''; })
        );
      }
      if (extras.length) await Promise.all(extras);

      const fetchedAt = new Date().toISOString();
      slotCache = { data: parsed, fetchedAt, fetchedMs: Date.now() };
      return { ok: true, data: parsed, fetchedAt, cached: false };
    } catch (e) {
      if (slotCache.data) {
        return {
          ok: false,
          stale: true,
          data: slotCache.data,
          fetchedAt: slotCache.fetchedAt,
          error: e && e.message ? e.message : 'Upstream error',
        };
      }
      return {
        ok: false,
        stale: false,
        data: null,
        fetchedAt: '',
        error: e && e.message ? e.message : 'Upstream error',
      };
    } finally {
      slotInFlight = null;
    }
  })();

  return await slotInFlight;
}

/* ---------- Kapalı Uygulama (Android APK / iOS IPA) FCM HTTP v1 Duyuru Push Köprüsü ---------- */
let fcmTokenCache = { accessToken: '', expiresAt: 0 };

function base64url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function readJsonBody(req, maxBytes = 65536) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

async function verifyFirebaseIdToken(idToken) {
  if (!idToken || typeof idToken !== 'string' || idToken.length < 40) return null;
  const apiKey = fbAppletCfg && fbAppletCfg.apiKey;
  if (!apiKey) return null;
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) return null;
  const data = await res.json();
  const user = data && Array.isArray(data.users) ? data.users[0] : null;
  if (!user || !user.localId) return null;
  return {
    uid: String(user.localId),
    email: String(user.email || '').toLowerCase(),
    emailVerified: !!user.emailVerified,
  };
}

async function getGoogleAccessToken(sa) {
  const nowSec = Math.floor(Date.now() / 1000);
  if (fcmTokenCache.accessToken && fcmTokenCache.expiresAt > nowSec + 60) {
    return fcmTokenCache.accessToken;
  }
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64url(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging https://www.googleapis.com/auth/datastore',
    aud: sa.token_uri || 'https://oauth2.googleapis.com/token',
    iat: nowSec,
    exp: nowSec + 3600,
  }));
  const unsigned = `${header}.${claim}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(unsigned), sa.private_key);
  const assertion = `${unsigned}.${base64url(sig)}`;
  const res = await fetch(sa.token_uri || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`OAuth token HTTP ${res.status}`);
  const tok = await res.json();
  if (!tok.access_token) throw new Error('Missing OAuth access_token');
  fcmTokenCache = {
    accessToken: tok.access_token,
    expiresAt: nowSec + (Number(tok.expires_in) || 3500),
  };
  return tok.access_token;
}

function fsVal(v) {
  if (!v || typeof v !== 'object') return null;
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('arrayValue' in v) {
    const vals = v.arrayValue && Array.isArray(v.arrayValue.values) ? v.arrayValue.values : [];
    return vals.map(fsVal);
  }
  return null;
}

function rolesOf(role, rolesArr) {
  const out = [];
  if (Array.isArray(rolesArr)) {
    for (const r of rolesArr) {
      if (typeof r === 'string' && r && !out.includes(r)) out.push(r);
    }
  }
  if (typeof role === 'string' && role && !out.includes(role)) out.push(role);
  return out.length ? out : ['staff'];
}

function tokenMatchesAnnouncement(tokDoc, payload, senderUid) {
  if (!tokDoc || !tokDoc.token) return false;
  if (tokDoc.platform !== 'android' && tokDoc.platform !== 'ios') return false;
  if (tokDoc.user_id === senderUid) return false;
  if (tokDoc.announcements_enabled === false) return false;

  const rList = rolesOf(tokDoc.role, tokDoc.roles);
  const hasAny = (arr) => rList.some((r) => arr.includes(r));

  if (payload.scope === 'platform') {
    const mgrRoles = ['admin', 'flight_mgr', 'ground_mgr', 'quality_mgr', 'camo_admin'];
    if (!hasAny(mgrRoles)) return false;
    if (payload.targetAllCompanies) return true;
    return Array.isArray(payload.targetCompanyIds) && payload.targetCompanyIds.includes(tokDoc.company_id);
  }

  if (tokDoc.company_id !== payload.companyId) return false;
  const g = payload.targetGroup || 'all';
  if (g === 'all') return true;
  if (rList.includes('admin')) return true;
  const sg = String(tokDoc.staff_group || '');
  if (g === 'pilot_group') return sg === 'Pilot' || sg === 'Gözlemci Pilot' || rList.includes('flight_mgr');
  if (g === 'pilot') return sg === 'Pilot' || rList.includes('flight_mgr');
  if (g === 'copilot') return sg === 'Gözlemci Pilot' || rList.includes('flight_mgr');
  if (g === 'ground') return sg === 'Yer Ekibi' || rList.includes('ground_mgr');
  return false;
}

async function handleAnnouncementPush(req, res) {
  if (req.method !== 'POST') {
    res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, error: 'Method Not Allowed' }));
    return;
  }
  const authHeader = String(req.headers.authorization || '');
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const verified = await verifyFirebaseIdToken(idToken).catch(() => null);
  if (!verified) {
    res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
    return;
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (e) {
    res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, error: e.message || 'Bad Request' }));
    return;
  }

  const scope = body.scope === 'platform' ? 'platform' : 'company';
  const isSuper = verified.emailVerified && SUPER_ADMIN_EMAILS.includes(verified.email);
  if (scope === 'platform' && !isSuper) {
    res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, error: 'Forbidden' }));
    return;
  }

  const rawSa = String(process.env.FCM_SERVICE_ACCOUNT_JSON || '').trim();
  if (!rawSa) {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ ok: true, mode: 'local_realtime_only', fcmConfigured: false, sent: 0 }));
    return;
  }

  try {
    const sa = JSON.parse(rawSa);
    const projectId = sa.project_id || (fbAppletCfg && fbAppletCfg.projectId);
    const dbId = (fbAppletCfg && fbAppletCfg.firestoreDatabaseId) || '(default)';
    const accessToken = await getGoogleAccessToken(sa);

    // Company scope: verify caller's Firestore profile role is admin, flight_mgr, or ground_mgr in same company
    if (scope === 'company') {
      const profRes = await fetch(
        `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(dbId)}/documents/profiles/${encodeURIComponent(verified.uid)}`,
        { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(8000) }
      );
      if (!profRes.ok) {
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden' }));
        return;
      }
      const profDoc = await profRes.json();
      const pf = profDoc && profDoc.fields ? profDoc.fields : {};
      const callerRoles = rolesOf(fsVal(pf.role), fsVal(pf.roles));
      const coId = fsVal(pf.company_id);
      if (!callerRoles.some((r) => ['admin', 'flight_mgr', 'ground_mgr'].includes(r)) || coId !== String(body.companyId || '')) {
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden' }));
        return;
      }
    }

    const tokListRes = await fetch(
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(dbId)}/documents/push_tokens?pageSize=500`,
      { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(10000) }
    );
    if (!tokListRes.ok) throw new Error(`Firestore token lookup HTTP ${tokListRes.status}`);
    const tokJson = await tokListRes.json();
    const docs = Array.isArray(tokJson.documents) ? tokJson.documents : [];
    const tokens = docs
      .map((d) => {
        const f = d.fields || {};
        return {
          user_id: fsVal(f.user_id) || '',
          company_id: fsVal(f.company_id) || '',
          role: fsVal(f.role) || '',
          roles: fsVal(f.roles) || [],
          staff_group: fsVal(f.staff_group) || '',
          platform: fsVal(f.platform) || '',
          token: fsVal(f.token) || '',
          announcements_enabled: fsVal(f.announcements_enabled) !== false,
        };
      })
      .filter((t) => tokenMatchesAnnouncement(t, body, verified.uid));

    const notifTitle = String(body.title || 'AviaDoX Duyuru').slice(0, 140);
    const notifBody = String(body.body || '').slice(0, 240);
    let sent = 0;
    let failed = 0;

    for (const t of tokens) {
      const fcmRes = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message: {
            token: t.token,
            notification: { title: notifTitle, body: notifBody },
            data: {
              tab: 'dash',
              type: 'announcement',
              announcementId: String(body.announcementId || ''),
              scope,
            },
            android: {
              priority: 'HIGH',
              notification: {
                channel_id: 'aviadox_announcements',
                sound: 'default',
              },
            },
            apns: {
              payload: {
                aps: {
                  sound: 'default',
                  'thread-id': 'aviadox-announcements',
                },
              },
            },
          },
        }),
        signal: AbortSignal.timeout(8000),
      }).catch(() => null);
      if (fcmRes && fcmRes.ok) sent++;
      else failed++;
    }

    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ ok: true, mode: 'fcm_v1', fcmConfigured: true, matched: tokens.length, sent, failed }));
  } catch (e) {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ ok: false, mode: 'fcm_error', fcmConfigured: true, error: e && e.message ? e.message : 'FCM dispatch failed' }));
  }
}

const server = http.createServer(async (req, res) => {
  if (!req.url) {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }

  let parsedUrl;
  let pathname;
  try {
    parsedUrl = new URL(req.url, `http://localhost:${PORT}`);
    pathname = decodeURIComponent(parsedUrl.pathname);
  } catch {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }

  if (pathname === '/api/slot') {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Method Not Allowed' }));
      return;
    }
    const forceFresh = parsedUrl.searchParams.get('fresh') === '1';
    const result = await fetchOfficialSlotSnapshot(forceFresh);
    const statusCode = result.ok ? 200 : (result.data ? 200 : 502);
    res.writeHead(statusCode, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, max-age=0',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    res.end(JSON.stringify(result));
    return;
  }

  if (pathname === '/api/push/announcement') {
    await handleAnnouncementPush(req, res);
    return;
  }

  if (pathname === '/' || pathname === '') {
    pathname = '/index.html';
  }

  const resolved = path.resolve(WWW_DIR, '.' + pathname);
  if (resolved !== WWW_DIR && !resolved.startsWith(WWW_DIR + path.sep)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  let filePath = resolved;
  if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
    filePath = path.join(filePath, 'index.html');
  }

  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';

  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': 'no-cache',
  });

  if (req.method === 'HEAD') {
    res.end();
    return;
  }

  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) res.writeHead(500);
    res.end('Internal Server Error');
  });
  stream.pipe(res);
});

server.listen(PORT, HOST, () => {
  console.log(`AviaDoX dev server running at http://${HOST}:${PORT}`);
});
