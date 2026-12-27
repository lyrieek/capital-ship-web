// 小型舰行动模式：贴近到主炮射程后横船绕行炮战。
//
// 核心思路不是写死「接近 → 开炮 → 掉头」几个动画，而是用连续环绕控制：
//   1. 期望航向 = 目标方位 ± 90°，并根据当前距离做径向修正；
//   2. 距离大于环绕半径时向内偏并加速，小于时向外偏并减速；
//   3. 目标跑到船尾 / 距离过近时进入 loop，加速绕圈回头；
//   4. 靠近限制区边界时不再自己掉头，交给 locomotion 统一处理：
//      能浅转就贴着边界平行跑几步，转不到平行才减速掉头。
// 这样「走过头 → 加速绕圈 → 回来继续开炮」会自然发生。
import type { Ship } from "../ship";
import { getGameInstance } from "../../game/Game";
import { angleDiff, clamp } from "../../game/utils";
import { getTerrainField } from "../../terrain";
import { getWeaponSpec } from "../../weapons";
import { isHeadingOutOfBounds } from "../locomotion";
import { MIN_TARGET_LOCK_TIME, RETARGET_INTERVAL, selectBestTarget } from "../targeting";
import { ActionMode, type ActionDisplayState, type ActionIntent } from "./ActionMode";

const SHELL_RANGE = getWeaponSpec("shell").range;

// 环绕半径按自身长度比例（小型舰 100 → 400），保证绕行弧度足够大，
// 不会因为固定世界半径在大小舰之间失衡；数值可在这里统一调参。
const ORBIT_RADIUS_PER_LEN = 4;
const MIN_ORBIT_RADIUS = 280;

// 进入交战的射程（主炮射程的 90%）
const ENGAGE_RANGE_FACTOR = 0.9;

// 速度档位：相对本舰巡航速度
const APPROACH_SPEED = 1.35;
const FAR_APPROACH_SPEED = 1.6;
const ENGAGE_SPEED = 0.8;
const MAX_ENGAGE_SPEED = 1.15;
const MIN_ENGAGE_SPEED = 0.7;
const LOOP_SPEED = 1.6;

// 径向修正上限：太远时最多把航向从切线往目标方向偏 55°，太近时反向偏
const MAX_INWARD_CORRECTION = (55 * Math.PI) / 180;
const BOUNDARY_LOOK_AHEAD = 240;

// loop 阶段最短持续时间，以及距离恢复到多少后回到 engage
const LOOP_MIN_TIME = 0.8;
const LOOP_EXIT_RADIUS_FACTOR = 0.7;

// 目标相对船头超过这个角度就算「跑到了船尾」，进入 loop 加速绕回
const BEHIND_ANGLE = (115 * Math.PI) / 180;

// 距离小于环绕半径的这个比例就算「贴太近」，先加速拉开
const TOO_CLOSE_FACTOR = 0.55;

// 全局态势感知（解除隧道视野）：友舰防拥挤与非目标敌舰防贴脸势场权重上限
const ALLY_AVOID_BLEND = 0.65;
const ENEMY_STANDOFF_BLEND = 0.72;
const ALLY_SAFE_BASE_MARGIN = 65;
const ENEMY_STANDOFF_MIN = 220;
const ENEMY_STANDOFF_MAX = 480;
const CLOSE_ENEMY_OVERRIDE_MAX = 340;
// 预测性反雷扭动：附近存在带雷且即将装填完毕的敌舰时，缓慢周期性微调航向与航速打破提前量预测
const ANTI_TORP_SENSE_DIST = 1250;
const ANTI_TORP_READY_CD = 4.0;
const ANTI_TORP_WIGGLE_PERIOD = 7.0;
const ANTI_TORP_MAX_ANGLE_LARGE = (11 * Math.PI) / 180;
const ANTI_TORP_MAX_ANGLE_SMALL = (14 * Math.PI) / 180;
const ANTI_TORP_SPEED_DELTA = 0.12;

export type SmallShipPhase = "search" | "approach" | "engage" | "loop";

export class SmallShipAction extends ActionMode {
  readonly name: string = "small-ship";

