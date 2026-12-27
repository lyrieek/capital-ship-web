// 重巡洋舰行动模式：中远程抢 T 字横头 + 摆角全齐射 + 稳健走位 + 残血舰尾拖刀。
//
//   1. 远距压制：保持在最大主炮射程的 85% 左右（约 950px+），发挥 203mm 主炮与校射收束优势；
//   2. 抢 T 字横头与斜角齐射：优先向敌舰航向正前方一侧展开横队，并与目标保持约 75° 斜角——
//      既让前 A/B + 后 X 全部 3 座炮塔同时进入 126° 射界实现 9 管全齐射，又减少正横受弹面积；
//   3. 沉稳少掉头：放宽 loop 触发阈值、平滑航速，避免频繁大转向打断火控校射；
//   4. 残血拖刀（retreat）：血量 < 35% 且敌舰压近时，背离敌舰带小斜角拉远并用舰尾炮塔持续还击。
import type { CombatTarget, Ship } from "../ship";
import { getGameInstance } from "../../game/Game";
import { angleDiff, clamp } from "../../game/utils";
import { getTerrainField } from "../../terrain";
import { isHeadingOutOfBounds } from "../locomotion";
import { shipMaxGunRange } from "../targeting";
import { SmallShipAction } from "./SmallShipAction";
import type { ActionDisplayState, ActionIntent } from "./ActionMode";

// 最低交战环绕半径（像素）
const MIN_CA_ORBIT_RADIUS = 950;
// 摆角齐射理想夹角（75°）：保证前/后 126° 半射界炮塔全部开火，同时避免 90° 纯正横
const BROADSIDE_ANGLE = (75 * Math.PI) / 180;
// 距离修正最大偏角（比小船更克制，保持沉稳走位）
const MAX_RADIAL_CORRECTION = (36 * Math.PI) / 180;
// 抢 T 字横头：只有敌舰速度高于该值才评估其航向提前点
const CROSSING_T_MIN_SPEED = 15;
const BOUNDARY_LOOK_AHEAD = 260;

// 沉稳航速档位（保持炮台稳定与校射节奏）
const CA_APPROACH_SPEED = 1.25;
const CA_ENGAGE_MIN_SPEED = 0.72;
const CA_ENGAGE_BASE_SPEED = 0.85;
const CA_ENGAGE_MAX_SPEED = 1.05;
const CA_LOOP_SPEED = 1.2;
const CA_BEHIND_ANGLE = (132 * Math.PI) / 180;
const CA_TOO_CLOSE_FACTOR = 0.45;
const CA_LOOP_MIN_TIME = 1.2;
const CA_LOOP_EXIT_FACTOR = 0.62;

// 残血拖刀参数
const KITE_ENTER_HP_RATIO = 0.35;
const KITE_EXIT_HP_RATIO = 0.45;
const KITE_TRIGGER_RANGE_FACTOR = 0.85;
const KITE_SAFE_RANGE_FACTOR = 1.05;
const KITE_SPEED = 1.35;
const KITE_ANGLE_OFFSET = (28 * Math.PI) / 180;

export class HeavyCruiserAction extends SmallShipAction {
  readonly name = "heavy-cruiser";

  private kiting = false;
  private sideHoldT = 0;
  private readonly minOrbitRadius = MIN_CA_ORBIT_RADIUS;

  override getDisplayState(): ActionDisplayState {
    if (this.kiting) return "retreat";
    return super.getDisplayState();
  }

  reset(): void {
    super.reset();
    this.kiting = false;
    this.sideHoldT = 0;
  }

  protected override orbitRadius(ship: Ship): number {
    return Math.max(this.minOrbitRadius, Math.round(shipMaxGunRange(ship) * 0.85));
  }

