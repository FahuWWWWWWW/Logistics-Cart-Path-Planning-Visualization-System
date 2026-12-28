import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

export const DEFAULT_OTA_REPO = 'FahuWWWWWWW/Logistics-Cart-Path-Planning-Visualization-System';
export const DEFAULT_OTA_BRANCH = 'ota-dist';
export const DEFAULT_OTA_RELEASE_TAG = 'ota-latest';
export const OTA_MANIFEST_SCHEMA = 'gc2027-ota-manifest-v1';
export const OTA_BUNDLE_SCHEMA = 'gc2027-ota-bundle-v1';

/** 简单可靠的 Semver 比较（支持 x.y.z，忽略 v 前缀与预发布尾缀） */
export function compareSemver(a, b) {
  const parse = (v) =>
    String(v || '0.0.0')
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => {
        const parsed = Number.parseInt(n, 10);
        return Number.isFinite(parsed) ? parsed : 0;
      });
  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

/**
 * 构造多源容灾 URL 列表：
 * - 拉取清单（bustCache=true，如 manifest.json）：优先 GitHub Release (ota-latest, 实测 age=0 真零缓存)
 *   → GitHub Raw (max-age=300) → jsDelivr CDN，确保 Actions 刚变绿 1 秒内即可检出新版本；
 * - 下载不可变哈希包（bustCache=false，如 bundle-<sha>.json.gz）：优先 jsDelivr CDN 国内加速，
 *   若 CDN 尚未回源（404）自动无缝降级 GitHub Release → GitHub Raw。
 */
export function buildOtaMirrorUrls(repo, relPath, { bustCache = false } = {}) {
  const cleanRel = String(relPath || '').replace(/^\/+/, '');
  const q = bustCache ? `?t=${Date.now()}` : '';
  const jsdelivr = {
    name: 'jsDelivr CDN',
    url: `https://cdn.jsdelivr.net/gh/${repo}@${DEFAULT_OTA_BRANCH}/${cleanRel}${q}`,
  };
  const githubRaw = {
    name: 'GitHub Raw',
    url: `https://raw.githubusercontent.com/${repo}/${DEFAULT_OTA_BRANCH}/${cleanRel}${q}`,
  };
  const githubRelease = {
    name: 'GitHub Release',
    url: `https://github.com/${repo}/releases/download/${DEFAULT_OTA_RELEASE_TAG}/${cleanRel}${q}`,
  };
  return bustCache ? [githubRelease, githubRaw, jsdelivr] : [jsdelivr, githubRelease, githubRaw];
}

/** 将指定 dist 目录打包为单个 gzip JSON 热更包与 manifest（纯 Node 内置模块，零第三方依赖） */
export function packDistToOtaBundle(distDir, meta = {}) {
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    throw new Error(`dist 目录缺少 index.html: ${distDir}`);
  }

  const excludePrefixes = Array.isArray(meta.excludePrefixes)
    ? meta.excludePrefixes.map((p) => String(p).replace(/\\/g, '/').replace(/^\/+/, ''))
    : [];
  const files = [];
  const walk = (dir, relBase = '') => {
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      const relPath = relBase ? `${relBase}/${entry.name}` : entry.name;
      if (excludePrefixes.some((prefix) => prefix && (relPath === prefix || relPath.startsWith(prefix)))) {
        continue;
      }
      if (entry.isDirectory()) {
        walk(fullPath, relPath);
      } else if (entry.isFile()) {
        const buf = fs.readFileSync(fullPath);
        files.push({
          path: relPath,
          encoding: 'base64',
          data: buf.toString('base64'),
        });
      }
    }
  };
  walk(distDir);

  const buildId = String(meta.buildId || 'local').trim() || 'local';
  const appVersion = String(meta.appVersion || '0.0.0').trim();
  const minShellVersion = String(meta.minShellVersion || appVersion).trim();
  const repo = String(meta.repo || DEFAULT_OTA_REPO).trim();
  const commitTitle = String(meta.commitTitle || '').trim();
  const publishedAt = meta.publishedAt || new Date().toISOString();

  const bundleObj = {
    schema: OTA_BUNDLE_SCHEMA,
    buildId,
    appVersion,
    publishedAt,
    files,
  };
  const bundleBuffer = zlib.gzipSync(Buffer.from(JSON.stringify(bundleObj), 'utf8'), { level: 9 });
  const sha256 = crypto.createHash('sha256').update(bundleBuffer).digest('hex');
  const bundleFile = `bundle-${buildId}.json.gz`;

  const manifest = {
    schema: OTA_MANIFEST_SCHEMA,
    repo,
    buildId,
    appVersion,
    minShellVersion,
    publishedAt,
    commitTitle,
    fileCount: files.length,
    bundleFile,
    bundleSizeBytes: bundleBuffer.length,
    sha256,
    releaseUrl: `https://github.com/${repo}/releases`,
  };

  return { manifest, bundleBuffer, bundleFile };
}

