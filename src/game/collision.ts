// 纯 2D 碰撞：舰船用胶囊（沿航向线段 + 半舰宽）精确近似，地形用 TerrainField 的实际岸线/礁石半径。
// 不 import Babylon：模拟可以在固定步长 / 回放 / 服务端里独立运行。
import { getIslandMaxRadiusRatio, getTerrainSpec, islandSdfNormalWorld, islandSdfWorld } from "../terrain";
import { terrainRadiusAt, type TerrainField } from "../terrain/field";
import type { ShipMotionTarget } from "../ship/ship";
import { shipBounds } from "../ship/bounds";
import { clamp } from "./utils";

// 舰船之间保留的最小净空（世界像素），避免紧贴时炮管/尾流视觉穿插
const SHIP_GAP = 2;
// 碰撞求解迭代次数：多轮互推 + 地形 + 边界收敛，避免多船拥挤或贴岸时被推回重叠
const SOLVER_PASSES = 6;

interface Point2D {
  x: number;
  y: number;
}

/** 计算舰船胶囊的中轴线段端点（两端各缩进半舰宽） */
function shipSpine(ship: ShipMotionTarget): { a: Point2D; b: Point2D; radius: number } {
  const radius = ship.wid / 2;
  const half = Math.max(0, ship.len / 2 - radius);
  const dx = Math.cos(ship.angle) * half;
  const dy = Math.sin(ship.angle) * half;
  return {
    a: { x: ship.x - dx, y: ship.y - dy },
    b: { x: ship.x + dx, y: ship.y + dy },
    radius,
  };
}

/**
 * 求两条 2D 线段 AB 与 CD 上的最近点对 (p, q)。
 * 采用标准参数化投影 + 边界夹紧（Ericson, Real-Time Collision Detection）。
 */
function closestPointsBetweenSegments(a: Point2D, b: Point2D, c: Point2D, d: Point2D): { p: Point2D; q: Point2D } {
  const d1x = b.x - a.x;
  const d1y = b.y - a.y;
  const d2x = d.x - c.x;
  const d2y = d.y - c.y;
  const rx = a.x - c.x;
  const ry = a.y - c.y;

  const lenSq1 = d1x * d1x + d1y * d1y;
  const lenSq2 = d2x * d2x + d2y * d2y;
  const f = d2x * rx + d2y * ry;

  let s = 0;
  let t = 0;

  if (lenSq1 <= 1e-6 && lenSq2 <= 1e-6) {
    return { p: { x: a.x, y: a.y }, q: { x: c.x, y: c.y } };
  }
  if (lenSq1 <= 1e-6) {
    t = clamp(f / lenSq2, 0, 1);
  } else {
    const e = d1x * rx + d1y * ry;
    if (lenSq2 <= 1e-6) {
      s = clamp(-e / lenSq1, 0, 1);
    } else {
      const bDot = d1x * d2x + d1y * d2y;
      const denom = lenSq1 * lenSq2 - bDot * bDot;
      s = denom === 0 ? 0 : clamp((bDot * f - e * lenSq2) / denom, 0, 1);
      t = (bDot * s + f) / lenSq2;
      if (t < 0) {
        t = 0;
        s = clamp(-e / lenSq1, 0, 1);
      } else if (t > 1) {
        t = 1;
        s = clamp((bDot - e) / lenSq1, 0, 1);
      }
    }
  }

  return {
    p: { x: a.x + d1x * s, y: a.y + d1y * s },
    q: { x: c.x + d2x * t, y: c.y + d2y * t },
  };
}

function computeTerrainPushSample(
  item: TerrainField["items"][number],
  cx: number,
  cy: number,
  radius: number,
): { push: number; nx: number; ny: number } | null {
  if (item.kind === "island") {
    const spec = getTerrainSpec("island");
    const minClearance = radius + 4;
    const maxR = spec.radius * (item.scale ?? 1) * getIslandMaxRadiusRatio(item.seed ?? 0, item.lobes) + minClearance;
    const dx = cx - item.x;
    const dy = cy - item.y;
    if (dx * dx + dy * dy > maxR * maxR) return null;
    const sdf = islandSdfWorld(item, spec, cx, cy);
    if (sdf >= minClearance) return null;
    const normal = islandSdfNormalWorld(item, spec, cx, cy);
    return { push: minClearance - sdf, nx: normal.nx, ny: normal.ny };
  }

  const itemRadius = terrainRadiusAt(item, cx, cy);
  if (itemRadius <= 0) return null;

  let ox = cx - item.x;
  let oy = cy - item.y;
  let distance = Math.hypot(ox, oy);
  const minDistance = itemRadius + radius;
  if (distance >= minDistance) return null;

  // 正好落在圆心：任取一个方向推出去，避免除零
  if (distance < 0.001) {
    ox = 1;
    oy = 0;
    distance = 1;
  }

  return { push: minDistance - distance, nx: ox / distance, ny: oy / distance };
}