  update(ship: Ship, dt: number): ActionIntent {
    const maxRange = shipMaxGunRange(ship);
    const hpRatio = ship.maxHp > 0 ? ship.hp / ship.maxHp : 1;
    const nearestEnemy = HeavyCruiserAction.nearestEnemy(ship);
    const nearestDist = nearestEnemy ? Math.hypot(nearestEnemy.x - ship.x, nearestEnemy.y - ship.y) : Infinity;

    // 1. 残血拖刀状态判定
    if (this.kiting) {
      if (!nearestEnemy || hpRatio >= KITE_EXIT_HP_RATIO || nearestDist >= maxRange * KITE_SAFE_RANGE_FACTOR) {
        this.kiting = false;
        ship.gunMode = "all";
      } else {
        return this.kiteIntent(ship, nearestEnemy);
      }
    } else if (nearestEnemy && hpRatio <= KITE_ENTER_HP_RATIO && nearestDist <= maxRange * KITE_TRIGGER_RANGE_FACTOR) {
      this.kiting = true;
      return this.kiteIntent(ship, nearestEnemy);
    }

    ship.gunMode = "all";
    this.acquireTarget(ship, dt);

    const target = this.target;
    if (!target) return SmallShipAction.searchIntent(ship);

    const distance = Math.hypot(target.x - ship.x, target.y - ship.y);
    const bearing = Math.atan2(target.y - ship.y, target.x - ship.x);
    const orbitRadius = this.orbitRadius(ship);
    const engageRange = maxRange * 0.94;

    this.sideHoldT = Math.max(0, this.sideHoldT - dt);
    this.updateCruiserPhase(ship, target, distance, bearing, orbitRadius, engageRange, dt);

    ship.target = target;
    if (this.phase === "approach") {
      // 斜向逼近，提前摆出齐射角避免船头直冲
      const heading = bearing + this.orbitSide * 0.45;
      const wiggled = this.applyAntiTorpedoWiggle(ship, { heading, speedFactor: CA_APPROACH_SPEED }, dt);
      return this.applySituationalAwareness(ship, wiggled, orbitRadius);
    }

    const heading = this.broadsideHeading(bearing, distance, orbitRadius);
    if (this.phase === "loop") {
      return this.applySituationalAwareness(ship, { heading, speedFactor: CA_LOOP_SPEED }, orbitRadius);
    }

    const error = distance - orbitRadius;
    const speedFactor =
      error > 0
        ? Math.min(CA_ENGAGE_MAX_SPEED, CA_ENGAGE_BASE_SPEED + (error / orbitRadius) * 0.25)
        : Math.max(CA_ENGAGE_MIN_SPEED, CA_ENGAGE_BASE_SPEED + (error / orbitRadius) * 0.12);
    const wiggled = this.applyAntiTorpedoWiggle(ship, { heading, speedFactor }, dt);
    return this.applySituationalAwareness(ship, wiggled, orbitRadius);
  }

  /** 沉稳阶段机：减少频繁进入 loop 打断校射，进入交战时优先选抢 T 字横头的一侧 */
  private updateCruiserPhase(
    ship: Ship,
    target: CombatTarget,
    distance: number,
    bearing: number,
    orbitRadius: number,
    engageRange: number,
    dt: number,
  ): void {
    if (this.phase === "search" || this.phase === "approach") {
      if (distance <= engageRange) {
        this.phase = "engage";
        this.chooseCrossingTSide(ship, target, bearing, distance, orbitRadius);
      } else {
        this.phase = "approach";
      }
      return;
    }

    if (this.phase === "engage") {
      const targetBehind = Math.abs(angleDiff(ship.angle, bearing)) > CA_BEHIND_ANGLE;
      if (distance < orbitRadius * CA_TOO_CLOSE_FACTOR || targetBehind) {
        this.phase = "loop";
        this.loopT = 0;
        return;
      }
      // 每隔一段时间（sideHoldT 到期）检查是否需要顺势调整舷侧抢 T 字位，但不频繁翻边
      if (this.sideHoldT <= 0) {
        this.chooseCrossingTSide(ship, target, bearing, distance, orbitRadius);
      }
      return;
    }

    this.loopT += dt;
    if (this.loopT >= CA_LOOP_MIN_TIME && distance > orbitRadius * CA_LOOP_EXIT_FACTOR) {
      this.phase = "engage";
    }
  }

