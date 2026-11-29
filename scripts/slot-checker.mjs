#!/usr/bin/env node
/**
 * AviaDoX Bulut Slot Merkezi Kontrolcüsü (Katman 1 — Push Bildirim Motoru)
 *
 * Sıfır harici bağımlılıkla (Node 20 yerleşik crypto + fetch) çalışır:
 *  1. Resmî Kapadokya Slot Merkezi sayfasını (shmkapadokya.kapadokya.edu.tr) ve
 *     gerekirse aviationweather.gov LTAZ METAR/TAF verisini çeker.
 *  2. www/slot.js ile birebir aynı fail-safe sektör bayrak ayrıştırıcısını uygular.
 *  3. Firebase Firestore `slot_status/current` belgesini okur/günceller.
 *  4. Bayrak veya geçerlilik imzası değiştiğinde `push_tokens` koleksiyonundaki
 *     aktif kullanıcılara FCM HTTP v1 ile özel `aviadox_slot.wav` sesli push gönderir.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const SLOT_SITE_URL = "https://shmkapadokya.kapadokya.edu.tr/";
const METAR_RAW_URL = "https://aviationweather.gov/api/data/metar?ids=LTAZ&format=raw";
const TAF_RAW_URL = "https://aviationweather.gov/api/data/taf?ids=LTAZ&format=raw";

const CAP_LAT = 38.7235072;
const CAP_LON = 34.7194168;
const TR_TZ_MIN = 180;

const FL = {
  red: ["🔴", "UÇULMAZ"],
  yellow: ["🟡", "UÇULMAZ (sarı bayrak)"],
  green: ["🟢", "UÇULABİLİR"],
};

function stripHtmlText(s) {
  return String(s || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function flagFromImg(src) {
  const s = String(src || "").toLowerCase();
  if (!s) return null;
  if (/red|kirmizi/.test(s)) return "red";
  if (/yellow|sari|orange|amber/.test(s)) return "yellow";
  if (/green|yesil/.test(s)) return "green";
  return null;
}

function flagFromTitle(title) {
  const s = String(title || "").toLocaleLowerCase("tr");
  if (!s) return null;
  if (/uçul(?:a)?maz|ucul(?:a)?maz|iptal|kırmızı|kirmizi/.test(s)) return "red";
  if (/sarı|sari|bekle|kısıtlı|kisitli/.test(s)) return "yellow";
  if (/uçulabilir|uculabilir|yeşil|yesil/.test(s)) return "green";
  return null;
}

function reconcileFlag(imgFlag, titleFlag) {
  if (imgFlag && titleFlag) {
    if (imgFlag === titleFlag) return imgFlag;
    if (imgFlag === "red" || titleFlag === "red") return "red";
    return "yellow";
  }
  return imgFlag || titleFlag || null;
}

function formatSectorName(raw) {
  const cleaned = String(raw || "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(
      /\s+(?:U[CÇ]UL(?:A)?MAZ|U[CÇ]ULAB[İI]L[İI]R|KIRMIZI(?:\s+BAYRAK)?|SARI(?:\s+BAYRAK)?|YE[SŞ][İI]L(?:\s+BAYRAK)?|[İI]PTAL)\b.*$/i,
      ""
    )
    .trim();
  if (!cleaned) return "";
  const m = /^SEKT[ÖO]R\s+([A-ZÇĞİÖŞÜ0-9]+)$/i.exec(cleaned);
  if (m) return "Sektör " + m[1].toLocaleUpperCase("tr");
  return cleaned;
}

export function parseSlotHtml(html) {
  if (!html || typeof html !== "string") return null;
  const items = [];
  const parts = String(html).split(/<div[^>]*class="[^"]*\bsector-div\b[^"]*"[^>]*>/i).slice(1);

  for (const rawPart of parts) {
    const block = rawPart.split(/<div[^>]*id="Sektorler"/i)[0];
    const h3m = block.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i);
    const titleRaw = h3m ? stripHtmlText(h3m[1]) : "";
    const imgm = block.match(/<img[^>]*src=["']([^"']*flags\/[^"']+)["']/i);
    const fl = reconcileFlag(flagFromImg(imgm ? imgm[1] : ""), flagFromTitle(titleRaw));
    if (!fl) continue;

    const name = formatSectorName(titleRaw) || `Sektör ${items.length + 1}`;
    let desc = "";
    const pMatches = block.matchAll(/<p([^>]*)class="[^"]*\bsector-text\b[^"]*"([^>]*)>([\s\S]*?)<\/p>/gi);
    for (const pm of pMatches) {
      const attrs = (pm[1] || "") + " " + (pm[2] || "");
      if (/display\s*:\s*none/i.test(attrs) || /\bhidden\b/i.test(attrs)) continue;
      const txt = stripHtmlText(pm[3]);
      if (txt) {
        desc = txt;
        break;
      }
    }

    const h4s = [...block.matchAll(/<h4[^>]*>([\s\S]*?)<\/h4>/gi)].map((m) => stripHtmlText(m[1]));
    let updated = "";
    let valid = "";
    for (let i = 0; i < h4s.length - 1; i++) {
      const k = h4s[i].toLocaleLowerCase("tr");
      if (k.includes("güncelleme") && !updated) updated = h4s[i + 1];
      else if (k.includes("geçerli") && !valid) valid = h4s[i + 1];
    }

    items.push({ name, flag: fl, label: (FL[fl] && FL[fl][1]) || "", desc, updated, valid });
  }

  if (!items.length) return null;

  const fullText = stripHtmlText(html);
  let metar = "";
  let taf = "";
  const metarMatch = fullText.match(/\bMETAR\s+LTAZ\s+[A-Z0-9\/\s=+-]{12,180}/);
  if (metarMatch) metar = metarMatch[0].trim();
  const tafMatch = fullText.match(/\bTAF\s+(?:AMD\s+|COR\s+)?LTAZ\s+[A-Z0-9\/\s=+-]{12,260}/);
  if (tafMatch) taf = tafMatch[0].trim();

  const firstUpd = (items.find((i) => i.updated) || {}).updated || "";
  const firstVal = (items.find((i) => i.valid) || {}).valid || "";

  return {
    items,
    updated: firstUpd || new Date().toLocaleString("tr-TR", { timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" }),
    valid: firstVal,
    metar,
    taf,
    tafErr: "",
    source: "cloud",
  };
}

export function computeSig(d) {
  return JSON.stringify((d && Array.isArray(d.items) ? d.items : []).map((i) => `${i.name}:${i.flag}:${i.valid || ""}`));
}

export function formatSummary(d) {
  if (!d || !Array.isArray(d.items) || !d.items.length) return "Slot Merkezi durumu güncellendi.";
  return d.items
    .map((i) => {
      const f = FL[i.flag] || ["⚪", i.label || "—"];
      return `${f[0]} ${i.name}: ${f[1]}`;
    })
    .join(" · ");
}

/* ---------- Kapadokya (UTC+3) Astronomik Gün Doğumu ---------- */
const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;

