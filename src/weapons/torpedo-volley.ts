// 鱼雷齐射规划：开火前先判断这一轮鱼雷值不值得打。
//
// 规则：
//   1. 目标横船（船体大致垂直于我方视线）时按完整 3~5 枚齐射；
//      目标船头/船尾对着我方时只打最少 3 枚，避免把鱼雷浪费在很窄的投影上。
//   2. 鱼雷航线近处（TORPEDO_NEAR_FRIENDLY_DISTANCE）有友舰时不发射，避免开局就误伤；
//      更远的友舰会收到鱼雷预警自行规避，不再拖累发射舰的判断。
//      主炮炮弹的同类检查在 ShipImpl 开火前用 friendly-fire 的同一套逻辑完成。
//   3. 航线被岛屿/礁石挡住时不发射，鱼雷会撞地形，打不中目标。
//
// 这里只做「能不能打 / 打几枚」的纯计算，不创建弹药；
// 真正发射仍由 fireWeapon 统一处理，保证弹道和散布参数只有一份。
import { angleDiff } from "../game/utils";
import type { TerrainField } from "../terrain";
import { muzzlePoint, predictAim, rollSalvo, scaleScatterByDistance } from "./fire";
import { isFriendlyFireRisk, TORPEDO_NEAR_FRIENDLY_DISTANCE } from "./friendly-fire";
import { getWeaponSpec, type WeaponSpec } from "./spec";

/** 目标不是横船时也至少打这么多枚 */
export const TORPEDO_MIN_SALVO = 3;

/** 船体与视线的夹角在 90°±该值内，才算「横船面对我方」 */
const BROADSIDE_TOLERANCE = (35 * Math.PI) / 180;

/** 判断友舰是否会挡在鱼雷航线上时额外留出的安全半径 */
const FRIENDLY_SAFETY_MARGIN = 24;

/** 地形遮挡检测的采样步长 */
const TERRAIN_SAMPLE_STEP = 24;

/** 鱼雷规划需要的舰船信息（Ship 结构天然满足） */
export interface TorpedoVolleyShip {
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  len: number;
  wid: number;
  team: "red" | "blue";
  alive: boolean;
}

/** 鱼雷危险射界检查需要的港口信息（Port 结构天然满足） */
export interface TorpedoVolleyPort {
  x: number;
  y: number;
  len: number;
  wid: number;
  team: "red" | "blue";
  alive: boolean;
}

export interface TorpedoVolleyParams {
  /** 发射舰船 */
  shooter: TorpedoVolleyShip;
  /** 目标舰船 */
  target: TorpedoVolleyShip;
  /** 战场上的全部舰船，用于友舰误伤检查 */
  ships: readonly TorpedoVolleyShip[];
  /** 战场上的全部港口，用于检查自家港口是否处于危险射界 */
  ports?: readonly TorpedoVolleyPort[];
  /** 地形场；null 表示没有地形遮挡 */
  field: TerrainField | null;
  /** 武器参数，缺省用鱼雷预设 */
  spec?: WeaponSpec;
  /** 随机源，缺省 Math.random */
  random?: () => number;
}

export interface TorpedoVolleyPlan {
  /** 本次齐射数量 */
  salvo: number;
  /** 齐射开始时预测的瞄准点；后续每一发都朝这里发射 */
  aim: { x: number; y: number };
}

/** 目标是否把船体横过来面对发射舰（横船投影更大，值得多打几枚） */
function isBroadside(shooter: TorpedoVolleyShip, target: TorpedoVolleyShip): boolean {
  // 从目标看发射舰的方位；目标航向与这条视线的夹角约 90° 时就是横船
  const toShooter = Math.atan2(shooter.y - target.y, shooter.x - target.x);
  const offset = Math.abs(angleDiff(target.angle, toShooter));
  return Math.abs(offset - Math.PI / 2) <= BROADSIDE_TOLERANCE;
}

/** 沿线段按固定步长采样，判断是否会撞上岛屿或礁石（含可选的扇形散布宽度） */
function isSegmentBlockedByTerrain(
  field: TerrainField,
  from: { x: number; y: number },
  toX: number,
  toY: number,
  radius: number,
  endSpread = 0,
): boolean {
  const dx = toX - from.x;
  const dy = toY - from.y;
  const distance = Math.hypot(dx, dy);
  if (distance <= 0.001) return false;
  const dirX = dx / distance;
  const dirY = dy / distance;
  const perpX = -dirY;
  const perpY = dirX;
  const totalDist = distance + radius;
  const steps = Math.max(1, Math.ceil(totalDist / TERRAIN_SAMPLE_STEP));

  for (let i = 0; i <= steps; i++) {
    const travel = (i / steps) * totalDist;
    const cx = from.x + dirX * travel;
    const cy = from.y + dirY * travel;
    if (field.isBlockedCircle(cx, cy, radius)) return true;

    if (endSpread > 0) {
      const lateral = endSpread * Math.min(1, travel / distance);
      if (lateral > 1) {
        if (field.isBlockedCircle(cx + perpX * lateral, cy + perpY * lateral, radius)) return true;
        if (field.isBlockedCircle(cx - perpX * lateral, cy - perpY * lateral, radius)) return true;
      }
    }
  }
  return false;
}

