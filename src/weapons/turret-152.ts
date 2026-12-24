// 精致的克利夫兰级（6"/47 Mark 16）152mm 三联装轻巡主炮塔 3D 模型构建（支持耳轴俯仰与三管独立后坐）。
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

// 克利夫兰级 6"/47 Mark 16 炮塔轮廓：修长箱形主体 + 前肩斜切 + 平整宽阔前装甲面 + 饱满尾舱配重
const BASE_HULL_POLY: readonly [number, number][] = [
  [-1.24, -0.56],
  [-1.08, -0.78],
  [0.24, -0.84],
  [0.82, -0.68],
  [1.06, -0.54],
  [1.06, 0.54],
  [0.82, 0.68],
  [0.24, 0.84],
  [-1.08, 0.78],
  [-1.24, 0.56],
];

const MID_HULL_POLY: readonly [number, number][] = [
  [-1.18, -0.52],
  [-1.02, -0.73],
  [0.22, -0.78],
  [0.74, -0.62],
  [0.92, -0.49],
  [0.92, 0.49],
  [0.74, 0.62],
  [0.22, 0.78],
  [-1.02, 0.73],
  [-1.18, 0.52],
];

const ROOF_HULL_POLY: readonly [number, number][] = [
  [-1.08, -0.44],
  [-0.94, -0.64],
  [0.18, -0.68],
  [0.64, -0.53],
  [0.76, -0.42],
  [0.76, 0.42],
  [0.64, 0.53],
  [0.18, 0.68],
  [-0.94, 0.64],
  [-1.08, 0.44],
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
  const rfX = -radius * 0.24;
  const rfZ = -h * 0.66;
  const rfSpanY = radius * 2.28 * w;

  // 横贯式大型光学测距仪镜筒（克利夫兰级主炮标志性耳包）
  const rfTube = MeshBuilder.CreateCylinder(`${name}_rfTube`, { diameter: radius * 0.19, height: rfSpanY, tessellation: 12 }, scene);
  rfTube.position.set(rfX, 0, rfZ);
  rfTube.convertToFlatShadedMesh();
  b.paintVerticalShade(rfTube, bevelColor);

  const parts: Mesh[] = [
    rfTube,
    // 两侧大型装甲测距仪耳包护罩
    b.makeFlatBox(`${name}_rfHoodL`, scene, radius * 0.46, radius * 0.34, h * 0.44, rfX, radius * 0.88 * w, rfZ, TURRET_STEEL_DARK),
    b.makeFlatBox(`${name}_rfHoodR`, scene, radius * 0.46, radius * 0.34, h * 0.44, rfX, -radius * 0.88 * w, rfZ, TURRET_STEEL_DARK),
    b.makeFlatBox(`${name}_rfTopCapL`, scene, radius * 0.38, radius * 0.26, radius * 0.06, rfX, radius * 0.88 * w, rfZ - h * 0.23, bevelColor),
    b.makeFlatBox(`${name}_rfTopCapR`, scene, radius * 0.38, radius * 0.26, radius * 0.06, rfX, -radius * 0.88 * w, rfZ - h * 0.23, bevelColor),
    // 顶部前缘双侧炮手潜望镜瞄准罩（左/右指向与高低瞄准席）
    b.makeFlatBox(
      `${name}_sightHoodL`,
      scene,
      radius * 0.24,
      radius * 0.17,
      radius * 0.12,
      radius * 0.32,
      radius * 0.42 * w,
      -h - radius * 0.07,
      TURRET_STEEL_DARK,
    ),
    b.makeFlatBox(
      `${name}_sightHoodR`,
      scene,
      radius * 0.24,
      radius * 0.17,
      radius * 0.12,
      radius * 0.32,
      -radius * 0.42 * w,
      -h - radius * 0.07,
      TURRET_STEEL_DARK,
    ),
    b.makeFlatBox(
      `${name}_sightLensL`,
      scene,
      radius * 0.05,
      radius * 0.11,
      radius * 0.065,
      radius * 0.44,
      radius * 0.42 * w,
      -h - radius * 0.075,
      TURRET_OPTIC_LENS_COLOR,
    ),
    b.makeFlatBox(
      `${name}_sightLensR`,
      scene,
      radius * 0.05,
      radius * 0.11,
      radius * 0.065,
      radius * 0.44,
      -radius * 0.42 * w,
      -h - radius * 0.075,
      TURRET_OPTIC_LENS_COLOR,
    ),
    // 中央炮长观瞄罩
    b.makeFlatBox(`${name}_centerSight`, scene, radius * 0.2, radius * 0.16, radius * 0.1, radius * 0.18, 0, -h - radius * 0.06, TURRET_STEEL_DARK),
    b.makeFlatBox(
      `${name}_centerSightLens`,
      scene,
      radius * 0.045,
      radius * 0.1,
      radius * 0.055,
      radius * 0.28,
      0,
      -h - radius * 0.065,
      TURRET_OPTIC_LENS_COLOR,
    ),
  ];

  // 测距仪两端光学物镜罩
  for (const side of [-1, 1] as const) {
    const cap = MeshBuilder.CreateCylinder(`${name}_rfCap_${side}`, { diameter: radius * 0.23, height: radius * 0.09, tessellation: 12 }, scene);
    cap.position.set(rfX, side * (rfSpanY / 2 + radius * 0.03), rfZ);
    cap.convertToFlatShadedMesh();
    b.paintVerticalShade(cap, TURRET_OPTIC_LENS_COLOR);
    parts.push(cap);
  }

  return parts;
}