  protected phase: SmallShipPhase = "search";
  protected orbitSide: 1 | -1 = 1;
  protected loopT = 0;
  private shoreCheckTimer = 0;
  private targetLockT = 0;
  private retargetTimer = 0;
  private wiggleT = 0;
  /** 环绕半径相对舰长的比例；子类可据此调整绕行圈大小 */
  protected orbitRadiusPerLen = ORBIT_RADIUS_PER_LEN;

  override getDisplayState(): ActionDisplayState {
    if (this.target && !("shipClass" in this.target)) return "shore";
    return this.phase;
  }

  reset(): void {
    super.reset();
    this.phase = "search";
    this.orbitSide = 1;
    this.loopT = 0;
    this.shoreCheckTimer = 0;
    this.targetLockT = 0;
    this.retargetTimer = 0;
    this.wiggleT = 0;
  }

  update(ship: Ship, dt: number): ActionIntent {
    this.acquireTarget(ship, dt);

    if ((this.phase === "search" || this.phase === "approach") && (!this.target || "shipClass" in this.target)) {
      this.shoreCheckTimer -= dt;
      if (this.shoreCheckTimer <= 0) {
        this.shoreCheckTimer = 1.5;
        this.trySwitchToShoreRaid(ship);
      }
    } else if (this.target && !("shipClass" in this.target)) {
      this.shoreCheckTimer -= dt;
      if (this.shoreCheckTimer <= 0) {
        this.shoreCheckTimer = 1.5;
        this.checkShoreFallback(ship);
      }
    }

    const target = this.target;
    if (!target) return SmallShipAction.searchIntent(ship);

    const distance = Math.hypot(target.x - ship.x, target.y - ship.y);
    const bearing = Math.atan2(target.y - ship.y, target.x - ship.x);
    const orbitRadius = this.orbitRadius(ship);
    const engageRange = SHELL_RANGE * ENGAGE_RANGE_FACTOR;

    this.updatePhase(ship, distance, bearing, orbitRadius, engageRange, dt);

    let heading = 0;
    let speedFactor = 1;
    if (this.phase === "approach") {
      // 斜向接近，避免正对目标时被鱼雷迎面命中
      heading = bearing + this.orbitSide * 0.35;
      speedFactor = distance > orbitRadius * 2 ? FAR_APPROACH_SPEED : APPROACH_SPEED;
    } else if (this.phase === "loop") {
      heading = this.orbitHeading(bearing, distance, orbitRadius);
      speedFactor = LOOP_SPEED;
    } else {
      heading = this.orbitHeading(bearing, distance, orbitRadius);
      speedFactor = SmallShipAction.engageSpeed(distance, orbitRadius);
    }

    ship.target = target;
    const wiggled = this.applyAntiTorpedoWiggle(ship, { heading, speedFactor }, dt);
    return this.applySituationalAwareness(ship, wiggled, orbitRadius);
  }

  /**
   * 预测性反雷扭动（主动防雷）：
   * 当 1250px 内存在装备鱼雷且快装填完毕（torpCD ≤ 4s）的敌舰时，
   * 以 7s 缓慢周期叠加微幅偏航与变速，打破敌方线性提前量鱼雷瞄准而不破坏走位节奏。
   */
  protected applyAntiTorpedoWiggle(ship: Ship, intent: ActionIntent, dt: number): ActionIntent {
    const game = getGameInstance();
    if (!game) return intent;

    let hasTorpThreatShip = false;
    for (const other of game.ships) {
      if (!other.alive || other.team === ship.team) continue;
      if (other.torpedoSalvoMax <= 0 || other.torpCD > ANTI_TORP_READY_CD) continue;
      if (Math.hypot(other.x - ship.x, other.y - ship.y) <= ANTI_TORP_SENSE_DIST) {
        hasTorpThreatShip = true;
        break;
      }
    }
    if (!hasTorpThreatShip) return intent;

    this.wiggleT += dt;
    const wave = Math.sin((this.wiggleT * Math.PI * 2) / ANTI_TORP_WIGGLE_PERIOD);
    const maxAngle = ship.len >= 220 ? ANTI_TORP_MAX_ANGLE_LARGE : ANTI_TORP_MAX_ANGLE_SMALL;
    return {
      heading: intent.heading + wave * maxAngle,
      speedFactor: clamp(
        intent.speedFactor + Math.cos((this.wiggleT * Math.PI * 2) / ANTI_TORP_WIGGLE_PERIOD) * ANTI_TORP_SPEED_DELTA,
        ship.speedMin,
        ship.speedMax,
      ),
    };
  }

