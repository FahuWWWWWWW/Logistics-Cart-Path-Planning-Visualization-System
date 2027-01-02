import {
  FsmState,
  HardwareDiagState,
  LidarCalibData,
  RcControlMode,
  ScaraState,
  TelemetryState,
} from '../types';
import { FW_CFG } from './constants';

export const MAX_DIAG_SAMPLES = 90;

export interface DiagSamplePoint {
  ts: number;
  battV: number;
  imuTempC: number;
  armTempC: number;
  wheelRpm: [number, number, number, number];
  wheelCurrMa: [number, number, number, number];
}

export type DiagCheckSeverity = 'pass' | 'warn' | 'fail';

export type PreflightFixAction =
  | 'connect_mock'
  | 'pull_diag'
  | 'reset_fsm'
  | 'fold_scara'
  | 'clear_scara_err'
  | 'retract_lidar'
  | 'probe_lidar'
  | 'probe_vision'
  | 'probe_rc';

export interface HardwarePreflightItem {
  id: string;
  label: string;
  severity: DiagCheckSeverity;
  valueText: string;
  detail: string;
  fixAction?: PreflightFixAction;
  fixLabel?: string;
}

export interface HardwarePreflightSummary {
  overall: DiagCheckSeverity;
  passCount: number;
  warnCount: number;
  failCount: number;
  items: HardwarePreflightItem[];
  decodedFaults: string[];
}

/** 硬件故障位图定义（与 MOCK://STM32H7 及 H7 协议规范对齐） */
export const HW_FAULT_BITS: Array<{ bit: number; label: string }> = [
  { bit: 1 << 0, label: '总线欠压 (<21.6V)' },
  { bit: 1 << 1, label: 'IMU / 机械臂过温' },
  { bit: 1 << 2, label: '麦轮电机过流/堵转' },
  { bit: 1 << 3, label: 'HWT101 陀螺离线' },
  { bit: 1 << 4, label: 'FDCAN2 机械臂总线异常' },
];

export function decodeFaultFlags(flags: number): string[] {
  const f = Math.trunc(Number.isFinite(flags) ? flags : 0);
  if (f <= 0) return [];
  const list: string[] = [];
  for (const item of HW_FAULT_BITS) {
    if ((f & item.bit) !== 0) list.push(item.label);
  }
  if (list.length === 0) {
    list.push(`未定义故障位 0x${f.toString(16).toUpperCase()}`);
  }
  return list;
}

export function appendDiagSample(
  prev: DiagSamplePoint[],
  sample: DiagSamplePoint,
  maxLen = MAX_DIAG_SAMPLES
): DiagSamplePoint[] {
  if (prev.length >= maxLen) {
    return [...prev.slice(prev.length - maxLen + 1), sample];
  }
  return [...prev, sample];
}

/**
 * 赛前硬件与整车联锁一键自检评估（纯函数，可直接自动化单测）
 */
