import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookOpen, HelpCircle, X } from 'lucide-react';

export type ModuleManualId =
  | 'planner-workbench'
  | 'vision-preset-offline'
  | 'scara-workbench'
  | 'scara-vision-acceptance'
  | 'preflight-11'
  | 'match-blackbox'
  | 'manual-rc-sbus';

interface ManualSpec {
  badge: string;
  title: string;
  subtitle: string;
  steps: Array<{ title: string; desc: string }>;
  troubles: Array<{ symptom: string; cause: string; fix: string }>;
  diagram: React.ReactNode;
}

const FONT_SANS = 'var(--font-sans), sans-serif';
const FONT_MONO = 'var(--font-mono), monospace';

const PlannerWorkbenchDiagram: React.FC = () => (
  <svg viewBox="0 0 560 156" className="w-full h-auto block border-2" style={{ backgroundColor: '#141414', borderColor: 'var(--border-strong)' }}>
    <text x="14" y="20" fill="#d4a843" fontSize="10" fontWeight="900" fontFamily={FONT_SANS}>WS-01 底盘路径规划 → 雷达扫障重算 → RAM/Flash 双固化链路</text>
    {/* 4 核心节点 */}
    <rect x="14" y="34" width="120" height="58" fill="#242424" stroke="#f2e8d5" strokeWidth="1.8" />
    <text x="74" y="53" textAnchor="middle" fill="#d4a843" fontSize="9.5" fontWeight="900" fontFamily={FONT_SANS}>① 规划 &amp; SAT预检</text>
    <text x="74" y="69" textAnchor="middle" fill="#f2e8d5" fontSize="8.3" fontFamily={FONT_SANS}>拓扑 / A* 贝塞尔</text>
    <text x="74" y="82" textAnchor="middle" fill="#4ade80" fontSize="8.2" fontFamily={FONT_MONO}>净空 &gt; 0mm</text>

    <line x1="134" y1="63" x2="149" y2="63" stroke="#f2e8d5" strokeWidth="2" />
    <polygon points="155,63 147,58 147,68" fill="#f2e8d5" />

    <rect x="155" y="34" width="120" height="58" fill="#242424" stroke="#d4a843" strokeWidth="1.8" />
    <text x="215" y="53" textAnchor="middle" fill="#d4a843" fontSize="9.5" fontWeight="900" fontFamily={FONT_SANS}>② 启停雷达扫障</text>
    <text x="215" y="69" textAnchor="middle" fill="#f2e8d5" fontSize="8.3" fontFamily={FONT_MONO}>CYQM 14圈扫描</text>
    <text x="215" y="82" textAnchor="middle" fill="#a8a29e" fontSize="8" fontFamily={FONT_SANS}>动态避障重算</text>

    <line x1="275" y1="63" x2="290" y2="63" stroke="#f2e8d5" strokeWidth="2" />
    <polygon points="296,63 288,58 288,68" fill="#f2e8d5" />

    <rect x="296" y="34" width="124" height="58" fill="#242424" stroke="#22a06b" strokeWidth="1.8" />
    <text x="358" y="53" textAnchor="middle" fill="#4ade80" fontSize="9.5" fontWeight="900" fontFamily={FONT_SANS}>③ RAM / Flash</text>
    <text x="358" y="69" textAnchor="middle" fill="#f2e8d5" fontSize="8.2" fontFamily={FONT_SANS}>RAM 快发临时调</text>
    <text x="358" y="82" textAnchor="middle" fill="#ffd166" fontSize="8.2" fontFamily={FONT_MONO}>Flash G0 掉电存</text>

    <line x1="420" y1="63" x2="435" y2="63" stroke="#cc0000" strokeWidth="2" />
    <polygon points="441,63 433,58 433,68" fill="#cc0000" />

    <rect x="441" y="34" width="105" height="58" fill="#cc0000" stroke="#f2e8d5" strokeWidth="1.8" />
    <text x="493" y="53" textAnchor="middle" fill="#f2e8d5" fontSize="9.5" fontWeight="900" fontFamily={FONT_SANS}>④ :8899 串口桥</text>
    <text x="493" y="69" textAnchor="middle" fill="#ffd166" fontSize="8.2" fontFamily={FONT_MONO}>1 主控 + N 围观</text>
    <text x="493" y="82" textAnchor="middle" fill="#f2e8d5" fontSize="8" fontFamily={FONT_SANS}>E-STOP 永通</text>

    {/* 底部速度档与红线提示 */}
    <rect x="14" y="106" width="246" height="36" fill="#1c1917" stroke="#57534e" strokeWidth="1.2" />
    <text x="24" y="122" fill="#d4a843" fontSize="8.8" fontWeight="900" fontFamily={FONT_SANS}>速度三档预设：</text>
    <text x="24" y="135" fill="#f2e8d5" fontSize="8.5" fontFamily={FONT_MONO}>ECO 0.95 · STD 1.35 · MAX 1.50 m/s</text>

    <rect x="270" y="106" width="276" height="36" fill="rgba(204,0,0,0.22)" stroke="#ef4444" strokeWidth="1.2" />
    <text x="408" y="121" textAnchor="middle" fill="#fca5a5" fontSize="8.8" fontWeight="900" fontFamily={FONT_SANS}>上场红线</text>
    <text x="408" y="135" textAnchor="middle" fill="#f2e8d5" fontSize="8.3" fontFamily={FONT_SANS}>严禁带着红色碰撞风险直接固化写入 Flash</text>
  </svg>
);

