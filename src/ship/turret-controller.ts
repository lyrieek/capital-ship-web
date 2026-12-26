import type { CombatTarget, ManualAimStatus, SailOrder, Ship } from "./ship";
import { resolveEffectiveTurretHalfArcRad } from "./deck-layout";
import { turretRestAngle, type ShipClassSpec } from "./ship-class";
import { P, rand, clamp, angleDiff, approachValue } from "../game/utils";
import { getGameInstance } from "../game/Game";
import {
  getTurretSpec,
  getWeaponSpec,
  isFriendlyFireRisk,
  predictAim,
  scaleScatterByDistance,
  SHELL_ARC_CLEARANCE,
  withinRange,
  type TurretSpec,
  type TurretVariant,
} from "../weapons";

const CANNON = getWeaponSpec("shell");

// 炮口与目标方向的夹角小于该值（约 3.4°）才允许开火
const AIM_TOLERANCE = 0.06;
// 多炮塔齐射时相邻两门炮的开火间隔（秒）：微错峰齐射，兼顾齐射爆发感与后坐层次
export const GUN_SALVO_INTERVAL = 0.07;
// 友舰挡在炮弹航线上时，主炮短暂等待而不是把整轮冷却耗掉；等待后重新评估
const GUN_RETRY_DELAY = 0.4;
// 主炮弹道检查的安全余量（像素）
const SHELL_SAFETY_MARGIN = 18;
// 手动集火指令超时（秒）：目标点长期在盲区或被友舰遮挡时自动放弃，避免永久阻塞自动交战
const AIM_ORDER_TIMEOUT = 1.6;
// E 模式下鼠标相对集火点偏离超过该角度（~10°）时，取消旧锁定并跟随实时鼠标
const MANUAL_AIM_CANCEL_ANGLE = 0.18;
// 校射齐射合并窗口（秒）：同轮齐射内所有炮塔共享当前校射档位，窗口结束后进入下一更精准档位
const RANGING_SALVO_WINDOW = 1.4;
// 校射脱锁超时（秒）：连续超过该时长未向同一目标开火时重置校射进度
const RANGING_RESET_TIMEOUT = 12.0;
// 手动集火/E 模式校射判定半径（像素）：新落点距上次齐射落点在此范围内视为持续校射同一目标区域
const RANGING_MANUAL_AREA_RADIUS = 360;

/** 火控模块对舰船的最小可写视图 */
export interface TurretHost extends Ship {
  readonly spec: ShipClassSpec;
  turretCDs: number[];
  aimOrderAge: number;
  /** 校射当前锁定的目标对象 */
  rangingTarget: CombatTarget | null;
  /** 手动集火模式下上一次校射的瞄准点 */
  rangingPoint: SailOrder | null;
  /** 已完成的校射轮数（0 = 首轮试射，1 = 第二轮修正，2+ = 锁定收束） */
  rangingSalvos: number;
  /** 当前齐射合并窗口剩余计时（秒）；归零时推进一档校射精度 */
  rangingStepTimer: number;
  /** 距离上次校射开火的静默时长（秒） */
  rangingIdleTimer: number;
}

/** 取指定炮塔的公共火炮规格 */
export function resolveTurretSpec(spec: ShipClassSpec, index: number): TurretSpec {
  const mount = spec.turrets[index];
  const variant: TurretVariant = mount ? (mount.variant ?? (mount.scale >= 0.9 ? "heavy" : "light")) : "heavy";
  return getTurretSpec(variant);
}

/** 计算指定炮塔在世界坐标系中的炮座位置 */
export function getTurretWorldPosition(ship: Pick<Ship, "x" | "y" | "angle" | "len">, spec: ShipClassSpec, index: number): { x: number; y: number } {
  const mount = spec.turrets[index];
  const offset = (mount?.offsetRatio ?? 0) * ship.len;
  return {
    x: ship.x + Math.cos(ship.angle) * offset,
    y: ship.y + Math.sin(ship.angle) * offset,
  };
}

function rollTurretCooldown(turretSpec: TurretSpec, cooldownFactor: number): number {
  return rand(turretSpec.cooldownMin, turretSpec.cooldownMax) * cooldownFactor;
}

