# AviaDoX — Supabase → Firebase Taşıma ve Kurulum Rehberi

Bu rehber, mevcut Supabase verilerinizi yeni Firebase projenize (**`flycomp`**) taşımanız, kullanıcı girişlerini açmanız ve arka plan Slot Merkezi bildirimlerini (Push + cihaz içi yedek) etkinleştirmeniz için gereken adımları özetler.

---

## 1. Firebase Authentication (Kullanıcı Adı + Parola) Aktivasyonu

AviaDoX, mevcut kullanıcı adı/parola giriş deneyimini korur (arka planda `kullaniciadi@aerodox.app` biçimiyle Firebase Auth Email/Password kullanır).

1. [Firebase Console](https://console.firebase.google.com/) üzerinde **`flycomp`** projesini açın.
2. Sol menüden **Build → Authentication → Sign-in method** bölümüne girin.
3. **Email/Password** sağlayıcısını **Enable** (Etkin) yapıp **Save** düğmesine basın.
4. Uygulamayı açtığınızda giriş ekranındaki **"🏢 Yeni Şirket Kur (İlk Yönetici)"** bağlantısıyla ilk şirket yönetici hesabınızı oluşturabilirsiniz.

---

## 2. Mevcut Supabase Verilerini Firebase'e Aktarma (Tek Tık JSON)

### A) Supabase'den verileri tek JSON dosyası olarak dışa aktarın
Supabase panelinizde **SQL Editor** ekranını açın ve aşağıdaki sorguyu çalıştırıp çıkan JSON sonucunu `aviadox-supabase-yedek.json` olarak kaydedin:

```sql
SELECT json_build_object(
  'docs', COALESCE((SELECT json_agg(t) FROM docs t), '[]'::json),
  'fleet', COALESCE((SELECT json_agg(t) FROM fleet t), '[]'::json),
  'fleet_docs', COALESCE((SELECT json_agg(t) FROM fleet_docs t), '[]'::json),
  'fuel_cylinders', COALESCE((SELECT json_agg(t) FROM fuel_cylinders t), '[]'::json),
  'fuel_docs', COALESCE((SELECT json_agg(t) FROM fuel_docs t), '[]'::json),
  'staff', COALESCE((SELECT json_agg(t) FROM staff t), '[]'::json),
  'staff_docs', COALESCE((SELECT json_agg(t) FROM staff_docs t), '[]'::json),
  'radio_items', COALESCE((SELECT json_agg(t) FROM radio_items t), '[]'::json),
  'radio_docs', COALESCE((SELECT json_agg(t) FROM radio_docs t), '[]'::json),
  'maint_items', COALESCE((SELECT json_agg(t) FROM maint_items t), '[]'::json),
  'maint_docs', COALESCE((SELECT json_agg(t) FROM maint_docs t), '[]'::json),
  'manuals', COALESCE((SELECT json_agg(t) FROM manuals t), '[]'::json),
  'company_notes', COALESCE((SELECT json_agg(t) FROM company_notes t), '[]'::json),
  'flight_logs', COALESCE((SELECT json_agg(t) FROM flight_logs t), '[]'::json),
  'slot_status', COALESCE((SELECT json_agg(t) FROM slot_status t), '[]'::json)
) AS export_json;
```

> **Not:** Eski Supabase ortamınızda bazı tablolar yoksa o satırı sorgudan çıkarmanız yeterlidir.

### B) AviaDoX içinden Firebase'e yükleyin
1. AviaDoX uygulamasına **Şirket Yöneticisi** hesabınızla giriş yapın.
2. **Ayarlar** sekmesine gidin ve **"🔄 Supabase → Firebase Veri Aktarımı"** kartından `aviadox-supabase-yedek.json` dosyasını seçin.
3. Tüm kayıtlar aktif şirketinize otomatik olarak Firestore koleksiyonlarına aktarılır.
4. Personel hesapları için çalışanlar **Yeni Hesap / Kayıt Ol** ekranından kendi kullanıcı adı ve parolasıyla kayıt olup şirket kodunuzla giriş isteği gönderir; yönetici onayladıktan sonra **Pilot**, **Gözlemci Pilot** veya **Yer Ekibi** grubunu seçer.

---

## 3. Arka Plan Slot Merkezi Bildirimlerini (FCM Bulut Push) Etkinleştirme

AviaDoX iki katmanlı arka plan Slot kontrolü kullanır:
- **Katman 1 (Bulut Push — Uygulama kapalıyken bile çalışır):** `.github/workflows/slot-background-check.yml` her 5 dakikada bir Kapadokya sabah uçuş penceresinde (TR 04:00–09:55) resmî Slot Merkezi'ni kontrol eder, bayrak değiştiğinde özel **`aviadox_slot.wav`** sesiyle cihazlara FCM Push gönderir.
- **Katman 2 (Cihaz İçi Yedek):** iOS `BGAppRefreshTask` (`com.aviadox.app.slotrefresh`) + Firestore canlı dinleyici + uygulama açılışında yakalama otomatik etkindir.

### Katman 1 Kurulumu (Ücretsiz GitHub Actions)
1. Firebase Console → **`flycomp`** → **Project settings (⚙️) → Service accounts → Generate new private key** ile JSON anahtar dosyasını indirin.
2. GitHub deponuzda **Settings → Secrets and variables → Actions → New repository secret** bölümüne gidin:
   - **Name:** `FIREBASE_SERVICE_ACCOUNT_JSON`
   - **Secret:** İndirdiğiniz servis hesabı JSON içeriğinin tamamı.
3. İsterseniz **Actions → AviaDoX Bulut Slot Merkezi Kontrolü → Run workflow** düğmesiyle hemen test edebilirsiniz.

> **Sorun Giderme ("Zaten Var" Uyarısı):**
> - GitHub Secrets ekranında `FIREBASE_SERVICE_ACCOUNT_JSON` zaten varsa **"New repository secret"** yerine mevcut satırın sağındaki **düzenleme (kalem)** simgesine tıklayıp güncelleyebilirsiniz.
> - AI Studio ile GitHub bağlantısı kesildiyse ve tekrar bağlanırken *"repo already exists"* uyarısı alıyorsanız, AI Studio GitHub penceresinde yeni depo açmak yerine **mevcut deponuzu** seçin veya yeni bir depo adıyla bağlayıp aynı `FIREBASE_SERVICE_ACCOUNT_JSON` anahtarını o yeni deponun **Settings → Secrets and variables → Actions** bölümüne ekleyin.

### Mobil (.ipa / .apk) Derlemede Native FCM/APNs Bağlantısı (Codemagic)
- **Android (.apk):** Firebase Console → Project settings → Android uygulaması (`com.aviadox.app`) ekleyin, `google-services.json` dosyasını indirip base64 kodlayarak Codemagic Environment Variables içine `GOOGLE_SERVICES_JSON_B64` olarak ekleyin.
- **iOS (.ipa):** Firebase Console → Project settings → iOS uygulaması (`com.aviadox.app`) ekleyin, Apple Developer panelinden oluşturduğunuz **APNs Auth Key (.p8)** dosyasını Firebase **Cloud Messaging** sekmesine yükleyin; `GoogleService-Info.plist` dosyasını base64 kodlayarak Codemagic'e `GOOGLE_SERVICE_INFO_PLIST_B64` olarak ekleyin.
