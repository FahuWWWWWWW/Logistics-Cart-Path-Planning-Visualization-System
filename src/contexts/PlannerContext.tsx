import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { useRoutePlanner } from '../hooks/useRoutePlanner';
import { usePlayback } from '../hooks/usePlayback';
import {
  clearScaraManifestStorage,
  computeDwellBackfillPlan,
  DwellBackfillPlan,
  loadScaraManifestFromStorage,
  parseScaraManifest,
  saveScaraManifestToStorage,
  ScaraActionsManifest,
} from '../core/scaraManifest';

export interface PlannerContextValue {
  planner: ReturnType<typeof useRoutePlanner>;
  playback: ReturnType<typeof usePlayback>;
  scaraManifest: ScaraActionsManifest | null;
  scaraAllowFallback: boolean;
  setScaraAllowFallback: (allow: boolean) => void;
  importScaraManifestText: (
    rawText: string
  ) => { ok: true; manifest: ScaraActionsManifest } | { ok: false; error: string };
  clearScaraManifest: () => void;
  applyScaraDwellBackfill: () => DwellBackfillPlan | null;
}

const PlannerContext = createContext<PlannerContextValue | null>(null);

export const PlannerProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const planner = useRoutePlanner();
  const playback = usePlayback(planner.segments, planner.trajectories, planner.selectedSegmentIndex);
  const [scaraManifest, setScaraManifest] = useState<ScaraActionsManifest | null>(() =>
    loadScaraManifestFromStorage()
  );
  const [scaraAllowFallback, setScaraAllowFallback] = useState<boolean>(true);

  const importScaraManifestText = useCallback((rawText: string) => {
    const res = parseScaraManifest(rawText);
    if (res.ok) {
      setScaraManifest(res.manifest);
      saveScaraManifestToStorage(res.manifest);
    }
    return res;
  }, []);

  const clearScaraManifest = useCallback(() => {
    setScaraManifest(null);
    clearScaraManifestStorage();
  }, []);

  const applyScaraDwellBackfill = useCallback((): DwellBackfillPlan | null => {
    if (!scaraManifest) return null;
    const plan = computeDwellBackfillPlan(planner.segments, scaraManifest, scaraAllowFallback);
    if (plan.updates.length > 0) {
      planner.batchUpdateSegmentDwells(
        plan.updates.map((u) => ({ segIdx: u.segIdx, dwellMs: u.newDwellMs }))
      );
    }
    return plan;
  }, [scaraManifest, scaraAllowFallback, planner]);

  const value = useMemo(
    () => ({
      planner,
      playback,
      scaraManifest,
      scaraAllowFallback,
      setScaraAllowFallback,
      importScaraManifestText,
      clearScaraManifest,
      applyScaraDwellBackfill,
    }),
    [
      planner,
      playback,
      scaraManifest,
      scaraAllowFallback,
      importScaraManifestText,
      clearScaraManifest,
      applyScaraDwellBackfill,
    ]
  );
  return <PlannerContext.Provider value={value}>{children}</PlannerContext.Provider>;
};

export function usePlannerContext(): PlannerContextValue {
  const ctx = useContext(PlannerContext);
  if (!ctx) {
    throw new Error('usePlannerContext 必须在 PlannerProvider 内部调用');
  }
  return ctx;
}
