import type {
  CombatTarget,
  ShipConfig,
  SailOrder,
  ManualAimStatus,
  ThreatItem,
  ShipClassId,
  TorpedoVolley,
  Bounds,
  ShipMotionStep,
  ShipMotionTarget,
} from "./ship";
import { P, rand } from "../game/utils";
import { updateSailOrder } from "../game/movement";
import { getGameInstance } from "../game/Game";
import { getWeaponSpec } from "../weapons";
import { getShipClassSpec, turretRestAngle, type ShipClassSpec } from "./ship-class";
import { computeEvasionHeading, DefaultEvasionBehavior, findThreat as findTorpedoThreat, type EvasionBehavior } from "./evasion";
import { selectBestTarget } from "./targeting";
import { createDefaultActionMode, type ActionMode } from "./action";
import { steerToHeading } from "./locomotion";
import {
  fireAtTarget,
  getManualAimStatus as computeManualAimStatus,
  getTurretWorldPosition,
  GUN_SALVO_INTERVAL,
  returnTurretsToRest,
  turnTurretsTowardPoint,
  turnTurretsTowardTarget,
  updateAimOrder,
  updateFireControlRanging,
  type TurretHost,
} from "./turret-controller";
import { fireManualTorpedo as launchManualTorpedo, tryAutoTorpedo, updateTorpedoVolley, type TorpedoHost } from "./torpedo-controller";
import { decayShipFeedback, emitDamageSmoke, emitSinkingEffects, updateDockSupport } from "./ship-effects";

export type { Ship, ShipConfig, SailOrder, ManualAimStatus, ThreatItem, ShipClassId, TorpedoVolley, Bounds, SpawnableShip } from "./ship";
export { createShip, getTeamColors } from "./create-ship";
export { shipBounds } from "./bounds";

const CANNON = getWeaponSpec("shell");
const TORPEDO = getWeaponSpec("torp");

export class ShipImpl implements ShipMotionTarget, TurretHost, TorpedoHost {
  private positionX: number;
  private positionY: number;
  private orientation: number;
  private velocityX: number;
  private velocityY: number;
  private spawnPositionLocked: boolean;
  readonly spec: ShipClassSpec;
  bounds: Bounds | null;
  dir: 1 | -1;
  hp: number;
  maxHp: number;
  len: number;
  wid: number;
  light: string;
  dark: string;
  name: string;
  nameKey?: string;
  team: "red" | "blue";
  shipClass: ShipClassId;
  gunCount: number;
  torpedoSalvoMin: number;
  torpedoSalvoMax: number;
  baseY: number;
  order: SailOrder | null;
  target: CombatTarget | null;
  actionMode: ActionMode;

  cruiseFactor: number;
  gunCooldownFactor: number;
  speedFactor: number;
  speedMin: number;
  speedMax: number;
  accelRate: number;
  turnFatigue: number;
  stuckT: number;

  get x(): number {
    return this.positionX;
  }

  get y(): number {
    return this.positionY;
  }

  get angle(): number {
    return this.orientation;
  }

  get vx(): number {
    return this.velocityX;
  }

  get vy(): number {
    return this.velocityY;
  }

  state: "normal" | "dodge";
  evasionT: number;
  evasionSide: 1 | -1;
  evasionHeading: number | null;
  evasionAllowFire: boolean;
  gunMode: "all" | "aftOnly";
  torpCD: number;
  torpRetryCD = 0;
  torpVolley: TorpedoVolley | null;
  turretRecoil: number[];
  turretAngles: number[];
  turretCDs: number[];
  hitFlash: number;
  smokeTimer: number;
  private sinkTime = 0;
  private readonly sinkDuration: number;
  recoil: number;
  aimOrder: SailOrder | null;
  manualControl = false;
  manualAim: SailOrder | null = null;
  aimOrderAge = 0;
  rangingTarget: CombatTarget | null = null;
  rangingPoint: SailOrder | null = null;
  rangingSalvos = 0;
  rangingStepTimer = 0;
  rangingIdleTimer = 0;
  manualTorpedoHold: boolean;

