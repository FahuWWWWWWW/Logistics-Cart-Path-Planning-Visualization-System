import React, { Suspense, useCallback, useState } from 'react';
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

  const handleSwitchRole = useCallback(
    (nextRole: WorkbenchRole) => {
      setRole(nextRole);
      try {
        localStorage.setItem(WORKBENCH_ROLE_KEY, nextRole);
      } catch {
        // ignore
      }
      if (nextRole === 'pi') {
        document.documentElement.classList.add('perf-lite');
        pushToast('已切入「Raspberry Pi 7 寸零触控赛场轻壳」（已隔离 PC 调试模块）', 'info');
      } else {
        pushToast('已切入「PC 工程调试工作台」', 'info');
      }
    },
    [pushToast]
  );

  return (
    <CommProvider>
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
