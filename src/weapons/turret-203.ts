// 精致的巴尔的摩级（8"/55 Mark 15）203mm 三联装重巡主炮塔 3D 模型构建（支持耳轴俯仰与三管独立后坐）。
// 相比克利夫兰级 152mm 三联炮：更宽厚的倾斜前甲与折角侧颊、加高加深的尾舱配重、
// 标志性大型立体测距仪装甲耳包，以及三根更粗壮修长的 55 倍径独立炮架身管。
import { Color3, MeshBuilder, type Mesh, type Scene } from "@babylonjs/core";
import {
  makeBaseContactShadow,
  makeHorizontalBarrelCyl,
  scalePolygon,
  TURRET_BARREL_COLOR,
  TURRET_BARREL_DARK,
  TURRET_BOOT_COLOR,
  TURRET_BORE_COLOR,
  TURRET_OPTIC_LENS_COLOR,
  TURRET_STEEL_DARK,
  TURRET_STEEL_LIGHT,
  TURRET_STEEL_MID,
  TURRET_TRIM_STEEL_COLOR,
  type TurretBarrelRig,
  type TurretMeshBuilders,
} from "./turret-parts";

// 巴尔的摩级 8"/55 Mark 15 炮塔轮廓：厚重宽大的倾斜前甲 + 硬朗前肩折角 + 饱满深长尾舱配重
const BASE_HULL_POLY: readonly [number, number][] = [
  [-1.34, -0.58],
  [-1.16, -0.82],
  [0.26, -0.88],
  [0.86, -0.74],
  [1.12, -0.58],
  [1.12, 0.58],
  [0.86, 0.74],
  [0.26, 0.88],
  [-1.16, 0.82],
  [-1.34, 0.58],
];

// 中腰收窄截面：前脸明显后倾（1.12 -> 0.94），强化 8 英寸重巡厚重倾斜前装甲特征
const MID_HULL_POLY: readonly [number, number][] = [
  [-1.26, -0.53],
  [-1.08, -0.75],
  [0.22, -0.81],
  [0.75, -0.66],
  [0.94, -0.54],
  [0.94, 0.54],
  [0.75, 0.66],
  [0.22, 0.81],
  [-1.08, 0.75],
  [-1.26, 0.53],
];

// 顶甲轮廓：大倾角上部倒角收敛为平整厚实的重巡炮塔顶盖
const ROOF_HULL_POLY: readonly [number, number][] = [
  [-1.16, -0.45],
  [-0.98, -0.65],
  [0.16, -0.7],
  [0.64, -0.56],
  [0.78, -0.44],
  [0.78, 0.44],
  [0.64, 0.56],
  [0.16, 0.7],
  [-0.98, 0.65],
  [-1.16, 0.45],
];

