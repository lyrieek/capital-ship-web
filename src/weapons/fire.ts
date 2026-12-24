// 武器开火逻辑：预测瞄准、齐射数量、弹道构造
// 主炮走曲射弹道（贝塞尔曲线），鱼雷走直线齐射。
import { getWeaponSpec, type WeaponId, type WeaponSpec } from "./spec";
import { buildCurve, curveLength, curveTangent, sampleArcZTangent, type Point } from "./trajectory";
import type { Projectile, ProjectileOwner } from "./types";

/** 世界边界：落点会被限制在这个范围内，避免随机到屏幕外 */
export interface WorldBounds {
  /** 战场宽度 */
  width: number;
  /** 战场高度 */
  height: number;
  /** 边距（像素），落点不会越出边距 */
  margin?: number;
}

/** 开火参数 */
export interface FireParams {
  /** 齐射数量；缺省时按武器预设随机 */
  salvo?: number;
  /** 单发伤害值；缺省时用武器预设 */
  damage?: number;
  /** 最大射程（像素）；缺省时用武器预设 */
  range?: number;
  /** 瞄准散布半径（像素）；缺省时用武器预设 */
  scatter?: number;
  /** 曲射弯曲度；缺省时用武器预设 */
  bend?: number;
  /** 炮口回调（每发一次，带炮口位置与发射角） */
  onMuzzle?: (point: Point, angle: number) => void;
  /** 可选覆盖炮口坐标（多联装炮塔逐管发射时使用真实炮口位置） */
  muzzleOverride?: Point;
  /** 世界边界：给定后目标点与散布落点都会被限制在画面内 */
  bounds?: WorldBounds;
  /** 随机源 */
  random?: () => number;
}

/** 预测目标未来位置（考虑目标速度） */
export function predictAim(from: Point, target: ProjectileOwner, speed: number): Point {
  let t = Math.hypot(target.x - from.x, target.y - from.y) / speed;
  for (let i = 0; i < 4; i++) {
    const px = target.x + target.vx * t;
    const py = target.y + target.vy * t;
    t = Math.hypot(px - from.x, py - from.y) / speed;
  }
  return { x: target.x + target.vx * t, y: target.y + target.vy * t };
}

/** 齐射数量：在预设区间内随机 */
export function rollSalvo(spec: WeaponSpec, random: () => number): number {
  const span = spec.salvoMax - spec.salvoMin;
  return spec.salvoMin + Math.floor(random() * (span + 1));
}

/** 炮口位置：发射平台中心沿发射方向偏移 */
export function muzzlePoint(from: Point, angle: number, offset: number): Point {
  return { x: from.x + Math.cos(angle) * offset, y: from.y + Math.sin(angle) * offset };
}

/** 目标是否在武器射程内 */
export function withinRange(from: Point, target: Point, range: number): boolean {
  return Math.hypot(target.x - from.x, target.y - from.y) <= range;
}

/**
 * 把瞄准点收进最大射程内。
 * 所有弹药在生成前都会经过这里，保证炮弹 / 鱼雷（以及以后的具体型号）
 * 都不会被瞄准到射程之外，飞行距离由武器参数中的 range 统一限制。
 */
export function clampToRange(from: Point, target: Point, range: number): Point {
  const dx = target.x - from.x;
  const dy = target.y - from.y;
  const distance = Math.hypot(dx, dy);
  if (distance <= range || distance <= 0.001) return target;
  const scale = range / distance;
  return { x: from.x + dx * scale, y: from.y + dy * scale };
}

/** 把落点限制在世界边界内 */
export function clampToBounds(point: Point, bounds?: WorldBounds): Point {
  if (!bounds) return point;
  const margin = Math.min(bounds.margin ?? 0, Math.min(bounds.width, bounds.height) / 2);
  return {
    x: Math.max(margin, Math.min(bounds.width - margin, point.x)),
    y: Math.max(margin, Math.min(bounds.height - margin, point.y)),
  };
}

/** 散布基准距离（像素）：在此距离处散布半径等于 spec.scatter，距离越远散布线性增大 */
export const SCATTER_REF_DISTANCE = 550;

/** 按射击距离缩放散布半径（距离越远散布越大，保留最低 20% 基础散布） */
export function scaleScatterByDistance(baseScatter: number, distance: number): number {
  return baseScatter * Math.max(0.2, distance / SCATTER_REF_DISTANCE);
}

/** 在目标点周围随机散布一个落点（不会散布到世界边界外） */
function scatterPoint(target: Point, radius: number, random: () => number, bounds?: WorldBounds): Point {
  if (radius <= 0) return clampToBounds(target, bounds);
  const angle = random() * Math.PI * 2;
  const distance = Math.sqrt(random()) * radius;
  return clampToBounds({ x: target.x + Math.cos(angle) * distance, y: target.y + Math.sin(angle) * distance }, bounds);
}

