/* AviaDoX Modüler Dil Kayıt Havuzu — Web, PWA, Android (APK) ve iOS (IPA) çevrimdışı tam uyumlu.
 * Tüm modül dosyaları (www/lang/tr/*.js ve www/lang/en/*.js) senkron olarak buraya kaydolur. */
(function (g) {
  "use strict";
  var store = g.AVIADOX_LANG;
  if (!store) {
    store = {
      packs: {},
      add: function (lang, dict, patterns) {
        var code = String(lang || "tr").toLowerCase();
        if (!store.packs[code]) {
          store.packs[code] = { dict: {}, patterns: [] };
        }
        if (dict && typeof dict === "object") {
          var ks = Object.keys(dict);
          for (var i = 0; i < ks.length; i++) {
            store.packs[code].dict[ks[i]] = dict[ks[i]];
          }
        }
        if (Array.isArray(patterns) && patterns.length) {
          for (var j = 0; j < patterns.length; j++) {
            store.packs[code].patterns.push(patterns[j]);
          }
        }
      },
    };
    g.AVIADOX_LANG = store;
  }
})(window);
