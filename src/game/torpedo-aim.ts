// 鱼雷瞄准状态（E 模式单船视角 & 常规模式选中舰船共用）：
// 首次按 T 进入瞄准并临时暂停目标舰船的自动鱼雷；
// 再次按 T 发射全部鱼雷并恢复原有自动状态；右键取消瞄准并恢复原有自动状态。
import { getAutoTorpedoEnabled } from "./Game";
import type { Ship } from "../ship/ship";

let aimingActive = false;
let aimPoint: { x: number; y: number } | null = null;
let targetShips: Ship[] = [];
const heldShips = new Set<Ship>();
let cancelHintPulseUntil = 0;

const CANCEL_PULSE_DURATION_MS = 900;
const CANCEL_PULSE_STEP_MS = 225;

export function triggerTorpedoCancelHintPulse(): void {
  if (!aimingActive) return;
  cancelHintPulseUntil = performance.now() + CANCEL_PULSE_DURATION_MS;
}

export function isTorpedoCancelHintPulsing(): boolean {
  if (!aimingActive || cancelHintPulseUntil <= 0) return false;
  const remaining = cancelHintPulseUntil - performance.now();
  if (remaining <= 0) {
    cancelHintPulseUntil = 0;
    return false;
  }
  const elapsed = CANCEL_PULSE_DURATION_MS - remaining;
  return Math.floor(elapsed / CANCEL_PULSE_STEP_MS) % 2 === 0;
}

export function isTorpedoAiming(): boolean {
  return aimingActive;
}

export function getTorpedoAimPoint(): { x: number; y: number } | null {
  return aimPoint;
}

export function getTorpedoAimShips(): readonly Ship[] {
  return targetShips;
}

export function setTorpedoAimPoint(x: number, y: number): void {
  if (!aimingActive) return;
  aimPoint = { x, y };
}

export function cancelTorpedoAim(): void {
  aimingActive = false;
  aimPoint = null;
  targetShips = [];
  cancelHintPulseUntil = 0;
  for (const ship of heldShips) {
    ship.manualTorpedoHold = false;
  }
  heldShips.clear();
}

export type TorpedoAimEnterResult = "entered" | "no-torpedo" | "empty";

export function enterTorpedoAim(ships: readonly Ship[], x: number, y: number): TorpedoAimEnterResult {
  const aliveShips = ships.filter((ship) => ship.alive);
  if (aliveShips.length === 0) return "empty";

  const alive = aliveShips.filter((ship) => ship.torpedoSalvoMax > 0);
  if (alive.length === 0) return "no-torpedo";

  cancelTorpedoAim();
  aimingActive = true;
  aimPoint = { x, y };
  targetShips = alive;

  if (getAutoTorpedoEnabled()) {
    for (const ship of alive) {
      if (!ship.manualTorpedoHold) {
        ship.manualTorpedoHold = true;
        heldShips.add(ship);
      }
    }
  }
  return "entered";
}

export function confirmTorpedoAim(x: number, y: number): boolean {
  if (!aimingActive) return false;
  let anyFired = false;
  for (const ship of targetShips) {
    if (!ship.alive || ship.torpedoSalvoMax <= 0 || ship.torpCD > 0) continue;
    if (ship.fireManualTorpedo(x, y, ship.torpedoSalvoMax, true)) {
      anyFired = true;
    }
  }
  if (!anyFired) return false;
  cancelTorpedoAim();
  return true;
}

export function syncTorpedoAim(currentShips: readonly Ship[]): void {
  if (!aimingActive) return;
  const activeSet = new Set(currentShips);
  const nextTargets: Ship[] = [];
  for (const ship of targetShips) {
    if (ship.alive && activeSet.has(ship)) {
      nextTargets.push(ship);
    } else if (heldShips.has(ship)) {
      ship.manualTorpedoHold = false;
      heldShips.delete(ship);
    }
  }
  targetShips = nextTargets;
  if (targetShips.length === 0) {
    cancelTorpedoAim();
  }
}
