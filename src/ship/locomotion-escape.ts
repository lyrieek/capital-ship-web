// 死角预防与卡位脱困：地形 + 限制区联合前瞻避让、卡位短时倒车拉出与微速原地快转兜底。
// 注：不在此改动地图岛屿或限制区几何排布（方向 3 留待后续按需调整），窄夹角由本模块统一兜底。
import type { Ship } from "./ship";
import { shipBounds } from "./bounds";
import { angleDiff, clamp } from "../game/utils";
import { getGameInstance } from "../game/Game";
import type { TerrainField } from "../terrain";
import { isShipPathBlocked } from "./ship-avoidance";

const ESCAPE_DIRECTIONS = 16;
const ESCAPE_LOOK_AHEAD = 200;
// 脱困基本对准后的稳健驶出速度倍率
const ESCAPE_SPEED_FACTOR = 0.7;
// 脱困倒车：逃逸方向在船尾附近时先短时低速倒车拉出夹角，避免顶死在岛与边界之间
const ESCAPE_REVERSE_TRIGGER_ANGLE = (95 * Math.PI) / 180;
const ESCAPE_REVERSE_EXIT_ANGLE = (55 * Math.PI) / 180;
const ESCAPE_REVERSE_DURATION = 1.8;
const ESCAPE_REVERSE_COOLDOWN = 2.5;
const ESCAPE_REVERSE_SPEED = 0.38;
// 脱困兜底原地/微速回转：倒车受阻或仍需大角度掉头时极低速快转，先甩开船头再前进
const ESCAPE_PIVOT_ANGLE = (45 * Math.PI) / 180;
export const ESCAPE_PIVOT_SPEED = 0.08;
const ESCAPE_PIVOT_TURN_MULT = 2.0;
// 联合前瞻采样角度偏移（地形 + 限制区边界统一避让）
const JOINT_AVOID_OFFSETS = [0, 25, -25, 50, -50, 80, -80, 115, -115, 150, -150, 180].map((d) => (d * Math.PI) / 180);

export interface EscapeMemory {
  escapeReverseT: number;
  escapeReverseCooldown: number;
}

export interface EscapeDrive {
  targetSpeed: number;
  travelSign: 1 | -1;
  turnRateMult: number;
}

/** 地形 + 限制区联合路径检查：任意采样点越界或撞地形均视为不通 */
export function isJointPathBlocked(
  ship: Ship,
  field: TerrainField | null,
  heading: number,
  lookAhead: number,
  radius: number,
  checkBounds: boolean,
): boolean {
  const bounds = checkBounds ? shipBounds(ship) : null;
  const cos = Math.cos(heading);
  const sin = Math.sin(heading);
  for (const ratio of [0.25, 0.5, 0.75, 1]) {
    const px = ship.x + cos * lookAhead * ratio;
    const py = ship.y + sin * lookAhead * ratio;
    if (bounds && (px < bounds.minX || px > bounds.maxX || py < bounds.minY || py > bounds.maxY)) {
      return true;
    }
    if (field?.isBlockedCircle(px, py, radius)) {
      return true;
    }
  }
  return false;
}

/**
 * 地形 + 限制区联合前瞻避让：从期望航向开始全周试探，优先贴近当前航向一侧，
 * 避免为了躲岛一头扎进限制区死角，或顺着边界直撞岛屿。
 */
export function avoidTerrainAndBounds(
  ship: Ship,
  field: TerrainField | null,
  desired: number,
  radius: number,
  checkBounds: boolean,
  lookAhead = Math.max(170, ship.len * 0.75),
): number {
  const preferLeft = angleDiff(ship.angle, desired) < 0;
  const candidates = JOINT_AVOID_OFFSETS.map((offset) => desired + (preferLeft ? -offset : offset));
  for (const angle of candidates) {
    if (!isJointPathBlocked(ship, field, angle, lookAhead, radius, checkBounds)) return angle;
  }
  const shortLook = lookAhead * 0.5;
  for (const angle of candidates) {
    if (!isJointPathBlocked(ship, field, angle, shortLook, radius, checkBounds)) return angle;
  }
  // 全方向受限时退回离岸最远且尽量在界内的方向
  const bounds = checkBounds ? shipBounds(ship) : null;
  const probeDist = Math.max(radius, shortLook * 0.6);
  let bestAngle = desired;
  let bestScore = -Infinity;
  for (const angle of candidates) {
    const px = ship.x + Math.cos(angle) * probeDist;
    const py = ship.y + Math.sin(angle) * probeDist;
    const landClear = field ? field.distanceToLand(px, py) : probeDist;
    const boundClear = bounds ? Math.min(px - bounds.minX, bounds.maxX - px, py - bounds.minY, bounds.maxY - py) : probeDist;
    const score = Math.min(landClear, boundClear) - Math.abs(angleDiff(ship.angle, angle)) * 12;
    if (score > bestScore) {
      bestScore = score;
      bestAngle = angle;
    }
  }
  return bestAngle;
}