export function cappadociaSunriseMin(y, mo, day) {
  const jd = Date.UTC(y, mo, day) / 86400000 + 2440587.5;
  const T = (jd - 2451545.0) / 36525.0;
  const L0 = (280.46646 + T * (36000.76983 + T * 0.0003032)) % 360;
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const Mr = rad(M);
  const L0r = rad(L0);
  const C =
    Math.sin(Mr) * (1.914602 - T * (0.004817 + 0.000014 * T)) +
    Math.sin(2 * Mr) * (0.019993 - 0.000101 * T) +
    Math.sin(3 * Mr) * 0.000289;
  const omega = 125.04 - 1934.136 * T;
  const lambda = L0 + C - 0.00569 - 0.00478 * Math.sin(rad(omega));
  const eps0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
  const eps = eps0 + 0.00256 * Math.cos(rad(omega));
  const decl = Math.asin(Math.sin(rad(eps)) * Math.sin(rad(lambda)));
  const varY = Math.tan(rad(eps) / 2) ** 2;
  const eqTime =
    4 *
    deg(
      varY * Math.sin(2 * L0r) -
        2 * e * Math.sin(Mr) +
        4 * e * varY * Math.sin(Mr) * Math.cos(2 * L0r) -
        0.5 * varY * varY * Math.sin(4 * L0r) -
        1.25 * e * e * Math.sin(2 * Mr)
    );
  const cosHA =
    Math.cos(rad(90.833)) / (Math.cos(rad(CAP_LAT)) * Math.cos(decl)) - Math.tan(rad(CAP_LAT)) * Math.tan(decl);
  const ha = deg(Math.acos(Math.max(-1, Math.min(1, cosHA))));
  const solarNoon = 720 - 4 * CAP_LON - eqTime + TR_TZ_MIN;
  return solarNoon - 4 * ha;
}

function parseHM(str, fallbackMin) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(str || "").trim());
  if (!m) return fallbackMin;
  return Math.max(0, Math.min(23, Number(m[1]))) * 60 + Math.max(0, Math.min(59, Number(m[2])));
}

