import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { WorkbenchRole } from './types';
import { AppToastProvider, useAppToast } from './contexts/AppToastContext';
import { CommProvider } from './contexts/CommContext';
import { PlannerProvider } from './contexts/PlannerContext';
import SectionErrorBoundary from './components/SectionErrorBoundary';
import './index.css';

// 双入口物理隔离懒加载：?mode=pi 赛场轻壳绝不加载 PC 调试模块，反之亦然
const PiCockpitApp = React.lazy(() => import('./apps/PiCockpitApp'));
const PcStudioApp = React.lazy(() => import('./apps/PcStudioApp'));

const WORKBENCH_ROLE_KEY = 'gc2027_workbench_role_v1';
const PERF_LITE_KEY = 'gc2027_perf_lite_v1';

/** 仅在真正低配 ARM Linux 树莓派硬件或显式 ?perf=lite 时默认开启省电静音，PC 端预览 PI 保留全部 P5 动效 */
function isLowPowerPiHardware(): boolean {
  try {
    if (new URLSearchParams(window.location.search).get('perf') === 'lite') return true;
    const ua = navigator.userAgent || '';
    return /linux/i.test(ua) && /(arm|aarch64|raspberry)/i.test(ua);
  } catch {
    return false;
  }
}

function syncPerfLiteForRole(role: WorkbenchRole) {
  try {
    if (role === 'pi') {
      document.documentElement.classList.toggle('perf-lite', isLowPowerPiHardware());
    } else {
      const userSavedLite = localStorage.getItem(PERF_LITE_KEY) === '1';
      document.documentElement.classList.toggle('perf-lite', userSavedLite);
    }
  } catch {
    // ignore
  }
}

function getInitialWorkbenchRole(): WorkbenchRole {
  try {
    const q = new URLSearchParams(window.location.search).get('mode');
    if (q === 'pi' || q === 'pc') return q;
    const saved = localStorage.getItem(WORKBENCH_ROLE_KEY);
    if (saved === 'pi' || saved === 'pc') return saved;
  } catch {
    // ignore
  }
  return 'pc';
}

const RoleRouter: React.FC = () => {
  const { pushToast } = useAppToast();
  const [role, setRole] = useState<WorkbenchRole>(getInitialWorkbenchRole);

  useEffect(() => {
    syncPerfLiteForRole(role);
  }, [role]);

  const handleSwitchRole = useCallback(
    (nextRole: WorkbenchRole) => {
      syncPerfLiteForRole(nextRole);
      setRole(nextRole);
      try {
        localStorage.setItem(WORKBENCH_ROLE_KEY, nextRole);
      } catch {
        // ignore
      }
      if (nextRole === 'pi') {
        pushToast('已切入「Raspberry Pi 7 寸零触控赛场驾驶舱」', 'info');
      } else {
        pushToast('已切入「PC 工程调试工作台」', 'info');
      }
    },
    [pushToast]
  );

  return (
    <CommProvider workbenchRole={role}>
      <Suspense
        fallback={
          <div
            className="h-screen w-screen flex items-center justify-center text-xs"
            style={{ backgroundColor: 'var(--bg-app)', color: 'var(--text-muted)' }}
          >
            {role === 'pi' ? '正在启动 Pi 赛场零触控驾驶舱…' : '正在加载 GC-2027 工程工作台…'}
          </div>
        }
      >
        {role === 'pi' ? (
          <SectionErrorBoundary name="Pi 赛场驾驶舱">
            <PiCockpitApp onSwitchRole={handleSwitchRole} />
          </SectionErrorBoundary>
        ) : (
          <SectionErrorBoundary name="PC 工程工作台">
            <PlannerProvider>
              <PcStudioApp onSwitchRole={handleSwitchRole} />
            </PlannerProvider>
          </SectionErrorBoundary>
        )}
      </Suspense>
    </CommProvider>
  );
};

const App: React.FC = () => {
  return (
    <AppToastProvider>
      <RoleRouter />
    </AppToastProvider>
  );
};

export default App;
