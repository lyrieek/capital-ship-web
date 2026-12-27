// 舰船互避与 CPA 交叉航线预测防撞模块（由 locomotion.ts 调用）。
import type { Ship } from "./ship";
import { getGameInstance } from "../game/Game";
import { angleDiff, clamp, P } from "../game/utils";
import type { TerrainField } from "../terrain";
import { shipBounds } from "./bounds";

// 舰船之间提前避让的试探偏角幅值与横向/前向安全余量
const SHIP_AVOID_MAGS = [25, 50, 75, 100, 130].map((deg) => (deg * Math.PI) / 180);
const SHIP_AVOID_LATERAL_MARGIN = 34;
const SHIP_AVOID_FORWARD_MARGIN = 90;
// 交叉航线 CPA 预测窗口（秒，按舰长自适应：小艇 2.0s，重巡约 3.5s）
const SHIP_CPA_MIN_TIME = 2.0;
const SHIP_CPA_MAX_TIME = 3.6;
const SHIP_CPA_URGENT_TIME = 1.6;
// 触发舰船互避后的侧向锁边与迟滞余量，避免在阻挡边界上高频来回抽头
const SHIP_AVOID_HOLD = 0.7;
const SHIP_AVOID_HYSTERESIS_MARGIN = 18;

export interface ShipAvoidMemory {
  shipAvoidT: number;
  shipAvoidSign: 1 | -1;
}

function isHeadingOutOfBoundsLocal(ship: Ship, heading: number, lookAhead: number): boolean {
  const bounds = shipBounds(ship);
  const x = ship.x + Math.cos(heading) * lookAhead;
  const y = ship.y + Math.sin(heading) * lookAhead;
  return x < bounds.minX || x > bounds.maxX || y < bounds.minY || y > bounds.minY + (bounds.maxY - bounds.minY);
}

/** 计算按舰长缩放的 CPA 预测时间窗（大船舵机慢，需要更早提前避让） */
function shipCpaWindow(ship: Ship): number {
  return clamp(SHIP_CPA_MIN_TIME + ((ship.len - 100) / 140) * 1.1, SHIP_CPA_MIN_TIME, SHIP_CPA_MAX_TIME);
}

/**
 * 判断沿 heading 前方或未来 CPA 窗口内是否会撞到其他存活/下沉舰船：
 *   1. 静态走廊检查：前方一定距离内有船挡路；
 *   2. 相对运动 CPA 预测：两船交叉/会遇航线在未来 2~3.6s 内最近接近距离过小。
 */
export function isShipPathBlocked(ship: Ship, heading: number, ships: readonly Ship[], extraLateralMargin = 0): boolean {
  const cos = Math.cos(heading);
  const sin = Math.sin(heading);
  const speed = Math.max(P.moveSpeed * ship.cruiseFactor * Math.max(ship.speedFactor, ship.speedMin), 30);
  const svx = cos * speed;
  const svy = sin * speed;
  const cpaWindow = shipCpaWindow(ship);

  for (const other of ships) {
    if ((!other.alive && !other.sinking) || other === ship) continue;
    const dx = other.x - ship.x;
    const dy = other.y - ship.y;

    const forward = dx * cos + dy * sin;
    const maxForward = ship.len * 0.85 + other.len * 0.55 + SHIP_AVOID_FORWARD_MARGIN;
    if (forward >= -other.len * 0.25 && forward <= maxForward) {
      const lateral = Math.abs(-dx * sin + dy * cos);
      const minLateral = ship.wid * 0.5 + other.wid * 0.5 + SHIP_AVOID_LATERAL_MARGIN + extraLateralMargin;
      if (lateral < minLateral) return true;
    }

    const rvx = svx - other.vx;
    const rvy = svy - other.vy;
    const rvv = rvx * rvx + rvy * rvy;
    if (rvv < 25) continue;
    const t = (dx * rvx + dy * rvy) / rvv;
    if (t <= 0 || t > cpaWindow) continue;
    const predDist = Math.hypot(dx - rvx * t, dy - rvy * t);
    const safeRadius = (ship.len + other.len) * 0.32 + (ship.wid + other.wid) * 0.4 + SHIP_AVOID_LATERAL_MARGIN * 0.6 + extraLateralMargin;
    if (predDist < safeRadius) return true;
  }
  return false;
}

