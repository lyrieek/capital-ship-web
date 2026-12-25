// 舰种（舰级）数据表与运行时注册表：尺寸、生命值、3D 舰体结构、炮塔布局与鱼雷齐射数量集中在这里。
// 具体舰船类（TorpedoBoat / Frigate）与未来自定义舰船预设均通过同一份 ShipClassSpec 驱动，
// 数值平衡、3D 渲染、调试页展示和后续舰船编辑器都读同一份配置。
import { P } from "../game/utils";
import type { ShipHullSpec } from "./hull-spec";

/** 内置基础舰种 */
export type BuiltinShipClassId = "torpedoBoat" | "frigate" | "destroyer" | "lightCruiser";

/** 舰种标识：支持内置舰种与编辑器注册的自定义舰种 */
export type ShipClassId = string;

/** 舰种行为 AI 模板类型 */
export type ShipActionType = "torpedoBoat" | "frigate";

/** 默认炮塔半射界：126°（单侧），对应后方/前方 30% 盲区 */
export const DEFAULT_TURRET_HALF_ARC = Math.PI * 0.7;

/** 炮塔样式：heavy=102mm炮，twin=114mm双联炮，light=76mm炮，single127=127mm单装炮，twin127=127mm双联炮，triple152=152mm三联炮 */
export type ShipTurretVariant = "heavy" | "twin" | "light" | "single127" | "twin127" | "triple152";

/** 单个炮塔在舰体上的安装位置 */
export interface ShipTurretSpec {
  /** 沿舰体本地 X 轴的位置比例：+ 舰首，- 舰尾；实际偏移 = 比例 × 舰长 */
  offsetRatio: number;
  /** 相对主炮塔的缩放 */
  scale: number;
  /** 炮塔样式，缺省按 scale >= 0.9 推算 */
  variant?: ShipTurretVariant;
  /** 单侧最大偏转角（弧度，相对停靠朝向），缺省 DEFAULT_TURRET_HALF_ARC */
  halfArc?: number;
  /** 炮塔转速倍率（相对 P.turretTurnRate），小炮更快、双联重炮略慢 */
  turnRateScale?: number;
  /** 非交战时的停靠朝向：缺省朝舰首；舰尾炮通常朝后 */
  facing?: "forward" | "aft";
  /** 相对甲板标准炮圈顶面的额外抬升高度（世界单位，shipSize = 1 时，用于背负式高炮塔） */
  zLift?: number;
}

/** 炮塔在舰体本地坐标系下的停靠朝向（0=舰首，PI=舰尾） */
export function turretRestAngle(mount: ShipTurretSpec): number {
  return mount.facing === "aft" ? Math.PI : 0;
}