  evasionBehavior: EvasionBehavior;
  evasionSpeedFactor: number;
  evasionPhase1Duration: number;
  evasionPhase2SpeedFactor: number | null;
  evasionDuration: number;
  evasionAmplitude: number;

  constructor(cfg: ShipConfig) {
    const spec = cfg.spec ?? getShipClassSpec(cfg.shipClass ?? "torpedoBoat");
    this.spec = spec;

    this.positionX = cfg.x ?? 0;
    this.positionY = cfg.y ?? 0;
    this.spawnPositionLocked = cfg.x !== undefined && cfg.y !== undefined;
    // 活动边界由 RestrictArea 通过 ship.bounds 绑定；缺省 null 表示不受限制区约束，仅受世界边界约束
    this.bounds = null;
    this.dir = cfg.dir ?? 1;
    this.hp = spec.maxHp;
    this.maxHp = spec.maxHp;
    this.sinkDuration = spec.sinkDuration;
    this.len = spec.len;
    this.wid = spec.wid;
    this.light = cfg.light ?? "#ffffff";
    this.dark = cfg.dark ?? "#666666";
    this.name = cfg.name;
    this.nameKey = cfg.nameKey;
    this.team = cfg.team;
    this.shipClass = spec.id;
    this.gunCount = spec.turrets.length;
    this.torpedoSalvoMin = spec.torpedoSalvoMin;
    this.torpedoSalvoMax = spec.torpedoSalvoMax;
    this.baseY = cfg.baseY ?? cfg.y ?? 0;
    this.order = null;
    this.target = null;
    this.actionMode = cfg.actionMode ?? createDefaultActionMode(spec.actionType ?? (this.shipClass === "frigate" ? "frigate" : "torpedoBoat"));

    this.cruiseFactor = cfg.cruiseFactor ?? spec.cruiseFactor;
    this.gunCooldownFactor = cfg.gunCooldownFactor ?? spec.gunCooldownFactor;
    this.speedFactor = 1;
    this.speedMin = cfg.speedMin ?? 0.7;
    this.speedMax = cfg.speedMax ?? 1.6;
    this.accelRate = cfg.accelRate ?? 1.2;
    this.turnFatigue = 0;
    this.stuckT = 0;

    this.orientation = this.dir > 0 ? 0 : Math.PI;
    this.state = "normal";
    this.evasionT = 0;
    this.evasionSide = 1;
    this.evasionHeading = null;
    this.evasionAllowFire = false;
    this.velocityX = 0;
    this.velocityY = 0;

    this.turretCDs = Array.from(
      { length: this.gunCount },
      (_, i) => rand(CANNON.initialCooldownMin, CANNON.initialCooldownMax) * this.gunCooldownFactor + i * GUN_SALVO_INTERVAL,
    );
    this.gunMode = "all";
    this.torpCD = spec.torpedoSalvoMax > 0 ? rand(TORPEDO.initialCooldownMin, TORPEDO.initialCooldownMax) : 0;
    this.torpRetryCD = 0;
    this.torpVolley = null;
    this.turretRecoil = Array.from({ length: this.gunCount }, () => 0);
    this.turretAngles = spec.turrets.map((mount) => turretRestAngle(mount));
    this.hitFlash = 0;
    this.smokeTimer = 0;
    this.recoil = 0;
    this.aimOrder = null;
    this.manualTorpedoHold = false;

    this.evasionBehavior = cfg.evasionBehavior ?? new DefaultEvasionBehavior();
    this.evasionSpeedFactor = 0.65;
    this.evasionPhase1Duration = 0;
    this.evasionPhase2SpeedFactor = null;
    this.evasionDuration = 0.85;
    this.evasionAmplitude = 42;
  }

