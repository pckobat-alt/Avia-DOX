import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WWW_DIR = path.join(__dirname, 'www');
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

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