/** 卡位脱困：挑一个前方通畅、尽量远离岛屿与边界的开阔方向 */
export function findEscapeHeading(ship: Ship, field: TerrainField | null, avoidMargin: number): number {
  const bounds = shipBounds(ship);
  const radius = ship.wid / 2 + avoidMargin;
  const lookAhead = Math.max(ESCAPE_LOOK_AHEAD, ship.len * 0.9);
  const ships = getGameInstance()?.ships ?? [];
  let best = ship.angle;
  let bestScore = -Infinity;
  for (let i = 0; i < ESCAPE_DIRECTIONS; i++) {
    const heading = (i * Math.PI * 2) / ESCAPE_DIRECTIONS;
    // 轻微偏好当前航向，但以“真正开阔通畅”为主（允许果断往船尾开阔水域倒车/掉头）
    let score = -Math.abs(angleDiff(ship.angle, heading)) * 0.25;
    if (!field || !field.isPathBlocked(ship.x, ship.y, heading, lookAhead, radius)) score += 3.5;
    if (!isShipPathBlocked(ship, heading, ships)) score += 1.5;
    const px = ship.x + Math.cos(heading) * lookAhead;
    const py = ship.y + Math.sin(heading) * lookAhead;
    if (px < bounds.minX || px > bounds.maxX || py < bounds.minY || py > bounds.maxY) {
      score -= 4.5;
    } else {
      // 奖励离边界与岸线都更远的方向，避免挑到贴边窄缝
      const boundMargin = Math.min(px - bounds.minX, bounds.maxX - px, py - bounds.minY, bounds.maxY - py);
      score += clamp(boundMargin / 200, 0, 1.2);
      if (field) {
        score += clamp(field.distanceToLand(px, py) / 200, 0, 1.2);
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = heading;
    }
  }
  return best;
}

/**
 * 脱困动力分配：
 *   1. 逃逸方向在船尾附近且后方通畅 → 短时低速倒车拉出死角，同时大舵角甩头；
 *   2. 倒车受阻或拉出后仍需大角度转向 → 原地/微速快转先对准开阔海域；
 *   3. 航向基本对准 → 低速稳健驶出。
 */
export function resolveEscapeDrive(
  ship: Ship,
  memory: EscapeMemory,
  field: TerrainField | null,
  escapeHeading: number,
  terrainRadius: number,
  dt: number,
): EscapeDrive {
  memory.escapeReverseT = Math.max(0, memory.escapeReverseT - dt);
  memory.escapeReverseCooldown = Math.max(0, memory.escapeReverseCooldown - dt);

  const angleErr = Math.abs(angleDiff(ship.angle, escapeHeading));
  const rearHeading = ship.angle + Math.PI;
  const rearProbe = Math.max(70, ship.len * 0.35);
  const rearBlocked = isJointPathBlocked(ship, field, rearHeading, rearProbe, terrainRadius, true);

  if (memory.escapeReverseT <= 0 && memory.escapeReverseCooldown <= 0 && angleErr >= ESCAPE_REVERSE_TRIGGER_ANGLE && !rearBlocked) {
    memory.escapeReverseT = ESCAPE_REVERSE_DURATION;
    memory.escapeReverseCooldown = ESCAPE_REVERSE_DURATION + ESCAPE_REVERSE_COOLDOWN;
  }

  if (memory.escapeReverseT > 0) {
    if (angleErr < ESCAPE_REVERSE_EXIT_ANGLE || rearBlocked) {
      memory.escapeReverseT = 0;
    } else {
      return { targetSpeed: ESCAPE_REVERSE_SPEED, travelSign: -1, turnRateMult: ESCAPE_PIVOT_TURN_MULT };
    }
  }

  if (angleErr > ESCAPE_PIVOT_ANGLE) {
    return { targetSpeed: ESCAPE_PIVOT_SPEED, travelSign: 1, turnRateMult: ESCAPE_PIVOT_TURN_MULT };
  }

  return {
    targetSpeed: clamp(ESCAPE_SPEED_FACTOR, ship.speedMin, ship.speedMax),
    travelSign: 1,
    turnRateMult: 1.35,
  };
}
