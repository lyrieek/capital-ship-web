// 舰体 3D 外观与甲板模块的数据化 Schema：
// 供主游戏渲染（model-3d.ts）、舰种配置表（ship-class.ts）以及未来的 3D 舰船编辑器共用。

/** 默认舰首斜切长度（世界单位，shipSize = 1 时） */
export const DEFAULT_SHIP_BOW = 26;

/** 默认主炮座半径与炮管长度（世界单位，shipSize = 1 时） */
export const DEFAULT_TURRET_RADIUS = 9;
export const DEFAULT_TURRET_BARREL = 21;

/** 甲板箱体模块可用的配色语义角色 */
export type HullBoxColorRole = "bridge" | "roof" | "barbette" | "lifeboat" | "funnel";

/** 所有甲板/上层建筑模块的基础定位字段 */
interface HullModuleBase {
  /** 可选模块 id，供其他模块通过 mountOn 挂载到其顶部 */
  id?: string;
  /** 挂载父模块 id；未设置时以甲板平面为基准、船心为 X 原点 */
  mountOn?: string;
  /** 沿舰体 X 轴偏移比例（相对舰长 len；若设置 mountOn 则相对父模块 X） */
  xRatio: number;
  /** 沿舰体 Y 轴偏移比例（相对舰宽 wid；默认 0） */
  yRatio?: number;
  /** 是否沿 Y 轴左右舷镜像生成一对 */
  mirrorY?: boolean;
}

/** 舰桥翼桥（露天指挥平台）参数 */
export interface BridgeWingsSpec {
  lenScale: number;
  widRatio: number;
  height: number;
  xShiftRatio: number;
  zOffset: number;
}

/** 舰桥二层指挥塔参数 */
export interface BridgeTier2Spec {
  lenScale: number;
  widScale: number;
  xShiftRatio: number;
}

/** 舰桥模块 */
export interface BridgeModuleSpec extends HullModuleBase {
  kind: "bridge";
  lenRatio: number;
  widRatio: number;
  height: number;
  /** 第一层高度占总高度比例；默认 0.64 */
  tier1Ratio?: number;
  wings?: BridgeWingsSpec;
  tier2?: BridgeTier2Spec;
}

/** 烟囱模块 */
export interface FunnelModuleSpec extends HullModuleBase {
  kind: "funnel";
  /** 烟囱直径占舰宽比例 */
  widRatio: number;
  height: number;
  capHeight: number;
  /** 烟囱帽相对烟囱顶部的 Z 偏移（世界单位，shipSize = 1） */
  capZOffset?: number;
}

/** 桅杆与雷达横桁模块 */
export interface MastModuleSpec extends HullModuleBase {
  kind: "mast";
  height: number;
  baseDia: number;
  /** 横桁宽度占舰宽比例 */
  yardWidRatio: number;
}

/** 鱼雷发射管模块（作为武器模块，港口建造阶段可独立显隐） */
export interface TorpedoPodModuleSpec extends HullModuleBase {
  kind: "torpedoPod";
  tubeLen: number;
  tubeDia: number;
  tubeCount: number;
  /** 向外偏转角（弧度） */
  yawRad: number;
}

/** 舰首 V 形防浪板模块 */
export interface BreakwaterModuleSpec extends HullModuleBase {
  kind: "breakwater";
  /** 单侧翼展参考半宽占舰宽比例 */
  halfSpanWidRatio: number;
}

/** 通用甲板箱体模块（如尾甲板室、舰载小艇、深水炸弹架、作业平台等） */
export interface BoxModuleSpec extends HullModuleBase {
  kind: "box";
  /** 固定长度（世界单位，shipSize = 1），与 lenRatio 二选一 */
  len?: number;
  /** 长度占舰长比例 */
  lenRatio?: number;
  /** 固定宽度（世界单位，shipSize = 1），与 widRatio 二选一 */
  wid?: number;
  /** 宽度占舰宽比例 */
  widRatio?: number;
  height: number;
  /** 中心距挂载基准面的抬升高度（世界单位，shipSize = 1；缺省为 height / 2 使底面贴合基准面） */
  zLift?: number;
  color: HullBoxColorRole;
}

/** 数据驱动的舰船上层建筑/甲板装备模块 */
export type ShipHullModuleSpec = BridgeModuleSpec | FunnelModuleSpec | MastModuleSpec | TorpedoPodModuleSpec | BreakwaterModuleSpec | BoxModuleSpec;

/** 完整的可序列化 3D 舰体外观参数 */
export interface ShipHullSpec {
  /** 舰首斜切长度（世界单位，shipSize = 1；渲染时会自动约束不超过 0.48 * len） */
  bowLength: number;
  /** 吃水深度（+Z） */
  draft: number;
  /** 水线以上黑色防撞带高度（-Z，默认 0.6） */
  waterlineHeight: number;
  /** 主干舷高度（-Z） */
  freeboard: number;
  /** 甲板厚度（-Z） */
  deckThick: number;
  /** 炮圈底座高度（-Z） */
  barbetteHeight: number;
  /** 主炮座基础半径（缺省 DEFAULT_TURRET_RADIUS） */
  turretRadius?: number;
  /** 主炮管基础长度（缺省 DEFAULT_TURRET_BARREL） */
  turretBarrelLen?: number;
  /** 上层建筑与甲板装备列表 */
  modules: readonly ShipHullModuleSpec[];
}

/** 根据舰体参数计算炮塔转轴底面相对海面的局部 Z 坐标（负值表示高于海面） */
export function getTurretMountZFromHull(hull: Pick<ShipHullSpec, "freeboard" | "deckThick" | "barbetteHeight">, shipSize: number): number {
  return -(hull.freeboard + hull.deckThick + hull.barbetteHeight) * shipSize;
}
