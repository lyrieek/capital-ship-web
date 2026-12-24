// 精致的 127mm 单装/双联装海军炮塔 3D 模型构建（支持耳轴俯仰与多管独立后坐）。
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

export type { TurretBarrelRig, TurretMeshBuilders } from "./turret-parts";

const BASE_OCTAGON: readonly [number, number][] = [
  [-1.04, -0.44],
  [-0.84, -0.72],
  [0.26, -0.86],
  [0.86, -0.54],
  [0.96, -0.34],
  [0.96, 0.34],
  [0.86, 0.54],
  [0.26, 0.86],
  [-0.84, 0.72],
  [-1.04, 0.44],
];

const MID_OCTAGON: readonly [number, number][] = [
  [-0.98, -0.4],
  [-0.8, -0.66],
  [0.22, -0.78],
  [0.72, -0.48],
  [0.8, -0.3],
  [0.8, 0.3],
  [0.72, 0.48],
  [0.22, 0.78],
  [-0.8, 0.66],
  [-0.98, 0.4],
];

const ROOF_OCTAGON: readonly [number, number][] = [
  [-0.88, -0.33],
  [-0.72, -0.56],
  [0.16, -0.65],
  [0.58, -0.39],
  [0.64, -0.24],
  [0.64, 0.24],
  [0.58, 0.39],
  [0.16, 0.65],
  [-0.72, 0.56],
  [-0.88, 0.33],
];

function buildHullOpticsAndTrim(
  name: string,
  scene: Scene,
  radius: number,
  w: number,
  h: number,
  isTwin: boolean,
  bevelColor: Color3,
  b: TurretMeshBuilders,
): Mesh[] {
  const periY = radius * (isTwin ? 0.36 : 0.24);
  const rfSpanY = radius * (isTwin ? 1.98 : 1.72) * w;
  const rfTube = MeshBuilder.CreateCylinder(`${name}_rfTube`, { diameter: radius * 0.17, height: rfSpanY, tessellation: 12 }, scene);
  rfTube.position.set(-radius * 0.04, 0, -h * 0.56);
  rfTube.convertToFlatShadedMesh();
  b.paintVerticalShade(rfTube, bevelColor);

  const parts: Mesh[] = [
    // 顶部主指挥舱盖
    b.makeFlatCylinder(
      `${name}_cupola`,
      scene,
      radius * 0.3,
      radius * 0.36,
      radius * 0.11,
      12,
      -radius * 0.26,
      isTwin ? radius * 0.28 * w : radius * 0.2,
      -h - radius * 0.085,
      TURRET_STEEL_DARK,
    ),
    b.makeFlatCylinder(
      `${name}_cupolaCap`,
      scene,
      radius * 0.24,
      radius * 0.26,
      radius * 0.045,
      12,
      -radius * 0.26,
      isTwin ? radius * 0.28 * w : radius * 0.2,
      -h - radius * 0.15,
      bevelColor,
    ),
    // 前缘潜望镜观察窗及镜头
    b.makeFlatBox(`${name}_periL`, scene, radius * 0.18, radius * 0.14, radius * 0.09, radius * 0.16, periY, -h - radius * 0.065, TURRET_STEEL_DARK),
    b.makeFlatBox(`${name}_periR`, scene, radius * 0.18, radius * 0.14, radius * 0.09, radius * 0.16, -periY, -h - radius * 0.065, TURRET_STEEL_DARK),
    b.makeFlatBox(
      `${name}_periLensL`,
      scene,
      radius * 0.04,
      radius * 0.1,
      radius * 0.055,
      radius * 0.25,
      periY,
      -h - radius * 0.065,
      TURRET_OPTIC_LENS_COLOR,
    ),
    b.makeFlatBox(
      `${name}_periLensR`,
      scene,
      radius * 0.04,
      radius * 0.1,
      radius * 0.055,
      radius * 0.25,
      -periY,
      -h - radius * 0.065,
      TURRET_OPTIC_LENS_COLOR,
    ),
    // 两侧测距仪护罩（耳包）与镜筒
    b.makeFlatBox(
      `${name}_rfHousingL`,
      scene,
      radius * 0.36,
      radius * 0.24,
      h * 0.36,
      -radius * 0.04,
      radius * 0.8 * w,
      -h * 0.56,
      TURRET_STEEL_DARK,
    ),
    b.makeFlatBox(
      `${name}_rfHousingR`,
      scene,
      radius * 0.36,
      radius * 0.24,
      h * 0.36,
      -radius * 0.04,
      -radius * 0.8 * w,
      -h * 0.56,
      TURRET_STEEL_DARK,
    ),
    // 两侧扶手 / 边条
    b.makeFlatBox(
      `${name}_railL`,
      scene,
      radius * 0.86,
      radius * 0.05,
      radius * 0.045,
      -radius * 0.22,
      radius * 0.62 * w,
      -h - radius * 0.02,
      TURRET_TRIM_STEEL_COLOR,
    ),
    b.makeFlatBox(
      `${name}_railR`,
      scene,
      radius * 0.86,
      radius * 0.05,
      radius * 0.045,
      -radius * 0.22,
      -radius * 0.62 * w,
      -h - radius * 0.02,
      TURRET_TRIM_STEEL_COLOR,
    ),
    rfTube,
  ];

  for (const side of [-1, 1] as const) {
    const cap = MeshBuilder.CreateCylinder(`${name}_rfCap_${side}`, { diameter: radius * 0.2, height: radius * 0.07, tessellation: 12 }, scene);
    cap.position.set(-radius * 0.04, side * (rfSpanY / 2 + radius * 0.025), -h * 0.56);
    cap.convertToFlatShadedMesh();
    b.paintVerticalShade(cap, TURRET_OPTIC_LENS_COLOR);
    parts.push(cap);
  }

  return parts;
}

