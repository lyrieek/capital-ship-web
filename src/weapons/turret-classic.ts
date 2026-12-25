// 精致的 102mm 单装（heavy）、114mm 双联（twin）与 76mm 开放防盾炮（light）3D 炮塔模型构建。
// 统一与 127mm / 152mm 炮塔相同的美术精度：底部接触阴影、多边座圈、两段斜面装甲、潜望镜/测距仪、防爆袋与多段炮管。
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

const CLASSIC_BASE_POLY: readonly [number, number][] = [
  [-0.98, -0.46],
  [-0.78, -0.74],
  [0.28, -0.84],
  [0.82, -0.52],
  [0.92, -0.34],
  [0.92, 0.34],
  [0.82, 0.52],
  [0.28, 0.84],
  [-0.78, 0.74],
  [-0.98, 0.46],
];

const CLASSIC_MID_POLY: readonly [number, number][] = [
  [-0.92, -0.41],
  [-0.73, -0.66],
  [0.24, -0.75],
  [0.7, -0.46],
  [0.78, -0.29],
  [0.78, 0.29],
  [0.7, 0.46],
  [0.24, 0.75],
  [-0.73, 0.66],
  [-0.92, 0.41],
];

const CLASSIC_ROOF_POLY: readonly [number, number][] = [
  [-0.82, -0.34],
  [-0.65, -0.56],
  [0.18, -0.63],
  [0.58, -0.38],
  [0.64, -0.23],
  [0.64, 0.23],
  [0.58, 0.38],
  [0.18, 0.63],
  [-0.65, 0.56],
  [-0.82, 0.34],
];

/** 构建 76mm 开放防盾甲板炮（light）炮座与装甲防盾 */
export function createLightTurretHouseMesh(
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
  const roofColor = Color3.Lerp(TURRET_STEEL_LIGHT, teamLight, tint(0.08));
  const sideColor = Color3.Lerp(TURRET_STEEL_MID, teamDark, tint(0.06));
  const bevelColor = Color3.Lerp(TURRET_TRIM_STEEL_COLOR, teamLight, tint(0.08));
  const seamStripe = Color3.Lerp(TURRET_STEEL_LIGHT, teamLight, tint(0.34));

  const baseH = radius * 0.14;
  const shieldH = radius * 0.5;
  const parts: Mesh[] = [
    makeBaseContactShadow(`${name}_aoShadow`, scene, radius * 1.82, 0, b, 14),
    // 圆形炮手站台与中央基座柱
    b.makeFlatCylinder(`${name}_base`, scene, radius * 1.66, radius * 1.78, baseH, 14, 0, 0, -baseH / 2, TURRET_STEEL_DARK),
    b.makeFlatCylinder(`${name}_pedestal`, scene, radius * 0.44, radius * 0.56, radius * 0.28, 10, 0, 0, -baseH - radius * 0.14, bevelColor),
    // 前倾斜防盾主甲板与顶缘折边
    b.makeFlatBox(`${name}_frontShield`, scene, radius * 0.22, radius * 1.24, shieldH, radius * 0.46, 0, -baseH - shieldH / 2, roofColor),
    b.makeFlatBox(
      `${name}_shieldBrow`,
      scene,
      radius * 0.34,
      radius * 1.16,
      radius * 0.08,
      radius * 0.32,
      0,
      -baseH - shieldH - radius * 0.02,
      bevelColor,
    ),
    b.makeFlatBox(
      `${name}_stripe`,
      scene,
      radius * 0.14,
      radius * 0.72,
      radius * 0.06,
      radius * 0.34,
      0,
      -baseH - shieldH - radius * 0.065,
      seamStripe,
    ),
    // 左右侧护盾翼板
    b.makeFlatBox(
      `${name}_cheekL`,
      scene,
      radius * 0.76,
      radius * 0.16,
      shieldH * 0.9,
      radius * 0.12,
      radius * 0.56,
      -baseH - (shieldH * 0.9) / 2,
      sideColor,
    ),
    b.makeFlatBox(
      `${name}_cheekR`,
      scene,
      radius * 0.76,
      radius * 0.16,
      shieldH * 0.9,
      radius * 0.12,
      -radius * 0.56,
      -baseH - (shieldH * 0.9) / 2,
      sideColor,
    ),
    // 炮尾闩体、炮手座椅与观瞄框
    b.makeFlatBox(`${name}_breech`, scene, radius * 0.64, radius * 0.34, radius * 0.26, -radius * 0.08, 0, -baseH - radius * 0.28, TURRET_STEEL_DARK),
    b.makeFlatBox(
      `${name}_seatL`,
      scene,
      radius * 0.24,
      radius * 0.2,
      radius * 0.14,
      -radius * 0.26,
      radius * 0.32,
      -baseH - radius * 0.14,
      bevelColor,
    ),
    b.makeFlatBox(
      `${name}_seatR`,
      scene,
      radius * 0.24,
      radius * 0.2,
      radius * 0.14,
      -radius * 0.26,
      -radius * 0.32,
      -baseH - radius * 0.14,
      bevelColor,
    ),
    b.makeFlatBox(
      `${name}_sight`,
      scene,
      radius * 0.16,
      radius * 0.12,
      radius * 0.12,
      radius * 0.3,
      radius * 0.24,
      -baseH - shieldH * 0.82,
      TURRET_OPTIC_LENS_COLOR,
    ),
  ];

  return b.mergeTurretParts(name, parts, scene);
}