/**
 * 检查船体与目标/瞄准点之间是否有岛屿或礁石阻挡。
 * 从船体中心出发并考虑齐射散布宽度，避免近岸或隔岛发射鱼雷撞岛。
 */
export function isTorpedoTerrainBlocked(
  field: TerrainField,
  shooter: { x: number; y: number },
  aimX: number,
  aimY: number,
  spec: WeaponSpec,
  target?: { x: number; y: number },
): boolean {
  const aimDist = Math.hypot(aimX - shooter.x, aimY - shooter.y);
  const spread = scaleScatterByDistance(spec.scatter, aimDist);
  if (isSegmentBlockedByTerrain(field, shooter, aimX, aimY, spec.radius, spread)) return true;
  if (target && isSegmentBlockedByTerrain(field, shooter, target.x, target.y, spec.radius, 0)) return true;
  return false;
}

/**
 * 危险射界检查：如果自家港口在鱼雷射程内，并且位于本次鱼雷发射的角度范围内，
 * 则判定为处于危险射界，禁止自动发射鱼雷，避免误伤或浪费鱼雷。
 */
export function isFriendlyPortInDangerArc(
  shooter: { x: number; y: number; team: "red" | "blue" },
  ports: readonly TorpedoVolleyPort[],
  aimX: number,
  aimY: number,
  spec: WeaponSpec,
): boolean {
  if (ports.length === 0) return false;
  const aimDx = aimX - shooter.x;
  const aimDy = aimY - shooter.y;
  const aimDist = Math.hypot(aimDx, aimDy);
  if (aimDist <= 0.001) return false;

  const aimAngle = Math.atan2(aimDy, aimDx);
  const spread = scaleScatterByDistance(spec.scatter, aimDist);
  const spreadHalfAngle = Math.atan2(spread + spec.radius, aimDist);

  for (const port of ports) {
    if (!port.alive || port.team !== shooter.team) continue;
    const portRadius = Math.max(port.len, port.wid) * 0.5;
    const distToPort = Math.hypot(port.x - shooter.x, port.y - shooter.y);
    if (distToPort > spec.range + portRadius) continue;

    const angleToPort = Math.atan2(port.y - shooter.y, port.x - shooter.x);
    const portHalfAngle = Math.atan2(portRadius + spec.radius + FRIENDLY_SAFETY_MARGIN, Math.max(1, distToPort));
    if (Math.abs(angleDiff(aimAngle, angleToPort)) <= spreadHalfAngle + portHalfAngle) {
      return true;
    }
  }
  return false;
}

/**
 * 规划一轮鱼雷齐射。
 * @returns 可以发射时返回齐射数量；风险太高（友舰 / 自家港口危险射界 / 地形）时返回 null
 */
export function planTorpedoVolley(params: TorpedoVolleyParams): TorpedoVolleyPlan | null {
  const { shooter, target, ships, ports = [], field } = params;
  const spec = params.spec ?? getWeaponSpec("torp");
  const random = params.random ?? Math.random;

  // 预测目标位置，和真正发射时使用同一套提前量
  const aim = predictAim(shooter, target, spec.speed);
  const dx = aim.x - shooter.x;
  const dy = aim.y - shooter.y;
  const distance = Math.hypot(dx, dy);
  if (distance <= 0.001) return null;
  const dirX = dx / distance;
  const dirY = dy / distance;

  // 鱼雷从炮口射出，而不是船心；友舰检查从炮口开始
  const muzzle = muzzlePoint(shooter, Math.atan2(dy, dx), spec.muzzleOffset);

  // 1) 地形遮挡：船体与目标/瞄准点之间有岛屿或礁石时不发射
  if (field && isTorpedoTerrainBlocked(field, shooter, aim.x, aim.y, spec, target)) return null;

  // 2) 危险射界：自家港口在鱼雷射程与发射角度范围内时不发射
  if (isFriendlyPortInDangerArc(shooter, ports, aim.x, aim.y, spec)) return null;

  // 3) 友舰误伤：只看近处航线，远处的友舰会在鱼雷接近时自行规避
  const checkDistance = Math.min(spec.range, TORPEDO_NEAR_FRIENDLY_DISTANCE);
  const pathEnd = { x: muzzle.x + dirX * checkDistance, y: muzzle.y + dirY * checkDistance };
  const friendlyRisk = isFriendlyFireRisk({
    shooter,
    ships,
    from: muzzle,
    to: pathEnd,
    speed: spec.speed,
    projectileRadius: spec.radius,
    safetyMargin: FRIENDLY_SAFETY_MARGIN,
    spread: scaleScatterByDistance(spec.scatter, distance),
    spreadDistance: distance,
    // 只对近处航线负责：更远的友舰会收到鱼雷预警自行规避
    ignoreBeyondPath: true,
  });
  if (friendlyRisk) return null;

  // 3) 横船才值得打满齐射；否则只打最低数量，节省鱼雷
  const salvo = isBroadside(shooter, target) ? Math.max(TORPEDO_MIN_SALVO, rollSalvo(spec, random)) : TORPEDO_MIN_SALVO;
  return { salvo, aim };
}
