import { describe, expect, it } from 'vitest';
import {
  buildCyqmGrid5x5Cells,
  CYQM_GRID_TO_EDGE,
  cyqmRadarToWorld,
  EDGE_TO_CYQM_GRID,
  generateMockCyqmScan,
  mapCyqmScanToField,
  worldToCyqmRadar,
} from '../src/core/cyqmLidar';
import { TOPO_EDGES } from '../src/core/constants';

describe('CYQM 雷达坐标系转置与 5×5 蛇形格 ↔ 12 走廊边映射', () => {
  it('严格满足雷达坐标系到我方场地世界系的 X/Y 转置映射', () => {
    // 官方手册 V1.3：启停区1=(150,2250) -> 我方右下 P1=(2.250,0.150)
    expect(cyqmRadarToWorld(150, 2250)).toEqual({ x: 2.25, y: 0.15 });
    // 官方手册 V1.3：启停区2=(150,150) -> 我方左下 P2=(0.150,0.150)
    expect(cyqmRadarToWorld(150, 150)).toEqual({ x: 0.15, y: 0.15 });
    // 互逆校验
    expect(worldToCyqmRadar({ x: 1.625, y: 0.25 })).toEqual({ x_mm: 250, y_mm: 1625 });
  });

  it('全部 12 条走廊边与 12 个奇数蛇形方格一一对应且无重复', () => {
    const cells = buildCyqmGrid5x5Cells();
    expect(cells).toHaveLength(25);
    const mappedEdges = Object.values(CYQM_GRID_TO_EDGE);
    expect(mappedEdges).toHaveLength(12);
    expect(new Set(mappedEdges).size).toBe(12);
    for (const edge of TOPO_EDGES) {
      const grid = EDGE_TO_CYQM_GRID[edge.id];
      expect(grid % 2).toBe(1);
      expect(CYQM_GRID_TO_EDGE[grid]).toBe(edge.id);
    }
  });

  it('双保险映射：奇数方格直映 + 0xFF 区外按转置坐标兜底 + 自动过滤固定加工台格', () => {
    const res = mapCyqmScanToField(
      {
        zone: 1,
        scan_seq: 9,
        ok: 1,
        grids: [3, 6, 255],
        obs: [
          { x_mm: 250, y_mm: 1625, grid: 3, conf: 96, hits: 14 }, // H-I
          { x_mm: 780, y_mm: 1620, grid: 6, conf: 99, hits: 14 }, // 固定加工台，应过滤
          { x_mm: 2080, y_mm: 775, grid: 255, conf: 88, hits: 12 }, // 0xFF 兜底落入 A-B
        ],
      },
      'parking1'
    );

    expect(res.blockedEdges).toEqual(['H-I', 'A-B']);
    expect(res.items).toHaveLength(2);
    expect(res.items[0].matchSource).toBe('grid');
    expect(res.items[1].matchSource).toBe('coord');
    expect(res.topologyConnected).toBe(true);
    expect(res.warning).toBeNull();
  });

  it('离线模拟扫描生成合法且拓扑连通的 2 障碍 CYQM 报文', () => {
    const mock = generateMockCyqmScan('parking1', 1, 2);
    expect(mock.zone).toBe(1);
    expect(mock.obs).toHaveLength(2);
    const mapped = mapCyqmScanToField(mock, 'parking1');
    expect(mapped.blockedEdges).toHaveLength(2);
    expect(mapped.topologyConnected).toBe(true);
  });
});
