// 舰体 3D 外观与甲板模块的数据化 Schema：
// 供主游戏渲染（model-3d.ts）、舰种配置表（ship-class.ts）以及未来的 3D 舰船编辑器共用。

/** 默认舰首斜切长度（世界单位，shipSize = 1 时） */
export const DEFAULT_SHIP_BOW = 26;

/** 默认舰尾收窄段长度与末端宽度比例 */
export const DEFAULT_SHIP_STERN = 20;
export const DEFAULT_STERN_WIDTH_RATIO = 0.62;

/** 默认主炮座半径与炮管长度（世界单位，shipSize = 1 时） */
export const DEFAULT_TURRET_RADIUS = 9;
export const DEFAULT_TURRET_BARREL = 21;

/** 角度转弧度（JSON 配置统一存角度制，渲染与几何解算边界转弧度） */
export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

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
  /** 舰桥造型：standard=经典阶梯方正舰桥，streamlined=低矮前倾流线驾驶室（鱼雷艇） */
  style?: "standard" | "streamlined";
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
  /** 烟囱向舰尾倾斜角（度，正值向舰尾后倾） */
  rakeDeg?: number;
}

/** 桅杆精细化样式（缺省 "pole" 保持经典单柱桅，巡洋舰与重巡洋舰使用多层三脚塔桅与雷达阵） */
export type MastStyle = "pole" | "cruiserFore" | "cruiserAft" | "heavyCruiserFore" | "heavyCruiserAft";

/** 桅杆与雷达横桁模块 */
export interface MastModuleSpec extends HullModuleBase {
  kind: "mast";
  height: number;
  baseDia: number;
  /** 横桁宽度占舰宽比例 */
  yardWidRatio: number;
  /** 桅杆样式，缺省 "pole" */
  style?: MastStyle;
}

/** 鱼雷发射管模块（作为武器模块，港口建造阶段可独立显隐） */
export interface TorpedoPodModuleSpec extends HullModuleBase {
  kind: "torpedoPod";
  tubeLen: number;
  tubeDia: number;
  tubeCount: number;
  /** 向外偏转角（度） */
  yawDeg: number;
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

/** 装饰性双联副炮塔模块（用于巡洋舰等舯部副炮群视觉表现） */
export interface SecondaryTurretModuleSpec extends HullModuleBase {
  kind: "secondaryTurret";
  /** 副炮塔基础半径（世界单位，shipSize = 1） */
  radius: number;
  /** 炮管长度（世界单位，shipSize = 1） */
  barrelLen: number;
  /** 停靠偏角（度，0=朝舰首，90=朝外舷，180=朝舰尾；mirrorY 时自动镜像） */
  yawDeg: number;
}

/** 舰载水上侦察机与弹射滑轨模块 */
export interface FloatplaneModuleSpec extends HullModuleBase {
  kind: "floatplane";
  /** 机长尺度（世界单位，shipSize = 1） */
  scale: number;
  /** 相对舰首的停放偏角（度） */
  yawDeg?: number;
}

/** 数据驱动的舰船上层建筑/甲板装备模块 */
export type ShipHullModuleSpec =
  | BridgeModuleSpec
  | FunnelModuleSpec
  | MastModuleSpec
  | TorpedoPodModuleSpec
  | BreakwaterModuleSpec
  | SecondaryTurretModuleSpec
  | FloatplaneModuleSpec
  | BoxModuleSpec;

/** 首楼（前部抬高甲板）配置 */
export interface ForecastleSpec {
  /** 首楼起始 X 比例（相对舰长 len，从此位置向前到舰首抬高） */
  startXRatio: number;
  /** 首楼相对主甲板的抬升高度（世界单位，shipSize = 1） */
  height: number;
}

/** 完整的可序列化 3D 舰体外观参数 */
export interface ShipHullSpec {
  /** 舰首斜切长度（世界单位，shipSize = 1；渲染时会自动约束不超过 0.48 * len） */
  bowLength: number;
  /** 舰尾收窄段长度（世界单位，shipSize = 1；缺省 DEFAULT_SHIP_STERN） */
  sternLength?: number;
  /** 舰尾末端宽度占舰宽比例（0.35 ~ 0.95；缺省 DEFAULT_STERN_WIDTH_RATIO） */
  sternWidthRatio?: number;
  /** 可选首楼（前部抬高甲板，增强军舰高低阶差剪影） */
  forecastle?: ForecastleSpec;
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

/** 根据舰体参数与纵向位置计算甲板顶面相对海面的局部 Z 坐标（考虑首楼抬升，负值高于海面） */
export function getDeckSurfaceZAtX(hull: Pick<ShipHullSpec, "freeboard" | "deckThick" | "forecastle">, xRatio: number, shipSize: number): number {
  const fcH = hull.forecastle && xRatio >= hull.forecastle.startXRatio ? hull.forecastle.height : 0;
  return -(hull.freeboard + hull.deckThick + fcH) * shipSize;
}

/** 根据舰体参数计算炮塔转轴底面相对海面的局部 Z 坐标（负值表示高于海面） */
export function getTurretMountZFromHull(
  hull: Pick<ShipHullSpec, "freeboard" | "deckThick" | "barbetteHeight" | "forecastle">,
  shipSize: number,
  xRatio = 0,
): number {
  return getDeckSurfaceZAtX(hull, xRatio, shipSize) - hull.barbetteHeight * shipSize;
}