const VisionPresetDiagram: React.FC = () => (
  <svg viewBox="0 0 560 156" className="w-full h-auto block border-2" style={{ backgroundColor: '#141414', borderColor: 'var(--border-strong)' }}>
    {/* 流程节点 1：现场拍图/离线调图 */}
    <rect x="14" y="20" width="122" height="58" fill="#242424" stroke="#d4a843" strokeWidth="2" />
    <text x="75" y="42" textAnchor="middle" fill="#d4a843" fontSize="11" fontWeight="900" fontFamily={FONT_SANS}>① 离线调图源</text>
    <text x="75" y="60" textAnchor="middle" fill="#f2e8d5" fontSize="9" fontFamily={FONT_MONO}>PNG/JPG ≤640px</text>
    <text x="75" y="72" textAnchor="middle" fill="#a8a29e" fontSize="8.5" fontFamily={FONT_SANS}>5×5 吸管 + 掩膜</text>

    {/* 箭头 */}
    <line x1="136" y1="49" x2="162" y2="49" stroke="#f2e8d5" strokeWidth="2" />
    <polygon points="168,49 160,44 160,54" fill="#f2e8d5" />

    {/* 流程节点 2：6 色 LAB 体检 */}
    <rect x="168" y="20" width="136" height="58" fill="#242424" stroke="#22a06b" strokeWidth="2" />
    <text x="236" y="40" textAnchor="middle" fill="#4ade80" fontSize="11" fontWeight="900" fontFamily={FONT_SANS}>② 6 色零串扰体检</text>
    {/* LAB 区间条示意 */}
    <rect x="182" y="48" width="28" height="10" fill="#e02424" />
    <rect x="213" y="48" width="26" height="10" fill="#eab308" />
    <rect x="242" y="48" width="24" height="10" fill="#22a06b" />
    <rect x="269" y="48" width="22" height="10" fill="#2563eb" />
    <text x="236" y="71" textAnchor="middle" fill="#a8a29e" fontSize="8.5" fontFamily={FONT_MONO}>15 对盒子交集 = 0%</text>

    {/* 箭头 */}
    <line x1="304" y1="49" x2="330" y2="49" stroke="#f2e8d5" strokeWidth="2" />
    <polygon points="336,49 328,44 328,54" fill="#f2e8d5" />

    {/* 流程节点 3：光照预设档案 */}
    <rect x="336" y="20" width="108" height="58" fill="#242424" stroke="#f2e8d5" strokeWidth="2" />
    <text x="390" y="42" textAnchor="middle" fill="#f2e8d5" fontSize="11" fontWeight="900" fontFamily={FONT_SANS}>③ 存光照预设</text>
    <text x="390" y="58" textAnchor="middle" fill="#d4a843" fontSize="8.5" fontFamily={FONT_SANS}>实验室 / 强光 / 暗</text>
    <text x="390" y="71" textAnchor="middle" fill="#a8a29e" fontSize="8.5" fontFamily={FONT_SANS}>1 秒热切可回滚</text>

    {/* 箭头 */}
    <line x1="444" y1="49" x2="466" y2="49" stroke="#cc0000" strokeWidth="2" />
    <polygon points="472,49 464,44 464,54" fill="#cc0000" />

    {/* 流程节点 4：热推树莓派 */}
    <rect x="472" y="20" width="74" height="58" fill="#cc0000" stroke="#f2e8d5" strokeWidth="2" />
    <text x="509" y="42" textAnchor="middle" fill="#f2e8d5" fontSize="10.5" fontWeight="900" fontFamily={FONT_SANS}>④ 热推Pi</text>
    <text x="509" y="57" textAnchor="middle" fill="#ffd166" fontSize="8.5" fontFamily={FONT_MONO}>YAML</text>
    <text x="509" y="70" textAnchor="middle" fill="#f2e8d5" fontSize="8.5" fontFamily={FONT_SANS}>持久化</text>

    {/* 下方：冲突风险对比图解 */}
    <rect x="14" y="94" width="532" height="48" fill="#1c1917" stroke="#44403c" strokeWidth="1.2" />
    <text x="26" y="112" fill="#d4a843" fontSize="9.5" fontWeight="900" fontFamily={FONT_SANS}>LAB 盒子重叠判断：</text>
    {/* 正常分离 */}
    <rect x="148" y="103" width="50" height="12" fill="rgba(224,36,36,0.85)" stroke="#f2e8d5" strokeWidth="1" />
    <rect x="212" y="103" width="50" height="12" fill="rgba(234,179,8,0.85)" stroke="#f2e8d5" strokeWidth="1" />
    <text x="205" y="132" textAnchor="middle" fill="#4ade80" fontSize="9" fontFamily={FONT_SANS}>通道分离 ✓ 不会误认</text>
    {/* 串扰重叠 */}
    <rect x="330" y="103" width="60" height="12" fill="rgba(224,36,36,0.75)" stroke="#f2e8d5" strokeWidth="1" />
    <rect x="368" y="103" width="60" height="12" fill="rgba(234,179,8,0.75)" stroke="#f2e8d5" strokeWidth="1" />
    <rect x="368" y="103" width="22" height="12" fill="rgba(255,255,255,0.45)" stroke="#ff4d4f" strokeWidth="1.2" />
    <text x="380" y="132" textAnchor="middle" fill="#ff6b6b" fontSize="9" fontFamily={FONT_SANS}>交叉区 = 串扰风险（收窄 A/B 容差）</text>
  </svg>
);

const ScaraAcceptanceDiagram: React.FC = () => (
  <svg viewBox="0 0 560 156" className="w-full h-auto block border-2" style={{ backgroundColor: '#141414', borderColor: 'var(--border-strong)' }}>
    {/* 左侧：EE 偏移矢量示意 */}
    <rect x="14" y="14" width="228" height="128" fill="#1c1917" stroke="#d4a843" strokeWidth="1.5" />
    <text x="24" y="30" fill="#d4a843" fontSize="10" fontWeight="900" fontFamily={FONT_SANS}>① 俯视蓝图矢量闭环</text>
    {/* 网格 */}
    <line x1="24" y1="84" x2="232" y2="84" stroke="rgba(242,232,213,0.12)" strokeWidth="1" />
    <line x1="128" y1="40" x2="128" y2="132" stroke="rgba(242,232,213,0.12)" strokeWidth="1" />
    {/* 当前 EE */}
    <rect x="66" y="88" width="12" height="12" fill="#f2e8d5" stroke="#141414" strokeWidth="1.5" />
    <text x="72" y="114" textAnchor="middle" fill="#f2e8d5" fontSize="9" fontFamily={FONT_MONO}>当前 EE</text>
    {/* 矢量箭头 */}
    <line x1="78" y1="90" x2="164" y2="58" stroke="#4ade80" strokeWidth="2.2" strokeDasharray="5 3" />
    <polygon points="172,55 161,54 165,64" fill="#4ade80" />
    <text x="120" y="65" textAnchor="middle" fill="#4ade80" fontSize="9" fontFamily={FONT_MONO}>Δ(dx, dy)</text>
    {/* 目标靶心 */}
    <circle cx="176" cy="54" r="11" fill="none" stroke="#4ade80" strokeWidth="1.5" strokeDasharray="3 2" />
    <circle cx="176" cy="54" r="3" fill="#4ade80" />
    <text x="176" y="80" textAnchor="middle" fill="#4ade80" fontSize="8.5" fontFamily={FONT_SANS}>IK安全后对准XY</text>
    <text x="128" y="132" textAnchor="middle" fill="#a8a29e" fontSize="8.5" fontFamily={FONT_SANS}>超限/奇异点自动变红拦截</text>

    {/* 右侧：区分系统偏置 vs 重复精度 ±RMS */}
    <rect x="256" y="14" width="290" height="128" fill="#1c1917" stroke="#22a06b" strokeWidth="1.5" />
    <text x="268" y="30" fill="#4ade80" fontSize="10" fontWeight="900" fontFamily={FONT_SANS}>② 两个关键 RMS 指标怎么看</text>

    {/* 左靶：有系统偏置但重复好 */}
    <circle cx="332" cy="82" r="30" fill="none" stroke="#57534e" strokeWidth="1.2" />
    <circle cx="332" cy="82" r="14" fill="rgba(34,160,107,0.16)" stroke="#22a06b" strokeWidth="1.2" />
    <circle cx="352" cy="74" r="3" fill="#ffd166" />
    <circle cx="354" cy="76" r="3" fill="#ffd166" />
    <circle cx="351" cy="77" r="3" fill="#ffd166" />
    <circle cx="355" cy="73" r="3" fill="#ffd166" />
    <line x1="332" y1="82" x2="353" y2="75" stroke="#ff6b6b" strokeWidth="1.5" />
    <text x="332" y="124" textAnchor="middle" fill="#ffd166" fontSize="8.8" fontWeight="700" fontFamily={FONT_SANS}>重复好·均值偏</text>
    <text x="332" y="135" textAnchor="middle" fill="#a8a29e" fontSize="8" fontFamily={FONT_SANS}>改手眼外参 / 零偏</text>

    {/* 右靶：1环命中率高 */}
    <circle cx="468" cy="82" r="30" fill="none" stroke="#57534e" strokeWidth="1.2" />
    <circle cx="468" cy="82" r="14" fill="rgba(34,160,107,0.22)" stroke="#4ade80" strokeWidth="1.4" />
    <circle cx="466" cy="80" r="3" fill="#4ade80" />
    <circle cx="471" cy="83" r="3" fill="#4ade80" />
    <circle cx="468" cy="85" r="3" fill="#4ade80" />
    <circle cx="470" cy="79" r="3" fill="#4ade80" />
    <text x="468" y="124" textAnchor="middle" fill="#4ade80" fontSize="8.8" fontWeight="700" fontFamily={FONT_SANS}>1环命中 ≥80%</text>
    <text x="468" y="135" textAnchor="middle" fill="#a8a29e" fontSize="8" fontFamily={FONT_SANS}>r≤1.5mm · 满15分</text>
  </svg>
);

