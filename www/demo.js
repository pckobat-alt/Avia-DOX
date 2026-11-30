/* ===== AviaDoX Tanıtım Amaçlı Etkileşimli Demo Veri Seti (window.AVDEMO) ===== */
const AVDEMO = (() => {
  "use strict";

  function pad(n) {
    return String(n).padStart(2, "0");
  }

  function isoDateOffset(daysOffset) {
    const d = new Date();
    d.setDate(d.getDate() + daysOffset);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function sampleCertDataUrl(title, subtitle, expiry) {
    const safe = s => String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="840" height="560" viewBox="0 0 840 560">
      <rect width="840" height="560" fill="#f7f9fc"/>
      <rect x="24" y="24" width="792" height="512" rx="18" fill="#ffffff" stroke="#0b3d91" stroke-width="3"/>
      <rect x="24" y="24" width="792" height="92" rx="18" fill="#0b3d91"/>
      <rect x="24" y="88" width="792" height="28" fill="#0b3d91"/>
      <text x="56" y="76" font-family="system-ui,sans-serif" font-size="28" font-weight="700" fill="#ffffff">AviaDoX · Örnek Evrak Önizlemesi (Demo)</text>
      <text x="56" y="182" font-family="system-ui,sans-serif" font-size="30" font-weight="700" fill="#132238">${safe(title)}</text>
      <text x="56" y="226" font-family="system-ui,sans-serif" font-size="20" fill="#5b6778">${safe(subtitle)}</text>
      <line x1="56" y1="262" x2="784" y2="262" stroke="#d8e0ec" stroke-width="2"/>
      <text x="56" y="314" font-family="system-ui,sans-serif" font-size="18" fill="#132238">İşletme: Kapadokya Gökyüzü Balonculuk (Tanıtım Demosu)</text>
      <text x="56" y="352" font-family="system-ui,sans-serif" font-size="18" fill="#132238">Geçerlilik / Bitiş Tarihi: ${safe(expiry || "Süresiz")}</text>
      <text x="56" y="390" font-family="system-ui,sans-serif" font-size="18" fill="#132238">Belge No: SHGM-DEMO-2026-0418</text>
      <rect x="56" y="438" width="728" height="60" rx="12" fill="#eef4ff"/>
      <text x="76" y="474" font-family="system-ui,sans-serif" font-size="16" fill="#0b3d91">Bu belge yalnızca AviaDoX tanıtım demosu için üretilmiş örnek bir önizlemedir.</text>
    </svg>`;
    const bytes = new TextEncoder().encode(svg);
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return "data:image/svg+xml;base64," + btoa(bin);
  }

  function buildSampleCappadociaGpx(name, startMs, lat0, lon0, dLat, dLon, peakAlt) {
    const pts = [];
    const totalPts = 42;
    const stepMs = 75 * 1000; // 52.5 dakikalık uçuş
    for (let i = 0; i < totalPts; i++) {
      const f = i / (totalPts - 1);
      const lat = lat0 + dLat * f + Math.sin(f * Math.PI * 2) * 0.0022;
      const lon = lon0 + dLon * f + Math.cos(f * Math.PI * 1.5) * 0.0018;
      // Kapadokya zemin ~1080 m -> zirve peakAlt -> iniş ~1095 m
      const arc = Math.sin(f * Math.PI);
      const ele = 1085 + arc * (peakAlt - 1085) + Math.sin(f * Math.PI * 3) * 32;
      const spd = 2.6 + Math.sin(f * Math.PI) * 3.1;
      const crs = (58 + f * 24 + Math.sin(f * Math.PI * 2) * 12 + 360) % 360;
      const iso = new Date(startMs + i * stepMs).toISOString().replace(/\.\d{3}Z$/, "Z");
      pts.push(
        `      <trkpt lat="${lat.toFixed(7)}" lon="${lon.toFixed(7)}">\n` +
        `        <ele>${ele.toFixed(1)}</ele>\n` +
        `        <time>${iso}</time>\n` +
        `        <extensions><gpxtpx:TrackPointExtension><gpxtpx:speed>${spd.toFixed(2)}</gpxtpx:speed><gpxtpx:course>${crs.toFixed(1)}</gpxtpx:course></gpxtpx:TrackPointExtension></extensions>\n` +
        `      </trkpt>`
      );
    }
    const firstIso = new Date(startMs).toISOString().replace(/\.\d{3}Z$/, "Z");
    return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="AviaDoX Demo"
  xmlns="http://www.topografix.com/GPX/1/1"
  xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v2">
  <metadata><name>${name}</name><time>${firstIso}</time></metadata>
  <trk><name>${name}</name><trkseg>
${pts.join("\n")}
  </trkseg></trk>
</gpx>`;
  }

  function createDemoData() {
    const today = new Date();
    const curMonth = `${today.getFullYear()}-${pad(today.getMonth() + 1)}`;
    const dayOfMonth = today.getDate();
    const prevDate = (offset) => {
      const g = Math.max(1, dayOfMonth - offset);
      return `${curMonth}-${pad(g)}`;
    };

    const company = {
      id: "demo-co",
      name: "Kapadokya Gökyüzü Balonculuk (Demo)",
      daily_slot_limit: 6,
      annual_price: 180000,
      currency: "TRY",
      billing_cycle: "yearly",
      manager_uid: "demo-admin",
      manager_name: "Ahmet Yılmaz",
      manager_username: "demo.yonetici",
      status: "active",
      notes: "Slot Sayısı: 6 · Yıllık kurumsal lisans örneği",
      created_at: new Date(Date.now() - 45 * 864e5).toISOString(),
    };

    const user = {
      id: "demo-admin",
      uid: "demo-admin",
      email: "demo.yonetici@aviadox.com",
      displayName: "Ahmet Yılmaz",
      emailVerified: true,
      user_metadata: { full_name: "Ahmet Yılmaz" },
    };

    const profile = {
      id: "demo-admin",
      full_name: "Ahmet Yılmaz",
      username: "demo.yonetici",
      email: "demo.yonetici@aviadox.com",
      company_id: "demo-co",
      role: "admin",
      canViewAllFlights: true,
      canEditSchedule: true,
      consent_version: "1",
      explicit_version: "1",
      loc_consent: true,
    };

    const allStaff = [
      { id: "st-1", n: "Ahmet Yılmaz", r: "Pilot", on: true, u: "demo-admin", o: 1 },
      { id: "st-2", n: "Mert Kaya", r: "Pilot", on: true, u: "demo-u2", o: 2 },
      { id: "st-3", n: "Selin Demir", r: "Gözlemci Pilot", on: true, u: "demo-u3", o: 3 },
      { id: "st-4", n: "Emre Arslan", r: "Yer Ekibi", on: true, u: "demo-u4", o: 4 },
      { id: "st-5", n: "Hasan Çelik", r: "Yer Ekibi", on: true, u: "demo-u5", o: 5 },
    ];

    const profiles = [
      profile,
      { id: "demo-u2", full_name: "Mert Kaya", username: "mert.kaya", email: "mert.kaya@aerodox.app", company_id: "demo-co", role: "flight_mgr", canViewAllFlights: true, canEditSchedule: true },
      { id: "demo-u3", full_name: "Selin Demir", username: "selin.demir", email: "selin.demir@aerodox.app", company_id: "demo-co", role: "quality_mgr", canViewAllFlights: false, canEditSchedule: false },
      { id: "demo-u4", full_name: "Emre Arslan", username: "emre.arslan", email: "emre.arslan@aerodox.app", company_id: "demo-co", role: "ground_mgr", canViewAllFlights: false, canEditSchedule: false },
      { id: "demo-u5", full_name: "Hasan Çelik", username: "hasan.celik", email: "hasan.celik@aerodox.app", company_id: "demo-co", role: "staff", canViewAllFlights: false, canEditSchedule: false },
    ];

    const docs = [
      { id: "d-co-1", k: "co", sid: null, t: "İşletme El Kitabı", d: isoDateOffset(210), f: "Isletme_El_Kitabi_Rev4.pdf", mime: "image/svg+xml", data: sampleCertDataUrl("İşletme El Kitabı (Rev.4)", "Şirket Evrakı", isoDateOffset(210)) },
      { id: "d-co-2", k: "co", sid: null, t: "İşletme Şartları", d: isoDateOffset(165), f: "SHGM_Isletme_Sartlari.pdf", mime: "image/svg+xml", data: sampleCertDataUrl("SHGM İşletme Şartları", "Şirket Evrakı", isoDateOffset(165)) },
      { id: "d-co-3", k: "co", sid: null, t: "Balon Sigorta Evrakları", d: isoDateOffset(14), f: "Filo_Sigorta_Policesi_2026.pdf", mime: "image/svg+xml", data: sampleCertDataUrl("Balon Filo Sigorta Poliçesi", "14 gün içinde yenilenmeli", isoDateOffset(14)) },
      { id: "d-co-4", k: "co", sid: null, t: "CAO Anlaşmaları", d: isoDateOffset(310), f: "KBBM_CAO_Sozlesmesi.pdf", mime: "image/svg+xml", data: sampleCertDataUrl("CAO Bakım Anlaşması", "Kapadokya Balon Bakım Merkezi", isoDateOffset(310)) },
      { id: "d-co-5", k: "co", sid: null, t: "Balon Telsiz Ruhsatları", d: isoDateOffset(240), f: "VHF_Telsiz_Ruhsatlari.pdf", mime: "image/svg+xml", data: sampleCertDataUrl("Hava Bandı Telsiz Ruhsatı", "Şirket Evrakı", isoDateOffset(240)) },
      { id: "d-pe-1", k: "pe", sid: "st-1", t: "Pilot Lisansı", d: isoDateOffset(340), f: "BPL_Ahmet_Yilmaz.pdf", mime: "image/svg+xml", data: sampleCertDataUrl("BPL Pilot Lisansı", "Ahmet Yılmaz · Pilot", isoDateOffset(340)) },
      { id: "d-pe-2", k: "pe", sid: "st-1", t: "Sağlık Sertifikası", d: isoDateOffset(19), f: "Class2_Saglik_Ahmet.pdf", mime: "image/svg+xml", data: sampleCertDataUrl("Class 2 Sağlık Sertifikası", "Ahmet Yılmaz · Pilot", isoDateOffset(19)) },
      { id: "d-pe-3", k: "pe", sid: "st-1", t: "Dil Yeterlilik Belgesi", d: isoDateOffset(420), f: "ICAO_Level4_Ahmet.pdf", mime: "image/svg+xml", data: sampleCertDataUrl("ICAO Dil Yeterlilik Belgesi", "Ahmet Yılmaz · Pilot", isoDateOffset(420)) },
      { id: "d-pe-4", k: "pe", sid: "st-2", t: "Pilot Lisansı", d: isoDateOffset(280), f: "BPL_Mert_Kaya.pdf", mime: "image/svg+xml", data: sampleCertDataUrl("BPL Pilot Lisansı", "Mert Kaya · Pilot", isoDateOffset(280)) },
      { id: "d-pe-5", k: "pe", sid: "st-2", t: "İlk Yardım Belgesi", d: isoDateOffset(-4), f: "Ilk_Yardim_Mert_Kaya.pdf", mime: "image/svg+xml", data: sampleCertDataUrl("İlk Yardım Sertifikası", "Mert Kaya · Süresi Doldu", isoDateOffset(-4)) },
      { id: "d-pe-6", k: "pe", sid: "st-3", t: "Sağlık Sertifikası", d: isoDateOffset(195), f: "Saglik_Selin_Demir.pdf", mime: "image/svg+xml", data: sampleCertDataUrl("Sağlık Sertifikası", "Selin Demir · Gözlemci Pilot", isoDateOffset(195)) },
      { id: "d-pe-7", k: "pe", sid: "st-4", t: "İlk Yardım Belgesi", d: isoDateOffset(145), f: "Ilk_Yardim_Emre_Arslan.pdf", mime: "image/svg+xml", data: sampleCertDataUrl("İlk Yardım Belgesi", "Emre Arslan · Yer Ekibi", isoDateOffset(145)) },
    ];

    const balloons = [
      { id: "bal-1", r: "TC-BZD", h: 93.5, a: isoDateOffset(180), t: 642.5, lm: isoDateOffset(-64), arc: isoDateOffset(-185), ts: "TS-9041-A", br: "Cameron Balloons", md: "Z-315 (20 Yolcu)", ft: "CB2903-01\nCB2903-02\nCB2903-03\nCB2903-04", bu: "CB-TRIPLE-8812", ins: isoDateOffset(-351), camo: "kbbm", co: "demo-co" },
      { id: "bal-2", r: "TC-BKP", h: 54.0, a: isoDateOffset(8), t: 418.0, lm: isoDateOffset(-38), arc: isoDateOffset(-357), ts: "TS-7712-B", br: "Ultramagic", md: "N-355 (24 Yolcu)", ft: "UM-M40-11\nUM-M40-12\nUM-M40-13\nUM-M40-14", bu: "MK32-QUAD-4410", ins: isoDateOffset(-140), camo: "kbbm", co: "demo-co" },
      { id: "bal-3", r: "TC-BAV", h: 31.0, a: isoDateOffset(240), t: 815.2, lm: isoDateOffset(-22), arc: isoDateOffset(-125), ts: "TS-6510-K", br: "Kubicek", md: "BB85Z (20 Yolcu)", ft: "KB-72L-01\nKB-72L-02\nKB-72L-03", bu: "IGNIS-PLUS-904", ins: isoDateOffset(-95), camo: "khtm", co: "demo-co" },
      { id: "bal-4", r: "TC-BGL", h: 18.5, a: isoDateOffset(310), t: 290.0, lm: isoDateOffset(-15), arc: isoDateOffset(-55), ts: "TS-5018-C", br: "Cameron Balloons", md: "Z-425 (28 Yolcu)", ft: "CB2903-21\nCB2903-22\nCB2903-23\nCB2903-24", bu: "SHADOW-QUAD-112", ins: isoDateOffset(-45), camo: "khtm", co: "demo-co" },
    ];

    const bdocs = [
      { id: "bd-1", b: "bal-1", t: "Tescil sertifikası", d: "", f: "TC-BZD_Tescil.pdf", mime: "image/svg+xml", data: sampleCertDataUrl("TC-BZD Tescil Sertifikası", "Cameron Z-315", "Süresiz") },
      { id: "bd-2", b: "bal-1", t: "Uçuşa elverişlilik gözden geçirme sertifikası", d: isoDateOffset(180), f: "TC-BZD_ARC.pdf", mime: "image/svg+xml", data: sampleCertDataUrl("TC-BZD ARC Sertifikası", "Cameron Z-315", isoDateOffset(180)) },
      { id: "bd-3", b: "bal-2", t: "Balon sigortası", d: isoDateOffset(225), f: "TC-BKP_Sigorta.pdf", mime: "image/svg+xml", data: sampleCertDataUrl("TC-BKP Sigorta Poliçesi", "Ultramagic N-355", isoDateOffset(225)) },
    ];

    const mlogs = [
      { id: "ml-1", b: "bal-4", r: "TC-BGL", w: "100 saatlik periyodik bakım ve burner hortum kontrolü tamamlandı", k: "preventive", d: isoDateOffset(-15) },
      { id: "ml-2", b: "bal-3", r: "TC-BAV", w: "Kubbe tepe valfi (parachute) ip gerginliği ve sızdırmazlık testi", k: "preventive", d: isoDateOffset(-22) },
      { id: "ml-3", b: "bal-1", r: "TC-BZD", w: "Pilot alevi (whisper burner) piezo ateşleyici değişimi", k: "corrective", d: isoDateOffset(-9) },
      { id: "ml-4", b: "bal-2", r: "TC-BKP", w: "Yakıt tankı vana contası yenileme ve basınç testi", k: "preventive", d: isoDateOffset(-38) },
    ];

    const logs = [];
    const seenDates = new Set();
    [4, 3, 2, 1, 0].forEach((off, idx) => {
      const ds = prevDate(off);
      if (seenDates.has(ds)) return;
      seenDates.add(ds);
      logs.push({ id: "dl-a-" + idx, d: ds, sid: "st-1", w: 4, f: idx === 2 ? 1.15 : 1.05, sh: "04.00-08.00", s: "u" });
      if (idx !== 1) {
        logs.push({ id: "dl-m-" + idx, d: ds, sid: "st-2", w: 4, f: 1.1, sh: "04.00-08.00", s: "u" });
      } else {
        logs.push({ id: "dl-m-" + idx, d: ds, sid: "st-2", w: 0, f: 0, sh: "", s: "i" });
      }
      if (idx < 3) {
        logs.push({ id: "dl-s-" + idx, d: ds, sid: "st-3", w: 4, f: 1, sh: "04.00-08.00", s: "u" });
      }
    });

    const trs = [
      { id: "tr-1", title: "Yıllık Acil Durum & Yangın Söndürme Tatbikatı", trained_on: isoDateOffset(-12), trainer: "Kpt. Ahmet Yılmaz", notes: "Tüm pilotlar ve yer ekibi ile LPG sızıntı, rüzgarlı iniş ve yolcu tahliye prosedürleri uygulamalı tekrar edildi." },
      { id: "tr-2", title: "Kapadokya Slot Merkezi & NOTAM Saha Brifingi", trained_on: isoDateOffset(5), trainer: "Selin Demir (Kalite)", notes: "Yeni sezon yasaklı sahalar, telsiz frekansları ve sabah slot protokolü." },
      { id: "tr-3", title: "Yer Ekibi Güvenli İniş & Sepet Sabitleme Eğitimi", trained_on: isoDateOffset(-28), trainer: "Emre Arslan", notes: "Yüksek rüzgar inişlerinde taç ipi (crown line) ve takip aracı koordinasyonu." },
    ];

    const nowMs = Date.now();
    const fl1Start = nowMs - 26 * 3600 * 1000;
    const fl2Start = nowMs - 50 * 3600 * 1000;
    const fl1Name = `TC-BZD-AHMETYILMAZ-${pad(new Date(fl1Start).getDate())}_${pad(new Date(fl1Start).getMonth() + 1)}_${new Date(fl1Start).getFullYear()}.gpx`;
    const fl2Name = `TC-BKP-MERTKAYA-${pad(new Date(fl2Start).getDate())}_${pad(new Date(fl2Start).getMonth() + 1)}_${new Date(fl2Start).getFullYear()}.gpx`;
    const flights = [
      {
        id: "demo-fl-1",
        name: fl1Name,
        balloonReg: "TC-BZD",
        createdAt: fl1Start,
        startedAt: fl1Start,
        endedAt: fl1Start + 51 * 60 * 1000,
        durationSec: 51 * 60,
        maxAlt: 1645,
        distanceM: 7420,
        pointCount: 42,
        pilotName: "Ahmet Yılmaz",
        pilotUser: "demo-admin",
        synced: true,
        gpx: buildSampleCappadociaGpx(fl1Name, fl1Start, 38.6428, 34.8289, 0.036, 0.049, 1645),
      },
      {
        id: "demo-fl-2",
        name: fl2Name,
        balloonReg: "TC-BKP",
        createdAt: fl2Start,
        startedAt: fl2Start,
        endedAt: fl2Start + 58 * 60 * 1000,
        durationSec: 58 * 60,
        maxAlt: 1780,
        distanceM: 8650,
        pointCount: 42,
        pilotName: "Mert Kaya",
        pilotUser: "demo-u2",
        synced: true,
        gpx: buildSampleCappadociaGpx(fl2Name, fl2Start, 38.6512, 34.8194, 0.041, 0.055, 1780),
      },
    ];

    const exams = [
      {
        id: "demo-ex-1",
        company_id: "demo-co",
        title: "SHGM Balon Operasyon & Acil Durum Değerlendirme Sınavı",
        description: "Pilot ve Gözlemci Pilot personelinin sezon öncesi meteoroloji, acil durum ve uçuş emniyeti bilgi ölçümü.",
        pass_score: 75,
        duration_min: 15,
        target_groups: ["Pilot", "Gözlemci Pilot"],
        active: true,
        created_at: new Date(nowMs - 10 * 864e5).toISOString(),
        questions: [
          {
            id: "dq-1",
            text: "Uçuş sırasında kubbe tepe sıcaklığı üretici el kitabındaki maksimum limite yaklaştığında pilotun ilk önceliği ne olmalıdır?",
            imageId: "",
            correctIndex: 1,
            choices: [
              { text: "Hemen tüm brülörleri tam güçte ateşleyip tırmanışı hızlandırmak", imageId: "" },
              { text: "Isıtmayı kontrollü azaltarak tırmanışı durdurmak ve sıcaklık değerini güvenli aralığa indirmek", imageId: "" },
              { text: "Telsiz frekansını değiştirip yer ekibini beklemek", imageId: "" },
              { text: "Tepe valfini (rip panel) havada tamamen açmak", imageId: "" },
            ],
          },
          {
            id: "dq-2",
            text: "Kapadokya Slot Merkezi tarafından bölge için Kırmızı Bayrak (Uçulmaz) ilan edildiğinde uygulanacak doğru prosedür hangisidir?",
            imageId: "",
            correctIndex: 0,
            choices: [
              { text: "Kalkış yapılmaz; hazırlık aşamasındaki balonlar güvenli şekilde toplanır", imageId: "" },
              { text: "Yalnızca düşük irtifada kısa süreli kalkış yapılabilir", imageId: "" },
              { text: "Pilot inisiyatifi ile rüzgar hafifse kalkışa devam edilir", imageId: "" },
              { text: "Sadece yolcusuz eğitim uçuşlarına izin verilir", imageId: "" },
            ],
          },
          {
            id: "dq-3",
            text: "Yüksek yüzey rüzgarında sert iniş (fast landing) öncesinde yolculara verilmesi gereken temel brifing talimatı nedir?",
            imageId: "",
            correctIndex: 2,
            choices: [
              { text: "İniş anında fotoğraf çekmek için sepet kenarına yaslanmaları", imageId: "" },
              { text: "Sepet yere değmeden önce sırayla dışarı atlamaları", imageId: "" },
              { text: "İniş yönüne sırtları dönük, dizler hafif bükülü, tutamaklara sıkıca tutunarak sepet tamamen durana kadar çıkmamaları", imageId: "" },
              { text: "Ayakta dik durarak ağırlığı sepetin tek köşesinde toplamaları", imageId: "" },
            ],
          },
          {
            id: "dq-4",
            text: "Haftalık pilot uçuş görevi kuralına göre bir pilot bir hafta içinde en fazla kaç gün uçuş görevi yapabilir?",
            imageId: "",
            correctIndex: 3,
            choices: [
              { text: "4 gün", imageId: "" },
              { text: "5 gün", imageId: "" },
              { text: "7 gün", imageId: "" },
              { text: "6 gün (5. günde uyarı verilir)", imageId: "" },
            ],
          },
        ],
      },
      {
        id: "demo-ex-2",
        company_id: "demo-co",
        title: "Yer Ekibi Emniyet & İniş Koordinasyonu Sınavı",
        description: "Yer ekibi personelinin şişirme, taç ipi kullanımı ve yakıt tüpü güvenliği standartları.",
        pass_score: 70,
        duration_min: 10,
        target_groups: ["Yer Ekibi"],
        active: true,
        created_at: new Date(nowMs - 6 * 864e5).toISOString(),
        questions: [
          {
            id: "dq-5",
            text: "Soğuk şişirme (cold inflation) sırasında fan operatörünün en kritik emniyet kuralı nedir?",
            imageId: "",
            correctIndex: 1,
            choices: [
              { text: "Fanı çalışır halde bırakıp kubbe içine girmek", imageId: "" },
              { text: "Fan pervanesinden uzak durmak, bol kıyafet/ip kaptırmamak ve pilotun işaretiyle gazı yönetmek", imageId: "" },
              { text: "Fanı doğrudan yolculara çevirmek", imageId: "" },
              { text: "Koruyucu kafesi çıkararak hava debisini artırmak", imageId: "" },
            ],
          },
          {
            id: "dq-6",
            text: "İniş sırasında yer ekibi sepete ne zaman yaklaşmalıdır?",
            imageId: "",
            correctIndex: 0,
            choices: [
              { text: "Pilotun açık komutuyla, rüzgar üstü veya güvenli yandan yaklaşarak sepeti dengelemek için", imageId: "" },
              { text: "Balon henüz 30 metre yükseklikteyken doğrudan altına girerek", imageId: "" },
              { text: "Sepet sürüklenirken doğrudan sürüklenme yönünün önünde durarak", imageId: "" },
              { text: "Telsiz iletişimi kurmadan aracı sepetin tam önüne park ederek", imageId: "" },
            ],
          },
        ],
      },
    ];

    const examAttempts = [
      {
        id: "demo-att-1",
        company_id: "demo-co",
        exam_id: "demo-ex-1",
        exam_title: exams[0].title,
        user_id: "demo-u2",
        staff_name: "Mert Kaya",
        staff_group: "Pilot",
        answers: [1, 0, 2, 3],
        correct_count: 4,
        total_questions: 4,
        score: 100,
        pass_score: 75,
        passed: true,
        submitted_at: new Date(nowMs - 3 * 864e5).toISOString(),
      },
      {
        id: "demo-att-2",
        company_id: "demo-co",
        exam_id: "demo-ex-1",
        exam_title: exams[0].title,
        user_id: "demo-u3",
        staff_name: "Selin Demir",
        staff_group: "Gözlemci Pilot",
        answers: [1, 0, 2, 1],
        correct_count: 3,
        total_questions: 4,
        score: 75,
        pass_score: 75,
        passed: true,
        submitted_at: new Date(nowMs - 2 * 864e5).toISOString(),
      },
      {
        id: "demo-att-3",
        company_id: "demo-co",
        exam_id: "demo-ex-2",
        exam_title: exams[1].title,
        user_id: "demo-u4",
        staff_name: "Emre Arslan",
        staff_group: "Yer Ekibi",
        answers: [1, 0],
        correct_count: 2,
        total_questions: 2,
        score: 100,
        pass_score: 70,
        passed: true,
        submitted_at: new Date(nowMs - 1 * 864e5).toISOString(),
      },
      {
        id: "demo-att-4",
        company_id: "demo-co",
        exam_id: "demo-ex-2",
        exam_title: exams[1].title,
        user_id: "demo-u5",
        staff_name: "Hasan Çelik",
        staff_group: "Yer Ekibi",
        answers: [1, 2],
        correct_count: 1,
        total_questions: 2,
        score: 50,
        pass_score: 70,
        passed: false,
        submitted_at: new Date(nowMs - 18 * 3600 * 1000).toISOString(),
      },
    ];

    const annSvg = sampleCertDataUrl("AviaDoX v1.3 Güncelleme Özeti", "Uçuş & Çalışma Çizelgesi Ayrıldı · Duyuru Sistemi", isoDateOffset(30));
    const announcementFiles = {
      "demo-af-1": {
        id: "demo-af-1",
        file_name: "AviaDoX_v1.3_Guncelleme_Ozeti.svg",
        file_mime: "image/svg+xml",
        file_data: annSvg,
      },
    };
    const announcements = [
      {
        id: "demo-ann-1",
        scope: "platform",
        company_id: "",
        target_all_companies: true,
        target_company_ids: [],
        target_group: "managers",
        category: "update",
        title: "AviaDoX Güncellemesi: Uçuş & Çalışma Saati Çizelgeleri Ayrıldı",
        body: "Çizelge menüsü altında Uçuş Çizelgesi ve Çalışma Saati artık iki ayrı sayfa olarak çalışır. Ayarlar > Kullanıcı Ayarı bölümünden çizelge veri giriş yetkisini dilediğiniz personele tanımlayabilirsiniz.",
        attachments: [{ id: "demo-af-1", name: "AviaDoX_v1.3_Guncelleme_Ozeti.svg", mime: "image/svg+xml", size: 2480, is_image: true }],
        active: true,
        expires_at: "",
        created_by: "platform-admin",
        created_by_name: "AviaDoX Platform Yönetimi",
        created_at: new Date(nowMs - 4 * 3600 * 1000).toISOString(),
        created_at_iso: new Date(nowMs - 4 * 3600 * 1000).toISOString(),
      },
      {
        id: "demo-ann-2",
        scope: "company",
        company_id: "demo-co",
        target_all_companies: false,
        target_company_ids: [],
        target_group: "all",
        category: "announcement",
        title: "Yarın Sabah Operasyon Brifingi · 04:30",
        body: "Tüm pilotlar, gözlemci pilotlar ve yer ekibi personelinin yarın sabah 04:30'da Göreme ana hangarda hazır bulunması rica olunur. Telsiz bataryaları ve ilk yardım çantaları kontrol edilecektir.",
        attachments: [],
        active: true,
        expires_at: isoDateOffset(7),
        created_by: "demo-admin",
        created_by_name: "Ahmet Yılmaz",
        created_at: new Date(nowMs - 2 * 3600 * 1000).toISOString(),
        created_at_iso: new Date(nowMs - 2 * 3600 * 1000).toISOString(),
      },
    ];

    const announcementReads = [
      {
        id: "demo-ann-2_demo-u2",
        announcement_id: "demo-ann-2",
        scope: "company",
        company_id: "demo-co",
        company_name: company.name,
        user_id: "demo-u2",
        user_name: "Mehmet Demir",
        user_role: "Pilot",
        read: true,
        dismissed: true,
        read_at_iso: new Date(nowMs - 95 * 60 * 1000).toISOString(),
      },
      {
        id: "demo-ann-2_demo-u3",
        announcement_id: "demo-ann-2",
        scope: "company",
        company_id: "demo-co",
        company_name: company.name,
        user_id: "demo-u3",
        user_name: "Ayşe Kaya",
        user_role: "Yer Ekibi",
        read: true,
        dismissed: false,
        read_at_iso: new Date(nowMs - 40 * 60 * 1000).toISOString(),
      },
    ];

    return {
      company,
      user,
      profile,
      allStaff,
      people: allStaff.filter(x => x.on),
      profiles,
      joins: [],
      docs,
      balloons,
      bdocs,
      mlogs,
      logs,
      trs,
      trf: [],
      flights,
      exams,
      examAttempts,
      announcements,
      announcementFiles,
      announcementReads,
    };
  }

  return { createDemoData };
})();
