/**
 * 综合打分索敌与防抖动模块。
 *
 * 替代原来「只选最近敌舰」的简单规则，综合考虑：
 *   1. 距离与射程（有效射程内优先）；
 *   2. 残血收割（优先补刀减少敌方火力）；
 *   3. 威胁度（正在高速逼近的敌舰、携雷且鱼雷即将就绪的雷击舰）；
 *   4. 己方集火分散（避免全队扎堆追同一艘船，残血目标惩罚减半）；
 *   5. 当前目标锁定惯性（防相邻目标来回切换导致船体抽头）。
 */
import type { CombatTarget, Ship } from "./ship";
import { getGameInstance } from "../game/Game";
import { clamp } from "../game/utils";
import { getWeaponSpec } from "../weapons";
import { getShipClassSpec } from "./ship-class";
import { resolveTurretSpec } from "./turret-controller";

const DEFAULT_GUN_RANGE = getWeaponSpec("shell").range;

// 防抖动参数：至少锁定满 MIN_TARGET_LOCK_TIME 后，每隔 RETARGET_INTERVAL 重评估一次
export const MIN_TARGET_LOCK_TIME = 3.0;
export const RETARGET_INTERVAL = 1.0;

// 评分权重
const DIST_BASE_WEIGHT = 100;
const IN_RANGE_BONUS = 25;
const LOW_HP_WEIGHT = 35;
const FINISH_HP_THRESHOLD = 0.35;
const FINISH_HP_BONUS = 14;
const CLOSING_MAX_BONUS = 18;
const CLOSING_REF_SPEED = 70;
const TORP_THREAT_RANGE = 1200;
const TORP_THREAT_BONUS = 14;
const TORP_READY_BONUS = 10;
const FOCUS_PENALTY_PER_ALLY = 12;
const FOCUS_PENALTY_MAX_ALLIES = 3;
const STICKY_MULTIPLIER = 1.22;
const STICKY_FLAT_BONUS = 12;

/** 计算本舰最大主炮有效射程（像素） */
export function shipMaxGunRange(ship: Ship): number {
  const spec = ship.spec ?? getShipClassSpec(ship.shipClass);
  let maxRange = 0;
  for (let i = 0; i < spec.turrets.length; i++) {
    const range = resolveTurretSpec(spec, i).range;
    if (range > maxRange) maxRange = range;
  }
  return maxRange > 0 ? maxRange : DEFAULT_GUN_RANGE;
}

/** 评估单个敌方舰船对本舰的目标优先级得分 */
export function scoreEnemyShip(ship: Ship, enemy: Ship, currentTarget: CombatTarget | null, effRange: number, allyFocusCount: number): number {
  const dx = enemy.x - ship.x;
  const dy = enemy.y - ship.y;
  const dist = Math.hypot(dx, dy);

  // 1. 距离分 + 射程内加成
  let score = DIST_BASE_WEIGHT / (1 + dist / (effRange * 0.7));
  if (dist <= effRange) score += IN_RANGE_BONUS;

  // 2. 残血收割分
  const hpRatio = enemy.maxHp > 0 ? clamp(enemy.hp / enemy.maxHp, 0, 1) : 1;
  score += (1 - hpRatio) * LOW_HP_WEIGHT;
  if (hpRatio <= FINISH_HP_THRESHOLD && dist <= effRange * 1.35) {
    score += FINISH_HP_BONUS;
  }

  // 3. 威胁分：正在冲向本舰 + 近距鱼雷威胁
  if (dist > 1 && dist < effRange * 1.4) {
    // 敌舰朝本舰方向的速度分量（正值表示正在逼近）
    const closingSpeed = (-dx * enemy.vx - dy * enemy.vy) / dist;
    if (closingSpeed > 10) {
      score += clamp((closingSpeed - 10) / CLOSING_REF_SPEED, 0, 1) * CLOSING_MAX_BONUS;
    }
  }
  if (enemy.torpedoSalvoMax > 0 && dist < TORP_THREAT_RANGE) {
    score += TORP_THREAT_BONUS;
    if (enemy.torpCD <= 2) score += TORP_READY_BONUS;
  }

  // 4. 己方集火分散：避免全队扎堆打同一艘船（残血目标允许集火，惩罚减半）
  if (allyFocusCount > 0) {
    const capped = Math.min(FOCUS_PENALTY_MAX_ALLIES, allyFocusCount);
    const penaltyScale = hpRatio <= 0.4 ? 0.5 : 1;
    score -= capped * FOCUS_PENALTY_PER_ALLY * penaltyScale;
  }

  // 5. 锁定惯性加成（防抖动）
  if (enemy === currentTarget) {
    score = score * STICKY_MULTIPLIER + STICKY_FLAT_BONUS;
  }

  return score;
}

/**
 * 为本舰选择最优战斗目标：
 *   - 优先按综合评分选择存活敌舰；
 *   - 场上无存活敌舰时，回退到最近的存活敌方港口。
 */
export function selectBestTarget(ship: Ship, currentTarget: CombatTarget | null = ship.target): CombatTarget | null {
  const game = getGameInstance();
  if (!game) return null;

  const effRange = shipMaxGunRange(ship);
  const focusCounts = new Map<CombatTarget, number>();
  for (const s of game.ships) {
    if (!s.alive || s === ship || s.team !== ship.team || !s.target) continue;
    focusCounts.set(s.target, (focusCounts.get(s.target) ?? 0) + 1);
  }

  let bestShip: Ship | null = null;
  let bestScore = -Infinity;
  for (const enemy of game.ships) {
    if (enemy.team === ship.team || !enemy.alive) continue;
    const focus = focusCounts.get(enemy) ?? 0;
    const score = scoreEnemyShip(ship, enemy, currentTarget, effRange, focus);
    if (score > bestScore) {
      bestScore = score;
      bestShip = enemy;
    }
  }
  if (bestShip) return bestShip;

  // 场上无存活敌舰时攻击最近的存活敌方港口
  let bestPort: CombatTarget | null = null;
  let bestPortDistSq = Infinity;
  for (const port of game.ports) {
    if (port.team === ship.team || !port.alive) continue;
    const d = (port.x - ship.x) ** 2 + (port.y - ship.y) ** 2;
    if (d < bestPortDistSq) {
      bestPortDistSq = d;
      bestPort = port;
    }
  }
  return bestPort;
}
