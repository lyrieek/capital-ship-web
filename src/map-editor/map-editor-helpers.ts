// 海图局智能编辑辅助（纯数据逻辑，零 Babylon/React 依赖）：
// - 智能找空位新增岛屿/礁石、自动搜寻合法贴岸角新增船厂；
// - 安全删除宿主岛屿时同步处理依赖该岛的 attachTo 船厂；
// - 一键修复船厂岸线错位与限制区/出生点越界问题。
import { WORLD_H, WORLD_W } from "../game/world";
import { validateMapSpec, type MapSpec, type MapZone } from "../map";
import { hydrateZonesWithTerrainShipyards } from "../map/GameMap";
import { createTerrainItems, type TerrainPlacement } from "../terrain/layout";
import { checkShipyardPlacement } from "../terrain/shipyard-check";
import type { TerrainKind } from "../terrain/types";

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function normalizeAngleDeg(deg: number): number {
  let a = ((((deg + 180) % 360) + 360) % 360) - 180;
  if (a === -180) a = 180;
  return Math.round(a);
}

/** 列出当前地形中所有可作为船厂宿主的自由岛屿 id */
export function listHostIslandIds(terrain: readonly TerrainPlacement[]): string[] {
  const ids: string[] = [];
  for (let i = 0; i < terrain.length; i++) {
    const item = terrain[i];
    if (item.kind === "island" && item.attachTo === undefined) {
      ids.push(item.id && item.id.length > 0 ? item.id : `island_${i}`);
    }
  }
  return ids;
}

/** 按 coastline.ts 规则返回岛屿种子对应的骨架控制点数（1 / 2 / 3） */
export function getIslandSkeletonPoints(seed: number): 1 | 2 | 3 {
  const d = Math.abs(Math.floor(seed)) % 10;
  if (d === 0 || d === 5) return 1;
  if (d === 1 || d === 3 || d === 6 || d === 8) return 2;
  return 3;
}

const DIGITS_BY_SKELETON: Record<1 | 2 | 3, readonly number[]> = {
  1: [0, 5],
  2: [1, 3, 6, 8],
  3: [2, 4, 7, 9],
};

function normalizeSeed99(seed: number): number {
  const floored = Math.abs(Math.floor(seed));
  return clamp(floored, 0, 99);
}

/** 切换岛屿骨架点数（1 / 2 / 3 点），尽量保留原种子的十位区间以保持风格连贯 */
export function setIslandSkeletonPoints(currentSeed: number, points: 1 | 2 | 3): number {
  const normalized = normalizeSeed99(currentSeed);
  const tens = Math.floor(normalized / 10) * 10;
  const digits = DIGITS_BY_SKELETON[points];
  if (getIslandSkeletonPoints(normalized) === points) return normalized;
  return Math.min(99, tens + digits[0]);
}

/** 保持当前 1/2/3 点骨架类型不变，切换到另一组同类型随机形态种子（0..99） */
export function nextSeedWithSameSkeleton(currentSeed: number): number {
  const normalized = normalizeSeed99(currentSeed);
  const points = getIslandSkeletonPoints(normalized);
  const digits = DIGITS_BY_SKELETON[points];
  const curDigit = normalized % 10;
  const digitIdx = digits.indexOf(curDigit);
  if (digitIdx !== -1 && digitIdx + 1 < digits.length) {
    return Math.floor(normalized / 10) * 10 + digits[digitIdx + 1];
  }
  const nextTens = ((Math.floor(normalized / 10) + 1) % 10) * 10;
  return nextTens + digits[0];
}

function nextUniqueId(terrain: readonly TerrainPlacement[], prefix: string): string {
  const used = new Set(terrain.map((t, i) => t.id ?? `${t.kind}_${i}`));
  for (let n = 1; n <= 999; n++) {
    const candidate = `${prefix}_${n}`;
    if (!used.has(candidate)) return candidate;
  }
  return `${prefix}_${Date.now().toString(36)}`;
}

