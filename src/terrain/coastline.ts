// 海岸线几何与 1/2/3 点 SDF 势场：纯数学，不依赖 Babylon。
// 3D 岛屿网格、浅滩裙边、小地图、碰撞系统、船厂落位校验都引用同一份实现，保证岸线完全同源。
import type { TerrainSpec } from "./spec";
import type { IslandLobe, TerrainItem } from "./types";

export type { IslandLobe } from "./types";

const LOBE_CACHE = new Map<number, readonly IslandLobe[]>();
const MAX_RADIUS_CACHE = new Map<number, number>();
const CONTOUR_CACHE = new Map<string, readonly IslandContourPoint[]>();
const SMIN_K = 0.28;

export interface IslandContourPoint {
  readonly angle: number;
  readonly cos: number;
  readonly sin: number;
  readonly rNorm: number;
}

// 确定性伪随机（MINSTD），让个位数 seed（0..9）也能产生稳定且丰富的形态差异
function makeRng(seed: number): () => number {
  let s = Math.abs(Math.floor(seed * 7919 + 104_729)) % 2_147_483_647;
  if (s <= 0) s = 1;
  return () => {
    s = (s * 16_807) % 2_147_483_647;
    return s / 2_147_483_647;
  };
}

// 多项式平滑并集：把多个控制点融合成带自然海湾与山鞍的连续岛屿
function smin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

// 岸线边缘局部高频细节（不影响整体缩放）
function coastNoise(nx: number, ny: number, seed: number): number {
  const phase = seed * 1.73;
  const a = Math.sin(nx * 4.3 + ny * 2.1 + phase) * Math.cos(ny * 4.7 - nx * 1.9 - phase * 0.7);
  const b = 0.55 * Math.sin((nx - ny) * 7.1 + phase * 1.9);
  const c = 0.3 * Math.cos((nx + ny) * 11.3 - phase * 3.1);
  return ((a + b + c) / 1.85) * 0.065;
}

// 纯控制点 SDF（不含边缘高频噪波）
function lobesSdf(nx: number, ny: number, lobes: readonly IslandLobe[]): number {
  let d = Math.hypot(nx - lobes[0].x, ny - lobes[0].y) - lobes[0].r;
  for (let i = 1; i < lobes.length; i++) {
    const lobe = lobes[i];
    const di = Math.hypot(nx - lobe.x, ny - lobe.y) - lobe.r;
    d = smin(d, di, SMIN_K);
  }
  return d;
}