export function evaluateHardwarePreflight(params: {
  isSerialConnected: boolean;
  telemetry: TelemetryState;
  diag: HardwareDiagState | null;
  fsm: FsmState | null;
  qrPortOpen: boolean;
  qrDeliveryState: string;
  // Sprint 2 可选扩展：全车 11 项赛前体检（传入任意一项或 includeExtendedChecks=true 即启用）
  scara?: ScaraState | null;
  lidarCalib?: LidarCalibData | null;
  visionOnline?: boolean;
  visionFps?: number | null;
  visionMapperValid?: boolean | null;
  visionAutoExposure?: boolean | null;
  rcMode?: RcControlMode;
  rcOnline?: boolean;
  includeExtendedChecks?: boolean;
}): HardwarePreflightSummary {
  const {
    isSerialConnected,
    telemetry,
    diag,
    fsm,
    qrPortOpen,
    qrDeliveryState,
    scara,
    lidarCalib,
    visionOnline,
    visionFps,
    visionMapperValid,
    visionAutoExposure,
    rcMode,
    rcOnline,
    includeExtendedChecks,
  } = params;
  const items: HardwarePreflightItem[] = [];

  // 1. STM32H7 通信链路
  items.push({
    id: 'h7-link',
    label: 'STM32H7 主控链路',
    severity: isSerialConnected ? 'pass' : 'fail',
    valueText: isSerialConnected ? '在线' : '未连接',
    detail: isSerialConnected ? '串口/虚拟链路已建立' : '请先连接 STM32H7 串口或离线虚拟车',
    ...(!isSerialConnected ? { fixAction: 'connect_mock' as const, fixLabel: '启虚拟车' } : {}),
  });

  // 2. 电池总线电压
  const battV = diag?.battV && diag.battV > 0 ? diag.battV : telemetry.busVoltage;
  const battSeverity: DiagCheckSeverity = !isSerialConnected || battV <= 1
    ? 'warn'
    : battV < FW_CFG.LOW_BATTERY_V
      ? 'fail'
      : battV < 22.4
        ? 'warn'
        : 'pass';
  items.push({
    id: 'batt',
    label: '6S 电池总线电压',
    severity: battSeverity,
    valueText: battV > 1 ? `${battV.toFixed(2)} V` : '-- V',
    detail:
      battSeverity === 'fail'
        ? `低于赛场红线 ${FW_CFG.LOW_BATTERY_V}V，请立即换电`
        : battSeverity === 'warn'
          ? battV > 1
            ? '电量偏低，建议赛前补电'
            : '等待电压遥测上报'
          : '电压充沛，抓地力稳定',
  });

  // 3. HWT101 陀螺仪在线态
  const hwtSeverity: DiagCheckSeverity = !diag
    ? 'warn'
    : diag.hwtOnline
      ? 'pass'
      : 'fail';
  items.push({
    id: 'hwt101',
    label: 'HWT101 融合陀螺仪',
    severity: hwtSeverity,
    valueText: !diag ? '待拉取' : diag.hwtOnline ? '在线' : '掉线',
    detail: !diag
      ? '点击「拉取硬件诊断」读取传感器快照'
      : diag.hwtOnline
        ? '双 IMU 航向融合正常'
        : 'HWT101 通信丢失，严禁发车',
    ...(!diag && isSerialConnected ? { fixAction: 'pull_diag' as const, fixLabel: '拉诊断' } : {}),
  });

  // 4. IMU / 机械臂温度安全
  const maxTemp = diag ? Math.max(diag.imuTempC, diag.armTempC) : 0;
  const tempSeverity: DiagCheckSeverity = !diag
    ? 'warn'
    : maxTemp >= 75
      ? 'fail'
      : maxTemp >= 60
        ? 'warn'
        : 'pass';
  items.push({
    id: 'thermal',
    label: 'IMU / 机械臂电机温度',
    severity: tempSeverity,
    valueText: diag ? `${diag.imuTempC.toFixed(1)}°C / ${diag.armTempC.toFixed(1)}°C` : '--',
    detail:
      tempSeverity === 'fail'
        ? '温度超 75°C，请立刻卸力散热'
        : tempSeverity === 'warn'
          ? diag
            ? '温度偏高 (>60°C)，注意散热'
            : '尚未收到 HW_DIAG 温度快照'
          : '热状态正常',
  });

  // 5. 四轮麦轮电流均衡与堵转检查
  const maxCurr = diag ? Math.max(...diag.wheelCurrMa.map((c) => Math.abs(c))) : 0;
  const minCurr = diag ? Math.min(...diag.wheelCurrMa.map((c) => Math.abs(c))) : 0;
  const currImbalance = maxCurr - minCurr;
  const wheelSeverity: DiagCheckSeverity = !diag
    ? 'warn'
    : maxCurr >= 2800
      ? 'fail'
      : maxCurr >= 1800 || currImbalance >= 800
        ? 'warn'
        : 'pass';
  items.push({
    id: 'wheels',
    label: '四轮麦轮电流与均衡',
    severity: wheelSeverity,
    valueText: diag ? `峰 ${maxCurr.toFixed(0)} mA` : '--',
    detail:
      wheelSeverity === 'fail'
        ? '检测到单轮过流/堵转 (≥2800mA)，检查轮轴异物'
        : wheelSeverity === 'warn'
          ? diag
            ? `四轮电流偏差 ${currImbalance.toFixed(0)}mA，建议排查轮阻`
            : '等待 HW_DIAG 电流上报'
          : '四轮驱动均衡无卡滞',
  });

  // 6. 整车 FSM 与保护状态
  const fsmBad = telemetry.matchPhase === 3 || fsm?.state === 'FAULT';
  const fsmBlocked = Boolean(fsm?.blockedBy);
  const fsmSeverity: DiagCheckSeverity = fsmBad ? 'fail' : fsmBlocked ? 'warn' : 'pass';
  items.push({
    id: 'fsm',
    label: '整车联锁状态机 (FSM)',
    severity: fsmSeverity,
    valueText: fsmBad ? '保护/故障' : fsm?.state ?? (telemetry.matchPhase === 2 ? '运行中' : '就绪'),
    detail: fsmBad
      ? fsm?.errorMsg || '处于急停或错误保护态，需先复位恢复'
      : fsmBlocked
        ? `当前阻塞于: ${fsm?.blockedBy}`
        : '无阻塞、无保护锁死',
    ...(fsmBad && isSerialConnected ? { fixAction: 'reset_fsm' as const, fixLabel: '复位恢复' } : {}),
  });

  // 7. 独立二维码第二串口
  const qrSeverity: DiagCheckSeverity =
    qrDeliveryState === 'timeout' ? 'fail' : qrPortOpen || qrDeliveryState === 'acked' ? 'pass' : 'warn';
  items.push({
    id: 'qr',
    label: '二维码独立串口直通',
    severity: qrSeverity,
    valueText: qrDeliveryState === 'acked' ? '已送达 H7' : qrPortOpen ? '串口在线' : '未连接',
    detail:
      qrDeliveryState === 'timeout'
        ? '扫码任务码下发 H7 无 ACK，请排查固件分支'
        : qrPortOpen || qrDeliveryState === 'acked'
          ? '独立 9600 ASCII 通道正常'
          : '如使用扫码模块请先在实车联调中连接',
  });

  // 扩展 4 项上场硬检（仅当显式开启或传入任意扩展参数时追加，确保旧版 7 项调用 100% 兼容）
  const shouldExtend =
    includeExtendedChecks === true ||
    scara !== undefined ||
    lidarCalib !== undefined ||
    visionOnline !== undefined ||
    visionFps !== undefined ||
    visionMapperValid !== undefined ||
    visionAutoExposure !== undefined ||
    rcMode !== undefined ||
    rcOnline !== undefined;

  if (shouldExtend) {
    // 8. 双达妙 SCARA 与 300×300 检具收拢
    if (!scara) {
      items.push({
        id: 'scara-cage',
        label: '双达妙 SCARA 与检具收拢',
        severity: 'warn',
        valueText: '待查态',
        detail: '尚未收到 SCARA_STATE，点击查臂态或执行一键体检',
        ...(isSerialConnected ? { fixAction: 'pull_diag' as const, fixLabel: '查臂态' } : {}),
      });
    } else if (scara.faultCode !== 0 || scara.fsm === 5) {
      items.push({
        id: 'scara-cage',
        label: '双达妙 SCARA 与检具收拢',
        severity: 'fail',
        valueText: `故障 F${scara.faultCode}`,
        detail: '机械臂处于故障保护态，请先清错再执行收拢',
        fixAction: 'clear_scara_err',
        fixLabel: '一键清错',
      });
    } else if (!scara.onlineL || !scara.onlineR) {
      items.push({
        id: 'scara-cage',
        label: '双达妙 SCARA 与检具收拢',
        severity: 'fail',
        valueText: '轴离线',
        detail: `${!scara.onlineL ? 'M1 左轴' : ''}${!scara.onlineL && !scara.onlineR ? '与' : ''}${!scara.onlineR ? 'M2 右轴' : ''}未响应 FDCAN2`,
      });
    } else if (!scara.foldedSafe) {
      items.push({
        id: 'scara-cage',
        label: '双达妙 SCARA 与检具收拢',
        severity: 'warn',
        valueText: '未收拢出框',
        detail: '当前姿态可能超出 300×300 检具框，上场检录前请收拢',
        fixAction: 'fold_scara',
        fixLabel: '半错峰收拢',
      });
    } else {
      items.push({
        id: 'scara-cage',
        label: '双达妙 SCARA 与检具收拢',
        severity: 'pass',
        valueText: '已入300×300框',
        detail: '双轴在线且处于检具安全收拢态',
      });
    }

    // 9. 启停区雷达齿条与 P1/P2 校准
    if (!lidarCalib) {
      items.push({
        id: 'lidar-calib',
        label: '雷达齿条与 P1/P2 校准',
        severity: 'warn',
        valueText: '待查询',
        detail: '尚未收到 LIDAR_CALIB，请探测雷达状态与齿条位置',
        ...(isSerialConnected ? { fixAction: 'probe_lidar' as const, fixLabel: '查雷达' } : {}),
      });
    } else if (lidarCalib.servoExt) {
      items.push({
        id: 'lidar-calib',
        label: '雷达齿条与 P1/P2 校准',
        severity: 'fail',
        valueText: '齿条未收回',
        detail: '右侧雷达齿条处于伸出态，必超 300×300 检具框且易撞坏',
        fixAction: 'retract_lidar',
        fixLabel: '收回检录',
      });
    } else if (!lidarCalib.online) {
      items.push({
        id: 'lidar-calib',
        label: '雷达齿条与 P1/P2 校准',
        severity: 'warn',
        valueText: '雷达离线',
        detail: '未检测到 CYQM 雷达通信，请检查供电与串口线',
        fixAction: 'probe_lidar',
        fixLabel: '重查',
      });
    } else if (!lidarCalib.z1.valid && !lidarCalib.z2.valid) {
      items.push({
        id: 'lidar-calib',
        label: '雷达齿条与 P1/P2 校准',
        severity: 'warn',
        valueText: 'P1/P2未校准',
        detail: '雷达在线且齿条已收回，但两区校准位姿均为空',
      });
    } else {
      const p1 = lidarCalib.z1.valid ? 'P1✓' : 'P1×';
      const p2 = lidarCalib.z2.valid ? 'P2✓' : 'P2×';
      items.push({
        id: 'lidar-calib',
        label: '雷达齿条与 P1/P2 校准',
        severity: 'pass',
        valueText: `FW ${lidarCalib.fw} · ${p1}/${p2}`,
        detail: '齿条已收回检具框，雷达在线且校准位姿可用',
      });
    }

    // 10. 航模遥控器权限归属
    const effRcMode: RcControlMode = rcMode ?? telemetry.rcMode;
    const effRcOnline = rcOnline ?? telemetry.rcOnline;
    if (effRcMode === 'RC_ESTOP') {
      items.push({
        id: 'rc-authority',
        label: '航模遥控器权限归属',
        severity: 'fail',
        valueText: '硬急停锁车',
        detail: 'HT-10A 处于 RC_ESTOP 最高优先级锁车态，请先拨杆解除',
      });
    } else if (effRcMode === 'RC_MANUAL') {
      items.push({
        id: 'rc-authority',
        label: '航模遥控器权限归属',
        severity: 'fail',
        valueText: '遥控接管中',
        detail: '当前为 RC_MANUAL 手动接管态，发车前请拨回 AUTO',
      });
    } else {
      items.push({
        id: 'rc-authority',
        label: '航模遥控器权限归属',
        severity: 'pass',
        valueText: effRcOnline ? 'RC在线·AUTO' : 'AUTO 放行',
        detail: effRcOnline ? '遥控器在线但未接管，上位机与自动发车可正常放行' : '未接管底盘控制权，自动发车权限正常',
      });
    }

    // 11. 视觉服务 FPS / 标定 / 曝光锁
    if (!visionOnline) {
      items.push({
        id: 'vision-isp',
        label: '视觉服务 FPS / 标定 / 曝光',
        severity: 'warn',
        valueText: '视觉离线',
        detail: '未连上树莓派视觉服务，点击重探或核对 IP',
        fixAction: 'probe_vision',
        fixLabel: '重探视觉',
      });
    } else if (visionMapperValid === false) {
      items.push({
        id: 'vision-isp',
        label: '视觉服务 FPS / 标定 / 曝光',
        severity: 'warn',
        valueText: '缺手眼标定',
        detail: '树莓派尚未加载有效手眼外参矩阵，请先在标定页保存',
        fixAction: 'probe_vision',
        fixLabel: '重探视觉',
      });
    } else if (visionAutoExposure === true) {
      items.push({
        id: 'vision-isp',
        label: '视觉服务 FPS / 标定 / 曝光',
        severity: 'warn',
        valueText: '自动曝光未锁',
        detail: '自动曝光易受场地顶灯晃动漂移，建议在视觉 ISP 页锁定手动曝光',
      });
    } else if ((visionFps ?? 0) > 0 && (visionFps ?? 0) < 8) {
      items.push({
        id: 'vision-isp',
        label: '视觉服务 FPS / 标定 / 曝光',
        severity: 'warn',
        valueText: `${visionFps!.toFixed(0)} FPS 偏低`,
        detail: '视觉帧率低于 8 FPS，可能影响转盘动态提前量抓取',
      });
    } else {
      items.push({
        id: 'vision-isp',
        label: '视觉服务 FPS / 标定 / 曝光',
        severity: 'pass',
        valueText: `${visionFps && visionFps > 0 ? `${visionFps.toFixed(0)} FPS` : '在线'} · 标定就绪`,
        detail: '树莓派视觉服务在线、手眼标定有效、帧率正常',
      });
    }
  }

  const decodedFaults = diag ? decodeFaultFlags(diag.faultFlags) : [];
  const failCount = items.filter((i) => i.severity === 'fail').length + (decodedFaults.length > 0 ? 1 : 0);
  const warnCount = items.filter((i) => i.severity === 'warn').length;
  const passCount = items.filter((i) => i.severity === 'pass').length;
  const overall: DiagCheckSeverity = failCount > 0 ? 'fail' : warnCount > 0 ? 'warn' : 'pass';

  return {
    overall,
    passCount,
    warnCount,
    failCount,
    items,
    decodedFaults,
  };
}

