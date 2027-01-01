export type VisionViewType = 'raw' | 'annotated' | 'mask';
export type VisionPreviewMode = 'idle' | 'color' | 'ring' | 'qr';
export type VisionHeightMode = 'high' | 'low';
export type VisionSimTaskKind = 'idle' | 'turntable_grab' | 'ring_align' | 'stack_align';

export interface CameraIspParams {
  auto_exposure: boolean;
  exposure: number;
  auto_wb: boolean;
  wb_temp: number;
  gain: number;
  anti_flicker_50hz: boolean;
}

export interface TurntableHealthInfo {
  omega_deg_s: number;
  is_static: boolean;
  mode: 'static' | 'dynamic' | 'wait';
  eta_s: number | null;
  trigger_ready: boolean;
}

export interface LowAlignHealthInfo {
  delta_theta_deg: number;
  slots_mm?: Record<string, [number, number]>;
}

export interface LabColorRange {
  lower: [number, number, number];
  upper: [number, number, number];
}

export interface RingDetectorParams {
  block_size: number;
  c_val: number;
  min_area: number;
  min_circularity: number;
}

export interface VisionTargetInfo {
  found: boolean;
  mode: string;
  label?: string;
  u?: number;
  v?: number;
  dx_px?: number;
  dy_px?: number;
  phys_x_mm?: number | null;
  phys_y_mm?: number | null;
  area?: number;
  circularity?: number;
  ring_count?: number;
  qr_text?: string;
}

export interface VisionHealthResponse {
  ok: boolean;
  fps: number;
  active_streams: number;
  encode_count: number;
  encoder?: string;
  frame_size: [number, number];
  fsm_state: string;
  preview_mode: VisionPreviewMode;
  selected_color: string;
  show_crosshair: boolean;
  mapper_valid: boolean;
  height_mode?: VisionHeightMode;
  t_lead_ms?: number;
  active_sim_task?: VisionSimTaskKind;
  target: VisionTargetInfo;
  turntable?: TurntableHealthInfo;
  align?: LowAlignHealthInfo;
}

export interface VisionParamsResponse {
  ok: boolean;
  colors: Record<string, LabColorRange>;
  ring: RingDetectorParams;
  isp?: CameraIspParams;
  height_mode?: VisionHeightMode;
  t_lead_ms?: number;
  preview_mode: VisionPreviewMode;
  selected_color: string;
  show_crosshair: boolean;
}

export interface SampleLabResponse {
  ok: boolean;
  u: number;
  v: number;
  lab: [number, number, number];
  hex: string;
  phys_x_mm: number | null;
  phys_y_mm: number | null;
}

const VISION_URL_KEY = 'gc2027_vision_base_url_v1';
const VISION_HISTORY_KEY = 'gc2027_vision_url_history_v1';

export interface DiscoveredVisionEndpoint {
  url: string;
  host: string;
  port: number;
  fps: number;
  fsmState?: string;
  source: string;
  latencyMs: number;
  hostname?: string;
  platform?: string;
  bridgeUrl?: string | null;
  bridgeOnline?: boolean;
}

export interface DiscoveredLanDevice {
  host: string;
  hostname: string;
  platform: string;
  version: string;
  source: string;
  latencyMs: number;
  visionUrl: string | null;
  visionOnline: boolean;
  visionPort: number;
  fps: number;
  fsmState: string;
  bridgeUrl: string | null;
  bridgeHttpUrl: string | null;
  bridgeOnline: boolean;
  bridgePort: number;
  serialOpen: boolean;
  serialPort: string | null;
  lastSeenMs?: number;
}

export interface LanDiscoveryResult {
  devices: DiscoveredLanDevice[];
  elapsedMs: number;
  beaconCount: number;
  mode: 'server' | 'client-fallback';
}

export function getSavedVisionHistory(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(VISION_HISTORY_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string' && x.trim().length > 0) : [];
  } catch {
    return [];
  }
}

export function getDefaultVisionBaseUrl(): string {
  if (typeof window === 'undefined') return 'http://127.0.0.1:8080';
  const saved = localStorage.getItem(VISION_URL_KEY);
  if (saved && saved.trim()) return saved.trim().replace(/\/+$/, '');
  const host = window.location.hostname || '127.0.0.1';
  return `http://${host}:8080`;
}

export function saveVisionBaseUrl(url: string): string {
  const clean = url.trim().replace(/\/+$/, '');
  if (typeof window !== 'undefined' && clean) {
    localStorage.setItem(VISION_URL_KEY, clean);
    try {
      const prev = getSavedVisionHistory().filter((u) => u !== clean);
      localStorage.setItem(VISION_HISTORY_KEY, JSON.stringify([clean, ...prev].slice(0, 6)));
    } catch {
      // ignore
    }
  }
  return clean;
}

/**
 * 0ms 读取服务端被动收到的 UDP 局域网广播信标列表（树莓派开机 2s 内主动现身）
 */
