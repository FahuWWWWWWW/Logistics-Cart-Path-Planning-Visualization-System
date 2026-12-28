#!/usr/bin/env node
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_OTA_REPO, packDistToOtaBundle } from '../server/otaUpdater.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');

const args = process.argv.slice(2);
const getArg = (flag, fallback) => {
  const idx = args.indexOf(flag);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
};

const outDir = path.resolve(ROOT_DIR, getArg('--out', 'ota-out'));
const writeBuiltinMetaOnly = args.includes('--builtin-meta-only');

function safeGit(cmd, fallback = '') {
  try {
    return execSync(cmd, { cwd: ROOT_DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return fallback;
  }
}

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
const appVersion = String(pkg.version || '0.0.0');
const minShellVersion = String(
  process.env.OTA_MIN_SHELL_VERSION || pkg.gcOta?.minShellVersion || appVersion
);
const repo = String(process.env.OTA_REPO || pkg.gcOta?.repo || DEFAULT_OTA_REPO);

const rawSha = process.env.GITHUB_SHA || safeGit('git rev-parse --short=7 HEAD', `local-${Date.now()}`);
const buildId = rawSha.slice(0, 7);
const commitTitle =
  process.env.OTA_COMMIT_TITLE ||
  safeGit('git log -1 --pretty=%s', `Build v${appVersion}`);
const publishedAt = new Date().toISOString();

// 1. 写入 dist/ota-meta.json，确保打包进 .exe 的内置版与热更新包使用一致的 buildId 对齐
fs.writeFileSync(
  path.join(DIST_DIR, 'ota-meta.json'),
  JSON.stringify({ buildId, appVersion, minShellVersion, commitTitle, publishedAt }, null, 2),
  'utf8'
);

if (writeBuiltinMetaOnly) {
  console.log(`[OTA] 已写入 dist/ota-meta.json (v${appVersion} · ${buildId})`);
  process.exit(0);
}

// 2. 打包为单文件 gzip JSON 热更包与 manifest.json（跳过已内置进桌面壳的 fonts/ 离线字体，保持 ~480KB 极速热更）
const { manifest, bundleBuffer, bundleFile } = packDistToOtaBundle(DIST_DIR, {
  buildId,
  appVersion,
  minShellVersion,
  repo,
  commitTitle,
  publishedAt,
  excludePrefixes: ['fonts/'],
});

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, bundleFile), bundleBuffer);
fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');

console.log(
  `[OTA] 热更新包构建完成: ${bundleFile} (${(bundleBuffer.length / 1024).toFixed(1)} KB, ${manifest.fileCount} 文件, sha256=${manifest.sha256.slice(0, 12)}...)`
);