  /** 摆角齐射航向：以 75° 舷侧角为基准叠加克制的径向距离修正 */
  private broadsideHeading(bearing: number, distance: number, orbitRadius: number): number {
    const radialError = clamp((distance - orbitRadius) / Math.max(1, orbitRadius), -1, 1);
    return bearing + this.orbitSide * (BROADSIDE_ANGLE - radialError * MAX_RADIAL_CORRECTION);
  }

  /**
   * 抢 T 字横头选边：
   *   - 优先选择能让本舰航向趋向「敌舰航路正前方」的一侧；
   *   - 同时计入本舰转向代价、边界与地形阻挡，避免为了抢 T 字一头撞墙或大角度掉头。
   */
  private chooseCrossingTSide(ship: Ship, target: CombatTarget, bearing: number, distance: number, orbitRadius: number): void {
    const field = getTerrainField();
    const targetSpeed = Math.hypot(target.vx, target.vy);
    const leadX = targetSpeed > CROSSING_T_MIN_SPEED ? target.x + (target.vx / targetSpeed) * 550 : target.x;
    const leadY = targetSpeed > CROSSING_T_MIN_SPEED ? target.y + (target.vy / targetSpeed) * 550 : target.y;
    const bearingToLead = Math.atan2(leadY - ship.y, leadX - ship.x);

    let bestSide: 1 | -1 = this.orbitSide;
    let bestCost = Infinity;
    for (const side of [-1, 1] as const) {
      const radialError = clamp((distance - orbitRadius) / Math.max(1, orbitRadius), -1, 1);
      const heading = bearing + side * (BROADSIDE_ANGLE - radialError * MAX_RADIAL_CORRECTION);

      // 重巡转向慢，转向代价权重更高
      let cost = Math.abs(angleDiff(ship.angle, heading)) * 1.15;
      // 抢 T 字奖励：航向越接近敌舰航向正前方提前点，代价越低
      if (targetSpeed > CROSSING_T_MIN_SPEED) {
        cost += Math.abs(angleDiff(heading, bearingToLead)) * 0.55;
      }
      if (isHeadingOutOfBounds(ship, heading, BOUNDARY_LOOK_AHEAD)) cost += Math.PI * 1.2;
      if (field?.isPathBlocked(ship.x, ship.y, heading, 300, ship.wid / 2 + 18)) cost += Math.PI * 0.9;
      if (cost < bestCost) {
        bestCost = cost;
        bestSide = side;
      }
    }

    this.orbitSide = bestSide;
    this.sideHoldT = 4.0;
  }

  /** 残血舰尾拖刀：背离最近敌舰并略带斜角拉远，仅用舰尾炮塔持续还击 */
  private kiteIntent(ship: Ship, enemy: Ship): ActionIntent {
    this.target = enemy;
    ship.target = enemy;
    ship.gunMode = "aftOnly";

    const away = Math.atan2(ship.y - enemy.y, ship.x - enemy.x);
    const left = away - KITE_ANGLE_OFFSET;
    const right = away + KITE_ANGLE_OFFSET;
    const preferred = Math.abs(angleDiff(ship.angle, left)) <= Math.abs(angleDiff(ship.angle, right)) ? left : right;
    const alt = preferred === left ? right : left;

    for (const heading of [preferred, alt, away]) {
      if (!isHeadingOutOfBounds(ship, heading, BOUNDARY_LOOK_AHEAD)) {
        return { heading, speedFactor: KITE_SPEED };
      }
    }
    return { heading: away, speedFactor: KITE_SPEED };
  }

  private static nearestEnemy(ship: Ship): Ship | null {
    const game = getGameInstance();
    if (!game) return null;
    let best: Ship | null = null;
    let bestDist = Infinity;
    for (const other of game.ships) {
      if (!other.alive || other.team === ship.team) continue;
      const dist = Math.hypot(other.x - ship.x, other.y - ship.y);
      if (dist < bestDist) {
        bestDist = dist;
        best = other;
      }
    }
    return best;
  }
}
