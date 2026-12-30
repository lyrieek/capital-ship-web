// 驱逐舰行动模式：护卫大型友舰 + 猎杀敌方鱼雷艇 + 抓时机雷击突击（放雷后脱离回防）。
//
//   1. 前出护航（hold）：己方有大型友舰（巡洋舰）且附近无近距威胁时，
//      占领大船朝向敌方的前侧方警戒位，不盲目脱节；
//   2. 猎杀鱼雷艇：己方大船或自身附近出现敌方雷击小艇时优先拦截；
//   3. 雷击突击（approach）：鱼雷就绪且血量健康时，高速斜切冲向敌舰侧翼放雷；
//   4. 放雷脱离（retreat）：鱼雷发射后若距敌过近或血量偏低，立刻向己方大船/安全方向脱离回防。
import type { Ship } from "../ship";
import { getGameInstance } from "../../game/Game";
import { angleDiff } from "../../game/utils";
import { isHeadingOutOfBounds } from "../locomotion";
import { shipMaxGunRange } from "../targeting";
import { SmallShipAction } from "./SmallShipAction";
import type { ActionDisplayState, ActionIntent } from "./ActionMode";

// 判定大型友舰（巡洋舰等主力护卫对象）的最小舰长
const CAPITAL_MIN_LEN = 240;
// 判定敌方鱼雷小艇（优先拦截对象）的最大舰长
const TORPEDO_BOAT_MAX_LEN = 130;
// 护航警戒位距大船的前出距离与侧向偏角
const SCREEN_OFFSET = 320;
const SCREEN_SIDE_ANGLE = (28 * Math.PI) / 180;
const SCREEN_ARRIVE_RADIUS = 90;
// 触发护航解除（立即接战）的敌舰距离
const SCREEN_BREAK_ENEMY_DIST = 950;
// 优先拦截靠近己方大船/自身的敌方鱼雷艇的感应距离
const INTERCEPT_CAPITAL_RADIUS = 850;
const INTERCEPT_SELF_RADIUS = 720;

// 雷击突击参数
const TORP_RUN_MIN_DIST = 420;
const TORP_RUN_MAX_DIST = 1250;
const TORP_RUN_MIN_HP_RATIO = 0.35;
const TORP_RUN_SPEED = 1.45;
const TORP_RUN_ANGLE_OFFSET = 0.42;

// 放雷后脱离回防参数
const DISENGAGE_TRIGGER_DIST = 700;
const DISENGAGE_SAFE_DIST = 840;
const DISENGAGE_MAX_TIME = 4.5;
const DISENGAGE_SPEED = 1.5;
const DISENGAGE_TURN = (30 * Math.PI) / 180;
const BOUNDARY_LOOK_AHEAD = 240;

// 常规炮战环绕半径下限
const MIN_DD_ORBIT_RADIUS = 620;

type DestroyerMode = "normal" | "screen" | "torpedoRun" | "disengage";

export class DestroyerAction extends SmallShipAction {
  readonly name = "destroyer";

  private ddMode: DestroyerMode = "normal";
  private disengageT = 0;
  private readonly minOrbitRadius = MIN_DD_ORBIT_RADIUS;

  override getDisplayState(): ActionDisplayState {
    if (this.ddMode === "disengage") return "retreat";
    if (this.target && !("shipClass" in this.target)) return "shore";
    if (this.ddMode === "screen") return "hold";
    if (this.ddMode === "torpedoRun") return "approach";
    return super.getDisplayState();
  }

  reset(): void {
    super.reset();
    this.ddMode = "normal";
    this.disengageT = 0;
  }

  override onTorpedoLaunched(ship: Ship): void {
    const enemy = DestroyerAction.nearestEnemy(ship);
    const hpRatio = ship.maxHp > 0 ? ship.hp / ship.maxHp : 1;
    const dist = enemy ? Math.hypot(enemy.x - ship.x, enemy.y - ship.y) : Infinity;
    // 放完一轮鱼雷后，如果贴敌较近或血量已受损，立刻脱离回防
    if (dist < DISENGAGE_TRIGGER_DIST || hpRatio < 0.5) {
      this.ddMode = "disengage";
      this.disengageT = 0;
    } else if (this.ddMode === "torpedoRun") {
      this.ddMode = "normal";
    }
  }

