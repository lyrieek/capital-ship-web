// 地物查询：位置是否被陆地占用、船厂检测、舰船避让。
//
// 这一层刻意不 import 任何 Babylon 类型：
// 摆船（RestrictArea）、2D 碰撞（game/collision.ts）、舰船避让（ship/index.ts、movement.ts）、
// 炮弹落点（weapons）都只依赖它。
// 以后换渲染方式（网格 / 贴图 / 3D 船模）时，玩法代码一行都不用动。
//
// 碰撞分工：
//   - 贴岸推出：game/collision.ts（舰船胶囊 vs 地形圆）；
//   - 提前拐弯：这里（avoidAngle / avoidSide），避免船一头顶死在岸上。
import { getTerrainSpec } from "./spec";
import { getIslandMaxRadiusRatio, islandRadiusAt, islandSdfWorld } from "./coastline";
import { isInShipyardZone } from "./shipyard-zone";
import type { TerrainStyle } from "./style";
import { TROPICAL_STYLE } from "./style-tropical";
import type { TerrainBounds, TerrainItem } from "./types";

/** 自动摆位时的默认尝试次数 */
const DEFAULT_TRIES = 24;

/** 靠陆判定：船离最近岸线的距离上限（世界单位） */
export const QUAY_RANGE = 150;

/** 避让前视距离（世界单位）：约 2.8 秒航程，足够在撞上礁石前转完一个弯 */
export const TERRAIN_AVOID_LOOK_AHEAD = 170;

// 避让时依次尝试的偏航角幅值（度）：覆盖全周，避免 100° 外被挡住时退回直撞岸边
const AVOID_ANGLE_MAGS = [0, 25, 50, 75, 100, 125, 150, 180].map((deg) => (deg * Math.PI) / 180);

