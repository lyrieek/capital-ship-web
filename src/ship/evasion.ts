/**
 * 规避行为抽象（原 Dodge，改称 Evasion）：不同舰船可使用不同规避逻辑
 * （未来如驱逐舰为战列舰主动挡雷）。
 * 当前所有舰船缺省使用 DefaultEvasionBehavior。
 *
 * 现在的规避是「分层多候选轨迹前向推演」：
 *   1. 按舰船长度自适应预警时间窗，并用地形碰撞截断鱼雷有效寿命（必然撞礁的雷不误报）；
 *   2. 构造分层候选机动：
 *      - 第一优先：纯加减速不转向（急刹 0.25x / 减速 / 保持 / 全速），躲雷期间不停火；
 *      - 第二优先：小角度微调（±18°）配合加减速，躲雷期间同样不停火；
 *      - 地形掩体：附近有礁石/岛屿且时机允许时，生成「绕入礁石拐角阴影区」候选；
 *      - 大舵机动：相对当前航向的左/右舷转向 + 迎/顺雷梳雷；
 *   3. 对每个候选按本舰真实航速、紧急加减速与转弯速率做前向物理推演，
 *      同时检查同轮齐射及附近全部鱼雷（含撞礁截断）、地形、边界与友舰净空；
 *   4. 优先选能安全脱离且代价最低（能纯变速绝不转向、能微调绝不大甩头）的方案。
 */
import type { Bounds, Ship, ThreatItem } from "./ship";
import { shipBounds } from "./bounds";
import { angleDiff, approachAngle, approachValue, clamp, P, shipCapsuleClearance } from "../game/utils";
import { getWeaponSpec, type Projectile } from "../weapons";
import { getGameInstance } from "../game/Game";
import { getTerrainField, type TerrainField } from "../terrain";

export interface EvasionPlan {
  // 规避侧向：1-右舷/向下，-1-左舷/向上
  side: 1 | -1;
  // 期望规避航向（弧度）；提供时直接按该航向规避，缺省则回退到旧的 Y 轴横移
  heading?: number;
  // 本次规避期间是否允许继续正常开火（纯加减速或小角度微调时为 true）
  allowFire?: boolean;
  // 规避阶段的速度系数（相对基础航速）
  speedFactor: number;
  // 规避阶段持续时间（秒），到期重新评估或回正
  duration: number;
  // 估算规避幅度（像素，兼容旧接口）
  amplitude: number;
}

/**
 * 规避行为抽象：决定一艘舰船面对来袭威胁时该如何规避。
 * 不同舰船可传入不同的行为实现（未来如驱逐舰为战列舰主动挡雷）；
 * 缺省所有舰船使用 DefaultEvasionBehavior。
 */
export interface EvasionBehavior {
  /**
   * 根据来袭威胁决定本次规避方案；返回 null 表示不规避。
   */
  decide(ship: Ship, threat: ThreatItem): EvasionPlan | null;
}

// 基准预警时间窗（秒），供外部参考；实际判定按舰长通过 threatWindowForShip 自适应缩放
export const THREAT_WINDOW = 3.5;
// 自适应预警时间窗范围（秒）：鱼雷艇(100px) 约 3.0s，重巡(316px) 约 5.4s
const BASE_THREAT_WINDOW = 3.0;
const MIN_THREAT_WINDOW = 2.8;
const MAX_THREAT_WINDOW = 5.5;
const REF_SHIP_LEN = 100;