function build127VariantDetails(
  name: string,
  scene: Scene,
  radius: number,
  w: number,
  h: number,
  isTwin: boolean,
  bevelColor: Color3,
  b: TurretMeshBuilders,
): Mesh[] {
  if (isTwin) {
    return [
      b.makeFlatCylinder(
        `${name}_cupola2`,
        scene,
        radius * 0.26,
        radius * 0.3,
        radius * 0.09,
        12,
        -radius * 0.26,
        -radius * 0.28 * w,
        -h - radius * 0.075,
        TURRET_STEEL_DARK,
      ),
      b.makeFlatCylinder(
        `${name}_cupola2Cap`,
        scene,
        radius * 0.2,
        radius * 0.22,
        radius * 0.04,
        12,
        -radius * 0.26,
        -radius * 0.28 * w,
        -h - radius * 0.13,
        bevelColor,
      ),
      b.makeFlatBox(`${name}_portDivider`, scene, radius * 0.26, radius * 0.12, h * 0.58, radius * 0.78, 0, -h * 0.48, bevelColor),
      b.makeFlatCylinder(
        `${name}_antBase`,
        scene,
        radius * 0.08,
        radius * 0.12,
        radius * 0.18,
        8,
        -radius * 0.74,
        radius * 0.36 * w,
        -h - radius * 0.09,
        TURRET_STEEL_DARK,
      ),
      b.makeFlatCylinder(
        `${name}_antStub`,
        scene,
        radius * 0.026,
        radius * 0.04,
        radius * 0.5,
        8,
        -radius * 0.74,
        radius * 0.36 * w,
        -h - radius * 0.42,
        TURRET_TRIM_STEEL_COLOR,
      ),
    ];
  }
  return [
    b.makeFlatCylinder(
      `${name}_vent`,
      scene,
      radius * 0.16,
      radius * 0.18,
      radius * 0.08,
      10,
      -radius * 0.62,
      -radius * 0.18,
      -h - radius * 0.06,
      TURRET_STEEL_DARK,
    ),
    b.makeFlatBox(
      `${name}_sightVane`,
      scene,
      radius * 0.22,
      radius * 0.08,
      radius * 0.12,
      radius * 0.26,
      0,
      -h - radius * 0.08,
      TURRET_TRIM_STEEL_COLOR,
    ),
  ];
}

