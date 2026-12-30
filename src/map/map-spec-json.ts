// 地图纯数据规格（MapSpec）的 JSON 校验、序列化与反序列化工具。
// 支持绝对归一化坐标（u/v）与岸线极坐标吸附（attachTo + coastAngleDeg），并在加载阶段拦截非法边界或船厂错位。
import { WORLD_H, WORLD_W } from "../game/world";
import type { TerrainPlacement } from "../terrain/layout";
import { validateTerrainLayout } from "../terrain/shipyard-check";
import { isTerrainStyleId } from "../terrain/style-registry";
import type { TerrainKind } from "../terrain/types";
import { GameMap, hydrateZonesWithTerrainShipyards } from "./GameMap";
import { validateMapZone } from "./RestrictArea";
import { MAP_SPEC_SCHEMA_VERSION, MIN_ZONE_COUNT, type MapSpec, type MapTeam, type MapValidateResult, type MapZone } from "./types";

const VALID_TERRAIN_KINDS = new Set<TerrainKind>(["island", "reef", "shipyard"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isValidPoint(value: unknown): value is { x: number; y: number } {
  return isRecord(value) && isFiniteNumber(value.x) && isFiniteNumber(value.y);
}

function validateIslandLobesRaw(lobes: unknown, itemIndex: number, errors: string[]): boolean {
  if (!Array.isArray(lobes) || lobes.length === 0 || lobes.length > 3) {
    errors.push(`[MapSpec] terrain[${itemIndex}].lobes 必须是长度 1~3 的控制点数组`);
    return false;
  }
  let ok = true;
  for (let j = 0; j < lobes.length; j++) {
    const l = lobes[j];
    const invalid =
      !isRecord(l) ||
      !isFiniteNumber(l.x) ||
      !isFiniteNumber(l.y) ||
      !isFiniteNumber(l.r) ||
      !isFiniteNumber(l.peakHeight) ||
      Math.abs(l.x) > 2.5 ||
      Math.abs(l.y) > 2.5 ||
      l.r <= 0.15 ||
      l.r > 2.0 ||
      l.peakHeight < 0.2 ||
      l.peakHeight > 2.2;
    if (invalid) {
      errors.push(`[MapSpec] terrain[${itemIndex}].lobes[${j}] 控制点参数超出有效范围`);
      ok = false;
    }
  }
  return ok;
}

function validateTerrainRaw(terrain: unknown, mapId: string, defaultSeed: number, errors: string[]): boolean {
  if (!Array.isArray(terrain)) {
    errors.push("[MapSpec] terrain 必须是数组");
    return false;
  }
  let structOk = true;
  const islandIds = new Set<string>();

  for (let i = 0; i < terrain.length; i++) {
    const item = terrain[i];
    if (!isRecord(item)) {
      errors.push(`[MapSpec] terrain[${i}] 必须是对象`);
      structOk = false;
      continue;
    }
    if (typeof item.kind !== "string" || !VALID_TERRAIN_KINDS.has(item.kind as TerrainKind)) {
      errors.push(`[MapSpec] terrain[${i}].kind "${String(item.kind)}" 非法`);
      structOk = false;
      continue;
    }
    if (item.kind === "island" && item.attachTo === undefined) {
      const explicitId = typeof item.id === "string" && item.id.length > 0 ? item.id : `island_${i}`;
      islandIds.add(explicitId);
      islandIds.add(`island_${i}`);
    }
  }

  for (let i = 0; i < terrain.length; i++) {
    const item = terrain[i];
    if (!isRecord(item)) continue;
    if (item.attachTo !== undefined) {
      if (typeof item.attachTo !== "string" || !islandIds.has(item.attachTo)) {
        errors.push(`[MapSpec] terrain[${i}].attachTo "${String(item.attachTo)}" 未找到对应宿主岛屿`);
        structOk = false;
      }
      if (item.coastAngleDeg !== undefined && !isFiniteNumber(item.coastAngleDeg)) {
        errors.push(`[MapSpec] terrain[${i}].coastAngleDeg 必须是有限角度值`);
        structOk = false;
      }
    } else if (!isFiniteNumber(item.u) || item.u < 0 || item.u > 1 || !isFiniteNumber(item.v) || item.v < 0 || item.v > 1) {
      errors.push(`[MapSpec] terrain[${i}] 归一化坐标 u/v 必须在 [0, 1] 内`);
      structOk = false;
    }

    if (item.lobes !== undefined && !validateIslandLobesRaw(item.lobes, i, errors)) {
      structOk = false;
    }
  }

  if (structOk) {
    const check = validateTerrainLayout(terrain as MapSpec["terrain"], WORLD_W, WORLD_H, {}, defaultSeed);
    for (const err of check.errors) {
      errors.push(`[MapSpec] "${mapId}" ${err}`);
    }
  }
  return structOk;
}

function validateZonesRaw(zones: unknown, terrain: readonly TerrainPlacement[] | null, defaultSeed: number, mapId: string, errors: string[]): void {
  if (!Array.isArray(zones)) {
    errors.push("[MapSpec] zones 必须是数组");
    return;
  }
  if (zones.length < MIN_ZONE_COUNT) {
    errors.push(`[MapSpec] "${mapId}" 限制区数量 ${zones.length} < 最少 ${MIN_ZONE_COUNT} 个`);
  }
  const ids = new Set<string>();
  const teams = new Map<MapTeam, number>();
  const structurallyValidZones: MapZone[] = [];

  for (let i = 0; i < zones.length; i++) {
    const z = zones[i];
    if (!isRecord(z)) {
      errors.push(`[MapSpec] zones[${i}] 必须是对象`);
      continue;
    }
    if (typeof z.id !== "string" || z.id.length === 0) {
      errors.push(`[MapSpec] zones[${i}].id 必须是非空字符串`);
      continue;
    }
    if (z.team !== "red" && z.team !== "blue") {
      errors.push(`[MapSpec] zones[${i}].team "${String(z.team)}" 非法`);
      continue;
    }
    if (
      !isRecord(z.bounds) ||
      !isFiniteNumber(z.bounds.minX) ||
      !isFiniteNumber(z.bounds.maxX) ||
      !isFiniteNumber(z.bounds.minY) ||
      !isFiniteNumber(z.bounds.maxY)
    ) {
      errors.push(`[MapSpec] zones[${i}].bounds 缺少有限数值边界`);
      continue;
    }
    if (!isValidPoint(z.spawn)) {
      errors.push(`[MapSpec] zones[${i}].spawn 必须是 { x, y } 坐标`);
      continue;
    }
    if (z.shipyard !== undefined && !isValidPoint(z.shipyard)) {
      errors.push(`[MapSpec] zones[${i}].shipyard 必须是 { x, y } 坐标`);
      continue;
    }

    if (ids.has(z.id)) errors.push(`[MapSpec] "${mapId}" 限制区 id "${z.id}" 重复`);
    ids.add(z.id);
    teams.set(z.team, (teams.get(z.team) ?? 0) + 1);
    structurallyValidZones.push(z as unknown as MapZone);
  }

  const hydrated = terrain ? hydrateZonesWithTerrainShipyards(structurallyValidZones, terrain, defaultSeed) : structurallyValidZones;
  for (const zone of hydrated) {
    for (const err of validateMapZone(zone)) {
      errors.push(`[MapSpec] "${mapId}" ${err}`);
    }
  }

  for (const team of ["red", "blue"] as const) {
    const count = teams.get(team) ?? 0;
    if (count !== 1) errors.push(`[MapSpec] "${mapId}" ${team} 方限制区数量为 ${count}，应为 1`);
  }
}

/** 校验任意未知数据是否为合法的 MapSpec（同时检查 JSON 结构与船厂贴岸几何约束） */
export function validateMapSpec(raw: unknown): MapValidateResult {
  const errors: string[] = [];
  if (!isRecord(raw)) {
    return { ok: false, errors: ["[MapSpec] 顶层数据必须是 JSON 对象"] };
  }
  if (raw.schemaVersion !== MAP_SPEC_SCHEMA_VERSION) {
    errors.push(`[MapSpec] 不支持的 schemaVersion: ${String(raw.schemaVersion)}（期望 ${MAP_SPEC_SCHEMA_VERSION}）`);
  }
  const mapId = typeof raw.id === "string" && raw.id.trim().length > 0 ? raw.id : "<unknown>";
  if (mapId === "<unknown>") {
    errors.push("[MapSpec] id 必须是非空字符串");
  }
  if (typeof raw.nameKey !== "string" || raw.nameKey.trim().length === 0) {
    errors.push("[MapSpec] nameKey 必须是非空字符串");
  }
  if (typeof raw.descriptionKey !== "string" || raw.descriptionKey.trim().length === 0) {
    errors.push("[MapSpec] descriptionKey 必须是非空字符串");
  }
  if (typeof raw.styleId !== "string" || !isTerrainStyleId(raw.styleId)) {
    errors.push(`[MapSpec] styleId "${String(raw.styleId)}" 非法`);
  }
  const defaultSeed = isFiniteNumber(raw.defaultSeed) ? raw.defaultSeed : 1;
  if (!isFiniteNumber(raw.defaultSeed)) {
    errors.push("[MapSpec] defaultSeed 必须是有限数字");
  }

  const terrainStructOk = validateTerrainRaw(raw.terrain, mapId, defaultSeed, errors);
  validateZonesRaw(raw.zones, terrainStructOk ? (raw.terrain as MapSpec["terrain"]) : null, defaultSeed, mapId, errors);

  return { ok: errors.length === 0, errors };
}

/** 将 MapSpec 或 GameMap 实例序列化为纯 JSON 字符串 */
export function serializeMapSpec(specOrMap: MapSpec | GameMap): string {
  const spec = specOrMap instanceof GameMap ? specOrMap.toSpec() : { ...specOrMap, schemaVersion: MAP_SPEC_SCHEMA_VERSION };
  return JSON.stringify(spec, null, 2);
}

/** 从 JSON 字符串解析并校验 MapSpec */
export function parseMapSpec(json: string): MapSpec {
  const raw: unknown = JSON.parse(json);
  const check = validateMapSpec(raw);
  if (!check.ok) {
    throw new Error(`海图 JSON 校验失败:\n${check.errors.join("\n")}`);
  }
  return raw as MapSpec;
}

/** 从 JSON 字符串直接解析并构造已校验的 GameMap 实例 */
export function parseGameMap(json: string): GameMap {
  return GameMap.fromSpec(parseMapSpec(json));
}