function buildRangefinderAndOptics(
  name: string,
  scene: Scene,
  radius: number,
  w: number,
  h: number,
  bevelColor: Color3,
  b: TurretMeshBuilders,
): Mesh[] {
  // 巴尔的摩级大型立体测距仪偏置在中后部两侧，镜筒跨距更宽、装甲耳包更厚重
  const rfX = -radius * 0.34;
  const rfZ = -h * 0.68;
  const rfSpanY = radius * 2.44 * w;

  const rfTube = MeshBuilder.CreateCylinder(`${name}_rfTube`, { diameter: radius * 0.22, height: rfSpanY, tessellation: 12 }, scene);
  rfTube.position.set(rfX, 0, rfZ);
  rfTube.convertToFlatShadedMesh();
  b.paintVerticalShade(rfTube, bevelColor);

  const parts: Mesh[] = [
    rfTube,
    // 两侧重型阶梯式装甲测距仪耳包（主护罩 + 顶部加厚装甲檐帽 + 前缘防护块）
    b.makeFlatBox(`${name}_rfHoodL`, scene, radius * 0.54, radius * 0.4, h * 0.48, rfX, radius * 0.92 * w, rfZ, TURRET_STEEL_DARK),
    b.makeFlatBox(`${name}_rfHoodR`, scene, radius * 0.54, radius * 0.4, h * 0.48, rfX, -radius * 0.92 * w, rfZ, TURRET_STEEL_DARK),
    b.makeFlatBox(`${name}_rfCapL`, scene, radius * 0.46, radius * 0.34, radius * 0.08, rfX, radius * 0.92 * w, rfZ - h * 0.25, bevelColor),
    b.makeFlatBox(`${name}_rfCapR`, scene, radius * 0.46, radius * 0.34, radius * 0.08, rfX, -radius * 0.92 * w, rfZ - h * 0.25, bevelColor),
    b.makeFlatBox(
      `${name}_rfShutterL`,
      scene,
      radius * 0.14,
      radius * 0.26,
      h * 0.24,
      rfX + radius * 0.28,
      radius * 0.95 * w,
      rfZ,
      TURRET_OPTIC_LENS_COLOR,
    ),
    b.makeFlatBox(
      `${name}_rfShutterR`,
      scene,
      radius * 0.14,
      radius * 0.26,
      h * 0.24,
      rfX + radius * 0.28,
      -radius * 0.95 * w,
      rfZ,
      TURRET_OPTIC_LENS_COLOR,
    ),
    // 顶甲前缘三具重型装甲潜望镜观瞄罩（左指向 / 中炮长 / 右高低）
    b.makeFlatBox(
      `${name}_sightHoodL`,
      scene,
      radius * 0.28,
      radius * 0.2,
      radius * 0.14,
      radius * 0.3,
      radius * 0.44 * w,
      -h - radius * 0.08,
      TURRET_STEEL_DARK,
    ),
    b.makeFlatBox(
      `${name}_sightHoodR`,
      scene,
      radius * 0.28,
      radius * 0.2,
      radius * 0.14,
      radius * 0.3,
      -radius * 0.44 * w,
      -h - radius * 0.08,
      TURRET_STEEL_DARK,
    ),
    b.makeFlatBox(
      `${name}_sightLensL`,
      scene,
      radius * 0.055,
      radius * 0.13,
      radius * 0.075,
      radius * 0.44,
      radius * 0.44 * w,
      -h - radius * 0.085,
      TURRET_OPTIC_LENS_COLOR,
    ),
    b.makeFlatBox(
      `${name}_sightLensR`,
      scene,
      radius * 0.055,
      radius * 0.13,
      radius * 0.075,
      radius * 0.44,
      -radius * 0.44 * w,
      -h - radius * 0.085,
      TURRET_OPTIC_LENS_COLOR,
    ),
    b.makeFlatBox(`${name}_centerSight`, scene, radius * 0.24, radius * 0.2, radius * 0.13, radius * 0.16, 0, -h - radius * 0.075, TURRET_STEEL_DARK),
    b.makeFlatBox(
      `${name}_centerSightLens`,
      scene,
      radius * 0.05,
      radius * 0.12,
      radius * 0.065,
      radius * 0.28,
      0,
      -h - radius * 0.08,
      TURRET_OPTIC_LENS_COLOR,
    ),
  ];

  // 测距仪两端大口径光学物镜筒与装甲遮光圈
  for (const side of [-1, 1] as const) {
    const cap = MeshBuilder.CreateCylinder(`${name}_rfCap_${side}`, { diameter: radius * 0.27, height: radius * 0.11, tessellation: 12 }, scene);
    cap.position.set(rfX, side * (rfSpanY / 2 + radius * 0.035), rfZ);
    cap.convertToFlatShadedMesh();
    b.paintVerticalShade(cap, TURRET_OPTIC_LENS_COLOR);
    parts.push(cap);
  }

  return parts;
}