export async function fetchLanBeaconPeers(): Promise<DiscoveredLanDevice[]> {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 1200);
    try {
      const res = await fetch('/api/lan/peers', { signal: ctrl.signal, cache: 'no-store' });
      if (!res.ok) return [];
      const data = await res.json();
      if (!data?.ok || !Array.isArray(data.peers)) return [];
      return data.peers.map((p: any): DiscoveredLanDevice => {
        const vp = Number(p.visionPort) || 8080;
        const bp = Number(p.bridgePort) || 8899;
        const visOn = Boolean(p.visionOnline);
        const brOn = p.bridgeOnline !== false;
        return {
          host: String(p.host || ''),
          hostname: String(p.hostname || ''),
          platform: String(p.platform || ''),
          version: String(p.version || ''),
          source: 'udp-beacon',
          latencyMs: 1,
          visionUrl: visOn ? `http://${p.host}:${vp}` : null,
          visionOnline: visOn,
          visionPort: vp,
          fps: typeof p.fps === 'number' ? p.fps : 0,
          fsmState: String(p.fsmState || ''),
          bridgeUrl: brOn ? `ws://${p.host}:${bp}/ws/serial` : null,
          bridgeHttpUrl: brOn ? `http://${p.host}:${bp}` : null,
          bridgeOnline: brOn,
          bridgePort: bp,
          serialOpen: Boolean(p.serialOpen),
          serialPort: typeof p.serialPort === 'string' ? p.serialPort : null,
          lastSeenMs: Number(p.lastSeenMs) || Date.now(),
        };
      }).filter((d: DiscoveredLanDevice) => Boolean(d.host));
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return [];
  }
}

/**
 * 三合一局域网树莓派自动发现（同时发现 :8080 视觉服务与 :8899 远程串口桥）：
 * 1) 优先调用本地服务 GET /api/vision/discover（UDP 48899 广播信标 + ARP/mDNS + 原生 TCP 64 并发全网段双端口探活）
 * 2) 若运行于旧版桌面壳（无此路由 404），自动降级为浏览器侧并发探测历史记录 + raspberrypi.local + 本机
 */
export async function discoverLanDevices(currentUrl?: string): Promise<LanDiscoveryResult> {
  const t0 = performance.now();
  const hints = Array.from(new Set([currentUrl, ...getSavedVisionHistory()].filter((s): s is string => Boolean(s?.trim()))));

  try {
    const qs = new URLSearchParams({ port: '8080', bridgePort: '8899' });
    if (hints.length > 0) qs.set('hint', hints.join(','));
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7000);
    try {
      const res = await fetch(`/api/vision/discover?${qs.toString()}`, {
        signal: ctrl.signal,
        cache: 'no-store',
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.ok) {
          if (Array.isArray(data.devices)) {
            return {
              devices: data.devices as DiscoveredLanDevice[],
              elapsedMs: Number(data.elapsedMs) || Math.round(performance.now() - t0),
              beaconCount: Number(data.beaconCount) || 0,
              mode: 'server',
            };
          }
          if (Array.isArray(data.candidates)) {
            const converted: DiscoveredLanDevice[] = data.candidates.map((c: DiscoveredVisionEndpoint) => ({
              host: c.host,
              hostname: c.hostname || '',
              platform: c.platform || '',
              version: '',
              source: c.source,
              latencyMs: c.latencyMs,
              visionUrl: c.url,
              visionOnline: true,
              visionPort: c.port,
              fps: c.fps,
              fsmState: c.fsmState || '',
              bridgeUrl: c.bridgeUrl || null,
              bridgeHttpUrl: c.bridgeOnline ? `http://${c.host}:8899` : null,
              bridgeOnline: Boolean(c.bridgeOnline),
              bridgePort: 8899,
              serialOpen: false,
              serialPort: null,
            }));
            return {
              devices: converted,
              elapsedMs: Number(data.elapsedMs) || Math.round(performance.now() - t0),
              beaconCount: 0,
              mode: 'server',
            };
          }
        }
      }
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // 降级到纯前端探测
  }

  const fallbackUrls = Array.from(
    new Set(
      [
        ...hints,
        'http://raspberrypi.local:8080',
        'http://gc-pi.local:8080',
        'http://127.0.0.1:8080',
      ].map((u) => u.trim().replace(/\/+$/, ''))
    )
  );

  const probes = await Promise.all(
    fallbackUrls.map(async (url): Promise<DiscoveredLanDevice | null> => {
      const p0 = performance.now();
      try {
        const h = await fetchVisionHealth(url);
        const parsed = new URL(url);
        const port = Number(parsed.port || 8080);
        return {
          host: parsed.hostname,
          hostname: '',
          platform: '',
          version: '',
          source: 'client-fallback',
          latencyMs: Math.max(1, Math.round(performance.now() - p0)),
          visionUrl: url,
          visionOnline: true,
          visionPort: port,
          fps: Number((h.fps ?? 0).toFixed(1)),
          fsmState: h.fsm_state || '',
          bridgeUrl: null,
          bridgeHttpUrl: null,
          bridgeOnline: false,
          bridgePort: 8899,
          serialOpen: false,
          serialPort: null,
        };
      } catch {
        return null;
      }
    })
  );

  return {
    devices: probes.filter((x): x is DiscoveredLanDevice => x !== null),
    elapsedMs: Math.round(performance.now() - t0),
    beaconCount: 0,
    mode: 'client-fallback',
  };
}