  /**
   * 全局态势感知修正（解除隧道视野）：
   *   1. 对过近的友舰施加推离斥力，提前错开航线不撞友舰；
   *   2. 对过近的其他敌舰（含非当前锁定目标）施加保持距离斥力，防止盯着远处目标 A 却贴脸敌舰 B。
   */
  protected applySituationalAwareness(ship: Ship, intent: ActionIntent, orbitRadius: number, ignoreTargetStandoff = false): ActionIntent {
    const game = getGameInstance();
    if (!game) return intent;

    let allyX = 0;
    let allyY = 0;
    let enemyX = 0;
    let enemyY = 0;
    const enemySafeDist = clamp(orbitRadius * 0.52, ENEMY_STANDOFF_MIN, ENEMY_STANDOFF_MAX);

    for (const other of game.ships) {
      if ((!other.alive && !other.sinking) || other === ship) continue;
      const dx = ship.x - other.x;
      const dy = ship.y - other.y;
      const dist = Math.hypot(dx, dy);
      if (dist <= 1e-3) continue;

      if (other.team === ship.team) {
        const allySafeDist = (ship.len + other.len) * 0.55 + ALLY_SAFE_BASE_MARGIN;
        if (dist < allySafeDist) {
          const strength = (allySafeDist - dist) / allySafeDist;
          allyX += (dx / dist) * strength;
          allyY += (dy / dist) * strength;
        }
      } else if (other.alive) {
        if (ignoreTargetStandoff && other === this.target) continue;
        // 对非目标敌舰施加更强的防贴脸保护；对当前目标仍保留最小防撞保护
        const safeDist = other === this.target ? Math.min(enemySafeDist * 0.72, 260) : enemySafeDist;
        if (dist < safeDist) {
          const strength = (safeDist - dist) / safeDist;
          enemyX += (dx / dist) * strength;
          enemyY += (dy / dist) * strength;
        }
      }
    }

    let hx = Math.cos(intent.heading);
    let hy = Math.sin(intent.heading);

    const enemyMag = Math.hypot(enemyX, enemyY);
    if (enemyMag > 1e-4) {
      const weight = Math.min(ENEMY_STANDOFF_BLEND, enemyMag * ENEMY_STANDOFF_BLEND);
      hx = hx * (1 - weight) + (enemyX / enemyMag) * weight;
      hy = hy * (1 - weight) + (enemyY / enemyMag) * weight;
    }

    const allyMag = Math.hypot(allyX, allyY);
    if (allyMag > 1e-4) {
      const weight = Math.min(ALLY_AVOID_BLEND, allyMag * ALLY_AVOID_BLEND);
      hx = hx * (1 - weight) + (allyX / allyMag) * weight;
      hy = hy * (1 - weight) + (allyY / allyMag) * weight;
    }

    if (Math.hypot(hx, hy) <= 1e-4) return intent;
    return { heading: Math.atan2(hy, hx), speedFactor: intent.speedFactor };
  }