// 脱离命中椭圆之外再留的安全余量（像素）
const CLEAR_MARGIN = 24;
// 推演净空打分上限：超出该余量后不再盲目追求更远，转而优先省转向与保航线
const SCORE_CLEARANCE_CAP = 96;
// 规避持续时间范围（秒）
const MIN_EVASION_DURATION = 0.8;
const MAX_EVASION_DURATION = 2.6;
// 紧急规避时的速度系数范围（与 locomotion.ts emergency=true 一致，允许急刹至 0.1x）
const EMERGENCY_MIN_SPEED = 0.1;
const EMERGENCY_ACCEL_MULT = 1.6;
const MAX_SPEED_FACTOR = 1.6;
// 轨迹推演步长（秒）与保守转向效率（模拟舵角惯性延迟）
const SIM_DT = 0.15;
const SIM_TURN_EFFICIENCY = 0.85;
// 地形碰撞检测额外余量（像素）
const TERRAIN_MARGIN = 10;
// 纯加减速 / 小角度微调的判定阈值与分层加分
const SPEED_ONLY_MAX_TURN = (2 * Math.PI) / 180;
const GENTLE_TURN_MAX = (22 * Math.PI) / 180;
const SPEED_ONLY_BONUS = 240;
const GENTLE_TURN_BONUS = 100;
const TERRAIN_COVER_BONUS = 30;
// 礁石拐角掩体探测参数
const TERRAIN_COVER_SENSE_DIST = 360;
const TERRAIN_COVER_TIME_MARGIN = 0.35;
const TERRAIN_COVER_PROBE_ANGLES = [-110, -75, -45, 45, 75, 110].map((deg) => (deg * Math.PI) / 180);
const TERRAIN_COVER_PROBE_DISTS = [150, 240];
const TERRAIN_COVER_ESCAPE_LOOKAHEAD = 150;
// 传统 Y 轴横移回退参数
const DODGE_ANGLE = (68 * Math.PI) / 180;
const BASE_AMPLITUDE = 42;

export const DEFAULT_EVASION_PLAN: EvasionPlan = {
  side: 1,
  speedFactor: 1.0,
  duration: 0.9,
  amplitude: BASE_AMPLITUDE,
};

/**
 * 按舰长自适应计算预警时间窗（秒）：
 *   - 鱼雷艇 (len=100) ≈ 3.0s，避免过早停火规避；
 *   - 护航舰 (len=156) ≈ 3.6s；
 *   - 驱逐舰 (len=194) ≈ 4.0s；
 *   - 轻巡   (len=272) ≈ 4.9s；
 *   - 重巡   (len=316) ≈ 5.4s，大船转向慢需要更早起舵。
 */
export function threatWindowForShip(ship: Ship): number {
  return clamp(BASE_THREAT_WINDOW + ((ship.len - REF_SHIP_LEN) / 200) * 2.2, MIN_THREAT_WINDOW, MAX_THREAT_WINDOW);
}

/**
 * 计算鱼雷在地形截断后的有效寿命（秒）：
 * 鱼雷撞上岛屿/礁石会提前引爆消失，提前截断可消除假警报，
 * 也能让轨迹推演自然识别「躲到礁石拐角后面」的安全收益。
 */
export function computeTorpedoEffectiveLife(p: Projectile, field: TerrainField | null, maxWindow: number): number {
  const limit = Math.min(p.life, maxWindow);
  if (!field || limit <= 0) return limit;
  const steps = Math.ceil(limit / SIM_DT);
  for (let i = 1; i <= steps; i++) {
    const t = Math.min(i * SIM_DT, limit);
    if (field.isBlockedCircle(p.x + p.vx * t, p.y + p.vy * t, p.r)) {
      return t;
    }
  }
  return limit;
}

// 收集所有「会在本舰预警时间窗内、且撞礁前命中本舰」的鱼雷（按舰体胶囊判定）
export function collectThreats(ship: Ship): ThreatItem[] {
  const game = getGameInstance();
  if (!game) return [];
  const window = threatWindowForShip(ship);
  const field = getTerrainField();
  const threats: ThreatItem[] = [];
  for (const p of game.projectiles) {
    if (p.owner === ship || p.kind !== "torpedo" || p.dead || p.fade !== undefined) continue;
    const rx = ship.x - p.x;
    const ry = ship.y - p.y;
    const rvx = ship.vx - p.vx;
    const rvy = ship.vy - p.vy;
    const vv = rvx * rvx + rvy * rvy;
    if (vv < 100) continue;
    const t = -(rx * rvx + ry * rvy) / vv;
    const maxT = Math.min(window, p.life);
    if (t < 0 || t > maxT) continue;
    // 鱼雷在到达本舰前就会撞地形提前引爆，不构成真实威胁
    const effectiveLife = computeTorpedoEffectiveLife(p, field, maxT);
    if (t > effectiveLife) continue;
    const miss = Math.hypot(rx + rvx * t, ry + rvy * t);
    const px = p.x + p.vx * t;
    const py = p.y + p.vy * t;
    const sx = ship.x + ship.vx * t;
    const sy = ship.y + ship.vy * t;
    const clearance = shipCapsuleClearance(px, py, { x: sx, y: sy, len: ship.len, wid: ship.wid, angle: ship.angle });
    if (clearance <= getWeaponSpec(p.type).dangerRadius) threats.push({ t, p, miss });
  }
  return threats;
}

