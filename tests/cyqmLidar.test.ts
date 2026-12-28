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

  it('5×5 参考格严格对齐真实赛场 550/450/400/450/550mm 且 12 走廊奇数格无重复', () => {
    const cells = buildCyqmGrid5x5Cells();
    expect(cells).toHaveLength(25);
    // 验证 #6/#8/#16/#18 四个加工台格正好与实体 450×450mm 禁区台零误差重合
    const table3 = cells.find((c) => c.grid === 8)!;
    expect([table3.xMin, table3.xMax, table3.yMin, table3.yMax]).toEqual([0.55, 1.0, 0.55, 1.0]);
    const center12 = cells.find((c) => c.grid === 12)!;
    expect([center12.xMin, center12.xMax, center12.yMin, center12.yMax]).toEqual([1.0, 1.4, 1.0, 1.4]);

    const mappedEdges = Object.values(CYQM_GRID_TO_EDGE);
    expect(mappedEdges).toHaveLength(12);
    expect(new Set(mappedEdges).size).toBe(12);
    for (const edge of TOPO_EDGES) {
      const grid = EDGE_TO_CYQM_GRID[edge.id];
      expect(grid % 2).toBe(1);
      expect(CYQM_GRID_TO_EDGE[grid]).toBe(edge.id);
    }
  });

  it('毫米坐标真值优先：即使启明按480mm错把外道(x=0.51m)误标为加工台格#8，仍精确命中 D-G 不漏报', () => {
    const res = mapCyqmScanToField(
      {
        zone: 1,
        scan_seq: 9,
        ok: 1,
        grids: [3, 6, 8, 255],
        obs: [
          { x_mm: 250, y_mm: 1625, grid: 3, conf: 96, hits: 14 }, // H-I 真实坐标
          { x_mm: 780, y_mm: 1620, grid: 6, conf: 99, hits: 14 }, // 真正落在禁区4(1.40~1.85, 0.55~1.00)内，过滤
          { x_mm: 780, y_mm: 510, grid: 8, conf: 93, hits: 13 },  // 启明480mm误标#8，但真实世界x=0.510m在D-G外道！必须命中D-G
          { x_mm: 2080, y_mm: 775, grid: 255, conf: 88, hits: 12 }, // 0xFF 命中 A-B
        ],
      },
      'parking1'
    );

    expect(res.blockedEdges).toEqual(['H-I', 'D-G', 'A-B']);
    expect(res.items).toHaveLength(3);
    expect(res.items.every((it) => it.matchSource === 'coord')).toBe(true);
    expect(res.topologyConnected).toBe(true);
    expect(res.warning).toBeNull();
  });

  it('纯方格模式（无 obs 坐标时）兼容按 CYQM 奇数格直映并过滤固定加工台格', () => {
    const res = mapCyqmScanToField(
      { zone: 1, scan_seq: 10, ok: 1, grids: [3, 6, 21], obs: [] },
      'parking1'
    );
    expect(res.blockedEdges).toEqual(['H-I', 'A-B']);
    expect(res.items.every((it) => it.matchSource === 'grid')).toBe(true);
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