  /**
   * 目标锁定与防抖动重评估：
   *   - 目标死亡或不存在时立刻按综合评分选新目标；
   *   - 目标存活时至少保持 MIN_TARGET_LOCK_TIME，之后每隔 RETARGET_INTERVAL 重评估一次，
   *     且新目标需战胜当前目标的惯性加成才会切换，避免来回抽头。
   */
  protected acquireTarget(ship: Ship, dt: number): void {
    if (this.target?.alive) {
      // 对岸突击的港口由 checkShoreFallback 单独管理，不参与舰船重评估
      if (!("shipClass" in this.target)) return;

      this.targetLockT += dt;
      // 若有其他敌舰已经贴脸且当前目标远得多，打破最短锁定时间立即重评估，避免隧道视野
      const emergencyClose = this.hasCloserAmbushEnemy(ship);
      if (!emergencyClose) {
        if (this.targetLockT < MIN_TARGET_LOCK_TIME) return;
        this.retargetTimer -= dt;
        if (this.retargetTimer > 0) return;
      }
      this.retargetTimer = RETARGET_INTERVAL;

      const candidate = selectBestTarget(ship, emergencyClose ? null : this.target);
      if (!candidate || candidate === this.target) return;

      this.target = candidate;
      this.targetLockT = 0;
      if (this.phase === "loop") {
        this.phase = "engage";
        this.loopT = 0;
      }
      this.onTargetChanged(ship);
      return;
    }

    const previous = this.target;
    const next = selectBestTarget(ship, null);
    if (next !== this.target) {
      this.phase = "search";
      this.loopT = 0;
    }
    this.target = next;
    this.targetLockT = 0;
    this.retargetTimer = RETARGET_INTERVAL;
    // 只在目标真正发生变化时通知子类，避免每帧重复判定
    if (next !== previous) this.onTargetChanged(ship);
  }

  /**
   * 对岸突击判定：处于索敌或接敌循环中，己方船只 > 对方 × 1.5 且对方船厂在 2 倍主炮射程内时，
   * 有 80% 概率直接前往攻击对方港口。
   */
  private trySwitchToShoreRaid(ship: Ship): void {
    const game = getGameInstance();
    if (!game || game.ports.length === 0) return;

    let allyCount = 0;
    let enemyCount = 0;
    for (const s of game.ships) {
      if (!s.alive) continue;
      if (s.team === ship.team) allyCount += 1;
      else enemyCount += 1;
    }
    if (allyCount <= enemyCount * 1.5) return;

    const maxRange = SHELL_RANGE * 2;
    let bestPort = null;
    let bestDist = Infinity;
    for (const port of game.ports) {
      if (!port.alive || port.team === ship.team) continue;
      const dist = Math.hypot(port.x - ship.x, port.y - ship.y);
      if (dist <= maxRange && dist < bestDist) {
        bestDist = dist;
        bestPort = port;
      }
    }
    if (!bestPort) return;
    if (Math.random() < 0.8) {
      this.target = bestPort;
      this.targetLockT = 0;
      this.retargetTimer = RETARGET_INTERVAL;
      this.phase = "approach";
      this.loopT = 0;
      this.onTargetChanged(ship);
    }
  }

  /** 对岸途中若己方不再占优且距港口较远，切回迎战最近敌舰 */
  private checkShoreFallback(ship: Ship): void {
    const game = getGameInstance();
    const port = this.target;
    if (!game || !port || "shipClass" in port) return;
    if (Math.hypot(port.x - ship.x, port.y - ship.y) <= SHELL_RANGE * ENGAGE_RANGE_FACTOR) return;

    let allyCount = 0;
    let enemyCount = 0;
    let nearestShip: Ship | null = null;
    let bestD = Infinity;
    for (const s of game.ships) {
      if (!s.alive) continue;
      if (s.team === ship.team) {
        allyCount += 1;
      } else {
        enemyCount += 1;
        const d = (s.x - ship.x) ** 2 + (s.y - ship.y) ** 2;
        if (d < bestD) {
          bestD = d;
          nearestShip = s;
        }
      }
    }
    if (nearestShip && allyCount <= enemyCount) {
      this.target = nearestShip;
      this.targetLockT = 0;
      this.retargetTimer = RETARGET_INTERVAL;
      this.phase = "approach";
      this.loopT = 0;
      this.onTargetChanged(ship);
    }
  }

  /** 检查是否有其他敌舰已经贴脸逼近、而当前目标在远处 */
  private hasCloserAmbushEnemy(ship: Ship): boolean {
    const game = getGameInstance();
    const cur = this.target;
    if (!game || !cur) return false;
    const curDist = Math.hypot(cur.x - ship.x, cur.y - ship.y);
    const threshold = Math.min(CLOSE_ENEMY_OVERRIDE_MAX, this.orbitRadius(ship) * 0.45);
    for (const other of game.ships) {
      if (!other.alive || other.team === ship.team || other === cur) continue;
      const d = Math.hypot(other.x - ship.x, other.y - ship.y);
      if (d < threshold && curDist > d * 1.6) return true;
    }
    return false;
  }

