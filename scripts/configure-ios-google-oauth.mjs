#!/usr/bin/env node
/**
 * AviaDoX — Native Google Sign-In OAuth Configurator (iOS + Web/Vendor)
 *
 * Reads Google OAuth client IDs from:
 *   1) ios/App/App/GoogleService-Info.plist (CLIENT_ID, REVERSED_CLIENT_ID)
 *   2) process.env.IOS_GOOGLE_CLIENT_ID (optional direct override)
 *   3) firebase-applet-config.json (oAuthClientId -> webClientId)
 *
 * Performs idempotent setup:
 *   - Writes www/vendor/native-oauth.json (for build-vendors.mjs and offline app use)
 *   - Registers GoogleService-Info.plist in ios/App/App.xcodeproj/project.pbxproj
 *     Copy Bundle Resources if the plist file exists
 *   - Injects GIDClientID + REVERSED_CLIENT_ID (CFBundleURLTypes) into ios/App/App/Info.plist
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT_DIR = process.argv[2] || process.cwd();
const iosAppDir = path.join(ROOT_DIR, "ios", "App");
const repoPlistPath = path.join(ROOT_DIR, "ios-config", "GoogleService-Info.plist");
const plistPath = path.join(iosAppDir, "App", "GoogleService-Info.plist");
const infoPlistPath = path.join(iosAppDir, "App", "Info.plist");
const pbxPath = path.join(iosAppDir, "App.xcodeproj", "project.pbxproj");
const fbCfgPath = path.join(ROOT_DIR, "firebase-applet-config.json");
const vendorDir = path.join(ROOT_DIR, "www", "vendor");
const nativeOAuthOut = path.join(vendorDir, "native-oauth.json");

if (!fs.existsSync(plistPath) && fs.existsSync(repoPlistPath) && fs.existsSync(path.dirname(plistPath))) {
  fs.copyFileSync(repoPlistPath, plistPath);
}

function extractXmlPlistString(xml, key) {
  const re = new RegExp(`<key>\\s*${key}\\s*</key>\\s*<string>([^<]*)</string>`, "i");
  const m = xml.match(re);
  return m ? m[1].trim() : "";
}

function readPlistDict(filePath) {
  try {
    const out = execFileSync(
      "python3",
      [
        "-c",
        "import json, plistlib, sys; d=plistlib.load(open(sys.argv[1],'rb')); print(json.dumps({'CLIENT_ID': str(d.get('CLIENT_ID','')), 'REVERSED_CLIENT_ID': str(d.get('REVERSED_CLIENT_ID','')), 'BUNDLE_ID': str(d.get('BUNDLE_ID',''))}))",
        filePath,
      ],
      { encoding: "utf8" }
    ).trim();
    return JSON.parse(out);
  } catch (_) {
    try {
      const raw = fs.readFileSync(filePath, "utf8");
      return {
        CLIENT_ID: extractXmlPlistString(raw, "CLIENT_ID"),
        REVERSED_CLIENT_ID: extractXmlPlistString(raw, "REVERSED_CLIENT_ID"),
        BUNDLE_ID: extractXmlPlistString(raw, "BUNDLE_ID"),
      };
    } catch (_) {
      return { CLIENT_ID: "", REVERSED_CLIENT_ID: "", BUNDLE_ID: "" };
    }
  }
}

function deriveReversedClientId(clientId) {
  const cid = String(clientId || "").trim();
  const suffix = ".apps.googleusercontent.com";
  if (!cid || !cid.endsWith(suffix)) return "";
  const prefix = cid.slice(0, -suffix.length);
  return prefix ? `com.googleusercontent.apps.${prefix}` : "";
}

function readWebClientId() {
  if (!fs.existsSync(fbCfgPath)) return "";
  try {
    const cfg = JSON.parse(fs.readFileSync(fbCfgPath, "utf8"));
    return String(cfg.oAuthClientId || "").trim();
  } catch (_) {
    return "";
  }
}

function readIosClientInfo() {
  let iosClientId = String(process.env.IOS_GOOGLE_CLIENT_ID || "").trim();
  let iosReversedClientId = String(process.env.IOS_GOOGLE_REVERSED_CLIENT_ID || "").trim();
  let iosBundleId = String(process.env.IOS_BUNDLE_ID || "").trim();

  const srcPlist = fs.existsSync(plistPath) ? plistPath : (fs.existsSync(repoPlistPath) ? repoPlistPath : "");
  if (srcPlist) {
    const dict = readPlistDict(srcPlist);
    if (!iosClientId && dict.CLIENT_ID) iosClientId = String(dict.CLIENT_ID).trim();
    if (!iosReversedClientId && dict.REVERSED_CLIENT_ID) iosReversedClientId = String(dict.REVERSED_CLIENT_ID).trim();
    if (!iosBundleId && dict.BUNDLE_ID) iosBundleId = String(dict.BUNDLE_ID).trim();
  }

  if (!iosBundleId) iosBundleId = "com.eeteam.aviadox";
  if (!iosReversedClientId && iosClientId) {
    iosReversedClientId = deriveReversedClientId(iosClientId);
  }
  return { iosClientId, iosReversedClientId, iosBundleId };
}

function registerPlistInPbxproj() {
  if (!fs.existsSync(plistPath) || !fs.existsSync(pbxPath)) return false;
  let txt = fs.readFileSync(pbxPath, "utf8");
  if (txt.includes("GoogleService-Info.plist")) return false;

  const buildId = "A7B1C2D3E4F5061728394B01";
  const refId = "A7B1C2D3E4F5061728394B02";

  let n1 = 0;
  txt = txt.replace(/(\/\* Begin PBXBuildFile section \*\/\n)/, (m) => {
    n1++;
    return `${m}\t\t${buildId} /* GoogleService-Info.plist in Resources */ = {isa = PBXBuildFile; fileRef = ${refId} /* GoogleService-Info.plist */; };\n`;
  });

  let n2 = 0;
  txt = txt.replace(/(\/\* Begin PBXFileReference section \*\/\n)/, (m) => {
    n2++;
    return `${m}\t\t${refId} /* GoogleService-Info.plist */ = {isa = PBXFileReference; fileEncoding = 4; lastKnownFileType = text.plist.xml; path = "GoogleService-Info.plist"; sourceTree = "<group>"; };\n`;
  });

  let n3 = 0;
  txt = txt.replace(/(\/\* App \*\/ = \{\n\s*isa = PBXGroup;\n\s*children = \(\n)/, (m) => {
    n3++;
    return `${m}\t\t\t\t${refId} /* GoogleService-Info.plist */,\n`;
  });

  let n4 = 0;
  txt = txt.replace(/(\/\* Begin PBXResourcesBuildPhase section \*\/[\s\S]*?files = \(\n)/, (m) => {
    n4++;
    return `${m}\t\t\t\t${buildId} /* GoogleService-Info.plist in Resources */,\n`;
  });

  if (n1 === 1 && n2 === 1 && n3 === 1 && n4 === 1) {
    fs.writeFileSync(pbxPath, txt, "utf8");
    return true;
  }
  console.warn("Uyari: GoogleService-Info.plist project.pbxproj icine eklenemedi:", { n1, n2, n3, n4 });
  return false;
}

function patchBundleIdInPbxproj(iosBundleId) {
  if (!iosBundleId || !fs.existsSync(pbxPath)) return false;
  const orig = fs.readFileSync(pbxPath, "utf8");
  const updated = orig.replace(
    /PRODUCT_BUNDLE_IDENTIFIER\s*=\s*"?[^";\n]+"?;/g,
    `PRODUCT_BUNDLE_IDENTIFIER = ${iosBundleId};`
  );
  if (updated !== orig) {
    fs.writeFileSync(pbxPath, updated, "utf8");
    return true;
  }
  return false;
}

function patchInfoPlist(iosClientId, iosReversedClientId) {
  if (!fs.existsSync(infoPlistPath)) return false;

  const pyScript = `