/** 在给定宿主岛上围绕初始角双向扫描，寻找最近的合法船厂贴岸角 */
export function findValidCoastAngleForIsland(
  terrain: readonly TerrainPlacement[],
  shipyardIndex: number,
  islandId: string,
  preferredDeg: number,
  defaultSeed: number,
): number | null {
  const baseDeg = normalizeAngleDeg(preferredDeg);
  const tryAngle = (deg: number): boolean => {
    const nextTerrain = terrain.map((item, idx) =>
      idx === shipyardIndex ? { ...item, attachTo: islandId, coastAngleDeg: deg, u: undefined, v: undefined, rotation: undefined } : item,
    );
    try {
      const items = createTerrainItems(WORLD_W, WORLD_H, nextTerrain, defaultSeed);
      const sy = items[shipyardIndex];
      if (!sy || sy.kind !== "shipyard") return false;
      return checkShipyardPlacement(sy, items).ok;
    } catch {
      return false;
    }
  };

  if (tryAngle(baseDeg)) return baseDeg;
  for (let delta = 5; delta <= 180; delta += 5) {
    const plus = normalizeAngleDeg(baseDeg + delta);
    if (tryAngle(plus)) return plus;
    const minus = normalizeAngleDeg(baseDeg - delta);
    if (tryAngle(minus)) return minus;
  }
  return null;
}

/** 智能寻找合理空位生成一个新地物摆位（岛屿 / 礁石 / 贴岸船厂） */
export function findSmartTerrainPlacement(spec: MapSpec, kind: TerrainKind): TerrainPlacement {
  if (kind === "shipyard") {
    const hostIds = listHostIslandIds(spec.terrain);
    const attachedHosts = new Set(spec.terrain.filter((t) => t.kind === "shipyard" && t.attachTo).map((t) => t.attachTo as string));
    const orderedHosts = [...hostIds.filter((id) => !attachedHosts.has(id)), ...hostIds.filter((id) => attachedHosts.has(id))];
    const existingShipyards = spec.terrain.filter((t) => t.kind === "shipyard");
    const hasRed = existingShipyards.some((s) => s.team === "red");
    const hasBlue = existingShipyards.some((s) => s.team === "blue");
    let team: "red" | "blue" = existingShipyards.length % 2 === 0 ? "red" : "blue";
    if (!hasRed) team = "red";
    else if (!hasBlue) team = "blue";

    for (const hostId of orderedHosts) {
      const preferred = team === "red" ? 15 : -165;
      const draft: TerrainPlacement = {
        id: nextUniqueId(spec.terrain, "shipyard"),
        kind: "shipyard",
        attachTo: hostId,
        coastAngleDeg: preferred,
        team,
      };
      const nextTerrain = [...spec.terrain, draft];
      const validAngle = findValidCoastAngleForIsland(nextTerrain, nextTerrain.length - 1, hostId, preferred, spec.defaultSeed);
      if (validAngle !== null) {
        return { ...draft, coastAngleDeg: validAngle };
      }
    }
    return {
      id: nextUniqueId(spec.terrain, "shipyard"),
      kind: "shipyard",
      u: team === "red" ? 0.25 : 0.75,
      v: 0.5,
      rotation: team === "red" ? 0 : Math.PI,
      team,
    };
  }

  // 岛屿与礁石：在候选网格中挑选离现有地物最远的空位
  const existingCoords = spec.terrain
    .filter((t) => typeof t.u === "number" && typeof t.v === "number")
    .map((t) => ({ u: t.u as number, v: t.v as number }));

  let bestU = 0.5;
  let bestV = 0.5;
  let bestMinDist = -1;
  const cols = kind === "island" ? 7 : 9;
  const rows = kind === "island" ? 5 : 7;

  for (let r = 0; r < rows; r++) {
    const v = 0.16 + (0.68 * r) / Math.max(1, rows - 1);
    for (let c = 0; c < cols; c++) {
      const u = 0.14 + (0.72 * c) / Math.max(1, cols - 1);
      let minDist = Number.POSITIVE_INFINITY;
      for (const ex of existingCoords) {
        const d = Math.hypot((u - ex.u) * 1.6, v - ex.v);
        if (d < minDist) minDist = d;
      }
      if (minDist > bestMinDist) {
        bestMinDist = minDist;
        bestU = u;
        bestV = v;
      }
    }
  }

  const roundedU = Math.round(bestU * 100) / 100;
  const roundedV = Math.round(bestV * 100) / 100;
  if (kind === "island") {
    return {
      id: nextUniqueId(spec.terrain, "island"),
      kind: "island",
      u: roundedU,
      v: roundedV,
      scale: 1.25,
      seed: (spec.terrain.length * 7 + spec.defaultSeed) % 100,
    };
  }
  return {
    id: nextUniqueId(spec.terrain, "reef"),
    kind: "reef",
    u: roundedU,
    v: roundedV,
    scale: 1,
  };
}