function signedAngleDiff(from: number, to: number): number {
  let d = to - from;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/** 生成按「尽量贴近 currentAngle」排序的候选角，避免对称试探导致左右反复抽头 */
function orderedAvoidCandidates(desired: number, currentAngle?: number): number[] {
  const candidates: number[] = [];
  const preferSign = currentAngle === undefined ? 1 : signedAngleDiff(desired, currentAngle) >= 0 ? 1 : -1;
  for (const mag of AVOID_ANGLE_MAGS) {
    if (mag === 0 || mag === Math.PI) {
      candidates.push(desired + mag);
    } else {
      candidates.push(desired + preferSign * mag, desired - preferSign * mag);
    }
  }
  return candidates;
}

// 岛屿岸线碰撞额外余量（世界单位），补偿径向采样与局部法线之间的微小差异
const ISLAND_SHORELINE_MARGIN = 4;

/** 船厂检测结果 */
export interface ShipyardCheck {
  /** 在船坞检测区里 */
  inZone: boolean;
  /** 靠海：船在可航行水域（没有压在岛礁上） */
  onWater: boolean;
  /** 靠陆：离最近的岸线足够近 */
  nearLand: boolean;
  /** 三项同时成立才算「进厂」——缺一个都不行 */
  docked: boolean;
}

/** 单个地物的基准碰撞半径（世界单位）；不参与碰撞的类型返回 0 */
export function terrainRadius(item: TerrainItem): number {
  const spec = getTerrainSpec(item.kind);
  if (!spec.solid) return 0;
  return spec.collisionRadius * (item.scale ?? 1);
}

/**
 * 单个地物在世界坐标 (x, y) 方向上的实际碰撞半径（世界单位）。
 * 岛屿使用与渲染/小地图完全一致的 coastline 岸线函数，避免半岛穿模或开阔水面空气墙。
 */
export function terrainRadiusAt(item: TerrainItem, x: number, y: number): number {
  const spec = getTerrainSpec(item.kind);
  if (!spec.solid) return 0;
  const scale = item.scale ?? 1;
  if (item.kind === "island") {
    const dx = x - item.x;
    const dy = y - item.y;
    // 世界坐标 Y 向下，场景网格局部坐标 Y 向上且 mesh.rotation.z = -item.rotation
    const localAngle = -(Math.atan2(dy, dx) - (item.rotation ?? 0));
    return islandRadiusAt(localAngle, spec, item.seed ?? 0) * scale + ISLAND_SHORELINE_MARGIN;
  }
  return spec.collisionRadius * scale;
}

export class TerrainField {
  /** 全部地物（只读） */
  readonly items: readonly TerrainItem[];
  /** 地图地形风格 */
  readonly style: TerrainStyle;
  /** 额外安全边距（世界单位）：船与岸线之间留一点余量 */
  private readonly padding: number;

  constructor(items: readonly TerrainItem[], padding = 0, style: TerrainStyle = TROPICAL_STYLE) {
    this.items = items;
    this.padding = padding;
    this.style = style;
  }

  /**
   * 圆形范围是否与陆地重叠（含安全边距）
   * radius 传 0 就是「点是否在陆地上」。
   * 摆船时传舰船半长，保证船身（不只是船心）也在水面上。
   */
  isBlockedCircle(x: number, y: number, radius: number): boolean {
    for (const item of this.items) {
      const spec = getTerrainSpec(item.kind);
      if (!spec.solid) continue;
      if (item.kind === "island") {
        const scale = item.scale ?? 1;
        const margin = radius + this.padding + ISLAND_SHORELINE_MARGIN;
        const maxR = spec.radius * scale * getIslandMaxRadiusRatio(item.seed ?? 0, item.lobes) + margin;
        const dx = x - item.x;
        const dy = y - item.y;
        if (dx * dx + dy * dy > maxR * maxR) continue;
        const sdf = islandSdfWorld(item, spec, x, y);
        if (sdf <= margin) return true;
        continue;
      }
      const itemR = spec.collisionRadius * (item.scale ?? 1);
      const r = itemR + radius + this.padding;
      const dx = x - item.x;
      const dy = y - item.y;
      if (dx * dx + dy * dy <= r * r) return true;
    }
    return false;
  }

  /** 点是否落在陆地上（含安全边距） */
  isBlocked(x: number, y: number): boolean {
    return this.isBlockedCircle(x, y, 0);
  }

  /** 到最近岸线的距离（世界单位）；附近没有陆地时返回 Infinity */
  distanceToLand(x: number, y: number): number {
    let best = Infinity;
    for (const item of this.items) {
      const spec = getTerrainSpec(item.kind);
      if (!spec.solid) continue;
      const d =
        item.kind === "island"
          ? islandSdfWorld(item, spec, x, y) - ISLAND_SHORELINE_MARGIN
          : Math.hypot(x - item.x, y - item.y) - spec.collisionRadius * (item.scale ?? 1);
      if (d < best) best = d;
    }
    return best;
  }

  /**
   * 船厂检测：必须同时靠海 + 靠陆，缺一个都不算进厂。
   * 检测区的范围在 shipyard-zone.ts 里定义，和 shipyard.ts 画出来的框是同一个矩形。
   */
  checkShipyard(x: number, y: number): ShipyardCheck {
    let inZone = false;
    const spec = getTerrainSpec("shipyard");
    for (const item of this.items) {
      if (item.kind !== "shipyard") continue;
      if (isInShipyardZone(item, spec.radius, x, y)) {
        inZone = true;
        break;
      }
    }
    // 靠海：船心必须在水面上（船厂本身 solid = false，不会把船坞挡掉）
    const onWater = !this.isBlockedCircle(x, y, 0);
    // 靠陆：离最近的岸线要足够近
    const nearLand = this.distanceToLand(x, y) <= QUAY_RANGE;
    return { inZone, onWater, nearLand, docked: inZone && onWater && nearLand };
  }

  /** 在矩形范围内随机找一个不被陆地占用的点；尝试 tries 次仍找不到则返回 null */
  randomFreePoint(bounds: TerrainBounds, tries = DEFAULT_TRIES): { x: number; y: number } | null {
    for (let i = 0; i < tries; i++) {
      const x = bounds.minX + Math.random() * (bounds.maxX - bounds.minX);
      const y = bounds.minY + Math.random() * (bounds.maxY - bounds.minY);
      if (!this.isBlocked(x, y)) return { x, y };
    }
    return null;
  }

  /**
   * 沿 angle 方向的前方会不会撞到陆地
   * 分 0.25 / 0.5 / 0.75 / 1.0 四个距离采样：
   * 只探一个点的话，礁石正好落在采样点和船之间时会被漏掉。
   */
  isPathBlocked(x: number, y: number, angle: number, lookAhead: number, radius: number): boolean {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    for (const ratio of [0.25, 0.5, 0.75, 1]) {
      const px = x + cos * lookAhead * ratio;
      const py = y + sin * lookAhead * ratio;
      if (this.isBlockedCircle(px, py, radius)) return true;
    }
    return false;
  }

  /**
   * 提前避让：从期望角度开始，依次尝试全周偏航角，返回第一个前方通畅的角度。
   * 若全距被挡住则缩短前视距离再试；仍被挡住时选离岸最远的方向，避免直撞岸边卡死。
   */
  avoidAngle(x: number, y: number, desired: number, radius: number, lookAhead = TERRAIN_AVOID_LOOK_AHEAD, currentAngle?: number): number {
    const candidates = orderedAvoidCandidates(desired, currentAngle);
    for (const angle of candidates) {
      if (!this.isPathBlocked(x, y, angle, lookAhead, radius)) return angle;
    }
    const shortLookAhead = lookAhead * 0.5;
    for (const angle of candidates) {
      if (!this.isPathBlocked(x, y, angle, shortLookAhead, radius)) return angle;
    }
    // 已被岸线或海峡夹住：选前方探测点离最近岸线最远的方向（尽量往开阔水域脱出）
    let bestAngle = desired;
    let bestClearance = -Infinity;
    const probeDist = Math.max(radius, shortLookAhead * 0.6);
    for (const angle of candidates) {
      const clearance = this.distanceToLand(x + Math.cos(angle) * probeDist, y + Math.sin(angle) * probeDist);
      if (clearance > bestClearance) {
        bestClearance = clearance;
        bestAngle = angle;
      }
    }
    return bestAngle;
  }

  /**
   * 正常巡航时的横向避让：返回 -1 / 0 / 1，表示该往 Y 的哪一侧绕。
   * 舰船在 normal 状态只沿 X 走，所以「拐弯」只能体现为提前横移换一条水道。
   */
  avoidSide(x: number, y: number, dir: number, radius: number, lookAhead: number, minY: number, maxY: number): -1 | 0 | 1 {
    const forward = dir > 0 ? 0 : Math.PI;
    if (!this.isPathBlocked(x, y, forward, lookAhead, radius)) return 0;

    const probeX = x + dir * lookAhead * 0.6;
    const step = lookAhead * 0.55;
    const upY = y - step;
    const downY = y + step;
    // 哪边能过就往哪边走；两边都空就选离边界更远的一侧，避免来回横跳
    const up = upY >= minY && !this.isBlockedCircle(probeX, upY, radius);
    const down = downY <= maxY && !this.isBlockedCircle(probeX, downY, radius);
    if (up && !down) return -1;
    if (down && !up) return 1;
    if (up && down) return y > (minY + maxY) / 2 ? -1 : 1;
    return 0;
  }
}

// 主场景的地物表单例：RestrictArea 摆船、Game 碰撞、ship 避让、render 层共用同一份数据。
// 用模块级单例而不是层层传参，是因为 initializeGame() 会先按地图建立地物表，
// 再创建 RestrictArea 并摆船；渲染层随后直接复用同一份数据，不必层层透传。
let current: TerrainField | null = null;

/** 设置当前地物表（主场景初始化时调用一次；传 null 表示清空） */
export function setTerrainField(next: TerrainField | null): void {
  current = next;
}

/** 取当前地物表；主场景之外（如 playground）可能为 null */
export function getTerrainField(): TerrainField | null {
  return current;
}
