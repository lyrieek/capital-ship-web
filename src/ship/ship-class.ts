// 舰种（舰级）数据表与运行时注册表：尺寸、生命值、3D 舰体结构、炮塔布局与鱼雷齐射数量集中在这里。
// 具体舰船类（TorpedoBoat / Frigate）与未来自定义舰船预设均通过同一份纯数据 ShipClassSpec 驱动，
// 100% JSON 可序列化（角度制 deg、显式数值字面量、schemaVersion: 1），无运行时常量耦合。
import { HEAVY_CRUISER_SPEC, LIGHT_CRUISER_SPEC } from "./cruiser-specs";
import { degToRad, type ShipHullSpec } from "./hull-spec";

/** 舰种纯数据协议版本号 */
export const SHIP_SPEC_SCHEMA_VERSION = 1 as const;

/** 内置基础舰种 */
export type BuiltinShipClassId = "torpedoBoat" | "frigate" | "destroyer" | "lightCruiser" | "heavyCruiser";

/** 舰种标识：支持内置舰种与编辑器注册的自定义舰种 */
export type ShipClassId = string;

/** 舰种行为 AI 模板类型 */
export type ShipActionType = "torpedoBoat" | "frigate" | "destroyer" | "heavyCruiser";

/** 默认炮塔半射界：126°（单侧），对应后方/前方 30% 盲区 */
export const DEFAULT_TURRET_HALF_ARC_DEG = 126;
export const DEFAULT_TURRET_HALF_ARC = degToRad(DEFAULT_TURRET_HALF_ARC_DEG);

/** 炮塔样式：heavy=102mm炮，twin=114mm双联炮，light=76mm炮，single127=127mm单装炮，twin127=127mm双联炮，triple152=152mm三联炮，triple203=203mm三联炮 */
export type ShipTurretVariant = "heavy" | "twin" | "light" | "single127" | "twin127" | "triple152" | "triple203";

/** 背负式高位炮塔自动装甲座台微调参数 */
export interface TurretPedestalSpec {
  /** 座台纵向长度（世界单位，shipSize = 1；缺省按炮座直径自动推算） */
  len?: number;
  /** 座台横向宽度占舰宽比例（缺省按炮座直径与舰宽自动推算） */
  widRatio?: number;
  /** 座台高度（世界单位，shipSize = 1；缺省为 zLift - 0.4） */
  height?: number;
}

/** 单个炮塔在舰体上的安装位置 */
export interface ShipTurretSpec {
  /** 沿舰体本地 X 轴的位置比例：+ 舰首，- 舰尾；实际偏移 = 比例 × 舰长 */
  offsetRatio: number;
  /** 相对主炮塔的缩放 */
  scale: number;
  /** 炮塔样式，缺省按 scale >= 0.9 推算 */
  variant?: ShipTurretVariant;
  /** 单侧最大偏转角（度，相对停靠朝向），缺省 DEFAULT_TURRET_HALF_ARC_DEG (126°) */
  halfArcDeg?: number;
  /** 炮塔转速倍率（相对 P.turretTurnRate），小炮更快、双联重炮略慢 */
  turnRateScale?: number;
  /** 非交战时的停靠朝向：缺省朝舰首；舰尾炮通常朝后 */
  facing?: "forward" | "aft";
  /** 可选挂载宿主甲板室模块 id（如驱逐舰后高台 "aftHouse"），设置后自动继承其顶面高度 */
  mountOn?: string;
  /** 相对挂载基准面（甲板或 mountOn 顶面）的额外抬升高度（世界单位，shipSize = 1 时，用于背负式高炮塔） */
  zLift?: number;
  /** 背负座台策略：zLift > 0 且未设置 mountOn 时缺省按 "auto" 自动生成下方装甲座台；"none" 仅增高圆柱炮圈 */
  pedestal?: "auto" | "none" | TurretPedestalSpec;
}

/** 炮塔在舰体本地坐标系下的停靠朝向（0=舰首，PI=舰尾） */
export function turretRestAngle(mount: ShipTurretSpec): number {
  return mount.facing === "aft" ? Math.PI : 0;
}

