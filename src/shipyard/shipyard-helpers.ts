// 海军造船局纯数学辅助：新增炮塔智能寻位 & 甲板干涉冲突一键自动修复（零 Babylon/React 依赖，便于单测）。
import { checkShipDeckInterference } from "../ship/deck-layout";
import type { ShipClassSpec, ShipTurretSpec } from "../ship/ship-class";

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function roundUpStep(v: number, step: number): number {
  return Math.round(Math.ceil(v / step) * step * 10) / 10;
}

/** 沿甲板纵轴搜索首个无穿模干涉的炮塔安装位置（优先平甲板，其次背负抬升） */
export function findSmartTurretMount(spec: ShipClassSpec): ShipTurretSpec {
  const last = spec.turrets.at(-1);
  const templateScale = last?.scale ?? 1;
  const templateVariant = last?.variant ?? "single127";
  const templateTurnRate = last?.turnRateScale ?? 1;

  // 采样候选位置：从舰首到舰尾覆盖全甲板，优先平甲板，其次逐级尝试背负抬升
  const candidates: number[] = [];
  for (let offset = 0.44; offset >= -0.46; offset -= 0.02) {
    candidates.push(round3(offset));
  }

  for (const lift of [0, 3.6, 5.4, 7.2]) {
    for (const offsetRatio of candidates) {
      const mount: ShipTurretSpec = {
        offsetRatio,
        scale: templateScale,
        variant: templateVariant,
        halfArcDeg: 126,
        turnRateScale: templateTurnRate,
        facing: offsetRatio >= 0 ? "forward" : "aft",
        ...(lift > 0 ? { zLift: lift, pedestal: "auto" as const } : {}),
      };
      if (checkShipDeckInterference({ ...spec, turrets: [...spec.turrets, mount] }).ok) {
        return mount;
      }
    }
  }

  const fallbackOffset = last ? Math.max(-0.44, Math.min(0.42, round3(last.offsetRatio - 0.1))) : 0.2;
  return {
    offsetRatio: fallbackOffset,
    scale: templateScale,
    variant: templateVariant,
    halfArcDeg: 126,
    turnRateScale: templateTurnRate,
    facing: fallbackOffset >= 0 ? "forward" : "aft",
  };
}

/** 针对当前首个甲板干涉冲突执行自动修复（背负净空不足自动抬升 zLift，穿模重叠自动就近挪位） */
export function autoFixDeckConflict(spec: ShipClassSpec): { spec: ShipClassSpec; fixed: boolean } {
  const check = checkShipDeckInterference(spec);
  if (check.ok || check.conflicts.length === 0) return { spec, fixed: false };

  const first = check.conflicts[0];
  const idx = first.turretIndex;
  const mount = spec.turrets[idx];
  if (!mount) return { spec, fixed: false };

  if (first.kind === "superfiring_clearance") {
    const req = Number(first.messageParams.requiredLift ?? 0);
    const nextLift = Math.min(10, Math.max(0.6, roundUpStep(req + 0.2, 0.2)));
    const nextTurrets = [...spec.turrets];
    nextTurrets[idx] = {
      ...mount,
      zLift: nextLift,
      pedestal: mount.mountOn ? mount.pedestal : "auto",
    };
    return { spec: { ...spec, turrets: nextTurrets }, fixed: true };
  }

  // turret_overlap 或 module_overlap：以当前 offsetRatio 为中心向两侧搜索最近无冲突位
  for (let delta = 0.015; delta <= 0.45; delta += 0.015) {
    for (const sign of [1, -1] as const) {
      const candidateRatio = round3(mount.offsetRatio + sign * delta);
      if (candidateRatio < -0.46 || candidateRatio > 0.44) continue;
      const nextTurrets = [...spec.turrets];
      nextTurrets[idx] = { ...mount, offsetRatio: candidateRatio };
      const nextCheck = checkShipDeckInterference({ ...spec, turrets: nextTurrets });
      if (nextCheck.conflicts.length < check.conflicts.length) {
        return { spec: { ...spec, turrets: nextTurrets }, fixed: true };
      }
    }
  }

  return { spec, fixed: false };
}
