import React, { useMemo, useState } from 'react';
import {
  Cpu,
  Eye,
  OctagonAlert,
  Plug,
  Radar,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Unplug,
  Usb,
  Users,
  Wifi,
  Zap,
} from 'lucide-react';
import { isElectronDesktop } from '../../../types';
import { discoverLanDevices } from '../../../core/visionClient';
import { useAppToast } from '../../../contexts/AppToastContext';
import { useComm } from '../../../contexts/CommContext';
import ConSelect, { ConSelectOption } from '../../ui/ConSelect';

/**
 * 01 · STM32H7 通信链路与离线/远程双模虚拟下位机 (MOCK) 卡片
 * 直接消费 CommContext，零 props 透传
 */
export const SerialConnectionCard: React.FC = () => {
  const { serial } = useComm();
  const { pushToast } = useAppToast();
  const isDesktop = isElectronDesktop();
  const [desktopRemoteMode, setDesktopRemoteMode] = useState(false);
  const [discoveringPi, setDiscoveringPi] = useState(false);

  const localDesktopBridgeUrl = useMemo(() => {
    if (typeof window === 'undefined') return 'ws://localhost:8899/ws/serial';
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws/serial`;
  }, []);

  const {
    isSupported,
    isConnected,
    isMockSession,
    mockFaults,
    updateMockFaults,
    resetMockDevice,
    connectLocalMock,
    transportMode,
    setTransportMode,
    bridgeUrl,
    setBridgeUrl,
    bridgePorts,
    selectedBridgePort,
    setSelectedBridgePort,
    bridgeMeta,
    bridgeLoading,
    refreshBridgePorts,
    isController,
    isReadonlyObserver,
    claimControl,
    releaseControl,
    serialConfig,
    setSerialConfig,
    connect,
    disconnect,
    emergencyStop,
    mcuAutoConnectOnBoot,
    setMcuAutoConnectOnBoot,
    stopMcuReconnect,
  } = serial;

  const canConnect =
    !isConnected &&
    (transportMode === 'local-mock'
      ? true
      : transportMode === 'ws-bridge'
        ? Boolean(selectedBridgePort || bridgeMeta.remoteOpen)
        : isSupported);

  return (
    <div className="wb-card hud-corners p-3 space-y-2.5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <span className="ef-tag">01</span>
          <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
            STM32H7 通信链路
          </span>
        </div>
        <span className={`wb-badge ${isConnected ? (isMockSession ? 'wb-badge-cyan' : 'wb-badge-success') : ''}`}>
          <span
            className={`inline-block w-1.5 h-1.5 rounded-full ${isConnected ? 'hud-pulse-dot' : ''}`}
            style={{
              backgroundColor: isConnected
                ? isMockSession
                  ? 'var(--cyan)'
                  : 'var(--success)'
                : 'var(--text-muted)',
            }}
          />
          {isConnected
            ? transportMode === 'local-mock'
              ? '离线虚拟车'
              : isMockSession
                ? '后端 MOCK'
                : transportMode === 'ws-bridge'
                  ? 'WS 桥接在线'
                  : 'USB 在线'
            : '未连接'}
        </span>
      </div>

      {/* 多端协同双态锁条（电控主控调试 vs 视觉只读围观 · 任何端永远可拍 E-STOP 与调 :8080 视觉） */}
      {isConnected && transportMode === 'ws-bridge' && (
        <div
          className="px-2 py-1.5 border-2 flex items-center justify-between gap-2 text-[10.5px]"
          style={{
            backgroundColor: isReadonlyObserver ? 'var(--bg-elevated)' : 'var(--color-ink)',
            borderColor: 'var(--border-strong)',
            color: isReadonlyObserver ? 'var(--text-primary)' : 'var(--color-aged-paper)',
          }}
        >
          <div className="min-w-0 flex items-center gap-1.5">
            {isReadonlyObserver ? (
              <Eye className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--color-poster-red)' }} />
            ) : (
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--color-gold)' }} />
            )}
            <div className="min-w-0 leading-tight">
              <div className="font-black truncate">
                {isReadonlyObserver
                  ? `只读围观 · 主控: ${bridgeMeta.controllerLabel || '他端'}`
                  : `主控调试中 · ${bridgeMeta.clients} 端在线`}
              </div>
              <div
                className="text-[9.5px] truncate"
                style={{ color: isReadonlyObserver ? 'var(--text-muted)' : 'var(--color-gold)' }}
              >
                {isReadonlyObserver
                  ? '已锁写指令防打架 · 急停与 :8080 视觉随时可用'
                  : '唯一允许发车与响应 LIDAR 下发 RAM'}
              </div>
            </div>
          </div>
          {isController ? (
            <button
              type="button"
              onClick={() => void releaseControl()}
              className="wb-btn !py-0.5 !px-2 text-[10px] shrink-0"
              title="交出整车写主控权，切换为只读围观态（适合视觉调参旁观）"
            >
              切只读围观
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void claimControl('PC 工程台')}
              className="wb-btn wb-btn-primary !py-0.5 !px-2 text-[10px] shrink-0"
              title="平滑接管整车写主控权（原主控将自动降为只读围观）"
            >
              接管主控
            </button>
          )}
        </div>
      )}

      {/* 通道切换：Electron 桌面端走本机 COM / Pi WS；浏览器走 Web Serial / 串口桥 */}
      {isDesktop ? (
        <div className="wb-segmented grid grid-cols-2 w-full">
          <button
            disabled={isConnected}
            onClick={() => {
              setDesktopRemoteMode(false);
              setTransportMode('ws-bridge');
              if (bridgeUrl !== localDesktopBridgeUrl) {
                setBridgeUrl(localDesktopBridgeUrl);
              }
            }}
            className={`wb-seg-btn ${transportMode === 'ws-bridge' && !desktopRemoteMode ? 'active' : ''}`}
            title="直接扫描并连接本机电脑上的 COM 串口（含内置 MOCK://STM32H7）"
          >
            <Usb className="w-3.5 h-3.5" />
            <span>本机串口 (COM 直连)</span>
          </button>
          <button
            disabled={isConnected}
            onClick={() => {
              setDesktopRemoteMode(true);
              setTransportMode('ws-bridge');
            }}
            className={`wb-seg-btn ${transportMode === 'ws-bridge' && desktopRemoteMode ? 'active' : ''}`}
            title="通过局域网 WebSocket 连接树莓派或其他主机上的物理串口"
          >
            <Wifi className="w-3.5 h-3.5" />
            <span>Pi 远程 WS 桥</span>
          </button>
        </div>
      ) : (
        <div className="wb-segmented grid grid-cols-2 w-full">
          <button
            disabled={isConnected}
            onClick={() => setTransportMode('webserial')}
            className={`wb-seg-btn ${transportMode === 'webserial' ? 'active' : ''}`}
            title="本机浏览器通过 Web Serial API 直连 DAPLink 无线串口 1 (921600) 或 USB-CDC (115200)"
          >
            <Usb className="w-3.5 h-3.5" />
            <span>本机串口 (Web Serial)</span>
          </button>
          <button
            disabled={isConnected}
            onClick={() => setTransportMode('ws-bridge')}
            className={`wb-seg-btn ${transportMode === 'ws-bridge' ? 'active' : ''}`}
            title="通过 WebSocket 连接本机或树莓派串口桥（支持 COM 下拉、2s 重连与扫码直通）"
          >
            <Wifi className="w-3.5 h-3.5" />
            <span>本地/Pi 串口桥</span>
          </button>
        </div>
      )}

      {/* 通道适用场景极简白话提示 */}
      <div
        className="px-2 py-1 border text-[10px] leading-snug"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-secondary)',
        }}
      >
        {transportMode === 'local-mock'
          ? '离线内置虚拟 STM32H7：无需硬件与后端，随时演练全链路联调。'
          : isDesktop && !desktopRemoteMode
            ? 'H7 线直接插在本机电脑时使用；装车插树莓派后请切右侧「Pi 远程 WS 桥」。'
            : transportMode === 'webserial'
              ? 'H7 线直接插在本机电脑时使用；装车插树莓派后请切右侧「本地/Pi 串口桥」。'
              : 'H7 线插在车上树莓派时使用（免插线无线调车 + 与 7 寸屏/视觉共享串口）；单人桌测直插电脑选左侧即可。'}
      </div>

      {/* 快捷预设 + 离线虚拟下位机一键入口（不依赖后端，停服照常联调） */}
      <div className="grid grid-cols-3 gap-1">
        <button
          disabled={isConnected}
          onClick={() => {
            if (transportMode === 'local-mock') {
              setTransportMode('ws-bridge');
            }
            setSerialConfig((p) => ({ ...p, baudRate: 921600 }));
          }}
          className={`wb-btn !py-1 !px-1.5 text-[10px] ${
            transportMode !== 'local-mock' && serialConfig.baudRate === 921600
              ? 'wb-btn-active'
              : ''
          }`}
          title="无线 DAPLink 接板子 USART1：921600 波特率直连下发路线、固化 Flash 与读黑匣子"
        >
          DAPLink 921600
        </button>
        <button
          disabled={isConnected}
          onClick={() => {
            if (transportMode === 'local-mock') {
              setTransportMode('ws-bridge');
            }
            setSerialConfig((p) => ({ ...p, baudRate: 115200 }));
          }}
          className={`wb-btn !py-1 !px-1.5 text-[10px] ${
            transportMode !== 'local-mock' && serialConfig.baudRate === 115200
              ? 'wb-btn-active'
              : ''
          }`}
          title="STM32 USB-CDC 虚拟串口直连 (115200)"
        >
          USB-CDC 115200
        </button>
        <button
          disabled={isConnected}
          onClick={connectLocalMock}
          className={`wb-btn !py-1 !px-1.5 text-[10px] ${
            transportMode === 'local-mock' ? 'wb-btn-cyan' : ''
          }`}
          title="免后端、免硬件一键启动本地虚拟 STM32H7（与后端 MOCK://STM32H7 共用同一零依赖仿真内核）"
        >
          <Cpu className="w-3 h-3 shrink-0" />
          <span>离线虚拟车</span>
        </button>
      </div>

      {transportMode === 'webserial' && !isSupported && (
        <div
          className="text-[11px] p-2 rounded-lg border"
          style={{
            backgroundColor: 'var(--warning-soft)',
            borderColor: 'var(--warning)',
            color: 'var(--warning)',
          }}
        >
          当前上下文不支持 Web Serial（如局域网 HTTP 或桌面端），请使用「串口桥」或直接点上方「离线虚拟车」。
        </div>
      )}

      {transportMode === 'ws-bridge' && (
        <div className="space-y-2 pt-0.5">
          {(!isDesktop || desktopRemoteMode) && (
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="wb-label !mb-0">桥接地址 (WebSocket)</label>
                {bridgeMeta.clients > 0 && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-mono-num" style={{ color: 'var(--cyan)' }}>
                    <Users className="w-3 h-3" />
                    {bridgeMeta.clients} 端在线
                  </span>
                )}
              </div>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={bridgeUrl}
                  disabled={isConnected}
                  onChange={(e) => setBridgeUrl(e.target.value)}
                  placeholder="ws://192.168.1.100:8899/ws/serial"
                  className="wb-input font-mono-num text-[11px]"
                />
                <button
                  type="button"
                  onClick={async () => {
                    if (discoveringPi || isConnected) return;
                    setDiscoveringPi(true);
                    try {
                      const res = await discoverLanDevices(bridgeUrl || undefined);
                      const target = res.devices.find((d) => d.bridgeOnline && d.bridgeUrl);
                      if (target?.bridgeUrl) {
                        setDesktopRemoteMode(true);
                        setTransportMode('ws-bridge');
                        setBridgeUrl(target.bridgeUrl);
                        const info = await refreshBridgePorts(true, target.bridgeUrl, true);
                        if (info && !serial.client.isConnected()) {
                          const portPath = info.port || info.targetPort || info.preferredPort;
                          if (portPath) {
                            await connect({ bridgeUrl: target.bridgeUrl, portPath });
                          } else {
                            pushToast(
                              `已发现树莓派 ${target.hostname || target.host}，但未检测到可用 H7 串口`,
                              'warning'
                            );
                          }
                        } else if (!info) {
                          pushToast(
                            `已发现树莓派 ${target.hostname || target.host}，但探测串口列表失败`,
                            'warning'
                          );
                        } else {
                          pushToast(
                            `已发现并接入树莓派 ${target.hostname || target.host} 串口桥`,
                            'success'
                          );
                        }
                      } else {
                        pushToast('未发现同网在线的树莓派 :8899 串口桥', 'warning');
                      }
                    } catch (err: any) {
                      pushToast(`搜寻树莓派失败: ${err?.message ?? err}`, 'warning');
                    } finally {
                      setDiscoveringPi(false);
                    }
                  }}
                  disabled={discoveringPi || isConnected}
                  className="wb-btn wb-btn-cyan shrink-0 !px-2 text-[10px] whitespace-nowrap"
                  title="自动搜寻同局域网在线的树莓派 :8899 串口桥并填入地址"
                >
                  <Radar className={`w-3.5 h-3.5 shrink-0 ${discoveringPi ? 'animate-spin' : ''}`} />
                  <span>{discoveringPi ? '搜寻中' : '搜寻Pi'}</span>
                </button>
                <button
                  onClick={() => refreshBridgePorts(false)}
                  disabled={bridgeLoading}
                  className="wb-btn shrink-0 px-2"
                  title="扫描远程主机串口"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${bridgeLoading ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>
          )}

          <div>
            {!isConnected && bridgeMeta.remoteOpen && bridgeMeta.remotePort && (
              <div
                className="mb-1.5 px-2 py-1 border-2 text-[10px] font-bold flex items-center gap-1.5"
                style={{
                  backgroundColor: 'var(--color-ink)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--color-gold)',
                }}
              >
                <span className="w-1.5 h-1.5 bg-[#4ade80] shrink-0" />
                <span className="truncate">
                  树莓派已连 H7 ({bridgeMeta.remotePort}) · 直接点下方「连接」即可接入协同
                </span>
              </div>
            )}
            <div className="flex items-center justify-between mb-1">
              <label className="wb-label !mb-0">
                {isDesktop && !desktopRemoteMode ? '本机串口设备 (COM)' : '远程串口设备'}
              </label>
              <span className="text-[10px] font-mono-num" style={{ color: 'var(--text-muted)' }}>
                驱动: {bridgeMeta.driver}
              </span>
            </div>
            <div className="flex gap-1.5">
              <ConSelect
                value={selectedBridgePort}
                disabled={isConnected}
                onChange={setSelectedBridgePort}
                size="sm"
                className="flex-1 min-w-0 font-mono-num"
                ariaLabel="选择串口设备"
                options={(() => {
                  const opts: ConSelectOption[] = [];
                  if (bridgeMeta.remoteOpen && bridgeMeta.remotePort) {
                    opts.push({
                      value: bridgeMeta.remotePort,
                      badge: 'LIVE',
                      label: `${bridgeMeta.remotePort} (运行中·直接接入)`,
                    });
                  }
                  if (bridgePorts.length === 0) {
                    if (opts.length === 0) {
                      opts.push({ value: '', label: '未检测到串口（点击刷新或用虚拟车）' });
                    }
                  } else {
                    for (const p of bridgePorts) {
                      if (opts.some((o) => o.value === p.path)) continue;
                      opts.push({
                        value: p.path,
                        badge: 'COM',
                        label: p.manufacturer || p.friendlyName ? `${p.path} · ${p.manufacturer || p.friendlyName}` : p.path,
                      });
                    }
                  }
                  return opts;
                })()}
              />
              {isDesktop && !desktopRemoteMode && (
                <button
                  type="button"
                  onClick={() => refreshBridgePorts(false)}
                  disabled={bridgeLoading}
                  className="wb-btn shrink-0 px-2"
                  title="刷新本机 COM 串口列表"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${bridgeLoading ? 'animate-spin' : ''}`} />
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {transportMode !== 'local-mock' && (
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="wb-label">波特率</label>
            <ConSelect
              value={String(serialConfig.baudRate)}
              disabled={isConnected}
              onChange={(v) => setSerialConfig((p) => ({ ...p, baudRate: Number(v) }))}
              size="sm"
              className="w-full font-mono-num"
              ariaLabel="选择串口波特率"
              options={[115200, 921600, 57600, 38400, 9600].map((b) => ({
                value: String(b),
                label: String(b),
                meta: b === 921600 ? '高速' : b === 115200 ? '标准' : undefined,
              }))}
            />
          </div>
          <div>
            <label className="wb-label">帧格式</label>
            <ConSelect
              value={serialConfig.parity}
              disabled={isConnected}
              onChange={(v) =>
                setSerialConfig((p) => ({ ...p, parity: v as 'none' | 'even' | 'odd' }))
              }
              size="sm"
              className="w-full font-mono-num"
              ariaLabel="选择串口帧格式"
              options={[
                { value: 'none', label: '8N1 (默认)' },
                { value: 'even', label: '8E1' },
                { value: 'odd', label: '8O1' },
              ]}
            />
          </div>
        </div>
      )}

      <div className="grid grid-cols-3 gap-1.5">
        <button onClick={() => void connect()} disabled={!canConnect} className="wb-btn wb-btn-primary">
          <Plug className="w-3.5 h-3.5" />
          <span>{bridgeMeta.remoteOpen && transportMode === 'ws-bridge' ? '接入' : '连接'}</span>
        </button>
        <button
          onClick={() => disconnect(true)}
          disabled={!isConnected}
          className="wb-btn"
          title={transportMode === 'ws-bridge' ? '断开并关闭远程物理串口' : '断开连接'}
        >
          <Unplug className="w-3.5 h-3.5" />
          <span>断开</span>
        </button>
        <button onClick={emergencyStop} className="wb-btn wb-btn-danger">
          <OctagonAlert className="w-3.5 h-3.5" />
          <span>急停</span>
        </button>
      </div>

      {isConnected && transportMode === 'ws-bridge' && (
        <button
          onClick={() => disconnect(false)}
          className="wb-btn w-full text-[11px]"
          title="仅关闭本浏览器连接，树莓派/主机串口继续保持打开"
        >
          仅退出围观（保持远程主机串口运行）
        </button>
      )}

      {/* 虚拟下位机专属轻量故障注入条（本地离线 MOCK 与后端 MOCK://STM32H7 通用） */}
      {isMockSession && (
        <div
          className="p-2 rounded-xl border space-y-1.5"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--cyan)' }}
        >
          <div className="flex items-center justify-between text-[10px]">
            <span className="font-semibold flex items-center gap-1" style={{ color: 'var(--cyan)' }}>
              <Cpu className="w-3 h-3" />
              虚拟下位机故障注入 ({transportMode === 'local-mock' ? '前端离线' : '后端桥接'})
            </span>
            <button
              type="button"
              onClick={resetMockDevice}
              className="underline hover:opacity-80 flex items-center gap-0.5"
              style={{ color: 'var(--text-secondary)' }}
              title="将虚拟小车复位回启停区并清空全部故障开关"
            >
              <RotateCcw className="w-2.5 h-2.5" />
              复位虚拟车
            </button>
          </div>
          <div className="grid grid-cols-3 gap-1">
            <button
              type="button"
              onClick={() => updateMockFaults({ lowBattery: !mockFaults.lowBattery })}
              className={`wb-btn !py-1 !px-1 text-[10px] ${mockFaults.lowBattery ? 'wb-btn-danger' : ''}`}
              title="模拟总线电压跌落至 20.8V，检验界面欠压告警"
            >
              <Zap className="w-3 h-3 shrink-0" />
              <span>{mockFaults.lowBattery ? '欠压中' : '模拟欠压'}</span>
            </button>
            <button
              type="button"
              onClick={() => updateMockFaults({ dropAck: !mockFaults.dropAck })}
              className={`wb-btn !py-1 !px-1 text-[10px] ${mockFaults.dropAck ? 'wb-btn-danger' : ''}`}
              title="模拟丢弃所有 ACK 回执，检验指令超时与重发"
            >
              <span>{mockFaults.dropAck ? '丢ACK中' : '模拟丢ACK'}</span>
            </button>
            <button
              type="button"
              onClick={() => updateMockFaults({ corruptNextFrame: true })}
              className="wb-btn !py-1 !px-1 text-[10px]"
              title="向接收链路注入一条残缺 JSON 脏帧，检验前端零崩溃防线"
            >
              <span>注入脏帧</span>
            </button>
          </div>
        </div>
      )}

      {/* H7 物理断线 2s 自动重连态 + 开机自连开关 */}
      {transportMode === 'ws-bridge' && (
        <div className="flex items-center justify-between gap-2 pt-1 text-[10px]">
          {bridgeMeta.reconnecting ? (
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="wb-badge wb-badge-warning text-[10px]">
                重连中 (2s): {bridgeMeta.targetPort || selectedBridgePort}
              </span>
              <button
                type="button"
                onClick={stopMcuReconnect}
                className="underline hover:opacity-80"
                style={{ color: 'var(--text-muted)' }}
              >
                停止
              </button>
            </div>
          ) : (
            <span style={{ color: 'var(--text-muted)' }}>
              {isConnected ? '断线后自动 2s 无感重连' : '连接后自动启用 2s 断线重连'}
            </span>
          )}
          <label
            className="inline-flex items-center gap-1 cursor-pointer shrink-0"
            style={{ color: 'var(--text-secondary)' }}
            title="勾选后下次启动工作台自动连接当前 H7 串口（树莓派推荐由 systemd --mcu-port 指定）"
          >
            <input
              type="checkbox"
              checked={mcuAutoConnectOnBoot}
              onChange={(e) => setMcuAutoConnectOnBoot(e.target.checked)}
              className="accent-[var(--accent)]"
            />
            <span>下次自连</span>
          </label>
        </div>
      )}
    </div>
  );
};
