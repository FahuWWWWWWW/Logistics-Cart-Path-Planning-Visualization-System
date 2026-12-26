import React, { createContext, useContext, useMemo } from 'react';
import { useRoutePlanner } from '../hooks/useRoutePlanner';
import { usePlayback } from '../hooks/usePlayback';

export interface PlannerContextValue {
  planner: ReturnType<typeof useRoutePlanner>;
  playback: ReturnType<typeof usePlayback>;
}

const PlannerContext = createContext<PlannerContextValue | null>(null);

export const PlannerProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const planner = useRoutePlanner();
  const playback = usePlayback(planner.segments, planner.trajectories, planner.selectedSegmentIndex);

  const value = useMemo(() => ({ planner, playback }), [planner, playback]);
  return <PlannerContext.Provider value={value}>{children}</PlannerContext.Provider>;
};

export function usePlannerContext(): PlannerContextValue {
  const ctx = useContext(PlannerContext);
  if (!ctx) {
    throw new Error('usePlannerContext 必须在 PlannerProvider 内部调用');
  }
  return ctx;
}