/** 一种舰船的完整参数 */
export interface ShipClassSpec {
  /** 舰种标识 */
  id: ShipClassId;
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
    id: "torpedoBoat",
    nameKey: "ship.class.torpedoBoat",
    actionType: "torpedoBoat",
    baseColors: { light: "#7cc4ff", dark: "#1d5c9e" },
    len: 100,
    wid: 26,
    maxHp: 150,
    cruiseFactor: P.normalFactor,
    cost: 10,
    // 鱼雷艇靠雷击爆发，主炮射速只有标准的一半
    gunCooldownFactor: 2,
    turrets: [
      { offsetRatio: 0.186, scale: 1, variant: "heavy", halfArc: DEFAULT_TURRET_HALF_ARC, turnRateScale: 1 },
      { offsetRatio: -0.27, scale: 0.72, variant: "light", halfArc: DEFAULT_TURRET_HALF_ARC, turnRateScale: 1.8, facing: "aft" },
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
          yawRad: 0.16,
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
  // 护卫舰：舰体更大、更耐打，三门炮（前背负双联两座 + 舰尾副炮），鱼雷数量与鱼雷艇一致
  frigate: {
    id: "frigate",
    nameKey: "ship.class.frigate",
    actionType: "frigate",
    baseColors: { light: "#ffb86b", dark: "#b85c2a" },
    len: 156,
    wid: 32,
    maxHp: 360,
    // 原 0.9，再降低 20% → 0.72；重甲炮台舰更慢
    cruiseFactor: P.normalFactor * 0.9 * 0.8,
    cost: 15,
    // 护卫舰保留标准射速
    gunCooldownFactor: 1,
    turrets: [
      { offsetRatio: 0.325, scale: 1, variant: "twin", halfArc: DEFAULT_TURRET_HALF_ARC, turnRateScale: 0.9 },
      { offsetRatio: 0.21, scale: 0.92, variant: "twin", halfArc: DEFAULT_TURRET_HALF_ARC, turnRateScale: 0.9, zLift: 3.4 },
      { offsetRatio: -0.375, scale: 0.85, variant: "light", halfArc: DEFAULT_TURRET_HALF_ARC, turnRateScale: 1.8, facing: "aft" },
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
        // 前 B 炮塔背负座台
        {
          kind: "box",
          xRatio: 0.21,
          len: 14.0,
          widRatio: 0.46,
          height: 3.1,
          color: "bridge",
        },
        // 舯部紧凑一体上层建筑基座（连接舰桥、烟囱与后甲板室）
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
          rakeRad: 0.08,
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
          yawRad: 0.14,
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
    id: "destroyer",
    nameKey: "ship.class.destroyer",
    actionType: "frigate",
    baseColors: { light: "#9cc9ff", dark: "#2a5d99" },
    // 弗莱彻级修长比例（略缩短收窄）：长宽比 5.54（对比护卫舰 150×36 / 鱼雷艇 100×26）
    len: 194,
    wid: 35,
    maxHp: 520,
    // 驱逐舰高速机动：介于鱼雷艇（1.0x）与护卫舰（0.72x）之间
    cruiseFactor: P.normalFactor * 0.88,
    cost: 25,
    // 5 门 127mm/38 单装炮
    gunCooldownFactor: 1.0,
    // 历史弗莱彻级 5 门 Mark 30 127mm/38 单装炮：
    // 1(A) 前甲板，2(B) 前背负高台，3(Q) 与 4(X) 同在后高台，5(Y) 舰尾甲板
    turrets: [
      // 1号 (A)：舰首主甲板
      { offsetRatio: 0.345, scale: 0.92, variant: "single127", halfArc: DEFAULT_TURRET_HALF_ARC, turnRateScale: 1.05 },
      // 2号 (B)：舰首背负式高位炮塔
      { offsetRatio: 0.245, scale: 0.92, variant: "single127", halfArc: DEFAULT_TURRET_HALF_ARC, turnRateScale: 1.05, zLift: 3.8 },
      // 3号 (Q)：后高台前段（与前两门一致朝前，无 facing: "aft"）
      { offsetRatio: -0.205, scale: 0.92, variant: "single127", halfArc: DEFAULT_TURRET_HALF_ARC, turnRateScale: 1.05, zLift: 4.2 },
      // 4号 (X)：后高台后段
      { offsetRatio: -0.315, scale: 0.92, variant: "single127", halfArc: DEFAULT_TURRET_HALF_ARC, turnRateScale: 1.05, facing: "aft", zLift: 4.2 },
      // 5号 (Y)：舰尾主甲板
      { offsetRatio: -0.41, scale: 0.92, variant: "single127", halfArc: DEFAULT_TURRET_HALF_ARC, turnRateScale: 1.05, facing: "aft" },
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
          rakeRad: 0.12,
        },
        {
          kind: "funnel",
          xRatio: -0.06,
          widRatio: 0.21,
          height: 7.5,
          capHeight: 0.85,
          capZOffset: 0.3,
          rakeRad: 0.12,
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
          yawRad: 0.22,
        },
        {
          kind: "torpedoPod",
          xRatio: -0.116,
          yRatio: 0,
          mirrorY: false,
          tubeLen: 11.0,
          tubeDia: 1.15,
          tubeCount: 5,
          yawRad: -0.22,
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
        // 6. 前 2 号 (B) 炮塔背负座台
        {
          kind: "box",
          xRatio: 0.245,
          len: 14.0,
          widRatio: 0.46,
          height: 3.4,
          color: "bridge",
        },
        // 7. 后高台（承载 3 号 Q、4 号 X 炮塔）+ 纤细后副桅（直接承载军舰旗，去除笨重方柱）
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
  // 轻巡洋舰（参考二战美国海军克利夫兰级 Cleveland-class）：4 座 152mm 三联装主炮（AB-XY 背负式），无鱼雷，中远程火力核心
  lightCruiser: {
    id: "lightCruiser",
    nameKey: "ship.class.lightCruiser",
    actionType: "frigate",
    baseColors: { light: "#ffd27d", dark: "#9c6322" },
    // 较弗莱彻级驱逐舰（194×35）大一圈，长宽比 6.18 更修长优雅
    len: 272,
    wid: 44,
    maxHp: 1000,
    // 稳健巡航：略慢于驱逐舰（0.88x），略快于护卫舰（0.72x）
    cruiseFactor: P.normalFactor * 0.78,
    cost: 40,
    gunCooldownFactor: 1.0,
    // 克利夫兰级 AB-XY 背负式 4 座 6"/47 Mark 16 152mm 三联装主炮（全舰 12 管齐射）
    turrets: [
      // 1号 (A)：舰首主甲板
      { offsetRatio: 0.31, scale: 1.0, variant: "triple152", halfArc: DEFAULT_TURRET_HALF_ARC, turnRateScale: 0.78 },
      // 2号 (B)：舰首背负高位炮塔
      { offsetRatio: 0.195, scale: 1.0, variant: "triple152", halfArc: DEFAULT_TURRET_HALF_ARC, turnRateScale: 0.78, zLift: 5.0 },
      // 3号 (X)：舰尾背负高位炮塔
      { offsetRatio: -0.28, scale: 1.0, variant: "triple152", halfArc: DEFAULT_TURRET_HALF_ARC, turnRateScale: 0.78, facing: "aft", zLift: 5.0 },
      // 4号 (Y)：舰尾主甲板
      { offsetRatio: -0.39, scale: 1.0, variant: "triple152", halfArc: DEFAULT_TURRET_HALF_ARC, turnRateScale: 0.78, facing: "aft" },
    ],
    // 历史克利夫兰级不装备鱼雷
    torpedoSalvoMin: 0,
    torpedoSalvoMax: 0,
    sinkDuration: 10.0,
    hull: {
      bowLength: 58,
      sternLength: 46,
      sternWidthRatio: 0.5,
      forecastle: { startXRatio: 0.13, height: 2.0 },
      draft: 3.5,
      waterlineHeight: 0.8,
      freeboard: 8.8,
      deckThick: 1.1,
      barbetteHeight: 2.1,
      turretRadius: 8.3,
      turretBarrelLen: 20.5,
      modules: [
        // 0. 通长舯部上层建筑基座（将前舰桥、双烟囱、后舰桥连成厚重巡洋舰核心群）
        {
          id: "midDeck",
          kind: "box",
          xRatio: -0.055,
          lenRatio: 0.34,
          widRatio: 0.58,
          height: 3.0,
          color: "bridge",
        },
        // 1. 前阶梯式高大舰桥 + 露天翼桥 + Mk 37 主炮指挥仪
        {
          id: "bridge",
          kind: "bridge",
          mountOn: "midDeck",
          xRatio: 0.125,
          lenRatio: 0.092,
          widRatio: 0.48,
          height: 12.2,
          tier1Ratio: 0.48,
          wings: { lenScale: 0.46, widRatio: 0.76, height: 1.35, xShiftRatio: 0.08, zOffset: 0.5 },
          tier2: { lenScale: 0.62, widScale: 0.68, xShiftRatio: 0.05 },
        },
        {
          kind: "box",
          mountOn: "bridge",
          xRatio: 0.015,
          len: 5.6,
          wid: 4.4,
          height: 2.2,
          color: "roof",
        },
        // 2. 高大前主桅（挂载长旒）
        {
          kind: "mast",
          mountOn: "bridge",
          xRatio: -0.016,
          height: 13.0,
          baseDia: 2.2,
          yardWidRatio: 0.44,
        },
        // 3. 克利夫兰级标志性微后倾双烟囱
        {
          kind: "funnel",
          mountOn: "midDeck",
          xRatio: 0.038,
          widRatio: 0.2,
          height: 9.6,
          capHeight: 1.05,
          capZOffset: 0.38,
          rakeRad: 0.08,
        },
        {
          kind: "funnel",
          mountOn: "midDeck",
          xRatio: -0.055,
          widRatio: 0.19,
          height: 9.0,
          capHeight: 1.0,
          capZOffset: 0.35,
          rakeRad: 0.08,
        },
        // 4. 舯部双舷四座双联 127mm 高平两用副炮造型（小炮管、高仰角、贴合船身纵轴）+ 舰载小艇
        {
          kind: "secondaryTurret",
          xRatio: 0.015,
          yRatio: 0.36,
          mirrorY: true,
          radius: 3.8,
          barrelLen: 7.8,
          yawRad: 0.32,
        },
        {
          kind: "secondaryTurret",
          xRatio: -0.115,
          yRatio: 0.36,
          mirrorY: true,
          radius: 3.8,
          barrelLen: 7.8,
          yawRad: Math.PI - 0.32,
        },
        {
          kind: "box",
          mountOn: "midDeck",
          xRatio: -0.008,
          yRatio: 0.21,
          mirrorY: true,
          len: 10.0,
          wid: 3.2,
          height: 2.0,
          zLift: 1.1,
          color: "lifeboat",
        },
        // 5. 前 2 号 (B) 炮塔背负座台
        {
          kind: "box",
          xRatio: 0.195,
          len: 18.5,
          widRatio: 0.44,
          height: 4.6,
          color: "bridge",
        },
        // 6. 后舰桥指挥塔 + 后指挥仪 + 后桅（承载军舰旗）
        {
          id: "aftHouse",
          kind: "box",
          mountOn: "midDeck",
          xRatio: -0.132,
          lenRatio: 0.075,
          widRatio: 0.44,
          height: 6.2,
          color: "bridge",
        },
        {
          kind: "box",
          mountOn: "aftHouse",
          xRatio: -0.008,
          len: 4.8,
          wid: 3.8,
          height: 1.9,
          color: "roof",
        },
        {
          kind: "mast",
          mountOn: "aftHouse",
          xRatio: 0.01,
          height: 9.0,
          baseDia: 1.6,
          yardWidRatio: 0.3,
        },
        // 7. 后 3 号 (X) 炮塔背负座台
        {
          kind: "box",
          xRatio: -0.28,
          len: 18.5,
          widRatio: 0.44,
          height: 4.6,
          color: "bridge",
        },
        // 8. 舰首 V 形防浪板
        {
          kind: "breakwater",
          xRatio: 0.405,
          halfSpanWidRatio: 0.22,
        },
        // 9. 舰尾水上机弹射滑轨与舰载水上侦察机
        {
          kind: "box",
          xRatio: -0.468,
          yRatio: 0.16,
          mirrorY: true,
          len: 10.5,
          wid: 2.6,
          height: 1.5,
          color: "barbette",
        },
        {
          kind: "floatplane",
          xRatio: -0.462,
          yRatio: 0.15,
          scale: 12.5,
          yawRad: 0.28,
        },
      ],
    },
  },
};

/** 运行时舰种注册表（初始包含内置舰种，支持编辑器注册/更新自定义舰种） */
const shipClassRegistry = new Map<string, ShipClassSpec>([
  ["torpedoBoat", SHIP_CLASS_SPECS.torpedoBoat],
  ["frigate", SHIP_CLASS_SPECS.frigate],
  ["destroyer", SHIP_CLASS_SPECS.destroyer],
  ["lightCruiser", SHIP_CLASS_SPECS.lightCruiser],
]);

/** 全部内置舰种（按展示顺序） */
export const SHIP_CLASS_IDS: BuiltinShipClassId[] = ["torpedoBoat", "frigate", "destroyer", "lightCruiser"];

export function isBuiltinShipClass(id: string): id is BuiltinShipClassId {
  return id === "torpedoBoat" || id === "frigate" || id === "destroyer" || id === "lightCruiser";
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