const PreflightDiagram: React.FC = () => (
  <svg viewBox="0 0 560 150" className="w-full h-auto block border-2" style={{ backgroundColor: '#141414', borderColor: 'var(--border-strong)' }}>
    <text x="16" y="24" fill="#d4a843" fontSize="10" fontWeight="900" fontFamily={FONT_SANS}>一键 10 秒 5 步串行主动探测链（避免并发粘包）</text>
    {[
      { x: 16, n: '1/5', t: 'REQ_DIAG', s: '电压/温度/四轮' },
      { x: 122, n: '2/5', t: 'REQ_RC', s: 'HT-10A 归属' },
      { x: 228, n: '3/5', t: 'SCARA', s: '300×300收拢' },
      { x: 334, n: '4/5', t: 'LIDAR', s: '齿条/P1·P2' },
      { x: 440, n: '5/5', t: 'VISION', s: 'FPS/标定/曝光' },
    ].map((item, i) => (
      <g key={item.n}>
        <rect x={item.x} y="38" width="96" height="50" fill="#242424" stroke={i === 4 ? '#22a06b' : '#f2e8d5'} strokeWidth="1.8" />
        <text x={item.x + 48} y="54" textAnchor="middle" fill="#d4a843" fontSize="8.5" fontWeight="900" fontFamily={FONT_MONO}>{item.n}</text>
        <text x={item.x + 48} y="68" textAnchor="middle" fill="#f2e8d5" fontSize="9.5" fontWeight="900" fontFamily={FONT_MONO}>{item.t}</text>
        <text x={item.x + 48} y="81" textAnchor="middle" fill="#a8a29e" fontSize="8" fontFamily={FONT_SANS}>{item.s}</text>
        {i < 4 && (
          <>
            <line x1={item.x + 96} y1="63" x2={item.x + 105} y2="63" stroke="#d4a843" strokeWidth="1.8" />
            <polygon points={`${item.x + 108},63 ${item.x + 102},59 ${item.x + 102},67`} fill="#d4a843" />
          </>
        )}
      </g>
    ))}

    {/* 下方：三级印章与快捷修复 */}
    <rect x="16" y="102" width="166" height="34" fill="rgba(34,160,107,0.16)" stroke="#22a06b" strokeWidth="1.5" />
    <text x="99" y="117" textAnchor="middle" fill="#4ade80" fontSize="9.5" fontWeight="900" fontFamily={FONT_MONO}>PASS 11/11</text>
    <text x="99" y="130" textAnchor="middle" fill="#f2e8d5" fontSize="8.5" fontFamily={FONT_SANS}>允许检录发车</text>

    <rect x="196" y="102" width="168" height="34" fill="rgba(212,168,67,0.18)" stroke="#d4a843" strokeWidth="1.5" />
    <text x="280" y="117" textAnchor="middle" fill="#ffd166" fontSize="9.5" fontWeight="900" fontFamily={FONT_MONO}>WARN 预警项</text>
    <text x="280" y="130" textAnchor="middle" fill="#f2e8d5" fontSize="8.5" fontFamily={FONT_SANS}>点右侧金钮一键收拢/重探</text>

    <rect x="378" y="102" width="166" height="34" fill="rgba(204,0,0,0.28)" stroke="#ef4444" strokeWidth="1.5" />
    <text x="461" y="117" textAnchor="middle" fill="#fca5a5" fontSize="9.5" fontWeight="900" fontFamily={FONT_MONO}>BLOCK 红警阻断</text>
    <text x="461" y="130" textAnchor="middle" fill="#f2e8d5" fontSize="8.5" fontFamily={FONT_SANS}>收回齿条/清错/拨回AUTO</text>
  </svg>
);

