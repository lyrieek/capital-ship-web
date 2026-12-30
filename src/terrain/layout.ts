// 地物摆位：海图上「哪有什么、放在哪」。
// 岛礁摆位使用归一化坐标（u/v），与具体世界尺寸解耦；
// 船厂等岸线设施支持通过 attachTo + coastAngleDeg 极坐标自动贴合目标岛屿海岸线（亦兼容显式 u/v/rotation）。
import { resolveShipyardOnIslandCoast } from "./coast-attach";
import type { IslandLobe, TerrainItem, TerrainKind } from "./types";

/** 地形摆位定义：支持绝对归一化坐标（u/v）或相对岛屿岸线锚定（attachTo + coastAngleDeg） */
export interface TerrainPlacement {
  /** 可选地物唯一 id（供岸线设施通过 attachTo 引用；未指定时缺省为 `${kind}_${index}`） */
  id?: string;
  /** 地物类型 */
  kind: TerrainKind;
  /** 水平位置比例（0 = 左边缘，1 = 右边缘；使用 attachTo 时可省略） */
  u?: number;
  /** 垂直位置比例（0 = 上边缘，1 = 下边缘；使用 attachTo 时可省略） */
  v?: number;
  /** 绑定的宿主岛屿 id（设置后由海岸线几何自动解算落位与朝海角度） */
  attachTo?: string;
  /** 相对宿主岛屿中心的岸线极角（度：0=东/+X，90=南/+Y，180=西/-X，-90=北/-Y） */
  coastAngleDeg?: number;
  /** 尺寸缩放，缺省 1 */
  scale?: number;
  /** 形状种子，缺省按出现顺序派生 */
  seed?: number;
  /** 自定义岛屿控制点骨架（1~3 个）；缺省由 seed 自动派生 */
  lobes?: readonly IslandLobe[];
  /** 绕 Z 轴旋转（弧度；使用 attachTo 时自动由岸线外法线解算） */
  rotation?: number;
  /** 阵营归属（船厂旗帜配色，缺省按 x < W/2 归红方、否则蓝方） */
  team?: "red" | "blue";
}

// 岛屿 seed 个位数决定骨架控制点数（见 coastline.ts）：
//   0 / 5 → 单点岛；1 / 3 / 6 / 8 → 2 点岛；2 / 4 / 7 / 9 → 3 点岛。

/**
 * 双子岛：左右各一座大型 3 点基地岛与港口，中央与四周航道开阔，礁石点缀侧翼。
 */
export const DEFAULT_TERRAIN_LAYOUT: TerrainPlacement[] = [
  { id: "red_base", kind: "island", u: 0.21, v: 0.34, scale: 2.1, seed: 2 },
  { id: "blue_base", kind: "island", u: 0.79, v: 0.66, scale: 2.1, seed: 7 },
  { kind: "reef", u: 0.4, v: 0.6, scale: 1.0 },
  { kind: "reef", u: 0.6, v: 0.4, scale: 1.0 },
  { kind: "reef", u: 0.5, v: 0.22, scale: 1.1 },
  { kind: "reef", u: 0.5, v: 0.78, scale: 1.1 },
  { kind: "reef", u: 0.22, v: 0.79, scale: 0.9 },
  { kind: "reef", u: 0.78, v: 0.21, scale: 0.9 },
  // 红蓝船厂自动吸附在各自 3 点基地岛朝向中央航道的海岸线上
  { kind: "shipyard", attachTo: "red_base", coastAngleDeg: 9, team: "red" },
  { kind: "shipyard", attachTo: "blue_base", coastAngleDeg: -158, team: "blue" },
];

/**
 * 中央海峡：南北两条岛链向外拉开形成更宽阔的主航道；
 * 包含 2 座 2 点岛、3 座大型 3 点岛与 6 座单点岛，仅红方拥有港口。
 */
