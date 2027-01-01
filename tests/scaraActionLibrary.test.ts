import { describe, expect, it } from 'vitest';
import {
  BUILTIN_SCARA_ACTIONS,
  createCustomScaraAction,
  normalizeCustomSteps,
  validateActionStepsSafety,
} from '../src/core/scaraActionLibrary';

describe('scaraActionLibrary: 22 组全中文 5 分类动作库与自定义编辑预检', () => {
  it('内置动作库总数 22 组，5 分类严格为 4 / 4 / 10 / 2 / 2 且全部中文命名', () => {
    expect(BUILTIN_SCARA_ACTIONS).toHaveLength(22);
    expect(BUILTIN_SCARA_ACTIONS.filter((a) => a.group === 'onboard')).toHaveLength(4);
    expect(BUILTIN_SCARA_ACTIONS.filter((a) => a.group === 'safety')).toHaveLength(4);
    expect(BUILTIN_SCARA_ACTIONS.filter((a) => a.group === 'single')).toHaveLength(10);
    expect(BUILTIN_SCARA_ACTIONS.filter((a) => a.group === 'calib')).toHaveLength(2);
    expect(BUILTIN_SCARA_ACTIONS.filter((a) => a.group === 'finals')).toHaveLength(2);
    for (const act of BUILTIN_SCARA_ACTIONS) {
      expect(/[\u4e00-\u9fa5]/.test(act.name), `${act.id} 名称应包含中文: ${act.name}`).toBe(true);
    }
  });

  it('onboard 组精确映射板载 run_action 0..3，半错峰折展映射原生 fold/unfold 且耗时约 1.31s', () => {
    const onboardIds = BUILTIN_SCARA_ACTIONS.filter((a) => a.group === 'onboard').map((a) =>
      a.nativeExec?.kind === 'run_action' ? a.nativeExec.actionId : -1
    );
    expect(onboardIds).toEqual([0, 1, 2, 3]);

    const fold = BUILTIN_SCARA_ACTIONS.find((a) => a.id === '__builtin_fold_cage');
    const unfold = BUILTIN_SCARA_ACTIONS.find((a) => a.id === '__builtin_unfold_stagger');
    expect(fold?.nativeExec).toEqual({ kind: 'fold' });
    expect(unfold?.nativeExec).toEqual({ kind: 'unfold' });
    expect(fold?.estDurationMs).toBeLessThanOrEqual(1400);
    expect(unfold?.estDurationMs).toBeLessThanOrEqual(1400);
  });

  it('22 组内置动作全部通过运动学可达性与连杆净空安全预检', () => {
    for (const act of BUILTIN_SCARA_ACTIONS) {
      const check = validateActionStepsSafety(act);
      expect(check.ok, `${act.name} 预检失败: ${JSON.stringify(check.badSteps)}`).toBe(true);
      expect(check.badSteps).toHaveLength(0);
    }
  });

  it('自定义动作组支持创建、步骤归一化与越界点拦截', () => {
    const custom = createCustomScaraAction('临场测试');
    expect(custom.group).toBe('finals');
    expect(custom.source).toBe('custom');
    expect(custom.steps.length).toBeGreaterThanOrEqual(2);
    expect(validateActionStepsSafety(custom).ok).toBe(true);

    const normalized = normalizeCustomSteps([
      { ...custom.steps[0], step: 9, traySlot: 2, trayServoDeg: 0, x_mm: 12.345, y_mm: 245.678 },
      { ...custom.steps[1], step: 99, traySlot: 3, trayServoDeg: 0, x_mm: 450, y_mm: 450 },
    ]);
    expect(normalized[0].step).toBe(1);
    expect(normalized[0].trayServoDeg).toBe(180);
    expect(normalized[0].x_mm).toBe(12.3);
    expect(normalized[1].step).toBe(2);
    expect(normalized[1].trayServoDeg).toBe(270);

    const badCheck = validateActionStepsSafety({ ...custom, steps: normalized });
    expect(badCheck.ok).toBe(false);
    expect(badCheck.badSteps.some((b) => b.step === 2)).toBe(true);
  });
});