function isTurretPermitted(host: TurretHost, index: number): boolean {
  if (host.gunMode !== "aftOnly") return true;
  return host.spec.turrets[index]?.facing === "aft";
}

function isInTurretArc(host: TurretHost, index: number, worldAim: number): boolean {
  const mount = host.spec.turrets[index];
  if (!mount) return false;
  const rest = turretRestAngle(mount);
  const halfArc = resolveEffectiveTurretHalfArcRad(host.spec, index);
  return Math.abs(angleDiff(host.angle + rest, worldAim)) <= halfArc + 0.01;
}

function isTurretAimedAt(host: TurretHost, index: number, worldAim: number): boolean {
  if (!isInTurretArc(host, index, worldAim)) return false;
  const worldTurretAngle = host.angle + (host.turretAngles[index] ?? 0);
  return Math.abs(angleDiff(worldTurretAngle, worldAim)) <= AIM_TOLERANCE;
}

function isAnyTurretAimedAtPoint(host: TurretHost, point: { x: number; y: number }): boolean {
  for (let i = 0; i < host.turretAngles.length; i++) {
    if (!isTurretPermitted(host, i)) continue;
    const from = host.turretPosition(i);
    const shotAngle = Math.atan2(point.y - from.y, point.x - from.x);
    if (isTurretAimedAt(host, i, shotAngle)) return true;
  }
  return false;
}

function stepTurretToward(host: TurretHost, index: number, worldAim: number, dt: number, rateScale = 1): void {
  const mount = host.spec.turrets[index];
  if (!mount) return;
  const rest = turretRestAngle(mount);
  const halfArc = resolveEffectiveTurretHalfArcRad(host.spec, index);
  const localCurrent = angleDiff(rest, host.turretAngles[index] ?? rest);
  const localTarget = clamp(angleDiff(host.angle + rest, worldAim), -halfArc, halfArc);
  const step = P.turretTurnRate * dt * rateScale * (mount.turnRateScale ?? 1);
  host.turretAngles[index] = rest + approachValue(localCurrent, localTarget, step);
}

/** 每门炮按各自炮座位置汇聚转向固定世界坐标点，严格遵循各炮转速并夹紧在射界内 */
export function turnTurretsTowardPoint(host: TurretHost, point: { x: number; y: number }, dt: number, rateScale = 1): void {
  for (let i = 0; i < host.spec.turrets.length; i++) {
    const from = host.turretPosition(i);
    const turretAim = Math.atan2(point.y - from.y, point.x - from.x);
    stepTurretToward(host, i, turretAim, dt, rateScale);
  }
}

/** 每门炮按各自炮座位置与弹道提前量转向目标，确保转向目标与开火判定一致 */
export function turnTurretsTowardTarget(host: TurretHost, target: CombatTarget, dt: number, rateScale = 1): void {
  for (let i = 0; i < host.spec.turrets.length; i++) {
    const from = host.turretPosition(i);
    const aimPoint = predictAim(from, target, CANNON.speed);
    const turretAim = Math.atan2(aimPoint.y - from.y, aimPoint.x - from.x);
    stepTurretToward(host, i, turretAim, dt, rateScale);
  }
}

/** 无目标时每门炮各自平稳转回停靠朝向（舰首炮朝前，舰尾炮朝后） */
export function returnTurretsToRest(host: TurretHost, dt: number, rateScale = 0.5): void {
  const mounts = host.spec.turrets;
  for (let i = 0; i < mounts.length; i++) {
    const mount = mounts[i];
    const rest = turretRestAngle(mount);
    const localCurrent = angleDiff(rest, host.turretAngles[i] ?? rest);
    const step = P.turretTurnRate * dt * rateScale * (mount.turnRateScale ?? 1);
    host.turretAngles[i] = rest + approachValue(localCurrent, 0, step);
  }
}

