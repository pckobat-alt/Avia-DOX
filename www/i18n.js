/* AviaDoX: Modüler dil (TR/EN) ve tema (otomatik/açık/koyu) motoru.
 * - Metin ve çeviri sözlükleri www/lang/tr/*.js ve www/lang/en/*.js modül dosyalarından yüklenir.
 * - Türkçe (tr) seçiliyken www/lang/tr/*.js içindeki herhangi bir kelimenin, harfin veya
 *   noktalama işaretinin sağ tarafı değiştirildiğinde tüm uygulamada anında geçerli olur.
 * - Android (APK), iOS (IPA) ve iOS <16.4 WebView tam uyumludur (lookbehind kullanmaz, fetch yapmaz). */
const I18N = (() => {
  const LK = "aviadox-lang", TK = "aviadox-theme";
  const get = k => { try { return localStorage.getItem(k); } catch (_) { return null; } };
  const put = (k, v) => { try { localStorage.setItem(k, v); } catch (_) {} };
  let lang = get(LK) || (/^tr/i.test(navigator.language || "tr") ? "tr" : "en");
  let theme = get(TK) || "auto";

  const L = "A-Za-zÇĞİÖŞÜçğıöşü0-9";
  const LR = new RegExp("[" + L + "]");
  const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  let activeDict = {};
  let activePatterns = [];
  let activeRegex = null;
  let hasRules = false;

  function compileActivePack() {
    const packs = (window.AVIADOX_LANG && window.AVIADOX_LANG.packs) || {};
    const pack = packs[lang] || { dict: {}, patterns: [] };
    const rawDict = pack.dict || {};
    const nextDict = {};
    const keys = Object.keys(rawDict);

    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const v = rawDict[k];
      if (!k || typeof v !== "string") continue;
      // Türkçe modda yalnızca kullanıcının değiştirdiği satırları (değeri anahtardan farklı olanları) derle
      if (lang === "tr" && v === k) continue;
      nextDict[k] = v;
    }

    const activeKeys = Object.keys(nextDict).sort((a, b) => b.length - a.length);
    activeDict = nextDict;
    activePatterns = Array.isArray(pack.patterns) ? pack.patterns : [];
    activeRegex = activeKeys.length
      ? new RegExp(
          activeKeys
            .map(k => escRe(k) + (/[A-Za-zÇĞİÖŞÜçğıöşü]$/.test(k) ? `(?![${L}])` : ""))
            .join("|"),
          "g"
        )
      : null;
    hasRules = !!(activeRegex || activePatterns.length);
  }

  function tx(s) {
    if (!hasRules || !s || typeof s !== "string") return s;
    if (!/[A-Za-zÇĞİÖŞÜçğıöşü]/.test(s)) return s;
    let o = s;
    for (let i = 0; i < activePatterns.length; i++) {
      o = o.replace(activePatterns[i][0], activePatterns[i][1]);
    }
    if (!activeRegex) return o;
    return o.replace(activeRegex, (m, ...a) => {
      const off = a[a.length - 2], str = a[a.length - 1];
      if (off > 0 && /^[A-Za-zÇĞİÖŞÜçğıöşü]/.test(m) && LR.test(str.charAt(off - 1))) return m;
      return activeDict[m] != null ? activeDict[m] : m;
    });
  }

  const ATTR = ["placeholder", "title", "aria-label", "alt"];
  const SKIP = { SCRIPT: 1, STYLE: 1, TEXTAREA: 1, CODE: 0 };
  function walk(n) {
    if (!hasRules || !n) return;
    if (n.nodeType === 3) {
      const p = n.parentNode;
      if (p && SKIP[p.nodeName]) return;
      const v = n.nodeValue, t = tx(v);
      if (t !== v) n.nodeValue = t;
      return;
    }
    if (n.nodeType !== 1 || SKIP[n.nodeName]) return;
    if (n.nodeName === "OPTION" && !n.hasAttribute("value")) n.setAttribute("value", n.textContent);
    for (let i = 0; i < ATTR.length; i++) {
      const a = ATTR[i];
      if (n.hasAttribute(a)) {
        const v = n.getAttribute(a), t = tx(v);
        if (t !== v) n.setAttribute(a, t);
      }
    }
    for (let c = n.firstChild; c; c = c.nextSibling) walk(c);
  }

  let mo = null;
  function init() {
    compileActivePack();
    document.documentElement.lang = lang;
    applyTheme();
    if (!hasRules) {
      if (mo) { mo.disconnect(); mo = null; }
      return;
    }
    if (mo) { mo.disconnect(); mo = null; }
    mo = new MutationObserver(ms => {
      mo.disconnect();
      try {
        for (let i = 0; i < ms.length; i++) {
          const m = ms[i];
          if (m.type === "childList") m.addedNodes.forEach(walk);
          else if (m.type === "characterData") walk(m.target);
          else if (m.type === "attributes") {
            const v = m.target.getAttribute(m.attributeName), t = tx(v);
            if (v && t !== v) m.target.setAttribute(m.attributeName, t);
          }
        }
      } finally {
        if (document.body && mo) mo.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTR });
      }
    });
    if (document.body) {
      walk(document.body);
      mo.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTR });
    }
    if (document.title) document.title = tx(document.title);
  }

  function applyTheme() {
    const r = document.documentElement;
    if (theme === "light" || theme === "dark") r.setAttribute("data-theme", theme); else r.removeAttribute("data-theme");
    const dark = theme === "dark" || (theme === "auto" && window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
    const m = document.querySelector('meta[name="theme-color"]');
    if (m) m.setAttribute("content", dark ? "#08121f" : "#0b3d91");
  }
  if (window.matchMedia) {
    try {
      const mq = window.matchMedia("(prefers-color-scheme: dark)");
      if (mq.addEventListener) mq.addEventListener("change", () => { if (theme === "auto") applyTheme(); });
    } catch (_) {}
  }

  function refresh() {
    if (typeof S !== "undefined" && S && S.user && typeof render === "function") render();
    else if (typeof loginView === "function") loginView();
    else location.reload();
  }
  function setLang(l) {
    lang = l === "en" ? "en" : "tr";
    put(LK, lang);
    init();
    refresh();
  }
  function setTheme(t) { theme = ["light", "dark"].includes(t) ? t : "auto"; put(TK, theme); applyTheme(); }
  function controls(compact) {
    const sel = (id, v, opts, fn) => `<select id="${id}" onchange="${fn}(this.value)" style="${compact ? "width:auto;margin:0;padding:8px" : ""}">${opts.map(([k, t]) => `<option value="${k}"${k === v ? " selected" : ""}>${t}</option>`).join("")}</select>`;
    const sL = sel("lg_", lang, [["tr", "Türkçe"], ["en", "English"]], "I18N.setLang"), sT = sel("th_", theme, [["auto", "Otomatik (cihaz)"], ["light", "Açık"], ["dark", "Koyu"]], "I18N.setTheme");
    return compact ? `<div style="display:flex;gap:8px;justify-content:center;margin-top:14px">${sL}${sT}</div>`
      : `<div class="card"><b>🎨 Görünüm ve dil</b><div style="height:8px"></div><label class="mu">Dil</label>${sL}<label class="mu">Tema</label>${sT}</div>`;
  }
  compileActivePack();
  if (document.readyState === "loading") { applyTheme(); document.addEventListener("DOMContentLoaded", init); } else init();
  return { tx, setLang, setTheme, controls, reload: init, get lang() { return lang; }, get theme() { return theme; } };
})();
const tx = I18N.tx;