/** 构建精致的 127mm 系列 3D 炮塔炮室（局部原点位于炮座底面中心，朝向 +X） */
export function create127TurretHouseMesh(
  name: string,
  scene: Scene,
  radius: number,
  lightHex: string,
  darkHex: string,
  isTwin: boolean,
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

  const w = isTwin ? 1.24 : 0.92;
  const h = radius * (isTwin ? 0.62 : 0.56);
  const collarH = radius * 0.1;
  const collarScale = Math.min(w, 1.08);

  const bottomPoly = scalePolygon(BASE_OCTAGON, radius, radius * w);
  const midPoly = scalePolygon(MID_OCTAGON, radius, radius * w);
  const roofPoly = scalePolygon(ROOF_OCTAGON, radius, radius * w);

  const parts: Mesh[] = [
    // 底部接触阴影环（AO）+ 16 边底部旋转座圈
    makeBaseContactShadow(`${name}_aoShadow`, scene, radius * 1.94 * collarScale, -radius * 0.04, b, 16),
    b.makeFlatCylinder(
      `${name}_baseCollar`,
      scene,
      radius * 1.82 * collarScale,
      radius * 1.92 * collarScale,
      collarH,
      16,
      -radius * 0.04,
      0,
      -collarH / 2,
      TURRET_STEEL_DARK,
    ),
    // 两段式斜面装甲壳体
    b.createPrismMesh(`${name}_hullLower`, scene, midPoly, bottomPoly, -h * 0.74, -collarH, sideColor, sideColor),
    b.createPrismMesh(`${name}_hullUpper`, scene, roofPoly, midPoly, -h, -h * 0.74, roofColor, bevelColor),
    // 顶甲加强板与阵营识别色带
    b.makeFlatBox(`${name}_roofPlate`, scene, radius * 1.18, radius * 0.96 * w, radius * 0.055, -radius * 0.1, 0, -h - radius * 0.025, bevelColor),
    b.makeFlatBox(
      `${name}_teamStripeRear`,
      scene,
      radius * 0.24,
      radius * 0.82 * w,
      radius * 0.075,
      -radius * 0.54,
      0,
      -h - radius * 0.042,
      seamStripe,
    ),
    b.makeFlatBox(
      `${name}_teamStripeFront`,
      scene,
      radius * 0.1,
      radius * 0.44 * w,
      radius * 0.068,
      radius * 0.36,
      0,
      -h - radius * 0.04,
      seamStripe,
    ),
    // 前装甲防盾与尾部散热百叶箱
    b.makeFlatBox(
      `${name}_mantletFrame`,
      scene,
      radius * 0.22,
      radius * (isTwin ? 0.96 : 0.5),
      h * 0.54,
      radius * 0.74,
      0,
      -h * 0.48,
      TURRET_STEEL_DARK,
    ),
    b.makeFlatBox(`${name}_bustleBox`, scene, radius * 0.22, radius * 0.68 * w, h * 0.42, -radius * 0.98, 0, -h * 0.54, TURRET_STEEL_DARK),
    b.makeFlatBox(
      `${name}_bustleLouverL`,
      scene,
      radius * 0.06,
      radius * 0.22 * w,
      h * 0.24,
      -radius * 1.1,
      radius * 0.18 * w,
      -h * 0.54,
      TURRET_TRIM_STEEL_COLOR,
    ),
    b.makeFlatBox(
      `${name}_bustleLouverR`,
      scene,
      radius * 0.06,
      radius * 0.22 * w,
      h * 0.24,
      -radius * 1.1,
      -radius * 0.18 * w,
      -h * 0.54,
      TURRET_TRIM_STEEL_COLOR,
    ),
    ...buildHullOpticsAndTrim(name, scene, radius, w, h, isTwin, bevelColor, b),
    ...build127VariantDetails(name, scene, radius, w, h, isTwin, bevelColor, b),
  ];

  return b.mergeTurretParts(name, parts, scene);
}

