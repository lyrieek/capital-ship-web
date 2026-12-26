// 岸线设施极坐标自动贴岸解算器（纯数学，不依赖 Babylon）。
// 给定宿主岛屿与期望岸线极角 coastAngleDeg：
// 1. 二分定位真实海岸线交点，并按码头全宽（±54）做左右舷弦向配平；
// 2. 在法线方向直接对真实采样 SDF 二分平衡「船坞离岸余量 (dock - 2)」与「码头压水余量 (8 - land)」，彻底消除曲率线性近似误差；
// 3. 若目标极角恰处尖锐岬角导致净空窗口过窄，自动在邻近岸线段内微调吸附至平缓滩涂。
import { islandSdfWorld } from "./coastline";
import { SHIPYARD_LAND_BOXES, shipyardBoxLocal, shipyardZoneLocal, type LocalRect } from "./shipyard-zone";
import { getTerrainSpec } from "./spec";
import type { TerrainItem } from "./types";

export interface ResolvedCoastAttachment {
  x: number;
  y: number;
  rotation: number;
}

interface CandidatePlacement extends ResolvedCoastAttachment {
  /** 距离 checkShipyardPlacement 所有校验边界的真实最小安全余量（> 0 即 100% 合法） */
  margin: number;
}

function sampleLocalRect(rect: LocalRect, samplesPerAxis = 3): { x: number; y: number }[] {
  const pts: { x: number; y: number }[] = [];
  for (let iy = 0; iy < samplesPerAxis; iy++) {
    const fy = iy / (samplesPerAxis - 1);
    for (let ix = 0; ix < samplesPerAxis; ix++) {
      const fx = ix / (samplesPerAxis - 1);
      pts.push({
        x: rect.minX + (rect.maxX - rect.minX) * fx,
        y: rect.minY + (rect.maxY - rect.minY) * fy,
      });
    }
  }
  return pts;
}

/** 沿给定外法线方向二分搜索 SDF = 0 的局部偏移量 */
function findShoreOffsetAlongNormal(hostIsland: TerrainItem, anchorX: number, anchorY: number, nx: number, ny: number, maxSpan: number): number {
  const islandSpec = getTerrainSpec("island");
  let lo = -maxSpan;
  let hi = maxSpan;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) * 0.5;
    const sdf = islandSdfWorld(hostIsland, islandSpec, anchorX + nx * mid, anchorY + ny * mid);
    if (sdf <= 0) lo = mid;
    else hi = mid;
  }
  return (lo + hi) * 0.5;
}