/** 检查是否贴近前方阻挡舰船，或短期（1.6s）内存在交叉碰撞风险 */
function hasUrgentCollisionRisk(ship: Ship, ships: readonly Ship[]): boolean {
  const cos = Math.cos(ship.angle);
  const sin = Math.sin(ship.angle);
  const speed = Math.max(P.moveSpeed * ship.cruiseFactor * Math.max(ship.speedFactor, ship.speedMin), 30);
  const svx = cos * speed;
  const svy = sin * speed;

  for (const other of ships) {
    if ((!other.alive && !other.sinking) || other === ship) continue;
    const dx = other.x - ship.x;
    const dy = other.y - ship.y;
    const forward = dx * cos + dy * sin;
    const lateral = Math.abs(-dx * sin + dy * cos);
    if (forward > -other.len * 0.2 && forward < ship.len * 0.65 + other.len * 0.55 + 32 && lateral < ship.wid * 0.5 + other.wid * 0.5 + 28) {
      return true;
    }
    const rvx = svx - other.vx;
    const rvy = svy - other.vy;
    const rvv = rvx * rvx + rvy * rvy;
    if (rvv < 25) continue;
    const t = (dx * rvx + dy * rvy) / rvv;
    if (t <= 0 || t > SHIP_CPA_URGENT_TIME) continue;
    const predDist = Math.hypot(dx - rvx * t, dy - rvy * t);
    if (predDist < (ship.len + other.len) * 0.34 + (ship.wid + other.wid) * 0.45 + 16) {
      return true;
    }
  }
  return false;
}

/** 舰船互避：前方有船挡路或交叉航线即将碰撞时，优先往既接近当前航向、又不撞船/地形/边界的一侧绕开 */
export function avoidNearbyShips(
  ship: Ship,
  desired: number,
  field: TerrainField | null,
  terrainRadius: number,
  memory: ShipAvoidMemory,
): { heading: number; avoided: boolean; slowDown: boolean } {
  const ships = getGameInstance()?.ships;
  const extraMargin = memory.shipAvoidT > 0 ? SHIP_AVOID_HYSTERESIS_MARGIN : 0;
  if (!ships || !isShipPathBlocked(ship, desired, ships, extraMargin)) {
    return { heading: desired, avoided: false, slowDown: false };
  }

  const closeAhead = hasUrgentCollisionRisk(ship, ships);
  const preferSign: 1 | -1 = memory.shipAvoidT > 0 ? memory.shipAvoidSign : angleDiff(desired, ship.angle) >= 0 ? 1 : -1;

  for (const mag of SHIP_AVOID_MAGS) {
    for (const sign of [preferSign, -preferSign as 1 | -1] as const) {
      const candidate = desired + sign * mag;
      if (isShipPathBlocked(ship, candidate, ships)) continue;
      if (field?.isPathBlocked(ship.x, ship.y, candidate, 110, terrainRadius)) continue;
      if (isHeadingOutOfBoundsLocal(ship, candidate, 120)) continue;
      memory.shipAvoidSign = sign;
      memory.shipAvoidT = SHIP_AVOID_HOLD;
      return { heading: candidate, avoided: true, slowDown: closeAhead };
    }
  }

  // 周围都很挤时按最近邻船的斥力方向微调，避免继续迎头顶上去
  let rx = 0;
  let ry = 0;
  const senseRadius = ship.len + 45;
  for (const other of ships) {
    if ((!other.alive && !other.sinking) || other === ship) continue;
    const dx = ship.x - other.x;
    const dy = ship.y - other.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 1e-3 && dist < senseRadius) {
      const weight = (senseRadius - dist) / senseRadius;
      rx += (dx / dist) * weight;
      ry += (dy / dist) * weight;
    }
  }
  if (Math.hypot(rx, ry) > 1e-3) {
    memory.shipAvoidT = SHIP_AVOID_HOLD;
    return { heading: Math.atan2(ry, rx), avoided: true, slowDown: true };
  }
  return { heading: desired, avoided: false, slowDown: closeAhead };
}