  protected override orbitRadius(ship: Ship): number {
    return Math.max(this.minOrbitRadius, Math.round(shipMaxGunRange(ship) * 0.65));
  }

  update(ship: Ship, dt: number): ActionIntent {
    if (this.ddMode === "disengage") {
      return this.updateDisengage(ship, dt);
    }

    ship.gunMode = "all";

    // 优先检查是否有敌方鱼雷艇逼近己方主力舰或自身，有则优先拦截
    const capital = DestroyerAction.nearestAllyCapital(ship);
    const threatBoat = DestroyerAction.findThreatTorpedoBoat(ship, capital);
    if (threatBoat && this.target !== threatBoat) {
      this.target = threatBoat;
      this.phase = "approach";
      this.loopT = 0;
      this.ddMode = "normal";
    }

    // 正常更新索敌
    this.acquireTarget(ship, dt);
    const target = this.target;
    if (!target) {
      this.ddMode = capital ? "screen" : "normal";
      return capital ? this.screenCapitalIntent(ship, capital, null) : SmallShipAction.searchIntent(ship);
    }

    const nearestEnemy = DestroyerAction.nearestEnemy(ship);
    const nearestDist = nearestEnemy ? Math.hypot(nearestEnemy.x - ship.x, nearestEnemy.y - ship.y) : Infinity;

    // 1. 存在己方主力舰且敌舰都在远处时，前出占领护航警戒位
    if (capital && nearestDist > SCREEN_BREAK_ENEMY_DIST && "shipClass" in target) {
      this.ddMode = "screen";
      ship.target = target;
      return this.applySituationalAwareness(ship, this.screenCapitalIntent(ship, capital, nearestEnemy), this.orbitRadius(ship));
    }

    // 2. 鱼雷就绪且血量健康时，抓住时机对敌舰发起侧翼雷击突击
    const targetDist = Math.hypot(target.x - ship.x, target.y - ship.y);
    const hpRatio = ship.maxHp > 0 ? ship.hp / ship.maxHp : 1;
    const goodTorpTarget = "shipClass" in target && (target.len >= 150 || targetDist <= 900);
    if (
      ship.torpedoSalvoMax > 0 &&
      ship.torpCD <= 0 &&
      hpRatio >= TORP_RUN_MIN_HP_RATIO &&
      goodTorpTarget &&
      targetDist >= TORP_RUN_MIN_DIST &&
      targetDist <= TORP_RUN_MAX_DIST
    ) {
      this.ddMode = "torpedoRun";
      ship.target = target;
      const bearing = Math.atan2(target.y - ship.y, target.x - ship.x);
      // 选择转向代价更小的侧翼切入方向，避免正头直冲挨雷
      const leftH = bearing - TORP_RUN_ANGLE_OFFSET;
      const rightH = bearing + TORP_RUN_ANGLE_OFFSET;
      const heading = Math.abs(angleDiff(ship.angle, leftH)) <= Math.abs(angleDiff(ship.angle, rightH)) ? leftH : rightH;
      // 雷击突击时允许贴近当前目标，但依然避开友舰和其他贴脸敌舰
      return this.applySituationalAwareness(ship, { heading, speedFactor: TORP_RUN_SPEED }, this.orbitRadius(ship), true);
    }

    // 3. 其余情况走基类环绕炮战
    this.ddMode = "normal";
    return super.update(ship, dt);
  }

