// 弹药更新：沿弹道推进、记录尾迹、判定命中
import { curveTangent, sampleArcZ, sampleArcZTangent, sampleCurve } from "./trajectory";
import { getWeaponSpec } from "./spec";
import type { TerrainField } from "../terrain/field";
import type { Projectile, ProjectileTarget } from "./types";

/** 鱼雷未命中后的淡出时长（秒）：缓慢变暗变透明，而不是直接爆炸消失 */
const TORPEDO_FADE_TIME = 1.4;
/** 炮弹命中后的余晖消散时长（秒）：避免命中瞬间突兀消失 */
const CANNON_IMPACT_FADE_TIME = 0.16;

/** 弹药更新参数 */
export interface ProjectileUpdateOptions {
  /** 弹药列表（原地更新，死亡的会被移除） */
  projectiles: Projectile[];
  /** 可命中的目标 */
  targets: ProjectileTarget[];
  /** 地形场（只用于鱼雷与岛礁碰撞；炮弹曲射越过地形；缺省则不检查地形） */
  field?: TerrainField | null;
  /** 战场宽度 */
  worldWidth: number;
  /** 战场高度 */
  worldHeight: number;
  /** 命中回调 */
  onHit?: (projectile: Projectile, target: ProjectileTarget, x: number, y: number) => void;
  /**
   * 命中过滤：返回 false 表示这一发不会命中该目标，弹药继续飞行。
   * 用于「曲射炮弹越过近处友舰」这类只影响碰撞、不影响弹道的规则。
   */
  canHit?: (projectile: Projectile, target: ProjectileTarget) => boolean;
  /** 撞上地形回调 */
  onTerrainHit?: (projectile: Projectile, x: number, y: number) => void;
  /** 落水回调：炮弹耗尽射程或飞出战场；鱼雷未命中会淡出，不触发此回调 */
  onLanded?: (projectile: Projectile, x: number, y: number) => void;
}