// 根据 seed 生成 1/2/3 个控制点，并归一化到平均岸线半径 ≈ 1.0
function buildLobes(seed: number): readonly IslandLobe[] {
  const rng = makeRng(seed);
  const mod = ((Math.floor(seed) % 10) + 10) % 10;
  const count = mod === 0 || mod === 5 ? 1 : mod === 1 || mod === 3 || mod === 6 || mod === 8 ? 2 : 3;

  const raw: IslandLobe[] = [];
  const baseAngle = rng() * Math.PI * 2;

  if (count === 1) {
    raw.push({ x: 0, y: 0, r: 0.96, peakHeight: 1.0 });
  } else if (count === 2) {
    const sep = 0.56 + rng() * 0.24;
    const bend = (rng() - 0.5) * 0.22;
    const cos = Math.cos(baseAngle);
    const sin = Math.sin(baseAngle);
    const r1 = 0.64 + rng() * 0.14;
    const r2 = 0.56 + rng() * 0.16;
    raw.push(
      { x: -cos * sep * 0.5 - sin * bend, y: -sin * sep * 0.5 + cos * bend, r: r1, peakHeight: 0.94 + rng() * 0.16 },
      { x: cos * sep * 0.5 - sin * bend, y: sin * sep * 0.5 + cos * bend, r: r2, peakHeight: 0.82 + rng() * 0.22 },
    );
  } else {
    // 3 点：三角 / 三叉半岛，形成主峰与延伸岬角
    const angles = [baseAngle, baseAngle + 1.85 + (rng() - 0.5) * 0.55, baseAngle + 4.05 + (rng() - 0.5) * 0.55];
    for (let i = 0; i < 3; i++) {
      const dist = i === 0 ? 0.18 + rng() * 0.2 : 0.48 + rng() * 0.24;
      const r = i === 0 ? 0.62 + rng() * 0.12 : 0.44 + rng() * 0.16;
      const h = i === 0 ? 0.98 + rng() * 0.14 : 0.72 + rng() * 0.22;
      raw.push({
        x: Math.cos(angles[i]) * dist,
        y: Math.sin(angles[i]) * dist,
        r,
        peakHeight: h,
      });
    }
  }

  // 把加权质心移回原点，避免整体重心偏离摆位中心
  let cx = 0;
  let cy = 0;
  let wSum = 0;
  for (const lobe of raw) {
    const w = lobe.r * lobe.r;
    cx += lobe.x * w;
    cy += lobe.y * w;
    wSum += w;
  }
  cx /= wSum;
  cy /= wSum;
  const centered = raw.map((lobe) => ({
    x: lobe.x - cx,
    y: lobe.y - cy,
    r: lobe.r,
    peakHeight: lobe.peakHeight,
  }));

  // 用 24 个方向采样平均半径并归一化，确保无论 1/2/3 点都不改变岛的整体 scale 体量
  let avgRadius = 0;
  const samples = 24;
  for (let i = 0; i < samples; i++) {
    const a = (i / samples) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    let lo = 0.2;
    let hi = 1.8;
    for (let it = 0; it < 8; it++) {
      const mid = (lo + hi) * 0.5;
      if (lobesSdf(ca * mid, sa * mid, centered) <= 0) lo = mid;
      else hi = mid;
    }
    avgRadius += (lo + hi) * 0.5;
  }
  avgRadius /= samples;
  const norm = avgRadius > 0.01 ? 1 / avgRadius : 1;

  return centered.map((lobe) => ({
    x: lobe.x * norm,
    y: lobe.y * norm,
    r: lobe.r * norm,
    peakHeight: lobe.peakHeight,
  }));
}

/** 获取指定 seed 的岛屿控制点（1~3 个） */
export function getIslandLobes(seed: number): readonly IslandLobe[] {
  const key = Math.floor(seed);
  const cached = LOBE_CACHE.get(key);
  if (cached) return cached;
  const lobes = buildLobes(key);
  LOBE_CACHE.set(key, lobes);
  return lobes;
}

/** 解析实际生效的岛屿控制点（优先使用自定义 lobes，缺省按 seed 派生） */
export function resolveIslandLobes(seed: number, customLobes?: readonly IslandLobe[]): readonly IslandLobe[] {
  return customLobes && customLobes.length > 0 ? customLobes : getIslandLobes(seed);
}

/**
 * 归一化局部坐标下的岛屿有符号距离（< 0 在陆地内，= 0 在岸线，> 0 在海面）。
 * 单位为 spec.radius 的倍数。
 */
export function islandSdfNormalized(nx: number, ny: number, seed: number, customLobes?: readonly IslandLobe[]): number {
  const lobes = resolveIslandLobes(seed, customLobes);
  return lobesSdf(nx, ny, lobes) + coastNoise(nx, ny, seed);
}

function estimateLobesOuterBound(lobes: readonly IslandLobe[]): number {
  let maxR = 1.75;
  for (const lobe of lobes) {
    const reach = Math.hypot(lobe.x, lobe.y) + lobe.r + 0.25;
    if (reach > maxR) maxR = reach;
  }
  return maxR;
}

/**
 * 岸线在指定角度上的半径（世界单位，未乘 item.scale）
 * 渲染、小地图、避让与碰撞半径共用同一个函数。
 */
export function islandRadiusAt(angle: number, spec: TerrainSpec, seed: number, customLobes?: readonly IslandLobe[]): number {
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  const hasCustom = Boolean(customLobes && customLobes.length > 0);
  let lo = 0.05;
  let hi = hasCustom ? estimateLobesOuterBound(customLobes as readonly IslandLobe[]) : 1.75;
  const iterations = hasCustom ? 10 : 8;
  for (let i = 0; i < iterations; i++) {
    const mid = (lo + hi) * 0.5;
    if (islandSdfNormalized(ca * mid, sa * mid, seed, customLobes) <= 0) lo = mid;
    else hi = mid;
  }
  return spec.radius * ((lo + hi) * 0.5);
}