  /**
   * 只供出生/场景装配使用的一次性摆放接口。
   * 构造配置已经同时指定 x/y，或舰船已经开始运动后，再调用都视为错误。
   */
  placeAtSpawn(x: number, y: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      throw new RangeError(`[Ship] ${this.name} 的出生坐标必须是有限数字`);
    }
    if (this.spawnPositionLocked) {
      throw new Error(`[Ship] ${this.name} 的出生位置已锁定，运行时不能重新摆放`);
    }
    this.positionX = x;
    this.positionY = y;
    this.spawnPositionLocked = true;
  }

  /**
   * 运动层提交一帧积分结果。调用方传位移增量，不传任意目标坐标；
   * 朝向和速度也在同一处更新，保证位置、速度预判和渲染保持一致。
   */
  applyMotionStep(step: ShipMotionStep): void {
    const values = [step.dx, step.dy, step.dt, step.angle, step.vx, step.vy];
    if (!values.every((value) => Number.isFinite(value)) || step.dt < 0) {
      throw new Error(`[Ship] ${this.name} 收到非法运动步长`);
    }
    const maxDistance = P.moveSpeed * this.cruiseFactor * this.speedFactor * step.dt;
    if (Math.hypot(step.dx, step.dy) > maxDistance + 0.05) {
      throw new Error(`[Ship] ${this.name} 运动步长超过航速上限：${Math.hypot(step.dx, step.dy).toFixed(2)}px > ${maxDistance.toFixed(2)}px`);
    }
    this.positionX += step.dx;
    this.positionY += step.dy;
    this.orientation = step.angle;
    this.velocityX = step.vx;
    this.velocityY = step.vy;
    this.dir = step.dir;
    this.spawnPositionLocked = true;
  }

  /** 碰撞求解器专用：只施加接触位移，不伪装成导航目标。 */
  applyCollisionCorrection(dx: number, dy: number): void {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) {
      throw new RangeError(`[Ship] ${this.name} 收到非法碰撞修正`);
    }
    this.positionX += dx;
    this.positionY += dy;
    this.spawnPositionLocked = true;
  }

  /** 路点抵达后停止，不吸附到路点坐标。 */
  stopMotion(): void {
    this.velocityX = 0;
    this.velocityY = 0;
    this.speedFactor = 0;
  }

  get alive(): boolean {
    return this.hp > 0;
  }

  get sinking(): boolean {
    return this.hp <= 0 && this.sinkTime < this.sinkDuration;
  }

  get sinkProgress(): number {
    if (this.hp > 0) return 0;
    return Math.min(1, this.sinkTime / this.sinkDuration);
  }

  findTarget(): CombatTarget | null {
    return selectBestTarget(this, this.target);
  }

  findThreat(): ThreatItem | null {
    return findTorpedoThreat(this);
  }

  startEvasion(th: ThreatItem): void {
    const plan = this.evasionBehavior.decide(this, th);
    if (!plan) return;
    this.evasionSide = plan.side;
    this.evasionHeading = plan.heading ?? null;
    this.evasionAllowFire = plan.allowFire === true;
    this.evasionSpeedFactor = plan.speedFactor;
    this.evasionPhase1Duration = plan.phase1Duration ?? 0;
    this.evasionPhase2SpeedFactor = plan.phase2SpeedFactor ?? null;
    this.evasionDuration = plan.duration;
    this.evasionAmplitude = plan.amplitude;
    this.state = "dodge";
    this.evasionT = 0;
  }

  update(dt: number): void {
    if (!this.alive) {
      if (this.sinkTime >= this.sinkDuration) return;
      this.sinkTime = Math.min(this.sinkDuration, this.sinkTime + dt);
      this.stopMotion();
      decayShipFeedback(this, dt);
      emitSinkingEffects(this, this.sinkTime, this.sinkDuration, dt);
      return;
    }

    decayShipFeedback(this, dt);
    emitDamageSmoke(this, dt);
    updateDockSupport(this, dt);
    updateTorpedoVolley(this, dt);

    // 控制优先级：手动航行指令 > 鱼雷规避 > 行动模式
    const ordered = updateSailOrder(this, dt);
    if (ordered) {
      // 玩家手动航行优先：不延续鱼雷艇后撤时的舰尾炮限制
      this.gunMode = "all";
    } else {
      if (this.state === "normal") {
        const threat = this.findThreat();
        if (threat) this.startEvasion(threat);
      }

      if (this.state === "dodge") {
        const activeSpeed =
          this.evasionPhase2SpeedFactor !== null && this.evasionT >= this.evasionPhase1Duration
            ? this.evasionPhase2SpeedFactor
            : this.evasionSpeedFactor;
        steerToHeading(this, computeEvasionHeading(this), activeSpeed, dt, {
          bounce: true,
          useTurnFatigue: true,
          emergency: true,
        });
        this.evasionT += dt;
        if (this.evasionT >= this.evasionDuration) {
          const nextThreat = this.findThreat();
          if (nextThreat) {
            this.startEvasion(nextThreat);
          } else {
            this.state = "normal";
            this.evasionHeading = null;
            this.evasionAllowFire = false;
            this.evasionPhase1Duration = 0;
            this.evasionPhase2SpeedFactor = null;
          }
        }
      } else {
        // 行动模式只输出意图，转向 / 加减速 / 地形避让由 locomotion 统一执行
        const intent = this.actionMode.update(this, dt);
        steerToHeading(this, intent.heading, intent.speedFactor, dt, { bounce: true, useTurnFatigue: true });
        this.baseY = this.y;
      }
    }

    this.updateWeapons(dt);
  }

  getManualAimStatus(x: number, y: number): ManualAimStatus {
    return computeManualAimStatus(this, x, y);
  }

  fireManualTorpedo(x: number, y: number, salvo?: number, skipFriendlyCheck = false): boolean {
    return launchManualTorpedo(this, x, y, salvo, skipFriendlyCheck);
  }

  turretPosition(index: number): { x: number; y: number } {
    return getTurretWorldPosition(this, this.spec, index);
  }

  private updateWeapons(dt: number): void {
    updateFireControlRanging(this, dt);
    const suppressFire = this.state === "dodge" && !this.evasionAllowFire;
    const rate = suppressFire ? P.firePenalty : 1;
    for (let i = 0; i < this.turretCDs.length; i++) {
      this.turretCDs[i] -= dt * rate;
    }
    this.torpCD -= dt * rate;
    this.torpRetryCD = Math.max(0, this.torpRetryCD - dt * rate);

    if (this.manualControl) {
      this.gunMode = "all";
      if (!updateAimOrder(this, dt) && this.manualAim) {
        turnTurretsTowardPoint(this, this.manualAim, dt);
      }
      if (!suppressFire) {
        const target = this.target?.alive ? this.target : this.findTarget();
        if (target) tryAutoTorpedo(this, target);
      }
      return;
    }

    // 大幅度规避机动期间暂停开火；纯加减速/小幅微调躲雷时保持正常开火
    if (suppressFire) return;

    // 手动集火指令优先于自动主炮交战（超时后自动释放）
    if (updateAimOrder(this, dt)) return;

    const target = this.target?.alive ? this.target : this.findTarget();
    if (!target) {
      returnTurretsToRest(this, dt, 0.5);
      return;
    }

    turnTurretsTowardTarget(this, target, dt);
    fireAtTarget(this, target);
    tryAutoTorpedo(this, target);
  }

  takeDamage(dmg: number): void {
    if (this.hp <= 0) return;
    this.hp = Math.max(0, this.hp - dmg);
    this.hitFlash = 1;
    if (this.hp <= 0) {
      this.torpVolley = null;
      this.aimOrder = null;
      this.aimOrderAge = 0;
      this.rangingTarget = null;
      this.rangingPoint = null;
      this.rangingSalvos = 0;
      this.rangingStepTimer = 0;
      this.rangingIdleTimer = 0;
      this.manualControl = false;
      this.manualAim = null;
      this.manualTorpedoHold = false;
      this.order = null;
      this.target = null;
      this.stopMotion();
      this.sinkTime = 0;
      this.smokeTimer = 0;
      const game = getGameInstance();
      if (game) {
        game.burst(this.x, this.y, 70, "#ff8c42");
        game.burst(this.x, this.y, 24, "#ffffff");
      }
    }
  }
}