  /** 目标发生变化时的钩子；例如护航舰借此决定是否「观望」新目标 */
  // oxlint-disable-next-line class-methods-use-this
  protected onTargetChanged(_ship: Ship): void {
    // 默认不响应
  }

  private updatePhase(ship: Ship, distance: number, bearing: number, orbitRadius: number, engageRange: number, dt: number): void {
    if (this.phase === "search") {
      if (distance <= engageRange) {
        this.phase = "engage";
        this.chooseOrbitSide(ship, bearing, distance, orbitRadius);
      } else {
        this.phase = "approach";
      }
      return;
    }

    if (this.phase === "approach") {
      if (distance <= engageRange) {
        this.phase = "engage";
        this.chooseOrbitSide(ship, bearing, distance, orbitRadius);
      }
      return;
    }

    if (this.phase === "engage") {
      const targetBehind = Math.abs(angleDiff(ship.angle, bearing)) > BEHIND_ANGLE;
      if (distance < orbitRadius * TOO_CLOSE_FACTOR || targetBehind) {
        this.phase = "loop";
        this.loopT = 0;
      }
      return;
    }

    // loop：先加速绕出去，距离恢复后回到 engage
    this.loopT += dt;
    if (this.loopT >= LOOP_MIN_TIME && distance > orbitRadius * LOOP_EXIT_RADIUS_FACTOR) {
      this.phase = "engage";
    }
  }

  /** 环绕半径按自身长度比例，并给一个下限；子类可覆盖（如护航舰保持更远交战距离） */
  protected orbitRadius(ship: Ship): number {
    return Math.max(MIN_ORBIT_RADIUS, ship.len * this.orbitRadiusPerLen);
  }

  /** 横船航向：切线方向 + 距离误差修正 */
  private orbitHeading(bearing: number, distance: number, orbitRadius: number): number {
    return SmallShipAction.orbitHeadingForSide(bearing, distance, orbitRadius, this.orbitSide);
  }

  protected static orbitHeadingForSide(bearing: number, distance: number, orbitRadius: number, side: 1 | -1): number {
    const radialError = clamp((distance - orbitRadius) / Math.max(1, orbitRadius), -1, 1);
    return bearing + side * (Math.PI / 2 - radialError * MAX_INWARD_CORRECTION);
  }

  /** 横船时的速度：略远就稍微加速追，贴太近就压到 0.7 保持机动 */
  private static engageSpeed(distance: number, orbitRadius: number): number {
    const error = distance - orbitRadius;
    if (error > 0) return Math.min(MAX_ENGAGE_SPEED, ENGAGE_SPEED + (error / orbitRadius) * 0.35);
    return Math.max(MIN_ENGAGE_SPEED, ENGAGE_SPEED + (error / orbitRadius) * 0.1);
  }

  /** 进入交战瞬间选一个转弯代价小、且不朝地形/边界冲的环绕方向 */
  private chooseOrbitSide(ship: Ship, bearing: number, distance: number, orbitRadius: number): void {
    const field = getTerrainField();
    let bestSide: 1 | -1 = this.orbitSide;
    let bestCost = Infinity;

    for (const side of [-1, 1] as const) {
      const heading = SmallShipAction.orbitHeadingForSide(bearing, distance, orbitRadius, side);
      let cost = Math.abs(angleDiff(ship.angle, heading));
      if (isHeadingOutOfBounds(ship, heading, BOUNDARY_LOOK_AHEAD)) cost += Math.PI;
      if (field?.isPathBlocked(ship.x, ship.y, heading, 280, ship.wid / 2 + 16)) cost += Math.PI * 0.7;
      if (cost < bestCost) {
        bestCost = cost;
        bestSide = side;
      }
    }

    this.orbitSide = bestSide;
  }

  protected static searchIntent(ship: Ship): ActionIntent {
    ship.target = null;
    // 没有目标时沿当前方向巡航；撞边界后 steerToHeading 会更新 dir
    return { heading: ship.dir > 0 ? 0 : Math.PI, speedFactor: 1 };
  }
}
