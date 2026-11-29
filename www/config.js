// AviaDoX Firebase yapılandırması.
// Firebase Web istemci anahtarları www/vendor/firebase-bundle.js içinde gömülüdür;
// veriyi koruyan şey Firestore Güvenlik Kuralları (firestore.rules) ve Firebase Auth'tur.
const AERODOX = {
  BACKEND: "firebase",
  AUTH_DOMAIN: "aerodox.app", // kullanıcı adı "ahmet" -> ahmet@aerodox.app (teknik alan adı, DEĞİŞTİRME)
  SUPER_ADMIN_EMAIL: "pckobat@gmail.com",
  SUPER_ADMIN_EMAILS: ["pckobat@gmail.com", "yandi.eray@gmail.com"],
  APP_VERSION: "1.2.0",
  CONTROLLER: "AviaDoX",
  CONTACT_EMAIL: "destek@aviadox.com",
  DATA_REGION: "Avrupa (Google Firebase)",
  POLICY_VERSION: "1",
  POLICY_DATE: "28.11.2026",
};
