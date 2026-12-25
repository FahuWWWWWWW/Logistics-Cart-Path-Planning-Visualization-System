import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const DEFAULT_PREFS = {
  mcu: { autoConnectOnBoot: false, path: '', baudRate: 921600 },
  qr: { autoConnectOnBoot: false, path: '', baudRate: 9600 },
};

export function getPortPrefsPath() {
  return path.join(os.homedir(), '.gc2027-workbench', 'serial-prefs.json');
}

export function loadPortPrefs(filePath = getPortPrefsPath()) {
  try {
    if (!fs.existsSync(filePath)) {
      return structuredClone(DEFAULT_PREFS);
    }
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return {
      mcu: {
        autoConnectOnBoot: Boolean(raw?.mcu?.autoConnectOnBoot),
        path: typeof raw?.mcu?.path === 'string' ? raw.mcu.path : '',
        baudRate: Number(raw?.mcu?.baudRate) || 921600,
      },
      qr: {
        autoConnectOnBoot: Boolean(raw?.qr?.autoConnectOnBoot),
        path: typeof raw?.qr?.path === 'string' ? raw.qr.path : '',
        baudRate: Number(raw?.qr?.baudRate) || 9600,
      },
    };
  } catch {
    return structuredClone(DEFAULT_PREFS);
  }
}

export function savePortPrefs(patch, filePath = getPortPrefsPath()) {
  const cur = loadPortPrefs(filePath);
  const next = {
    mcu: {
      ...cur.mcu,
      ...(patch?.mcu ? {
        autoConnectOnBoot:
          patch.mcu.autoConnectOnBoot !== undefined ? Boolean(patch.mcu.autoConnectOnBoot) : cur.mcu.autoConnectOnBoot,
        path: typeof patch.mcu.path === 'string' ? patch.mcu.path : cur.mcu.path,
        baudRate: Number(patch.mcu.baudRate) || cur.mcu.baudRate,
      } : {}),
    },
    qr: {
      ...cur.qr,
      ...(patch?.qr ? {
        autoConnectOnBoot:
          patch.qr.autoConnectOnBoot !== undefined ? Boolean(patch.qr.autoConnectOnBoot) : cur.qr.autoConnectOnBoot,
        path: typeof patch.qr.path === 'string' ? patch.qr.path : cur.qr.path,
        baudRate: Number(patch.qr.baudRate) || cur.qr.baudRate,
      } : {}),
    },
  };

  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(next, null, 2), 'utf8');
  } catch {
    // 忽略只读文件系统异常，不影响内存运行
  }
  return next;
}