/** 炮塔单侧最大偏转角（弧度） */
export function turretHalfArcRad(mount: ShipTurretSpec): number {
  return degToRad(mount.halfArcDeg ?? DEFAULT_TURRET_HALF_ARC_DEG);
}

/** 解析炮塔挂载点的火炮型号（未显式指定时按缩放 >= 0.9 回落 heavy / light） */
export function resolveMountVariant(mount?: Pick<ShipTurretSpec, "variant" | "scale">): ShipTurretVariant {
  if (!mount) return "heavy";
  return mount.variant ?? (mount.scale >= 0.9 ? "heavy" : "light");
}

/** 一种舰船的完整纯数据参数（100% JSON 可序列化） */
export interface ShipClassSpec {
  /** 数据协议版本号（当前固定为 1） */
  schemaVersion?: number;
  /** 舰种标识 */
  id: ShipClassId;
  /** 舰种简称代号（二战美军舷号体系，如 PT / DE / DD / CL / CA / BB） */
  code?: string;
  /** 舰种名称的 i18n key */
  nameKey: string;
  /** 自定义舰种直显名称（无对应 i18n key 时使用） */
  name?: string;
  /** 行为 AI 模板；缺省按内置 id 推算（frigate -> frigate，其余 -> torpedoBoat） */
  actionType?: ShipActionType;
  /** UI 色条默认基准色；缺省使用鱼雷艇基色 */
  baseColors?: { light: string; dark: string };
  /** 舰长（世界像素） */
  len: number;
  /** 舰宽（世界像素） */
  wid: number;
  /** 最大生命值 */
  maxHp: number;
  /** 巡航速度系数（相对 P.moveSpeed） */
  cruiseFactor: number;
  /** 编队预算造价（未指定时默认按 10 计算） */
  cost?: number;
  /** 主炮冷却倍率：1 = 标准射速，2 = 冷却翻倍（射速 50%） */
  gunCooldownFactor: number;
  /**
   * 校射散布收束序列（对同一目标连续齐射时的散布倍率；缺省不启用，恒为 1）。
   * 例如 [1.3, 0.82, 0.68] 表示首轮试射散布略散，第二轮开始收束，第三轮起进入锁定精准齐射；
   * 切换目标或脱战超时后重置回首轮。
   */
  rangingScatterMultipliers?: readonly number[];
  /** 炮塔布局；数量即火炮数量 */
  turrets: readonly ShipTurretSpec[];
  /** 鱼雷单轮齐射数量下限 */
  torpedoSalvoMin: number;
  /** 鱼雷单轮齐射数量上限 */
  torpedoSalvoMax: number;
  /** 被摧毁后的下沉时长（秒，按游戏时间） */
  sinkDuration: number;
  /** 3D 舰体几何与上层建筑模块配置 */
  hull: ShipHullSpec;
}