/** 缓存指定 seed 下的最大归一化外接圆半径（供 Broad-phase 快速剔除使用） */
export function getIslandMaxRadiusRatio(seed: number, customLobes?: readonly IslandLobe[]): number {
  if (customLobes && customLobes.length > 0) {
    let maxR = 1.0;
    for (const lobe of customLobes) {
      const reach = Math.hypot(lobe.x, lobe.y) + lobe.r;
      if (reach > maxR) maxR = reach;
    }
    return maxR + 0.14;
  }

  const key = Math.floor(seed);
  const cached = MAX_RADIUS_CACHE.get(key);
  if (cached !== undefined) return cached;

  const dummySpec = { kind: "island" as const, radius: 1, height: 0, solid: true, collisionRadius: 1, color: "" };
  let maxR = 1.0;
  const samples = 24;
  for (let i = 0; i < samples; i++) {
    const r = islandRadiusAt((i / samples) * Math.PI * 2, dummySpec, key);
    if (r > maxR) maxR = r;
  }
  const safeMax = maxR + 0.08;
  MAX_RADIUS_CACHE.set(key, safeMax);
  return safeMax;
}

/** 缓存闭合岸线轮廓（归一化半径），供小地图与网格复用，避免每帧重复二分求解 */
export function getIslandContour(seed: number, segments: number, customLobes?: readonly IslandLobe[]): readonly IslandContourPoint[] {
  const hasCustom = Boolean(customLobes && customLobes.length > 0);
  if (!hasCustom) {
    const key = `${Math.floor(seed)}_${segments}`;
    const cached = CONTOUR_CACHE.get(key);
    if (cached) return cached;
  }

  const dummySpec = { kind: "island" as const, radius: 1, height: 0, solid: true, collisionRadius: 1, color: "" };
  const points: IslandContourPoint[] = [];
  for (let i = 0; i < segments; i++) {
    const angle = (i / segments) * Math.PI * 2;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const rNorm = islandRadiusAt(angle, dummySpec, seed, customLobes);
    points.push({ angle, cos, sin, rNorm });
  }
  if (!hasCustom) {
    CONTOUR_CACHE.set(`${Math.floor(seed)}_${segments}`, points);
  }
  return points;
}

/** 世界坐标点到岛屿海岸线的有符号距离（世界单位：< 0 在陆地内，> 0 在水面） */
export function islandSdfWorld(item: TerrainItem, spec: TerrainSpec, worldX: number, worldY: number): number {
  const scale = item.scale ?? 1;
  const r = Math.max(1, spec.radius * scale);
  const dx = worldX - item.x;
  const dy = worldY - item.y;
  // 世界坐标 Y 向下，场景网格局部坐标 Y 向上且 mesh.rotation.z = -item.rotation
  const rot = item.rotation ?? 0;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const lx = cos * dx + sin * dy;
  const ly = -sin * dx + cos * dy;
  // 局部 Y 轴取反与场景网格对齐
  return islandSdfNormalized(lx / r, -ly / r, item.seed ?? 0, item.lobes) * r;
}

/** 世界坐标点处岛屿 SDF 的外法线单位向量（指向海面） */
export function islandSdfNormalWorld(item: TerrainItem, spec: TerrainSpec, worldX: number, worldY: number): { nx: number; ny: number } {
  const eps = 2;
  const gx = islandSdfWorld(item, spec, worldX + eps, worldY) - islandSdfWorld(item, spec, worldX - eps, worldY);
  const gy = islandSdfWorld(item, spec, worldX, worldY + eps) - islandSdfWorld(item, spec, worldX, worldY - eps);
  const len = Math.hypot(gx, gy);
  if (len < 1e-5) {
    const dx = worldX - item.x;
    const dy = worldY - item.y;
    const d = Math.hypot(dx, dy);
    return d > 1e-5 ? { nx: dx / d, ny: dy / d } : { nx: 1, ny: 0 };
  }
  return { nx: gx / len, ny: gy / len };
}