/** 构建精致的 127mm 系列 3D 炮管耳轴组装（单装 1 根 / 双联 2 根独立可后坐炮管） */
export function create127TurretBarrelRig(
  name: string,
  scene: Scene,
  radius: number,
  barrelLen: number,
  isTwin: boolean,
  b: TurretMeshBuilders,
): TurretBarrelRig {
  const trunnionX = radius * 0.62;
  const trunnionZ = -radius * 0.32;

  const buildOneBarrel = (suffix: string, yOffset: number, len: number, r: number): { mesh: Mesh; tipX: number } => {
    const bootLen = len * 0.14;
    const cradleLen = len * 0.28;
    const cradleX = bootLen * 0.65;
    const midStart = cradleX + cradleLen * 0.88;
    const midLen = len * 0.36;
    const chaseStart = midStart + midLen - len * 0.02;
    const chaseLen = Math.max(len * 0.26, len - chaseStart);
    const evacLen = len * 0.11;
    const muzzleLen = len * 0.085;
    const tipX = chaseStart + chaseLen;

    const parts: Mesh[] = [
      // 向耳轴后方略微延伸的防爆根部，保证大仰角抬起时不露出炮盾空洞
      makeHorizontalBarrelCyl(`${name}_bootTail_${suffix}`, scene, b, {
        diameterTop: r * 3.3,
        diameterBottom: r * 3.1,
        length: bootLen * 0.55,
        xCenter: -bootLen * 0.16,
        y: yOffset,
        z: 0,
        color: TURRET_BOOT_COLOR,
      }),
      makeHorizontalBarrelCyl(`${name}_boot_${suffix}`, scene, b, {
        diameterTop: r * 2.95,
        diameterBottom: r * 3.35,
        length: bootLen,
        xCenter: bootLen * 0.42,
        y: yOffset,
        z: 0,
        color: TURRET_BOOT_COLOR,
      }),
      makeHorizontalBarrelCyl(`${name}_cradle_${suffix}`, scene, b, {
        diameterTop: r * 2.48,
        diameterBottom: r * 2.72,
        length: cradleLen,
        xCenter: cradleX + cradleLen / 2,
        y: yOffset,
        z: 0,
        color: TURRET_BARREL_DARK,
      }),
      makeHorizontalBarrelCyl(`${name}_recup_${suffix}`, scene, b, {
        diameterTop: r * 0.78,
        diameterBottom: r * 0.88,
        length: cradleLen * 0.82,
        xCenter: cradleX + cradleLen * 0.46,
        y: yOffset,
        z: -r * 1.42,
        color: TURRET_TRIM_STEEL_COLOR,
      }),
      makeHorizontalBarrelCyl(`${name}_mid_${suffix}`, scene, b, {
        diameterTop: r * 1.98,
        diameterBottom: r * 2.26,
        length: midLen,
        xCenter: midStart + midLen / 2,
        y: yOffset,
        z: 0,
        color: TURRET_BARREL_COLOR,
      }),
      makeHorizontalBarrelCyl(`${name}_chase_${suffix}`, scene, b, {
        diameterTop: r * 1.66,
        diameterBottom: r * 1.92,
        length: chaseLen,
        xCenter: chaseStart + chaseLen / 2,
        y: yOffset,
        z: 0,
        color: TURRET_BARREL_COLOR,
        muzzleSmoke: 0.24,
      }),
      makeHorizontalBarrelCyl(`${name}_evac_${suffix}`, scene, b, {
        diameterTop: r * 2.22,
        diameterBottom: r * 2.26,
        length: evacLen,
        xCenter: midStart + midLen * 0.78,
        y: yOffset,
        z: 0,
        color: TURRET_TRIM_STEEL_COLOR,
      }),
      makeHorizontalBarrelCyl(`${name}_muzzle_${suffix}`, scene, b, {
        diameterTop: r * 2.18,
        diameterBottom: r * 2.08,
        length: muzzleLen,
        xCenter: tipX - muzzleLen / 2,
        y: yOffset,
        z: 0,
        color: TURRET_BARREL_DARK,
        muzzleSmoke: 0.2,
      }),
      makeHorizontalBarrelCyl(`${name}_bore_${suffix}`, scene, b, {
        diameterTop: r * 1.15,
        diameterBottom: r * 1.15,
        length: len * 0.02,
        xCenter: tipX + len * 0.005,
        y: yOffset,
        z: 0,
        color: TURRET_BORE_COLOR,
      }),
    ];

    return { mesh: b.mergeTurretParts(`${name}_${suffix}`, parts, scene), tipX };
  };

  if (isTwin) {
    const gap = radius * 0.32;
    const len = barrelLen * 1.04;
    const r = radius * 0.132;
    const left = buildOneBarrel("l", gap, len, r);
    const right = buildOneBarrel("r", -gap, len, r);
    return {
      trunnionX,
      trunnionZ,
      barrels: [left.mesh, right.mesh],
      barrelYOffsets: [gap, -gap],
      muzzleLength: left.tipX,
    };
  }

  const center = buildOneBarrel("c", 0, barrelLen * 1.08, radius * 0.145);
  return {
    trunnionX,
    trunnionZ,
    barrels: [center.mesh],
    barrelYOffsets: [0],
    muzzleLength: center.tipX,
  };
}