export const STRAIT_TERRAIN_LAYOUT: TerrainPlacement[] = [
  // 北岸岛链
  { id: "red_nw_base", kind: "island", u: 0.09, v: 0.21, scale: 1.65, seed: 1 },
  { kind: "island", u: 0.27, v: 0.13, scale: 1.9, seed: 2 },
  { kind: "island", u: 0.44, v: 0.18, scale: 1.15 },
  { kind: "island", u: 0.6, v: 0.16, scale: 1.9, seed: 4 },
  { kind: "island", u: 0.77, v: 0.32, scale: 1.2, seed: 5 },
  { kind: "island", u: 0.92, v: 0.18, scale: 1.15, seed: 10 },
  // 南岸岛链
  { kind: "island", u: 0.13, v: 0.83, scale: 1.2, seed: 15 },
  { kind: "island", u: 0.35, v: 0.82, scale: 1.9, seed: 3 },
  { kind: "island", u: 0.49, v: 0.74, scale: 1.15 },
  { kind: "island", u: 0.68, v: 0.81, scale: 1.65, seed: 6 },
  { kind: "island", u: 0.87, v: 0.83, scale: 1.15 },
  // 海峡内的零散礁石：增加走位压力，但不封死主航道
  { kind: "reef", u: 0.22, v: 0.47 },
  { kind: "reef", u: 0.38, v: 0.56 },
  { kind: "reef", u: 0.5, v: 0.44 },
  { kind: "reef", u: 0.63, v: 0.56 },
  { kind: "reef", u: 0.79, v: 0.47 },
  // 仅红方船厂自动吸附在西北 2 点基地岛东南侧岸线上；蓝方无港口
  { kind: "shipyard", attachTo: "red_nw_base", coastAngleDeg: 29, team: "red" },
];

/**
 * 群岛浅滩：双方基地岛为 2 点岛，其余 6 座岛为单点岛，搭配 12 处礁石构成曲折水道。
 */
export const ARCHIPELAGO_TERRAIN_LAYOUT: TerrainPlacement[] = [
  // 红蓝双方基地岛（2 点岛）
  { id: "red_base", kind: "island", u: 0.16, v: 0.22, scale: 1.25, seed: 3 },
  { id: "blue_base", kind: "island", u: 0.84, v: 0.74, scale: 1.25, seed: 8 },
  // 其余 6 座单点岛
  { kind: "island", u: 0.24, v: 0.78, scale: 1.0 },
  { kind: "island", u: 0.42, v: 0.24, scale: 0.85, seed: 5 },
  { kind: "island", u: 0.5, v: 0.52, scale: 0.8, seed: 10 },
  { kind: "island", u: 0.56, v: 0.8, scale: 0.9, seed: 15 },
  { kind: "island", u: 0.72, v: 0.2, scale: 1.05, seed: 20 },
  { kind: "island", u: 0.88, v: 0.36, scale: 0.85, seed: 25 },
  // 12 处礁石
  { kind: "reef", u: 0.12, v: 0.56 },
  { kind: "reef", u: 0.24, v: 0.46 },
  { kind: "reef", u: 0.34, v: 0.36 },
  { kind: "reef", u: 0.36, v: 0.62 },
  { kind: "reef", u: 0.42, v: 0.84 },
  { kind: "reef", u: 0.54, v: 0.18 },
  { kind: "reef", u: 0.6, v: 0.38 },
  { kind: "reef", u: 0.64, v: 0.62 },
  { kind: "reef", u: 0.68, v: 0.84 },
  { kind: "reef", u: 0.74, v: 0.46 },
  { kind: "reef", u: 0.86, v: 0.54 },
  { kind: "reef", u: 0.92, v: 0.18 },
  // 红蓝船厂自动吸附在双方 2 点基地岛朝海岸线上
  { kind: "shipyard", attachTo: "red_base", coastAngleDeg: 15, team: "red" },
  { kind: "shipyard", attachTo: "blue_base", coastAngleDeg: -139, team: "blue" },
];

/**
 * 把地形摆位表展开成世界坐标的地物列表（自动分两阶段解析岛礁坐标与 attachTo 岸线吸附设施）
 */