/** 安全移除指定下标的地物；若移除的是宿主岛屿，则自动移除挂载在其上的 attachTo 设施 */
export function removeTerrainAt(spec: MapSpec, index: number): MapSpec {
  const target = spec.terrain[index];
  if (!target) return spec;
  const targetId = target.id && target.id.length > 0 ? target.id : `${target.kind}_${index}`;
  const fallbackId = `${target.kind}_${index}`;
  const nextTerrain = spec.terrain.filter((item, idx) => {
    if (idx === index) return false;
    if (target.kind === "island" && (item.attachTo === targetId || item.attachTo === fallbackId)) {
      return false;
    }
    return true;
  });
  return { ...spec, terrain: nextTerrain };
}

function fixZoneBoundsAndSpawn(zone: MapZone, shipyard?: { x: number; y: number }): MapZone {
  let minX = clamp(Math.round(zone.bounds.minX), 0, WORLD_W - 240);
  let maxX = clamp(Math.round(zone.bounds.maxX), minX + 240, WORLD_W);
  let minY = clamp(Math.round(zone.bounds.minY), 0, WORLD_H - 240);
  let maxY = clamp(Math.round(zone.bounds.maxY), minY + 240, WORLD_H);

  // 若本阵营存在船厂，自动扩张限制区边界以包含船厂（留 60px 余量）
  if (shipyard) {
    minX = clamp(Math.min(minX, Math.floor(shipyard.x - 60)), 0, WORLD_W - 240);
    maxX = clamp(Math.max(maxX, Math.ceil(shipyard.x + 60)), minX + 240, WORLD_W);
    minY = clamp(Math.min(minY, Math.floor(shipyard.y - 60)), 0, WORLD_H - 240);
    maxY = clamp(Math.max(maxY, Math.ceil(shipyard.y + 60)), minY + 240, WORLD_H);
  }

  const isShipyardSpawn = zone.spawn.x === 0 && zone.spawn.y === 0;
  let spawn = zone.spawn;
  if (isShipyardSpawn && !shipyard) {
    spawn = { x: Math.round((minX + maxX) * 0.5), y: Math.round((minY + maxY) * 0.5) };
  } else if (!isShipyardSpawn) {
    spawn = {
      x: clamp(Math.round(zone.spawn.x), minX + 20, maxX - 20),
      y: clamp(Math.round(zone.spawn.y), minY + 20, maxY - 20),
    };
  }

  return {
    ...zone,
    bounds: { minX, maxX, minY, maxY },
    spawn,
  };
}

/** 一键自动修复海图校验冲突（船厂贴岸角修正 + 限制区包含船厂/边界与出生点裁剪） */
export function autoFixMapIssues(spec: MapSpec): { fixed: boolean; spec: MapSpec } {
  if (validateMapSpec(spec).ok) return { fixed: false, spec };

  const hostIds = listHostIslandIds(spec.terrain);
  const nextTerrain = spec.terrain.map((item) => ({ ...item }));

  for (let i = 0; i < nextTerrain.length; i++) {
    const item = nextTerrain[i];
    if (item.kind !== "shipyard") continue;
    const hostId = item.attachTo && hostIds.includes(item.attachTo) ? item.attachTo : hostIds[0];
    if (!hostId) continue;

    const preferred = item.coastAngleDeg ?? (item.team === "blue" ? -160 : 15);
    const validAngle = findValidCoastAngleForIsland(nextTerrain, i, hostId, preferred, spec.defaultSeed);
    if (validAngle !== null) {
      nextTerrain[i] = {
        ...item,
        attachTo: hostId,
        coastAngleDeg: validAngle,
        u: undefined,
        v: undefined,
        rotation: undefined,
      };
    }
  }

  const hydrated = hydrateZonesWithTerrainShipyards(spec.zones, nextTerrain, spec.defaultSeed, WORLD_W, WORLD_H);
  const nextZones = spec.zones.map((z, idx) => fixZoneBoundsAndSpawn(z, hydrated[idx]?.shipyard));
  const working: MapSpec = { ...spec, terrain: nextTerrain, zones: nextZones };
  const afterOk = validateMapSpec(working).ok;
  const changed = JSON.stringify(working) !== JSON.stringify(spec);
  return { fixed: changed && afterOk, spec: changed ? working : spec };
}