/** 内置舰种参数表 */
export const SHIP_CLASS_SPECS: Record<BuiltinShipClassId, ShipClassSpec> = {
  // 鱼雷艇：现有舰船的默认形态，体积小、速度快，两门炮（舰首主炮 + 舰尾副炮）
  torpedoBoat: {
    schemaVersion: 1,
    id: "torpedoBoat",
    code: "PT",
    nameKey: "ship.class.torpedoBoat",
    actionType: "torpedoBoat",
    baseColors: { light: "#7cc4ff", dark: "#1d5c9e" },
    len: 100,
    wid: 26,
    maxHp: 150,
    // 标准巡航基准 0.50 × 1.00
    cruiseFactor: 0.5,
    cost: 10,
    // 鱼雷艇靠雷击爆发，主炮射速只有标准的一半
    gunCooldownFactor: 2,
    turrets: [
      { offsetRatio: 0.186, scale: 1, variant: "heavy", halfArcDeg: 126, turnRateScale: 1 },
      { offsetRatio: -0.27, scale: 0.72, variant: "light", halfArcDeg: 126, turnRateScale: 1.8, facing: "aft" },
    ],
    torpedoSalvoMin: 3,
    torpedoSalvoMax: 5,
    sinkDuration: 5,
    hull: {
      bowLength: 35,
      sternLength: 16,
      sternWidthRatio: 0.78,
      forecastle: { startXRatio: 0.12, height: 1.0 },
      draft: 1.8,
      waterlineHeight: 0.6,
      freeboard: 4.0,
      deckThick: 0.7,
      barbetteHeight: 1.1,
      turretRadius: 6.0,
      turretBarrelLen: 14.0,
      modules: [
        // 低矮前倾流线型高速艇驾驶室
        {
          id: "bridge",
          kind: "bridge",
          style: "streamlined",
          xRatio: 0.01,
          lenRatio: 0.18,
          widRatio: 0.48,
          height: 4.5,
        },
        {
          kind: "mast",
          mountOn: "bridge",
          xRatio: -0.02,
          height: 4.8,
          baseDia: 1.0,
          yardWidRatio: 0.34,
        },
        // 低矮机舱散热排气罩（取代老式高圆烟囱）
        {
          id: "engineCasing",
          kind: "box",
          xRatio: -0.125,
          len: 10.5,
          widRatio: 0.36,
          height: 2.1,
          color: "funnel",
        },
        {
          kind: "box",
          mountOn: "engineCasing",
          xRatio: -0.02,
          yRatio: 0.11,
          mirrorY: true,
          len: 3.8,
          wid: 1.4,
          height: 1.1,
          color: "barbette",
        },
        {
          kind: "torpedoPod",
          xRatio: -0.08,
          yRatio: 0.34,
          mirrorY: true,
          tubeLen: 14.0,
          tubeDia: 1.65,
          tubeCount: 2,
          yawDeg: 9.2,
        },
        {
          kind: "breakwater",
          xRatio: 0.32,
          halfSpanWidRatio: 0.22,
        },
        {
          kind: "box",
          xRatio: -0.41,
          yRatio: 0.2,
          mirrorY: true,
          len: 5.5,
          wid: 2.2,
          height: 1.2,
          color: "barbette",
        },
      ],
    },
  },
  // 护航舰 (DE)：舰体更大、更耐打，三门炮（前背负双联两座 + 舰尾副炮），鱼雷数量与鱼雷艇一致
  frigate: {
    schemaVersion: 1,
    id: "frigate",
    code: "DE",
    nameKey: "ship.class.frigate",
    actionType: "frigate",
    baseColors: { light: "#ffb86b", dark: "#b85c2a" },
    len: 156,
    wid: 32,
    maxHp: 360,
    // 标准巡航基准 0.50 × 0.72 = 0.36；重甲炮台舰更慢
    cruiseFactor: 0.36,
    cost: 15,
    // 护航舰保留标准射速
    gunCooldownFactor: 1,
    turrets: [
      { offsetRatio: 0.325, scale: 1, variant: "twin", halfArcDeg: 126, turnRateScale: 0.9 },
      { offsetRatio: 0.21, scale: 0.92, variant: "twin", halfArcDeg: 126, turnRateScale: 0.9, zLift: 3.4, pedestal: "auto" },
      { offsetRatio: -0.375, scale: 0.85, variant: "light", halfArcDeg: 126, turnRateScale: 1.8, facing: "aft" },
    ],
    torpedoSalvoMin: 3,
    torpedoSalvoMax: 5,
    sinkDuration: 7,
    hull: {
      bowLength: 38,
      sternLength: 26,
      sternWidthRatio: 0.62,
      forecastle: { startXRatio: 0.13, height: 1.8 },
      draft: 2.5,
      waterlineHeight: 0.6,
      freeboard: 7.2,
      deckThick: 0.9,
      barbetteHeight: 1.8,
      turretRadius: 7.8,
      turretBarrelLen: 18.0,
      modules: [
        // 舯部紧凑一体上层建筑基座（连接舰桥、烟囱与后甲板室；前 B 炮塔背负座台由 pedestal: "auto" 自动生成）
        {
          id: "midDeck",
          kind: "box",
          xRatio: -0.06,
          lenRatio: 0.34,
          widRatio: 0.54,
          height: 2.0,
          color: "bridge",
        },
        {
          id: "bridge",
          kind: "bridge",
          mountOn: "midDeck",
          xRatio: 0.12,
          lenRatio: 0.12,
          widRatio: 0.5,
          height: 8.2,
          tier1Ratio: 0.52,
          wings: { lenScale: 0.45, widRatio: 0.74, height: 1.05, xShiftRatio: 0.08, zOffset: 0.38 },
          tier2: { lenScale: 0.64, widScale: 0.7, xShiftRatio: 0.06 },
        },
        {
          kind: "box",
          mountOn: "bridge",
          xRatio: 0.02,
          len: 4.0,
          wid: 3.2,
          height: 1.5,
          color: "roof",
        },
        {
          kind: "mast",
          mountOn: "bridge",
          xRatio: -0.014,
          height: 7.8,
          baseDia: 1.7,
          yardWidRatio: 0.44,
        },
        {
          kind: "funnel",
          mountOn: "midDeck",
          xRatio: -0.015,
          widRatio: 0.25,
          height: 7.2,
          capHeight: 0.85,
          capZOffset: 0.32,
          rakeDeg: 4.6,
        },
        {
          id: "aftHouse",
          kind: "box",
          mountOn: "midDeck",
          xRatio: -0.135,
          lenRatio: 0.095,
          widRatio: 0.44,
          height: 3.2,
          color: "bridge",
        },
        {
          kind: "mast",
          mountOn: "aftHouse",
          xRatio: 0,
          height: 4.6,
          baseDia: 1.2,
          yardWidRatio: 0.28,
        },
        {
          kind: "torpedoPod",
          xRatio: -0.15,
          yRatio: 0.36,
          mirrorY: true,
          tubeLen: 14.2,
          tubeDia: 1.35,
          tubeCount: 3,
          yawDeg: 8,
        },
        {
          kind: "box",
          xRatio: 0.0,
          yRatio: 0.37,
          mirrorY: true,
          len: 9.0,
          wid: 2.8,
          height: 1.9,
          zLift: 1.2,
          color: "lifeboat",
        },
        {
          kind: "breakwater",
          xRatio: 0.395,
          halfSpanWidRatio: 0.21,
        },
        {
          kind: "box",
          xRatio: -0.455,
          len: 10,
          widRatio: 0.42,
          height: 0.45,
          zLift: 0.22,
          color: "barbette",
        },
        {
          kind: "box",
          xRatio: -0.44,
          yRatio: 0.2,
          mirrorY: true,
          len: 7.5,
          wid: 2.4,
          height: 1.5,
          color: "barbette",
        },
      ],
    },
  },
  // 驱逐舰（参考二战美国海军弗莱彻级 Fletcher-class）：修长高速，5 门 127mm/38 单装炮，双座五联装鱼雷管
  destroyer: {
    schemaVersion: 1,
    id: "destroyer",
    code: "DD",
    nameKey: "ship.class.destroyer",
    actionType: "destroyer",
    baseColors: { light: "#9cc9ff", dark: "#2a5d99" },
    // 弗莱彻级修长比例（略缩短收窄）：长宽比 5.54（对比护航舰 150×36 / 鱼雷艇 100×26）
    len: 194,
    wid: 35,
    maxHp: 520,
    // 驱逐舰高速机动：标准巡航基准 0.50 × 0.88 = 0.44（介于鱼雷艇 0.50 与护航舰 0.36 之间）
    cruiseFactor: 0.44,
    cost: 25,
    // 5 门 127mm/38 单装炮
    gunCooldownFactor: 1.0,
    // 历史弗莱彻级 5 门 Mark 30 127mm/38 单装炮：
    // 1(A) 前甲板，2(B) 前背负高台，3(Q) 与 4(X) 同在后高台，5(Y) 舰尾甲板
    turrets: [
      // 1号 (A)：舰首主甲板
      { offsetRatio: 0.345, scale: 0.92, variant: "single127", halfArcDeg: 126, turnRateScale: 1.05 },
      // 2号 (B)：舰首背负式高位炮塔（自动生成下方装甲座台）
      { offsetRatio: 0.245, scale: 0.92, variant: "single127", halfArcDeg: 126, turnRateScale: 1.05, zLift: 3.8, pedestal: "auto" },
      // 3号 (Q)：直接挂载于后高台 aftHouse 顶面前段（自动继承后高台高度）
      { offsetRatio: -0.205, scale: 0.92, variant: "single127", halfArcDeg: 126, turnRateScale: 1.05, mountOn: "aftHouse" },
      // 4号 (X)：直接挂载于后高台 aftHouse 顶面后段
      { offsetRatio: -0.315, scale: 0.92, variant: "single127", halfArcDeg: 126, turnRateScale: 1.05, facing: "aft", mountOn: "aftHouse" },
      // 5号 (Y)：舰尾主甲板
      { offsetRatio: -0.41, scale: 0.92, variant: "single127", halfArcDeg: 126, turnRateScale: 1.05, facing: "aft" },
    ],
    // 双座五联装鱼雷发射管
    torpedoSalvoMin: 4,
    torpedoSalvoMax: 6,
    sinkDuration: 8.0,
    hull: {
      bowLength: 42,
      sternLength: 34,
      sternWidthRatio: 0.54,
      forecastle: { startXRatio: 0.19, height: 1.6 },
      draft: 2.7,
      waterlineHeight: 0.65,
      freeboard: 6.4,
      deckThick: 0.95,
      barbetteHeight: 1.7,
      turretRadius: 7.3,
      turretBarrelLen: 17.0,
      modules: [
        // 1. 前阶梯式方正舰桥 + 露天翼桥 + Mk 37 指挥仪
        {
          id: "bridge",
          kind: "bridge",
          xRatio: 0.145,
          lenRatio: 0.095,
          widRatio: 0.56,
          height: 10.6,
          tier1Ratio: 0.5,
          wings: { lenScale: 0.44, widRatio: 0.82, height: 1.15, xShiftRatio: 0.08, zOffset: 0.42 },
          tier2: { lenScale: 0.62, widScale: 0.68, xShiftRatio: 0.05 },
        },
        {
          kind: "box",
          mountOn: "bridge",
          xRatio: 0.018,
          len: 4.4,
          wid: 3.3,
          height: 1.8,
          color: "roof",
        },
        // 2. 高大前主桅（挂载长旒）
        {
          kind: "mast",
          mountOn: "bridge",
          xRatio: -0.015,
          height: 10.6,
          baseDia: 1.8,
          yardWidRatio: 0.46,
        },
        // 3. 标志性微后倾双烟囱（前高后略矮）
        {
          kind: "funnel",
          xRatio: 0.05,
          widRatio: 0.22,
          height: 8.2,
          capHeight: 0.9,
          capZOffset: 0.34,
          rakeDeg: 6.9,
        },
        {
          kind: "funnel",
          xRatio: -0.06,
          widRatio: 0.21,
          height: 7.5,
          capHeight: 0.85,
          capZOffset: 0.3,
          rakeDeg: 6.9,
        },
        // 4. 舰中线双座五联装鱼雷发射管（微偏角强化五联轮廓辨识）
        {
          kind: "torpedoPod",
          xRatio: -0.005,
          yRatio: 0,
          mirrorY: false,
          tubeLen: 11.4,
          tubeDia: 1.18,
          tubeCount: 5,
          yawDeg: 12.6,
        },
        {
          kind: "torpedoPod",
          xRatio: -0.116,
          yRatio: 0,
          mirrorY: false,
          tubeLen: 11.0,
          tubeDia: 1.15,
          tubeCount: 5,
          yawDeg: -12.6,
        },
        // 5. 舯部双侧防空炮座 / 救生艇
        {
          kind: "box",
          xRatio: -0.055,
          yRatio: 0.37,
          mirrorY: true,
          len: 7.6,
          wid: 3.2,
          height: 1.3,
          color: "barbette",
        },
        {
          kind: "box",
          xRatio: -0.105,
          yRatio: 0.38,
          mirrorY: true,
          len: 9.2,
          wid: 2.8,
          height: 1.85,
          zLift: 1.15,
          color: "lifeboat",
        },
        // 6. 后高台（承载 3 号 Q、4 号 X 炮塔）+ 纤细后副桅（前 2 号 B 炮塔座台由 pedestal: "auto" 自动生成）
        {
          id: "aftHouse",
          kind: "box",
          xRatio: -0.263,
          lenRatio: 0.21,
          widRatio: 0.56,
          height: 4.2,
          color: "bridge",
        },
        {
          id: "ensignMast",
          kind: "mast",
          mountOn: "aftHouse",
          xRatio: 0.004,
          height: 9.6,
          baseDia: 1.35,
          yardWidRatio: 0.26,
        },
        // 8. 舰首 V 形防浪板
        {
          kind: "breakwater",
          xRatio: 0.415,
          halfSpanWidRatio: 0.22,
        },
        // 9. 舰尾深水炸弹投放滑轨
        {
          kind: "box",
          xRatio: -0.465,
          yRatio: 0.17,
          mirrorY: true,
          len: 7.5,
          wid: 2.2,
          height: 1.4,
          color: "barbette",
        },
      ],
    },
  },
  lightCruiser: LIGHT_CRUISER_SPEC,
  heavyCruiser: HEAVY_CRUISER_SPEC,
};