function buildRoofDetails(
  name: string,
  scene: Scene,
  radius: number,
  w: number,
  h: number,
  bevelColor: Color3,
  seamStripe: Color3,
  b: TurretMeshBuilders,
): Mesh[] {
  return [
    // 重型分块顶甲加强板 + 纵向/横向装甲接缝压条
    b.makeFlatBox(`${name}_roofPlateMain`, scene, radius * 1.58, radius * 1.1 * w, radius * 0.065, -radius * 0.18, 0, -h - radius * 0.03, bevelColor),
    b.makeFlatBox(
      `${name}_roofSeamCross`,
      scene,
      radius * 0.055,
      radius * 1.12 * w,
      radius * 0.078,
      -radius * 0.1,
      0,
      -h - radius * 0.036,
      TURRET_STEEL_DARK,
    ),
    b.makeFlatBox(
      `${name}_roofRibL`,
      scene,
      radius * 1.38,
      radius * 0.048,
      radius * 0.076,
      -radius * 0.18,
      radius * 0.24 * w,
      -h - radius * 0.036,
      TURRET_STEEL_DARK,
    ),
    b.makeFlatBox(
      `${name}_roofRibR`,
      scene,
      radius * 1.38,
      radius * 0.048,
      radius * 0.076,
      -radius * 0.18,
      -radius * 0.24 * w,
      -h - radius * 0.036,
      TURRET_STEEL_DARK,
    ),
    // 阵营识别色带（后部宽双条 + 前缘窄条，俯视下重巡辨识度鲜明）
    b.makeFlatBox(
      `${name}_teamStripeRear`,
      scene,
      radius * 0.3,
      radius * 0.96 * w,
      radius * 0.082,
      -radius * 0.8,
      0,
      -h - radius * 0.044,
      seamStripe,
    ),
    b.makeFlatBox(
      `${name}_teamStripeFront`,
      scene,
      radius * 0.12,
      radius * 0.68 * w,
      radius * 0.076,
      radius * 0.46,
      0,
      -h - radius * 0.042,
      seamStripe,
    ),
    // 顶部双侧重型装甲出入舱盖（带加高围板）+ 中央装甲通风蘑菇头
    b.makeFlatCylinder(
      `${name}_hatchL`,
      scene,
      radius * 0.27,
      radius * 0.32,
      radius * 0.1,
      12,
      -radius * 0.48,
      radius * 0.32 * w,
      -h - radius * 0.085,
      TURRET_STEEL_DARK,
    ),
    b.makeFlatCylinder(
      `${name}_hatchCapL`,
      scene,
      radius * 0.21,
      radius * 0.24,
      radius * 0.04,
      12,
      -radius * 0.48,
      radius * 0.32 * w,
      -h - radius * 0.145,
      bevelColor,
    ),
    b.makeFlatCylinder(
      `${name}_hatchR`,
      scene,
      radius * 0.27,
      radius * 0.32,
      radius * 0.1,
      12,
      -radius * 0.48,
      -radius * 0.32 * w,
      -h - radius * 0.085,
      TURRET_STEEL_DARK,
    ),
    b.makeFlatCylinder(
      `${name}_hatchCapR`,
      scene,
      radius * 0.21,
      radius * 0.24,
      radius * 0.04,
      12,
      -radius * 0.48,
      -radius * 0.32 * w,
      -h - radius * 0.145,
      bevelColor,
    ),
    b.makeFlatCylinder(
      `${name}_blowerDome`,
      scene,
      radius * 0.22,
      radius * 0.16,
      radius * 0.12,
      10,
      -radius * 0.54,
      0,
      -h - radius * 0.095,
      TURRET_TRIM_STEEL_COLOR,
    ),
    // 顶甲两侧加固护栏与吊装耳梁
    b.makeFlatBox(
      `${name}_railL`,
      scene,
      radius * 1.28,
      radius * 0.055,
      radius * 0.055,
      -radius * 0.24,
      radius * 0.66 * w,
      -h - radius * 0.035,
      TURRET_TRIM_STEEL_COLOR,
    ),
    b.makeFlatBox(
      `${name}_railR`,
      scene,
      radius * 1.28,
      radius * 0.055,
      radius * 0.055,
      -radius * 0.24,
      -radius * 0.66 * w,
      -h - radius * 0.035,
      TURRET_TRIM_STEEL_COLOR,
    ),
  ];
}

