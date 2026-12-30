// 海图局：自定义海图持久化（localStorage）、地图注册表联动，以及海图战术统计指标估算。
// 纯数据模块，不依赖 Babylon 或 React，方便后续直接替换为后端 DB API。
import { WORLD_H, WORLD_W } from "../game/world";
import {
  MAP_SPEC_SCHEMA_VERSION,
  getMap,
  hasMap,
  isBuiltinMap,
  parseMapSpec,
  registerMap,
  resolveZoneSpawn,
  serializeMapSpec,
  unregisterMap,
  validateMapSpec,
  type MapSpec,
} from "../map";
import { hydrateZonesWithTerrainShipyards } from "../map/GameMap";
import { createTerrainItems } from "../terrain/layout";
import { getTerrainSpec } from "../terrain/spec";

const STORAGE_KEY = "capital-ship-web:custom-maps:v1";

/** 海图综合统计与战术估算指标（供底部状态条与选图卡片展示） */
export interface MapDesignMetrics {
  /** 岛屿数量 */
  islandCount: number;
  /** 礁石数量 */
  reefCount: number;
  /** 船厂数量 */
  shipyardCount: number;
  /** 限制区数量 */
  zoneCount: number;
  /** 岛礁近似陆域覆盖率（%，0~100，保留 1 位小数） */
  landCoveragePct: number;
  /** 开阔水域估算占比（%，0~100，保留 1 位小数） */
  openWaterPct: number;
  /** 红蓝双方出生点欧氏距离（世界像素，取整；缺失时为 0） */
  spawnDistance: number;
  /** 序列化后 JSON 字节数 */
  jsonBytes: number;
}

const METRICS_CACHE = new WeakMap<object, MapDesignMetrics>();

/** 估算海图的地物数量、水域开阔度、红蓝出生距与 JSON 体积（按 spec 引用弱缓存，支持延迟计算 jsonBytes） */
export function estimateMapMetrics(spec: MapSpec, includeBytes = true): MapDesignMetrics {
  const cached = METRICS_CACHE.get(spec);
  if (cached) {
    if (!includeBytes || cached.jsonBytes > 0) return cached;
    const withBytes: MapDesignMetrics = { ...cached, jsonBytes: serializeMapSpec(spec).length };
    METRICS_CACHE.set(spec, withBytes);
    return withBytes;
  }

  let islandCount = 0;
  let reefCount = 0;
  let shipyardCount = 0;
  let obstacleArea = 0;

  for (const item of spec.terrain) {
    if (item.kind === "island") {
      islandCount++;
      const radius = getTerrainSpec("island").radius * (item.scale ?? 1);
      obstacleArea += Math.PI * radius * radius;
    } else if (item.kind === "reef") {
      reefCount++;
      const radius = getTerrainSpec("reef").radius * (item.scale ?? 1);
      obstacleArea += Math.PI * radius * radius;
    } else if (item.kind === "shipyard") {
      shipyardCount++;
    }
  }

  const worldArea = Math.max(1, WORLD_W * WORLD_H);
  const rawCoverage = Math.min(100, Math.max(0, (obstacleArea / worldArea) * 100));
  const landCoveragePct = Math.round(rawCoverage * 10) / 10;
  const openWaterPct = Math.round((100 - landCoveragePct) * 10) / 10;

  let spawnDistance = 0;
  try {
    // 校验地形能否正常展开后再解析红蓝出生点距离
    createTerrainItems(WORLD_W, WORLD_H, spec.terrain, spec.defaultSeed);
    const hydratedZones = hydrateZonesWithTerrainShipyards(spec.zones, spec.terrain, spec.defaultSeed, WORLD_W, WORLD_H);
    const redZone = hydratedZones.find((z) => z.team === "red");
    const blueZone = hydratedZones.find((z) => z.team === "blue");
    const redSpawn = redZone ? resolveZoneSpawn(redZone) : undefined;
    const blueSpawn = blueZone ? resolveZoneSpawn(blueZone) : undefined;
    if (redSpawn && blueSpawn) {
      spawnDistance = Math.round(Math.hypot(blueSpawn.x - redSpawn.x, blueSpawn.y - redSpawn.y));
    }
  } catch {
    spawnDistance = 0;
  }

  const jsonBytes = includeBytes ? serializeMapSpec(spec).length : 0;

  const result: MapDesignMetrics = {
    islandCount,
    reefCount,
    shipyardCount,
    zoneCount: spec.zones.length,
    landCoveragePct,
    openWaterPct,
    spawnDistance,
    jsonBytes,
  };
  METRICS_CACHE.set(spec, result);
  return result;
}

function getBrowserStorage(): Storage | null {
  if (globalThis.window === undefined) return null;
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function readStorageRaw(): MapSpec[] {
  const storage = getBrowserStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: MapSpec[] = [];
    for (const item of parsed) {
      if (!validateMapSpec(item).ok) continue;
      const spec = item as MapSpec;
      if (!isBuiltinMap(spec.id)) {
        valid.push({ ...spec, schemaVersion: MAP_SPEC_SCHEMA_VERSION });
      }
    }
    return valid;
  } catch {
    return [];
  }
}