function buildRoofAndBustleDetails(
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
    // 顶甲装甲分块加强板与阵营识别色带
    b.makeFlatBox(
      `${name}_roofPlateMain`,
      scene,
      radius * 1.48,
      radius * 1.06 * w,
      radius * 0.055,
      -radius * 0.14,
      0,
      -h - radius * 0.025,
      bevelColor,
    ),
    b.makeFlatBox(
      `${name}_roofSeamMid`,
      scene,
      radius * 0.045,
      radius * 1.08 * w,
      radius * 0.065,
      -radius * 0.06,
      0,
      -h - radius * 0.03,
      TURRET_STEEL_DARK,
    ),
    b.makeFlatBox(
      `${name}_teamStripeRear`,
      scene,
      radius * 0.26,
      radius * 0.92 * w,
      radius * 0.072,
      -radius * 0.72,
      0,
      -h - radius * 0.038,
      seamStripe,
    ),
    b.makeFlatBox(
      `${name}_teamStripeFront`,
      scene,
      radius * 0.11,
      radius * 0.64 * w,
      radius * 0.068,
      radius * 0.46,
      0,
      -h - radius * 0.036,
      seamStripe,
    ),
    // 顶部双圆形出入舱盖（美巡炮塔典型布置）
    b.makeFlatCylinder(
      `${name}_hatchL`,
      scene,
      radius * 0.25,
      radius * 0.29,
      radius * 0.085,
      12,
      -radius * 0.44,
      radius * 0.28 * w,
      -h - radius * 0.075,
      TURRET_STEEL_DARK,
    ),
    b.makeFlatCylinder(
      `${name}_hatchCapL`,
      scene,
      radius * 0.2,
      radius * 0.22,
      radius * 0.035,
      12,
      -radius * 0.44,
      radius * 0.28 * w,
      -h - radius * 0.125,
      bevelColor,
    ),
    b.makeFlatCylinder(
      `${name}_hatchR`,
      scene,
      radius * 0.25,
      radius * 0.29,
      radius * 0.085,
      12,
      -radius * 0.44,
      -radius * 0.28 * w,
      -h - radius * 0.075,
      TURRET_STEEL_DARK,
    ),
    b.makeFlatCylinder(
      `${name}_hatchCapR`,
      scene,
      radius * 0.2,
      radius * 0.22,
      radius * 0.035,
      12,
      -radius * 0.44,
      -radius * 0.28 * w,
      -h - radius * 0.125,
      bevelColor,
    ),
    // 顶部两侧护栏/扶手导轨
    b.makeFlatBox(
      `${name}_railL`,
      scene,
      radius * 1.18,
      radius * 0.05,
      radius * 0.05,
      -radius * 0.24,
      radius * 0.64 * w,
      -h - radius * 0.03,
      TURRET_TRIM_STEEL_COLOR,
    ),
    b.makeFlatBox(
      `${name}_railR`,
      scene,
      radius * 1.18,
      radius * 0.05,
      radius * 0.05,
      -radius * 0.24,
      -radius * 0.64 * w,
      -h - radius * 0.03,
      TURRET_TRIM_STEEL_COLOR,
    ),
    // 尾部通风散热百叶箱与检修门
    b.makeFlatBox(`${name}_bustleBox`, scene, radius * 0.24, radius * 0.84 * w, h * 0.46, -radius * 1.2, 0, -h * 0.54, TURRET_STEEL_DARK),
    b.makeFlatBox(
      `${name}_bustleVentL`,
      scene,
      radius * 0.06,
      radius * 0.24 * w,
      h * 0.26,
      -radius * 1.32,
      radius * 0.22 * w,
      -h * 0.54,
      TURRET_TRIM_STEEL_COLOR,
    ),
    b.makeFlatBox(
      `${name}_bustleVentR`,
      scene,
      radius * 0.06,
      radius * 0.24 * w,
      h * 0.26,
      -radius * 1.32,
      -radius * 0.22 * w,
      -h * 0.54,
      TURRET_TRIM_STEEL_COLOR,
    ),
    // 炮塔尾部左侧短鞭状通信天线座
    b.makeFlatCylinder(
      `${name}_antBase`,
      scene,
      radius * 0.08,
      radius * 0.12,
      radius * 0.16,
      8,
      -radius * 0.94,
      radius * 0.4 * w,
      -h - radius * 0.08,
      TURRET_STEEL_DARK,
    ),
    b.makeFlatCylinder(
      `${name}_antMast`,
      scene,
      radius * 0.024,
      radius * 0.038,
      radius * 0.48,
      8,
      -radius * 0.94,
      radius * 0.4 * w,
      -h - radius * 0.38,
      TURRET_TRIM_STEEL_COLOR,
    ),
  ];
}