const BlackboxDiagram: React.FC = () => (
  <svg viewBox="0 0 560 156" className="w-full h-auto block border-2" style={{ backgroundColor: '#141414', borderColor: 'var(--border-strong)' }}>
    <text x="16" y="22" fill="#d4a843" fontSize="10" fontWeight="900" fontFamily={FONT_SANS}>整圈 4 泳道甘特时序示意图（点击色块或异常点查看现场）</text>
    {/* 泳道标签 */}
    <text x="16" y="47" fill="#f2e8d5" fontSize="9" fontWeight="900" fontFamily={FONT_SANS}>底盘 FSM</text>
    <text x="16" y="75" fill="#f2e8d5" fontSize="9" fontWeight="900" fontFamily={FONT_SANS}>视觉锁定</text>
    <text x="16" y="103" fill="#f2e8d5" fontSize="9" fontWeight="900" fontFamily={FONT_SANS}>SCARA 臂</text>
    <text x="16" y="131" fill="#fca5a5" fontSize="9" fontWeight="900" fontFamily={FONT_SANS}>异常打点</text>

    {/* 底盘轨道 */}
    <rect x="84" y="36" width="84" height="16" fill="#0284c7" />
    <rect x="168" y="36" width="90" height="16" fill="#22a06b" />
    <rect x="258" y="36" width="60" height="16" fill="#0284c7" />
    <rect x="318" y="36" width="44" height="16" fill="#d4a843" />
    <rect x="362" y="36" width="110" height="16" fill="#22a06b" />
    <rect x="472" y="36" width="72" height="16" fill="#0284c7" />

    {/* 视觉轨道 */}
    <rect x="84" y="64" width="84" height="16" fill="#292524" />
    <rect x="168" y="64" width="90" height="16" fill="#22a06b" />
    <rect x="258" y="64" width="60" height="16" fill="#292524" />
    <rect x="318" y="64" width="44" height="16" fill="#d4a843" />
    <rect x="362" y="64" width="110" height="16" fill="#22a06b" />
    <rect x="472" y="64" width="72" height="16" fill="#292524" />

    {/* SCARA 轨道 */}
    <rect x="84" y="92" width="84" height="16" fill="#44403c" />
    <rect x="168" y="92" width="90" height="16" fill="#22a06b" />
    <rect x="258" y="92" width="104" height="16" fill="#44403c" />
    <rect x="362" y="92" width="24" height="16" fill="#cc0000" />
    <rect x="386" y="92" width="86" height="16" fill="#22a06b" />
    <rect x="472" y="92" width="72" height="16" fill="#0284c7" />

    {/* 异常打点基线 */}
    <line x1="84" y1="127" x2="544" y2="127" stroke="#57534e" strokeWidth="1.5" />
    <line x1="340" y1="34" x2="340" y2="127" stroke="rgba(212,168,67,0.45)" strokeDasharray="3 2" />
    <line x1="374" y1="34" x2="374" y2="127" stroke="rgba(239,68,68,0.55)" strokeDasharray="3 2" />
    <polygon points="340,120 346,133 334,133" fill="#d4a843" />
    <circle cx="374" cy="127" r="6" fill="#cc0000" stroke="#f2e8d5" strokeWidth="1.2" />
    <circle cx="538" cy="127" r="4.5" fill="#38bdf8" />
    <text x="340" y="146" textAnchor="middle" fill="#ffd166" fontSize="8" fontFamily={FONT_SANS}>阻塞&gt;1.5s</text>
    <text x="382" y="146" textAnchor="start" fill="#fca5a5" fontSize="8" fontFamily={FONT_SANS}>软墙/欠压/RC接管</text>
    <text x="544" y="146" textAnchor="end" fill="#7dd3fc" fontSize="8" fontFamily={FONT_SANS}>到达</text>
  </svg>
);

const ScaraWorkbenchDiagram: React.FC = () => (
  <svg viewBox="0 0 560 156" className="w-full h-auto block border-2" style={{ backgroundColor: '#141414', borderColor: 'var(--border-strong)' }}>
    <text x="14" y="20" fill="#d4a843" fontSize="10" fontWeight="900" fontFamily={FONT_SANS}>WS-03 并联 SCARA 四象限布局 + +90° 基准对零 SOP</text>
    {/* 左上：俯视 2D 五连杆 */}
    <rect x="14" y="28" width="188" height="56" fill="#1c1917" stroke="#d4a843" strokeWidth="1.5" />
    <text x="22" y="42" fill="#d4a843" fontSize="9" fontWeight="900" fontFamily={FONT_SANS}>左上 · 4DOF 俯视 + Z 轴</text>
    <line x1="52" y1="74" x2="88" y2="54" stroke="#d4a843" strokeWidth="2.2" />
    <line x1="154" y1="74" x2="118" y2="54" stroke="#d4a843" strokeWidth="2.2" />
    <line x1="88" y1="54" x2="103" y2="44" stroke="#f2e8d5" strokeWidth="1.8" />
    <line x1="118" y1="54" x2="103" y2="44" stroke="#f2e8d5" strokeWidth="1.8" />
    <circle cx="103" cy="44" r="3" fill="#4ade80" />
    <text x="108" y="78" textAnchor="middle" fill="#a8a29e" fontSize="8" fontFamily={FONT_MONO}>M1/M2 +90° 垂直向前</text>

    {/* 右上：XZ 实高正视 */}
    <rect x="208" y="28" width="142" height="56" fill="#1c1917" stroke="#f2e8d5" strokeWidth="1.5" />
    <text x="216" y="42" fill="#f2e8d5" fontSize="9" fontWeight="900" fontFamily={FONT_SANS}>右上 · XZ 正视实高</text>
    <line x1="216" y1="52" x2="342" y2="52" stroke="#cc0000" strokeDasharray="3 2" strokeWidth="1.2" />
    <rect x="236" y="64" width="22" height="14" fill="#cc0000" />
    <rect x="272" y="64" width="22" height="14" fill="#22a06b" />
    <rect x="308" y="64" width="22" height="14" fill="#2563eb" />
    <text x="279" y="61" textAnchor="middle" fill="#fca5a5" fontSize="7.8" fontFamily={FONT_SANS}>400mm 限高与撞块预警</text>

    {/* 左下：22 组动作台 */}
    <rect x="14" y="90" width="188" height="54" fill="#1c1917" stroke="#22a06b" strokeWidth="1.5" />
    <text x="22" y="105" fill="#4ade80" fontSize="9" fontWeight="900" fontFamily={FONT_SANS}>左下 · 22 组全中文动作台</text>
    <text x="22" y="121" fill="#f2e8d5" fontSize="8.3" fontFamily={FONT_SANS}>板载4 / 安全4 / 单点10 / 标定2 / 决赛</text>
    <text x="22" y="135" fill="#ffd166" fontSize="8.3" fontFamily={FONT_SANS}>先演练验证 → 解锁单步锁 → 实机步进</text>

    {/* 右下：双轴示波器 */}
    <rect x="208" y="90" width="142" height="54" fill="#1c1917" stroke="#0284c7" strokeWidth="1.5" />
    <text x="216" y="105" fill="#38bdf8" fontSize="9" fontWeight="900" fontFamily={FONT_SANS}>右下 · 双轴示波 (15s)</text>
    <polyline points="218,128 242,116 266,132 292,120 318,124 340,124" fill="none" stroke="#22a06b" strokeWidth="1.8" />
    <polyline points="218,124 242,130 266,118 292,126 318,122 340,123" fill="none" stroke="#d4a843" strokeWidth="1.5" />
    <text x="279" y="139" textAnchor="middle" fill="#a8a29e" fontSize="8" fontFamily={FONT_SANS}>贴近右侧 Kp/Kd/Ki 调参</text>

    {/* 最右侧：直控 & 标定归因栏 */}
    <rect x="358" y="28" width="188" height="116" fill="#242424" stroke="#cc0000" strokeWidth="1.8" />
    <text x="368" y="45" fill="#ffd166" fontSize="9.5" fontWeight="900" fontFamily={FONT_SANS}>右侧 · 直控 &amp; 标定归因</text>
    <text x="368" y="63" fill="#f2e8d5" fontSize="8.5" fontFamily={FONT_SANS}>• 使能 / 卸力 / ±15° 点动</text>
    <text x="368" y="79" fill="#f2e8d5" fontSize="8.5" fontFamily={FONT_SANS}>• 卸力后写 2EC 掉电零点</text>
    <text x="368" y="95" fill="#f2e8d5" fontSize="8.5" fontFamily={FONT_SANS}>• 半错峰收拢 (1.31s 入框)</text>
    <text x="368" y="111" fill="#4ade80" fontSize="8.5" fontFamily={FONT_SANS}>• 视觉闭环对准 + 验靶统计</text>
    <text x="368" y="127" fill="#7dd3fc" fontSize="8.5" fontFamily={FONT_SANS}>• 3×3 透视标定 + LOO 剔坏点</text>
  </svg>
);

