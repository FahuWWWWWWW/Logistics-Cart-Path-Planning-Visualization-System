import { useState } from 'react';
import { GrabRecord, PlaceRecord } from '../utils/taskCode';

export interface RaceStats {
  grabCount: number;
  placeCount: number;
  ringScore: number;
  total: number;
  timeStart: number;
  timeEnd: number;
  grabRecords: GrabRecord[];
  placeRecords: PlaceRecord[];
}

const initialStats: RaceStats = {
  grabCount: 0,
  placeCount: 0,
  ringScore: 0,
  total: 0,
  timeStart: 0,
  timeEnd: 0,
  grabRecords: [],
  placeRecords: [],
};

export function useRaceStats() {
  const [stats, setStats] = useState<RaceStats>(initialStats);
  return { stats, setStats };
}