function writeStorage(list: readonly MapSpec[]): void {
  const storage = getBrowserStorage();
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    // 忽略无痕模式或配额溢出
  }
}

let hydrated = false;

/** 将本地持久化保存的自定义海图同步注册进全局 mapManager（幂等） */
export function hydrateCustomMaps(): MapSpec[] {
  const list = readStorageRaw();
  for (const spec of list) {
    try {
      registerMap(spec);
    } catch {
      // 忽略个别失效的旧版自定义地图，避免阻断应用启动
    }
  }
  hydrated = true;
  return list;
}

/** 读取全部本地保存的自定义海图 */
export function listCustomMaps(): MapSpec[] {
  if (!hydrated) return hydrateCustomMaps();
  return readStorageRaw();
}

/** 保存自定义海图到本地并立即注册进全局 mapManager（不允许覆盖内置海图 id） */
export function saveCustomMap(spec: MapSpec): { ok: true; spec: MapSpec } | { ok: false; errors: string[] } {
  const normalized: MapSpec = {
    ...structuredClone(spec),
    schemaVersion: MAP_SPEC_SCHEMA_VERSION,
  };
  if (isBuiltinMap(normalized.id)) {
    return { ok: false, errors: [`不能直接覆盖内置海图 "${normalized.id}"，请先另存为自定义海图`] };
  }
  const check = validateMapSpec(normalized);
  if (!check.ok) {
    return { ok: false, errors: check.errors };
  }

  try {
    registerMap(normalized);
  } catch (err) {
    return { ok: false, errors: [err instanceof Error ? err.message : String(err)] };
  }

  const list = readStorageRaw().filter((item) => item.id !== normalized.id);
  list.push(normalized);
  writeStorage(list);
  return { ok: true, spec: normalized };
}

/** 删除自定义海图并从全局 mapManager 注销 */
export function deleteCustomMap(id: string): boolean {
  if (isBuiltinMap(id)) return false;
  const before = readStorageRaw();
  const after = before.filter((item) => item.id !== id);
  writeStorage(after);
  return unregisterMap(id) || after.length < before.length;
}

function extractBaseSlug(baseId: string): string {
  const stripped = baseId.replace(/^custom_/u, "");
  // 去掉已有的随机后缀（如 default_ab12 -> default），避免连续另存时出现 _ab12_cd34 叠加
  const match = /^(?<slug>.+)_[a-z0-9]{4,8}$/u.exec(stripped);
  return match?.groups?.slug ?? stripped;
}

function generateCustomMapId(baseId: string): string {
  const slug = extractBaseSlug(baseId) || "map";
  const storedIds = new Set(readStorageRaw().map((item) => item.id));
  for (let attempt = 0; attempt < 32; attempt++) {
    const suffix = attempt < 16 ? Math.random().toString(36).slice(2, 6) : Math.random().toString(36).slice(2, 10);
    const candidate = `custom_${slug}_${suffix}`;
    if (!hasMap(candidate) && !storedIds.has(candidate)) return candidate;
  }
  return `custom_${slug}_${Date.now().toString(36)}`;
}

/** 基于当前海图生成一份可编辑、可持久化入库的新自定义海图副本 */
export function createCustomMapFromBase(base: MapSpec, displayName: string, displayDescription?: string): MapSpec {
  const nextId = generateCustomMapId(base.id);
  const clone = structuredClone(base);
  const desc = displayDescription ?? clone.description;
  return {
    ...clone,
    schemaVersion: MAP_SPEC_SCHEMA_VERSION,
    id: nextId,
    nameKey: `map.custom.${nextId}.name`,
    descriptionKey: `map.custom.${nextId}.description`,
    name: displayName,
    ...(desc === undefined ? {} : { description: desc }),
  };
}

/** 校验并解析外部导入的海图 JSON（若与内置 id 冲突自动转为自定义海图 id） */
export function importMapJson(json: string): MapSpec {
  const parsed = parseMapSpec(json);
  if (!isBuiltinMap(parsed.id)) return parsed;
  const fallbackName = parsed.name ?? `${parsed.id}-改`;
  return createCustomMapFromBase(parsed, fallbackName, parsed.description);
}

/** 导出标准带 schemaVersion 的海图 JSON 字符串 */
export function exportMapJson(spec: MapSpec): string {
  return serializeMapSpec(spec);
}

/** 获取指定海图的干净深拷贝（供海图局编辑缓冲区使用） */
export function cloneMapSpec(id: string): MapSpec {
  const map = getMap(id);
  if (!map) {
    throw new Error(`[MapStore] 未找到已注册的海图 "${id}"`);
  }
  return {
    ...structuredClone(map.toSpec()),
    schemaVersion: MAP_SPEC_SCHEMA_VERSION,
  };
}