function solveAtAngle(hostIsland: TerrainItem, angleDeg: number, facilityScale: number): CandidatePlacement {
  const islandSpec = getTerrainSpec("island");
  const shipyardSpec = getTerrainSpec("shipyard");
  const islandBaseR = Math.max(1, islandSpec.radius * (hostIsland.scale ?? 1));

  // 1. 从岛心沿极角射线二分定位真实海岸线点（SDF = 0）
  const rayRad = (angleDeg * Math.PI) / 180;
  const dirX = Math.cos(rayRad);
  const dirY = Math.sin(rayRad);
  let lo = islandBaseR * 0.15;
  let hi = islandBaseR * 2.2;
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) * 0.5;
    const sdf = islandSdfWorld(hostIsland, islandSpec, hostIsland.x + dirX * mid, hostIsland.y + dirY * mid);
    if (sdf <= 0) lo = mid;
    else hi = mid;
  }
  const shoreDist = (lo + hi) * 0.5;
  const sx = hostIsland.x + dirX * shoreDist;
  const sy = hostIsland.y + dirY * shoreDist;

  // 2. 用码头横向跨度做 3 轮左右舷弦向配平，确保码头两端对称贴合岸线
  const eps = 36 * facilityScale;
  const gx = islandSdfWorld(hostIsland, islandSpec, sx + eps, sy) - islandSdfWorld(hostIsland, islandSpec, sx - eps, sy);
  const gy = islandSdfWorld(hostIsland, islandSpec, sx, sy + eps) - islandSdfWorld(hostIsland, islandSpec, sx, sy - eps);
  let rot = Math.hypot(gx, gy) > 1e-5 ? Math.atan2(gy, gx) : rayRad;

  const halfSpan = 48 * facilityScale;
  const searchRange = 80 * facilityScale;
  for (let iter = 0; iter < 3; iter++) {
    const nx = Math.cos(rot);
    const ny = Math.sin(rot);
    const tx = -ny;
    const ty = nx;
    const dMinus = findShoreOffsetAlongNormal(hostIsland, sx - tx * halfSpan, sy - ty * halfSpan, nx, ny, searchRange);
    const dPlus = findShoreOffsetAlongNormal(hostIsland, sx + tx * halfSpan, sy + ty * halfSpan, nx, ny, searchRange);
    rot -= Math.atan2(dPlus - dMinus, 2 * halfSpan);
  }

  // 3. 预生成与 checkShipyardPlacement 完全一致的陆域和船坞采样点，对法向位移 shift 做 12 步精确二分平衡
  const cosR = Math.cos(rot);
  const sinR = Math.sin(rot);
  const dockRect = shipyardZoneLocal(shipyardSpec.radius, facilityScale);
  const seamLocalX = dockRect.minX;
  const origin0X = sx - cosR * seamLocalX;
  const origin0Y = sy - sinR * seamLocalX;

  const landSamples: { x: number; y: number }[] = [];
  for (const box of SHIPYARD_LAND_BOXES) {
    landSamples.push(...sampleLocalRect(shipyardBoxLocal(box, shipyardSpec.radius, facilityScale)));
  }
  const dockSamples = sampleLocalRect(dockRect);

  const evalShift = (shift: number): { dockMargin: number; landMargin: number; seamMargin: number } => {
    const ox = origin0X + cosR * shift;
    const oy = origin0Y + sinR * shift;
    let maxLand = Number.NEGATIVE_INFINITY;
    for (const pt of landSamples) {
      const sdf = islandSdfWorld(hostIsland, islandSpec, ox + cosR * pt.x - sinR * pt.y, oy + sinR * pt.x + cosR * pt.y);
      if (sdf > maxLand) maxLand = sdf;
    }
    let minDock = Number.POSITIVE_INFINITY;
    for (const pt of dockSamples) {
      const sdf = islandSdfWorld(hostIsland, islandSpec, ox + cosR * pt.x - sinR * pt.y, oy + sinR * pt.x + cosR * pt.y);
      if (sdf < minDock) minDock = sdf;
    }
    const seamSdf = islandSdfWorld(hostIsland, islandSpec, ox + cosR * seamLocalX, oy + sinR * seamLocalX);
    return {
      dockMargin: minDock - 2.0,
      landMargin: 8.0 - maxLand,
      seamMargin: 18.0 - Math.abs(seamSdf),
    };
  };

  let sLo = -15;
  let sHi = 15;
  for (let i = 0; i < 12; i++) {
    const sMid = (sLo + sHi) * 0.5;
    const { dockMargin, landMargin } = evalShift(sMid);
    // dockMargin 随 shift 单调递增，landMargin 随 shift 单调递减；令二者相等即取最大双侧安全余量
    if (dockMargin < landMargin) sLo = sMid;
    else sHi = sMid;
  }

  const bestShift = (sLo + sHi) * 0.5;
  const finalCheck = evalShift(bestShift);
  const margin = Math.min(finalCheck.dockMargin, finalCheck.landMargin, finalCheck.seamMargin);

  return {
    x: origin0X + cosR * bestShift,
    y: origin0Y + sinR * bestShift,
    rotation: rot,
    margin,
  };
}

/**
 * 计算绑定在指定岛屿 coastAngleDeg（度，0=+X 东，90=+Y 南，-90=-Y 北，180=-X 西）岸线上的船厂落位与朝向。
 */
export function resolveShipyardOnIslandCoast(hostIsland: TerrainItem, coastAngleDeg: number, facilityScale = 1): ResolvedCoastAttachment {
  const SAFE_MARGIN = 0.6;
  const primary = solveAtAngle(hostIsland, coastAngleDeg, facilityScale);
  if (primary.margin >= SAFE_MARGIN) {
    return { x: primary.x, y: primary.y, rotation: primary.rotation };
  }

  let best = primary;
  const offsets = [3, -3, 6, -6, 10, -10, 14, -14, 19, -19, 25, -25, 32, -32, 40, -40];
  for (const delta of offsets) {
    const candidate = solveAtAngle(hostIsland, coastAngleDeg + delta, facilityScale);
    if (candidate.margin > best.margin) {
      best = candidate;
      if (best.margin >= SAFE_MARGIN) break;
    }
  }
  return { x: best.x, y: best.y, rotation: best.rotation };
}