  /** 放雷后脱离回防：优先向己方主力舰撤退，无主力舰则远离最近敌舰 */
  private updateDisengage(ship: Ship, dt: number): ActionIntent {
    const enemy = DestroyerAction.nearestEnemy(ship);
    if (!enemy) {
      this.ddMode = "normal";
      ship.gunMode = "all";
      return super.update(ship, dt);
    }

    this.disengageT += dt;
    const dist = Math.hypot(enemy.x - ship.x, enemy.y - ship.y);
    if (dist >= DISENGAGE_SAFE_DIST || this.disengageT >= DISENGAGE_MAX_TIME) {
      this.ddMode = "normal";
      ship.gunMode = "all";
      return super.update(ship, dt);
    }

    this.target = enemy;
    ship.target = enemy;
    ship.gunMode = "all";

    const capital = DestroyerAction.nearestAllyCapital(ship);
    let desired = Math.atan2(ship.y - enemy.y, ship.x - enemy.x);
    if (capital) {
      const capDistToEnemy = Math.hypot(capital.x - enemy.x, capital.y - enemy.y);
      // 只有大船确实在更安全的后方时才朝大船回撤
      if (capDistToEnemy > dist + 80) {
        desired = Math.atan2(capital.y - ship.y, capital.x - ship.x);
      }
    }

    for (const heading of [desired, desired + DISENGAGE_TURN, desired - DISENGAGE_TURN]) {
      if (!isHeadingOutOfBounds(ship, heading, BOUNDARY_LOOK_AHEAD)) {
        return { heading, speedFactor: DISENGAGE_SPEED };
      }
    }
    return { heading: desired, speedFactor: DISENGAGE_SPEED };
  }

  /** 护航阵位机动：占领己方主力舰与敌人之间的前侧方位置 */
  private screenCapitalIntent(ship: Ship, capital: Ship, enemy: Ship | null): ActionIntent {
    const threatDir = enemy ? Math.atan2(enemy.y - capital.y, enemy.x - capital.x) : capital.angle;
    const screenAngle = threatDir + this.orbitSide * SCREEN_SIDE_ANGLE;
    const slotX = capital.x + Math.cos(screenAngle) * SCREEN_OFFSET;
    const slotY = capital.y + Math.sin(screenAngle) * SCREEN_OFFSET;
    const dx = slotX - ship.x;
    const dy = slotY - ship.y;
    const distToSlot = Math.hypot(dx, dy);

    if (distToSlot <= SCREEN_ARRIVE_RADIUS) {
      // 已就位：与主力舰大致同向巡航保持编队
      return { heading: capital.angle, speedFactor: 0.9 };
    }
    const speedFactor = distToSlot > 300 ? 1.35 : 1.05;
    return { heading: Math.atan2(dy, dx), speedFactor };
  }

  /** 查找最近的己方大型主力舰（巡洋舰） */
  private static nearestAllyCapital(ship: Ship): Ship | null {
    const game = getGameInstance();
    if (!game) return null;
    let best: Ship | null = null;
    let bestDist = Infinity;
    for (const other of game.ships) {
      if (!other.alive || other === ship || other.team !== ship.team) continue;
      if (other.len < CAPITAL_MIN_LEN) continue;
      const dist = Math.hypot(other.x - ship.x, other.y - ship.y);
      if (dist < bestDist) {
        bestDist = dist;
        best = other;
      }
    }
    return best;
  }

  /** 查找正在威胁己方大船或自身的敌方鱼雷艇 */
  private static findThreatTorpedoBoat(ship: Ship, capital: Ship | null): Ship | null {
    const game = getGameInstance();
    if (!game) return null;
    let best: Ship | null = null;
    let bestDist = Infinity;
    for (const other of game.ships) {
      if (!other.alive || other.team === ship.team) continue;
      if (other.len > TORPEDO_BOAT_MAX_LEN || other.torpedoSalvoMax <= 0) continue;
      const dSelf = Math.hypot(other.x - ship.x, other.y - ship.y);
      const dCap = capital ? Math.hypot(other.x - capital.x, other.y - capital.y) : Infinity;
      if (dSelf <= INTERCEPT_SELF_RADIUS || dCap <= INTERCEPT_CAPITAL_RADIUS) {
        const keyDist = Math.min(dSelf, dCap);
        if (keyDist < bestDist) {
          bestDist = keyDist;
          best = other;
        }
      }
    }
    return best;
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
