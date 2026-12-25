/**
 * 使用 Electron 离屏渲染 public/icon.svg，零额外依赖生成高分抗锯齿 PNG + 标准多尺寸 Windows ICO
 * 运行方式：npm run icons:generate
 */
import { app, BrowserWindow } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const SVG_PATH = path.join(ROOT, 'public', 'icon.svg');
const OUT_DIR = path.join(ROOT, 'build-assets');

function buildIcoFromPngs(entries) {
  // ICONDIR (6 bytes) + N * ICONDIRENTRY (16 bytes each) + PNG payloads
  const count = entries.length;
  const headerSize = 6 + count * 16;
  let totalPayload = 0;
  for (const e of entries) totalPayload += e.buffer.length;

  const out = Buffer.alloc(headerSize + totalPayload);
  out.writeUInt16LE(0, 0); // reserved
  out.writeUInt16LE(1, 2); // type = 1 (ICO)
  out.writeUInt16LE(count, 4);

  let offset = headerSize;
  entries.forEach((entry, idx) => {
    const pos = 6 + idx * 16;
    const dimByte = entry.size >= 256 ? 0 : entry.size;
    out.writeUInt8(dimByte, pos + 0); // width
    out.writeUInt8(dimByte, pos + 1); // height
    out.writeUInt8(0, pos + 2); // color count
    out.writeUInt8(0, pos + 3); // reserved
    out.writeUInt16LE(1, pos + 4); // color planes
    out.writeUInt16LE(32, pos + 6); // bits per pixel
    out.writeUInt32LE(entry.buffer.length, pos + 8); // image size
    out.writeUInt32LE(offset, pos + 12); // image offset
    entry.buffer.copy(out, offset);
    offset += entry.buffer.length;
  });

  return out;
}

app.disableHardwareAcceleration();

app.whenReady().then(async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const svgRaw = fs.readFileSync(SVG_PATH, 'utf8');
  const svgBase64 = Buffer.from(svgRaw, 'utf8').toString('base64');

  const win = new BrowserWindow({
    width: 512,
    height: 512,
    show: false,
    frame: false,
    transparent: true,
    webPreferences: { offscreen: true },
  });

  const html = `<!doctype html><html><body style="margin:0;padding:0;background:transparent;overflow:hidden;"><img src="data:image/svg+xml;base64,${svgBase64}" style="width:512px;height:512px;display:block;" /></body></html>`;
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  await new Promise((r) => setTimeout(r, 250));

  const img512 = await win.webContents.capturePage({ x: 0, y: 0, width: 512, height: 512 });
  const png512 = img512.toPNG();
  fs.writeFileSync(path.join(OUT_DIR, 'icon.png'), png512);

  const icoSizes = [16, 24, 32, 48, 64, 128, 256];
  const entries = icoSizes.map((size) => ({
    size,
    buffer: img512.resize({ width: size, height: size, quality: 'best' }).toPNG(),
  }));
  const icoBuf = buildIcoFromPngs(entries);
  fs.writeFileSync(path.join(OUT_DIR, 'icon.ico'), icoBuf);

  console.log(`[icons] 已生成 build-assets/icon.png (${png512.length} B) 与 build-assets/icon.ico (${icoBuf.length} B)`);
  win.destroy();
  app.quit();
});