/** 查找最早到达的来袭鱼雷威胁；没有则返回 null */
export function findThreat(ship: Ship): ThreatItem | null {
  const threats = collectThreats(ship);
  let best: ThreatItem | null = null;
  for (const th of threats) {
    if (!best || th.t < best.t) best = th;
  }
  return best;
}

/** 计算规避状态下的期望航向：优先使用规划航向，无规划航向时回退到旧的 Y 轴横移 */
export function computeEvasionHeading(ship: Ship): number {
  if (ship.evasionHeading !== null) return ship.evasionHeading;
  const bounds = shipBounds(ship);
  const targetY = clamp(ship.baseY + ship.evasionSide * ship.evasionAmplitude, bounds.minY, bounds.maxY);
  const remainY = targetY - ship.y;
  const forward = ship.dir > 0 ? 0 : Math.PI;
  if (Math.abs(remainY) <= 0.5) return forward;
  return Math.atan2(ship.evasionSide * Math.sin(DODGE_ANGLE), ship.dir * Math.cos(DODGE_ANGLE));
}

interface TorpedoSnapshot {
  p: Projectile;
  dangerRadius: number;
  effectiveLife: number;
}

/** 收集附近全部可能构成碰撞风险的存活鱼雷（含同轮齐射中的其他鱼雷与撞礁截断寿命） */
function collectNearbyTorpedoes(ship: Ship, window: number, field: TerrainField | null): TorpedoSnapshot[] {
  const game = getGameInstance();
  if (!game) return [];
  const maxDist = window * 180 + ship.len + 260;
  const maxDistSq = maxDist * maxDist;
  const list: TorpedoSnapshot[] = [];
  for (const p of game.projectiles) {
    if (p.owner === ship || p.kind !== "torpedo" || p.dead || p.fade !== undefined) continue;
    const dx = p.x - ship.x;
    const dy = p.y - ship.y;
    if (dx * dx + dy * dy > maxDistSq) continue;
    list.push({
      p,
      dangerRadius: getWeaponSpec(p.type).dangerRadius,
      effectiveLife: computeTorpedoEffectiveLife(p, field, window),
    });
  }
  return list;
}

interface ManeuverCandidate {
  heading: number;
  speedFactor: number;
  /** 是否为「梳雷」（与来袭鱼雷方向平行） */
  isCombing: boolean;
  /** 是否为「礁石/岛屿拐角掩体」机动 */
  isTerrainCover: boolean;
}

/** 检查落点进入礁石阴影区后是否仍有逃生出路（避免钻入死胡同） */
function hasCoverExit(field: TerrainField, bounds: Bounds, x: number, y: number, heading: number, radius: number): boolean {
  for (const offset of [0, 0.95, -0.95]) {
    const dir = heading + offset;
    const ex = x + Math.cos(dir) * TERRAIN_COVER_ESCAPE_LOOKAHEAD;
    const ey = y + Math.sin(dir) * TERRAIN_COVER_ESCAPE_LOOKAHEAD;
    if (ex < bounds.minX || ex > bounds.maxX || ey < bounds.minY || ey > bounds.maxY) continue;
    if (!field.isPathBlocked(x, y, dir, TERRAIN_COVER_ESCAPE_LOOKAHEAD, radius)) return true;
  }
  return false;
}

/**
 * 探测附近礁石/岛屿拐角掩体：
 * 当附近有礁石、且能在鱼雷到达前绕入其「背雷阴影区」并且不会钻死胡同时，
 * 生成至多 2 个掩体候选航向交由物理推演验证。
 */