/** 构建 102mm 单装（heavy）与 114mm 双联（twin）精模炮室 */
export function createClassicTurretHouseMesh(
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
  const roofColor = Color3.Lerp(TURRET_STEEL_LIGHT, teamLight, tint(0.08));
  const sideColor = Color3.Lerp(TURRET_STEEL_MID, teamDark, tint(0.06));
  const bevelColor = Color3.Lerp(TURRET_TRIM_STEEL_COLOR, teamLight, tint(0.08));
  const seamStripe = Color3.Lerp(TURRET_STEEL_LIGHT, teamLight, tint(0.34));

  const w = isTwin ? 1.18 : 0.94;
  const h = radius * (isTwin ? 0.6 : 0.54);
  const collarH = radius * 0.1;
  const collarScale = Math.min(w, 1.06);

  const bottomPoly = scalePolygon(CLASSIC_BASE_POLY, radius, radius * w);
  const midPoly = scalePolygon(CLASSIC_MID_POLY, radius, radius * w);
  const roofPoly = scalePolygon(CLASSIC_ROOF_POLY, radius, radius * w);

  const rfSpanY = radius * (isTwin ? 1.88 : 1.62) * w;
  const rfTube = MeshBuilder.CreateCylinder(`${name}_rfTube`, { diameter: radius * 0.15, height: rfSpanY, tessellation: 10 }, scene);
  rfTube.position.set(-radius * 0.06, 0, -h * 0.56);
  rfTube.convertToFlatShadedMesh();
  b.paintVerticalShade(rfTube, bevelColor);

  const parts: Mesh[] = [
    makeBaseContactShadow(`${name}_aoShadow`, scene, radius * 1.9 * collarScale, -radius * 0.03, b, 14),
    b.makeFlatCylinder(
      `${name}_baseCollar`,
      scene,
      radius * 1.78 * collarScale,
      radius * 1.88 * collarScale,
      collarH,
      14,
      -radius * 0.03,
      0,
      -collarH / 2,
      TURRET_STEEL_DARK,
    ),
    // 两段式斜面装甲炮室
    b.createPrismMesh(`${name}_hullLower`, scene, midPoly, bottomPoly, -h * 0.72, -collarH, sideColor, sideColor),
    b.createPrismMesh(`${name}_hullUpper`, scene, roofPoly, midPoly, -h, -h * 0.72, roofColor, bevelColor),
    // 顶甲加强板与阵营识别条
    b.makeFlatBox(`${name}_roofPlate`, scene, radius * 1.1, radius * 0.9 * w, radius * 0.055, -radius * 0.08, 0, -h - radius * 0.024, bevelColor),
    b.makeFlatBox(`${name}_stripeRear`, scene, radius * 0.24, radius * 0.78 * w, radius * 0.07, -radius * 0.5, 0, -h - radius * 0.04, seamStripe),
    // 前防盾框与双联隔板
    b.makeFlatBox(`${name}_mantlet`, scene, radius * 0.22, radius * (isTwin ? 0.94 : 0.48), h * 0.54, radius * 0.72, 0, -h * 0.48, TURRET_STEEL_DARK),
    // 顶部指挥舱盖与潜望镜瞄准罩
    b.makeFlatCylinder(
      `${name}_cupola`,
      scene,
      radius * 0.26,
      radius * 0.31,
      radius * 0.095,
      10,
      -radius * 0.24,
      isTwin ? radius * 0.24 * w : radius * 0.16,
      -h - radius * 0.075,
      TURRET_STEEL_DARK,
    ),
    b.makeFlatBox(
      `${name}_peri`,
      scene,
      radius * 0.18,
      radius * 0.16,
      radius * 0.09,
      radius * 0.18,
      isTwin ? radius * 0.28 : 0,
      -h - radius * 0.06,
      TURRET_STEEL_DARK,
    ),
    b.makeFlatBox(
      `${name}_periLens`,
      scene,
      radius * 0.04,
      radius * 0.1,
      radius * 0.05,
      radius * 0.27,
      isTwin ? radius * 0.28 : 0,
      -h - radius * 0.06,
      TURRET_OPTIC_LENS_COLOR,
    ),
    // 两侧测距仪护罩与镜筒 + 尾部通风箱
    b.makeFlatBox(`${name}_earL`, scene, radius * 0.32, radius * 0.22, h * 0.38, -radius * 0.06, radius * 0.78 * w, -h * 0.56, TURRET_STEEL_DARK),
    b.makeFlatBox(`${name}_earR`, scene, radius * 0.32, radius * 0.22, h * 0.38, -radius * 0.06, -radius * 0.78 * w, -h * 0.56, TURRET_STEEL_DARK),
    b.makeFlatBox(`${name}_bustle`, scene, radius * 0.2, radius * 0.62 * w, h * 0.4, -radius * 0.94, 0, -h * 0.52, TURRET_STEEL_DARK),
    rfTube,
  ];

  if (isTwin) {
    parts.push(b.makeFlatBox(`${name}_divider`, scene, radius * 0.24, radius * 0.1, h * 0.56, radius * 0.75, 0, -h * 0.48, bevelColor));
  }

  return b.mergeTurretParts(name, parts, scene);
}

