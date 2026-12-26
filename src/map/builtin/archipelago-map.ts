// 「群岛浅滩」：多座中小岛与礁石错落，航路更碎，需要频繁绕行。
// 纯数据 MapSpec 定义（100% JSON 可序列化；双方船厂自动贴合各自基地岛海岸线）。
import { GameMap } from "../GameMap";
import { ARCHIPELAGO_TERRAIN_LAYOUT } from "../../terrain/layout";
import { getTerrainStyle } from "../../terrain/style-registry";
import type { MapSpec, MapZone } from "../types";

export const ARCHIPELAGO_MAP_ZONES: MapZone[] = [
  {
    id: "red",
    team: "red",
    bounds: { minX: 240, maxX: 3088, minY: 200, maxY: 3464 },
    spawn: { x: 0, y: 0 },
  },
  {
    id: "blue",
    team: "blue",
    // 蓝方拥有基地岛港口，但初始编队展开在中右部开放水道
    bounds: { minX: 3648, maxX: 6476, minY: 200, maxY: 3464 },
    spawn: { x: 5280, y: 1920 },
  },
];

export const ARCHIPELAGO_MAP_SPEC: MapSpec = {
  schemaVersion: 1,
  id: "archipelago",
  nameKey: "mapSelect.maps.archipelago.name",
  descriptionKey: "mapSelect.maps.archipelago.description",
  styleId: "tropical",
  defaultSeed: 3,
  zones: ARCHIPELAGO_MAP_ZONES,
  terrain: ARCHIPELAGO_TERRAIN_LAYOUT,
};

/** 群岛浅滩：曲折水道，强调绕行与地形利用 */
export class ArchipelagoMap extends GameMap {
  constructor() {
    super(
      ARCHIPELAGO_MAP_SPEC.id,
      ARCHIPELAGO_MAP_SPEC.nameKey,
      ARCHIPELAGO_MAP_SPEC.descriptionKey,
      ARCHIPELAGO_MAP_SPEC.zones,
      ARCHIPELAGO_MAP_SPEC.terrain,
      getTerrainStyle(ARCHIPELAGO_MAP_SPEC.styleId),
      ARCHIPELAGO_MAP_SPEC.defaultSeed,
    );
  }
}
