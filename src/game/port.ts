import { createShip } from "../ship/create-ship";
import type { Ship } from "../ship/ship";
import { getTerrainSpec } from "../terrain/spec";
import { toShipyardWorld } from "../terrain/shipyard-zone";
import type { TerrainField } from "../terrain/field";
import type { TerrainItem } from "../terrain/types";
import type { ProjectileTarget } from "../weapons";
import type { RestrictAreaImpl } from "./RestrictAreaImpl";
import { emitBurst, emitDarkSmoke, emitFlame } from "./fx";
import { H, W, clamp } from "./utils";

export const PORT_MAX_HP = 3000;
export const PORT_BUILD_INTERVAL = 45;

const SPAWN_CLEARANCE = 50;
const SPAWN_SHIP_CLEARANCE = 110;

export class Port implements ProjectileTarget {
  readonly id: string;
  readonly team: "red" | "blue";
  readonly item: TerrainItem;
  readonly x: number;
  readonly y: number;
  readonly vx = 0;
  readonly vy = 0;
  readonly len: number;
  readonly wid: number;
  readonly angle: number;
  readonly maxHp = PORT_MAX_HP;
  readonly buildInterval = PORT_BUILD_INTERVAL;

  hp = PORT_MAX_HP;
  buildTimer = 0;
  producedCount = 0;
  hitFlash = 0;
  private smokeTimer = 0;

  constructor(item: TerrainItem) {
    this.id = item.id;
    this.team = item.team ?? (item.x < W / 2 ? "red" : "blue");
    this.item = item;

    const spec = getTerrainSpec("shipyard");
    const scale = item.scale ?? 1;
    const center = toShipyardWorld(item, 0.45 * spec.radius * scale, 0);
    this.x = center.x;
    this.y = center.y;
    this.len = 0.9 * spec.radius * scale;
    this.wid = 1.2 * spec.radius * scale;
    this.angle = item.rotation ?? 0;
  }

  get alive(): boolean {
    return this.hp > 0;
  }

  get buildProgress(): number {
    if (!this.alive) return 0;
    return Math.min(1, Math.max(0, this.buildTimer / this.buildInterval));
  }

  takeDamage(dmg: number): void {
    if (this.hp <= 0) return;
    this.hp = Math.max(0, this.hp - dmg);
    this.hitFlash = 1;
    if (this.hp <= 0) {
      emitBurst(this.x, this.y, 90, "#ff8c42");
      emitBurst(this.x, this.y, 32, "#ffffff");
    }
  }

  update(dt: number, onProduce: (port: Port) => void): void {
    this.hitFlash = Math.max(0, this.hitFlash - dt * 4);
    if (!this.alive) return;
    if (this.hp < this.maxHp) {
      this.smokeTimer -= dt;
      if (this.smokeTimer <= 0) {
        const hpRatio = this.hp / this.maxHp;
        const damageRatio = 1 - hpRatio;
        const spread = 12 + damageRatio * Math.max(this.len, this.wid) * 0.55;
        const count = Math.max(1, Math.round(1 + damageRatio * 5));
        const sx = this.x + (Math.random() - 0.5) * spread;
        const sy = this.y + (Math.random() - 0.5) * spread;
        emitDarkSmoke(sx, sy, count);
        if (hpRatio < 0.2) {
          const fx = this.x + (Math.random() - 0.5) * spread * 0.85;
          const fy = this.y + (Math.random() - 0.5) * spread * 0.85;
          emitFlame(fx, fy, 2);
        }
        this.smokeTimer = Math.max(0.08, 0.45 - damageRatio * 0.37);
      }
    }
    this.buildTimer += dt;
    while (this.buildTimer >= this.buildInterval) {
      this.buildTimer -= this.buildInterval;
      this.producedCount += 1;
      onProduce(this);
    }
  }
}

export function createPortsFromTerrain(items: readonly TerrainItem[]): Port[] {
  return items.filter((item) => item.kind === "shipyard").map((item) => new Port(item));
}

function isSpotAvailable(x: number, y: number, area: RestrictAreaImpl, ships: readonly Ship[], field: TerrainField | null): boolean {
  if (x < 60 || x > W - 60 || y < 60 || y > H - 60) return false;
  if (area.enabled && !area.contains(x, y)) return false;
  if (field?.isBlockedCircle(x, y, SPAWN_CLEARANCE)) return false;
  for (const ship of ships) {
    if (!ship.alive) continue;
    if (Math.hypot(x - ship.x, y - ship.y) < SPAWN_SHIP_CLEARANCE) return false;
  }
  return true;
}

export function spawnPortTorpedoBoat(port: Port, area: RestrictAreaImpl, ships: readonly Ship[], field: TerrainField | null): Ship {
  const spec = getTerrainSpec("shipyard");
  const scale = port.item.scale ?? 1;
  const dock = toShipyardWorld(port.item, 1.65 * spec.radius * scale, 0);

  let spawnX = clamp(dock.x, 80, W - 80);
  let spawnY = clamp(dock.y, 80, H - 80);

  if (!isSpotAvailable(spawnX, spawnY, area, ships, field)) {
    let found = false;
    for (const radius of [60, 120, 180, 240, 300]) {
      const samples = Math.max(8, Math.round((2 * Math.PI * radius) / 50));
      for (let i = 0; i < samples; i++) {
        const angle = (i / samples) * Math.PI * 2;
        const cx = dock.x + Math.cos(angle) * radius;
        const cy = dock.y + Math.sin(angle) * radius;
        if (isSpotAvailable(cx, cy, area, ships, field)) {
          spawnX = cx;
          spawnY = cy;
          found = true;
          break;
        }
      }
      if (found) break;
    }
    if (!found) {
      const fallback = area.pickFreeSpot();
      if (fallback) {
        spawnX = fallback.x;
        spawnY = fallback.y;
      }
    }
  }

  const prefix = port.team === "red" ? "红港" : "蓝港";
  const ship = createShip({
    shipClass: "torpedoBoat",
    team: port.team,
    name: `${prefix}-${port.producedCount}`,
    x: spawnX,
    y: spawnY,
    dir: port.team === "red" ? 1 : -1,
  });
  area.attach(ship);
  return ship;
}
