import { afterEach, describe, expect, it } from 'vitest';
import { SerialBridge } from '../server/serialBridge.mjs';
import { QrSerialBridge } from '../server/qrBridge.mjs';
import { MOCK_H7_PORT_PATH } from '../server/mockH7Device.mjs';
import {
  parseBlackboxData,
  parseIncomingProtocolLine,
  parseLidarCalibData,
  parseLidarScanData,
  parseRcStateData,
} from '../src/core/protocolSchema';
import { evaluateLidarReplanSafety, mapCyqmScanToField } from '../src/core/cyqmLidar';
import { createBuiltinRouteGroups } from '../src/core/routeGroupBuilder';
import { H7SerialClient } from '../src/core/serialProtocol';

describe('SerialBridge + MOCK://STM32H7 + QrSerialBridge 全链路协议集成测试', () => {
  const bridges: SerialBridge[] = [];

  async function createFastMockBridge() {
    const bridge = new SerialBridge();
    // 测试里关闭后台定时器，用同步 tick 精确毫秒级驱动，避免测试抖动
    bridge.mockOptions = { telemetryIntervalMs: 0, speedScale: 2.0 };
    bridges.push(bridge);
    await bridge.openPort(MOCK_H7_PORT_PATH, { baudRate: 921600 });
    return bridge;
  }

  afterEach(async () => {
    while (bridges.length > 0) {
      const b = bridges.pop()!;
      await b.closePort('测试清理');
    }
  });

  it('listPorts 始终暴露内置 MOCK://STM32H7，打开后自动上报首帧 TELEMETRY', async () => {
    const bridge = await createFastMockBridge();
    const ports = await bridge.listPorts();
    expect(ports.some((p: { path: string }) => p.path === MOCK_H7_PORT_PATH)).toBe(true);

    const rx = bridge.getRxSince(0);
    expect(rx.open).toBe(true);
    expect(rx.port).toBe(MOCK_H7_PORT_PATH);
    expect(rx.telemetry?.data?.odom_x).toBeCloseTo(2.25, 2);
  });

  it('完整运动链路：START -> SET_PATH -> ARRIVED -> REQ_BLACKBOX -> EMERGENCY_STOP -> RESET', async () => {
    const bridge = await createFastMockBridge();
    const frames: Array<{ type: string; seq: number; data: Record<string, any> }> = [];
    bridge.onRxLine((line: string) => {
      const parsed = parseIncomingProtocolLine(line);
      if (parsed.ok && parsed.frame) frames.push(parsed.frame);
    });

    await bridge.sendJsonFrame('START', { parking: 1, route_idx: 0 });
    expect(frames.some((f) => f.type === 'ACK' && f.data.status === 0)).toBe(true);

    await bridge.sendJsonFrame('SET_PATH', {
      waypoints: [
        { x: 2.0, y: 0.15 },
        { x: 1.2, y: 0.25, theta: Math.PI },
      ],
      corner_radius: 0.16,
      max_speed: 0.88,
      step_index: 0,
      step_name: '测试段 1',
    });

    // 驱动虚拟底盘运动直到发出 ARRIVED
    for (let i = 0; i < 30; i++) {
      bridge.mockDevice.tick(0.1);
      if (frames.some((f) => f.type === 'ARRIVED')) break;
    }

    const arrived = frames.find((f) => f.type === 'ARRIVED');
    expect(arrived).toBeDefined();
    expect(arrived!.data.x).toBeCloseTo(1.2, 2);
    expect(arrived!.data.y).toBeCloseTo(0.25, 2);

    // 拉取黑匣子并交由前端 schema 解析
    await bridge.sendJsonFrame('REQ_BLACKBOX', {});
    const bbFrame = frames.find((f) => f.type === 'BLACKBOX');
    expect(bbFrame).toBeDefined();
    const report = parseBlackboxData(bbFrame!.data);
    expect(report.valid).toBe(true);
    expect(report.segs).toHaveLength(1);

    // 急停与复位
    await bridge.sendJsonFrame('EMERGENCY_STOP', {}, true);
    expect(bridge.getMockState().matchPhase).toBe(3);

    await bridge.sendJsonFrame('RESET', {});
    expect(bridge.getMockState().matchPhase).toBe(1);
  });

  it('W25Q64 Flash 固化事务：ROUTE_BEGIN -> ROUTE_SEG -> ROUTE_COMMIT / ROUTE_CLEAR', async () => {
    const bridge = await createFastMockBridge();
    const acks: Array<Record<string, any>> = [];
    bridge.onRxLine((line: string) => {
      const p = parseIncomingProtocolLine(line);
      if (p.ok && p.frame?.type === 'ACK') acks.push(p.frame.data);
    });

    await bridge.sendJsonFrame('ROUTE_BEGIN', {
      name: 'Test Flash',
      parking: 1,
      start_x: 2.25,
      start_y: 0.15,
      start_yaw: Math.PI,
      seg_count: 1,
    });
    await bridge.sendJsonFrame('ROUTE_SEG', {
      idx: 0,
      radius: 0.16,
      max_vel: 0.88,
      goal_yaw: Math.PI,
      dwell_ms: 800,
      action: 1,
      waypoints: [{ x: 1.2, y: 0.25, theta: Math.PI }],
    });
    await bridge.sendJsonFrame('ROUTE_COMMIT', {});
    expect(bridge.getMockState().hasFlashRoute).toBe(true);
    expect(acks.every((a) => a.status === 0)).toBe(true);

    await bridge.sendJsonFrame('ROUTE_CLEAR', {});
    expect(bridge.getMockState().hasFlashRoute).toBe(false);
  });

  it('QrSerialBridge 直通 H7：推入 2027 合法任务码后自动收到 MOCK ACK 并进入 acked 态', async () => {
    const bridge = await createFastMockBridge();
    const qrBridge = new QrSerialBridge();
    qrBridge.bindH7Bridge(bridge);

    const badScan = qrBridge.pushExternalCode('134+341+256+652', 'test');
    expect(badScan?.valid2027).toBe(false);

    const scan = qrBridge.pushExternalCode('156+123+516+231', 'test');
    expect(scan?.valid2027).toBe(true);

    // 等待事件循环完成 enqueueTx -> MOCK ACK -> handleH7RxLine
    await new Promise((r) => setTimeout(r, 30));
    expect(qrBridge.h7Delivery.state).toBe('acked');
    expect(bridge.getMockState().lastTaskCode?.code).toBe('156+123+516+231');
    qrBridge.clearRetryTimer();
  });

  it('故障注入与 Phase 3/4 草案帧：丢 ACK、欠压、残缺帧不崩溃、SCARA/FSM/DIAG 闭环', async () => {
    const bridge = await createFastMockBridge();
    const rawLines: string[] = [];
    const frames: Array<{ type: string; data: Record<string, any> }> = [];
    bridge.onRxLine((line: string) => {
      rawLines.push(line);
      const p = parseIncomingProtocolLine(line);
      if (p.ok && p.frame) frames.push(p.frame);
    });

    // 1. 欠压 + 残缺帧注入
    bridge.setMockFaults({ lowBattery: true, corruptNextFrame: true });
    bridge.mockDevice.emitTelemetry(); // 被篡改为残缺 JSON
    bridge.mockDevice.emitTelemetry(); // 下一帧正常发低电压遥测
    expect(rawLines.some((l) => l.includes('broken_json'))).toBe(true);
    expect(frames.some((f) => f.type === 'TELEMETRY' && f.data.vol < 21.6)).toBe(true);

    // 2. 丢 ACK 注入
    const ackCountBefore = frames.filter((f) => f.type === 'ACK').length;
    bridge.setMockFaults({ dropAck: true });
    await bridge.sendJsonFrame('HEARTBEAT', {});
    expect(frames.filter((f) => f.type === 'ACK').length).toBe(ackCountBefore);
    bridge.setMockFaults({ dropAck: false });

    // 3. Phase 3/4 草案帧：SCARA_MOVE / SCARA_ACTION / FSM_CMD / REQ_DIAG
    await bridge.sendJsonFrame('SCARA_MOVE', { x_mm: 125, y_mm: 60, z_mm: 75 });
    await bridge.sendJsonFrame('SCARA_ACTION', { cmd: 'GRIP_CLOSE' });
    await bridge.sendJsonFrame('FSM_CMD', { cmd: 'PAUSE' });
    await bridge.sendJsonFrame('REQ_DIAG', {});

    const scaraFrame = [...frames].reverse().find((f) => f.type === 'SCARA_STATE');
    expect(scaraFrame?.data.x_mm).toBe(125);
    expect(scaraFrame?.data.gripper_open).toBe(false);

    const fsmFrame = [...frames].reverse().find((f) => f.type === 'FSM_STATE');
    expect(fsmFrame?.data.state).toBe('PAUSED');

    const diagFrame = [...frames].reverse().find((f) => f.type === 'HW_DIAG');
    expect(diagFrame?.data.batt_v).toBeLessThan(21.6);
    expect(diagFrame?.data.fault_flags).toBe(1);
  });

  it('启停区 CYQM 雷达闭环：START(lidar:1) → LIDAR_STATUS/SCAN → 0碰撞门禁重算 → RAM 极速下发(不擦Flash) → auto_run 起跑 & ok=0 兜底', async () => {
    const bridge = await createFastMockBridge();
    const frames: Array<{ type: string; data: Record<string, any> }> = [];
    bridge.onRxLine((line: string) => {
      const p = parseIncomingProtocolLine(line);
      if (p.ok && p.frame) frames.push(p.frame);
    });

    // 先写入一条原有 Flash 路线，验证 RAM 极速下发绝不覆盖 Flash 槽
    await bridge.sendJsonFrame('ROUTE_BEGIN', { name: 'Flash Baseline', parking: 1, seg_count: 1 });
    await bridge.sendJsonFrame('ROUTE_SEG', { idx: 0, waypoints: [{ x: 1.2, y: 0.25 }] });
    await bridge.sendJsonFrame('ROUTE_COMMIT', {});
    expect(bridge.getMockState().hasFlashRoute).toBe(true);
    expect(bridge.getMockState().flashRouteName).toBe('Flash Baseline');

    // A. 触发带启停区雷达扫障的 START(lidar:1)
    await bridge.sendJsonFrame('START', { parking: 1, route_idx: 0, lidar: 1, servo_ms: 300, timeout_ms: 3500 });
    const statusFrames = frames.filter((f) => f.type === 'LIDAR_STATUS');
    expect(statusFrames.some((f) => f.data.stage === 'extending')).toBe(true);
    expect(statusFrames.some((f) => f.data.stage === 'scanning' && f.data.frame === 14)).toBe(true);

    const scanFrame = [...frames].reverse().find((f) => f.type === 'LIDAR_SCAN');
    expect(scanFrame).toBeTruthy();

    // B. 上位机解析 -> 550/450/400 映射 -> 8 段重算 + SAT 0 碰撞门禁校验
    const payload = parseLidarScanData(scanFrame!.data);
    const mapped = mapCyqmScanToField(payload, 'parking1');
    expect(mapped.blockedEdges).toContain('H-I');
    expect(mapped.blockedEdges).toContain('B-C');

    const baseGroup = createBuiltinRouteGroups()[0];
    const safety = evaluateLidarReplanSafety(baseGroup, mapped, 'parking1');
    expect(safety.isSafeToDispatch).toBe(true);
    expect(safety.unsafeSegmentCount).toBe(0);
    expect(safety.group.segments.length).toBe(8);

    // C. RAM 极速整圈下发（persist:0 + auto_run:1）
    await bridge.sendJsonFrame('ROUTE_BEGIN', {
      name: 'CYQM RAM Avoid',
      parking: 1,
      persist: 0,
      seg_count: safety.group.segments.length,
    });
    for (let i = 0; i < safety.group.segments.length; i++) {
      const seg = safety.group.segments[i];
      await bridge.sendJsonFrame('ROUTE_SEG', {
        idx: i,
        radius: seg.cornerRadiusM,
        max_vel: seg.maxVelMps,
        dwell_ms: seg.dwellMs,
        waypoints: seg.waypoints.slice(1).map((p) => ({ x: p.x, y: p.y })),
      });
    }
    await bridge.sendJsonFrame('ROUTE_COMMIT', { persist: 0, auto_run: 1 });

    const st = bridge.getMockState();
    expect(st.hasRamRoute).toBe(true);
    expect(st.ramRouteName).toBe('CYQM RAM Avoid');
    expect(st.ramSegCount).toBe(8);
    expect(st.flashRouteName).toBe('Flash Baseline'); // Flash 未被擦写
    expect(st.matchPhase).toBe(2); // auto_run=1 自动起跑

    // D. 溢出异常用例：ok=0 时门禁必须拒绝下发并触发兜底
    bridge.setMockFaults({ lidarOverflow: true });
    await bridge.sendJsonFrame('START', { parking: 1, route_idx: 0, lidar: 1 });
    const badScanFrame = [...frames].reverse().find((f) => f.type === 'LIDAR_SCAN');
    const badPayload = parseLidarScanData(badScanFrame!.data);
    expect(badPayload.ok).toBe(0);
    const badSafety = evaluateLidarReplanSafety(baseGroup, mapCyqmScanToField(badPayload, 'parking1'), 'parking1');
    expect(badSafety.isSafeToDispatch).toBe(false);
    expect(badSafety.reason).toContain('ok=0');
  });

  it('赛前维护 LIDAR_CTRL(extend / retract / calibrate / status) 与 LIDAR_CALIB 全流程闭环', async () => {
    const bridge = await createFastMockBridge();
    const frames: Array<{ type: string; data: Record<string, any> }> = [];
    bridge.onRxLine((line: string) => {
      const p = parseIncomingProtocolLine(line);
      if (p.ok && p.frame) frames.push(p.frame);
    });

    await bridge.sendJsonFrame('LIDAR_CTRL', { action: 'extend', servo_ms: 300 });
    let lastCalib = parseLidarCalibData([...frames].reverse().find((f) => f.type === 'LIDAR_CALIB')?.data);
    expect(lastCalib.ok).toBe(true);
    expect(lastCalib.servoExt).toBe(true);
    expect(lastCalib.fw).toBe('1.37');

    await bridge.sendJsonFrame('LIDAR_CTRL', { action: 'retract', servo_ms: 300 });
    lastCalib = parseLidarCalibData([...frames].reverse().find((f) => f.type === 'LIDAR_CALIB')?.data);
    expect(lastCalib.servoExt).toBe(false);

    // 触发 P2 免拔线两点校准：应推送 calibrating 进度且不误发 LIDAR_SCAN，最终保存并返回残差
    const scanCountBefore = frames.filter((f) => f.type === 'LIDAR_SCAN').length;
    await bridge.sendJsonFrame('LIDAR_CTRL', { action: 'calibrate', zone: 2, servo_ms: 300 });
    expect(frames.some((f) => f.type === 'LIDAR_STATUS' && f.data.reason === 'calibrating' && f.data.frame === 14)).toBe(true);
    expect(frames.filter((f) => f.type === 'LIDAR_SCAN').length).toBe(scanCountBefore);

    lastCalib = parseLidarCalibData([...frames].reverse().find((f) => f.type === 'LIDAR_CALIB')?.data);
    expect(lastCalib.ok).toBe(true);
    expect(lastCalib.calibZone).toBe(2);
    expect(lastCalib.z2.valid).toBe(true);
    expect(lastCalib.residualMm).toBe(4);
    expect(lastCalib.servoExt).toBe(false);
    expect(lastCalib.msg).toBe('calibration_saved_ok');

    // 状态查询
    await bridge.sendJsonFrame('LIDAR_CTRL', { action: 'status' });
    lastCalib = parseLidarCalibData([...frames].reverse().find((f) => f.type === 'LIDAR_CALIB')?.data);
    expect(lastCalib.online).toBe(true);
    expect(lastCalib.z1.valid).toBe(true);
    expect(lastCalib.z2.valid).toBe(true);
  });

  it('MANUAL_VEL 手动遥控挪车（积分/TTL自动停/自动跑图拦截）与 REQ_RC -> RC_STATE 10 通道查询闭环', async () => {
    const bridge = await createFastMockBridge();
    const frames: Array<{ type: string; data: Record<string, any> }> = [];
    bridge.onRxLine((line: string) => {
      const p = parseIncomingProtocolLine(line);
      if (p.ok && p.frame) frames.push(p.frame);
    });

    // 1. REQ_RC 返回完整 10 通道快照
    await bridge.sendJsonFrame('REQ_RC', {});
    const rcFrame = [...frames].reverse().find((f) => f.type === 'RC_STATE');
    expect(rcFrame).toBeDefined();
    const rc = parseRcStateData(rcFrame!.data);
    expect(rc.ch).toHaveLength(10);
    expect(rc.frames).toBeGreaterThanOrEqual(1);

    // 2. MANUAL_VEL 在场地无头系下向顶墙 (+vy) 推进并积分更新里程计
    const startX = bridge.mockDevice.pose.x;
    const startY = bridge.mockDevice.pose.y;
    const ackBefore = frames.filter((f) => f.type === 'ACK').length;
    await bridge.sendJsonFrame('MANUAL_VEL', { vx: -0.5, vy: 0.4, wz: 0, frame: 'field', ttl_ms: 200 });
    expect(frames.filter((f) => f.type === 'ACK').length).toBe(ackBefore); // 默认静默不回 ACK

    bridge.mockDevice.tick(0.1);
    expect(bridge.mockDevice.pose.x).toBeLessThan(startX);
    expect(bridge.mockDevice.pose.y).toBeGreaterThan(startY);

    // 3. TTL 超时后自动刹停归零
    await new Promise((r) => setTimeout(r, 230));
    const settledX = bridge.mockDevice.pose.x;
    const settledY = bridge.mockDevice.pose.y;
    bridge.mockDevice.tick(0.1);
    expect(bridge.mockDevice.pose.x).toBeCloseTo(settledX, 4);
    expect(bridge.mockDevice.pose.y).toBeCloseTo(settledY, 4);

    // 4. 自动跑图态下发 MANUAL_VEL 必须回 manual_vel_blocked
    await bridge.sendJsonFrame('START', { parking: 1, route_idx: 0 });
    await bridge.sendJsonFrame('MANUAL_VEL', { vx: 0.35, vy: 0, wz: 0, frame: 'body', ttl_ms: 300 });
    const blockedAck = [...frames].reverse().find((f) => f.type === 'ACK' && f.data.msg === 'manual_vel_blocked');
    expect(blockedAck).toBeDefined();
    expect(blockedAck!.data.status).toBe(1);
  });

  it('航模遥控器最高控制权：RC_MANUAL / RC_ESTOP 拦截发车/路径/伸出雷达/MANUAL_VEL，放行收回与查询；RC_ESTOP 在线拒 RESET、离线允许解锁', async () => {
    const bridge = await createFastMockBridge();
    const frames: Array<{ type: string; data: Record<string, any> }> = [];
    bridge.onRxLine((line: string) => {
      const p = parseIncomingProtocolLine(line);
      if (p.ok && p.frame) frames.push(p.frame);
    });

    // 进入 RC_MANUAL 在线接管态
    bridge.mockDevice.rcState.online = 1;
    bridge.mockDevice.rcState.mode = 'RC_MANUAL';
    bridge.mockDevice.emitTelemetry();
    const lastTel = [...frames].reverse().find((f) => f.type === 'TELEMETRY');
    expect(lastTel?.data.rc_online).toBe(1);
    expect(lastTel?.data.rc_mode).toBe('RC_MANUAL');

    // 拦截 START / SET_PATH / SET_TARGET / LIDAR_CTRL(extend/calibrate) / MANUAL_VEL
    await bridge.sendJsonFrame('START', { parking: 1, route_idx: 0 });
    expect([...frames].reverse().find((f) => f.type === 'ACK')?.data.msg).toBe('rc_override_active');

    await bridge.sendJsonFrame('SET_PATH', { waypoints: [{ x: 1.2, y: 0.25 }] });
    expect([...frames].reverse().find((f) => f.type === 'ACK')?.data.msg).toBe('rc_override_active');

    await bridge.sendJsonFrame('SET_TARGET', { x: 1.2, y: 0.25 });
    expect([...frames].reverse().find((f) => f.type === 'ACK')?.data.msg).toBe('rc_override_active');

    await bridge.sendJsonFrame('LIDAR_CTRL', { action: 'extend' });
    expect([...frames].reverse().find((f) => f.type === 'ACK')?.data.msg).toBe('rc_override_active');

    await bridge.sendJsonFrame('LIDAR_CTRL', { action: 'calibrate', zone: 1 });
    expect([...frames].reverse().find((f) => f.type === 'ACK')?.data.msg).toBe('rc_override_active');

    await bridge.sendJsonFrame('MANUAL_VEL', { vx: 0.35, vy: 0, wz: 0, frame: 'body' });
    expect([...frames].reverse().find((f) => f.type === 'ACK')?.data.msg).toBe('manual_vel_blocked');

    // 放行安全收回、REQ_RC 与 Flash 固化
    await bridge.sendJsonFrame('LIDAR_CTRL', { action: 'retract' });
    expect([...frames].reverse().find((f) => f.type === 'ACK')?.data.status).toBe(0);

    await bridge.sendJsonFrame('REQ_RC', {});
    const rcFrame = [...frames].reverse().find((f) => f.type === 'RC_STATE')?.data;
    expect(rcFrame?.mode).toBe('RC_MANUAL');
    expect(rcFrame?.ch?.slice(0, 4)).toEqual([992, 992, 992, 992]);

    await bridge.sendJsonFrame('ROUTE_BEGIN', { name: 'Flash During RC', parking: 1, persist: 1, seg_count: 1 });
    await bridge.sendJsonFrame('ROUTE_SEG', { idx: 0, waypoints: [{ x: 1.2, y: 0.25 }] });
    await bridge.sendJsonFrame('ROUTE_COMMIT', { persist: 1 });
    expect(bridge.getMockState().hasFlashRoute).toBe(true);

    // 切为 RC_ESTOP：在线时拒绝 RESET，离线时允许 RESET 解锁回 AUTO
    bridge.mockDevice.rcState.mode = 'RC_ESTOP';
    await bridge.sendJsonFrame('RESET', {});
    expect([...frames].reverse().find((f) => f.type === 'ACK')?.data.msg).toBe('rc_estop_active');

    bridge.mockDevice.rcState.online = 0;
    await bridge.sendJsonFrame('RESET', {});
    expect([...frames].reverse().find((f) => f.type === 'ACK')?.data.status).toBe(0);
    expect(bridge.mockDevice.rcState.mode).toBe('AUTO');
  });

  it('H7SerialClient 过滤 10Hz TELEMETRY 日志但保留帧回调与事件帧日志', () => {
    const client = new H7SerialClient();
    const receivedFrames: string[] = [];
    const loggedTypes: string[] = [];

    client.onFrame((frame) => receivedFrames.push(frame.type));
    client.onLog((entry) => loggedTypes.push(entry.frameType ?? ''));

    const handleIncomingLine = (client as any).handleIncomingLine.bind(client);
    handleIncomingLine('{"ver":"1.0.0","type":"TELEMETRY","seq":0,"ts":1000,"data":{"vol":24.1,"match_phase":1,"picked":0,"placed":0,"odom_x":2.25,"odom_y":0.15,"yaw":180.0}}');
    handleIncomingLine('{"ver":"1.0.0","type":"ACK","seq":1,"ts":1005,"data":{"cmd":"START","status":0,"msg":"ok"}}');

    expect(receivedFrames).toEqual(['TELEMETRY', 'ACK']);
    expect(loggedTypes).toEqual(['ACK']);
  });

  it('SCARA_CTRL 全链路闭环：使能/点动/XY预检/写零强校验/PID/储物盘/动作组、RC拦截、急停卸力与5Hz日志过滤', async () => {
    const bridge = await createFastMockBridge();
    const frames: Array<{ type: string; data: Record<string, any> }> = [];
    bridge.onRxLine((line: string) => {
      const p = parseIncomingProtocolLine(line);
      if (p.ok && p.frame) frames.push(p.frame);
    });

    // 1) 查态 + 写零强校验（使能态拒绝 save_zero）
    await bridge.sendJsonFrame('SCARA_CTRL', { action: 'status' });
    expect([...frames].reverse().find((f) => f.type === 'SCARA_STATE')?.data.fsm).toBe(2);

    await bridge.sendJsonFrame('SCARA_CTRL', { action: 'save_zero', axis: 'B', confirm: 1 });
    expect([...frames].reverse().find((f) => f.type === 'ACK')?.data.status).toBe(1);
    expect([...frames].reverse().find((f) => f.type === 'SCARA_STATE')?.data.last_res).toBe(4);

    // 2) 卸力后写零通过，再使能
    await bridge.sendJsonFrame('SCARA_CTRL', { action: 'disable', axis: 'B' });
    expect([...frames].reverse().find((f) => f.type === 'SCARA_STATE')?.data.en_l).toBe(0);
    await bridge.sendJsonFrame('SCARA_CTRL', { action: 'save_zero', axis: 'B', confirm: 1 });
    expect([...frames].reverse().find((f) => f.type === 'ACK')?.data.status).toBe(0);

    await bridge.sendJsonFrame('SCARA_CTRL', { action: 'enable', axis: 'B' });
    await bridge.sendJsonFrame('SCARA_CTRL', { action: 'jog', axis: 'L', deg: 10, dur_s: 0.6 });
    expect([...frames].reverse().find((f) => f.type === 'SCARA_STATE')?.data.j1_deg).toBeCloseTo(100, 1);

    // 3) XY 合法与超界拦截 + 折叠/展臂 + PID + 储物盘 + 板载动作
    await bridge.sendJsonFrame('SCARA_CTRL', { action: 'xy', x_mm: 0, y_mm: 245, dur_s: 0 });
    expect([...frames].reverse().find((f) => f.type === 'ACK')?.data.status).toBe(0);
    await bridge.sendJsonFrame('SCARA_CTRL', { action: 'xy', x_mm: 0, y_mm: 520, dur_s: 0 });
    expect([...frames].reverse().find((f) => f.type === 'SCARA_STATE')?.data.last_res).toBe(5);
    expect([...frames].reverse().find((f) => f.type === 'SCARA_STATE')?.data.guard_hit).toBe(1);

    await bridge.sendJsonFrame('SCARA_CTRL', { action: 'fold' });
    expect([...frames].reverse().find((f) => f.type === 'SCARA_STATE')?.data.folded_safe).toBe(1);
    await bridge.sendJsonFrame('SCARA_CTRL', { action: 'unfold' });
    expect([...frames].reverse().find((f) => f.type === 'SCARA_STATE')?.data.folded_safe).toBe(0);

    await bridge.sendJsonFrame('SCARA_CTRL', { action: 'set_pid', kp: 18, kd: 1.2, ki: 0.9 });
    expect([...frames].reverse().find((f) => f.type === 'SCARA_STATE')?.data.kp).toBeCloseTo(18, 1);

    await bridge.sendJsonFrame('SCARA_CTRL', { action: 'tray', slot: 2, move_ms: 220 });
    expect([...frames].reverse().find((f) => f.type === 'SCARA_STATE')?.data.tray_deg).toBe(180);

    await bridge.sendJsonFrame('SCARA_CTRL', { action: 'lift', deg: 55, z_mm: 40, move_ms: 220 });
    expect([...frames].reverse().find((f) => f.type === 'SCARA_STATE')?.data.z_mm).toBeCloseTo(40, 1);
    await bridge.sendJsonFrame('SCARA_CTRL', { action: 'lift', deg: 120, move_ms: 220 });
    expect([...frames].reverse().find((f) => f.type === 'SCARA_STATE')?.data.z_mm).toBeCloseTo(0, 1);
    await bridge.sendJsonFrame('SCARA_CTRL', { action: 'grip', open: false, deg: 115, move_ms: 160 });
    expect([...frames].reverse().find((f) => f.type === 'SCARA_STATE')?.data.gripper_open).toBe(false);
    await bridge.sendJsonFrame('SCARA_CTRL', { action: 'grip', open: 1, move_ms: 160 });
    expect([...frames].reverse().find((f) => f.type === 'SCARA_STATE')?.data.gripper_open).toBe(true);

    await bridge.sendJsonFrame('SCARA_CTRL', { action: 'run_action', action_id: 0 });
    expect([...frames].reverse().find((f) => f.type === 'SCARA_STATE')?.data.action_id).toBe(0);

    // 4) RC_MANUAL 拦截运动指令（含 lift/grip）但放行 status / disable / stop
    bridge.mockDevice.rcState.online = 1;
    bridge.mockDevice.rcState.mode = 'RC_MANUAL';
    await bridge.sendJsonFrame('SCARA_CTRL', { action: 'xy', x_mm: 0, y_mm: 245 });
    expect([...frames].reverse().find((f) => f.type === 'ACK')?.data.msg).toBe('rc_override_active');
    await bridge.sendJsonFrame('SCARA_CTRL', { action: 'lift', deg: 15, z_mm: 90 });
    expect([...frames].reverse().find((f) => f.type === 'ACK')?.data.msg).toBe('rc_override_active');
    await bridge.sendJsonFrame('SCARA_CTRL', { action: 'grip', open: false });
    expect([...frames].reverse().find((f) => f.type === 'ACK')?.data.msg).toBe('rc_override_active');
    await bridge.sendJsonFrame('SCARA_CTRL', { action: 'status' });
    expect([...frames].reverse().find((f) => f.type === 'ACK')?.data.status).toBe(0);
    await bridge.sendJsonFrame('SCARA_CTRL', { action: 'stop' });
    expect([...frames].reverse().find((f) => f.type === 'ACK')?.data.status).toBe(0);

    // 5) EMERGENCY_STOP 双达妙即时卸力且 FSM_STATE.blocked_by 为空（避免误触发 WS-04 >=1.5s 阻塞黄标）
    await bridge.sendJsonFrame('SCARA_CTRL', { action: 'enable', axis: 'B' }); // 仍在 RC 拦截
    bridge.mockDevice.rcState.mode = 'AUTO';
    await bridge.sendJsonFrame('SCARA_CTRL', { action: 'enable', axis: 'B' });
    await bridge.sendJsonFrame('EMERGENCY_STOP', {}, true);
    const estopScara = [...frames].reverse().find((f) => f.type === 'SCARA_STATE')?.data;
    const estopFsm = [...frames].reverse().find((f) => f.type === 'FSM_STATE')?.data;
    expect(estopScara?.en_l).toBe(0);
    expect(estopScara?.en_r).toBe(0);
    expect(estopScara?.fsm).toBe(1);
    expect(bridge.getMockState().matchPhase).toBe(3);
    expect(estopFsm?.state).toBe('FAULT');
    expect(estopFsm?.blocked_by).toBe('');

    // 5b) RESET 默认全清任务码/计数，keep_task:1 保留任务码并支持对齐 P2 起点
    await bridge.sendJsonFrame('TASK_CODE', { code: '156+123+516+231' });
    expect(bridge.getMockState().lastTaskCode?.code).toBe('156+123+516+231');
    await bridge.sendJsonFrame('RESET', { parking: 2, keep_task: 1 });
    expect(bridge.getMockState().lastTaskCode?.code).toBe('156+123+516+231');
    expect(bridge.getMockState().pose.x).toBeCloseTo(0.15, 2);
    expect(bridge.getMockState().pose.y).toBeCloseTo(0.15, 2);
    expect(bridge.getMockState().picked).toBe(0);
    expect(bridge.getMockState().placed).toBe(0);
    expect(bridge.getMockState().matchPhase).toBe(1);
    await bridge.sendJsonFrame('RESET', {});
    expect(bridge.getMockState().lastTaskCode).toBeNull();

    // 6) H7SerialClient 过滤 5Hz SCARA_STATE 日志但保留帧回调
    const client = new H7SerialClient();
    const receivedTypes: string[] = [];
    const loggedTypes: string[] = [];
    client.onFrame((f) => receivedTypes.push(f.type));
    client.onLog((e) => loggedTypes.push(e.frameType ?? ''));
    const handleIncomingLine = (client as any).handleIncomingLine.bind(client);
    handleIncomingLine('{"ver":"1.0.0","type":"SCARA_STATE","seq":0,"ts":123,"data":{"j1_deg":90,"j2_deg":90}}');
    handleIncomingLine('{"ver":"1.0.0","type":"ACK","seq":1,"ts":124,"data":{"status":0,"msg":"ok"}}');
    expect(receivedTypes).toEqual(['SCARA_STATE', 'ACK']);
    expect(loggedTypes).toEqual(['ACK']);
  });
});