/** 构造单发弹药 */
function createProjectile(
  spec: WeaponSpec,
  owner: ProjectileOwner,
  from: Point,
  aim: Point,
  bend: number,
  random: () => number,
  damage = spec.damage,
  range = spec.range,
): Projectile {
  const side: 1 | -1 = random() < 0.5 ? 1 : -1;
  const curve = buildCurve(from, aim, bend, side);
  // 用曲线实际长度换算飞行时长，弹速才能大致恒定
  const duration = Math.max(0.05, curveLength(curve) / spec.speed);
  const tangent = curveTangent(curve, 0);
  const chordDist = Math.hypot(aim.x - from.x, aim.y - from.y);
  const zStart = spec.kind === "cannon" ? -6 : 0;
  const arcHeight = spec.kind === "cannon" ? Math.max(12, Math.min(110, chordDist * 0.14)) : 0;
  return {
    type: spec.id,
    kind: spec.kind,
    owner,
    x: from.x,
    y: from.y,
    z: zStart,
    // 记录开火瞬间到瞄准点的距离：命中时两船可能已经贴脸，用发射距离才能反映「从多远打来的」
    shotDistance: Math.hypot(aim.x - owner.x, aim.y - owner.y),
    vx: tangent.x / duration,
    vy: tangent.y / duration,
    vz: sampleArcZTangent(zStart, arcHeight, 0) / duration,
    r: spec.radius,
    dmg: damage,
    // 寿命由射程决定：弹药最多飞到射程边缘，不会一路飞到地图边界
    life: range / spec.speed,
    trail: [],
    arc: { curve, t: 0, duration, zStart, arcHeight },
  };
}

/** 单发开火参数：shotIndex 决定这一发是精准弹还是散布弹 */
export interface FireShotParams extends FireParams {
  /** 这一发在齐射中的序号（从 0 开始） */
  shotIndex?: number;
}

/**
 * 发射齐射中的一发，立即生成弹药（不存在弹药自身的延迟）。
 * 鱼雷的分时发射由舰船的发射队列控制：船沉了队列就没了，不会出现沉船后还在冒雷。
 * @param id 武器类型
 * @param owner 发射平台
 * @param from 发射点（平台中心）
 * @param aim 目标点
 * @param params 开火参数
 * @returns 这一发的弹药
 */
export function fireWeaponShot(id: WeaponId, owner: ProjectileOwner, from: Point, aim: Point, params: FireShotParams = {}): Projectile {
  const spec = getWeaponSpec(id);
  const random = params.random ?? Math.random;
  const range = params.range ?? spec.range;
  const damage = params.damage ?? spec.damage;
  const scatter = params.scatter ?? spec.scatter;
  const bend = params.bend ?? spec.bend;
  const shotIndex = params.shotIndex ?? 0;
  // 目标点先限制在画面内，再收进最大射程，最后按射击距离放大散布并夹紧；
  // 散布后的落点也再夹一次，保证任何一发都不会瞄到射程之外。
  const target = clampToRange(from, clampToBounds(aim, params.bounds), range);
  const distance = Math.hypot(target.x - from.x, target.y - from.y);
  const effectiveScatter = scaleScatterByDistance(scatter, distance);
  const scattered = shotIndex < spec.accurateCount ? target : scatterPoint(target, effectiveScatter, random, params.bounds);
  const aimPoint = clampToRange(from, scattered, range);
  const angle = Math.atan2(aimPoint.y - from.y, aimPoint.x - from.x);
  const muzzle = params.muzzleOverride ?? muzzlePoint(from, angle, spec.muzzleOffset);
  params.onMuzzle?.(muzzle, angle);
  return createProjectile(spec, owner, muzzle, aimPoint, bend, random, damage, range);
}

/**
 * 发射一次齐射
 * @param id 武器类型
 * @param owner 发射平台
 * @param from 发射点（平台中心）
 * @param aim 目标点
 * @param params 开火参数
 * @returns 本次齐射产生的弹药
 */
export function fireWeapon(id: WeaponId, owner: ProjectileOwner, from: Point, aim: Point, params: FireParams = {}): Projectile[] {
  const spec = getWeaponSpec(id);
  const random = params.random ?? Math.random;
  const salvo = Math.max(1, params.salvo ?? rollSalvo(spec, random));
  const projectiles: Projectile[] = [];
  // 一次性齐射：所有弹药同帧生成。需要分时发射时由舰船逐发调用 fireWeaponShot。
  for (let i = 0; i < salvo; i++) {
    projectiles.push(fireWeaponShot(id, owner, from, aim, { ...params, salvo, random, shotIndex: i }));
  }
  return projectiles;
}