/** 以海图中心 (0.5, 0.5) 做 180° 中心对称镜像：将左半区岛礁与红方船厂/战区完整镜像到蓝方 */
export function mirrorRedToBlue(spec: MapSpec): MapSpec {
  const keptTerrain: TerrainPlacement[] = [];
  const hostIdMap = new Map<string, string>();
  const leftIslandsAndReefs: TerrainPlacement[] = [];
  const redShipyards: TerrainPlacement[] = [];

  for (let i = 0; i < spec.terrain.length; i++) {
    const item = spec.terrain[i];
    if (item.kind === "shipyard") {
      const isRed = item.team === "red" || (item.team === undefined && (item.u ?? 0) < 0.5);
      if (isRed) {
        keptTerrain.push({ ...item, team: "red" });
        redShipyards.push(item);
      }
      continue;
    }

    const u = item.u ?? 0.5;
    if (u <= 0.52) {
      const id = item.id && item.id.length > 0 ? item.id : `${item.kind}_${i}`;
      const copy: TerrainPlacement = { ...item, id };
      keptTerrain.push(copy);
      // 紧贴中心的单点地物不重复镜像
      if (u < 0.48) {
        leftIslandsAndReefs.push(copy);
        if (item.kind === "island") {
          hostIdMap.set(id, `${id}_mirror`);
        }
      }
    }
  }

  for (const item of leftIslandsAndReefs) {
    const mirrorId = item.kind === "island" ? (hostIdMap.get(item.id as string) ?? `${item.id}_mirror`) : `${item.id}_mirror`;
    const u = Math.round((1 - (item.u ?? 0.5)) * 100) / 100;
    const v = Math.round((1 - (item.v ?? 0.5)) * 100) / 100;
    const rot = item.rotation === undefined ? undefined : item.rotation + Math.PI;
    keptTerrain.push({
      ...item,
      id: mirrorId,
      u: clamp(u, 0.05, 0.95),
      v: clamp(v, 0.05, 0.95),
      ...(rot === undefined ? {} : { rotation: rot }),
    });
  }

  for (let i = 0; i < redShipyards.length; i++) {
    const sy = redShipyards[i];
    const mirrorId = `${sy.id ?? `shipyard_${i}`}_blue`;
    if (sy.attachTo && hostIdMap.has(sy.attachTo)) {
      const mirrorHost = hostIdMap.get(sy.attachTo) as string;
      const mirrorAngle = normalizeAngleDeg((sy.coastAngleDeg ?? 0) + 180);
      const draftSy: TerrainPlacement = {
        ...sy,
        id: mirrorId,
        attachTo: mirrorHost,
        coastAngleDeg: mirrorAngle,
        team: "blue",
      };
      const idx = keptTerrain.length;
      keptTerrain.push(draftSy);
      const valid = findValidCoastAngleForIsland(keptTerrain, idx, mirrorHost, mirrorAngle, spec.defaultSeed);
      if (valid !== null) {
        keptTerrain[idx] = { ...draftSy, coastAngleDeg: valid };
      }
    } else if (typeof sy.u === "number" && typeof sy.v === "number") {
      keptTerrain.push({
        ...sy,
        id: mirrorId,
        u: clamp(Math.round((1 - sy.u) * 100) / 100, 0.05, 0.95),
        v: clamp(Math.round((1 - sy.v) * 100) / 100, 0.05, 0.95),
        rotation: (sy.rotation ?? 0) + Math.PI,
        team: "blue",
      });
    }
  }

  const redZone = spec.zones.find((z) => z.team === "red");
  const nextZones = spec.zones.map((z) => {
    if (z.team !== "blue" || !redZone) return z;
    const isShipyardSpawn = redZone.spawn.x === 0 && redZone.spawn.y === 0;
    return {
      ...z,
      bounds: {
        minX: clamp(Math.round(WORLD_W - redZone.bounds.maxX), 0, WORLD_W - 240),
        maxX: clamp(Math.round(WORLD_W - redZone.bounds.minX), 240, WORLD_W),
        minY: clamp(Math.round(WORLD_H - redZone.bounds.maxY), 0, WORLD_H - 240),
        maxY: clamp(Math.round(WORLD_H - redZone.bounds.minY), 240, WORLD_H),
      },
      spawn: isShipyardSpawn
        ? { x: 0, y: 0 }
        : {
            x: clamp(Math.round(WORLD_W - redZone.spawn.x), 20, WORLD_W - 20),
            y: clamp(Math.round(WORLD_H - redZone.spawn.y), 20, WORLD_H - 20),
          },
    };
  });

  const mirrored: MapSpec = { ...spec, terrain: keptTerrain, zones: nextZones };
  const autoFixed = autoFixMapIssues(mirrored);
  return autoFixed.fixed ? autoFixed.spec : mirrored;
}
