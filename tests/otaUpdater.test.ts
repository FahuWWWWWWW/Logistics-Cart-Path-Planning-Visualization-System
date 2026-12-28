import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import {
  compareSemver,
  extractOtaBundleBuffer,
  OTA_BUNDLE_SCHEMA,
  OtaUpdater,
  packDistToOtaBundle,
} from '../server/otaUpdater.mjs';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeFakeDist(dir: string, htmlMarker: string, meta?: Record<string, string>) {
  fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), `<!doctype html><html><body>${htmlMarker}</body></html>`, 'utf8');
  fs.writeFileSync(path.join(dir, 'assets', 'app.js'), `console.log(${JSON.stringify(htmlMarker)});`, 'utf8');
  if (meta) {
    fs.writeFileSync(path.join(dir, 'ota-meta.json'), JSON.stringify(meta), 'utf8');
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('otaUpdater: 双轨前端热更新与防变砖自愈引擎', () => {
  it('compareSemver 正确比较主/次/修订版本', () => {
    expect(compareSemver('2.3.1', '2.3.0')).toBe(1);
    expect(compareSemver('v2.3.1', '2.3.1')).toBe(0);
    expect(compareSemver('2.3.1', '2.4.0')).toBe(-1);
    expect(compareSemver('3.0.0-alpha', '2.9.9')).toBe(1);
  });

  it('打包解压严格校验 SHA-256、支持排除内置字体目录并拦截路径穿越', () => {
    const srcDist = makeTempDir('gc-ota-src-');
    const outDir = makeTempDir('gc-ota-out-');
    writeFakeDist(srcDist, 'v2.3.2-hot');
    fs.mkdirSync(path.join(srcDist, 'fonts'), { recursive: true });
    fs.writeFileSync(path.join(srcDist, 'fonts', 'SmileySans.woff2'), Buffer.alloc(4096, 7));

    const { manifest, bundleBuffer } = packDistToOtaBundle(srcDist, {
      buildId: 'abc1234',
      appVersion: '2.3.2',
      minShellVersion: '2.3.1',
      commitTitle: '测试热更新',
      excludePrefixes: ['fonts/'],
    });

    expect(manifest.fileCount).toBe(2);
    expect(manifest.bundleFile).toBe('bundle-abc1234.json.gz');

    // 1) 正常校验解压
    const extracted = extractOtaBundleBuffer(bundleBuffer, manifest.sha256, outDir);
    expect(extracted.fileCount).toBe(2);
    expect(fs.readFileSync(path.join(outDir, 'index.html'), 'utf8')).toContain('v2.3.2-hot');

    // 2) SHA-256 篡改拒绝
    expect(() => extractOtaBundleBuffer(bundleBuffer, '0000deadbeef', outDir)).toThrow(/SHA-256/);

    // 3) 路径穿越拒绝
    const evilBuf = zlib.gzipSync(
      Buffer.from(
        JSON.stringify({
          schema: OTA_BUNDLE_SCHEMA,
          buildId: 'evil',
          files: [{ path: '../escape.txt', encoding: 'utf8', data: 'bad' }],
        }),
        'utf8'
      )
    );
    expect(() => extractOtaBundleBuffer(evilBuf, '', outDir)).toThrow(/非法路径/);
  });

  it('支持多源镜像容灾、壳版本门禁、原子热切、自动防变砖回滚与手动回滚', async () => {
    const builtinDist = makeTempDir('gc-ota-builtin-');
    const nextDist = makeTempDir('gc-ota-next-');
    const otaDir = makeTempDir('gc-ota-store-');

    writeFakeDist(builtinDist, 'builtin-2.3.1', { buildId: '111aaaa', appVersion: '2.3.1' });
    writeFakeDist(nextDist, 'ota-3.0.0-ui', { buildId: '222bbbb', appVersion: '3.0.0' });

    const { manifest, bundleBuffer } = packDistToOtaBundle(nextDist, {
      buildId: '222bbbb',
      appVersion: '3.0.0',
      minShellVersion: '2.3.1',
      commitTitle: 'feat: v3.0 FlightHub UI',
    });

    // 模拟 jsDelivr 503 故障 → manifest 直连 GitHub Raw 零缓存首中，bundle 经 jsDelivr 降级至 GitHub Raw
    const calledUrls: string[] = [];
    const mockFetch = async (url: string) => {
      calledUrls.push(url);
      if (url.includes('cdn.jsdelivr.net')) {
        return { ok: false, status: 503 } as Response;
      }
      if (url.includes('manifest.json')) {
        return { ok: true, status: 200, json: async () => manifest } as Response;
      }
      if (url.includes(manifest.bundleFile)) {
        return {
          ok: true,
          status: 200,
          arrayBuffer: async () =>
            bundleBuffer.buffer.slice(bundleBuffer.byteOffset, bundleBuffer.byteOffset + bundleBuffer.byteLength),
        } as Response;
      }
      return { ok: false, status: 404 } as Response;
    };

    const updater = new OtaUpdater({
      builtinDistDir: builtinDist,
      otaDir,
      shellVersion: '2.3.1',
      fetchImpl: mockFetch,
    });

    expect(updater.getActiveDistDir()).toBe(builtinDist);

    const applied = await updater.applyUpdate();
    expect(applied.applied).toBe(true);
    expect(applied.source).toBe('ota');
    expect(applied.activeBuildId).toBe('222bbbb');
    expect(applied.mirrorName).toBe('GitHub Release');
    expect(calledUrls[0]).toContain('/releases/download/');
    expect(calledUrls[0]).toContain('manifest.json');
    expect(calledUrls.some((u) => u.includes('cdn.jsdelivr.net') && u.includes(manifest.bundleFile))).toBe(true);
    expect(calledUrls.length).toBe(3); // manifest(Release零缓存直连) + bundle(jsDelivr失败+Release成功)
    expect(fs.readFileSync(path.join(updater.getActiveDistDir(), 'index.html'), 'utf8')).toContain('ota-3.0.0-ui');

    // 模拟热更新后页面白屏崩溃：未调用 confirmHealthy() 就重启两次 → 第二次重启自动回退内置出厂版
    const boot1 = new OtaUpdater({ builtinDistDir: builtinDist, otaDir, shellVersion: '2.3.1', fetchImpl: mockFetch });
    expect(boot1.getStatus().source).toBe('ota'); // 首次重启给加载机会（bootAttempts=1）
    const boot2 = new OtaUpdater({ builtinDistDir: builtinDist, otaDir, shellVersion: '2.3.1', fetchImpl: mockFetch });
    expect(boot2.getStatus().source).toBe('builtin');
    expect(boot2.getStatus().lastAutoRollbackReason).toContain('自动回退');

    // 重新安装并确认健康后，重启保持 OTA 生效，且可手动回滚内置版
    await boot2.applyUpdate();
    boot2.confirmHealthy();
    const boot3 = new OtaUpdater({ builtinDistDir: builtinDist, otaDir, shellVersion: '2.3.1', fetchImpl: mockFetch });
    expect(boot3.getStatus().source).toBe('ota');
    boot3.rollbackToBuiltin();
    expect(boot3.getStatus().source).toBe('builtin');
    expect(boot3.getActiveDistDir()).toBe(builtinDist);

    // 壳版本门禁：若云端要求壳 >= 2.4.0，则 2.3.1 客户端拒绝热更并提示下载整包 .exe
    const highShellManifest = { ...manifest, buildId: '333cccc', minShellVersion: '2.4.0' };
    const updaterShellGate = new OtaUpdater({
      builtinDistDir: builtinDist,
      otaDir,
      shellVersion: '2.3.1',
      fetchImpl: async () => ({ ok: true, status: 200, json: async () => highShellManifest }) as Response,
    });
    const checked = await updaterShellGate.checkForUpdate();
    expect(checked.checkResult.requiresShellUpgrade).toBe(true);
    await expect(updaterShellGate.applyUpdate()).rejects.toThrow(/壳版本/);
  });
});
