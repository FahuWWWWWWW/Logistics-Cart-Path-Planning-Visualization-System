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
 * 双层局域网树莓派视觉服务自动发现：
 * 1) 优先调用本地服务 GET /api/vision/discover（ARP 表 + mDNS + 同网段并发快扫 :8080）
 * 2) 若运行于旧版静态桌面壳（无此路由 404），自动降级为浏览器侧并发探测历史记录 + raspberrypi.local + 本机
 */
export async function discoverVisionServices(currentUrl?: string): Promise<DiscoveredVisionEndpoint[]> {
  const hints = Array.from(new Set([currentUrl, ...getSavedVisionHistory()].filter((s): s is string => Boolean(s?.trim()))));

  try {
    const qs = new URLSearchParams({ port: '8080' });
    if (hints.length > 0) qs.set('hint', hints.join(','));
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    try {
      const res = await fetch(`/api/vision/discover?${qs.toString()}`, {
        signal: ctrl.signal,
        cache: 'no-store',
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.ok && Array.isArray(data.candidates)) {
          return data.candidates as DiscoveredVisionEndpoint[];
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
    fallbackUrls.map(async (url): Promise<DiscoveredVisionEndpoint | null> => {
      const t0 = performance.now();
      try {
        const h = await fetchVisionHealth(url);
        const parsed = new URL(url);
        return {
          url,
          host: parsed.hostname,
          port: Number(parsed.port || 8080),
          fps: Number((h.fps ?? 0).toFixed(1)),
          fsmState: h.fsm_state,
          source: 'client-fallback',
          latencyMs: Math.round(performance.now() - t0),
        };
      } catch {
        return null;
      }
    })
  );

  return probes.filter((x): x is DiscoveredVisionEndpoint => x !== null);
}

export function getVisionStreamUrl(baseUrl: string, view: VisionViewType, fps = 15, quality = 75): string {
  const clean = baseUrl.replace(/\/+$/, '');
  return `${clean}/stream/${view}?fps=${fps}&q=${quality}`;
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