/** 构建克利夫兰级 152mm 三联装 3D 炮塔炮室（局部原点位于炮座底面中心，朝向 +X） */
export function create152TripleTurretHouseMesh(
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

  const w = 1.24;
  const h = radius * 0.68;
  const collarH = radius * 0.11;

  const bottomPoly = scalePolygon(BASE_HULL_POLY, radius, radius * w);
  const midPoly = scalePolygon(MID_HULL_POLY, radius, radius * w);
  const roofPoly = scalePolygon(ROOF_HULL_POLY, radius, radius * w);

  const parts: Mesh[] = [
    // 底部接触阴影环（AO）+ 16 边厚重旋转座圈（Barbette Ring）
    makeBaseContactShadow(`${name}_aoShadow`, scene, radius * 2.16, -radius * 0.08, b, 16),
    b.makeFlatCylinder(`${name}_baseCollar`, scene, radius * 2.02, radius * 2.14, collarH, 16, -radius * 0.08, 0, -collarH / 2, TURRET_STEEL_DARK),
    // 两段式倾斜装甲主炮室（下段略外张，上段硬朗内收形成美巡特征折角）
    b.createPrismMesh(`${name}_hullLower`, scene, midPoly, bottomPoly, -h * 0.72, -collarH, sideColor, sideColor),
    b.createPrismMesh(`${name}_hullUpper`, scene, roofPoly, midPoly, -h, -h * 0.72, roofColor, bevelColor),
    // 前装甲厚重防盾框与三联炮口隔板（三个独立的俯仰开口槽）
    b.makeFlatBox(`${name}_mantletFrame`, scene, radius * 0.24, radius * 1.18, h * 0.56, radius * 0.92, 0, -h * 0.48, TURRET_STEEL_DARK),
    b.makeFlatBox(`${name}_portDividerL`, scene, radius * 0.28, radius * 0.095, h * 0.6, radius * 0.96, radius * 0.19, -h * 0.48, bevelColor),
    b.makeFlatBox(`${name}_portDividerR`, scene, radius * 0.28, radius * 0.095, h * 0.6, radius * 0.96, -radius * 0.19, -h * 0.48, bevelColor),
    // 正面装甲板上方压条
    b.makeFlatBox(`${name}_browBar`, scene, radius * 0.14, radius * 1.12, radius * 0.075, radius * 0.88, 0, -h * 0.78, bevelColor),
    ...buildRangefinderAndOptics(name, scene, radius, w, h, bevelColor, b),
    ...buildRoofAndBustleDetails(name, scene, radius, w, h, bevelColor, seamStripe, b),
  ];

  return b.mergeTurretParts(name, parts, scene);
}