const ManualRcSbusDiagram: React.FC = () => (
  <svg viewBox="0 0 560 156" className="w-full h-auto block border-2" style={{ backgroundColor: '#141414', borderColor: 'var(--border-strong)' }}>
    {/* 左侧：最高控制权优先级金字塔 */}
    <rect x="14" y="14" width="224" height="128" fill="#1c1917" stroke="#cc0000" strokeWidth="1.6" />
    <text x="24" y="30" fill="#fca5a5" fontSize="10" fontWeight="900" fontFamily={FONT_SANS}>① 全车控制权优先级（铁律）</text>
    <rect x="28" y="40" width="196" height="24" fill="#cc0000" stroke="#f2e8d5" strokeWidth="1.4" />
    <text x="126" y="55" textAnchor="middle" fill="#f2e8d5" fontSize="9.5" fontWeight="900" fontFamily={FONT_MONO}>1. RC_ESTOP（硬急停锁死）</text>
    <rect x="28" y="70" width="196" height="24" fill="#d4a843" stroke="#141414" strokeWidth="1.4" />
    <text x="126" y="85" textAnchor="middle" fill="#141414" fontSize="9.5" fontWeight="900" fontFamily={FONT_MONO}>2. RC_MANUAL（遥控接管）</text>
    <rect x="28" y="100" width="196" height="24" fill="#22a06b" stroke="#f2e8d5" strokeWidth="1.2" />
    <text x="126" y="115" textAnchor="middle" fill="#f2e8d5" fontSize="9.5" fontWeight="900" fontFamily={FONT_MONO}>3. AUTO / HOST_MANUAL</text>
    <text x="126" y="136" textAnchor="middle" fill="#a8a29e" fontSize="8" fontFamily={FONT_SANS}>实体遥控器权限永远高于 PC / 7寸屏</text>

    {/* 右侧：WASD / 小陀螺 + HT-10A 10 通道映射 */}
    <rect x="248" y="14" width="298" height="128" fill="#1c1917" stroke="#d4a843" strokeWidth="1.6" />
    <text x="258" y="30" fill="#d4a843" fontSize="10" fontWeight="900" fontFamily={FONT_SANS}>② HT-10A 10 通道 &amp; 键盘安全挪车</text>

    {/* 左半：WASD 键位 */}
    <rect x="292" y="42" width="24" height="20" fill="#292524" stroke="#f2e8d5" strokeWidth="1.2" />
    <text x="304" y="56" textAnchor="middle" fill="#f2e8d5" fontSize="9.5" fontWeight="900" fontFamily={FONT_MONO}>W</text>
    <rect x="264" y="66" width="24" height="20" fill="#292524" stroke="#f2e8d5" strokeWidth="1.2" />
    <text x="276" y="80" textAnchor="middle" fill="#f2e8d5" fontSize="9.5" fontWeight="900" fontFamily={FONT_MONO}>A</text>
    <rect x="292" y="66" width="24" height="20" fill="#292524" stroke="#f2e8d5" strokeWidth="1.2" />
    <text x="304" y="80" textAnchor="middle" fill="#f2e8d5" fontSize="9.5" fontWeight="900" fontFamily={FONT_MONO}>S</text>
    <rect x="320" y="66" width="24" height="20" fill="#292524" stroke="#f2e8d5" strokeWidth="1.2" />
    <text x="332" y="80" textAnchor="middle" fill="#f2e8d5" fontSize="9.5" fontWeight="900" fontFamily={FONT_MONO}>D</text>
    <rect x="264" y="42" width="24" height="20" fill="#3f3b37" stroke="#d4a843" strokeWidth="1.2" />
    <text x="276" y="56" textAnchor="middle" fill="#d4a843" fontSize="9.5" fontWeight="900" fontFamily={FONT_MONO}>Q</text>
    <rect x="320" y="42" width="24" height="20" fill="#3f3b37" stroke="#d4a843" strokeWidth="1.2" />
    <text x="332" y="56" textAnchor="middle" fill="#d4a843" fontSize="9.5" fontWeight="900" fontFamily={FONT_MONO}>E</text>
    <rect x="264" y="92" width="80" height="18" fill="#cc0000" stroke="#f2e8d5" strokeWidth="1.2" />
    <text x="304" y="104" textAnchor="middle" fill="#f2e8d5" fontSize="8.5" fontWeight="900" fontFamily={FONT_MONO}>SPACE 急停</text>
    <text x="304" y="128" textAnchor="middle" fill="#a8a29e" fontSize="8" fontFamily={FONT_SANS}>12.5Hz 发包 · 450ms 看门狗</text>

    {/* 右半：通道说明 */}
    <text x="364" y="54" fill="#f2e8d5" fontSize="8.5" fontFamily={FONT_MONO}>左杆 CH3/CH4: 前后/横移 (±6%)</text>
    <text x="364" y="72" fill="#ffd166" fontSize="8.5" fontFamily={FONT_MONO}>右杆 CH1/CH2: 转向(±6%)/调速(±15%)</text>
    <text x="364" y="90" fill="#7dd3fc" fontSize="8.5" fontFamily={FONT_MONO}>CH5~8: 模式/陀螺/启停/雷达齿条</text>
    <text x="364" y="108" fill="#4ade80" fontSize="8.5" fontFamily={FONT_MONO}>VRA/VRB: 基准速 / 陀螺底速与切组</text>
    <text x="364" y="128" fill="#a8a29e" fontSize="8" fontFamily={FONT_SANS}>失焦 / 切页自动补发 0 速停车</text>
  </svg>
);

