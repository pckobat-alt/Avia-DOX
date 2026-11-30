#!/usr/bin/env node
/**
 * AviaDoX — iOS Minimum Deployment Target Normalizer (default: 15.0)
 *
 * Ensures Capacitor 6's generated iOS project, Podfile, CocoaPods pod targets,
 * and generated xcconfig files all use at least IPHONEOS_DEPLOYMENT_TARGET = 15.0
 * (required by Xcode 26 / iOS SDK 27.x on Codemagic and GitHub Actions macOS runners),
 * while preserving any target that already specifies a higher version (e.g. 16.0+).
 */
import fs from "node:fs";
import path from "node:path";

const MIN_TARGET = process.argv[2] || "15.0";
const ROOT_DIR = process.argv[3] || process.cwd();
const MARKER = "# AVIADOX_MIN_IOS_TARGET";

function parseVer(v) {
  const parts = String(v || "").trim().split(".").map((n) => Number.parseInt(n, 10) || 0);
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
}

function isBelow(ver, minVer) {
  const a = parseVer(ver);
  const b = parseVer(minVer);
  for (let i = 0; i < 3; i++) {
    if (a[i] < b[i]) return true;
    if (a[i] > b[i]) return false;
  }
  return false;
}

function patchPodfile(podfilePath, minVer) {
  if (!fs.existsSync(podfilePath)) return false;
  let txt = fs.readFileSync(podfilePath, "utf8");
  const orig = txt;

  const platformRe = /^(\s*platform\s+:ios\s*,\s*['"])(\d+(?:\.\d+)*)(['"])/m;
  if (platformRe.test(txt)) {
    txt = txt.replace(platformRe, (full, pre, ver, suf) => (
      isBelow(ver, minVer) ? `${pre}${minVer}${suf}` : full
    ));
  } else {
    txt = `platform :ios, '${minVer}'\n` + txt;
  }

  if (!txt.includes(MARKER)) {
    const snippet = [
      `  ${MARKER}`,
      `  min_ios = '${minVer}'`,
      `  installer.pods_project.build_configurations.each do |config|`,
      `    cur = config.build_settings['IPHONEOS_DEPLOYMENT_TARGET']`,
      `    if cur.nil? || cur.to_s.empty? || Gem::Version.new(cur.to_s) < Gem::Version.new(min_ios)`,
      `      config.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = min_ios`,
      `    end`,
      `    config.build_settings['ENABLE_USER_SCRIPT_SANDBOXING'] = 'NO'`,
      `  end`,
      `  installer.pods_project.targets.each do |target|`,
      `    target.build_configurations.each do |config|`,
      `      cur = config.build_settings['IPHONEOS_DEPLOYMENT_TARGET']`,
      `      if cur.nil? || cur.to_s.empty? || Gem::Version.new(cur.to_s) < Gem::Version.new(min_ios)`,
      `        config.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = min_ios`,
      `      end`,
      `      config.build_settings['ENABLE_USER_SCRIPT_SANDBOXING'] = 'NO'`,
      `      sw = config.build_settings['SWIFT_VERSION']`,
      `      if !sw.nil? && !sw.to_s.empty? && Gem::Version.new(sw.to_s) >= Gem::Version.new('6.0')`,
      `        config.build_settings['SWIFT_VERSION'] = '5.0'`,
      `      end`,
      `    end`,
      `  end`,
    ].join("\n");

    const postInstallRe = /(post_install\s+do\s+\|installer\|\s*\n)/;
    if (postInstallRe.test(txt)) {
      txt = txt.replace(postInstallRe, `$1${snippet}\n`);
    } else {
      txt = txt.replace(/\s*$/, "") + `\n\npost_install do |installer|\n${snippet}\nend\n`;
    }
  }

  if (txt !== orig) {
    fs.writeFileSync(podfilePath, txt, "utf8");
    return true;
  }
  return false;
}

function patchPbxproj(pbxPath, minVer, patchAppSettings = false) {
  if (!fs.existsSync(pbxPath)) return 0;
  const orig = fs.readFileSync(pbxPath, "utf8");
  let count = 0;
  let next = orig.replace(
    /(IPHONEOS_DEPLOYMENT_TARGET\s*=\s*"?)(\d+(?:\.\d+)*)("?\s*;)/g,
    (full, pre, ver, suf) => {
      if (isBelow(ver, minVer)) {
        count++;
        return `${pre}${minVer}${suf}`;
      }
      return full;
    }
  );
  if (patchAppSettings) {
    if (/ENABLE_USER_SCRIPT_SANDBOXING\s*=\s*YES\s*;/.test(next)) {
      next = next.replace(/ENABLE_USER_SCRIPT_SANDBOXING\s*=\s*YES\s*;/g, "ENABLE_USER_SCRIPT_SANDBOXING = NO;");
    } else if (!/ENABLE_USER_SCRIPT_SANDBOXING\s*=/.test(next)) {
      next = next.replace(
        /(buildSettings\s*=\s*\{\n)/g,
        "$1\t\t\t\tENABLE_USER_SCRIPT_SANDBOXING = NO;\n"
      );
    }
  }
  if (next !== orig) {
    fs.writeFileSync(pbxPath, next, "utf8");
  }
  return count;
}

function patchXcconfigs(dir, minVer) {
  if (!fs.existsSync(dir)) return 0;
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fp = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      total += patchXcconfigs(fp, minVer);
    } else if (entry.isFile() && entry.name.endsWith(".xcconfig")) {
      const orig = fs.readFileSync(fp, "utf8");
      let changed = 0;
      const next = orig.replace(
        /(IPHONEOS_DEPLOYMENT_TARGET\s*=\s*)(\d+(?:\.\d+)*)/g,
        (full, pre, ver) => {
          if (isBelow(ver, minVer)) {
            changed++;
            return `${pre}${minVer}`;
          }
          return full;
        }
      );
      if (next !== orig) {
        fs.writeFileSync(fp, next, "utf8");
        total += changed;
      }
    }
  }
  return total;
}

const iosAppDir = path.join(ROOT_DIR, "ios", "App");
const podfileUpdated = patchPodfile(path.join(iosAppDir, "Podfile"), MIN_TARGET);
const appPbxCount = patchPbxproj(path.join(iosAppDir, "App.xcodeproj", "project.pbxproj"), MIN_TARGET, true);
const podsPbxCount = patchPbxproj(path.join(iosAppDir, "Pods", "Pods.xcodeproj", "project.pbxproj"), MIN_TARGET, false);
const xcconfigCount = patchXcconfigs(path.join(iosAppDir, "Pods", "Target Support Files"), MIN_TARGET);

console.log(
  `iOS deployment target >= ${MIN_TARGET} uygulandi (Podfile=${podfileUpdated ? "guncellendi" : "hazir"}, App.pbxproj=${appPbxCount}, Pods.pbxproj=${podsPbxCount}, xcconfig=${xcconfigCount}).`
);