/** 构建克利夫兰级 6"/47 Mark 16 152mm 三联装 3D 炮管耳轴组装（三根独立可后坐炮管） */
export function create152TripleTurretBarrelRig(
  name: string,
  scene: Scene,
  radius: number,
  barrelLen: number,
  b: TurretMeshBuilders,
): TurretBarrelRig {
  const trunnionX = radius * 0.78;
  const trunnionZ = -radius * 0.35;

  const buildMark16Barrel = (suffix: string, yOffset: number, len: number, r: number): { mesh: Mesh; tipX: number } => {
    const bootLen = len * 0.135;
    const cradleLen = len * 0.24;
    const cradleX = bootLen * 0.72;
    const rearStart = cradleX + cradleLen * 0.88;
    const rearLen = len * 0.24;
    const midStart = rearStart + rearLen - len * 0.015;
    const midLen = len * 0.24;
    const chaseStart = midStart + midLen - len * 0.015;
    const chaseLen = Math.max(len * 0.24, len - chaseStart);
    const muzzleLen = len * 0.075;
    const tipX = chaseStart + chaseLen;

    const parts: Mesh[] = [
      // 向耳轴后方延伸的帆布防爆袋根部，保证大仰角抬起时严密遮盖炮盾槽口
      makeHorizontalBarrelCyl(`${name}_bootTail_${suffix}`, scene, b, {
        diameterTop: r * 3.5,
        diameterBottom: r * 3.2,
        length: bootLen * 0.55,
        xCenter: -bootLen * 0.18,
        y: yOffset,
        z: 0,
        color: TURRET_BOOT_COLOR,
      }),
      makeHorizontalBarrelCyl(`${name}_boot_${suffix}`, scene, b, {
        diameterTop: r * 2.85,
        diameterBottom: r * 3.55,
        length: bootLen,
        xCenter: bootLen * 0.45,
        y: yOffset,
        z: 0,
        color: TURRET_BOOT_COLOR,
      }),
      b.makeFlatBox(`${name}_bootCollar_${suffix}`, scene, bootLen * 0.38, r * 3.25, r * 3.1, bootLen * 0.12, yOffset, 0, TURRET_BOOT_COLOR),
      // 炮架滑槽与顶部复进机筒
      makeHorizontalBarrelCyl(`${name}_cradle_${suffix}`, scene, b, {
        diameterTop: r * 2.52,
        diameterBottom: r * 2.74,
        length: cradleLen,
        xCenter: cradleX + cradleLen / 2,
        y: yOffset,
        z: 0,
        color: TURRET_BARREL_DARK,
      }),
      makeHorizontalBarrelCyl(`${name}_recup_${suffix}`, scene, b, {
        diameterTop: r * 0.74,
        diameterBottom: r * 0.84,
        length: cradleLen * 0.84,
        xCenter: cradleX + cradleLen * 0.44,
        y: yOffset,
        z: -r * 1.44,
        color: TURRET_TRIM_STEEL_COLOR,
      }),
      // 三段台阶式 47 倍径舰炮身管（带炮口硝烟暗化渐变）
      makeHorizontalBarrelCyl(`${name}_rear_${suffix}`, scene, b, {
        diameterTop: r * 2.18,
        diameterBottom: r * 2.38,
        length: rearLen,
        xCenter: rearStart + rearLen / 2,
        y: yOffset,
        z: 0,
        color: TURRET_BARREL_COLOR,
      }),
      makeHorizontalBarrelCyl(`${name}_stepRing_${suffix}`, scene, b, {
        diameterTop: r * 2.26,
        diameterBottom: r * 2.26,
        length: len * 0.028,
        xCenter: midStart + len * 0.01,
        y: yOffset,
        z: 0,
        color: TURRET_TRIM_STEEL_COLOR,
      }),
      makeHorizontalBarrelCyl(`${name}_mid_${suffix}`, scene, b, {
        diameterTop: r * 1.88,
        diameterBottom: r * 2.08,
        length: midLen,
        xCenter: midStart + midLen / 2,
        y: yOffset,
        z: 0,
        color: TURRET_BARREL_COLOR,
      }),
      makeHorizontalBarrelCyl(`${name}_chase_${suffix}`, scene, b, {
        diameterTop: r * 1.56,
        diameterBottom: r * 1.78,
        length: chaseLen,
        xCenter: chaseStart + chaseLen / 2,
        y: yOffset,
        z: 0,
        color: TURRET_BARREL_COLOR,
        muzzleSmoke: 0.26,
      }),
      // 炮口加强箍与深色炮膛
      makeHorizontalBarrelCyl(`${name}_muzzle_${suffix}`, scene, b, {
        diameterTop: r * 1.98,
        diameterBottom: r * 1.86,
        length: muzzleLen,
        xCenter: tipX - muzzleLen / 2,
        y: yOffset,
        z: 0,
        color: TURRET_BARREL_DARK,
        muzzleSmoke: 0.22,
      }),
      makeHorizontalBarrelCyl(`${name}_bore_${suffix}`, scene, b, {
        diameterTop: r * 1.08,
        diameterBottom: r * 1.08,
        length: len * 0.02,
        xCenter: tipX + len * 0.005,
        y: yOffset,
        z: 0,
        color: TURRET_BORE_COLOR,
      }),
    ];

    return { mesh: b.mergeTurretParts(`${name}_${suffix}`, parts, scene), tipX };
  };

  // 克利夫兰级三联装三根等距修长炮管（左 / 中 / 右）
  const gap = radius * 0.37;
  const len = barrelLen * 1.14;
  const r = radius * 0.122;
  const left = buildMark16Barrel("l", gap, len, r);
  const center = buildMark16Barrel("c", 0, len, r);
  const right = buildMark16Barrel("r", -gap, len, r);

  return {
    trunnionX,
    trunnionZ,
    barrels: [left.mesh, center.mesh, right.mesh],
    barrelYOffsets: [gap, 0, -gap],
    muzzleLength: left.tipX,
  };
}
