// 主游戏状态：地图、限制区、舰船、弹药与胜负判定。
import type { GameState } from "./types";
import { emitBurst, emitDarkSmoke, emitExplosion, emitFlame, emitMuzzleBlast, emitSmoke, emitSplash } from "./fx";
import type { Ship, ShipMotionTarget } from "../ship/ship";
import { clearParticles, renderGame } from "./render";
import { resolveCollisions as resolveShipCollisions } from "./collision";
import { H, W } from "./utils";
import { RestrictAreaImpl } from "./RestrictAreaImpl";
import type { GameMap } from "../map";
import type { FleetShips } from "./fleet";
import { BattleRecord } from "./BattleRecord";
// 武器的发射逻辑与弹药更新已抽离到 src/weapons
import {
  clampToBounds,
  fireWeaponShot,
  getTurretSpec,
  getWeaponSpec,
  predictAim,
  SHELL_ARC_CLEARANCE,
  type ProjectileTarget,
  type TurretVariant,
  updateProjectiles as updateWeaponProjectiles,
} from "../weapons";
// 地物（岛屿 / 礁石 / 建筑）的数据与查询已抽离到 src/terrain
import { createTerrainItems, getTerrainField, setTerrainField, TerrainField } from "../terrain";
import { createPortsFromTerrain, spawnPortTorpedoBoat, type Port } from "./port";

const END_DELAY = 3;

// 限制区扩张：开战后 3 秒开始，到第 12 秒完全展开（按对局时间计），之后固定不动。
const EXPAND_START = 3;
const EXPAND_END = 12;

// 手动齐射（F 键）的公共冷却，避免连续按键无限输出
const MANUAL_FIRE_COOLDOWN = 2.5;

let gameInstance: GameState | null = null;
let currentMap: GameMap | null = null;
let restrictAreas: RestrictAreaImpl[] = [];

export { gameInstance };

export function getGameInstance(): GameState | null {
  return gameInstance;
}

/** 当前对局使用的地图 */
export function getCurrentMap(): GameMap | null {
  return currentMap;
}

/** 当前对局的行动限制区（Minimap 与渲染层共用） */
export function getRestrictAreas(): readonly RestrictAreaImpl[] {
  return restrictAreas;
}

// 当前倍速：1 / 1.5 / 2（默认游戏已开启 2 倍速）
let gameSpeed = 2;

export function getGameSpeed(): number {
  return gameSpeed;
}

export function setGameSpeed(speed: number): void {
  gameSpeed = speed;
}

export function getGameSpeedMultiplier(): number {
  return gameSpeed;
}

export function toggleGameSpeed(): number {
  gameSpeed = gameSpeed === 1 ? 2 : 1;
  return gameSpeed;
}

// 是否允许舰船自动发射鱼雷（默认开启，关闭后仅通过 T 键手动发射）
let autoTorpedoEnabled = true;
type AutoTorpedoListener = (enabled: boolean) => void;
const autoTorpedoListeners = new Set<AutoTorpedoListener>();

export function getAutoTorpedoEnabled(): boolean {
  return autoTorpedoEnabled;
}

export function setAutoTorpedoEnabled(enabled: boolean): void {
  if (autoTorpedoEnabled === enabled) return;
  autoTorpedoEnabled = enabled;
  for (const listener of autoTorpedoListeners) listener(enabled);
}

export function toggleAutoTorpedoEnabled(): boolean {
  setAutoTorpedoEnabled(!autoTorpedoEnabled);
  return autoTorpedoEnabled;
}

export function subscribeAutoTorpedoEnabled(listener: AutoTorpedoListener): () => void {
  autoTorpedoListeners.add(listener);
  return () => {
    autoTorpedoListeners.delete(listener);
  };
}

/** 按地图重建限制区与地物表；返回当前红蓝两方的限制区 */
function prepareMap(map: GameMap): { red: RestrictAreaImpl; blue: RestrictAreaImpl } {
  for (const area of restrictAreas) area.dispose();
  currentMap = map;

  // 摆船（RestrictArea）和碰撞都要查地物表，所以必须在 reset() 之前建好
  setTerrainField(new TerrainField(createTerrainItems(W, H, map.terrain, map.defaultSeed), 0, map.terrainStyle));
  restrictAreas = map.zones.map((zone) => new RestrictAreaImpl(zone));

  const red = restrictAreas.find((area) => area.team === "red");
  const blue = restrictAreas.find((area) => area.team === "blue");
  if (!red || !blue) {
    throw new Error(`[Game] 地图 "${map.id}" 缺少红方或蓝方限制区`);
  }
  return { red, blue };
}