/** 推进弹药位置：曲射弹药沿曲线走，飞出终点后沿切线继续直飞 */
function advance(projectile: Projectile, dt: number): void {
  const arc = projectile.arc;
  if (arc.t < 1) {
    arc.t = Math.min(1, arc.t + dt / arc.duration);
    const point = sampleCurve(arc.curve, arc.t);
    projectile.x = point.x;
    projectile.y = point.y;
    projectile.z = sampleArcZ(arc.zStart, arc.arcHeight, arc.t);
    const tangent = curveTangent(arc.curve, arc.t);
    projectile.vx = tangent.x / arc.duration;
    projectile.vy = tangent.y / arc.duration;
    projectile.vz = sampleArcZTangent(arc.zStart, arc.arcHeight, arc.t) / arc.duration;
  } else {
    projectile.x += projectile.vx * dt;
    projectile.y += projectile.vy * dt;
    projectile.z += projectile.vz * dt;
  }
  projectile.life -= dt;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/** 两条 2D 线段 AB 与 CD 之间的最短距离 */
function segmentSegmentDistance(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): number {
  const d1x = bx - ax;
  const d1y = by - ay;
  const d2x = dx - cx;
  const d2y = dy - cy;
  const rx = ax - cx;
  const ry = ay - cy;

  const lenSq1 = d1x * d1x + d1y * d1y;
  const lenSq2 = d2x * d2x + d2y * d2y;
  const f = d2x * rx + d2y * ry;

  let s = 0;
  let t = 0;

  if (lenSq1 <= 1e-6 && lenSq2 <= 1e-6) {
    return Math.hypot(ax - cx, ay - cy);
  }
  if (lenSq1 <= 1e-6) {
    t = clamp01(f / lenSq2);
  } else {
    const e = d1x * rx + d1y * ry;
    if (lenSq2 <= 1e-6) {
      s = clamp01(-e / lenSq1);
    } else {
      const bDot = d1x * d2x + d1y * d2y;
      const denom = lenSq1 * lenSq2 - bDot * bDot;
      s = denom === 0 ? 0 : clamp01((bDot * f - e * lenSq2) / denom);
      t = (bDot * s + f) / lenSq2;
      if (t < 0) {
        t = 0;
        s = clamp01(-e / lenSq1);
      } else if (t > 1) {
        t = 1;
        s = clamp01((bDot - e) / lenSq1);
      }
    }
  }

  return Math.hypot(ax + d1x * s - (cx + d2x * t), ay + d1y * s - (cy + d2y * t));
}

/** 鱼雷是否真正接触到舰体（按鱼雷实际弹体线段 vs 舰船旋转后的胶囊船体判定） */
function isTorpedoTouchingTarget(projectile: Projectile, target: ProjectileTarget): boolean {
  const shipRadius = target.wid / 2;
  const shipHalf = Math.max(0, target.len / 2 - shipRadius);
  const shipAngle = target.angle ?? 0;
  const sx = Math.cos(shipAngle) * shipHalf;
  const sy = Math.sin(shipAngle) * shipHalf;

  const speed = Math.hypot(projectile.vx, projectile.vy);
  const ux = speed > 1e-6 ? projectile.vx / speed : 1;
  const uy = speed > 1e-6 ? projectile.vy / speed : 0;
  const torpHalf = Math.max(0, getWeaponSpec(projectile.type).spriteWidth * 0.35 - projectile.r);
  const tx = ux * torpHalf;
  const ty = uy * torpHalf;

  const dist = segmentSegmentDistance(
    projectile.x - tx,
    projectile.y - ty,
    projectile.x + tx,
    projectile.y + ty,
    target.x - sx,
    target.y - sy,
    target.x + sx,
    target.y + sy,
  );
  return dist <= shipRadius + projectile.r;
}

interface Aabb3D {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

/** 3D 线段 (ax,ay,az)->(bx,by,bz) 与轴对齐盒求交；返回最小命中参数 t∈[0,1]，未命中返回 null */
function segmentAabbHit(ax: number, ay: number, az: number, bx: number, by: number, bz: number, box: Aabb3D): number | null {
  let tMin = 0;
  let tMax = 1;

  for (let axis = 0; axis < 3; axis++) {
    const start = axis === 0 ? ax : axis === 1 ? ay : az;
    const delta = (axis === 0 ? bx : axis === 1 ? by : bz) - start;
    const minB = axis === 0 ? box.minX : axis === 1 ? box.minY : box.minZ;
    const maxB = axis === 0 ? box.maxX : axis === 1 ? box.maxY : box.maxZ;

    if (Math.abs(delta) < 1e-8) {
      if (start < minB || start > maxB) return null;
      continue;
    }
    const inv = 1 / delta;
    let t0 = (minB - start) * inv;
    let t1 = (maxB - start) * inv;
    if (t0 > t1) {
      const tmp = t0;
      t0 = t1;
      t1 = tmp;
    }
    if (t0 > tMin) tMin = t0;
    if (t1 < tMax) tMax = t1;
    if (tMin > tMax) return null;
  }

  return tMin;
}

/** 炮弹 3D 连续线段与舰船多盒（主船体 + 尖端船体 + 上层建筑）求交，返回命中的局部 t∈[0,1] */
function intersectCannonWithShip(prevX: number, prevY: number, prevZ: number, projectile: Projectile, target: ProjectileTarget): number | null {
  const halfLen = target.len * 0.5;
  const r = projectile.r;
  // 2D 粗筛：排除不可能相交的远距舰船
  const midX = (prevX + projectile.x) * 0.5 - target.x;
  const midY = (prevY + projectile.y) * 0.5 - target.y;
  const segHalf = Math.hypot(projectile.x - prevX, projectile.y - prevY) * 0.5;
  const bound = halfLen + target.wid * 0.5 + r + segHalf;
  if (midX * midX + midY * midY > bound * bound) return null;

  const angle = target.angle ?? 0;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);

  const dax = prevX - target.x;
  const day = prevY - target.y;
  const ax = dax * cos + day * sin;
  const ay = -dax * sin + day * cos;

  const dbx = projectile.x - target.x;
  const dby = projectile.y - target.y;
  const bx = dbx * cos + dby * sin;
  const by = -dbx * sin + dby * cos;

  const deckH = Math.max(4, target.wid * 0.2);
  const bridgeH = Math.max(5, target.wid * 0.25);
  const halfWid = target.wid * 0.5;

  // 1) 主船体中部（贴合船舷宽度）  2) 舰首/舰尾收窄段  3) 上层建筑/舰桥
  const tMid = segmentAabbHit(ax, ay, prevZ, bx, by, projectile.z, {
    minX: -target.len * 0.36 - r,
    maxX: target.len * 0.32 + r,
    minY: -halfWid * 0.92 - r,
    maxY: halfWid * 0.92 + r,
    minZ: -deckH - r,
    maxZ: 0.5 + r,
  });
  const tEnds = segmentAabbHit(ax, ay, prevZ, bx, by, projectile.z, {
    minX: -halfLen * 0.96 - r,
    maxX: halfLen * 0.96 + r,
    minY: -halfWid * 0.48 - r,
    maxY: halfWid * 0.48 + r,
    minZ: -deckH - r,
    maxZ: 0.5 + r,
  });
  const tBridge = segmentAabbHit(ax, ay, prevZ, bx, by, projectile.z, {
    minX: -target.len * 0.16 - r,
    maxX: target.len * 0.24 + r,
    minY: -halfWid * 0.52 - r,
    maxY: halfWid * 0.52 + r,
    minZ: -(deckH + bridgeH) - r,
    maxZ: -deckH + r,
  });

  let best: number | null = null;
  if (tMid !== null) best = tMid;
  if (tEnds !== null && (best === null || tEnds < best)) best = tEnds;
  if (tBridge !== null && (best === null || tBridge < best)) best = tBridge;
  return best;
}

interface HitResult {
  target: ProjectileTarget;
  x: number;
  y: number;
  z: number;
}

/** 判断弹药是否命中目标 */
function findHit(
  projectile: Projectile,
  prevX: number,
  prevY: number,
  prevZ: number,
  targets: ProjectileTarget[],
  canHit?: (projectile: Projectile, target: ProjectileTarget) => boolean,
): HitResult | null {
  let bestT = Number.POSITIVE_INFINITY;
  let bestHit: HitResult | null = null;

  for (const target of targets) {
    if (target === projectile.owner) continue;
    if (target.hp <= 0 && !(projectile.kind === "torpedo" && target.sinking)) continue;
    if (canHit && !canHit(projectile, target)) continue;

    if (projectile.kind === "torpedo") {
      if (isTorpedoTouchingTarget(projectile, target)) {
        return { target, x: projectile.x, y: projectile.y, z: projectile.z };
      }
      continue;
    }

    const hitT = intersectCannonWithShip(prevX, prevY, prevZ, projectile, target);
    if (hitT !== null && hitT < bestT) {
      bestT = hitT;
      bestHit = {
        target,
        x: prevX + (projectile.x - prevX) * hitT,
        y: prevY + (projectile.y - prevY) * hitT,
        z: prevZ + (projectile.z - prevZ) * hitT,
      };
    }
  }
  return bestHit;
}

/**
 * 更新所有弹药状态
 * @param dt 时间增量（秒）
 */
export function updateProjectiles(dt: number, options: ProjectileUpdateOptions): void {
  const { projectiles, targets, worldWidth, worldHeight, field } = options;
  const alive: Projectile[] = [];

  for (const projectile of projectiles) {
    // 正在淡出的弹药只做视觉收尾：不再判定命中或地形。
    // 鱼雷在水中随 fade 减速淡出；炮弹命中后原地短暂冷却缩小，避免突兀消失。
    if (projectile.fade !== undefined) {
      if (projectile.kind === "cannon") {
        projectile.x += projectile.vx * dt * 0.04;
        projectile.y += projectile.vy * dt * 0.04;
        projectile.fade = Math.max(0, projectile.fade - dt / CANNON_IMPACT_FADE_TIME);
      } else {
        advance(projectile, dt * projectile.fade);
        projectile.trail.push(projectile.x, projectile.y, projectile.z);
        if (projectile.trail.length > 36) projectile.trail.splice(0, 3);
        projectile.fade = Math.max(0, projectile.fade - dt / TORPEDO_FADE_TIME);
      }
      if (projectile.fade <= 0) {
        projectile.dead = true;
        continue;
      }
      alive.push(projectile);
      continue;
    }

    const prevX = projectile.x;
    const prevY = projectile.y;
    const prevZ = projectile.z;
    advance(projectile, dt);

    projectile.trail.push(projectile.x, projectile.y, projectile.z);
    if (projectile.trail.length > 36) projectile.trail.splice(0, 3);

    const hit = findHit(projectile, prevX, prevY, prevZ, targets, options.canHit);
    if (hit) {
      projectile.x = hit.x;
      projectile.y = hit.y;
      projectile.z = hit.z;
      options.onHit?.(projectile, hit.target, hit.x, hit.y);
      if (projectile.kind === "cannon") {
        projectile.fade = 1;
        alive.push(projectile);
      } else {
        projectile.dead = true;
      }
      continue;
    }

    // 只有鱼雷类武器会被岛礁挡住：鱼雷在水面航行，撞上陆地就爆炸。
    // 主炮炮弹是曲射火力，从岛屿上方飞过，不应该被地形拦截。
    if (projectile.kind === "torpedo" && field && field.isBlockedCircle(projectile.x, projectile.y, projectile.r)) {
      projectile.dead = true;
      options.onTerrainHit?.(projectile, projectile.x, projectile.y);
      continue;
    }

    // 曲射炮弹飞到弹道终点仍未命中目标：落水溅起水花（落在陆地上则触发地形撞击）
    if (projectile.kind === "cannon" && projectile.arc.t >= 1) {
      projectile.dead = true;
      if (field && field.isBlockedCircle(projectile.x, projectile.y, projectile.r)) {
        options.onTerrainHit?.(projectile, projectile.x, projectile.y);
      } else {
        options.onLanded?.(projectile, projectile.x, projectile.y);
      }
      continue;
    }

    // 飞出战场 = 落海；寿命耗尽 = 飞到射程边缘
    const splashed = projectile.x < -60 || projectile.x > worldWidth || projectile.y < -60 || projectile.y > worldHeight;
    if (projectile.life <= 0 || splashed) {
      // 鱼雷没命中：不爆炸、不溅水花，进入淡出后自然消失；飞出战场的直接移除
      if (projectile.kind === "torpedo") {
        if (splashed) {
          projectile.dead = true;
        } else {
          projectile.fade = 1;
          projectile.life = 0;
          alive.push(projectile);
        }
        continue;
      }
      projectile.dead = true;
      options.onLanded?.(projectile, projectile.x, projectile.y);
      continue;
    }

    alive.push(projectile);
  }

  projectiles.splice(0, projectiles.length, ...alive);
}