export async function discoverVisionServices(currentUrl?: string): Promise<DiscoveredVisionEndpoint[]> {
  const res = await discoverLanDevices(currentUrl);
  return res.devices
    .filter((d) => d.visionOnline && d.visionUrl)
    .map((d) => ({
      url: d.visionUrl!,
      host: d.host,
      port: d.visionPort,
      fps: d.fps,
      fsmState: d.fsmState,
      source: d.source,
      latencyMs: d.latencyMs,
      hostname: d.hostname,
      platform: d.platform,
      bridgeUrl: d.bridgeUrl,
      bridgeOnline: d.bridgeOnline,
    }));
}

export function getVisionStreamUrl(
  baseUrl: string,
  view: VisionViewType,
  fps = 15,
  quality = 75,
  maxWidth?: number
): string {
  const clean = baseUrl.replace(/\/+$/, '');
  const wParam = maxWidth && maxWidth > 0 ? `&w=${Math.round(maxWidth)}` : '';
  return `${clean}/stream/${view}?fps=${fps}&q=${quality}${wParam}`;
}

export function getVisionSnapshotUrl(baseUrl: string, view: VisionViewType): string {
  const clean = baseUrl.replace(/\/+$/, '');
  return `${clean}/api/vision/snapshot?view=${view}&t=${Date.now()}`;
}

async function reqJson<T>(url: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal, cache: 'no-store' });
    const data = await res.json();
    if (!res.ok || data?.ok === false) {
      throw new Error(data?.error || `HTTP ${res.status}`);
    }
    return data as T;
  } finally {
    clearTimeout(timer);
  }
}

export function fetchVisionHealth(baseUrl: string): Promise<VisionHealthResponse> {
  return reqJson<VisionHealthResponse>(`${baseUrl.replace(/\/+$/, '')}/api/vision/health`);
}

export function fetchVisionParams(baseUrl: string): Promise<VisionParamsResponse> {
  return reqJson<VisionParamsResponse>(`${baseUrl.replace(/\/+$/, '')}/api/vision/params`);
}

export function updateVisionParams(
  baseUrl: string,
  patch: {
    colors?: Record<string, LabColorRange>;
    delete_color?: string;
    ensure_2027_six_colors?: boolean;
    ring?: Partial<RingDetectorParams>;
    isp?: Partial<CameraIspParams>;
    height_mode?: VisionHeightMode;
    t_lead_ms?: number;
    preview_mode?: VisionPreviewMode;
    selected_color?: string;
    show_crosshair?: boolean;
  }
): Promise<VisionParamsResponse> {
  return reqJson<VisionParamsResponse>(`${baseUrl.replace(/\/+$/, '')}/api/vision/params`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
}

export function triggerVisionSimTask(
  baseUrl: string,
  payload: {
    task: VisionSimTaskKind;
    target_color?: string;
    end_yaw_deg?: number;
  }
): Promise<{ ok: boolean; task: VisionSimTaskKind; height_mode: VisionHeightMode; target_color: string }> {
  return reqJson(`${baseUrl.replace(/\/+$/, '')}/api/vision/sim_task`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export function saveVisionConfigs(baseUrl: string): Promise<{ ok: boolean; saved: string[] }> {
  return reqJson(`${baseUrl.replace(/\/+$/, '')}/api/vision/save`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
}

export function sampleVisionLab(
  baseUrl: string,
  uNorm: number,
  vNorm: number,
  radius = 5
): Promise<SampleLabResponse> {
  return reqJson<SampleLabResponse>(`${baseUrl.replace(/\/+$/, '')}/api/vision/sample_lab`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ u_norm: uNorm, v_norm: vNorm, radius }),
  });
}

export function captureVisionToPi(
  baseUrl: string,
  tag = ''
): Promise<{ ok: boolean; files: string[]; prefix: string }> {
  return reqJson(`${baseUrl.replace(/\/+$/, '')}/api/vision/capture`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tag }),
  });
}

export interface HeightExtrinsicDto {
  mm_per_px: number;
  cam_offset_x_mm: number;
  cam_offset_y_mm: number;
  cam_rot_deg: number;
  image_cx: number;
  image_cy: number;
  flip_y: boolean;
  homography?: number[] | null;
}

export interface VisionMapperResponse {
  ok: boolean;
  height_mode: VisionHeightMode;
  high: HeightExtrinsicDto;
  low: HeightExtrinsicDto;
}

export function fetchVisionMapper(baseUrl: string): Promise<VisionMapperResponse> {
  return reqJson<VisionMapperResponse>(`${baseUrl.replace(/\/+$/, '')}/api/vision/mapper`);
}

export function updateVisionMapper(
  baseUrl: string,
  patch: {
    height_mode?: VisionHeightMode;
    high?: Partial<HeightExtrinsicDto>;
    low?: Partial<HeightExtrinsicDto>;
  }
): Promise<VisionMapperResponse> {
  return reqJson<VisionMapperResponse>(`${baseUrl.replace(/\/+$/, '')}/api/vision/mapper`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
}