/** 运行时舰种注册表（初始包含内置舰种，支持编辑器注册/更新自定义舰种） */
const shipClassRegistry = new Map<string, ShipClassSpec>([
  ["torpedoBoat", SHIP_CLASS_SPECS.torpedoBoat],
  ["frigate", SHIP_CLASS_SPECS.frigate],
  ["destroyer", SHIP_CLASS_SPECS.destroyer],
  ["lightCruiser", SHIP_CLASS_SPECS.lightCruiser],
  ["heavyCruiser", SHIP_CLASS_SPECS.heavyCruiser],
]);

/** 全部内置舰种（按展示顺序） */
export const SHIP_CLASS_IDS: BuiltinShipClassId[] = ["torpedoBoat", "frigate", "destroyer", "lightCruiser", "heavyCruiser"];

export function isBuiltinShipClass(id: string): id is BuiltinShipClassId {
  return id === "torpedoBoat" || id === "frigate" || id === "destroyer" || id === "lightCruiser" || id === "heavyCruiser";
}

/** 注册或覆盖一个舰种配置（供编辑器或自定义预设使用） */
export function registerShipClass(spec: ShipClassSpec): void {
  shipClassRegistry.set(spec.id, spec);
}

/** 注销自定义舰种（内置舰种不可注销） */
export function unregisterShipClass(id: ShipClassId): boolean {
  if (isBuiltinShipClass(id)) return false;
  return shipClassRegistry.delete(id);
}

/** 判断舰种标识是否已注册 */
export function hasShipClass(id: string): id is ShipClassId {
  return shipClassRegistry.has(id);
}

/** 获取全部已注册舰种 id（内置顺序优先，后接自定义舰种） */
export function getShipClassIds(): ShipClassId[] {
  return [...shipClassRegistry.keys()];
}

/** 取舰种参数；未知 id 时安全回落到 torpedoBoat */
export function getShipClassSpec(id: ShipClassId): ShipClassSpec {
  return shipClassRegistry.get(id) ?? SHIP_CLASS_SPECS.torpedoBoat;
}

/** 取舰种编队预算造价（缺省 10） */
export function getShipClassCost(id: ShipClassId): number {
  return getShipClassSpec(id).cost ?? 10;
}

/** 取舰种简称代号（如 PT / DE / DD / CL / CA）；未指定时按行为模板回落 */
export function getShipClassCode(id: ShipClassId): string {
  const spec = getShipClassSpec(id);
  if (spec.code) return spec.code;
  if (spec.actionType === "heavyCruiser") return "CA";
  if (spec.actionType === "destroyer") return "DD";
  return spec.actionType === "frigate" ? "DE" : "PT";
}