// 没有传入出战舰队时的兜底：保持旧的 2v2 鱼雷艇对局。
function defaultFleet(): FleetShips {
  return {
    red: [
      { team: "red", name: "红-1", nameKey: "shipHud.names.red1" },
      { team: "red", name: "红-2", nameKey: "shipHud.names.red2" },
    ],
    blue: [
      { team: "blue", name: "蓝-1", nameKey: "shipHud.names.blue1" },
      { team: "blue", name: "蓝-2", nameKey: "shipHud.names.blue2" },
    ],
  };
}

function lerp(from: number, to: number, t: number): number {
  return from + (to - from) * t;
}

// 扩张进度 0..1。smoothstep 让开始和结束都更柔和，中段保持均匀推进。
function expandProgress(time: number): number {
  if (time <= EXPAND_START) return 0;
  if (time >= EXPAND_END) return 1;
  const t = (time - EXPAND_START) / (EXPAND_END - EXPAND_START);
  return t * t * (3 - 2 * t);
}

export interface InitializeGameOptions {
  enablePorts?: boolean;
}

// oxlint-disable-next-line max-lines-per-function
export function initializeGame(map: GameMap, fleets?: FleetShips, options?: InitializeGameOptions): GameState {
  const { red, blue } = prepareMap(map);
  const fleet = fleets ?? defaultFleet();
  const enablePorts = options?.enablePorts ?? false;
  const record = new BattleRecord();

  // 扩张终点取双方限制区的并集：展开后两区完全重合，面积一致。
  const unionMinX = Math.min(red.bounds.minX, blue.bounds.minX);
  const unionMaxX = Math.max(red.bounds.maxX, blue.bounds.maxX);
  let expandDone = false;
  // 开局舰船出生后的静止准备时长（500ms）：期间舰船不移动、不索敌、不开火
  const SPAWN_HOLD_DURATION_SEC = 0.5;
  let startHoldTimer = SPAWN_HOLD_DURATION_SEC;

  const game: GameState = {
    ships: [],
    ports: [],
    enablePorts,
    projectiles: [],
    time: 0,
    over: false,
    endTimer: null,
    winnerTeam: null,
    manualFireCD: 0,
    record,

    reset() {
      this.projectiles.length = 0;
      this.time = 0;
      this.over = false;
      this.endTimer = null;
      this.winnerTeam = null;
      this.manualFireCD = 0;

      // 重开对局：限制区回到地图初始边界，扩张重新计时
      red.resetBounds();
      blue.resetBounds();
      expandDone = false;
      startHoldTimer = SPAWN_HOLD_DURATION_SEC;

      this.ships = [...fleet.red.map((config) => red.createShip(config)), ...fleet.blue.map((config) => blue.createShip(config))];
      this.ports = enablePorts ? createPortsFromTerrain(getTerrainField()?.items ?? []) : [];
      this.record.reset(this.ships, this.time);
    },

    fireShell(ship: Ship, target: ProjectileTarget, from?: { x: number; y: number }, turretVariant?: TurretVariant, scatterScale = 1) {
      const spec = getWeaponSpec("shell");
      const turret = turretVariant ? getTurretSpec(turretVariant) : undefined;
      const origin = from ?? { x: ship.x, y: ship.y };
      const aim = predictAim(origin, target, spec.speed);
      const barrels = turret?.barrels ?? 1;
      const aimAngle = Math.atan2(aim.y - origin.y, aim.x - origin.x);
      const perpX = -Math.sin(aimAngle);
      const perpY = Math.cos(aimAngle);
      const barrelSpacing = barrels === 3 ? 3.8 : barrels === 2 ? 3.2 : 0;
      const scatter = spec.scatter * scatterScale;
      const bounds = { width: W, height: H, margin: 20 };
      for (let i = 0; i < barrels; i++) {
        const lateral = (i - (barrels - 1) / 2) * barrelSpacing;
        const barrelOrigin = { x: origin.x + perpX * lateral, y: origin.y + perpY * lateral };
        const projectile = fireWeaponShot("shell", ship, barrelOrigin, aim, {
          salvo: barrels,
          shotIndex: i,
          damage: turret?.damage,
          range: turret?.range,
          scatter,
          bounds,
          onMuzzle: (point, angle) => emitMuzzleBlast(point.x, point.y, angle),
        });
        this.projectiles.push(projectile);
      }
    },

    focusFireAt(ships: readonly Ship[], x: number, y: number): void {
      if (this.over || this.manualFireCD > 0) return;

      const point = { x, y };
      let anyOrdered = false;
      for (const ship of ships) {
        if (!ship.alive) continue;
        // 只下达瞄准指令：炮管会先慢慢转向该点，对准后才真正开火
        ship.aimOrder = point;
        anyOrdered = true;
      }

      if (anyOrdered) this.manualFireCD = MANUAL_FIRE_COOLDOWN;
    },

    fireTorpedoesAt(ships: readonly Ship[], x: number, y: number): void {
      if (this.over) return;
      for (const ship of ships) {
        if (!ship.alive) continue;
        ship.fireManualTorpedo(x, y);
      }
    },

    // 向世界坐标点开火主炮（不预测目标，直取给定点）
    fireShellAt(ship: Ship, x: number, y: number, from?: { x: number; y: number }, turretVariant?: TurretVariant, scatterScale = 1) {
      const spec = getWeaponSpec("shell");
      const turret = turretVariant ? getTurretSpec(turretVariant) : undefined;
      const origin = from ?? { x: ship.x, y: ship.y };
      const barrels = turret?.barrels ?? 1;
      const aimAngle = Math.atan2(y - origin.y, x - origin.x);
      const perpX = -Math.sin(aimAngle);
      const perpY = Math.cos(aimAngle);
      const barrelSpacing = barrels === 3 ? 3.8 : barrels === 2 ? 3.2 : 0;
      const scatter = spec.scatter * scatterScale;
      const bounds = { width: W, height: H, margin: 20 };
      for (let i = 0; i < barrels; i++) {
        const lateral = (i - (barrels - 1) / 2) * barrelSpacing;
        const barrelOrigin = { x: origin.x + perpX * lateral, y: origin.y + perpY * lateral };
        const projectile = fireWeaponShot(
          "shell",
          ship,
          barrelOrigin,
          { x, y },
          {
            salvo: barrels,
            shotIndex: i,
            damage: turret?.damage,
            range: turret?.range,
            scatter,
            bounds,
            onMuzzle: (point, angle) => emitMuzzleBlast(point.x, point.y, angle),
          },
        );
        this.projectiles.push(projectile);
      }
    },

    // 向世界坐标点发射一发鱼雷（不预测目标，直取给定点）；
    // 分时齐射由舰船的发射队列逐发调用本方法。
    fireTorpedoAt(ship: Ship, x: number, y: number, shotIndex = 0) {
      const from = { x: ship.x, y: ship.y };
      const projectile = fireWeaponShot("torp", ship, from, { x, y }, { shotIndex, bounds: { width: W, height: H, margin: 20 } });
      this.projectiles.push(projectile);
    },

    burst(x: number, y: number, n: number, color: string) {
      emitBurst(x, y, n, color);
    },

    smoke(x: number, y: number) {
      emitSmoke(x, y);
    },

    darkSmoke(x: number, y: number, count?: number) {
      emitDarkSmoke(x, y, count);
    },

    flame(x: number, y: number, count?: number) {
      emitFlame(x, y, count);
    },

    resolveCollisions() {
      // Game 创建的运行时实例均为 ShipImpl；只在物理求解边界提升为可修正位置的能力类型。
      resolveShipCollisions(this.ships as unknown as ShipMotionTarget[], getTerrainField());
    },

    updateProjectiles(dt: number) {
      const field = getTerrainField();
      updateWeaponProjectiles(dt, {
        projectiles: this.projectiles,
        targets: this.ports.length > 0 ? [...this.ships, ...this.ports] : this.ships,
        field,
        worldWidth: W,
        worldHeight: H,
        onHit: (projectile, target, x, y) => {
          // 弹药的 owner 就是发射舰船，用对象身份反查，避免再给弹药加一层索引
          const killer = this.ships.find((ship) => ship === projectile.owner) ?? null;
          const isShipTarget = this.ships.includes(target as Ship);
          // 只在目标尚存活时记录命中与伤害，避免沉船后的残余弹药或挡雷重复计分
          const wasAlive = target.hp > 0;
          if (wasAlive) {
            if (isShipTarget) {
              this.record.recordHit(killer, target as Ship, projectile.type, projectile.dmg);
            } else {
              this.record.recordPortHit(killer, (target as Port).team, projectile.dmg);
            }
          }
          target.takeDamage(projectile.dmg);
          if (wasAlive && target.hp <= 0) {
            if (isShipTarget) {
              // target 一定来自 this.ships；ProjectileTarget 只是更新器需要的最小接口
              this.record.recordKill(killer, target as Ship, projectile.type, projectile.shotDistance, this.time);
              this.record.sampleHp(this.ships, this.time, true);
            } else {
              this.record.recordPortKill(killer, (target as Port).team);
            }
          }
          if (projectile.kind === "cannon") {
            emitExplosion(x, y, 1);
          } else {
            const spec = getWeaponSpec(projectile.type);
            emitExplosion(x, y, 1.35);
            emitBurst(x, y, spec.impactParticles, spec.impactColor);
          }
        },
        // 主炮是曲射火力：远距离射击时，出膛后近处那段弹道已从友舰上方越过，
        // 不判定命中近处友舰；目标本身就在近处时炮弹来不及爬升，仍可误伤。
        // 鱼雷不考虑距离，碰到任何友舰都算误击。
        canHit: (projectile, target) => {
          const isPortTarget = !("shipClass" in target);
          if (projectile.kind === "torpedo") {
            // 港口血量在 70% 以上时才允许被鱼雷命中，70% 及以下仅能通过火炮攻击
            if (isPortTarget) return target.hp > (target as Port).maxHp * 0.7;
            return true;
          }
          if (projectile.shotDistance <= SHELL_ARC_CLEARANCE) return true;
          const owner = this.ships.find((ship) => ship === projectile.owner);
          if (!owner || owner.team !== (target as Ship | Port).team) return true;
          // 弹道起点是炮口，用与出膛点的距离判断是否已经爬升到安全高度
          const traveled = Math.hypot(projectile.x - projectile.arc.curve.x0, projectile.y - projectile.arc.curve.y0);
          return traveled >= SHELL_ARC_CLEARANCE;
        },
        onTerrainHit: (projectile, x, y) => {
          // 鱼雷撞上岛礁：爆炸消失，不穿过地形（炮弹不触发，曲射越过岛屿）
          if (projectile.kind === "cannon") {
            emitExplosion(x, y, 1);
          } else {
            const spec = getWeaponSpec(projectile.type);
            emitExplosion(x, y, 1.35);
            emitBurst(x, y, spec.impactParticles, spec.impactColor);
          }
        },
        onLanded: (_projectile, x, y) => {
          // 弹药落海：向斜上方溅起水花并受重力回落，而不是像陆地撞击那样向四周爆开
          const splash = clampToBounds({ x, y }, { width: W, height: H });
          emitSplash(splash.x, splash.y);
        },
      });
    },

    update(dt: number) {
      this.manualFireCD = Math.max(0, this.manualFireCD - dt);
      if (!this.over && startHoldTimer > 0) {
        startHoldTimer = Math.max(0, startHoldTimer - dt);
        return;
      }
      if (!this.over) {
        this.time += dt;
        for (const s of this.ships) s.update(dt);
        for (const port of this.ports) {
          port.update(dt, (readyPort) => {
            const area = readyPort.team === "red" ? red : blue;
            const spawnedShip = spawnPortTorpedoBoat(readyPort, area, this.ships, getTerrainField());
            this.ships.push(spawnedShip);
            this.record.registerShip(spawnedShip, this.time);
          });
        }
        this.resolveCollisions();

        // 限制区扩张：按绝对进度从初始边界插值，避免逐帧在已扩张的边界上叠加。
        // 第 12 秒到达双方并集后固定，只负责 clamp 舰船位置。
        if (!expandDone) {
          const progress = expandProgress(this.time);
          if (progress > 0) {
            // 舰船持有的是限制区引用（ship.bounds），边界扩大后实时生效，无需逐船回写
            red.setBoundsX(lerp(red.bounds.minX, unionMinX, progress), lerp(red.bounds.maxX, unionMaxX, progress));
            blue.setBoundsX(lerp(blue.bounds.minX, unionMinX, progress), lerp(blue.bounds.maxX, unionMaxX, progress));
            if (progress >= 1) expandDone = true;
          }
        }
      }

      this.updateProjectiles(dt);

      if (!this.over) {
        this.record.sampleHp(this.ships, this.time);
        const teams = new Set<"red" | "blue">(this.ships.filter((s) => s.hp > 0).map((s) => s.team));
        for (const port of this.ports) {
          if (port.hp > 0) teams.add(port.team);
        }
        if (teams.size > 1) {
          this.endTimer = null;
        } else if (this.endTimer === null) {
          this.endTimer = END_DELAY;
        } else {
          this.endTimer = Math.max(0, this.endTimer - dt);
          if (this.endTimer === 0) {
            this.over = true;
            this.winnerTeam = teams.size === 1 ? [...teams][0] : null;
            this.record.sampleHp(this.ships, this.time, true);
            this.record.finalize(this.time);
          }
        }
      }
    },

    draw() {
      renderGame(this);
    },
  };

  game.reset();
  gameInstance = game;
  return game;
}

export function resetGame() {
  if (gameInstance) {
    gameInstance.reset();
  }
  clearParticles();
}

/** 离开战斗界面时清空当前对局，避免 playground 等页面误用上一局的目标/弹药 */
export function clearGameInstance(): void {
  gameInstance = null;
}
