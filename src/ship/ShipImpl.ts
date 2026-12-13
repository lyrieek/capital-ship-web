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
import { shipBounds } from "./bounds";
import { P, rand, clamp, angleDiff, approachAngle, approachValue, shipCapsuleClearance } from "../game/utils";
import { updateSailOrder } from "../game/movement";
import { getAutoTorpedoEnabled, getGameInstance } from "../game/Game";
// 武器参数集中在 src/weapons
import {
  getTurretSpec,
  getWeaponSpec,
  isFriendlyFireRisk,
  isFriendlyPortInDangerArc,
  isTorpedoTerrainBlocked,
  planTorpedoVolley,
  predictAim,
  scaleScatterByDistance,
  SHELL_ARC_CLEARANCE,
  TORPEDO_NEAR_FRIENDLY_DISTANCE,
  type TurretSpec,
  type TurretVariant,
  withinRange,
} from "../weapons";
// 舰种参数：尺寸 / 血量 / 炮塔布局 / 鱼雷齐射数量
import { DEFAULT_TURRET_HALF_ARC, getShipClassSpec, turretRestAngle } from "./ship-class";
// 地形场：鱼雷发射前检查航线是否被岛礁挡住
import { getTerrainField, getTerrainSpec, isInShipyardZone } from "../terrain";
// 规避行为抽象：不同舰船可替换不同的规避逻辑
import { DefaultEvasionBehavior, THREAT_WINDOW, type EvasionBehavior } from "./evasion";
// 行动模式抽象 + 统一运动执行层
import { createDefaultActionMode, type ActionMode } from "./action";
import { steerToHeading } from "./locomotion";
export type { Ship, ShipConfig, SailOrder, ManualAimStatus, ThreatItem, ShipClassId, TorpedoVolley, Bounds, SpawnableShip } from "./ship";
export { createShip, getTeamColors } from "./create-ship";
export { shipBounds } from "./bounds";

const CANNON = getWeaponSpec("shell");
const TORPEDO = getWeaponSpec("torp");

// 炮口与目标方向的夹角小于该值（约 3.4°）才允许开火
const AIM_TOLERANCE = 0.06;

// 鱼雷暂时不适合发射（友舰挡线 / 地形遮挡）时的重试间隔：
// 避免每帧都做一次航线采样，也不会像正常冷却那样等十几秒
const TORPEDO_RETRY_DELAY = 0.5;

// 多炮塔齐射时相邻两门炮的开火间隔（秒）：微错峰齐射，兼顾齐射爆发感与后坐层次
const GUN_SALVO_INTERVAL = 0.07;

// 友舰挡在炮弹航线上时，主炮短暂等待而不是把整轮冷却耗掉；等待后重新评估
const GUN_RETRY_DELAY = 0.4;
// 主炮弹道检查的安全余量（像素）
const SHELL_SAFETY_MARGIN = 18;

// 舰船摧毁后的火焰持续比例（下沉总时长的前 80%）与黑烟间隔（按游戏时间秒计算）
const SINK_FLAME_RATIO = 0.8;
const SINK_SMOKE_INTERVAL = 0.1;
// 鱼雷逐发补射前的友舰安全余量（像素）
const TORPEDO_SAFETY_MARGIN = 24;

export class ShipImpl implements ShipMotionTarget {
  private positionX: number;
  private positionY: number;
  private orientation: number;
  private velocityX: number;
  private velocityY: number;
  private spawnPositionLocked: boolean;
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

  baseAngle: number;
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
  stateT: number;
  evasionT: number;
  evasionSide: 1 | -1;
  gunCD: number;
  gunMode: "all" | "aftOnly";
  torpCD: number;
  private torpRetryCD = 0;
  torpVolley: TorpedoVolley | null;
  turretRecoil: number[];
  turretAngles: number[];
  // 各门炮塔的独立装填冷却（秒）
  turretCDs: number[];
  hitFlash: number;
  smokeTimer: number;
  private sinkTime = 0;
  private readonly sinkDuration: number;
  recoil: number;
  aimAngle: number;
  aimOrder: SailOrder | null;
  manualControl = false;
  manualAim: SailOrder | null = null;
  private aimOrderAge = 0;
  manualTorpedoHold: boolean;

  // 规避行为（可按舰船类型替换）与本次规避的参数
  evasionBehavior: EvasionBehavior;
  evasionSpeedFactor: number;
  evasionDuration: number;
  evasionAmplitude: number;