export function createTerrainItems(
  worldWidth: number,
  worldHeight: number,
  layout: readonly TerrainPlacement[] = DEFAULT_TERRAIN_LAYOUT,
  mapSeed = 1,
): TerrainItem[] {
  const resolved: (TerrainItem | null)[] = Array.from({ length: layout.length }, () => null);
  const islandsById = new Map<string, TerrainItem>();

  // 第一阶段：展开所有直接给定 u/v 的地物（主要是岛屿与礁石），登记岛屿索引供岸线设施绑定
  for (let index = 0; index < layout.length; index++) {
    const placement = layout[index];
    if (placement.attachTo !== undefined) continue;
    if (placement.u === undefined || placement.v === undefined) {
      throw new Error(`[TerrainLayout] 第 ${index} 项 (${placement.kind}) 未设置 attachTo，必须提供归一化坐标 u/v`);
    }
    const id = placement.id ?? `${placement.kind}_${index}`;
    const derivedSeed = Math.abs(Math.floor(mapSeed * 13 + index * 7 + 1));
    const x = placement.u * worldWidth;
    const y = placement.v * worldHeight;
    const item: TerrainItem = {
      id,
      kind: placement.kind,
      x,
      y,
      scale: placement.scale ?? 1,
      seed: placement.seed ?? derivedSeed,
      ...(placement.lobes && placement.lobes.length > 0 ? { lobes: placement.lobes.map((l) => ({ ...l })) } : {}),
      rotation: placement.rotation ?? 0,
      team: placement.team ?? (placement.kind === "shipyard" ? (placement.u < 0.5 ? "red" : "blue") : undefined),
    };
    resolved[index] = item;
    if (item.kind === "island") {
      islandsById.set(id, item);
      // 同时支持按默认槽位名 island_${index} 引用
      islandsById.set(`island_${index}`, item);
    }
  }

  // 第二阶段：解算所有通过 attachTo + coastAngleDeg 吸附在宿主岛屿岸线上的设施
  for (let index = 0; index < layout.length; index++) {
    const placement = layout[index];
    if (placement.attachTo === undefined) continue;
    const host = islandsById.get(placement.attachTo);
    if (!host) {
      throw new Error(`[TerrainLayout] 第 ${index} 项 (${placement.kind}) attachTo="${placement.attachTo}" 未找到对应岛屿`);
    }
    const id = placement.id ?? `${placement.kind}_${index}`;
    const derivedSeed = Math.abs(Math.floor(mapSeed * 13 + index * 7 + 1));
    const scale = placement.scale ?? 1;
    const snap = resolveShipyardOnIslandCoast(host, placement.coastAngleDeg ?? 0, scale);
    resolved[index] = {
      id,
      kind: placement.kind,
      x: snap.x,
      y: snap.y,
      scale,
      seed: placement.seed ?? derivedSeed,
      rotation: placement.rotation ?? snap.rotation,
      team: placement.team ?? (placement.kind === "shipyard" ? (snap.x < worldWidth * 0.5 ? "red" : "blue") : undefined),
    };
  }

  return resolved as TerrainItem[];
}

/** 归一化摆位 → 世界坐标（支持直接读取 u/v，或在传入完整 layout 时解析 attachTo 岸线锚点） */
export function placementToWorld(
  placement: TerrainPlacement,
  worldWidth: number,
  worldHeight: number,
  layout?: readonly TerrainPlacement[],
  mapSeed = 1,
): { x: number; y: number } {
  if (placement.u !== undefined && placement.v !== undefined) {
    return { x: placement.u * worldWidth, y: placement.v * worldHeight };
  }
  if (placement.attachTo && layout) {
    const idx = layout.indexOf(placement);
    const items = createTerrainItems(worldWidth, worldHeight, layout, mapSeed);
    const resolved = idx === -1 ? items.find((item) => item.id === placement.id) : items[idx];
    if (resolved) return { x: resolved.x, y: resolved.y };
  }
  throw new Error(`[TerrainLayout] 摆位 "${placement.id ?? placement.kind}" 缺少 u/v 坐标或宿主 layout 上下文`);
}