/** 校验并解压 gzip JSON 热更包到目标目录（严格校验 SHA-256 与防路径穿越） */
export function extractOtaBundleBuffer(bundleBuffer, expectedSha256, targetDir) {
  const actualSha = crypto.createHash('sha256').update(bundleBuffer).digest('hex');
  if (expectedSha256 && actualSha.toLowerCase() !== String(expectedSha256).toLowerCase()) {
    throw new Error(`热更包 SHA-256 校验失败（期望 ${expectedSha256.slice(0, 12)}，实得 ${actualSha.slice(0, 12)}）`);
  }

  let parsed;
  try {
    const rawJson = zlib.gunzipSync(bundleBuffer).toString('utf8');
    parsed = JSON.parse(rawJson);
  } catch (err) {
    throw new Error(`热更包解压或 JSON 解析失败: ${err instanceof Error ? err.message : String(err)}`);
  }

  if (!parsed || parsed.schema !== OTA_BUNDLE_SCHEMA || !Array.isArray(parsed.files)) {
    throw new Error('热更包格式不合法（schema 不匹配或缺少 files 列表）');
  }

  fs.rmSync(targetDir, { recursive: true, force: true });
  fs.mkdirSync(targetDir, { recursive: true });
  const resolvedRoot = path.resolve(targetDir);

  let hasIndexHtml = false;
  for (const item of parsed.files) {
    const rel = String(item?.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!rel || rel.includes('..') || path.isAbsolute(rel)) {
      throw new Error(`热更包包含非法路径: ${item?.path}`);
    }
    const dest = path.resolve(resolvedRoot, rel);
    if (!dest.startsWith(resolvedRoot + path.sep) && dest !== resolvedRoot) {
      throw new Error(`热更包路径越界: ${rel}`);
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const dataBuf =
      item.encoding === 'base64'
        ? Buffer.from(String(item.data || ''), 'base64')
        : Buffer.from(String(item.data || ''), 'utf8');
    fs.writeFileSync(dest, dataBuf);
    if (rel === 'index.html') hasIndexHtml = true;
  }

  if (!hasIndexHtml) {
    fs.rmSync(targetDir, { recursive: true, force: true });
    throw new Error('热更包缺少 index.html，已中止安装');
  }

  return { fileCount: parsed.files.length, sha256: actualSha, buildId: parsed.buildId };
}

function readJsonSafe(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, obj) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

/** 默认 OTA 存储根目录（Electron 会传入 userData/ota；树莓派/CLI 落入 ~/.gc2027-ota） */
export function resolveDefaultOtaDir() {
  return path.join(os.homedir(), '.gc2027-ota');
}

/** 读取内置 dist 中的构建元信息（若无则仅返回壳版本号） */
function readBuiltinMeta(builtinDistDir, shellVersion) {
  const meta = readJsonSafe(path.join(builtinDistDir, 'ota-meta.json'), null);
  return {
    buildId: meta?.buildId ? String(meta.buildId) : `builtin-${shellVersion}`,
    appVersion: meta?.appVersion ? String(meta.appVersion) : shellVersion,
    publishedAt: meta?.publishedAt || '',
    commitTitle: meta?.commitTitle || '',
  };
}

/**
 * 零依赖双轨热更新管理器（同时服务 Electron 便携 .exe 与树莓派 Node 服务）
 */
export class OtaUpdater {
  constructor(options = {}) {
    this.builtinDistDir = path.resolve(options.builtinDistDir);
    this.otaDir = path.resolve(options.otaDir || resolveDefaultOtaDir());
    this.shellVersion = String(options.shellVersion || '0.0.0');
    this.repo = String(options.repo || DEFAULT_OTA_REPO);
    this.timeoutMs = Number(options.timeoutMs || 5000);
    this.fetchImpl = options.fetchImpl || globalThis.fetch.bind(globalThis);

    this.stateFile = path.join(this.otaDir, 'active.json');
    this.releasesDir = path.join(this.otaDir, 'releases');
    this.builtinMeta = readBuiltinMeta(this.builtinDistDir, this.shellVersion);

    this.state = this._loadAndHealState();
    this.lastCheck = null;
    this.applying = false;
  }

  _buildDirFor(buildId) {
    return path.join(this.releasesDir, String(buildId));
  }

  _isValidReleaseDir(buildId) {
    if (!buildId) return false;
    return fs.existsSync(path.join(this._buildDirFor(buildId), 'index.html'));
  }

  /** 启动时自愈检查：若上次热更包未收到前端健康确认且再次重启，自动回退上一稳定版或内置出厂版 */
  _loadAndHealState() {
    const raw = readJsonSafe(this.stateFile, null);
    if (!raw || typeof raw !== 'object') {
      return {
        activeBuildId: null,
        activeMeta: null,
        previousBuildId: null,
        previousMeta: null,
        confirmed: true,
        bootAttempts: 0,
        lastAutoRollbackReason: null,
      };
    }

    const next = {
      activeBuildId: raw.activeBuildId || null,
      activeMeta: raw.activeMeta || null,
      previousBuildId: raw.previousBuildId || null,
      previousMeta: raw.previousMeta || null,
      confirmed: raw.confirmed !== false,
      bootAttempts: Number(raw.bootAttempts || 0),
      lastAutoRollbackReason: raw.lastAutoRollbackReason || null,
    };

    if (next.activeBuildId) {
      const minShell = next.activeMeta?.minShellVersion || '0.0.0';
      const shellIncompatible = compareSemver(minShell, this.shellVersion) > 0;
      const missingFiles = !this._isValidReleaseDir(next.activeBuildId);
      const crashedUnconfirmed = !next.confirmed && next.bootAttempts >= 1;

      if (shellIncompatible || missingFiles || crashedUnconfirmed) {
        const reason = shellIncompatible
          ? `热更包要求壳版本 >= v${minShell}，当前为 v${this.shellVersion}`
          : missingFiles
            ? '热更目录缺失，已回退内置版'
            : '上次热更新未通过健康自检，已自动回退上一稳定版';

        if (next.previousBuildId && this._isValidReleaseDir(next.previousBuildId)) {
          next.activeBuildId = next.previousBuildId;
          next.activeMeta = next.previousMeta || null;
          next.previousBuildId = null;
          next.previousMeta = null;
        } else {
          next.activeBuildId = null;
          next.activeMeta = null;
          next.previousBuildId = null;
          next.previousMeta = null;
        }
        next.confirmed = true;
        next.bootAttempts = 0;
        next.lastAutoRollbackReason = reason;
        writeJsonAtomic(this.stateFile, next);
      } else if (!next.confirmed) {
        next.bootAttempts += 1;
        writeJsonAtomic(this.stateFile, next);
      }
    }

    return next;
  }

  /** 返回当前应托管的静态文件根目录 */
  getActiveDistDir() {
    if (this.state.activeBuildId && this._isValidReleaseDir(this.state.activeBuildId)) {
      return this._buildDirFor(this.state.activeBuildId);
    }
    return this.builtinDistDir;
  }

  /** 前端挂载完成后调用，标记当前热更包健康稳定 */
  confirmHealthy() {
    if (this.state.activeBuildId && (!this.state.confirmed || this.state.bootAttempts > 0)) {
      this.state.confirmed = true;
      this.state.bootAttempts = 0;
      this.state.lastAutoRollbackReason = null;
      writeJsonAtomic(this.stateFile, this.state);
    }
    return this.getStatus();
  }

  getStatus() {
    const usingHotUpdate = Boolean(this.state.activeBuildId && this._isValidReleaseDir(this.state.activeBuildId));
    return {
      repo: this.repo,
      shellVersion: this.shellVersion,
      source: usingHotUpdate ? 'ota' : 'builtin',
      activeBuildId: usingHotUpdate ? this.state.activeBuildId : this.builtinMeta.buildId,
      activeVersion: usingHotUpdate
        ? this.state.activeMeta?.appVersion || this.shellVersion
        : this.builtinMeta.appVersion,
      activeCommitTitle: usingHotUpdate
        ? this.state.activeMeta?.commitTitle || ''
        : this.builtinMeta.commitTitle,
      activePublishedAt: usingHotUpdate
        ? this.state.activeMeta?.publishedAt || ''
        : this.builtinMeta.publishedAt,
      builtinVersion: this.builtinMeta.appVersion,
      builtinBuildId: this.builtinMeta.buildId,
      canRollback: usingHotUpdate,
      confirmed: this.state.confirmed,
      applying: this.applying,
      lastAutoRollbackReason: this.state.lastAutoRollbackReason,
      lastCheck: this.lastCheck,
    };
  }

  /** 按优先级容灾拉取（单源严格超时，任何失败无缝顺延下一镜像源） */
  async _fetchWithMirrors(relPath, { bustCache = false, asJson = false } = {}) {
    const mirrors = buildOtaMirrorUrls(this.repo, relPath, { bustCache });
    const errors = [];

    for (const mirror of mirrors) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const resp = await this.fetchImpl(mirror.url, {
          signal: controller.signal,
          headers: { 'User-Agent': `GC2027-Workbench/${this.shellVersion}` },
        });
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status}`);
        }
        const data = asJson ? await resp.json() : Buffer.from(await resp.arrayBuffer());
        clearTimeout(timer);
        return { data, mirrorName: mirror.name, url: mirror.url };
      } catch (err) {
        clearTimeout(timer);
        const msg = err instanceof Error ? (err.name === 'AbortError' ? `超时(${this.timeoutMs}ms)` : err.message) : String(err);
        errors.push(`${mirror.name}: ${msg}`);
      }
    }

    throw new Error(`所有更新源均不可达（${errors.join('；')}）`);
  }

  /** 检查云端最新热更清单 */
  async checkForUpdate() {
    const { data: manifest, mirrorName } = await this._fetchWithMirrors('manifest.json', {
      bustCache: true,
      asJson: true,
    });

    if (!manifest || manifest.schema !== OTA_MANIFEST_SCHEMA || !manifest.buildId || !manifest.bundleFile) {
      throw new Error('云端更新清单格式无效');
    }

    const current = this.getStatus();
    const requiresShellUpgrade = compareSemver(manifest.minShellVersion || '0.0.0', this.shellVersion) > 0;
    const isSameBuild = String(manifest.buildId) === String(current.activeBuildId);
    const hasUpdate = !isSameBuild;

    const result = {
      checkedAt: new Date().toISOString(),
      mirrorName,
      hasUpdate,
      requiresShellUpgrade,
      manifest,
    };
    this.lastCheck = result;
    return { ...this.getStatus(), checkResult: result };
  }

  /** 下载、校验 SHA-256、原子安装并热切静态目录 */
  async applyUpdate() {
    if (this.applying) {
      throw new Error('正在下载并安装更新，请稍候');
    }
    this.applying = true;
    try {
      const checked = await this.checkForUpdate();
      const info = checked.checkResult;
      const manifest = info.manifest;

      if (info.requiresShellUpgrade) {
        throw new Error(
          `该版本要求桌面端壳版本 >= v${manifest.minShellVersion}（当前 v${this.shellVersion}），请前往 GitHub Releases 下载新版便携 .exe`
        );
      }

      if (!info.hasUpdate) {
        return { ...this.getStatus(), alreadyLatest: true, applied: false };
      }

      const { data: bundleBuffer, mirrorName } = await this._fetchWithMirrors(manifest.bundleFile, {
        bustCache: false,
        asJson: false,
      });

      const stagingDir = path.join(this.otaDir, 'staging', `${manifest.buildId}-${Date.now()}`);
      const finalDir = this._buildDirFor(manifest.buildId);
      extractOtaBundleBuffer(bundleBuffer, manifest.sha256, stagingDir);

      fs.mkdirSync(this.releasesDir, { recursive: true });
      fs.rmSync(finalDir, { recursive: true, force: true });
      fs.renameSync(stagingDir, finalDir);

      const prevId = this.state.activeBuildId && this.state.activeBuildId !== manifest.buildId
        ? this.state.activeBuildId
        : this.state.previousBuildId;
      const prevMeta = this.state.activeBuildId && this.state.activeBuildId !== manifest.buildId
        ? this.state.activeMeta
        : this.state.previousMeta;

      this.state = {
        activeBuildId: manifest.buildId,
        activeMeta: {
          appVersion: manifest.appVersion,
          minShellVersion: manifest.minShellVersion,
          commitTitle: manifest.commitTitle,
          publishedAt: manifest.publishedAt,
          sha256: manifest.sha256,
        },
        previousBuildId: prevId || null,
        previousMeta: prevMeta || null,
        confirmed: false,
        bootAttempts: 0,
        lastAutoRollbackReason: null,
      };
      writeJsonAtomic(this.stateFile, this.state);
      this._pruneOldReleases();

      return {
        ...this.getStatus(),
        applied: true,
        mirrorName,
        appliedBuildId: manifest.buildId,
        appliedVersion: manifest.appVersion,
      };
    } finally {
      this.applying = false;
    }
  }

  /** 一键回滚至出厂内置 dist/ 版本 */
  rollbackToBuiltin() {
    this.state = {
      activeBuildId: null,
      activeMeta: null,
      previousBuildId: null,
      previousMeta: null,
      confirmed: true,
      bootAttempts: 0,
      lastAutoRollbackReason: null,
    };
    writeJsonAtomic(this.stateFile, this.state);
    return this.getStatus();
  }

  /** 仅保留当前与上一个稳定版本，自动清理多余历史缓存 */
  _pruneOldReleases() {
    try {
      if (!fs.existsSync(this.releasesDir)) return;
      const keep = new Set([this.state.activeBuildId, this.state.previousBuildId].filter(Boolean));
      for (const entry of fs.readdirSync(this.releasesDir)) {
        if (!keep.has(entry)) {
          fs.rmSync(path.join(this.releasesDir, entry), { recursive: true, force: true });
        }
      }
      const stagingRoot = path.join(this.otaDir, 'staging');
      if (fs.existsSync(stagingRoot)) {
        fs.rmSync(stagingRoot, { recursive: true, force: true });
      }
    } catch {
      // ignore cleanup errors
    }
  }
}
