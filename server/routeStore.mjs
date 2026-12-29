import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export function getRouteStorePath() {
  return path.join(os.homedir(), '.gc2027-workbench', 'route-store.json');
}

export function loadSharedRouteStore(filePath = getRouteStorePath()) {
  try {
    if (!fs.existsSync(filePath)) {
      return {
        hasStore: false,
        rev: 0,
        updatedAt: null,
        updatedBy: null,
        store: null,
      };
    }
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!raw || typeof raw !== 'object' || !raw.store || !Array.isArray(raw.store.groups)) {
      return {
        hasStore: false,
        rev: 0,
        updatedAt: null,
        updatedBy: null,
        store: null,
      };
    }
    return {
      hasStore: true,
      rev: Number(raw.rev) || 1,
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
      updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : null,
      store: raw.store,
    };
  } catch {
    return {
      hasStore: false,
      rev: 0,
      updatedAt: null,
      updatedBy: null,
      store: null,
    };
  }
}

export function saveSharedRouteStore(payload, filePath = getRouteStorePath()) {
  const store = payload?.store;
  if (!store || typeof store !== 'object' || !Array.isArray(store.groups) || store.groups.length === 0) {
    throw new Error('无效路线组数据：缺少非空 store.groups');
  }
  const cur = loadSharedRouteStore(filePath);
  const next = {
    rev: (cur.rev || 0) + 1,
    updatedAt: new Date().toISOString(),
    updatedBy:
      typeof payload?.updatedBy === 'string' && payload.updatedBy.trim()
        ? payload.updatedBy.trim().slice(0, 40)
        : 'PC 端',
    store,
  };

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);

  return {
    hasStore: true,
    ...next,
  };
}
