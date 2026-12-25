// 巡洋舰级（克利夫兰级轻巡 / 巴尔的摩级重巡）完整参数与 3D 舰体配置，从 ship-class.ts 拆出以保持单文件精简。
import { P } from "../game/utils";
import type { ShipClassSpec } from "./ship-class";

const DEFAULT_TURRET_HALF_ARC = Math.PI * 0.7;

// 轻巡洋舰（参考二战美国海军克利夫兰级 Cleveland-class）：4 座 152mm 三联装主炮（AB-XY 背负式），无鱼雷，中远程火力核心
export const LIGHT_CRUISER_SPEC: ShipClassSpec = {
  id: "lightCruiser",
  code: "CL",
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
      // 2. 轻巡三脚前主桅（瞭望平台 + 双层横桁 + 对空/对海雷达，挂载长旒）
      {
        kind: "mast",
        mountOn: "bridge",
        xRatio: -0.016,
        height: 14.5,
        baseDia: 2.2,
        yardWidRatio: 0.46,
        style: "cruiserFore",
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
        id: "ensignMast",
        kind: "mast",
        mountOn: "aftHouse",
        xRatio: 0.01,
        height: 10.2,
        baseDia: 1.65,
        yardWidRatio: 0.34,
        style: "cruiserAft",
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
};

// 重巡洋舰（参考二战美国海军巴尔的摩级 Baltimore-class）：
// 3 座 203mm/55 三联装主炮（前 A-B 背负 + 后 X，共 9 管）、无鱼雷、6 座双联 127mm 装饰副炮群与双水上机；
// 理论 DPS 略低于轻巡，但凭借更远射程、厚重舰体以及「首轮试射 → 次轮校射收束」散布机制在中远程压制轻巡。
export const HEAVY_CRUISER_SPEC: ShipClassSpec = {
  id: "heavyCruiser",
  code: "CA",
  nameKey: "ship.class.heavyCruiser",
  actionType: "frigate",
  baseColors: { light: "#c9a7ff", dark: "#5b3b96" },
  // 较克利夫兰级轻巡（272×44）大一档，长宽比 6.20，保留舰体修长与重巡压迫感
  len: 316,
  wid: 51,
  maxHp: 1550,
  // 稳重巡航：略慢于轻巡（0.78x），快于护卫舰（0.72x）
  cruiseFactor: P.normalFactor * 0.74,
  cost: 50,
  gunCooldownFactor: 1.0,
  // 巴尔的摩级远程雷达/光学火控校射：第 1 轮试射散布 1.45x（偏散），第 2 轮收束至 0.52x，第 3 轮起锁定 0.34x
  rangingScatterMultipliers: [1.45, 0.52, 0.34],
  // 历史巴尔的摩级 A-B / X 布局：前背负两座 + 后单座 8"/55 Mark 15 203mm 三联装主炮（全舰 9 管）
  turrets: [
    // 1号 (A)：舰首首楼甲板
    { offsetRatio: 0.315, scale: 1.0, variant: "triple203", halfArc: DEFAULT_TURRET_HALF_ARC, turnRateScale: 0.62 },
    // 2号 (B)：舰首背负高位炮塔
    { offsetRatio: 0.185, scale: 1.0, variant: "triple203", halfArc: DEFAULT_TURRET_HALF_ARC, turnRateScale: 0.62, zLift: 6.4 },
    // 3号 (X)：舰尾背负炮塔（留出宽敞舰尾航空作业甲板）
    { offsetRatio: -0.335, scale: 1.0, variant: "triple203", halfArc: DEFAULT_TURRET_HALF_ARC, turnRateScale: 0.62, facing: "aft", zLift: 3.4 },
  ],
  // 历史巴尔的摩级不装备鱼雷
  torpedoSalvoMin: 0,
  torpedoSalvoMax: 0,
  sinkDuration: 12.0,
  hull: {
    bowLength: 68,
    sternLength: 52,
    sternWidthRatio: 0.54,
    forecastle: { startXRatio: 0.135, height: 2.3 },
    draft: 4.1,
    waterlineHeight: 0.9,
    freeboard: 10.2,
    deckThick: 1.25,
    barbetteHeight: 2.5,
    turretRadius: 9.6,
    turretBarrelLen: 24.5,
    modules: [
      // 0. 通长厚重舯部上层建筑基座（整合前舰桥、双烟囱、防空平台与后指挥塔）
      {
        id: "midDeck",
        kind: "box",
        xRatio: -0.065,
        lenRatio: 0.36,
        widRatio: 0.6,
        height: 3.6,
        color: "bridge",
      },
      // 1. 巴尔的摩级标志性前中线背负 127mm 双联副炮（位于 B 炮塔与前舰桥之间）
      {
        id: "fwdSecPlinth",
        kind: "box",
        mountOn: "midDeck",
        xRatio: 0.16,
        len: 12.5,
        widRatio: 0.3,
        height: 1.8,
        color: "bridge",
      },
      {
        kind: "secondaryTurret",
        mountOn: "fwdSecPlinth",
        xRatio: 0,
        radius: 4.0,
        barrelLen: 8.4,
        yawRad: 0,
      },
      // 2. 高大厚重阶梯式重巡前舰桥 + 宽阔露天翼桥 + 前 Mk 37 主炮指挥仪
      {
        id: "bridge",
        kind: "bridge",
        mountOn: "midDeck",
        xRatio: 0.088,
        lenRatio: 0.088,
        widRatio: 0.5,
        height: 14.5,
        tier1Ratio: 0.46,
        wings: { lenScale: 0.48, widRatio: 0.78, height: 1.5, xShiftRatio: 0.08, zOffset: 0.55 },
        tier2: { lenScale: 0.64, widScale: 0.7, xShiftRatio: 0.05 },
      },
      {
        kind: "box",
        mountOn: "bridge",
        xRatio: 0.014,
        len: 6.4,
        wid: 5.0,
        height: 2.6,
        color: "roof",
      },
      // 3. 重巡重型三脚塔桅（双层装甲平台 + 探照灯/火控室 + 三层横桁 + SK 大型网框对空雷达，挂载长旒）
      {
        kind: "mast",
        mountOn: "bridge",
        xRatio: -0.015,
        height: 17.5,
        baseDia: 2.6,
        yardWidRatio: 0.48,
        style: "heavyCruiserFore",
      },
      // 4. 巴尔的摩级标志性紧凑双烟囱 + 烟囱间中线防空/探照灯平台
      {
        kind: "funnel",
        mountOn: "midDeck",
        xRatio: 0.008,
        widRatio: 0.21,
        height: 11.2,
        capHeight: 1.25,
        capZOffset: 0.44,
        rakeRad: 0.09,
      },
      {
        kind: "box",
        mountOn: "midDeck",
        xRatio: -0.032,
        len: 11.0,
        widRatio: 0.34,
        height: 2.4,
        color: "barbette",
      },
      {
        kind: "funnel",
        mountOn: "midDeck",
        xRatio: -0.072,
        widRatio: 0.2,
        height: 10.6,
        capHeight: 1.2,
        capZOffset: 0.42,
        rakeRad: 0.09,
      },
      // 5. 舯部双舷四座双联 127mm 副炮（与前后中线两座组成经典六角 6×2 副炮群，纯视觉造型）
      {
        kind: "secondaryTurret",
        xRatio: 0.005,
        yRatio: 0.37,
        mirrorY: true,
        radius: 4.1,
        barrelLen: 8.6,
        yawRad: 0.34,
      },
      {
        kind: "secondaryTurret",
        xRatio: -0.125,
        yRatio: 0.37,
        mirrorY: true,
        radius: 4.1,
        barrelLen: 8.6,
        yawRad: Math.PI - 0.34,
      },
      // 前舰桥两侧 40mm 博福斯防空炮座 + 舯部救生艇
      {
        kind: "box",
        xRatio: 0.06,
        yRatio: 0.35,
        mirrorY: true,
        len: 6.2,
        wid: 5.2,
        height: 1.8,
        color: "barbette",
      },
      {
        kind: "box",
        mountOn: "midDeck",
        xRatio: -0.032,
        yRatio: 0.23,
        mirrorY: true,
        len: 11.5,
        wid: 3.5,
        height: 2.2,
        zLift: 1.1,
        color: "lifeboat",
      },
      // 6. 前 2 号 (B) 203mm 主炮塔背负座台
      {
        kind: "box",
        xRatio: 0.185,
        len: 21.5,
        widRatio: 0.45,
        height: 6.0,
        color: "bridge",
      },
      // 7. 后舰桥指挥塔 + 后 Mk 37 指挥仪 + 后副桅（承载军舰旗）
      {
        id: "aftHouse",
        kind: "box",
        mountOn: "midDeck",
        xRatio: -0.122,
        lenRatio: 0.072,
        widRatio: 0.46,
        height: 7.4,
        color: "bridge",
      },
      {
        kind: "box",
        mountOn: "aftHouse",
        xRatio: -0.006,
        len: 5.4,
        wid: 4.2,
        height: 2.2,
        color: "roof",
      },
      {
        id: "ensignMast",
        kind: "mast",
        mountOn: "aftHouse",
        xRatio: 0.01,
        height: 12.6,
        baseDia: 1.95,
        yardWidRatio: 0.38,
        style: "heavyCruiserAft",
      },
      // 8. 后中线背负 127mm 双联副炮（位于后舰桥与 X 炮塔之间）
      {
        id: "aftSecPlinth",
        kind: "box",
        xRatio: -0.242,
        len: 13.0,
        widRatio: 0.34,
        height: 4.6,
        color: "bridge",
      },
      {
        kind: "secondaryTurret",
        mountOn: "aftSecPlinth",
        xRatio: 0,
        radius: 4.0,
        barrelLen: 8.4,
        yawRad: Math.PI,
      },
      // 9. 后 3 号 (X) 203mm 主炮塔低矮背负座台
      {
        kind: "box",
        xRatio: -0.335,
        len: 21.5,
        widRatio: 0.44,
        height: 3.0,
        color: "bridge",
      },
      // 10. 舰首 V 形防浪板
      {
        kind: "breakwater",
        xRatio: 0.415,
        halfSpanWidRatio: 0.22,
      },
      // 11. 舰尾宽敞航空甲板：左右双弹射滑轨、两架水上侦察机与舰尾回收吊车基座
      {
        kind: "box",
        xRatio: -0.45,
        yRatio: 0.21,
        mirrorY: true,
        len: 12.0,
        wid: 2.8,
        height: 1.5,
        color: "barbette",
      },
      {
        kind: "floatplane",
        xRatio: -0.446,
        yRatio: 0.21,
        scale: 13.5,
        yawRad: 0.34,
      },
      {
        kind: "floatplane",
        xRatio: -0.446,
        yRatio: -0.21,
        scale: 13.5,
        yawRad: -0.34,
      },
      {
        kind: "box",
        xRatio: -0.486,
        yRatio: 0,
        len: 6.0,
        wid: 3.6,
        height: 2.4,
        color: "barbette",
      },
    ],
  },
};