import plistlib, sys
plist_path, client_id, rev_id = sys.argv[1], sys.argv[2], sys.argv[3]
with open(plist_path, "rb") as f:
    data = plistlib.load(f)
changed = False
for k in ("CFBundleDisplayName", "CFBundleName"):
    if data.get(k) != "AviaDoX":
        data[k] = "AviaDoX"
        changed = True
if client_id and data.get("GIDClientID") != client_id:
    data["GIDClientID"] = client_id
    changed = True
if rev_id:
    url_types = list(data.get("CFBundleURLTypes", []))
    found = False
    for entry in url_types:
        schemes = entry.get("CFBundleURLSchemes", [])
        if isinstance(schemes, list) and rev_id in schemes:
            found = True
            break
    if not found:
        url_types.append({
            "CFBundleTypeRole": "Editor",
            "CFBundleURLName": "google-signin",
            "CFBundleURLSchemes": [rev_id],
        })
        data["CFBundleURLTypes"] = url_types
        changed = True
if changed:
    with open(plist_path, "wb") as f:
        plistlib.dump(data, f)
print("CHANGED" if changed else "UNCHANGED")
`;
  try {
    const out = execFileSync("python3", ["-c", pyScript, infoPlistPath, iosClientId, iosReversedClientId], {
      encoding: "utf8",
    }).trim();
    return out === "CHANGED";
  } catch (err) {
    console.warn("Uyari: Info.plist Google OAuth guncellemesi python3 ile yapilamadi:", err.message);
    return false;
  }
}

const webClientId = readWebClientId();
const { iosClientId, iosReversedClientId, iosBundleId } = readIosClientInfo();

fs.mkdirSync(vendorDir, { recursive: true });
const oauthPayload = {
  webClientId,
  iosClientId,
  iosReversedClientId,
  iosBundleId,
};
fs.writeFileSync(nativeOAuthOut, JSON.stringify(oauthPayload, null, 2) + "\n", "utf8");

const publicVendorOut = path.join(iosAppDir, "App", "public", "vendor", "native-oauth.json");
if (fs.existsSync(path.dirname(publicVendorOut))) {
  fs.writeFileSync(publicVendorOut, JSON.stringify(oauthPayload, null, 2) + "\n", "utf8");
}

const pbxAdded = registerPlistInPbxproj();
const bundleUpdated = patchBundleIdInPbxproj(iosBundleId);
const infoUpdated = patchInfoPlist(iosClientId, iosReversedClientId);

console.log(
  `Native Google OAuth yapilandirildi (bundleId=${iosBundleId}, webClientId=${webClientId ? "var" : "yok"}, iosClientId=${iosClientId ? "var" : "yok"}, reversedScheme=${iosReversedClientId ? "var" : "yok"}, pbx=${pbxAdded ? "eklendi" : "hazir"}, bundlePatch=${bundleUpdated ? "guncellendi" : "hazir"}, Info.plist=${infoUpdated ? "guncellendi" : "hazir"}).`
);