function buildBustleDetails(name: string, scene: Scene, radius: number, w: number, h: number, bevelColor: Color3, b: TurretMeshBuilders): Mesh[] {
  return [
    // 加厚尾舱配重外挂通风散热箱、双百叶格栅与储物架
    b.makeFlatBox(`${name}_bustleBox`, scene, radius * 0.28, radius * 0.9 * w, h * 0.5, -radius * 1.32, 0, -h * 0.56, TURRET_STEEL_DARK),
    b.makeFlatBox(`${name}_bustleCap`, scene, radius * 0.24, radius * 0.86 * w, radius * 0.06, -radius * 1.3, 0, -h * 0.82, bevelColor),
    b.makeFlatBox(
      `${name}_bustleVentL`,
      scene,
      radius * 0.07,
      radius * 0.26 * w,
      h * 0.28,
      -radius * 1.46,
      radius * 0.24 * w,
      -h * 0.56,
      TURRET_TRIM_STEEL_COLOR,
    ),
    b.makeFlatBox(
      `${name}_bustleVentR`,
      scene,
      radius * 0.07,
      radius * 0.26 * w,
      h * 0.28,
      -radius * 1.46,
      -radius * 0.24 * w,
      -h * 0.56,
      TURRET_TRIM_STEEL_COLOR,
    ),
    // 尾舱双侧短鞭通信天线（重巡旗舰通信特征）
    b.makeFlatCylinder(
      `${name}_antBaseL`,
      scene,
      radius * 0.085,
      radius * 0.125,
      radius * 0.16,
      8,
      -radius * 1.02,
      radius * 0.42 * w,
      -h - radius * 0.08,
      TURRET_STEEL_DARK,
    ),
    b.makeFlatCylinder(
      `${name}_antMastL`,
      scene,
      radius * 0.025,
      radius * 0.04,
      radius * 0.52,
      8,
      -radius * 1.02,
      radius * 0.42 * w,
      -h - radius * 0.4,
      TURRET_TRIM_STEEL_COLOR,
    ),
    b.makeFlatCylinder(
      `${name}_antBaseR`,
      scene,
      radius * 0.085,
      radius * 0.125,
      radius * 0.16,
      8,
      -radius * 1.02,
      -radius * 0.42 * w,
      -h - radius * 0.08,
      TURRET_STEEL_DARK,
    ),
    b.makeFlatCylinder(
      `${name}_antMastR`,
      scene,
      radius * 0.025,
      radius * 0.04,
      radius * 0.4,
      8,
      -radius * 1.02,
      -radius * 0.42 * w,
      -h - radius * 0.34,
      TURRET_TRIM_STEEL_COLOR,
    ),
  ];
}

/** 构建巴尔的摩级 203mm 三联装 3D 炮塔炮室（局部原点位于炮座底面中心，朝向 +X） */
export function create203TripleTurretHouseMesh(
  name: string,
  scene: Scene,
  radius: number,
  lightHex: string,
  darkHex: string,
  b: TurretMeshBuilders,
  teamTintScale = 1,
): Mesh {
  const tintScale = Math.max(0, teamTintScale);
  const tint = (weight: number) => Math.min(1, weight * tintScale);
  const teamLight = Color3.FromHexString(lightHex);
  const teamDark = Color3.FromHexString(darkHex);

  const roofColor = Color3.Lerp(TURRET_STEEL_LIGHT, teamLight, tint(0.07));
  const sideColor = Color3.Lerp(TURRET_STEEL_MID, teamDark, tint(0.06));
  const bevelColor = Color3.Lerp(TURRET_TRIM_STEEL_COLOR, teamLight, tint(0.08));
  const seamStripe = Color3.Lerp(TURRET_STEEL_LIGHT, teamLight, tint(0.34));

  const w = 1.32;
  const h = radius * 0.76;
  const collarH = radius * 0.13;

  const bottomPoly = scalePolygon(BASE_HULL_POLY, radius, radius * w);
  const midPoly = scalePolygon(MID_HULL_POLY, radius, radius * w);
  const roofPoly = scalePolygon(ROOF_HULL_POLY, radius, radius * w);

  const parts: Mesh[] = [
    // 底部接触阴影环（AO）+ 厚重 16 边装甲炮圈旋转座圈（双台阶环结构）
    makeBaseContactShadow(`${name}_aoShadow`, scene, radius * 2.34, -radius * 0.1, b, 16),
    b.makeFlatCylinder(`${name}_baseCollar`, scene, radius * 2.16, radius * 2.3, collarH, 16, -radius * 0.1, 0, -collarH / 2, TURRET_STEEL_DARK),
    b.makeFlatCylinder(
      `${name}_collarRim`,
      scene,
      radius * 2.08,
      radius * 2.16,
      collarH * 0.45,
      16,
      -radius * 0.1,
      0,
      -collarH - collarH * 0.18,
      bevelColor,
    ),
    // 两段大倾角重型装甲主炮室（前甲大幅后倾，凸显 8 英寸重巡装甲压迫感）
    b.createPrismMesh(`${name}_hullLower`, scene, midPoly, bottomPoly, -h * 0.66, -collarH, sideColor, sideColor),
    b.createPrismMesh(`${name}_hullUpper`, scene, roofPoly, midPoly, -h, -h * 0.66, roofColor, bevelColor),
    // 宽厚前装甲防盾框、两道厚重防爆隔板（分隔三座独立炮架开口）与前缘装甲压条
    b.makeFlatBox(`${name}_mantletFrame`, scene, radius * 0.28, radius * 1.44, h * 0.56, radius * 0.96, 0, -h * 0.5, TURRET_STEEL_DARK),
    b.makeFlatBox(`${name}_portDividerL`, scene, radius * 0.32, radius * 0.105, h * 0.6, radius, radius * 0.225, -h * 0.5, bevelColor),
    b.makeFlatBox(`${name}_portDividerR`, scene, radius * 0.32, radius * 0.105, h * 0.6, radius, -radius * 0.225, -h * 0.5, bevelColor),
    // 炮盾左右外沿护板与上方重型装甲檐条
    b.makeFlatBox(`${name}_portCheekL`, scene, radius * 0.26, radius * 0.08, h * 0.58, radius * 0.98, radius * 0.69, -h * 0.5, bevelColor),
    b.makeFlatBox(`${name}_portCheekR`, scene, radius * 0.26, radius * 0.08, h * 0.58, radius * 0.98, -radius * 0.69, -h * 0.5, bevelColor),
    b.makeFlatBox(`${name}_browBar`, scene, radius * 0.16, radius * 1.38, radius * 0.085, radius * 0.88, 0, -h * 0.88, bevelColor),
    ...buildRangefinderAndOptics(name, scene, radius, w, h, bevelColor, b),
    ...buildRoofDetails(name, scene, radius, w, h, bevelColor, seamStripe, b),
    ...buildBustleDetails(name, scene, radius, w, h, bevelColor, b),
  ];

  return b.mergeTurretParts(name, parts, scene);
}

