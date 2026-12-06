// 地形风格抽象基类：纯数据，不依赖 Babylon。
// 风格由地图（GameMap）指定，决不写入 TerrainPlacement 细节；
// 渲染层、浅滩、植被、岩石修饰与小地图共同读取同一份风格定义。

/** 0..1 归一化 RGB 颜色（不依赖 Babylon Color3，供玩法层与小地图共用） */
export interface RgbColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export function hexToRgb(hex: string): RgbColor {
  const clean = hex.startsWith("#") ? hex.slice(1) : hex;
  return {
    r: Number.parseInt(clean.slice(0, 2), 16) / 255,
    g: Number.parseInt(clean.slice(2, 4), 16) / 255,
    b: Number.parseInt(clean.slice(4, 6), 16) / 255,
  };
}

/** 植被主树种：热带椰子树 / 寒带针叶冷杉 */
export type FoliageKind = "palm" | "pine";

/** 地形调色板 */
export interface TerrainPalette {
  /** 湿沙 / 湿火山砾滩 */
  readonly wetSand: RgbColor;
  /** 干沙 / 火山灰砾 */
  readonly sand: RgbColor;
  /** 土壤过渡带（红棕土 / 暗褐冻土） */
  readonly soil: RgbColor;
  /** 浅草 / 寒带苔藓亮面 */
  readonly grassLight: RgbColor;
  /** 深草 / 寒带苔藓暗面 */
  readonly grassDark: RgbColor;
  /** 陡坡裸岩 / 玄武岩 */
  readonly rock: RgbColor;
  /** 高脊风化岩 / 火山脊岩 */
  readonly rockPeak: RgbColor;

  /** 浅滩裙边：拍岸白沫 / 冷浪 */
  readonly shoalFoam: RgbColor;
  /** 浅滩裙边：浅水过渡色 */
  readonly shoalMid: RgbColor;
  /** 浅滩裙边：外缘透明色 */
  readonly shoalEdge: RgbColor;
  /** 浅滩材质自发光底色（hex） */
  readonly shoalEmissiveHex: string;

  /** 3D 岩石修饰：底部湿岩 */
  readonly boulderWet: RgbColor;
  /** 3D 岩石修饰：中层岩 */
  readonly boulderMid: RgbColor;
  /** 3D 岩石修饰：顶部风化岩 */
  readonly boulderDry: RgbColor;
  /** 3D 土壤 / 砾石堆配色 */
  readonly soilMound: RgbColor;

  /** 植被类型 */
  readonly foliageKind: FoliageKind;
  /** 树干底座与顶部色 */
  readonly treeTrunkBase: RgbColor;
  readonly treeTrunkTop: RgbColor;
  /** 树叶内/外色 */
  readonly treeLeafInner: RgbColor;
  readonly treeLeafOuter: RgbColor;
  /** 灌木内/外色 */
  readonly bushInner: RgbColor;
  readonly bushOuter: RgbColor;

  /** 小地图陆地与岸线描边（hex） */
  readonly minimapLand: string;
  readonly minimapShore: string;
}

/** 地貌与修饰物密度参数 */
export interface TerrainStyleProfile {
  /** 山脊噪波起伏强度 */
  readonly ridgeAmp: number;
  /** 阶地 / 峭壁陡坎强度（0 = 平滑，越大越容易出现断崖） */
  readonly terraceStrength: number;
  /** 岩石露头对坡度的敏感偏移（越大越多裸岩） */
  readonly rockSlopeBias: number;
  /** 土壤过渡带占比 */
  readonly soilBandWidth: number;
  /** 岩石修饰物密度倍率 */
  readonly boulderDensity: number;
  /** 土堆 / 砾石堆密度倍率 */
  readonly soilMoundDensity: number;
  /** 树木密度倍率 */
  readonly treeDensity: number;
  /** 灌木密度倍率 */
  readonly bushDensity: number;
}

/** 地形风格抽象类：由具体地图持有，决定岛屿地表、岸线浪花、岩石土壤与植被类型 */
export abstract class TerrainStyle {
  abstract readonly id: string;
  abstract readonly palette: TerrainPalette;
  abstract readonly profile: TerrainStyleProfile;
}
