import { describe, expect, it } from 'vitest';
import {
  BUILTIN_SCARA_ACTIONS,
  validateActionStepsSafety,
} from '../src/core/scaraActionLibrary';

describe('scaraActionLibrary: 16 组分类基础动作库与安全预检', () => {
  it('内置动作库总数 16 组，4 分类严格为 4 / 3 / 6 / 3', () => {
    expect(BUILTIN_SCARA_ACTIONS).toHaveLength(16);
    expect(BUILTIN_SCARA_ACTIONS.filter((a) => a.group === 'mission')).toHaveLength(4);
    expect(BUILTIN_SCARA_ACTIONS.filter((a) => a.group === 'turntable')).toHaveLength(3);
    expect(BUILTIN_SCARA_ACTIONS.filter((a) => a.group === 'rings')).toHaveLength(6);
    expect(BUILTIN_SCARA_ACTIONS.filter((a) => a.group === 'basic')).toHaveLength(3);
  });

  it('mission 组精确映射板载 run_action 0..3，折展动作映射原生 fold/unfold', () => {
    const missionIds = BUILTIN_SCARA_ACTIONS.filter((a) => a.group === 'mission').map((a) =>
      a.nativeExec?.kind === 'run_action' ? a.nativeExec.actionId : -1
    );
    expect(missionIds).toEqual([0, 1, 2, 3]);

    const fold = BUILTIN_SCARA_ACTIONS.find((a) => a.id === '__builtin_fold_cage');
    const unfold = BUILTIN_SCARA_ACTIONS.find((a) => a.id === '__builtin_unfold_stagger');
    expect(fold?.nativeExec).toEqual({ kind: 'fold' });
    expect(unfold?.nativeExec).toEqual({ kind: 'unfold' });
  });

  it('16 组动作全部通过运动学可达性与连杆净空安全预检', () => {
    for (const act of BUILTIN_SCARA_ACTIONS) {
      const check = validateActionStepsSafety(act);
      expect(check.ok, `${act.name} 预检失败: ${JSON.stringify(check.badSteps)}`).toBe(true);
      expect(check.badSteps).toHaveLength(0);
    }
  });
});
