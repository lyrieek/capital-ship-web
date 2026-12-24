import type { CombatTarget, Ship } from "./ship";
import { rand } from "../game/utils";
import { getAutoTorpedoEnabled, getGameInstance } from "../game/Game";
import { getTerrainField } from "../terrain";
import {
  getWeaponSpec,
  isFriendlyFireRisk,
  isFriendlyPortInDangerArc,
  isTorpedoTerrainBlocked,
  planTorpedoVolley,
  scaleScatterByDistance,
  TORPEDO_NEAR_FRIENDLY_DISTANCE,
  withinRange,
} from "../weapons";

const TORPEDO = getWeaponSpec("torp");

// 鱼雷暂时不适合发射（友舰挡线 / 地形遮挡）时的重试间隔：
// 避免每帧都做一次航线采样，也不会像正常冷却那样等十几秒
const TORPEDO_RETRY_DELAY = 0.5;
// 鱼雷逐发补射前的友舰安全余量（像素）
const TORPEDO_SAFETY_MARGIN = 24;

/** 鱼雷火控对舰船的最小可写视图 */
export interface TorpedoHost extends Ship {
  torpRetryCD: number;
}

function rollTorpedoSalvo(ship: Ship): number {
  const span = ship.torpedoSalvoMax - ship.torpedoSalvoMin;
  return ship.torpedoSalvoMin + Math.floor(Math.random() * (span + 1));
}

/** 从本舰朝 (x, y) 的鱼雷航线是否仍安全（齐射期间友舰 / 自家港口危险射界 / 地形阻挡） */
export function isTorpedoPathClear(ship: Ship, x: number, y: number, checkTerrain = true, skipFriendlyCheck = false): boolean {
  if (skipFriendlyCheck && !checkTerrain) return true;

  const game = getGameInstance();
  if (!game) return false;
  const dx = x - ship.x;
  const dy = y - ship.y;
  const distance = Math.hypot(dx, dy);
  if (distance < 1) return true;

  const field = getTerrainField();
  if (checkTerrain && field && isTorpedoTerrainBlocked(field, ship, x, y, TORPEDO)) {
    return false;
  }

  if (skipFriendlyCheck) return true;

  // 危险射界：自家港口在鱼雷射程与角度范围内时不发射
  if (isFriendlyPortInDangerArc(ship, game.ports, x, y, TORPEDO)) {
    return false;
  }

  const dirX = dx / distance;
  const dirY = dy / distance;
  // 鱼雷只看近处：更远的友舰有足够时间自行规避，不该让发射舰一直不敢出手
  const checkDistance = Math.min(TORPEDO.range, TORPEDO_NEAR_FRIENDLY_DISTANCE);
  const pathEnd = { x: ship.x + dirX * checkDistance, y: ship.y + dirY * checkDistance };
  return !isFriendlyFireRisk({
    shooter: ship,
    ships: game.ships,
    from: ship,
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

function startTorpedoVolley(
  ship: Ship,
  game: NonNullable<ReturnType<typeof getGameInstance>>,
  x: number,
  y: number,
  salvo: number,
  skipFriendlyCheck: boolean,
  checkTerrain: boolean,
): void {
  game.fireTorpedoAt(ship, x, y, 0);
  // 通知行动模式：鱼雷已经打出去，舰种可以据此进入「打了就跑」阶段
  ship.actionMode.onTorpedoLaunched(ship);
  const remaining = salvo - 1;
  ship.torpVolley =
    remaining > 0
      ? {
          fired: 1,
          remaining,
          timer: Math.max(0.05, TORPEDO.salvoInterval),
          aimX: x,
          aimY: y,
          skipFriendlyCheck,
          checkTerrain,
        }
      : null;
}

/** 手动指令：在冷却就绪且航线安全时向目标点发射一轮鱼雷 */
export function fireManualTorpedo(host: TorpedoHost, x: number, y: number, salvo?: number, skipFriendlyCheck = false): boolean {
  if (!host.alive || host.torpedoSalvoMax <= 0 || host.torpCD > 0) return false;
  const actualSalvo = salvo ?? rollTorpedoSalvo(host);
  const game = getGameInstance();
  if (!game || actualSalvo <= 0) return false;
  if (!skipFriendlyCheck && !isTorpedoPathClear(host, x, y, false, false)) return false;

  host.torpCD = rand(TORPEDO.cooldownMin, TORPEDO.cooldownMax);
  host.torpRetryCD = 0;
  startTorpedoVolley(host, game, x, y, actualSalvo, skipFriendlyCheck, false);
  host.recoil = 1;
  return true;
}

/** 自动鱼雷评估：与主炮对准解耦，满足射程、冷却与安全航线即齐射 */
export function tryAutoTorpedo(host: TorpedoHost, target: CombatTarget): void {
  if (host.torpedoSalvoMax <= 0) return;
  const canTorpedoTarget = "shipClass" in target || target.hp > target.maxHp * 0.7;
  if (
    !canTorpedoTarget ||
    !getAutoTorpedoEnabled() ||
    host.manualTorpedoHold ||
    host.torpCD > 0 ||
    host.torpRetryCD > 0 ||
    !withinRange(host, target, TORPEDO.range)
  ) {
    return;
  }

  const game = getGameInstance();
  if (!game) return;

  // 先规划齐射：目标横船时按本舰种的完整数量打，否则只打最低 3 枚；
  // 航线附近有友舰或会被岛礁挡住时直接放弃这一轮。
  const plan = planTorpedoVolley({
    shooter: host,
    target,
    ships: game.ships,
    ports: game.ports,
    field: getTerrainField(),
    spec: { ...TORPEDO, salvoMin: host.torpedoSalvoMin, salvoMax: host.torpedoSalvoMax },
  });
  if (plan) {
    host.torpCD = rand(TORPEDO.cooldownMin, TORPEDO.cooldownMax);
    host.torpRetryCD = 0;
    startTorpedoVolley(host, game, plan.aim.x, plan.aim.y, plan.salvo, false, true);
    host.recoil = 1;
  } else {
    // 暂时打不了：只延迟自动评估间隔，不污染对外展示的 torpCD，避免 HUD 冷却反复跳 0.5s 且阻塞手动鱼雷
    host.torpRetryCD = TORPEDO_RETRY_DELAY;
  }
}

/** 推进鱼雷齐射队列；每帧最多打出一发，避免 dt 抖动时一帧连发 */
export function updateTorpedoVolley(ship: Ship, dt: number): void {
  const volley = ship.torpVolley;
  if (!volley) return;

  volley.timer -= dt;
  if (volley.timer > 0) return;

  const game = getGameInstance();
  if (!game) {
    ship.torpVolley = null;
    return;
  }

  // 齐射是逐发打的，友舰可能在间隔里切入航线；不安全就取消剩余鱼雷（继承首发的检查策略）
  if (!isTorpedoPathClear(ship, volley.aimX, volley.aimY, volley.checkTerrain, volley.skipFriendlyCheck)) {
    ship.torpVolley = null;
    return;
  }

  game.fireTorpedoAt(ship, volley.aimX, volley.aimY, volley.fired);
  volley.fired += 1;
  volley.remaining -= 1;
  volley.timer += Math.max(0.05, TORPEDO.salvoInterval);
  ship.recoil = 1;
  if (volley.remaining <= 0) ship.torpVolley = null;
}