/** 查询各炮塔对指定世界坐标点的瞄准收敛与装填状态 */
export function getManualAimStatus(host: TurretHost, x: number, y: number): ManualAimStatus {
  let inArc = false;
  let aimed = false;
  let ready = false;
  let minDiff = Math.PI;
  for (let i = 0; i < host.gunCount; i++) {
    const from = host.turretPosition(i);
    const shotAngle = Math.atan2(y - from.y, x - from.x);
    if (!isInTurretArc(host, i, shotAngle)) continue;
    inArc = true;
    const worldTurretAngle = host.angle + (host.turretAngles[i] ?? 0);
    const diff = Math.abs(angleDiff(worldTurretAngle, shotAngle));
    if (diff < minDiff) minDiff = diff;
    const turretAimed = diff <= AIM_TOLERANCE;
    if (turretAimed) aimed = true;
    const spec = resolveTurretSpec(host.spec, i);
    if (turretAimed && (host.turretCDs[i] ?? 0) <= 0.05 && withinRange(from, { x, y }, spec.range)) {
      ready = true;
    }
  }
  const convergence = inArc ? clamp(1 - Math.max(0, minDiff - AIM_TOLERANCE) / (Math.PI / 4), 0, 1) : 0;
  return { inArc, aimed, ready, convergence };
}

function resetRanging(host: TurretHost): void {
  host.rangingTarget = null;
  host.rangingPoint = null;
  host.rangingSalvos = 0;
  host.rangingStepTimer = 0;
  host.rangingIdleTimer = 0;
}

/** 每帧推进火控校射计时：齐射窗口结束后收敛一档散布，长时间脱战或目标沉没则重置 */
export function updateFireControlRanging(host: TurretHost, dt: number): void {
  const table = host.spec.rangingScatterMultipliers;
  if (!table || table.length === 0) return;

  if (host.rangingTarget && !host.rangingTarget.alive) {
    resetRanging(host);
    return;
  }

  if (!host.rangingTarget && !host.rangingPoint) return;

  host.rangingIdleTimer += dt;
  if (host.rangingIdleTimer >= RANGING_RESET_TIMEOUT) {
    resetRanging(host);
    return;
  }

  if (host.rangingStepTimer > 0) {
    host.rangingStepTimer = Math.max(0, host.rangingStepTimer - dt);
    if (host.rangingStepTimer === 0) {
      host.rangingSalvos = Math.min(table.length - 1, host.rangingSalvos + 1);
    }
  }
}

function resolveRangingScatterScale(host: TurretHost, target: CombatTarget | null, point: SailOrder): number {
  const table = host.spec.rangingScatterMultipliers;
  if (!table || table.length === 0) return 1;

  if (target) {
    if (host.rangingTarget !== target) {
      resetRanging(host);
      host.rangingTarget = target;
    }
  } else if (
    !host.rangingPoint ||
    host.rangingTarget !== null ||
    Math.hypot(point.x - host.rangingPoint.x, point.y - host.rangingPoint.y) > RANGING_MANUAL_AREA_RADIUS
  ) {
    resetRanging(host);
    host.rangingPoint = { x: point.x, y: point.y };
  }

  const index = Math.min(table.length - 1, host.rangingSalvos);
  return table[index] ?? 1;
}

function recordRangingShot(host: TurretHost, target: CombatTarget | null, point: SailOrder): void {
  const table = host.spec.rangingScatterMultipliers;
  if (!table || table.length === 0) return;

  if (target) {
    host.rangingTarget = target;
    host.rangingPoint = null;
  } else {
    host.rangingTarget = null;
    host.rangingPoint = { x: point.x, y: point.y };
  }
  host.rangingIdleTimer = 0;
  // 同一轮齐射中仅在首门炮开火时启动收束计时，避免同轮第 2/3 座炮塔提前享受下一轮精度
  if (host.rangingStepTimer <= 0 && host.rangingSalvos < table.length - 1) {
    host.rangingStepTimer = RANGING_SALVO_WINDOW;
  }
}

function isShellPathClear(host: TurretHost, from: { x: number; y: number }, aim: { x: number; y: number }, scatterScale = 1): boolean {
  const game = getGameInstance();
  if (!game) return false;
  const distance = Math.hypot(aim.x - from.x, aim.y - from.y);
  return !isFriendlyFireRisk({
    shooter: host,
    ships: game.ships,
    from,
    to: aim,
    speed: CANNON.speed,
    projectileRadius: CANNON.radius,
    safetyMargin: SHELL_SAFETY_MARGIN,
    spread: scaleScatterByDistance(CANNON.scatter * scatterScale, distance),
    bend: CANNON.bend,
    // 曲射越过近处友舰：远距离射击时不再因为贴近自己的友舰而不敢开炮
    arcClearance: SHELL_ARC_CLEARANCE,
  });
}