export function isInUserWindow(slotCfg, nowMs, slotData) {
  const cfg = slotCfg && typeof slotCfg === "object" ? slotCfg : {};
  if (cfg.enabled === false) return false;
  const d = new Date((nowMs || Date.now()) + TR_TZ_MIN * 60000);
  const trMin = d.getUTCHours() * 60 + d.getUTCMinutes();
  const sunrise = cappadociaSunriseMin(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const preMin = Number.isFinite(Number(cfg.preSunriseMin)) ? Number(cfg.preSunriseMin) : 45;
  const startMin = sunrise - preMin;
  const stopMin = parseHM(cfg.stopAfter, 480);
  if (trMin < startMin) return false;
  const allClosed = !!(slotData && Array.isArray(slotData.items) && slotData.items.length > 0 && slotData.items.every((i) => i.flag !== "green"));
  if (trMin >= stopMin && allClosed) return false;
  return true;
}

/* ---------- Google OAuth2 (Service Account RS256 JWT) & Firestore REST Helpers ---------- */
function b64url(input) {
  return Buffer.from(input).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function getGoogleAccessToken(sa) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64url(
    JSON.stringify({
      iss: sa.client_email,
      scope: "https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase.messaging",
      aud: sa.token_uri || "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    })
  );
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(`${header}.${claim}`);
  const sigB64 = signer.sign(sa.private_key, "base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const assertion = `${header}.${claim}.${sigB64}`;

  const res = await fetch(sa.token_uri || "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  if (!res.ok) throw new Error(`OAuth token alınamadı (${res.status}): ${await res.text()}`);
  const json = await res.json();
  return json.access_token;
}

function toFsValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === "boolean") return { booleanValue: v };
  if (typeof v === "number") return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === "string") return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toFsValue) } };
  if (typeof v === "object") {
    const fields = {};
    for (const [k, val] of Object.entries(v)) {
      if (val !== undefined) fields[k] = toFsValue(val);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(v) };
}

function fromFsValue(v) {
  if (!v || typeof v !== "object") return null;
  if ("nullValue" in v) return null;
  if ("booleanValue" in v) return !!v.booleanValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return Number(v.doubleValue);
  if ("stringValue" in v) return String(v.stringValue);
  if ("timestampValue" in v) return String(v.timestampValue);
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(fromFsValue);
  if ("mapValue" in v) {
    const out = {};
    for (const [k, val] of Object.entries(v.mapValue.fields || {})) out[k] = fromFsValue(val);
    return out;
  }
  return null;
}

function fromFsDoc(doc) {
  if (!doc || !doc.fields) return null;
  const out = {};
  for (const [k, val] of Object.entries(doc.fields)) out[k] = fromFsValue(val);
  return out;
}

async function fetchText(url, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        "User-Agent": "AviaDoX-SlotMonitor/2.0",
        Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8",
        "Cache-Control": "no-cache",
      },
    });
    if (!res.ok) return null;
    return await res.text();
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function loadFirebaseConfig() {
  let fileCfg = {};
  try {
    fileCfg = JSON.parse(fs.readFileSync(path.join(ROOT, "firebase-applet-config.json"), "utf8"));
  } catch (_) {}
  return {
    projectId: process.env.FIREBASE_PROJECT_ID || fileCfg.projectId || "",
    databaseId: process.env.FIREBASE_DATABASE_ID || fileCfg.firestoreDatabaseId || "(default)",
  };
}

