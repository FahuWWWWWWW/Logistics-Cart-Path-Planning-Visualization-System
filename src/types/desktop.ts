export interface DesktopAppMeta {
  isDesktop: true;
  version: string;
  platform: string;
  arch: string;
  port: number;
  localUrl: string;
  lanUrls: string[];
  serialDriver: string;
  defaultFirmwareDir: string;
}

export interface FirmwareDirInfo {
  valid: boolean;
  dirPath: string;
  headerPath: string;
  hasCMakePresets: boolean;
  hasMotionDir: boolean;
  hasOpenOcdCfg: boolean;
  defaultFlashCmd: string;
  elfPath: string;
}

export type FirmwareTaskKind = 'build_debug' | 'build_release' | 'flash_openocd' | 'custom';

export interface FirmwareTaskResult {
  ok: boolean;
  exitCode?: number;
  durationMs?: number;
  error?: string;
  command?: string;
}

export interface FirmwareLogEvent {
  level: 'SYS' | 'OUT' | 'ERR' | 'WARN';
  line: string;
  ts: number;
}

export interface GcDesktopBridge {
  isDesktop: true;
  platform: string;
  getZoomFactor: () => number;
  setZoomFactor: (factor: number) => number;
  minimize: () => Promise<void>;
  toggleMaximize: () => Promise<boolean>;
  close: () => Promise<void>;
  isMaximized: () => Promise<boolean>;
  onMaximizedChange: (cb: (maximized: boolean) => void) => () => void;
  getMeta: () => Promise<DesktopAppMeta>;
  openExternal: (url: string) => Promise<boolean>;
  selectFirmwareDir: (
    defaultPath?: string
  ) => Promise<{ canceled: boolean; info?: FirmwareDirInfo }>;
  inspectFirmwareDir: (dirPath: string) => Promise<FirmwareDirInfo>;
  writeFirmwareHeader: (
    dirPath: string,
    content: string
  ) => Promise<{ ok: boolean; targetPath?: string; bytes?: number; error?: string }>;
  runFirmwareTask: (payload: {
    dirPath: string;
    kind: FirmwareTaskKind;
    customCommand?: string;
  }) => Promise<FirmwareTaskResult>;
  cancelFirmwareTask: () => Promise<{ ok: boolean }>;
  onFirmwareLog: (cb: (entry: FirmwareLogEvent) => void) => () => void;
}

declare global {
  interface Window {
    gcDesktop?: GcDesktopBridge;
  }
}

export function isElectronDesktop(): boolean {
  return typeof window !== 'undefined' && Boolean(window.gcDesktop?.isDesktop);
}
