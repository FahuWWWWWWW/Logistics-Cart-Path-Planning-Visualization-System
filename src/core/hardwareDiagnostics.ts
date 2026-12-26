import { FsmState, HardwareDiagState, TelemetryState } from '../types';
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

export interface HardwarePreflightItem {
  id: string;
  label: string;
  severity: DiagCheckSeverity;
  valueText: string;
  detail: string;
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
}): HardwarePreflightSummary {
  const { isSerialConnected, telemetry, diag, fsm, qrPortOpen, qrDeliveryState } = params;
  const items: HardwarePreflightItem[] = [];

  // 1. STM32H7 通信链路
  items.push({
    id: 'h7-link',
    label: 'STM32H7 主控链路',
    severity: isSerialConnected ? 'pass' : 'fail',
    valueText: isSerialConnected ? '在线' : '未连接',
    detail: isSerialConnected ? '串口/虚拟链路已建立' : '请先连接 STM32H7 串口或离线虚拟车',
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