  constructor(cfg: ShipConfig) {
    const spec = getShipClassSpec(cfg.shipClass ?? "torpedoBoat");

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
    this.actionMode = cfg.actionMode ?? createDefaultActionMode(this.shipClass);

    this.cruiseFactor = cfg.cruiseFactor ?? spec.cruiseFactor;
    this.gunCooldownFactor = cfg.gunCooldownFactor ?? spec.gunCooldownFactor;
    this.speedFactor = 1;
    this.speedMin = cfg.speedMin ?? 0.7;
    this.speedMax = cfg.speedMax ?? 1.6;
    this.accelRate = cfg.accelRate ?? 1.2;
    this.turnFatigue = 0;
    this.stuckT = 0;

    this.baseAngle = this.dir > 0 ? 0 : Math.PI;
    this.orientation = this.baseAngle;

    this.state = "normal";
    this.stateT = 0;
    this.evasionT = 0;
    this.evasionSide = 1;

    this.velocityX = 0;
    this.velocityY = 0;

    this.turretCDs = Array.from(
      { length: this.gunCount },
      (_, i) => rand(CANNON.initialCooldownMin, CANNON.initialCooldownMax) * this.gunCooldownFactor + i * GUN_SALVO_INTERVAL,
    );
    this.gunCD = this.turretCDs.length > 0 ? Math.min(...this.turretCDs) : 0;
    this.gunMode = "all";
    this.torpCD = rand(TORPEDO.initialCooldownMin, TORPEDO.initialCooldownMax);
    this.torpRetryCD = 0;
    this.torpVolley = null;
    this.turretRecoil = Array.from({ length: this.gunCount }, () => 0);
    this.turretAngles = getShipClassSpec(this.shipClass).turrets.map((mount) => turretRestAngle(mount));
    this.hitFlash = 0;
    this.smokeTimer = 0;
    this.recoil = 0;
    this.aimAngle = this.baseAngle;
    this.aimOrder = null;
    this.manualTorpedoHold = false;

    this.evasionBehavior = cfg.evasionBehavior ?? new DefaultEvasionBehavior();
    this.evasionSpeedFactor = 0.65;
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

  get alive() {
    // 是否存活（生命值大于0）
    return this.hp > 0;
  }

  get sinking() {
    // 是否正在下沉中（生命值归零后按舰级持续下沉，直到彻底消失）
    return this.hp <= 0 && this.sinkTime < this.sinkDuration;
  }

  get sinkProgress() {
    // 下沉进度：存活时为 0，下沉期间从 0 线性推进到 1
    if (this.hp > 0) return 0;
    return Math.min(1, this.sinkTime / this.sinkDuration);
  }

  findTarget(): CombatTarget | null {
    // 查找最近的敌方舰船（同阵营或已死亡的舰船不考虑）；无敌舰时再索敌敌方港口
    const game = getGameInstance();
    if (!game) return null;
    let best: CombatTarget | null = null,
      bestD = Infinity;
    for (const s of game.ships) {
      if (s.team === this.team || s.hp <= 0) continue;
      const d = (s.x - this.x) ** 2 + (s.y - this.y) ** 2;
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    if (best) return best;
    for (const port of game.ports) {
      if (port.team === this.team || port.hp <= 0) continue;
      const d = (port.x - this.x) ** 2 + (port.y - this.y) ** 2;
      if (d < bestD) {
        bestD = d;
        best = port;
      }
    }
    return best;
  }
  findThreat() {
    // 查找来袭威胁（只有鱼雷算威胁：炮弹速度慢、散布大，躲它没有意义）
    const game = getGameInstance();
    if (!game) return null;
    let best: ThreatItem | null = null;
    for (const p of game.projectiles) {
      // 跳过自身发射的弹药
      if (p.owner === this) continue;
      // 只有仍在正常飞行的鱼雷才需要规避；正在淡出的鱼雷已经不会造成伤害
      if (p.kind !== "torpedo" || p.fade !== undefined) continue;

      const rx = this.x - p.x,
        ry = this.y - p.y;
      const rvx = this.vx - p.vx,
        rvy = this.vy - p.vy;
      const vv = rvx * rvx + rvy * rvy;
      // 相对速度太小，不构成威胁
      if (vv < 100) continue;

      // 时间到最近接近点
      const t = -(rx * rvx + ry * rvy) / vv;
      // 预警时间窗与规避计算共用同一个值
      if (t < 0 || t > THREAT_WINDOW) continue;

      // 最近接近点相对坐标
      const cx = rx + rvx * t,
        cy = ry + rvy * t;
      // 未击中距离（船心到鱼雷的最近距离，用于选择最近威胁）
      const miss = Math.hypot(cx, cy);
      // 用预测时刻的两船位置按舰体胶囊算净空：擦着船头 / 船尾过去的鱼雷也要触发规避
      const px = p.x + p.vx * t;
      const py = p.y + p.vy * t;
      const sx = this.x + this.vx * t;
      const sy = this.y + this.vy * t;
      const clearance = shipCapsuleClearance(px, py, { x: sx, y: sy, len: this.len, wid: this.wid, angle: this.angle });
      // 鱼雷威胁半径（dangeRadius 已包含弹体尺寸和少量余量）
      if (clearance < getWeaponSpec(p.type).dangerRadius && (!best || t < best.t)) best = { t, p, miss };
    }
    return best;
  }

  startEvasion(th: ThreatItem): void {
    // 委托给规避行为决定向哪一侧机动，并携带本次规避的速度/时长/幅度
    const plan = this.evasionBehavior.decide(this, th);
    if (!plan) return;
    this.evasionSide = plan.side;
    this.evasionSpeedFactor = plan.speedFactor;
    this.evasionDuration = plan.duration;
    this.evasionAmplitude = plan.amplitude;
    this.state = "dodge";
    this.evasionT = 0;
    this.stateT = 0;
  }

  update(dt: number) {
    // 更新舰船状态（每帧调用，dt 已按游戏倍速缩放）
    if (!this.alive) {
      if (this.sinkTime >= this.sinkDuration) return;
      this.sinkTime = Math.min(this.sinkDuration, this.sinkTime + dt);
      this.stopMotion();
      this.hitFlash = Math.max(0, this.hitFlash - dt * 4);
      this.recoil = Math.max(0, this.recoil - dt * 6);
      for (let i = 0; i < this.turretRecoil.length; i++) {
        this.turretRecoil[i] = Math.max(0, this.turretRecoil[i] - dt * 6);
      }

      // 下沉过程中持续沿舰体冒更多黑烟；前 80% 时间（游戏时间）还带少量橙色火焰
      this.smokeTimer -= dt;
      if (this.smokeTimer <= 0) {
        const game = getGameInstance();
        if (game) {
          const along = (Math.random() - 0.5) * this.len * 0.65;
          const sx = this.x + Math.cos(this.angle) * along;
          const sy = this.y + Math.sin(this.angle) * along;
          game.darkSmoke(sx, sy, 4);
          if (this.sinkTime <= this.sinkDuration * SINK_FLAME_RATIO) {
            const flameAlong = (Math.random() - 0.5) * this.len * 0.5;
            const fx = this.x + Math.cos(this.angle) * flameAlong;
            const fy = this.y + Math.sin(this.angle) * flameAlong;
            game.flame(fx, fy, 2);
          }
        }
        this.smokeTimer = SINK_SMOKE_INTERVAL;
      }
      return;
    }

    // 减少闪白和后坐力效果
    this.hitFlash = Math.max(0, this.hitFlash - dt * 4);
    this.recoil = Math.max(0, this.recoil - dt * 6);
    for (let i = 0; i < this.turretRecoil.length; i++) {
      this.turretRecoil[i] = Math.max(0, this.turretRecoil[i] - dt * 6);
    }
    if (this.hp < this.maxHp) {
      this.smokeTimer -= dt;
      if (this.smokeTimer <= 0) {
        getGameInstance()?.smoke(this.x, this.y);
        this.smokeTimer = this.hp / this.maxHp < 0.3 ? 0.22 : this.hp / this.maxHp < 0.6 ? 0.4 : 0.75;
      }
    }
    this.updateDockSupport(dt);
    this.stateT += dt;

    // 鱼雷齐射队列：分时发射由舰船自己计时；船沉后 update 不再执行，队列自然作废
    this.updateTorpedoVolley(dt);

    // 控制优先级：手动航行指令 > 鱼雷规避 > 行动模式 > 默认巡航
    const ordered = updateSailOrder(this, dt);
    if (ordered) {
      // 玩家手动航行优先：不延续鱼雷艇后撤时的舰尾炮限制
      this.gunMode = "all";
    } else if (this.state === "normal") {
      // 先做安全层检测；有鱼雷威胁时本帧交给规避，下一帧执行规避机动
      const threat = this.findThreat();
      if (threat) {
        this.startEvasion(threat);
      } else {
        // 行动模式只输出意图，转向 / 加减速 / 地形避让由 locomotion 统一执行；
        // useTurnFatigue 让 AI 不要每帧追着小幅航向修正来回摆。
        const intent = this.actionMode.update(this, dt);
        steerToHeading(this, intent.heading, intent.speedFactor, dt, { bounce: true, useTurnFatigue: true });
        // 规避锚点跟随当前航向和位置，兼容尚未重做的横向规避逻辑
        this.baseY = this.y;
        this.baseAngle = this.angle;
      }
    } else {
      // 规避状态只生成舵向意图；实际位移仍由统一运动层完成。
      const bounds = shipBounds(this);
      const targetY = clamp(this.baseY + this.evasionSide * this.evasionAmplitude, bounds.minY, bounds.maxY);
      const remainY = targetY - this.y;
      const forward = this.dir > 0 ? 0 : Math.PI;
      const dodgeAngle = (68 * Math.PI) / 180;
      const heading = Math.abs(remainY) > 0.5 ? Math.atan2(this.evasionSide * Math.sin(dodgeAngle), this.dir * Math.cos(dodgeAngle)) : forward;
      steerToHeading(this, heading, this.evasionSpeedFactor, dt, { bounce: true });

      this.evasionT += dt;
      // 规避时间到且已无鱼雷威胁，直接回到 normal，交由行动模式自然接管航向
      if (this.evasionT >= this.evasionDuration && !this.findThreat()) {
        this.state = "normal";
        this.stateT = 0;
      }
    }

    // 处理武器发射
    this.updateWeapons(dt);
  }

  // 某门炮是否受限于当前火力模式（例如后撤时仅尾炮允许开火）
  private isTurretPermitted(index: number): boolean {
    if (this.gunMode !== "aftOnly") return true;
    return getShipClassSpec(this.shipClass).turrets[index]?.facing === "aft";
  }

  // 目标世界角是否落在该炮塔的有效射界内（排除前/后 30% 盲区）
  private isInTurretArc(index: number, worldAim: number): boolean {
    const mount = getShipClassSpec(this.shipClass).turrets[index];
    if (!mount) return false;
    const rest = turretRestAngle(mount);
    const halfArc = mount.halfArc ?? DEFAULT_TURRET_HALF_ARC;
    return Math.abs(angleDiff(this.angle + rest, worldAim)) <= halfArc + 0.01;
  }

  // 单门炮是否已对准目标且目标处于其有效射界内
  private isTurretAimedAt(index: number, worldAim: number): boolean {
    if (!this.isInTurretArc(index, worldAim)) return false;
    const worldTurretAngle = this.angle + (this.turretAngles[index] ?? 0);
    return Math.abs(angleDiff(worldTurretAngle, worldAim)) <= AIM_TOLERANCE;
  }

  // 至少有一门允许开火的炮塔已对准目标，即可发起齐射
  private isAimedAt(aim: number): boolean {
    for (let i = 0; i < this.turretAngles.length; i++) {
      if (!this.isTurretPermitted(i)) continue;
      if (this.isTurretAimedAt(i, aim)) return true;
    }
    return false;
  }

  // 至少有一门允许开火的炮塔按其自身炮座位置已对准指定世界坐标点
  private isAnyTurretAimedAtPoint(point: { x: number; y: number }): boolean {
    for (let i = 0; i < this.turretAngles.length; i++) {
      if (!this.isTurretPermitted(i)) continue;
      const from = this.turretPosition(i);
      const shotAngle = Math.atan2(point.y - from.y, point.x - from.x);
      if (this.isTurretAimedAt(i, shotAngle)) return true;
    }
    return false;
  }

  // 每门炮按各自炮座位置汇聚转向目标点，严格遵循各炮转速并夹紧在射界内
  private turnTurretsTowardPoint(point: { x: number; y: number }, dt: number, rateScale = 1): void {
    const centerAim = Math.atan2(point.y - this.y, point.x - this.x);
    this.aimAngle = approachAngle(this.aimAngle, centerAim, P.turretTurnRate * dt * rateScale);
    const mounts = getShipClassSpec(this.shipClass).turrets;
    for (let i = 0; i < mounts.length; i++) {
      const mount = mounts[i];
      const rest = turretRestAngle(mount);
      const halfArc = mount.halfArc ?? DEFAULT_TURRET_HALF_ARC;
      const from = this.turretPosition(i);
      const turretAim = Math.atan2(point.y - from.y, point.x - from.x);
      const localCurrent = angleDiff(rest, this.turretAngles[i] ?? rest);
      const localTarget = clamp(angleDiff(this.angle + rest, turretAim), -halfArc, halfArc);
      const step = P.turretTurnRate * dt * rateScale * (mount.turnRateScale ?? 1);
      this.turretAngles[i] = rest + approachValue(localCurrent, localTarget, step);
    }
  }

  getManualAimStatus(x: number, y: number): ManualAimStatus {
    let inArc = false;
    let aimed = false;
    let ready = false;
    let minDiff = Math.PI;
    for (let i = 0; i < this.gunCount; i++) {
      const from = this.turretPosition(i);
      const shotAngle = Math.atan2(y - from.y, x - from.x);
      if (!this.isInTurretArc(i, shotAngle)) continue;
      inArc = true;
      const worldTurretAngle = this.angle + (this.turretAngles[i] ?? 0);
      const diff = Math.abs(angleDiff(worldTurretAngle, shotAngle));
      if (diff < minDiff) minDiff = diff;
      const turretAimed = diff <= AIM_TOLERANCE;
      if (turretAimed) aimed = true;
      const spec = this.getTurretSpec(i);
      if (turretAimed && (this.turretCDs[i] ?? 0) <= 0.05 && withinRange(from, { x, y }, spec.range)) {
        ready = true;
      }
    }
    const convergence = inArc ? clamp(1 - Math.max(0, minDiff - AIM_TOLERANCE) / (Math.PI / 4), 0, 1) : 0;
    return { inArc, aimed, ready, convergence };
  }

  // 每门炮独立向目标转向并被夹紧在各自射界内，绝不穿过盲区抄近道
  private turnTurretToward(aim: number, dt: number, rateScale = 1): void {
    this.aimAngle = approachAngle(this.aimAngle, aim, P.turretTurnRate * dt * rateScale);
    const mounts = getShipClassSpec(this.shipClass).turrets;
    for (let i = 0; i < mounts.length; i++) {
      const mount = mounts[i];
      const rest = turretRestAngle(mount);
      const halfArc = mount.halfArc ?? DEFAULT_TURRET_HALF_ARC;
      const localCurrent = angleDiff(rest, this.turretAngles[i] ?? rest);
      const localTarget = clamp(angleDiff(this.angle + rest, aim), -halfArc, halfArc);
      const step = P.turretTurnRate * dt * rateScale * (mount.turnRateScale ?? 1);
      this.turretAngles[i] = rest + approachValue(localCurrent, localTarget, step);
    }
  }

  // 无目标时每门炮各自平稳转回停靠朝向（舰首炮朝前，舰尾炮朝后）
  private returnTurretsToRest(dt: number, rateScale = 0.5): void {
    this.aimAngle = approachAngle(this.aimAngle, this.baseAngle, P.turretTurnRate * dt * rateScale);
    const mounts = getShipClassSpec(this.shipClass).turrets;
    for (let i = 0; i < mounts.length; i++) {
      const mount = mounts[i];
      const rest = turretRestAngle(mount);
      const localCurrent = angleDiff(rest, this.turretAngles[i] ?? rest);
      const step = P.turretTurnRate * dt * rateScale * (mount.turnRateScale ?? 1);
      this.turretAngles[i] = rest + approachValue(localCurrent, 0, step);
    }
  }

  /** 从 from 到 aim 的主炮弹道是否会扫到友舰（包含散布和曲射偏移） */
  private isShellPathClear(from: { x: number; y: number }, aim: { x: number; y: number }): boolean {
    const game = getGameInstance();
    if (!game) return false;
    const distance = Math.hypot(aim.x - from.x, aim.y - from.y);
    return !isFriendlyFireRisk({
      shooter: this,
      ships: game.ships,
      from,
      to: aim,
      speed: CANNON.speed,
      projectileRadius: CANNON.radius,
      safetyMargin: SHELL_SAFETY_MARGIN,
      spread: scaleScatterByDistance(CANNON.scatter, distance),
      bend: CANNON.bend,
      // 曲射越过近处友舰：远距离射击时不再因为贴近自己的友舰而不敢开炮
      arcClearance: SHELL_ARC_CLEARANCE,
    });
  }

  /** 从本舰朝 (x, y) 的鱼雷航线是否仍安全（齐射期间友舰/自家港口危险射界/地形阻挡） */
  private isTorpedoPathClear(x: number, y: number, checkTerrain = true): boolean {
    const game = getGameInstance();
    if (!game) return false;
    const dx = x - this.x;
    const dy = y - this.y;
    const distance = Math.hypot(dx, dy);
    if (distance < 1) return true;

    const field = getTerrainField();
    if (checkTerrain && field && isTorpedoTerrainBlocked(field, this, x, y, TORPEDO)) {
      return false;
    }
    // 危险射界：自家港口在鱼雷射程与角度范围内时不发射
    if (isFriendlyPortInDangerArc(this, game.ports, x, y, TORPEDO)) {
      return false;
    }

    const dirX = dx / distance;
    const dirY = dy / distance;
    // 鱼雷只看近处：更远的友舰有足够时间自行规避，不该让发射舰一直不敢出手
    const checkDistance = Math.min(TORPEDO.range, TORPEDO_NEAR_FRIENDLY_DISTANCE);
    const pathEnd = { x: this.x + dirX * checkDistance, y: this.y + dirY * checkDistance };
    return !isFriendlyFireRisk({
      shooter: this,
      ships: game.ships,
      from: this,
      to: pathEnd,
      speed: TORPEDO.speed,
      projectileRadius: TORPEDO.radius,
      safetyMargin: TORPEDO_SAFETY_MARGIN,
      spread: scaleScatterByDistance(TORPEDO.scatter, distance),
      spreadDistance: distance,
      // 只对近处航线负责：更远的友舰会收到鱼雷预警自行规避
      ignoreBeyondPath: true,
    });
  }

  /** 取指定炮塔的公共火炮规格 */
  private getTurretSpec(index: number): TurretSpec {
    const mount = getShipClassSpec(this.shipClass).turrets[index];
    const variant: TurretVariant = mount ? (mount.variant ?? (mount.scale >= 0.9 ? "heavy" : "light")) : "heavy";
    return getTurretSpec(variant);
  }

  /** 按炮塔射速掷一次冷却：护卫舰 ×1，鱼雷艇 ×2（射速 50%） */
  private rollTurretCooldown(spec: TurretSpec): number {
    return rand(spec.cooldownMin, spec.cooldownMax) * this.gunCooldownFactor;
  }

  // 手动指定点：所有已装填且对准目标的炮塔各自开火；冷却中则保持瞄准继续等待
  private fireManualVolley(point: SailOrder): void {
    const hasReadyGun = this.turretCDs.some((cd) => cd <= 0);
    if (!hasReadyGun) return;

    if (!getGameInstance()) return;

    let fired = false;
    for (let i = 0; i < this.gunCount; i++) {
      if (this.turretCDs[i] > 0) continue;
      if (this.fireGun(i, null, point.x, point.y)) {
        this.turretCDs[i] = this.rollTurretCooldown(this.getTurretSpec(i));
        fired = true;
      }
    }
    if (fired) {
      this.aimOrder = null;
    }
  }

  /** 手动指令：在冷却就绪且航线安全时向目标点发射一轮鱼雷。 */
  fireManualTorpedo(x: number, y: number, salvo?: number, skipFriendlyCheck = false): boolean {
    if (!this.alive || this.torpCD > 0) return false;
    if (!skipFriendlyCheck && !this.isTorpedoPathClear(x, y, false)) return false;
    this.torpCD = rand(TORPEDO.cooldownMin, TORPEDO.cooldownMax);
    this.torpRetryCD = 0;
    this.startTorpedoVolley(x, y, salvo ?? this.rollTorpedoSalvo(), skipFriendlyCheck, false);
    this.recoil = 1;
    return true;
  }

  // 自动交战：各门炮独立判断装填、射程与射界，各自按对应 TurretSpec 射程/伤害/射速开火
  private fireAtTarget(target: CombatTarget, aim: number): void {
    if (!this.isAimedAt(aim)) return;

    const game = getGameInstance();
    if (!game) return;

    for (let i = 0; i < this.gunCount; i++) {
      if (this.turretCDs[i] > 0) continue;
      if (!this.isTurretPermitted(i)) continue;
      const turretSpec = this.getTurretSpec(i);
      const from = this.turretPosition(i);
      if (!withinRange(from, target, turretSpec.range)) continue;

      const aimPoint = predictAim(from, target, CANNON.speed);
      const shotAngle = Math.atan2(aimPoint.y - from.y, aimPoint.x - from.x);
      if (!this.isTurretAimedAt(i, shotAngle)) continue;

      // 发射前先做友军火力检查：友舰挡在炮线上时短暂等待，避免把炮弹打到队友身上
      if (this.isShellPathClear(from, aimPoint)) {
        game.fireShell(this, target, from, turretSpec.id);
        if (i < this.turretRecoil.length) this.turretRecoil[i] = 1;
        this.turretCDs[i] = this.rollTurretCooldown(turretSpec);
      } else {
        this.turretCDs[i] = GUN_RETRY_DELAY;
      }
    }
    this.tryAutoTorpedo(game, target);
  }

  private tryAutoTorpedo(game: NonNullable<ReturnType<typeof getGameInstance>>, target: CombatTarget): void {
    const canTorpedoTarget = "shipClass" in target || target.hp > target.maxHp * 0.7;
    if (
      !canTorpedoTarget ||
      !getAutoTorpedoEnabled() ||
      this.manualTorpedoHold ||
      this.torpCD > 0 ||
      this.torpRetryCD > 0 ||
      !withinRange(this, target, TORPEDO.range)
    ) {
      return;
    }
    // 先规划齐射：目标横船时按本舰种的完整数量打，否则只打最低 3 枚；
    // 航线附近有友舰或会被岛礁挡住时直接放弃这一轮。
    const plan = planTorpedoVolley({
      shooter: this,
      target,
      ships: game.ships,
      ports: game.ports,
      field: getTerrainField(),
      spec: { ...TORPEDO, salvoMin: this.torpedoSalvoMin, salvoMax: this.torpedoSalvoMax },
    });
    if (plan) {
      this.torpCD = rand(TORPEDO.cooldownMin, TORPEDO.cooldownMax);
      this.torpRetryCD = 0;
      this.startTorpedoVolley(plan.aim.x, plan.aim.y, plan.salvo);
      this.recoil = 1;
    } else {
      // 暂时打不了：只延迟自动评估间隔，不污染对外展示的 torpCD，避免 HUD 冷却反复跳 0.5s 且阻塞手动鱼雷
      this.torpRetryCD = TORPEDO_RETRY_DELAY;
    }
  }

  // 按本舰种的齐射区间掷一次鱼雷齐射数量
  private rollTorpedoSalvo(): number {
    const span = this.torpedoSalvoMax - this.torpedoSalvoMin;
    return this.torpedoSalvoMin + Math.floor(Math.random() * (span + 1));
  }

  /** 某门炮在舰体上的世界坐标：炮口从炮塔位置而非船心打出 */
  turretPosition(index: number): { x: number; y: number } {
    const mount = getShipClassSpec(this.shipClass).turrets[index];
    const offset = (mount?.offsetRatio ?? 0) * this.len;
    return {
      x: this.x + Math.cos(this.angle) * offset,
      y: this.y + Math.sin(this.angle) * offset,
    };
  }

  // 打出一门炮
  private fireGun(index: number, target: CombatTarget | null, x: number, y: number): boolean {
    const game = getGameInstance();
    if (!game) return false;

    // 后撤时只允许舰尾炮还击：舰首 / 中部炮不得开火
    if (!this.isTurretPermitted(index)) return false;

    const from = this.turretPosition(index);
    const turretSpec = this.getTurretSpec(index);
    // 与 Game.fireShell 使用同一套提前量；手动射击则直取锁定点
    const aim = target ? predictAim(from, target, CANNON.speed) : { x, y };
    const shotAngle = Math.atan2(aim.y - from.y, aim.x - from.x);
    // 处于本炮盲区或尚未转到位时不开火，避免穿模射击
    if (!this.isTurretAimedAt(index, shotAngle)) return false;
    // 逐炮检查：齐射期间目标 / 友舰都在移动，后面几门炮可能已经不具备安全射界
    if (!this.isShellPathClear(from, aim)) return false;

    if (target) game.fireShell(this, target, from, turretSpec.id);
    else game.fireShellAt(this, x, y, from, turretSpec.id);

    if (index < this.turretRecoil.length) this.turretRecoil[index] = 1;
    return true;
  }

  /**
   * 开始一轮鱼雷齐射：立刻打出第一发，其余按 salvoInterval 由舰船自己计时逐发发射。
   * 队列挂在舰船上，舰船沉没后 update 不再执行，剩余鱼雷自然取消。
   */
  private startTorpedoVolley(x: number, y: number, salvo: number, skipFriendlyCheck = false, checkTerrain = true): void {
    const game = getGameInstance();
    if (!game || salvo <= 0) return;
    // 手动指令也可能把鱼雷打到友舰身上：第一发同样先做安全校验
    if (!skipFriendlyCheck && !this.isTorpedoPathClear(x, y, checkTerrain)) return;
    game.fireTorpedoAt(this, x, y, 0);
    // 通知行动模式：鱼雷已经打出去，舰种可以据此进入「打了就跑」阶段
    this.actionMode.onTorpedoLaunched(this);
    const remaining = salvo - 1;
    this.torpVolley = remaining > 0 ? { fired: 1, remaining, timer: Math.max(0.05, TORPEDO.salvoInterval), aimX: x, aimY: y } : null;
  }

  // 推进鱼雷齐射队列；每帧最多打出一发，避免 dt 抖动时一帧连发
  private updateTorpedoVolley(dt: number): void {
    const volley = this.torpVolley;
    if (!volley) return;

    volley.timer -= dt;
    if (volley.timer > 0) return;

    const game = getGameInstance();
    if (!game) {
      this.torpVolley = null;
      return;
    }

    // 齐射是逐发打的，友舰可能在间隔里切入航线；不安全就取消剩余鱼雷
    if (!this.isTorpedoPathClear(volley.aimX, volley.aimY)) {
      this.torpVolley = null;
      return;
    }

    game.fireTorpedoAt(this, volley.aimX, volley.aimY, volley.fired);
    volley.fired += 1;
    volley.remaining -= 1;
    volley.timer += Math.max(0.05, TORPEDO.salvoInterval);
    this.recoil = 1;
    if (volley.remaining <= 0) this.torpVolley = null;
  }

  /** 停靠己方存活船坞时缓慢回血并加快鱼雷装填 */
  private updateDockSupport(dt: number): void {
    const game = getGameInstance();
    const field = getTerrainField();
    if (!game || !field || game.ports.length === 0) return;

    if (!field.checkShipyard(this.x, this.y).docked) return;
    const shipyardRadius = getTerrainSpec("shipyard").radius;
    for (const port of game.ports) {
      if (!port.alive || port.team !== this.team) continue;
      if (!isInShipyardZone(port.item, shipyardRadius, this.x, this.y)) continue;
      if (this.hp < this.maxHp) {
        this.hp = Math.min(this.maxHp, this.hp + 15 * dt);
      }
      if (this.torpCD > 0) {
        this.torpCD = Math.max(0, this.torpCD - dt * 0.5);
      }
      return;
    }
  }

  private updateManualControlWeapons(dt: number): void {
    this.gunMode = "all";
    if (this.aimOrder) {
      const order = this.aimOrder;
      // 若炮管尚未转到位前玩家已将鼠标大幅移向别处（偏离超过 ~10°），取消旧点击锁定，立刻跟随最新鼠标方向
      if (this.manualAim) {
        const orderBearing = Math.atan2(order.y - this.y, order.x - this.x);
        const liveBearing = Math.atan2(this.manualAim.y - this.y, this.manualAim.x - this.x);
        if (Math.abs(angleDiff(orderBearing, liveBearing)) > 0.18) {
          this.aimOrder = null;
          this.aimOrderAge = 0;
        }
      }
    }

    if (this.aimOrder) {
      this.aimOrderAge += dt;
      const order = this.aimOrder;
      this.turnTurretsTowardPoint(order, dt);
      if (this.state !== "dodge" && this.isAnyTurretAimedAtPoint(order)) {
        this.fireManualVolley(order);
      }
      if (this.aimOrder && this.aimOrderAge > 1.6) {
        this.aimOrder = null;
        this.aimOrderAge = 0;
      }
    } else {
      this.aimOrderAge = 0;
      if (this.manualAim) {
        this.turnTurretsTowardPoint(this.manualAim, dt);
      }
    }

    if (this.state !== "dodge") {
      const game = getGameInstance();
      const target = this.target?.alive ? this.target : this.findTarget();
      if (game && target) this.tryAutoTorpedo(game, target);
    }
  }

  private updateWeapons(dt: number): void {
    const rate = this.state === "normal" ? 1 : P.firePenalty;
    for (let i = 0; i < this.turretCDs.length; i++) {
      this.turretCDs[i] -= dt * rate;
    }
    this.gunCD = this.turretCDs.length > 0 ? Math.min(...this.turretCDs) : 0;
    this.torpCD -= dt * rate;
    this.torpRetryCD = Math.max(0, this.torpRetryCD - dt * rate);

    if (this.manualControl) {
      this.updateManualControlWeapons(dt);
      return;
    }

    // 规避机动期间暂停开火：先集中精力躲雷，机动结束（recover）立刻恢复交战，
    // 避免出现「鱼雷都到眼前了还在横着船对射」的观感。
    if (this.state === "dodge") return;

    // 手动射击指令优先于自动交战
    if (this.aimOrder) {
      // 玩家要求集火时不受后撤阶段的舰尾炮限制
      this.gunMode = "all";
      const order = this.aimOrder;
      this.turnTurretsTowardPoint(order, dt);
      if (this.isAnyTurretAimedAtPoint(order)) this.fireManualVolley(order);
      return;
    }

    // 优先打行动模式锁定的目标；目标死亡 / 不存在时再找最近的敌人
    // TODO(横向射界): 主炮开火前应校验目标相对船头在 60°~120° 的横向射界内，
    // 让「横船」真正影响输出；当前仍只按炮口对准 + 射程判定。
    const target = this.target?.alive ? this.target : this.findTarget();
    if (!target) {
      // 没有目标时各炮口慢慢转回各自停靠朝向
      this.returnTurretsToRest(dt, 0.5);
      return;
    }

    const aim = Math.atan2(target.y - this.y, target.x - this.x);
    this.turnTurretToward(aim, dt);
    this.fireAtTarget(target, aim);
  }

  takeDamage(dmg: number): void {
    // 受到伤害处理
    if (this.hp <= 0) return;
    this.hp = Math.max(0, this.hp - dmg);
    this.hitFlash = 1;
    if (this.hp <= 0) {
      // 沉船时立刻作废还没打出去的鱼雷齐射，清除移动与瞄准指令，开始 5 秒下沉
      this.torpVolley = null;
      this.aimOrder = null;
      this.manualControl = false;
      this.manualAim = null;
      this.order = null;
      this.stopMotion();
      this.sinkTime = 0;
      this.smokeTimer = 0;
      const game = getGameInstance();
      if (game) {
        // 产生爆炸效果
        game.burst(this.x, this.y, 70, "#ff8c42");
        game.burst(this.x, this.y, 24, "#ffffff");
      }
    }
  }
}