const MANUAL_SPECS: Record<ModuleManualId, ManualSpec> = {
  'planner-workbench': {
    badge: 'WS-01 · 路径',
    title: '底盘路径规划、雷达重算与 Flash 固化指南',
    subtitle: '从 2.4m 场地拓扑规划、物理仿真净空预检，到树莓派串口桥多端协同与 H7 Flash 掉电固化的完整闭环。',
    diagram: <PlannerWorkbenchDiagram />,
    steps: [
      { title: '1. 选启停区与路线组', desc: '先在顶栏确认 P1 右下 / P2 左下启停区与路线组；按 Shift 拖航点可 50mm 吸附，双击插点、右键删点。' },
      { title: '2. 物理仿真与净空核查', desc: '按 Space 播放全圈仿真，确认底部无红色碰撞段且最小净空 > 0mm；可用右上「速度三档」一键切换 ECO / STD / MAX。' },
      { title: '3. 连接 H7 或 Pi 远程桥', desc: '桌面单人调车选本机 COM 直连；车上挂树莓派时切「PI 远程 WS 桥 (:8899)」，支持 PC/7寸屏/视觉三端共享同一根串口。' },
      { title: '4. RAM 联调与 Flash 固化', desc: '改参测试先走单段/整圈 RAM 下发；验收稳定后再点「固化至 MCU Flash」，同时会自动同步一份至树莓派共享路线库。' },
    ],
    troubles: [
      { symptom: '改完路线按发车仍跑老路径', cause: '改动未固化写入 MCU Flash G0', fix: '点击「实车联调 → 固化至 MCU Flash」，看到同步成功并刷新共享库后再发车。' },
      { symptom: '提示某段碰撞或净空不足', cause: '贝塞尔圆角外飘切到加工禁区', fix: '在分段路线栏点「自动收紧圆角避碰」，或手动把航点拉离禁区边缘。' },
      { symptom: '连接远程桥后发车按钮置灰', cause: '当前客户端处于「只读围观」态', fix: '点击提示条中的「接管主控」获取唯一写锁；急停 E-STOP 在任意端均永久直通。' },
    ],
  },
  'vision-preset-offline': {
    badge: 'WS-02 · 视觉',
    title: '光照预设档案 + 6 色 LAB 串扰体检 + 离线调图',
    subtitle: '专治换场地灯光崩盘与上场调试时间不足：离车调好 6 色阈值，连车 1 秒热推。',
    diagram: <VisionPresetDiagram />,
    steps: [
      { title: '1. 离线导入现场图', desc: '顶部切到「离线调图」，批量导入手机或树莓派拍的 PNG/JPG；画布自动缓存 ≤640px OpenCV-LAB 缓冲，拖动滑块 60fps 实时刷新掩膜。' },
      { title: '2. 吸管采样 + 体检串扰', desc: '点击物块做 5×5 邻域采样填阈值，在 LAB 页签查看「6 色串扰体检条」；出现重叠对时点击该对直接跳转微调 A/B 容差。' },
      { title: '3. 保存场地光照预设', desc: '点击「存预设」命名（如 决赛南馆），整套 ISP + 6 色 LAB + 圆环参数写入本机存储；调崩随时下拉 1 秒回退。' },
      { title: '4. 连车一键热推并落盘', desc: '切回「树莓派流」连上线后，点底部「全量同步当前参数至树莓派」，再点保存写入 YAML，断电不丢失。' },
    ],
    troubles: [
      { symptom: '红块和黄块互相误认', cause: 'A/B 通道范围交叉重叠', fix: '看串扰体检建议的最窄通道，把红色 A 下限抬高或黄块 B 下限抬高。' },
      { symptom: '赛场顶灯下画面发白过曝', cause: '自动曝光被白背景拉高', fix: '先切内置「赛场强顶灯 (防过曝)」预设，再微调手动曝光值并关闭自动曝光。' },
      { symptom: '离线调完连上 Pi 没生效', cause: '离线编辑仅在本地浏览器生效', fix: '连上树莓派后务必点一次「全量同步当前参数至树莓派」并保存 YAML。' },
    ],
  },
  'scara-workbench': {
    badge: 'WS-03 · SCARA',
    title: '2.1 并联 SCARA 直控、动作台与标定归因总览',
    subtitle: '双达妙 DM-J4310-2EC 实机直控 + 22 组动作库步进执行 + 3×3 透视手眼标定一站式工作台。',
    diagram: <ScaraWorkbenchDiagram />,
    steps: [
      { title: '1. 上电查态与 +90° 基准对零', desc: '连上 H7 后自动 5Hz 推流 SCARA_STATE；装臂后切勿盲目回 0°（水平右易撞），先用「+90° 垂直向前基准」设软件零偏，或在卸力态下二次确认写入 2EC 掉电零点。' },
      { title: '2. 低幅点动 + 实时 PID 示波', desc: '先用 ±1°/±5° 试探双轴方向，调节右侧 Kp/Kd/Ki 时直接盯紧左下角 15s 双轴误差/力矩示波器，避免过冲或高频啸叫。' },
      { title: '3. 22 组动作台先演练再实机', desc: '左下动作台按「板载 / 安全 / 单点 / 标定 / 决赛」分类；先点「演练」核对俯视五连杆与 XZ 实高零干涉，再解开单步锁逐步下发实机。' },
      { title: '4. 标定归因与半错峰收拢', desc: '切右侧「标定归因」做三环误差归因或 5 点透视外参标定（支持 LOO 自动剔坏点）；结束作业务必点「半错峰收拢」1.31s 缩回 300×300 检具框。' },
    ],
    troubles: [
      { symptom: '点击「写 2EC 零点」被提示拦截', cause: '电机仍处于使能保持态', fix: '固件强校验写零必须失能：先点「卸力」，手工摆正 +90° 基准后再二次确认写入。' },
      { symptom: '出现红色 GUARD_WALL 告警徽章', cause: '200Hz 防撞软墙拦截了奇异/超伸轨迹', fix: '查看右上 XZ 视图与俯视净空值，缩短目标 Y 或检查底盘停车位置是否偏远。' },
      { symptom: '使能/点动/XY 按钮全部变灰', cause: '未连 H7 或航模遥控器处于接管态', fix: '先点顶部虚拟车或连接 H7 串口；若顶部出现红条提示 RC 接管，需将 HT-10A 拨回 AUTO。' },
    ],
  },
  'scara-vision-acceptance': {
    badge: 'WS-03 · 验靶',
    title: '视觉 → SCARA 一键闭环验靶 & 重复定位精度统计',
    subtitle: '把视觉识别偏差直接叠加到蓝图矢量箭头，用数据区分「手眼系统偏置」与「机构松动抖动」。',
    diagram: <ScaraAcceptanceDiagram />,
    steps: [
      { title: '1. 先看蓝图矢量箭头', desc: '视觉锁定目标后，2D 俯视蓝图会自动画出 EE → EE+(dx,dy) 虚线箭头；翠绿=IK安全可走，红色=超限/奇异点禁止下发。' },
      { title: '2. 一键对准或仅填 XY', desc: '安全状态下点「一键对准XY」直驱微调；如想先确认数值，点「填XY」仅预填输入框再手动核对。' },
      { title: '3. 连续 5~10 次记入验靶', desc: '每次到位后点「记入验靶」（离线也可展开「明细/手录」填卡尺实测偏差），自动算 1 环（≤1.5mm）命中率与均值偏差。' },
      { title: '4. 一键复制报告定位根因', desc: '点「报告」复制中文统计摘要：对比「总体 RMS」与「±重复RMS」即可明确是改标定还是拧紧机械。' },
    ],
    troubles: [
      { symptom: '「一键对准XY」按钮变灰', cause: '未连 H7 / 遥控器接管 / 视觉未锁定', fix: '确认 H7 已连接且 HT-10A 在 AUTO 档，视觉端看到有效 phys_x/y 数值后自动亮起。' },
      { symptom: '±重复RMS 很小(<1mm)但 1 环率低', cause: '存在固定系统偏差（标定/零偏）', fix: '查看提示的均值偏差 (meanX, meanY)，去标定页重做 5 点透视标定或微调软件零偏。' },
      { symptom: '±重复RMS > 2mm 忽左忽右', cause: '同步带/齿隙松动或视觉曝光漂移', fix: '排查达妙夹爪与连杆紧固，同时锁定视觉手动曝光避免反光跳帧。' },
    ],
  },
  'preflight-11': {
    badge: 'WS-04 · 体检',
    title: '上场前 10 秒 11 项全车主动体检与快捷修复',
    subtitle: '规则每轮仅一次启动机会：上场前点一下串行全车核查，红黄项原地一键修到 PASS。',
    diagram: <PreflightDiagram />,
    steps: [
      { title: '1. 接电后点「一键体检」', desc: '报头金钮会按 70ms 间隔串行发 REQ_DIAG → REQ_RC → SCARA(status) → LIDAR(status) 并探测树莓派视觉健康与曝光锁。' },
      { title: '2. 优先清零所有红项 (BLOCK)', desc: '常见致命红项：齿条未收回（必超检具框）、SCARA 故障、遥控器停在 RC_MANUAL / RC_ESTOP、6S 电池欠压。' },
      { title: '3. 直接点右侧快捷修复钮', desc: '不必切回其他页面：「半错峰收拢」「收回检录」「一键清错」「复位恢复」「重探视觉」修完会自动补查刷新。' },
      { title: '4. 看到绿标再放上启停区', desc: '全项 PASS（或确认非关键项如未接独立 QR 串口）后即可移车进启停区等待发车。' },
    ],
    troubles: [
      { symptom: '「半错峰收拢」按钮点不动', cause: '航模遥控器处于接管/急停态', fix: '先将 HT-10A 拨回 AUTO 档释放最高控制权，按钮会自动恢复可点。' },
      { symptom: '提示「齿条未收回」红警', cause: '雷达维护伸出调平后忘记缩回', fix: '点击右侧「收回检录」按钮，等待约 0.5 秒确认自动复查变为已收回。' },
      { symptom: '视觉提示「自动曝光未锁」', cause: 'ISP 自动曝光仍为开启态', fix: '切到 WS-02 视觉 → ISP 页关闭自动曝光并锁定手动值，防现场顶灯闪烁。' },
    ],
  },
  'match-blackbox': {
    badge: 'WS-04 · 黑匣子',
    title: '整圈赛程时间轴黑匣子录制与异常回放',
    subtitle: '把底盘、视觉、机械臂与异常打点压进一条时间轴，跑完 30 秒直接定位卡顿与翻车点。',
    diagram: <BlackboxDiagram />,
    steps: [
      { title: '1. 自动 + 手动双触发录制', desc: '默认勾选「自动录包」：车辆进入 RUNNING 自动开录、完赛退出自动封包；后台全局订阅，切到任何工作台都不会丢帧。' },
      { title: '2. 离车也能点「示范」熟悉', desc: '未连车时点击「载入示范」，立刻生成 54s 2027 整圈 4 泳道甘特图，体验异常打点与瓶颈统计。' },
      { title: '3. 点击色块与红/黄打点查详情', desc: '下方详情条会精准展示该区间/打点的触发时间、原因与建议（软墙拦截 / 欠压 / NACK / 遥控接管 / 阻塞超 1.5s）。' },
      { title: '4. 导出 JSON 跨组复盘', desc: '点「导出」生成 ~60~150KB 的轻量 JSON 发给视觉或电控同学，对方点「导入」即可原样复现时间轴。' },
    ],
    troubles: [
      { symptom: '跑完发现时间轴是空的', cause: '自动录包未勾或下位机未上报 phase=2', fix: '确认勾选「自动录包」，或发车前手动点击一次「开始录制」。' },
      { symptom: '出现「阻塞超 1.5s」黄三角', cause: 'FSM 长时间停在某个等待条件', fix: '点开该三角看 blocked_by 字段（如 WAIT_ARM_OFFSET 通常是视觉反光丢目标）。' },
      { symptom: '出现「SCARA 软墙」红点', cause: '200Hz 防撞保护拦截了越界轨迹', fix: '结合同时间点的底盘停靠位姿，排查是不是停车位置偏前/偏远导致机械臂超伸。' },
    ],
  },
  'manual-rc-sbus': {
    badge: 'WS-05 · 遥控',
    title: 'HT-10A SBUS 10 通道监视 & 键盘/小陀螺应急挪车',
    subtitle: '硬件遥控器拥有全车最高权限；等待或验收 SBUS-A 期间，也可用键盘 WASD / 方向垫安全挪车入框。',
    diagram: <ManualRcSbusDiagram />,
    steps: [
      { title: '1. 确认 H7 在线与写主控权', desc: '先在 WS-01 连接 H7（直连 COM 或树莓派远程 WS 桥）；如当前为「只读围观」态，点右上角「接管主控」后方可驱动底盘。' },
      { title: '2. 开启 SBUS 5Hz 通道验收', desc: '右侧点「5Hz 实时监视」核对新映射：左杆 CH3 前后 / CH4 横移 (±6%)，右杆 CH1 转向 (±6%) / CH2 实时增减速或陀螺调速 (±15% 死区，普通车体 0.25×~1.8×，陀螺 ±1.00 r/s 或静止点动 ≤1.50 r/s)，以及 VRA/VRB 与 rx_inv。' },
      { title: '3. 启用键盘 WASD 或鼠标点动', desc: '打开「启用键盘遥控」后按 W/S/A/D 平移、Q/E 旋转、Space 一键急停；精细微调入启停区可用屏幕方向垫短按，松手立即补发 0 速。' },
      { title: '4. 小陀螺模式安全使用', desc: '切入「逆/顺时针小陀螺」时自动锁定当前航向为正前基准，且默认转速为 0（防突然甩头）；缓慢拉动陀螺角速滑块即可边自转边平移。' },
    ],
    troubles: [
      { symptom: '切入 RC_MANUAL 后推杆车不动', cause: '触发了固件切入回中防暴走锁', fix: '先松开左右摇杆让 CH3 / CH4 / CH1 均回到 ±6% 死区内，解锁后即可正常输出。' },
      { symptom: '按键没反应且弹 manual_vel_blocked', cause: '车辆在自动跑图或硬件遥控器已接管', fix: '核对顶部控制权徽章：若为 RC_MANUAL / RC_ESTOP 需先将实体遥控器拨回 AUTO。' },
      { symptom: '切窗口或点输入框时车立刻停了', cause: '安全机制自动触发失焦/切页急停', fix: '这是防误触保护（含 450ms 看门狗），重新点回页面且焦点不在输入框即可继续操控。' },
      { symptom: 'SBUS 通道全灰或显示离线', cause: '接收机未上电或反相配置不匹配', fix: '检查 SBUS-A 供电与串口接线，观察 rx_inv 与 frames 计数是否随拨杆递增。' },
    ],
  },
};

