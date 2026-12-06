// 地物摆位：海图上「哪有什么、放在哪」。
// 摆位使用归一化坐标（u/v），与具体世界尺寸解耦；每张地图引用其中一份布局。
import type { TerrainItem, TerrainKind } from "./types";

/** 归一化摆位：u/v 是相对世界宽高的比例（0..1） */
export interface TerrainPlacement {
  /** 地物类型 */
  kind: TerrainKind;
  /** 水平位置比例（0 = 左边缘，1 = 右边缘） */
  u: number;
  /** 垂直位置比例（0 = 上边缘，1 = 下边缘） */
  v: number;
  /** 尺寸缩放，缺省 1 */
  scale?: number;
  /** 形状种子，缺省按出现顺序派生 */
  seed?: number;
  /** 绕 Z 轴旋转（弧度）。船厂靠它决定哪边朝陆、哪边朝海 */
  rotation?: number;
  /** 阵营归属（船厂旗帜配色，缺省按 u < 0.5 归红方、否则蓝方） */
  team?: "red" | "blue";
}

// 船厂的本地 +X 指向水面（船坞），-X 指向陆地（码头）。
// 岛屿 seed 个位数决定骨架控制点数（见 coastline.ts）：
//   0 / 5 → 单点岛；1 / 3 / 6 / 8 → 2 点岛；2 / 4 / 7 / 9 → 3 点岛。

/**
 * 双子岛：左右各一座大型 3 点基地岛与港口，中央与四周航道开阔，礁石点缀侧翼。
 */
export const DEFAULT_TERRAIN_LAYOUT: TerrainPlacement[] = [
  { kind: "island", u: 0.21, v: 0.34, scale: 2.1, seed: 2 },
  { kind: "island", u: 0.79, v: 0.66, scale: 2.1, seed: 7 },
  { kind: "reef", u: 0.4, v: 0.6, scale: 1.0 },
  { kind: "reef", u: 0.6, v: 0.4, scale: 1.0 },
  { kind: "reef", u: 0.5, v: 0.22, scale: 1.1 },
  { kind: "reef", u: 0.5, v: 0.78, scale: 1.1 },
  { kind: "reef", u: 0.22, v: 0.79, scale: 0.9 },
  { kind: "reef", u: 0.78, v: 0.21, scale: 0.9 },
  // 红蓝船厂分别贴在左右 3 点基地岛靠中央一侧岸线上
  { kind: "shipyard", u: 0.26211, v: 0.35918, rotation: -0.037, team: "red" },
  { kind: "shipyard", u: 0.73485, v: 0.63461, rotation: -2.1173, team: "blue" },
];

/**
 * 中央海峡：南北两条岛链向外拉开形成更宽阔的主航道；
 * 包含 2 座 2 点岛、3 座大型 3 点岛与 6 座单点岛，仅红方拥有港口。
 */
export const STRAIT_TERRAIN_LAYOUT: TerrainPlacement[] = [
  // 北岸岛链（向外推移并加大 2 点 / 3 点岛体量）
  { kind: "island", u: 0.09, v: 0.21, scale: 1.65, seed: 1 },
  { kind: "island", u: 0.27, v: 0.13, scale: 1.9, seed: 2 },
  { kind: "island", u: 0.44, v: 0.18, scale: 1.15 },
  { kind: "island", u: 0.6, v: 0.16, scale: 1.9, seed: 4 },
  { kind: "island", u: 0.77, v: 0.32, scale: 1.2, seed: 5 },
  { kind: "island", u: 0.92, v: 0.18, scale: 1.15, seed: 10 },
  // 南岸岛链（向外推移并加大 2 点 / 3 点岛体量）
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
  // 仅红方船厂贴在西北 2 点岛靠海一侧岸线上；蓝方无港口
  { kind: "shipyard", u: 0.13283, v: 0.26062, rotation: 0.1952, team: "red" },
];

/**
 * 群岛浅滩：双方基地岛为 2 点岛，其余 6 座岛为单点岛，搭配 12 处礁石构成曲折水道。
 */
export const ARCHIPELAGO_TERRAIN_LAYOUT: TerrainPlacement[] = [
  // 红蓝双方基地岛（2 点岛）
  { kind: "island", u: 0.16, v: 0.22, scale: 1.25, seed: 3 },
  { kind: "island", u: 0.84, v: 0.74, scale: 1.25, seed: 8 },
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
  // 红蓝船厂分别贴在双方 2 点基地岛靠海一侧岸线上
  { kind: "shipyard", u: 0.19515, v: 0.22973, rotation: 0.5424, team: "red" },
  { kind: "shipyard", u: 0.81805, v: 0.7019, rotation: -2.5573, team: "blue" },
];

/** 归一化摆位 → 世界坐标（供地图定义船厂出生地时复用同一份数据） */
export function placementToWorld(placement: TerrainPlacement, worldWidth: number, worldHeight: number): { x: number; y: number } {
  return { x: placement.u * worldWidth, y: placement.v * worldHeight };
}

// 单条摆位 → 世界坐标的地物
function toTerrainItem(placement: TerrainPlacement, index: number, worldWidth: number, worldHeight: number, mapSeed: number): TerrainItem {
  const point = placementToWorld(placement, worldWidth, worldHeight);
  // 缺省 seed 由地图默认 seed 与序号共同派生，保证同一张图每次细节稳定；
  // 单个摆位只需填个位数 seed（如 0..9）即可独立切换该岛轮廓/植被/岩石细节。
  const derivedSeed = Math.abs(Math.floor(mapSeed * 13 + index * 7 + 1));
  return {
    id: `${placement.kind}_${index}`,
    kind: placement.kind,
    x: point.x,
    y: point.y,
    scale: placement.scale ?? 1,
    seed: placement.seed ?? derivedSeed,
    rotation: placement.rotation ?? 0,
    team: placement.team ?? (placement.kind === "shipyard" ? (placement.u < 0.5 ? "red" : "blue") : undefined),
  };
}

/**
 * 把归一化摆位表展开成世界坐标的地物列表
 * @param worldWidth 战场宽度（世界单位）
 * @param worldHeight 战场高度（世界单位）
 * @param layout 摆位表，缺省用 DEFAULT_TERRAIN_LAYOUT
 * @param mapSeed 地图级默认种子，用于派生未单独指定 seed 的地物细节
 */
export function createTerrainItems(
  worldWidth: number,
  worldHeight: number,
  layout: readonly TerrainPlacement[] = DEFAULT_TERRAIN_LAYOUT,
  mapSeed = 1,
): TerrainItem[] {
  return layout.map((placement, index) => toTerrainItem(placement, index, worldWidth, worldHeight, mapSeed));
}
