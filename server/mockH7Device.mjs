/**
 * GC-2027 内置虚拟 STM32H7 下位机（MOCK://STM32H7）
 * 挂载于 SerialBridge 内部，供前端 WS、qrBridge 二维码直通、Python H7BridgeClient 与 Vitest 集成测试无感全链路联调。
 */

export const MOCK_H7_PORT_PATH = 'MOCK://STM32H7';

const RAD_TO_DEG = 180 / Math.PI;

function normalizeDeg(deg) {
  let a = ((Number(deg) + 180) % 360 + 360) % 360 - 180;
  if (a <= -180) a += 360;
  return a;
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export class MockH7Device {
  constructor(options = {}) {
    this.onEmitLine = typeof options.onEmitLine === 'function' ? options.onEmitLine : () => {};
    this.onDisconnect = typeof options.onDisconnect === 'function' ? options.onDisconnect : () => {};
    this.telemetryIntervalMs = Number.isFinite(options.telemetryIntervalMs)
      ? Math.max(0, options.telemetryIntervalMs)
      : 100;
    this.speedScale = Number.isFinite(options.speedScale) && options.speedScale > 0 ? options.speedScale : 1.0;

    this.running = false;
    this.timer = null;
    this.pendingTimers = new Set();

    this.reset();
  }

  reset() {
    this.clearPendingTimers();
    this.pose = { x: 2.25, y: 0.15, yawDeg: 180.0 };
    this.matchPhase = 1; // 1=READY
    this.picked = 0;
    this.placed = 0;
    this.busVoltage = 24.18;
    this.activeRouteIdx = 0;
    this.lastTaskCode = null;
    this.lastArmOffset = null;

    // 当前跟踪中的路径队列
    this.activeMotion = null;

    // W25Q64 Flash 路线事务缓冲、持久化镜像与 RAM 极速避障路线槽
    this.flashTx = null;
    this.flashRoute = null;
    this.ramRoute = null;
    this.lidarScanSeq = 0;
    this.mockLidarPresetObs = null;
    this.lidarState = {
      online: true,
      fw: '1.37',
      curZone: 1,
      servoExt: false,
      z1: { valid: 1, x_mm: 380, y_mm: 2250, heading_ddeg: 1800 },
      z2: { valid: 1, x_mm: 380, y_mm: 150, heading_ddeg: 1800 },
    };

    // 黑匣子最近一圈模拟记录
    this.blackbox = {
      valid: false,
      lap: 0,
      grp: 0,
      grp_name: 'P1 STD (8段)',
      flash: 0,
      locked: 0,
      done: 0,
      planned: 8,
      fin: 0,
      run_ms: 0,
      wall_ms: 0,
      segs: [],
    };

    // 2.1 并联 SCARA 双达妙 & 270° 储物盘仿真状态
    this.scara = {
      x_mm: 0,
      y_mm: 250.2,
      z_mm: 90,
      j1_deg: 90.0,
      j2_deg: 90.0,
      gripper_open: true,
      homed: true,
      busy: false,
      fault_code: 0,
      fsm: 2, // HOLD
      last_res: 0,
      online_l: 1,
      online_r: 1,
      en_l: 1,
      en_r: 1,
      state_l: 1,
      state_r: 1,
      tau_l: 0.05,
      tau_r: -0.04,
      err_l: 0.0,
      err_r: 0.0,
      temp_l: 28,
      temp_r: 27,
      kp: 15.0,
      kd: 1.0,
      ki: 0.8,
      zoff_l: 0.0,
      zoff_r: 0.0,
      tray_deg: 0.0,
      folded_safe: 0,
      guard_hit: 0,
      action_id: 0,
      action_eta_s: 0.0,
    };

    // Phase 4 草案：整车状态机联锁状态
    this.fsm = {
      state: 'READY',
      step_idx: 0,
      sub_step: '待命',
      blocked_by: '',
      elapsed_ms: 0,
      error_msg: '',
    };

    // 手动键盘/摇杆速度指令（300ms 看门狗超时刹停）与 SBUS 10 通道仿真状态
    this.manualVel = { vx: 0, vy: 0, wz: 0, frame: 'body', expiresAtMs: 0 };
    this.rcState = {
      online: 1,
      failsafe: 0,
      rx_inv: 0,
      frames: 120,
      mode: 'AUTO',
      frame: 'body',
      speed_pct: 45,
      ch: [992, 992, 172, 992, 172, 992, 172, 172, 880, 172],
    };

    // 故障注入开关
    this.faults = {
      dropAck: false,
      latencyMs: 0,
      lowBattery: false,
      corruptNextFrame: false,
      overTemp: false,
      stallWheel: false,
      lidarOverflow: false,
      lidarTimeout: false,
    };
    this.diagPhase = 0;
  }

  clearPendingTimers() {
    for (const t of this.pendingTimers) {
      clearTimeout(t);
    }
    this.pendingTimers.clear();
  }

  start() {
    if (this.running) return;
    this.running = true;
    if (this.telemetryIntervalMs > 0) {
      this.timer = setInterval(() => {
        this.tick(this.telemetryIntervalMs / 1000);
      }, this.telemetryIntervalMs);
      if (typeof this.timer.unref === 'function') {
        this.timer.unref();
      }
    }
  }

  stop() {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.clearPendingTimers();
  }

  getState() {
    return {
      running: this.running,
      pose: { ...this.pose },
      matchPhase: this.matchPhase,
      busVoltage: this.faults.lowBattery ? 20.8 : this.busVoltage,
      picked: this.picked,
      placed: this.placed,
      activeRouteIdx: this.activeRouteIdx,
      lastTaskCode: this.lastTaskCode,
      lastArmOffset: this.lastArmOffset,
      hasFlashRoute: Boolean(this.flashRoute),
      flashRouteName: this.flashRoute?.name ?? null,
      flashSegCount: this.flashRoute?.segs?.length ?? 0,
      hasRamRoute: Boolean(this.ramRoute),
      ramRouteName: this.ramRoute?.name ?? null,
      ramSegCount: this.ramRoute?.segs?.length ?? 0,
      blackboxValid: Boolean(this.blackbox.valid),
      blackboxSegCount: this.blackbox.segs.length,
      scara: { ...this.scara },
      fsm: { ...this.fsm },
      faults: { ...this.faults },
    };
  }

  setFaults(patch = {}) {
    if (typeof patch.dropAck === 'boolean') this.faults.dropAck = patch.dropAck;
    if (Number.isFinite(Number(patch.latencyMs))) {
      this.faults.latencyMs = clamp(Math.trunc(Number(patch.latencyMs)), 0, 5000);
    }
    if (typeof patch.lowBattery === 'boolean') this.faults.lowBattery = patch.lowBattery;
    if (typeof patch.corruptNextFrame === 'boolean') this.faults.corruptNextFrame = patch.corruptNextFrame;
    if (typeof patch.overTemp === 'boolean') this.faults.overTemp = patch.overTemp;
    if (typeof patch.stallWheel === 'boolean') this.faults.stallWheel = patch.stallWheel;
    if (typeof patch.lidarOverflow === 'boolean') this.faults.lidarOverflow = patch.lidarOverflow;
    if (typeof patch.lidarTimeout === 'boolean') this.faults.lidarTimeout = patch.lidarTimeout;
    if (Array.isArray(patch.mockLidarPresetObs) || patch.mockLidarPresetObs === null) {
      this.mockLidarPresetObs = patch.mockLidarPresetObs;
    }

    if (patch.disconnectNow === true) {
      this.stop();
      this.onDisconnect('MOCK://STM32H7 触发故障注入：模拟物理断线');
    }
    return this.getState();
  }

  emitFrame(type, data = {}, seq = 0) {
    if (!this.running) return;
    if (this.faults.corruptNextFrame) {
      this.faults.corruptNextFrame = false;
      this.onEmitLine('{"ver":"1.0.0","type":"CORRUPT",broken_json\n');
      return;
    }
    const line = `${JSON.stringify({ ver: '1.0.0', type, seq, ts: Date.now(), data })}\n`;
    const delay = this.faults.latencyMs;
    if (delay > 0) {
      const t = setTimeout(() => {
        this.pendingTimers.delete(t);
        if (this.running) this.onEmitLine(line);
      }, delay);
      this.pendingTimers.add(t);
    } else {
      this.onEmitLine(line);
    }
  }

  emitAck(seq, ok, msg, extra = {}) {
    if (this.faults.dropAck) return;
    this.emitFrame(
      'ACK',
      {
        status: ok ? 0 : 1,
        msg,
        ref_seq: seq,
        ...extra,
      },
      seq
    );
  }

  isRcOverride() {
    return this.rcState.mode === 'RC_MANUAL' || this.rcState.mode === 'RC_ESTOP';
  }

  emitTelemetry() {
    const vol = this.faults.lowBattery ? 20.8 : this.busVoltage;
    this.emitFrame('TELEMETRY', {
      vol: Number(vol.toFixed(2)),
      match_phase: this.matchPhase,
      picked: this.picked,
      placed: this.placed,
      odom_x: Number(this.pose.x.toFixed(4)),
      odom_y: Number(this.pose.y.toFixed(4)),
      yaw: Number(this.pose.yawDeg.toFixed(2)),
      rc_online: this.rcState.online ? 1 : 0,
      rc_mode: this.rcState.mode,
    });
  }

  /** 推进物理仿真 dt 秒（供内部定时器或单元测试直接同步驱动） */
  tick(dtSec = 0.1) {
    if (!this.running) return;
    const dt = Math.max(0.01, Number(dtSec) || 0.1);

    if (this.activeMotion && this.matchPhase === 2) {
      const m = this.activeMotion;
      let remainDist = m.speedMps * this.speedScale * dt;
      m.elapsedMs += Math.round(dt * 1000);

      while (remainDist > 1e-6 && m.wpIdx < m.waypoints.length) {
        const target = m.waypoints[m.wpIdx];
        const dx = target.x - this.pose.x;
        const dy = target.y - this.pose.y;
        const dist = Math.hypot(dx, dy);
        if (dist <= remainDist + 1e-4) {
          this.pose.x = target.x;
          this.pose.y = target.y;
          if (target.yawDeg !== null) {
            this.pose.yawDeg = target.yawDeg;
          }
          m.traveledM += dist;
          remainDist -= dist;
          m.wpIdx += 1;
        } else {
          const ratio = remainDist / dist;
          this.pose.x += dx * ratio;
          this.pose.y += dy * ratio;
          m.traveledM += remainDist;
          remainDist = 0;
        }
      }

      if (m.wpIdx >= m.waypoints.length) {
        const lastWp = m.waypoints[m.waypoints.length - 1];
        if (lastWp?.yawDeg !== null && lastWp?.yawDeg !== undefined) {
          this.pose.yawDeg = lastWp.yawDeg;
        }
        const segIdx = m.stepIndex;
        const runMs = Math.max(100, m.elapsedMs);
        const lenMm = Math.round(m.traveledM * 1000);
        const battMv = Math.round((this.faults.lowBattery ? 20.8 : this.busVoltage) * 1000);

        this.blackbox.valid = true;
        this.blackbox.lap = Math.max(1, this.blackbox.lap);
        this.blackbox.done = Math.max(this.blackbox.done, segIdx + 1);
        this.blackbox.run_ms += runMs;
        this.blackbox.wall_ms += runMs + 400;
        this.blackbox.fin = this.blackbox.done >= this.blackbox.planned ? 1 : 0;
        this.blackbox.segs.push([
          segIdx,
          lenMm,
          runMs,
          0,
          120,
          0,
          Math.round(this.pose.x * 1000),
          Math.round(this.pose.y * 1000),
          Math.round(this.pose.yawDeg * 10),
          2,
          -1,
          2,
          8,
          battMv,
          1,
        ]);

        this.activeMotion = null;
        this.fsm = {
          state: 'READY',
          step_idx: segIdx,
          sub_step: `段 ${segIdx + 1} 已到达`,
          blocked_by: '',
          elapsed_ms: runMs,
          error_msg: '',
        };

        this.emitFrame(
          'ARRIVED',
          {
            step: segIdx,
            x: Number(this.pose.x.toFixed(4)),
            y: Number(this.pose.y.toFixed(4)),
            yaw: Number(this.pose.yawDeg.toFixed(2)),
          },
          m.seq
        );
      }
    } else if (this.matchPhase !== 3 && this.manualVel.expiresAtMs > 0) {
      if (Date.now() <= this.manualVel.expiresAtMs) {
        let wx = this.manualVel.vx;
        let wy = this.manualVel.vy;
        if (this.manualVel.frame === 'body') {
          const rad = (this.pose.yawDeg * Math.PI) / 180;
          const c = Math.cos(rad);
          const s = Math.sin(rad);
          wx = this.manualVel.vx * c - this.manualVel.vy * s;
          wy = this.manualVel.vx * s + this.manualVel.vy * c;
        }
        this.pose.x = Math.max(0.15, Math.min(2.25, this.pose.x + wx * dt));
        this.pose.y = Math.max(0.15, Math.min(2.25, this.pose.y + wy * dt));
        let nextYaw = this.pose.yawDeg + (this.manualVel.wz * 180 * dt) / Math.PI;
        while (nextYaw > 180) nextYaw -= 360;
        while (nextYaw <= -180) nextYaw += 360;
        this.pose.yawDeg = nextYaw;
      } else {
        this.manualVel = { vx: 0, vy: 0, wz: 0, frame: this.manualVel.frame, expiresAtMs: 0 };
      }
    }

    this.emitTelemetry();
  }

  handleTxLine(rawLine) {
    if (!this.running) return;
    const line = String(rawLine ?? '').trim();
    if (!line) return;

    let frame;
    try {
      frame = JSON.parse(line);
    } catch {
      this.emitAck(0, false, 'invalid json');
      return;
    }

    const type = String(frame.type ?? '').toUpperCase();
    const seq = Number.isFinite(Number(frame.seq)) ? Math.trunc(Number(frame.seq)) : 0;
    const d = frame.data && typeof frame.data === 'object' ? frame.data : {};

    switch (type) {
      case 'HEARTBEAT':
        this.emitAck(seq, true, 'pong', { cmd: 'HEARTBEAT' });
        break;

      case 'EMERGENCY_STOP':
        this.activeMotion = null;
        this.manualVel = { vx: 0, vy: 0, wz: 0, frame: 'body', expiresAtMs: 0 };
        this.matchPhase = 3; // ERROR / 保护
        // 双达妙即时卸力
        this.scara.busy = false;
        this.scara.en_l = 0;
        this.scara.en_r = 0;
        this.scara.fsm = 1; // DISABLED
        this.scara.tau_l = 0;
        this.scara.tau_r = 0;
        this.scara.action_eta_s = 0;
        this.fsm = {
          state: 'FAULT',
          step_idx: this.fsm.step_idx,
          sub_step: 'ESTOP',
          blocked_by: '',
          elapsed_ms: 0,
          error_msg: '触发紧急制动',
        };
        this.emitAck(seq, true, 'estop executed', { cmd: 'EMERGENCY_STOP' });
        this.emitTelemetry();
        this.emitFrame('SCARA_STATE', { ...this.scara });
        this.emitFrame('FSM_STATE', { ...this.fsm });
        break;

      case 'RESET': {
        if (this.rcState.mode === 'RC_ESTOP' && this.rcState.online) {
          this.emitAck(seq, false, 'rc_estop_active', { cmd: 'RESET' });
          break;
        }
        if (this.rcState.mode === 'RC_ESTOP' && !this.rcState.online) {
          this.rcState.mode = 'AUTO';
        }
        const keepTask = d.keep_task === true || Number(d.keep_task) === 1;
        if (Number(d.parking) === 1 || Number(d.parking) === 2) {
          this.pose = Number(d.parking) === 2
            ? { x: 0.15, y: 0.15, yawDeg: 180.0 }
            : { x: 2.25, y: 0.15, yawDeg: 180.0 };
        }
        if (!keepTask) {
          this.lastTaskCode = null;
        }
        this.picked = 0;
        this.placed = 0;
        this.lastArmOffset = null;
        this.ramRoute = null;
        this.scara.tray_deg = 0;
        this.activeMotion = null;
        this.matchPhase = 1;
        this.fsm = {
          state: 'READY',
          step_idx: 0,
          sub_step: 'RESET',
          blocked_by: '',
          elapsed_ms: 0,
          error_msg: '',
        };
        this.emitFrame('FSM_STATE', { ...this.fsm });
        this.emitAck(seq, true, 'reset ok', { cmd: 'RESET' });
        this.emitTelemetry();
        break;
      }

      case 'START': {
        if (this.isRcOverride()) {
          this.emitAck(seq, false, 'rc_override_active', { cmd: 'START' });
          break;
        }
        const parking = Number(d.parking) === 2 ? 2 : 1;
        const useLidar = Number(d.lidar) === 1;
        if (Number.isFinite(Number(d.route_idx))) {
          this.activeRouteIdx = Math.max(0, Math.trunc(Number(d.route_idx)));
        }
        this.pose = parking === 2 ? { x: 0.15, y: 0.15, yawDeg: 180.0 } : { x: 2.25, y: 0.15, yawDeg: 180.0 };
        this.picked = 0;
        this.placed = 0;
        this.blackbox.lap += 1;
        this.blackbox.done = 0;
        this.blackbox.fin = 0;
        this.blackbox.run_ms = 0;
        this.blackbox.wall_ms = 0;
        this.blackbox.segs = [];
        this.blackbox.grp = this.activeRouteIdx;

        if (useLidar) {
          this.matchPhase = 1; // 等待上位机 RAM 路线下发后 auto_run=1 起跑
          this.fsm = {
            state: 'LIDAR_SCAN',
            step_idx: 0,
            sub_step: '启停区 CYQM 14圈扫障',
            blocked_by: 'WAIT_RAM_ROUTE',
            elapsed_ms: 0,
            error_msg: '',
          };
          this.emitAck(seq, true, `start lidar scan (P${parking})`, { cmd: 'START', lidar: 1 });
          this.emitFrame('LIDAR_STATUS', { stage: 'extending', frame: 0, total: 14 });
          if (!this.faults.lidarTimeout) {
            this.lidarScanSeq += 1;
            const obs = Array.isArray(this.mockLidarPresetObs)
              ? this.mockLidarPresetObs
              : [
                  { x_mm: 240, y_mm: 1620, grid: 3, conf: 95, hits: 14 },
                  { x_mm: 2110, y_mm: 1650, grid: 23, conf: 92, hits: 13 },
                ];
            const grids = obs
              .map((o) => Number(o.grid))
              .filter((g) => Number.isInteger(g) && g >= 0 && g <= 24);
            this.emitFrame('LIDAR_STATUS', { stage: 'scanning', frame: 7, total: 14 });
            this.emitFrame('LIDAR_STATUS', { stage: 'scanning', frame: 14, total: 14 });
            this.emitFrame('LIDAR_SCAN', {
              zone: parking,
              scan_seq: this.lidarScanSeq,
              ok: this.faults.lidarOverflow ? 0 : 1,
              grids,
              obs,
            });
          }
          break;
        }

        this.matchPhase = 2;
        this.fsm = {
          state: 'NAVIGATING',
          step_idx: 0,
          sub_step: '比赛已发车',
          blocked_by: '',
          elapsed_ms: 0,
          error_msg: '',
        };
        this.emitAck(seq, true, `start ok (P${parking}, G${this.activeRouteIdx})`, { cmd: 'START' });
        this.emitTelemetry();
        break;
      }

      case 'REQ_STATUS':
        this.emitFrame(
          'STATUS',
          {
            x: Number(this.pose.x.toFixed(4)),
            y: Number(this.pose.y.toFixed(4)),
            theta: Number(((this.pose.yawDeg * Math.PI) / 180).toFixed(4)),
            yaw: Number(this.pose.yawDeg.toFixed(2)),
          },
          seq
        );
        break;

      case 'SET_TARGET': {
        if (this.isRcOverride()) {
          this.emitAck(seq, false, 'rc_override_active', { cmd: 'SET_TARGET' });
          break;
        }
        const tx = Number(d.x);
        const ty = Number(d.y);
        if (!Number.isFinite(tx) || !Number.isFinite(ty)) {
          this.emitAck(seq, false, 'invalid target pose', { cmd: 'SET_TARGET' });
          break;
        }
        const yawDeg = d.theta !== undefined && Number.isFinite(Number(d.theta))
          ? normalizeDeg(Number(d.theta) * RAD_TO_DEG)
          : this.pose.yawDeg;
        this.matchPhase = 2;
        this.activeMotion = {
          seq,
          stepIndex: 0,
          speedMps: 0.88,
          waypoints: [{ x: tx, y: ty, yawDeg }],
          wpIdx: 0,
          elapsedMs: 0,
          traveledM: 0,
        };
        this.emitAck(seq, true, 'target accepted', { cmd: 'SET_TARGET' });
        break;
      }

      case 'SET_PATH': {
        if (this.isRcOverride()) {
          this.emitAck(seq, false, 'rc_override_active', { cmd: 'SET_PATH' });
          break;
        }
        const rawWps = Array.isArray(d.waypoints) ? d.waypoints : [];
        if (rawWps.length === 0 || rawWps.length > 63) {
          this.emitAck(seq, false, 'path busy or invalid', { cmd: 'SET_PATH' });
          break;
        }
        const waypoints = rawWps.map((p) => ({
          x: Number(p.x),
          y: Number(p.y),
          yawDeg: p.theta !== undefined && Number.isFinite(Number(p.theta))
            ? normalizeDeg(Number(p.theta) * RAD_TO_DEG)
            : null,
        }));
        if (waypoints.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))) {
          this.emitAck(seq, false, 'invalid waypoint coord', { cmd: 'SET_PATH' });
          break;
        }
        const speedMps = Number.isFinite(Number(d.max_speed)) && Number(d.max_speed) > 0.05
          ? Number(d.max_speed)
          : 0.88;
        const stepIndex = Number.isFinite(Number(d.step_index)) ? Math.trunc(Number(d.step_index)) : 0;
        this.matchPhase = 2;
        this.activeMotion = {
          seq,
          stepIndex,
          speedMps,
          waypoints,
          wpIdx: 0,
          elapsedMs: 0,
          traveledM: 0,
        };
        this.fsm = {
          state: 'NAVIGATING',
          step_idx: stepIndex,
          sub_step: String(d.step_name || `段 ${stepIndex + 1}`),
          blocked_by: '',
          elapsed_ms: 0,
          error_msg: '',
        };
        this.emitAck(seq, true, 'path accepted', { cmd: 'SET_PATH' });
        break;
      }

      case 'ROUTE_BEGIN': {
        const segCount = Math.trunc(Number(d.seg_count));
        if (!Number.isFinite(segCount) || segCount < 1 || segCount > 16) {
          this.emitAck(seq, false, 'invalid seg_count', { cmd: 'ROUTE_BEGIN' });
          break;
        }
        this.flashTx = {
          name: String(d.name || 'Mock Flash Route').slice(0, 30),
          parking: Number(d.parking) === 2 ? 2 : 1,
          persist: d.persist === 0 || d.persist === false ? 0 : 1,
          startX: Number(d.start_x ?? 2.25),
          startY: Number(d.start_y ?? 0.15),
          startYaw: Number(d.start_yaw ?? Math.PI),
          segCount,
          segs: [],
        };
        this.emitAck(seq, true, this.flashTx.persist === 0 ? 'route ram begin ok' : 'route begin ok', {
          cmd: 'ROUTE_BEGIN',
          persist: this.flashTx.persist,
        });
        break;
      }

      case 'ROUTE_SEG': {
        if (!this.flashTx) {
          this.emitAck(seq, false, 'route tx not started', { cmd: 'ROUTE_SEG' });
          break;
        }
        const idx = Math.trunc(Number(d.idx));
        if (!Number.isFinite(idx) || idx < 0 || idx >= this.flashTx.segCount) {
          this.emitAck(seq, false, 'invalid seg idx', { cmd: 'ROUTE_SEG' });
          break;
        }
        this.flashTx.segs[idx] = d;
        this.emitAck(seq, true, `seg ${idx} buffered`, { cmd: 'ROUTE_SEG' });
        break;
      }

      case 'ROUTE_COMMIT': {
        if (!this.flashTx) {
          this.emitAck(seq, false, 'no pending route tx', { cmd: 'ROUTE_COMMIT' });
          break;
        }
        const receivedCount = this.flashTx.segs.filter(Boolean).length;
        if (receivedCount !== this.flashTx.segCount) {
          this.emitAck(seq, false, `incomplete segs ${receivedCount}/${this.flashTx.segCount}`, { cmd: 'ROUTE_COMMIT' });
          break;
        }
        const isRamOnly = this.flashTx.persist === 0 || d.persist === 0 || d.persist === false;
        const autoRun = Number(d.auto_run) === 1 || d.auto_run === true;
        if (autoRun && this.isRcOverride()) {
          this.flashTx = null;
          this.emitAck(seq, false, 'rc_override_active', { cmd: 'ROUTE_COMMIT' });
          break;
        }
        if (isRamOnly) {
          this.ramRoute = this.flashTx;
          this.flashTx = null;
          this.blackbox.grp_name = this.ramRoute.name;
          this.blackbox.planned = this.ramRoute.segCount;
          if (autoRun) {
            this.matchPhase = 2;
            this.fsm = {
              state: 'NAVIGATING',
              step_idx: 0,
              sub_step: 'RAM 避障路线已放行起跑',
              blocked_by: '',
              elapsed_ms: 0,
              error_msg: '',
            };
            this.emitTelemetry();
          }
          this.emitAck(seq, true, autoRun ? 'route ram committed & auto_run' : 'route ram committed', {
            cmd: 'ROUTE_COMMIT',
            persist: 0,
            auto_run: autoRun ? 1 : 0,
          });
          break;
        }
        this.flashRoute = this.flashTx;
        this.flashTx = null;
        this.blackbox.flash = 1;
        this.blackbox.grp = 0;
        this.blackbox.grp_name = this.flashRoute.name;
        this.blackbox.planned = this.flashRoute.segCount;
        this.emitAck(seq, true, 'route flash committed', { cmd: 'ROUTE_COMMIT', persist: 1 });
        break;
      }

      case 'ROUTE_CLEAR':
        this.flashTx = null;
        this.flashRoute = null;
        this.blackbox.flash = 0;
        this.emitAck(seq, true, 'flash route cleared', { cmd: 'ROUTE_CLEAR' });
        break;

      case 'REQ_BLACKBOX':
        this.emitFrame('BLACKBOX', { ...this.blackbox, valid: this.blackbox.valid ? 1 : 0 }, seq);
        break;

      case 'TASK_CODE': {
        const code = String(d.code ?? '').trim();
        if (!code) {
          this.emitAck(seq, false, 'missing task code', { cmd: 'TASK_CODE' });
          break;
        }
        this.lastTaskCode = { code, groups: d.groups ?? [], digits: d.digits ?? [], ts: Date.now() };
        this.emitAck(seq, true, `task_code accepted: ${code}`, { cmd: 'TASK_CODE' });
        break;
      }

      case 'ARM_OFFSET': {
        const found = d.found !== false;
        this.lastArmOffset = {
          found,
          dx_mm: found ? Number(d.dx_mm ?? 0) : 0,
          dy_mm: found ? Number(d.dy_mm ?? 0) : 0,
          ts: Date.now(),
        };
        this.emitAck(seq, true, found ? 'arm_offset applied' : 'arm_offset miss acknowledged', { cmd: 'ARM_OFFSET' });
        break;
      }

      case 'LIDAR_CTRL': {
        const action = String(d.action ?? '').trim().toLowerCase();
        const emitCalibSnapshot = (ok, calibZone, residualMm, pairErrMm, msg) => {
          const zPose = calibZone === 2 ? this.lidarState.z2 : this.lidarState.z1;
          this.emitFrame(
            'LIDAR_CALIB',
            {
              ok: ok ? 1 : 0,
              online: this.lidarState.online ? 1 : 0,
              fw: this.lidarState.fw,
              cur_zone: this.lidarState.curZone,
              calib_zone: calibZone,
              x_mm: zPose.x_mm,
              y_mm: zPose.y_mm,
              heading_ddeg: zPose.heading_ddeg,
              residual_mm: residualMm,
              pair_err_mm: pairErrMm,
              z1: { ...this.lidarState.z1 },
              z2: { ...this.lidarState.z2 },
              servo_ext: this.lidarState.servoExt ? 1 : 0,
              msg,
            },
            seq
          );
        };

        if (action === 'extend') {
          if (this.isRcOverride()) {
            this.emitAck(seq, false, 'rc_override_active', { cmd: 'LIDAR_CTRL', action });
            break;
          }
          this.lidarState.servoExt = true;
          this.emitAck(seq, true, 'lidar rack extended', { cmd: 'LIDAR_CTRL', action });
          emitCalibSnapshot(true, 0, 0, 0, 'rack_extended');
        } else if (action === 'retract') {
          this.lidarState.servoExt = false;
          this.emitAck(seq, true, 'lidar rack retracted', { cmd: 'LIDAR_CTRL', action });
          emitCalibSnapshot(true, 0, 0, 0, 'rack_retracted');
        } else if (action === 'status') {
          this.emitAck(seq, true, 'lidar status ok', { cmd: 'LIDAR_CTRL', action });
          emitCalibSnapshot(true, 0, 0, 0, 'status_ok');
        } else if (action === 'calibrate') {
          if (this.isRcOverride()) {
            this.emitAck(seq, false, 'rc_override_active', { cmd: 'LIDAR_CTRL', action });
            break;
          }
          const zone = Number(d.zone) === 2 ? 2 : 1;
          this.lidarState.curZone = zone;
          this.emitAck(seq, true, `lidar calibrate z${zone} started`, { cmd: 'LIDAR_CTRL', action, zone });
          this.emitFrame('LIDAR_STATUS', { stage: 'scanning', frame: 7, total: 14, reason: 'calibrating' });
          this.emitFrame('LIDAR_STATUS', { stage: 'scanning', frame: 14, total: 14, reason: 'calibrating' });
          if (this.faults.lidarOverflow) {
            this.lidarState.servoExt = false;
            emitCalibSnapshot(false, zone, 0, 0, 'calibration_failed_pillars_not_found');
          } else {
            const pose = zone === 2
              ? { valid: 1, x_mm: 380, y_mm: 150, heading_ddeg: 1800 }
              : { valid: 1, x_mm: 380, y_mm: 2250, heading_ddeg: 1800 };
            if (zone === 2) this.lidarState.z2 = pose;
            else this.lidarState.z1 = pose;
            this.lidarState.servoExt = false;
            emitCalibSnapshot(true, zone, 4, 6, 'calibration_saved_ok');
          }
        } else {
          this.emitAck(seq, false, 'unknown lidar_ctrl action', { cmd: 'LIDAR_CTRL' });
        }
        break;
      }

      // ===== 2.1 并联 SCARA 统一 JSON 控制 (SCARA_CTRL) =====
      case 'SCARA_CTRL': {
        const action = String(d.action ?? '').trim().toLowerCase();
        const rawAxis = String(d.axis ?? 'B').toUpperCase();
        const axis = rawAxis === 'L' || rawAxis === '1' ? 'L' : rawAxis === 'R' || rawAxis === '2' ? 'R' : 'B';
        const hitL = axis === 'L' || axis === 'B';
        const hitR = axis === 'R' || axis === 'B';
        const isSafe = action === 'status' || action === 'disable' || action === 'clear_err' || action === 'stop';

        if (!isSafe && this.isRcOverride()) {
          this.emitAck(seq, false, 'rc_override_active', { cmd: 'SCARA_CTRL', action });
          break;
        }

        const updateFkApprox = () => {
          const l1 = 145.0;
          const l2 = 255.0;
          const tl = (this.scara.j1_deg * Math.PI) / 180;
          const tr = (this.scara.j2_deg * Math.PI) / 180;
          const xl = -100 + l1 * Math.cos(tl);
          const yl = l1 * Math.sin(tl);
          const xr = 100 + l1 * Math.cos(tr);
          const yr = l1 * Math.sin(tr);
          const dx = xr - xl;
          const dy = yr - yl;
          const dist = Math.hypot(dx, dy);
          if (dist > 1e-3 && dist < 2 * l2) {
            const a = dist * 0.5;
            const h = Math.sqrt(Math.max(0, l2 * l2 - a * a));
            const mx = (xl + xr) * 0.5;
            const my = (yl + yr) * 0.5;
            this.scara.x_mm = Number((mx - (h * dy) / dist).toFixed(1));
            this.scara.y_mm = Number((my + (h * dx) / dist).toFixed(1));
          }
        };

        const emitScaraOk = (msg) => {
          this.emitAck(seq, true, msg, { cmd: 'SCARA_CTRL', action });
          this.emitFrame('SCARA_STATE', { ...this.scara }, seq);
        };

        const emitScaraErr = (msg, lastRes) => {
          if (lastRes !== undefined) this.scara.last_res = lastRes;
          this.emitAck(seq, false, msg, { cmd: 'SCARA_CTRL', action });
          this.emitFrame('SCARA_STATE', { ...this.scara }, seq);
        };

        switch (action) {
          case 'status':
            emitScaraOk('scara status ok');
            break;
          case 'disable':
            if (hitL) {
              this.scara.en_l = 0;
              this.scara.tau_l = 0;
            }
            if (hitR) {
              this.scara.en_r = 0;
              this.scara.tau_r = 0;
            }
            this.scara.busy = false;
            this.scara.action_eta_s = 0;
            this.scara.fsm = this.scara.en_l || this.scara.en_r ? 2 : 1;
            this.scara.last_res = 0;
            emitScaraOk(`scara disabled (${axis})`);
            break;
          case 'enable':
            if (hitL) this.scara.en_l = 1;
            if (hitR) this.scara.en_r = 1;
            this.scara.fsm = this.scara.fault_code ? 5 : 2;
            this.scara.last_res = 0;
            emitScaraOk(`scara enabled (${axis})`);
            break;
          case 'clear_err':
            this.scara.fault_code = 0;
            this.scara.guard_hit = 0;
            this.scara.state_l = this.scara.en_l ? 1 : 0;
            this.scara.state_r = this.scara.en_r ? 1 : 0;
            this.scara.last_res = 0;
            this.scara.fsm = this.scara.en_l || this.scara.en_r ? 2 : 1;
            emitScaraOk('scara error cleared');
            break;
          case 'stop':
            this.scara.busy = false;
            this.scara.action_eta_s = 0;
            this.scara.fsm = this.scara.en_l || this.scara.en_r ? 2 : 1;
            this.scara.last_res = 0;
            emitScaraOk('scara stopped and held');
            break;
          case 'jog': {
            if ((hitL && !this.scara.en_l) || (hitR && !this.scara.en_r)) {
              emitScaraErr('axis_not_enabled', 2);
              break;
            }
            const deg = Number(d.deg ?? 0);
            if (!Number.isFinite(deg)) {
              emitScaraErr('invalid_deg', 5);
              break;
            }
            if (hitL) this.scara.j1_deg = Number((this.scara.j1_deg + deg).toFixed(2));
            if (hitR) this.scara.j2_deg = Number((this.scara.j2_deg + deg).toFixed(2));
            this.scara.folded_safe = 0;
            this.scara.guard_hit = 0;
            this.scara.last_res = 0;
            this.scara.fsm = 2;
            updateFkApprox();
            emitScaraOk(`scara jog ${deg >= 0 ? '+' : ''}${deg.toFixed(1)}deg (${axis})`);
            break;
          }
          case 'goto': {
            if (!this.scara.en_l || !this.scara.en_r) {
              emitScaraErr('axis_not_enabled', 2);
              break;
            }
            const lDeg = Number(d.l_deg);
            const rDeg = Number(d.r_deg);
            if (!Number.isFinite(lDeg) || !Number.isFinite(rDeg)) {
              emitScaraErr('invalid_goto_angles', 5);
              break;
            }
            this.scara.j1_deg = Number(lDeg.toFixed(2));
            this.scara.j2_deg = Number(rDeg.toFixed(2));
            this.scara.folded_safe = 0;
            this.scara.guard_hit = 0;
            this.scara.last_res = 0;
            this.scara.fsm = 2;
            updateFkApprox();
            emitScaraOk(`scara goto (${lDeg.toFixed(1)}, ${rDeg.toFixed(1)})`);
            break;
          }
          case 'xy': {
            if (!this.scara.en_l || !this.scara.en_r) {
              emitScaraErr('axis_not_enabled', 2);
              break;
            }
            const x = Number(d.x_mm);
            const y = Number(d.y_mm);
            const rL = Math.hypot(x + 100, y);
            const rR = Math.hypot(x - 100, y);
            if (!Number.isFinite(x) || !Number.isFinite(y) || rL < 110 || rL > 400 || rR < 110 || rR > 400) {
              this.scara.guard_hit = 1;
              emitScaraErr('ik_unreachable_or_collision', 5);
              break;
            }
            const l1 = 145.0;
            const l2 = 255.0;
            const al = Math.acos(clamp((l1 * l1 + rL * rL - l2 * l2) / (2 * l1 * rL), -1, 1));
            const ar = Math.acos(clamp((l1 * l1 + rR * rR - l2 * l2) / (2 * l1 * rR), -1, 1));
            this.scara.x_mm = Number(x.toFixed(1));
            this.scara.y_mm = Number(y.toFixed(1));
            this.scara.j1_deg = Number(((Math.atan2(y, x + 100) + al) * RAD_TO_DEG).toFixed(2));
            this.scara.j2_deg = Number(((Math.atan2(y, x - 100) - ar) * RAD_TO_DEG).toFixed(2));
            this.scara.folded_safe = 0;
            this.scara.guard_hit = 0;
            this.scara.last_res = 0;
            this.scara.fsm = 2;
            emitScaraOk(`scara xy (${x.toFixed(1)}, ${y.toFixed(1)})`);
            break;
          }
          case 'fold':
            if (!this.scara.en_l || !this.scara.en_r) {
              emitScaraErr('axis_not_enabled', 2);
              break;
            }
            // 同步模拟固件折展安全联锁：储物盘归 0° 避让 + Z 抬巡航位 + 逻辑态松爪
            this.scara.tray_deg = 0;
            this.scara.z_mm = 90;
            this.scara.gripper_open = true;
            this.scara.x_mm = 0;
            this.scara.y_mm = 89.6;
            this.scara.j1_deg = 270.0;
            this.scara.j2_deg = -90.0;
            this.scara.folded_safe = 1;
            this.scara.guard_hit = 0;
            this.scara.last_res = 0;
            this.scara.fsm = 2;
            emitScaraOk('scara folded safe (interlocked)');
            break;
          case 'unfold':
            if (!this.scara.en_l || !this.scara.en_r) {
              emitScaraErr('axis_not_enabled', 2);
              break;
            }
            this.scara.tray_deg = 0;
            this.scara.z_mm = 90;
            this.scara.gripper_open = true;
            this.scara.x_mm = 0;
            this.scara.y_mm = 200.0;
            this.scara.j1_deg = 148.1;
            this.scara.j2_deg = 31.9;
            this.scara.folded_safe = 0;
            this.scara.guard_hit = 0;
            this.scara.last_res = 0;
            this.scara.fsm = 2;
            emitScaraOk('scara unfolded (interlocked)');
            break;
          case 'save_zero': {
            if (Number(d.confirm) !== 1 || (hitL && this.scara.en_l) || (hitR && this.scara.en_r)) {
              emitScaraErr('save_zero_requires_disabled_and_confirm', 4);
              break;
            }
            if (hitL) this.scara.zoff_l = 0;
            if (hitR) this.scara.zoff_r = 0;
            this.scara.homed = true;
            this.scara.last_res = 0;
            emitScaraOk(`scara zero saved (${axis})`);
            break;
          }
          case 'set_zoff':
            if (Number.isFinite(Number(d.l_deg))) this.scara.zoff_l = Number(Number(d.l_deg).toFixed(2));
            if (Number.isFinite(Number(d.r_deg))) this.scara.zoff_r = Number(Number(d.r_deg).toFixed(2));
            this.scara.last_res = 0;
            emitScaraOk('scara zoff updated');
            break;
          case 'set_pid':
            if (Number.isFinite(Number(d.kp))) this.scara.kp = clamp(Number(d.kp), 0, 80);
            if (Number.isFinite(Number(d.kd))) this.scara.kd = clamp(Number(d.kd), 0, 4.5);
            if (Number.isFinite(Number(d.ki))) this.scara.ki = clamp(Number(d.ki), 0, 5);
            this.scara.last_res = 0;
            emitScaraOk(`scara pid updated (${this.scara.kp}/${this.scara.kd}/${this.scara.ki})`);
            break;
          case 'run_action': {
            if (!this.scara.en_l || !this.scara.en_r) {
              emitScaraErr('axis_not_enabled', 2);
              break;
            }
            const aid = Math.trunc(Number(d.action_id ?? 0));
            if (aid < 0 || aid > 3) {
              emitScaraErr('invalid_action_id', 5);
              break;
            }
            this.scara.action_id = aid;
            this.scara.action_eta_s = 1.6;
            this.scara.fsm = 3;
            this.scara.busy = false;
            this.scara.last_res = 0;
            if (aid === 0) {
              this.scara.tray_deg = 90;
              this.picked += 1;
            } else {
              this.scara.tray_deg = 180;
              this.placed += 1;
            }
            emitScaraOk(`scara run_action ${aid}`);
            break;
          }
          case 'tray': {
            if (d.slot !== undefined) {
              const slot = Math.max(0, Math.min(3, Math.trunc(Number(d.slot))));
              this.scara.tray_deg = slot * 90;
            } else if (Number.isFinite(Number(d.deg))) {
              this.scara.tray_deg = Number(clamp(Number(d.deg), 0, 270).toFixed(1));
            }
            this.scara.last_res = 0;
            emitScaraOk(`scara tray ${this.scara.tray_deg}deg`);
            break;
          }
          case 'lift': {
            const zHint = d.z_mm !== undefined && Number.isFinite(Number(d.z_mm)) ? Number(d.z_mm) : -1;
            let deg = 15.0;
            if (d.deg !== undefined && Number.isFinite(Number(d.deg))) {
              deg = clamp(Number(d.deg), 0, 180);
            } else if (zHint >= 0) {
              const zc = clamp(zHint, 0, 90);
              deg = 15.0 + (90.0 - zc) * (105.0 / 90.0);
            }
            let nextZ = 90.0;
            if (zHint >= 0) {
              nextZ = clamp(zHint, 0, 95);
            } else if (deg <= 25.0) {
              nextZ = 90.0;
            } else if (deg >= 45.0 && deg < 60.0) {
              nextZ = 40.0;
            } else if (deg >= 60.0 && deg < 75.0) {
              nextZ = 30.0;
            } else if (deg >= 75.0 && deg <= 100.0) {
              nextZ = 70.0;
            } else if (deg > 100.0) {
              nextZ = 0.0;
            } else {
              nextZ = clamp(90.0 - (deg - 15.0) * (90.0 / 105.0), 0, 95);
            }
            this.scara.z_mm = Number(nextZ.toFixed(1));
            this.scara.last_res = 0;
            emitScaraOk('scara_lift_moved');
            break;
          }
          case 'grip': {
            let open = true;
            if (typeof d.open === 'boolean') {
              open = d.open;
            } else if (Number.isFinite(Number(d.open))) {
              open = Number(d.open) !== 0;
            }
            this.scara.gripper_open = open;
            this.scara.last_res = 0;
            emitScaraOk('scara_grip_moved');
            break;
          }
          default:
            emitScaraErr(`unknown scara_ctrl action: ${action}`, 5);
            break;
        }
        break;
      }

      // ===== Phase 3/4 草案指令响应 =====
      case 'SCARA_MOVE': {
        if (Number.isFinite(Number(d.x_mm))) this.scara.x_mm = Number(d.x_mm);
        if (Number.isFinite(Number(d.y_mm))) this.scara.y_mm = Number(d.y_mm);
        if (Number.isFinite(Number(d.z_mm))) this.scara.z_mm = Number(d.z_mm);
        if (Number.isFinite(Number(d.j1_deg))) this.scara.j1_deg = Number(d.j1_deg);
        if (Number.isFinite(Number(d.j2_deg))) this.scara.j2_deg = Number(d.j2_deg);
        this.scara.busy = false;
        this.emitAck(seq, true, 'scara move ok', { cmd: 'SCARA_MOVE' });
        this.emitFrame('SCARA_STATE', { ...this.scara }, seq);
        break;
      }

      case 'SCARA_ACTION': {
        const cmd = String(d.cmd ?? '').toUpperCase();
        if (cmd === 'HOME') {
          this.scara.x_mm = 0;
          this.scara.y_mm = 160;
          this.scara.z_mm = 100;
          this.scara.j1_deg = 0;
          this.scara.j2_deg = 0;
          this.scara.homed = true;
        } else if (cmd === 'GRIP_OPEN') {
          this.scara.gripper_open = true;
        } else if (cmd === 'GRIP_CLOSE') {
          this.scara.gripper_open = false;
        } else if (cmd === 'PICK_TEST') {
          this.scara.gripper_open = false;
          this.picked += 1;
        } else if (cmd === 'PLACE_TEST') {
          this.scara.gripper_open = true;
          this.placed += 1;
        }
        this.emitAck(seq, true, `scara action ${cmd || 'NOP'} ok`, { cmd: 'SCARA_ACTION' });
        this.emitFrame('SCARA_STATE', { ...this.scara }, seq);
        break;
      }

      case 'FSM_CMD': {
        const cmd = String(d.cmd ?? '').toUpperCase();
        if (cmd === 'PAUSE') {
          this.fsm.state = 'PAUSED';
          this.fsm.blocked_by = 'MANUAL_PAUSE';
        } else if (cmd === 'SIM_BLOCK') {
          this.fsm.state = 'VISION_ALIGN';
          this.fsm.sub_step = '等待转盘视觉锁定';
          this.fsm.blocked_by = 'WAIT_ARM_OFFSET';
          this.fsm.elapsed_ms = 1850;
        } else if (cmd === 'RESUME' || cmd === 'RECOVER') {
          this.matchPhase = 1;
          this.fsm.state = 'READY';
          this.fsm.blocked_by = '';
          this.fsm.error_msg = '';
        } else if (cmd === 'SKIP_STEP') {
          this.fsm.step_idx += 1;
          this.fsm.sub_step = `已跳过至段 ${this.fsm.step_idx + 1}`;
        }
        this.emitAck(seq, true, `fsm ${cmd} ok`, { cmd: 'FSM_CMD' });
        this.emitFrame('FSM_STATE', { ...this.fsm }, seq);
        break;
      }

      case 'MANUAL_VEL': {
        if (this.activeMotion || this.matchPhase === 2 || this.isRcOverride()) {
          this.emitAck(seq, false, 'manual_vel_blocked', { cmd: 'MANUAL_VEL' });
          break;
        }
        const vx = Math.max(-1.0, Math.min(1.0, Number(d.vx) || 0));
        const vy = Math.max(-0.68, Math.min(0.68, Number(d.vy) || 0));
        const wz = Math.max(-2.4, Math.min(2.4, Number(d.wz) || 0));
        const frame = d.frame === 'field' ? 'field' : 'body';
        const ttlMs = Math.max(100, Math.min(1500, Math.round(Number(d.ttl_ms) || 300)));
        this.manualVel = {
          vx,
          vy,
          wz,
          frame,
          expiresAtMs: Math.abs(vx) < 1e-4 && Math.abs(vy) < 1e-4 && Math.abs(wz) < 1e-4 ? 0 : Date.now() + ttlMs,
        };
        if (d.ack === 1 || d.ack === true) {
          this.emitAck(seq, true, 'manual_vel ok', { cmd: 'MANUAL_VEL' });
        }
        break;
      }

      case 'REQ_RC': {
        this.rcState.frames += 1;
        this.emitFrame(
          'RC_STATE',
          {
            ...this.rcState,
            ch: [...this.rcState.ch],
          },
          seq
        );
        break;
      }

      case 'REQ_DIAG': {
        this.diagPhase = (this.diagPhase || 0) + 1;
        const wave = Math.sin(this.diagPhase * 0.45);
        const wave2 = Math.cos(this.diagPhase * 0.35);
        const baseVol = this.faults.lowBattery ? 20.8 : this.busVoltage;
        const moving = Boolean(this.activeMotion);
        const vol = baseVol - (moving ? 0.25 : 0) + wave * 0.06;
        const imuTemp = this.faults.overTemp ? 78.4 + wave * 0.5 : 36.2 + wave * 0.4;
        const armTemp = this.faults.overTemp ? 74.1 + wave2 * 0.6 : 32.8 + wave2 * 0.3;
        const baseRpm = moving ? 115 : 0;
        const wheelRpm = moving
          ? [
              Math.round(baseRpm + wave * 8),
              Math.round(-baseRpm + wave2 * 7),
              Math.round(baseRpm - wave2 * 6),
              Math.round(-baseRpm - wave * 7),
            ]
          : [0, 0, 0, 0];
        const baseCurr = moving ? 620 : 120;
        const wheelCurrMa = [
          Math.round((this.faults.stallWheel ? 3150 : baseCurr) + wave * 25),
          Math.round(baseCurr + wave2 * 22),
          Math.round(baseCurr - wave2 * 18),
          Math.round(baseCurr - wave * 20),
        ];
        let faultFlags = 0;
        if (this.faults.lowBattery) faultFlags |= 1 << 0;
        if (this.faults.overTemp) faultFlags |= 1 << 1;
        if (this.faults.stallWheel) faultFlags |= 1 << 2;

        this.emitFrame(
          'HW_DIAG',
          {
            batt_v: Number(vol.toFixed(2)),
            imu_temp_c: Number(imuTemp.toFixed(1)),
            hwt_ok: true,
            wheel_rpm: wheelRpm,
            wheel_curr_ma: wheelCurrMa,
            arm_temp_c: Number(armTemp.toFixed(1)),
            fault_flags: faultFlags,
          },
          seq
        );
        break;
      }

      default:
        this.emitAck(seq, true, `mock ignored unknown type: ${type}`);
        break;
    }
  }
}