/**
 * 把舰船推出地形。
 * 船体近似为「沿航向的线段 + 半舰宽」，逐岛求线段到圆心的最近点，
 * 再按该方位上的实际岸线半径判定重叠并沿法线推出。
 */
export function resolveShipTerrain(ship: ShipMotionTarget, field: TerrainField): void {
  const radius = ship.wid / 2;
  const half = Math.max(0, ship.len / 2 - radius);
  const dx = Math.cos(ship.angle) * half;
  const dy = Math.sin(ship.angle) * half;

  for (let pass = 0; pass < 3; pass++) {
    let moved = false;

    for (const item of field.items) {
      const ax = ship.x - dx;
      const ay = ship.y - dy;
      const abx = dx * 2;
      const aby = dy * 2;
      const lengthSq = abx * abx + aby * aby;
      const closestT = lengthSq > 0 ? clamp(((item.x - ax) * abx + (item.y - ay) * aby) / lengthSq, 0, 1) : 0;

      // 岛屿岸线不规则，只测离岛心最近点可能漏掉伸向船头/船尾的半岛，因此岛屿额外检测两端点
      const sampleTs = item.kind === "island" && lengthSq > 0 ? [0, closestT, 1] : [closestT];
      let bestPush = 0;
      let bestNx = 0;
      let bestNy = 0;

      for (const t of sampleTs) {
        const hit = computeTerrainPushSample(item, ax + abx * t, ay + aby * t, radius);
        if (hit && hit.push > bestPush) {
          bestPush = hit.push;
          bestNx = hit.nx;
          bestNy = hit.ny;
        }
      }

      if (bestPush > 0) {
        ship.applyCollisionCorrection(bestNx * bestPush, bestNy * bestPush);
        moved = true;
      }
    }

    if (!moved) break;
  }
}

/** 舰船胶囊互推：按两船真实舰长与舰宽分离；正在下沉的船体保持静止，仅推开存活舰船。 */
export function resolveShipPair(a: ShipMotionTarget, b: ShipMotionTarget): void {
  if (!a.alive && !b.alive) return;

  const spineA = shipSpine(a);
  const spineB = shipSpine(b);
  const { p, q } = closestPointsBetweenSegments(spineA.a, spineA.b, spineB.a, spineB.b);

  let dx = q.x - p.x;
  let dy = q.y - p.y;
  let distance = Math.hypot(dx, dy);
  const minDistance = spineA.radius + spineB.radius + SHIP_GAP;
  if (distance >= minDistance) return;

  // 两船中轴完全重合时，优先沿中心连线分开；仍重合则沿船体法线分开
  if (distance < 1e-4) {
    const cx = b.x - a.x;
    const cy = b.y - a.y;
    const centerDist = Math.hypot(cx, cy);
    if (centerDist >= 1e-4) {
      dx = cx;
      dy = cy;
      distance = centerDist;
    } else {
      dx = -Math.sin(a.angle);
      dy = Math.cos(a.angle);
      distance = 1;
    }
  }

  const overlap = minDistance - distance;
  const nx = dx / distance;
  const ny = dy / distance;
  if (!a.alive) {
    b.applyCollisionCorrection(nx * overlap, ny * overlap);
    return;
  }
  if (!b.alive) {
    a.applyCollisionCorrection(-nx * overlap, -ny * overlap);
    return;
  }

  const push = overlap * 0.5;
  a.applyCollisionCorrection(-nx * push, -ny * push);
  b.applyCollisionCorrection(nx * push, ny * push);
}

/**
 * 一帧的碰撞收敛：多轮迭代（舰船互推 → 舰船 vs 地形 → 战场边界）。
 * 必须在所有舰船移动之后、武器/索敌之前调用。
 */
export function resolveCollisions(ships: readonly ShipMotionTarget[], field: TerrainField | null): void {
  const blocking = ships.filter((ship) => ship.alive || ship.sinking);
  const alive = blocking.filter((ship) => ship.alive);

  for (let pass = 0; pass < SOLVER_PASSES; pass++) {
    for (let i = 0; i < blocking.length; i++) {
      for (let j = i + 1; j < blocking.length; j++) resolveShipPair(blocking[i], blocking[j]);
    }

    if (field) {
      for (const ship of alive) resolveShipTerrain(ship, field);
    }

    for (const ship of alive) {
      // 有效边界 = 限制区 ∩ 世界：X/Y 一起夹取，避免只限制横向、纵向可穿出限制区
      const bounds = shipBounds(ship);
      const clampedX = clamp(ship.x, bounds.minX, bounds.maxX);
      const clampedY = clamp(ship.y, bounds.minY, bounds.maxY);
      ship.applyCollisionCorrection(clampedX - ship.x, clampedY - ship.y);
    }
  }
}