export interface PiLaunchGateResult {
  hasAlert: boolean;
  requiredHoldMs: 500 | 1200;
  alerts: string[];
  canFoldScara: boolean;
  canRetractLidar: boolean;
  statusLeftText: string;
}

/**
 * 树莓派 7 寸屏发车分级软门禁（纯函数）：
 * - 仅在串口在线且对应子系统已上报数据时触发告警，绝不误拦或死锁唯一发车机会
 * - 正常态 0.5s 发车；检测到异常时弹出快捷修复大钮并自动加长至 1.2s 强发防误触
 */
export function evaluatePiLaunchGate(params: {
  isSerialConnected: boolean;
  busVoltage: number;
  diag: HardwareDiagState | null;
  scara: ScaraState | null;
  calibInfo: LidarCalibData | null;
}): PiLaunchGateResult {
  const { isSerialConnected, busVoltage, diag, scara, calibInfo } = params;
  if (!isSerialConnected) {
    return {
      hasAlert: false,
      requiredHoldMs: 500,
      alerts: [],
      canFoldScara: false,
      canRetractLidar: false,
      statusLeftText: 'H7 离线',
    };
  }

  const alerts: string[] = [];
  let canFoldScara = false;
  let canRetractLidar = false;

  const effBatt = diag?.battV && diag.battV > 0 ? diag.battV : busVoltage;
  if (effBatt > 1 && effBatt < FW_CFG.LOW_BATTERY_V) {
    alerts.push(`欠压${effBatt.toFixed(1)}V`);
  }
  if (diag && !diag.hwtOnline) {
    alerts.push('陀螺掉线');
  }
  if (scara && (scara.faultCode !== 0 || scara.fsm === 5)) {
    alerts.push(`臂故障F${scara.faultCode}`);
  } else if (scara && scara.onlineL && scara.onlineR && !scara.foldedSafe) {
    alerts.push('臂未入300框');
    canFoldScara = true;
  }
  if (calibInfo && calibInfo.servoExt) {
    alerts.push('齿条未收');
    canRetractLidar = true;
  }

  const hasAlert = alerts.length > 0;
  let statusLeftText = 'H7 在线';
  if (effBatt > 1) {
    statusLeftText = `${effBatt.toFixed(1)}V${scara ? (scara.foldedSafe ? ' · 300✓' : ' · 未收臂') : ''}`;
  }

  return {
    hasAlert,
    requiredHoldMs: hasAlert ? 1200 : 500,
    alerts,
    canFoldScara,
    canRetractLidar,
    statusLeftText,
  };
}