/** 构建巴尔的摩级 8"/55 Mark 15 203mm 三联装 3D 炮管耳轴组装（三根独立炮架与独立后坐） */
export function create203TripleTurretBarrelRig(
  name: string,
  scene: Scene,
  radius: number,
  barrelLen: number,
  b: TurretMeshBuilders,
): TurretBarrelRig {
  const trunnionX = radius * 0.84;
  const trunnionZ = -radius * 0.39;

  const buildMark15Barrel = (suffix: string, yOffset: number, len: number, r: number): { mesh: Mesh; tipX: number } => {
    const bootLen = len * 0.145;
    const cradleLen = len * 0.25;
    const cradleX = bootLen * 0.7;
    const jacketStart = cradleX + cradleLen * 0.86;
    const jacketLen = len * 0.24;
    const midStart = jacketStart + jacketLen - len * 0.015;
    const midLen = len * 0.24;
    const chaseStart = midStart + midLen - len * 0.015;
    const chaseLen = Math.max(len * 0.25, len - chaseStart);
    const muzzleLen = len * 0.08;
    const tipX = chaseStart + chaseLen;

    const parts: Mesh[] = [
      // 向耳轴后方延伸的厚重帆布防爆袋根部 + 钢质压圈，大仰角抬起时严密遮盖炮盾槽口
      makeHorizontalBarrelCyl(`${name}_bootTail_${suffix}`, scene, b, {
        diameterTop: r * 3.25,
        diameterBottom: r * 3.05,
        length: bootLen * 0.56,
        xCenter: -bootLen * 0.18,
        y: yOffset,
        z: 0,
        color: TURRET_BOOT_COLOR,
      }),
      makeHorizontalBarrelCyl(`${name}_boot_${suffix}`, scene, b, {
        diameterTop: r * 2.75,
        diameterBottom: r * 3.3,
        length: bootLen,
        xCenter: bootLen * 0.45,
        y: yOffset,
        z: 0,
        color: TURRET_BOOT_COLOR,
      }),
      b.makeFlatBox(`${name}_bootCollar_${suffix}`, scene, bootLen * 0.42, r * 2.95, r * 2.95, bootLen * 0.12, yOffset, 0, TURRET_BOOT_COLOR),
      // 重型炮架滑槽 + 顶部双联驻退/复进机筒（8"/55 独立炮架特征）
      makeHorizontalBarrelCyl(`${name}_cradle_${suffix}`, scene, b, {
        diameterTop: r * 2.52,
        diameterBottom: r * 2.74,
        length: cradleLen,
        xCenter: cradleX + cradleLen / 2,
        y: yOffset,
        z: 0,
        color: TURRET_BARREL_DARK,
      }),
      makeHorizontalBarrelCyl(`${name}_recupL_${suffix}`, scene, b, {
        diameterTop: r * 0.56,
        diameterBottom: r * 0.64,
        length: cradleLen * 0.86,
        xCenter: cradleX + cradleLen * 0.44,
        y: yOffset + r * 0.56,
        z: -r * 1.36,
        color: TURRET_TRIM_STEEL_COLOR,
      }),
      makeHorizontalBarrelCyl(`${name}_recupR_${suffix}`, scene, b, {
        diameterTop: r * 0.56,
        diameterBottom: r * 0.64,
        length: cradleLen * 0.86,
        xCenter: cradleX + cradleLen * 0.44,
        y: yOffset - r * 0.56,
        z: -r * 1.36,
        color: TURRET_TRIM_STEEL_COLOR,
      }),
      // 55 倍径三段重型台阶身管（厚重身管套筒 -> 加强过渡箍 -> 中段锥筒 -> 炮口硝烟熏黑前段）
      makeHorizontalBarrelCyl(`${name}_jacket_${suffix}`, scene, b, {
        diameterTop: r * 2.24,
        diameterBottom: r * 2.46,
        length: jacketLen,
        xCenter: jacketStart + jacketLen / 2,
        y: yOffset,
        z: 0,
        color: TURRET_BARREL_COLOR,
      }),
      makeHorizontalBarrelCyl(`${name}_stepRing1_${suffix}`, scene, b, {
        diameterTop: r * 2.34,
        diameterBottom: r * 2.34,
        length: len * 0.032,
        xCenter: midStart + len * 0.01,
        y: yOffset,
        z: 0,
        color: TURRET_TRIM_STEEL_COLOR,
      }),
      makeHorizontalBarrelCyl(`${name}_mid_${suffix}`, scene, b, {
        diameterTop: r * 1.94,
        diameterBottom: r * 2.14,
        length: midLen,
        xCenter: midStart + midLen / 2,
        y: yOffset,
        z: 0,
        color: TURRET_BARREL_COLOR,
      }),
      makeHorizontalBarrelCyl(`${name}_stepRing2_${suffix}`, scene, b, {
        diameterTop: r * 2.02,
        diameterBottom: r * 2.02,
        length: len * 0.024,
        xCenter: chaseStart + len * 0.008,
        y: yOffset,
        z: 0,
        color: TURRET_TRIM_STEEL_COLOR,
      }),
      makeHorizontalBarrelCyl(`${name}_chase_${suffix}`, scene, b, {
        diameterTop: r * 1.62,
        diameterBottom: r * 1.84,
        length: chaseLen,
        xCenter: chaseStart + chaseLen / 2,
        y: yOffset,
        z: 0,
        color: TURRET_BARREL_COLOR,
        muzzleSmoke: 0.28,
      }),
      // 厚重炮口加强箍与深黑 203mm 炮膛
      makeHorizontalBarrelCyl(`${name}_muzzle_${suffix}`, scene, b, {
        diameterTop: r * 2.08,
        diameterBottom: r * 1.94,
        length: muzzleLen,
        xCenter: tipX - muzzleLen / 2,
        y: yOffset,
        z: 0,
        color: TURRET_BARREL_DARK,
        muzzleSmoke: 0.24,
      }),
      makeHorizontalBarrelCyl(`${name}_bore_${suffix}`, scene, b, {
        diameterTop: r * 1.18,
        diameterBottom: r * 1.18,
        length: len * 0.022,
        xCenter: tipX + len * 0.005,
        y: yOffset,
        z: 0,
        color: TURRET_BORE_COLOR,
      }),
    ];

    return { mesh: b.mergeTurretParts(`${name}_${suffix}`, parts, scene), tipX };
  };

  // 巴尔的摩级三联装三根宽间距重型 55 倍径身管（左 / 中 / 右）
  const gap = radius * 0.45;
  const len = barrelLen * 1.22;
  const r = radius * 0.145;
  const left = buildMark15Barrel("l", gap, len, r);
  const center = buildMark15Barrel("c", 0, len, r);
  const right = buildMark15Barrel("r", -gap, len, r);

  return {
    trunnionX,
    trunnionZ,
    barrels: [left.mesh, center.mesh, right.mesh],
    barrelYOffsets: [gap, 0, -gap],
    muzzleLength: left.tipX,
  };
}