/** 构建 102mm / 114mm 双联 / 76mm 精模炮管耳轴组装 */
export function createClassicTurretBarrelRig(
  name: string,
  scene: Scene,
  radius: number,
  barrelLen: number,
  variant: "heavy" | "twin" | "light",
  b: TurretMeshBuilders,
): TurretBarrelRig {
  const isLight = variant === "light";
  const trunnionX = isLight ? radius * 0.28 : radius * 0.58;
  const trunnionZ = -radius * (isLight ? 0.38 : 0.3);

  const buildOneBarrel = (suffix: string, yOffset: number, len: number, r: number): { mesh: Mesh; tipX: number } => {
    const bootLen = len * 0.14;
    const cradleLen = len * 0.28;
    const cradleX = isLight ? 0 : bootLen * 0.6;
    const tubeStart = cradleX + cradleLen * 0.86;
    const tubeLen = Math.max(len * 0.45, len - tubeStart);
    const muzzleLen = len * 0.09;
    const tipX = tubeStart + tubeLen;

    const parts: Mesh[] = [];
    if (!isLight) {
      parts.push(
        makeHorizontalBarrelCyl(`${name}_bootTail_${suffix}`, scene, b, {
          diameterTop: r * 3.1,
          diameterBottom: r * 2.9,
          length: bootLen * 0.5,
          xCenter: -bootLen * 0.14,
          y: yOffset,
          z: 0,
          color: TURRET_BOOT_COLOR,
          tessellation: 10,
        }),
        makeHorizontalBarrelCyl(`${name}_boot_${suffix}`, scene, b, {
          diameterTop: r * 2.8,
          diameterBottom: r * 3.2,
          length: bootLen,
          xCenter: bootLen * 0.42,
          y: yOffset,
          z: 0,
          color: TURRET_BOOT_COLOR,
          tessellation: 10,
        }),
      );
    }

    parts.push(
      makeHorizontalBarrelCyl(`${name}_cradle_${suffix}`, scene, b, {
        diameterTop: r * 2.4,
        diameterBottom: r * 2.65,
        length: cradleLen,
        xCenter: cradleX + cradleLen / 2,
        y: yOffset,
        z: 0,
        color: TURRET_BARREL_DARK,
        tessellation: 10,
      }),
      makeHorizontalBarrelCyl(`${name}_recup_${suffix}`, scene, b, {
        diameterTop: r * 0.78,
        diameterBottom: r * 0.86,
        length: cradleLen * 0.8,
        xCenter: cradleX + cradleLen * 0.45,
        y: yOffset,
        z: -r * 1.38,
        color: TURRET_TRIM_STEEL_COLOR,
        tessellation: 8,
      }),
      makeHorizontalBarrelCyl(`${name}_tube_${suffix}`, scene, b, {
        diameterTop: r * 1.68,
        diameterBottom: r * 2.08,
        length: tubeLen,
        xCenter: tubeStart + tubeLen / 2,
        y: yOffset,
        z: 0,
        color: TURRET_BARREL_COLOR,
        tessellation: 10,
        muzzleSmoke: 0.24,
      }),
      makeHorizontalBarrelCyl(`${name}_muzzle_${suffix}`, scene, b, {
        diameterTop: r * 2.18,
        diameterBottom: r * 2.05,
        length: muzzleLen,
        xCenter: tipX - muzzleLen / 2,
        y: yOffset,
        z: 0,
        color: TURRET_BARREL_DARK,
        tessellation: 10,
        muzzleSmoke: 0.2,
      }),
      makeHorizontalBarrelCyl(`${name}_bore_${suffix}`, scene, b, {
        diameterTop: r * 1.12,
        diameterBottom: r * 1.12,
        length: len * 0.02,
        xCenter: tipX + len * 0.005,
        y: yOffset,
        z: 0,
        color: TURRET_BORE_COLOR,
        tessellation: 8,
      }),
    );

    return { mesh: b.mergeTurretParts(`${name}_${suffix}`, parts, scene), tipX };
  };

  if (variant === "twin") {
    const gap = radius * 0.3;
    const left = buildOneBarrel("l", gap, barrelLen * 0.96, radius * 0.122);
    const right = buildOneBarrel("r", -gap, barrelLen * 0.96, radius * 0.122);
    return {
      trunnionX,
      trunnionZ,
      barrels: [left.mesh, right.mesh],
      barrelYOffsets: [gap, -gap],
      muzzleLength: left.tipX,
    };
  }

  if (variant === "light") {
    const center = buildOneBarrel("c", 0, barrelLen * 0.78, radius * 0.11);
    return {
      trunnionX,
      trunnionZ,
      barrels: [center.mesh],
      barrelYOffsets: [0],
      muzzleLength: center.tipX,
    };
  }

  const center = buildOneBarrel("c", 0, barrelLen, radius * 0.145);
  return {
    trunnionX,
    trunnionZ,
    barrels: [center.mesh],
    barrelYOffsets: [0],
    muzzleLength: center.tipX,
  };
}
