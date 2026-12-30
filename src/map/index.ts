// 地图模块入口：注册所有内置地图，并提供统一的查询出口。
import { MapManager } from "./MapManager";
import { DefaultMap, StraitMap, ArchipelagoMap } from "./builtin";
import { GameMap } from "./GameMap";
import type { MapSpec } from "./types";

export * from "./types";
export { GameMap } from "./GameMap";
export { MapManager } from "./MapManager";
export { MapConfigError } from "./errors";
export { RestrictArea, assertMapZone, getTeamRestrictColor, validateMapZone } from "./RestrictArea";
export { parseGameMap, parseMapSpec, serializeMapSpec, validateMapSpec } from "./map-spec-json";
export {
  ArchipelagoMap,
  ARCHIPELAGO_MAP_SPEC,
  ARCHIPELAGO_MAP_ZONES,
  DefaultMap,
  DEFAULT_MAP_SPEC,
  DEFAULT_MAP_ZONES,
  StraitMap,
  STRAIT_MAP_SPEC,
  STRAIT_MAP_ZONES,
} from "./builtin";

export const defaultMap = new DefaultMap();
export const straitMap = new StraitMap();
export const archipelagoMap = new ArchipelagoMap();

/** 内置地图顺序 = 选图界面的展示顺序 */
const BUILT_IN_MAPS: readonly GameMap[] = [defaultMap, straitMap, archipelagoMap];
const BUILT_IN_MAP_IDS = new Set<string>(BUILT_IN_MAPS.map((map) => map.id));

/** 全局地图注册表 */
export const mapManager = new MapManager();

for (const map of BUILT_IN_MAPS) {
  mapManager.register(map);
}

/** 是否为内置地图 id（不可被自定义海图覆盖或删除） */
export function isBuiltinMap(id: string): boolean {
  return BUILT_IN_MAP_IDS.has(id);
}

/** 判断指定 id 的地图是否已在全局注册表中 */
export function hasMap(id: string): boolean {
  return mapManager.has(id);
}

/** 按 id 获取已注册地图 */
export function getMap(id: string): GameMap | undefined {
  return mapManager.get(id);
}

/** 向全局地图注册表登记自定义或运行时预览地图（接收 GameMap 实例或纯数据 MapSpec） */
export function registerMap(mapOrSpec: GameMap | MapSpec): GameMap {
  const map = mapOrSpec instanceof GameMap ? mapOrSpec : GameMap.fromSpec(mapOrSpec);
  mapManager.register(map);
  return map;
}

/** 从全局地图注册表注销自定义地图（内置地图受保护不可注销） */
export function unregisterMap(id: string): boolean {
  if (BUILT_IN_MAP_IDS.has(id)) return false;
  return mapManager.unregister(id);
}

/** 取所有可玩地图；没有通过校验的图在注册时就已经抛错 */
export function getMaps(): GameMap[] {
  return mapManager.getAll();
}
