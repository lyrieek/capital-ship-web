import type { Ship } from "./ship";
import { getGameInstance } from "../game/Game";
import { getTerrainField, getTerrainSpec, isInShipyardZone } from "../terrain";

// 舰船摧毁后的火焰持续比例（下沉总时长的前 80%）与黑烟间隔（按游戏时间秒计算）
const SINK_FLAME_RATIO = 0.8;
const SINK_SMOKE_INTERVAL = 0.1;

// 己方船坞停靠补给：每秒回血量与鱼雷额外装填加速（秒/秒）
const DOCK_REPAIR_RATE = 15;
const DOCK_TORPEDO_BOOST = 0.5;

/** 衰减受击闪白与后坐力视觉效果 */
export function decayShipFeedback(ship: Ship, dt: number): void {
  ship.hitFlash = Math.max(0, ship.hitFlash - dt * 4);
  ship.recoil = Math.max(0, ship.recoil - dt * 6);
  for (let i = 0; i < ship.turretRecoil.length; i++) {
    ship.turretRecoil[i] = Math.max(0, ship.turretRecoil[i] - dt * 6);
  }
}

/** 受损航行时按血量比例周期性冒烟 */
export function emitDamageSmoke(ship: Ship, dt: number): void {
  if (ship.hp >= ship.maxHp) return;
  ship.smokeTimer -= dt;
  if (ship.smokeTimer > 0) return;

  getGameInstance()?.smoke(ship.x, ship.y);
  const ratio = ship.hp / ship.maxHp;
  ship.smokeTimer = ratio < 0.3 ? 0.22 : ratio < 0.6 ? 0.4 : 0.75;
}

/** 下沉过程中持续沿舰体冒黑烟，前 80% 时长伴随火焰 */
export function emitSinkingEffects(ship: Ship, sinkTime: number, sinkDuration: number, dt: number): void {
  ship.smokeTimer -= dt;
  if (ship.smokeTimer > 0) return;

  const game = getGameInstance();
  if (game) {
    const along = (Math.random() - 0.5) * ship.len * 0.65;
    const sx = ship.x + Math.cos(ship.angle) * along;
    const sy = ship.y + Math.sin(ship.angle) * along;
    game.darkSmoke(sx, sy, 4);
    if (sinkTime <= sinkDuration * SINK_FLAME_RATIO) {
      const flameAlong = (Math.random() - 0.5) * ship.len * 0.5;
      const fx = ship.x + Math.cos(ship.angle) * flameAlong;
      const fy = ship.y + Math.sin(ship.angle) * flameAlong;
      game.flame(fx, fy, 2);
    }
  }
  ship.smokeTimer = SINK_SMOKE_INTERVAL;
}

/** 停靠己方存活船坞时缓慢回血并加快鱼雷装填 */
export function updateDockSupport(ship: Ship, dt: number): void {
  const game = getGameInstance();
  const field = getTerrainField();
  if (!game || !field || game.ports.length === 0) return;

  if (!field.checkShipyard(ship.x, ship.y).docked) return;
  const shipyardRadius = getTerrainSpec("shipyard").radius;
  for (const port of game.ports) {
    if (!port.alive || port.team !== ship.team) continue;
    if (!isInShipyardZone(port.item, shipyardRadius, ship.x, ship.y)) continue;
    if (ship.hp < ship.maxHp) {
      ship.hp = Math.min(ship.maxHp, ship.hp + DOCK_REPAIR_RATE * dt);
    }
    if (ship.torpCD > 0) {
      ship.torpCD = Math.max(0, ship.torpCD - dt * DOCK_TORPEDO_BOOST);
    }
    return;
  }
}