function buildTerrainCoverCandidates(ship: Ship, primary: ThreatItem, field: TerrainField | null, bounds: Bounds): ManeuverCandidate[] {
  if (!field) return [];
  const radius = ship.wid / 2 + TERRAIN_MARGIN;
  const landDist = field.distanceToLand(ship.x, ship.y);
  if (landDist > TERRAIN_COVER_SENSE_DIST || landDist <= radius) return [];

  const maxSpeed = P.moveSpeed * ship.cruiseFactor * 1.4;
  const scored: { heading: number; turnCost: number }[] = [];

  for (const offset of TERRAIN_COVER_PROBE_ANGLES) {
    const heading = ship.angle + offset;
    const turnTime = Math.abs(offset) / (P.turnRate * SIM_TURN_EFFICIENCY);
    for (const dist of TERRAIN_COVER_PROBE_DISTS) {
      const arriveTime = turnTime + dist / Math.max(20, maxSpeed);
      // 时机判断：必须比鱼雷命中留出足够舵机余量，避免船头刚进掩体船尾还在外吃雷
      if (arriveTime > primary.t - TERRAIN_COVER_TIME_MARGIN) continue;

      const cx = ship.x + Math.cos(heading) * dist;
      const cy = ship.y + Math.sin(heading) * dist;
      if (cx < bounds.minX || cx > bounds.maxX || cy < bounds.minY || cy > bounds.maxY) continue;
      if (field.isBlockedCircle(cx, cy, radius)) continue;
      if (field.isPathBlocked(ship.x, ship.y, heading, dist, radius)) continue;
      if (!hasCoverExit(field, bounds, cx, cy, heading, radius)) continue;

      // 验证在 arriveTime 时刻，鱼雷到落点的视线是否被礁石/岛屿真正挡住
      const tx = primary.p.x + primary.p.vx * arriveTime;
      const ty = primary.p.y + primary.p.vy * arriveTime;
      const dx = cx - tx;
      const dy = cy - ty;
      const coverDist = Math.hypot(dx, dy);
      if (coverDist < 20) continue;
      const rayAngle = Math.atan2(dy, dx);
      if (!field.isPathBlocked(tx, ty, rayAngle, coverDist, primary.p.r)) continue;

      scored.push({ heading, turnCost: Math.abs(offset) + dist * 0.002 });
      break;
    }
  }

  scored.sort((a, b) => a.turnCost - b.turnCost);
  return scored.slice(0, 2).map((item) => ({
    heading: item.heading,
    speedFactor: 1.55,
    isCombing: false,
    isTerrainCover: true,
  }));
}

/** 构造分层候选规避机动：纯加减速 > 小角度微调 > 礁石拐角掩体 > 左/右舷大转向与梳雷 */
function buildManeuverCandidates(
  ship: Ship,
  threats: ThreatItem[],
  primary: ThreatItem,
  field: TerrainField | null,
  bounds: Bounds,
): ManeuverCandidate[] {
  const cur = ship.angle;
  const deg = Math.PI / 180;
  const candidates: ManeuverCandidate[] = [
    // 1. 第一梯队：纯加减速不转向（急刹 / 减速 / 保持 / 全速冲过）
    { heading: cur, speedFactor: EMERGENCY_MIN_SPEED, isCombing: false, isTerrainCover: false },
    { heading: cur, speedFactor: 0.55, isCombing: false, isTerrainCover: false },
    { heading: cur, speedFactor: 1.0, isCombing: false, isTerrainCover: false },
    { heading: cur, speedFactor: MAX_SPEED_FACTOR, isCombing: false, isTerrainCover: false },
    // 2. 第二梯队：小角度微调（±18°）配合加减速，规避同时不打断火力
    { heading: cur + 18 * deg, speedFactor: 0.45, isCombing: false, isTerrainCover: false },
    { heading: cur - 18 * deg, speedFactor: 0.45, isCombing: false, isTerrainCover: false },
    { heading: cur + 18 * deg, speedFactor: 1.5, isCombing: false, isTerrainCover: false },
    { heading: cur - 18 * deg, speedFactor: 1.5, isCombing: false, isTerrainCover: false },
    // 3. 相对当前航向的左/右舷机动
    { heading: cur + 45 * deg, speedFactor: 1.25, isCombing: false, isTerrainCover: false },
    { heading: cur - 45 * deg, speedFactor: 1.25, isCombing: false, isTerrainCover: false },
    { heading: cur + 75 * deg, speedFactor: 1.45, isCombing: false, isTerrainCover: false },
    { heading: cur - 75 * deg, speedFactor: 1.45, isCombing: false, isTerrainCover: false },
    { heading: cur + 115 * deg, speedFactor: 0.85, isCombing: false, isTerrainCover: false },
    { heading: cur - 115 * deg, speedFactor: 0.85, isCombing: false, isTerrainCover: false },
  ];

  // 4. 礁石/岛屿拐角掩体候选（时机允许时绕进背雷阴影区）
  for (const cover of buildTerrainCoverCandidates(ship, primary, field, bounds)) {
    candidates.push(cover);
  }

  // 5. 计算主威胁群的平均鱼雷航向，加入「迎雷梳雷」和「顺雷梳雷」
  let sumVx = 0;
  let sumVy = 0;
  for (const th of threats) {
    sumVx += th.p.vx;
    sumVy += th.p.vy;
  }
  if (Math.hypot(sumVx, sumVy) < 1e-3) {
    sumVx = primary.p.vx;
    sumVy = primary.p.vy;
  }
  if (Math.hypot(sumVx, sumVy) >= 1e-3) {
    const torpAngle = Math.atan2(sumVy, sumVx);
    candidates.push(
      { heading: torpAngle + Math.PI, speedFactor: 0.8, isCombing: true, isTerrainCover: false },
      { heading: torpAngle + Math.PI, speedFactor: 1.35, isCombing: true, isTerrainCover: false },
      { heading: torpAngle, speedFactor: 1.5, isCombing: true, isTerrainCover: false },
    );
  }

  return candidates;
}

