// 地形渲染风格注册表：提供字符串 styleId 与 TerrainStyle 实例之间的无损映射，
// 使地图配置（MapSpec）能够以纯 JSON 字符串存储风格标识，无需绑定类实例引用。
import type { TerrainStyle } from "./style";
import { BOREAL_VOLCANIC_STYLE } from "./style-boreal";
import { TROPICAL_STYLE } from "./style-tropical";

/** 内置地形风格标识 */
export type TerrainStyleId = "tropical" | "boreal-volcanic";

/** 全部内置地形风格映射表 */
export const TERRAIN_STYLES: Record<TerrainStyleId, TerrainStyle> = {
  tropical: TROPICAL_STYLE,
  "boreal-volcanic": BOREAL_VOLCANIC_STYLE,
};

/** 判断字符串是否为已注册的地形风格标识 */
export function isTerrainStyleId(id: string): id is TerrainStyleId {
  return id === "tropical" || id === "boreal-volcanic";
}

/** 按 styleId 解析地形风格实例；未知标识安全回退到热带海岛风 */
export function getTerrainStyle(id: string): TerrainStyle {
  return isTerrainStyleId(id) ? TERRAIN_STYLES[id] : TROPICAL_STYLE;
}
