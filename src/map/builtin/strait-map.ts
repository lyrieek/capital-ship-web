// 「中央海峡」：上下岛屿夹出一条主航道，接敌距离比默认图更短。
// 纯数据 MapSpec 定义（100% JSON 可序列化；红方出生地自动绑定西北基地岛船厂，蓝方无港口出生在开放水道）。
import { GameMap } from "../GameMap";
import { STRAIT_TERRAIN_LAYOUT } from "../../terrain/layout";
import { getTerrainStyle } from "../../terrain/style-registry";
import type { MapSpec, MapZone } from "../types";

export const STRAIT_MAP_ZONES: MapZone[] = [
  {
    id: "red",
    team: "red",
    bounds: { minX: 220, maxX: 3148, minY: 200, maxY: 3464 },
    spawn: { x: 0, y: 0 },
  },
  {
    id: "blue",
    team: "blue",
    bounds: { minX: 3588, maxX: 6516, minY: 200, maxY: 3464 },
    spawn: { x: 4850, y: 1872 },
  },
];

export const STRAIT_MAP_SPEC: MapSpec = {
  schemaVersion: 1,
  id: "strait",
  nameKey: "mapSelect.maps.strait.name",
  descriptionKey: "mapSelect.maps.strait.description",
  styleId: "boreal-volcanic",
  defaultSeed: 2,
  zones: STRAIT_MAP_ZONES,
  terrain: STRAIT_TERRAIN_LAYOUT,
};

/** 中央海峡：狭长航道，交火更集中，寒带玄武岩火山风格 */
export class StraitMap extends GameMap {
  constructor() {
    super(
      STRAIT_MAP_SPEC.id,
      STRAIT_MAP_SPEC.nameKey,
      STRAIT_MAP_SPEC.descriptionKey,
      STRAIT_MAP_SPEC.zones,
      STRAIT_MAP_SPEC.terrain,
      getTerrainStyle(STRAIT_MAP_SPEC.styleId),
      STRAIT_MAP_SPEC.defaultSeed,
    );
  }
}