interface SimulationResult {
  minClearance: number;
  hitObstacle: boolean;
  allyPenalty: number;
  clearTime: number;
  displacement: number;
}

/** 对单个候选机动做前向物理推演，评估全程最小鱼雷净空、地形/边界安全性与脱离时刻 */
function simulateManeuver(
  ship: Ship,
  cand: ManeuverCandidate,
  torpedoes: readonly TorpedoSnapshot[],
  simDuration: number,
  bounds: Bounds,
  field: TerrainField | null,
  allies: readonly Ship[],
): SimulationResult {
  let x = ship.x;
  let y = ship.y;
  let angle = ship.angle;
  let speedFactor = ship.speedFactor;
  const effectiveMinSpeed = Math.min(ship.speedMin, EMERGENCY_MIN_SPEED);
  const targetSpeed = clamp(cand.speedFactor, effectiveMinSpeed, ship.speedMax);
  const maxTurnStep = P.turnRate * SIM_TURN_EFFICIENCY * SIM_DT;
  const terrainRadius = ship.wid / 2 + TERRAIN_MARGIN;

  let minClearance = Infinity;
  let hitObstacle = false;
  let allyPenalty = 0;
  let lastDangerT = 0;

  const steps = Math.max(1, Math.ceil(simDuration / SIM_DT));
  for (let i = 1; i <= steps; i++) {
    const t = i * SIM_DT;
    speedFactor = approachValue(speedFactor, targetSpeed, ship.accelRate * EMERGENCY_ACCEL_MULT * SIM_DT);
    angle = approachAngle(angle, cand.heading, maxTurnStep);
    const stepSpeed = P.moveSpeed * ship.cruiseFactor * speedFactor;
    x += Math.cos(angle) * stepSpeed * SIM_DT;
    y += Math.sin(angle) * stepSpeed * SIM_DT;

    if (x < bounds.minX || x > bounds.maxX || y < bounds.minY || y > bounds.maxY) {
      hitObstacle = true;
      x = clamp(x, bounds.minX, bounds.maxX);
      y = clamp(y, bounds.minY, bounds.maxY);
    }
    if (!hitObstacle && field?.isBlockedCircle(x, y, terrainRadius)) {
      hitObstacle = true;
    }

    for (const item of torpedoes) {
      // 鱼雷已耗尽或已提前撞礁引爆
      if (t > item.effectiveLife) continue;
      const px = item.p.x + item.p.vx * t;
      const py = item.p.y + item.p.vy * t;
      const clearance = shipCapsuleClearance(px, py, { x, y, len: ship.len, wid: ship.wid, angle }) - item.dangerRadius;
      if (clearance < minClearance) minClearance = clearance;
      if (clearance < CLEAR_MARGIN * 1.6) lastDangerT = t;
    }

    // 轻度惩罚贴近友舰的轨迹，减少同队双船躲雷互撞
    for (const ally of allies) {
      const ax = ally.x + ally.vx * t;
      const ay = ally.y + ally.vy * t;
      const safeSep = (ship.len + ally.len) * 0.35 + 24;
      const dist = Math.hypot(x - ax, y - ay);
      if (dist < safeSep) {
        allyPenalty = Math.max(allyPenalty, ((safeSep - dist) / safeSep) * 28);
      }
    }
  }

  return {
    minClearance,
    hitObstacle,
    allyPenalty,
    clearTime: Math.max(MIN_EVASION_DURATION, lastDangerT + 0.25),
    displacement: Math.hypot(x - ship.x, y - ship.y),
  };
}