export interface ModuleManualButtonProps {
  manualId: ModuleManualId;
  compact?: boolean;
  darkHeader?: boolean;
  className?: string;
}

/**
 * 统一的模块内嵌 [? 说明] 构成主义图文说明书触发钮（Portal 挂载，防任意父容器裁切）
 */
export const ModuleManualButton: React.FC<ModuleManualButtonProps> = ({
  manualId,
  compact = true,
  darkHeader = false,
  className = '',
}) => {
  const [open, setOpen] = useState(false);
  const spec = MANUAL_SPECS[manualId];

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const btnStyle: React.CSSProperties = darkHeader
    ? {
        backgroundColor: 'transparent',
        borderColor: 'var(--color-gold)',
        color: 'var(--color-gold)',
      }
    : {
        backgroundColor: 'var(--bg-elevated)',
        borderColor: 'var(--border-strong)',
        color: 'var(--text-primary)',
      };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`border-[2px] inline-flex items-center gap-0.5 font-black cursor-pointer shrink-0 transition-opacity hover:opacity-85 ${
          compact ? 'px-1.5 py-0.5 text-[9px]' : 'px-2 py-1 text-[10.5px]'
        } ${className}`}
        style={btnStyle}
        title={`打开「${spec.title}」图文说明书`}
      >
        <HelpCircle className={compact ? 'w-2.5 h-2.5' : 'w-3.5 h-3.5'} />
        <span>说明</span>
      </button>

      {open &&
        createPortal(
          <div
            className="fixed inset-0 z-[9999] flex items-center justify-center p-4"
            style={{ backgroundColor: 'rgba(10, 10, 10, 0.72)' }}
            onClick={() => setOpen(false)}
          >
            <div
              className="w-full max-w-[660px] max-h-[88vh] border-[3px] flex flex-col overflow-hidden"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-strong)',
                boxShadow: '6px 6px 0 var(--color-ink)',
                color: 'var(--text-primary)',
              }}
              onClick={(e) => e.stopPropagation()}
            >
              {/* 墨黑红边弹窗报头 */}
              <div
                className="px-3.5 py-2 border-b-[3px] flex items-center justify-between gap-2 shrink-0"
                style={{
                  backgroundColor: 'var(--color-ink)',
                  borderBottomColor: 'var(--color-poster-red)',
                  color: 'var(--color-aged-paper)',
                }}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="px-1.5 py-0.5 font-display text-[9.5px] font-black shrink-0 con-angle-neg3"
                    style={{ backgroundColor: 'var(--color-poster-red)', color: 'var(--color-aged-paper)' }}
                  >
                    {spec.badge}
                  </span>
                  <BookOpen className="w-4 h-4 shrink-0" style={{ color: 'var(--color-gold)' }} />
                  <span className="font-display font-black text-sm truncate">{spec.title}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="p-1 border cursor-pointer shrink-0"
                  style={{ borderColor: 'var(--color-gold)', color: 'var(--color-gold)' }}
                  aria-label="关闭说明书"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* 滚动正文：副标 + 矢量图解 + 分步 SOP + 排错速查 */}
              <div className="p-3.5 overflow-y-auto space-y-3 text-xs">
                <div
                  className="px-2.5 py-1.5 border-l-4 text-[11px] font-bold"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderLeftColor: 'var(--color-poster-red)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  {spec.subtitle}
                </div>

                {/* 内联 SVG 原理/流程示意图 */}
                <div className="space-y-1">
                  <div className="text-[10px] font-display font-black tracking-wider" style={{ color: 'var(--text-muted)' }}>
                    图示速览
                  </div>
                  {spec.diagram}
                </div>

                {/* 分步操作 SOP */}
                <div className="space-y-1.5">
                  <div className="text-[10px] font-display font-black tracking-wider" style={{ color: 'var(--text-muted)' }}>
                    分步操作流程
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {spec.steps.map((s) => (
                      <div
                        key={s.title}
                        className="p-2 border-2"
                        style={{
                          backgroundColor: 'var(--bg-elevated)',
                          borderColor: 'var(--border-strong)',
                        }}
                      >
                        <div className="font-black text-[11px] mb-0.5" style={{ color: 'var(--accent-text)' }}>
                          {s.title}
                        </div>
                        <div className="text-[10.5px] leading-relaxed" style={{ color: 'var(--text-primary)' }}>
                          {s.desc}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* 常见排错表 */}
                <div className="space-y-1">
                  <div className="text-[10px] font-display font-black tracking-wider" style={{ color: 'var(--text-muted)' }}>
                    常见排错速查
                  </div>
                  <div className="border-2 divide-y" style={{ borderColor: 'var(--border-strong)' }}>
                    {spec.troubles.map((t) => (
                      <div
                        key={t.symptom}
                        className="px-2.5 py-1.5 grid grid-cols-1 sm:grid-cols-12 gap-1.5 text-[10.5px]"
                        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                      >
                        <div className="sm:col-span-4 font-black" style={{ color: 'var(--danger)' }}>
                          {t.symptom}
                        </div>
                        <div className="sm:col-span-3" style={{ color: 'var(--text-secondary)' }}>
                          {t.cause}
                        </div>
                        <div className="sm:col-span-5 font-semibold" style={{ color: 'var(--text-primary)' }}>
                          {t.fix}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