async function sendFcmPush(projectId, accessToken, token, title, body, sig) {
  const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`;
  const payload = {
    message: {
      token,
      notification: { title, body },
      data: { type: "slot_update", sig: String(sig || "") },
      android: {
        priority: "HIGH",
        notification: {
          channel_id: "aviadox_slot_v2",
          sound: "aviadox_slot",
          default_sound: false,
          icon: "ic_stat_aviadox",
        },
      },
      apns: {
        headers: { "apns-priority": "10" },
        payload: {
          aps: {
            alert: { title, body },
            sound: "aviadox_slot.wav",
            badge: 1,
            "content-available": 1,
          },
        },
      },
    },
  };

  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  return { ok: res.ok, status: res.status, text: res.ok ? "" : await res.text() };
}

async function main() {
  const forceNotify = process.argv.includes("--force-notify") || process.env.FORCE_NOTIFY === "true" || process.env.FORCE_NOTIFY === "1";
  const saRaw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON || "";
  if (!saRaw.trim()) {
    console.log("Bilgi: FIREBASE_SERVICE_ACCOUNT_JSON ortam değişkeni tanımlı değil — bulut Slot kontrolü atlandı.");
    console.log("Kurulum için SUPABASE_TO_FIREBASE_MIGRATION.md dosyasındaki 3. adımı izleyin.");
    return;
  }

  let sa;
  try {
    sa = JSON.parse(saRaw);
  } catch (e) {
    throw new Error("FIREBASE_SERVICE_ACCOUNT_JSON geçerli JSON değil: " + e.message);
  }

  const fbCfg = loadFirebaseConfig();
  const projectId = fbCfg.projectId || sa.project_id;
  const databaseId = fbCfg.databaseId || "(default)";
  if (!projectId) throw new Error("Firebase projectId bulunamadı.");

  console.log(`==> Slot Merkezi çekiliyor (${SLOT_SITE_URL})...`);
  const html = await fetchText(`${SLOT_SITE_URL}?_t=${Date.now()}`, 20000);
  if (!html) {
    console.warn("Uyarı: Resmî Slot Merkezi sayfasına şu an ulaşılamadı.");
    return;
  }

  const parsed = parseSlotHtml(html);
  if (!parsed || !parsed.items || !parsed.items.length) {
    console.warn("Uyarı: Sayfadan geçerli sektör bayrağı ayrıştırılamadı (fail-safe: güncelleme yapılmadı).");
    return;
  }

  if (!parsed.metar) {
    const m = await fetchText(METAR_RAW_URL, 10000);
    if (m && m.trim()) parsed.metar = m.trim();
  }
  if (!parsed.taf) {
    const t = await fetchText(TAF_RAW_URL, 10000);
    if (t && t.trim()) parsed.taf = t.trim();
  }

  const nextSig = computeSig(parsed);
  const summary = formatSummary(parsed);
  console.log("==> Güncel Slot Özeti:", summary);

  const accessToken = await getGoogleAccessToken(sa);
  const fsBase = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents`;

  // Mevcut Firestore slot_status/current belgesini oku
  let prevSig = "";
  let prevUpdatedAt = 0;
  const curRes = await fetch(`${fsBase}/slot_status/current`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (curRes.ok) {
    const prevDoc = fromFsDoc(await curRes.json());
    if (prevDoc) {
      prevSig = String(prevDoc.sig || "");
      prevUpdatedAt = prevDoc.updated_at ? Date.parse(prevDoc.updated_at) || 0 : 0;
    }
  }

  const changed = Boolean(prevSig && prevSig !== nextSig);
  const stale = Date.now() - prevUpdatedAt > 10 * 60000;

  if (changed || !prevSig || stale || forceNotify) {
    const nowIso = new Date().toISOString();
    const docBody = {
      fields: {
        data: toFsValue(parsed),
        sig: toFsValue(nextSig),
        updated_at: toFsValue(nowIso),
        source: toFsValue("cloud"),
      },
    };
    const putRes = await fetch(`${fsBase}/slot_status/current`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(docBody),
    });
    if (!putRes.ok) {
      throw new Error(`Firestore slot_status/current yazılamadı (${putRes.status}): ${await putRes.text()}`);
    }
    console.log(`==> Firestore slot_status/current güncellendi (değişim=${changed}).`);
  } else {
    console.log("==> Slot durumunda değişiklik yok.");
  }

  if (!changed && !forceNotify) {
    console.log("==> Push bildirimi gerekmiyor (imza aynı).");
    return;
  }

  // push_tokens koleksiyonunu oku ve uygun cihazlara FCM push gönder
  const tokRes = await fetch(`${fsBase}/push_tokens?pageSize=500`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!tokRes.ok) {
    console.warn(`Uyarı: push_tokens okunamadı (${tokRes.status}): ${await tokRes.text()}`);
    return;
  }
  const tokJson = await tokRes.json();
  const docs = Array.isArray(tokJson.documents) ? tokJson.documents : [];
  let sent = 0;
  let skipped = 0;
  let failed = 0;

  for (const rawDoc of docs) {
    const d = fromFsDoc(rawDoc);
    if (!d || !d.slot_enabled || !d.token || typeof d.token !== "string" || d.token.length < 16) {
      skipped++;
      continue;
    }
    if (!forceNotify && !isInUserWindow(d.slot_cfg, Date.now(), parsed)) {
      skipped++;
      continue;
    }
    const r = await sendFcmPush(
      projectId,
      accessToken,
      d.token,
      "🚩 AviaDoX · Slot Merkezi Güncellendi",
      summary,
      nextSig
    );
    if (r.ok) sent++;
    else {
      failed++;
      console.warn(`FCM gönderim hatası (${r.status}): ${r.text.slice(0, 180)}`);
    }
  }

  console.log(`==> FCM özeti: gönderilen=${sent}, atlanan=${skipped}, hatalı=${failed}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error("Slot kontrol hatası:", err);
    process.exit(1);
  });
}