/** 综合评价候选机动得分：安全脱险与不撞地形/边界为硬优先，其次纯加减速 > 微调 > 掩体/大转向 */
function scoreCandidate(ship: Ship, cand: ManeuverCandidate, sim: SimulationResult): number {
  const safe = sim.minClearance >= CLEAR_MARGIN;
  const turnAbs = Math.abs(angleDiff(ship.angle, cand.heading));
  const turnCost = turnAbs * 22;
  const speedChangeCost = Math.abs(cand.speedFactor - ship.speedFactor) * 8;
  const combingBonus = cand.isCombing ? 6 : 0;
  const coverBonus = cand.isTerrainCover ? TERRAIN_COVER_BONUS : 0;

  let score = 0;
  if (safe) {
    score += 10_000;
    score += Math.min(sim.minClearance, SCORE_CLEARANCE_CAP) * 0.9;
    // 分层优先级：能纯加减速躲掉的绝不转向；能小幅微调躲掉的绝不大甩头
    if (turnAbs <= SPEED_ONLY_MAX_TURN) {
      score += SPEED_ONLY_BONUS - speedChangeCost;
    } else if (turnAbs <= GENTLE_TURN_MAX) {
      score += GENTLE_TURN_BONUS - turnCost - speedChangeCost * 0.5;
    } else {
      score -= turnCost;
    }
    score += combingBonus + coverBonus;
  } else {
    // 无法完全脱离时，以最大净空为主（两害相权取其轻）
    score += sim.minClearance * 25 - turnCost * 0.25;
  }

  if (sim.hitObstacle) score -= 4000;
  score -= sim.allyPenalty;
  return score;
}

export class DefaultEvasionBehavior implements EvasionBehavior {
  private readonly fallbackPlan: EvasionPlan = DEFAULT_EVASION_PLAN;

  decide(ship: Ship, threat: ThreatItem): EvasionPlan | null {
    const window = threatWindowForShip(ship);
    const field = getTerrainField();
    const threats = collectThreats(ship);
    const torpedoes = collectNearbyTorpedoes(ship, window, field);

    if (torpedoes.length === 0) {
      const torpAngle = Math.atan2(threat.p.vy, threat.p.vx);
      const heading = torpAngle + Math.PI;
      const turn = angleDiff(ship.angle, heading);
      return { ...this.fallbackPlan, heading, side: turn >= 0 ? 1 : -1, allowFire: false };
    }

    let latestThreatT = threat.t;
    for (const th of threats) {
      if (th.t > latestThreatT) latestThreatT = th.t;
    }
    const simDuration = clamp(latestThreatT + 0.6, 1.4, window);
    const bounds = shipBounds(ship);
    const game = getGameInstance();
    const allies: Ship[] = [];
    if (game) {
      const allySense = ship.len * 3 + 280;
      for (const other of game.ships) {
        if (!other.alive || other === ship || other.team !== ship.team) continue;
        if (Math.hypot(other.x - ship.x, other.y - ship.y) <= allySense) allies.push(other);
      }
    }

    const candidates = buildManeuverCandidates(ship, threats, threat, field, bounds);
    let bestCand = candidates[0];
    let bestSim: SimulationResult | null = null;
    let bestScore = -Infinity;

    for (const cand of candidates) {
      const sim = simulateManeuver(ship, cand, torpedoes, simDuration, bounds, field, allies);
      const score = scoreCandidate(ship, cand, sim);
      if (score > bestScore) {
        bestScore = score;
        bestCand = cand;
        bestSim = sim;
      }
    }

    const turnDiff = angleDiff(ship.angle, bestCand.heading);
    const side: 1 | -1 = turnDiff >= 0 ? 1 : -1;
    const allowFire = Math.abs(turnDiff) <= GENTLE_TURN_MAX;
    const effectiveMinSpeed = Math.min(ship.speedMin, EMERGENCY_MIN_SPEED);
    const duration = clamp(bestSim ? bestSim.clearTime : threat.t, MIN_EVASION_DURATION, MAX_EVASION_DURATION);
    const amplitude = clamp(bestSim ? Math.round(bestSim.displacement) : BASE_AMPLITUDE, BASE_AMPLITUDE, 240);

    return {
      side,
      heading: bestCand.heading,
      allowFire,
      speedFactor: clamp(bestCand.speedFactor, effectiveMinSpeed, ship.speedMax),
      duration,
      amplitude,
    };
  }
}
