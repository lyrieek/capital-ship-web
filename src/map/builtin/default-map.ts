// 默认地图「双子岛」：左右各一座船厂岛，中央航道开阔。
// 纯数据 MapSpec 定义（100% JSON 可序列化；spawn=(0,0) 自动绑定地形中 attachTo 基地岛的同阵营船厂）。
import { GameMap } from "../GameMap";
import { DEFAULT_TERRAIN_LAYOUT } from "../../terrain/layout";
import { getTerrainStyle } from "../../terrain/style-registry";
import type { MapSpec, MapZone } from "../types";

export const DEFAULT_MAP_ZONES: MapZone[] = [
  {
    id: "red",
    team: "red",
    bounds: { minX: 200, maxX: 3218, minY: 200, maxY: 3464 },
    spawn: { x: 0, y: 0 },
  },
  {
    id: "blue",
    team: "blue",
    bounds: { minX: 3518, maxX: 6536, minY: 200, maxY: 3464 },
    spawn: { x: 0, y: 0 },
  },
];

export const DEFAULT_MAP_SPEC: MapSpec = {
  schemaVersion: 1,
  id: "default",
  nameKey: "mapSelect.maps.default.name",
  descriptionKey: "mapSelect.maps.default.description",
  styleId: "tropical",
  defaultSeed: 1,
  zones: DEFAULT_MAP_ZONES,
  terrain: DEFAULT_TERRAIN_LAYOUT,
};

/** 默认地图：标准对决，适合熟悉操作（热带海岛风） */
export class DefaultMap extends GameMap {
  constructor() {
    super(
      DEFAULT_MAP_SPEC.id,
      DEFAULT_MAP_SPEC.nameKey,
      DEFAULT_MAP_SPEC.descriptionKey,
      DEFAULT_MAP_SPEC.zones,
      DEFAULT_MAP_SPEC.terrain,
      getTerrainStyle(DEFAULT_MAP_SPEC.styleId),
      DEFAULT_MAP_SPEC.defaultSeed,
    );
  }
}