function tryFireTurret(host: TurretHost, index: number, target: CombatTarget | null, point: SailOrder): boolean {
  if (host.turretCDs[index] > 0) return false;
  if (!isTurretPermitted(host, index)) return false;

  const game = getGameInstance();
  if (!game) return false;

  const from = host.turretPosition(index);
  const turretSpec = resolveTurretSpec(host.spec, index);
  const rangeTarget = target ?? point;
  if (!withinRange(from, rangeTarget, turretSpec.range)) return false;

  const aimPoint = target ? predictAim(from, target, CANNON.speed) : point;
  const shotAngle = Math.atan2(aimPoint.y - from.y, aimPoint.x - from.x);
  if (!isTurretAimedAt(host, index, shotAngle)) return false;

  const scatterScale = resolveRangingScatterScale(host, target, aimPoint);

  // 友舰挡在炮线上时短暂等待，避免把炮弹打到队友身上或每帧重复检查
  if (!isShellPathClear(host, from, aimPoint, scatterScale)) {
    host.turretCDs[index] = GUN_RETRY_DELAY;
    return false;
  }

  if (target) game.fireShell(host, target, from, turretSpec.id, scatterScale);
  else game.fireShellAt(host, point.x, point.y, from, turretSpec.id, scatterScale);

  recordRangingShot(host, target, aimPoint);
  if (index < host.turretRecoil.length) host.turretRecoil[index] = 1;
  host.turretCDs[index] = rollTurretCooldown(turretSpec, host.gunCooldownFactor);
  return true;
}

/** 自动交战：各门炮独立判断装填、射程、提前量对准与友军安全后开火 */
export function fireAtTarget(host: TurretHost, target: CombatTarget): void {
  const fallbackPoint = { x: target.x, y: target.y };
  for (let i = 0; i < host.gunCount; i++) {
    tryFireTurret(host, i, target, fallbackPoint);
  }
}

/** 手动指定点：所有已装填且对准且在射程内的炮塔各自开火 */
function fireManualVolley(host: TurretHost, point: SailOrder): void {
  if (!host.turretCDs.some((cd) => cd <= 0)) return;
  let fired = false;
  for (let i = 0; i < host.gunCount; i++) {
    if (tryFireTurret(host, i, null, point)) {
      fired = true;
    }
  }
  if (fired) {
    host.aimOrder = null;
    host.aimOrderAge = 0;
  }
}

/** 推进手动集火指令（E 模式与常规模式共用超时与开火逻辑） */
export function updateAimOrder(host: TurretHost, dt: number): boolean {
  if (!host.aimOrder) {
    host.aimOrderAge = 0;
    return false;
  }

  // E 模式下若炮管尚未转到位前玩家已将鼠标大幅移向别处，取消旧锁定并立即跟随最新鼠标
  if (host.manualControl && host.manualAim) {
    const orderBearing = Math.atan2(host.aimOrder.y - host.y, host.aimOrder.x - host.x);
    const liveBearing = Math.atan2(host.manualAim.y - host.y, host.manualAim.x - host.x);
    if (Math.abs(angleDiff(orderBearing, liveBearing)) > MANUAL_AIM_CANCEL_ANGLE) {
      host.aimOrder = null;
      host.aimOrderAge = 0;
      return false;
    }
  }

  host.gunMode = "all";
  host.aimOrderAge += dt;
  const order = host.aimOrder;
  turnTurretsTowardPoint(host, order, dt);
  if (host.state !== "dodge" && isAnyTurretAimedAtPoint(host, order)) {
    fireManualVolley(host, order);
  }
  if (host.aimOrder && host.aimOrderAge > AIM_ORDER_TIMEOUT) {
    host.aimOrder = null;
    host.aimOrderAge = 0;
  }
  return host.aimOrder !== null;
}
