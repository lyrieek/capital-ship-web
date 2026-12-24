// 精致的 127mm 单装/双联装海军炮塔 3D 模型构建（暂时仅用于武器调试页预览，尚未挂载到舰船）。
import { Color3, MeshBuilder, type Mesh, type Scene } from "@babylonjs/core";

export interface TurretMeshBuilders {
  makeFlatBox: (
    name: string,
    scene: Scene,
    width: number,
    depthY: number,
    heightZ: number,
    x: number,
    y: number,
    zCenter: number,
    color: Color3,
  ) => Mesh;
  makeFlatCylinder: (
    name: string,
    scene: Scene,
    diameterTop: number,
    diameterBottom: number,
    height: number,
    tessellation: number,
    x: number,
    y: number,
    zCenter: number,
    color: Color3,
  ) => Mesh;
  createPrismMesh: (
    name: string,
    scene: Scene,
    polygonTop: readonly [number, number][],
    polygonBottom: readonly [number, number][],
    zTop: number,
    zBottom: number,
    topColor: Color3,
    sideColor: Color3,
  ) => Mesh;
  paintVerticalShade: (mesh: Mesh, color: Color3, topTint?: number, bottomTint?: number) => void;
  mergeTurretParts: (name: string, parts: Mesh[], scene: Scene) => Mesh;
}

const STEEL_DARK = Color3.FromHexString("#475059");
const STEEL_MID = Color3.FromHexString("#6a737d");
const STEEL_LIGHT = Color3.FromHexString("#8e98a2");
const BARREL_COLOR = Color3.FromHexString("#77808a");
const BARREL_DARK = Color3.FromHexString("#434b53");
const BOOT_COLOR = Color3.FromHexString("#2f373f");
const OPTIC_LENS_COLOR = Color3.FromHexString("#1b232b");
const TRIM_STEEL_COLOR = Color3.FromHexString("#59636e");
const BORE_COLOR = Color3.FromHexString("#14191f");

function scalePolygon(points: readonly [number, number][], sx: number, sy: number): [number, number][] {
  return points.map(([x, y]) => [x * sx, y * sy]);
}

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
      STEEL_DARK,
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
    b.makeFlatBox(`${name}_periL`, scene, radius * 0.18, radius * 0.14, radius * 0.09, radius * 0.16, periY, -h - radius * 0.065, STEEL_DARK),
    b.makeFlatBox(`${name}_periR`, scene, radius * 0.18, radius * 0.14, radius * 0.09, radius * 0.16, -periY, -h - radius * 0.065, STEEL_DARK),
    b.makeFlatBox(
      `${name}_periLensL`,
      scene,
      radius * 0.04,
      radius * 0.1,
      radius * 0.055,
      radius * 0.25,
      periY,
      -h - radius * 0.065,
      OPTIC_LENS_COLOR,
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
      OPTIC_LENS_COLOR,
    ),
    // 两侧测距仪护罩（耳包）与镜筒
    b.makeFlatBox(`${name}_rfHousingL`, scene, radius * 0.36, radius * 0.24, h * 0.36, -radius * 0.04, radius * 0.8 * w, -h * 0.56, STEEL_DARK),
    b.makeFlatBox(`${name}_rfHousingR`, scene, radius * 0.36, radius * 0.24, h * 0.36, -radius * 0.04, -radius * 0.8 * w, -h * 0.56, STEEL_DARK),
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
      TRIM_STEEL_COLOR,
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
      TRIM_STEEL_COLOR,
    ),
    rfTube,
  ];

  for (const side of [-1, 1] as const) {
    const cap = MeshBuilder.CreateCylinder(`${name}_rfCap_${side}`, { diameter: radius * 0.2, height: radius * 0.07, tessellation: 12 }, scene);
    cap.position.set(-radius * 0.04, side * (rfSpanY / 2 + radius * 0.025), -h * 0.56);
    cap.convertToFlatShadedMesh();
    b.paintVerticalShade(cap, OPTIC_LENS_COLOR);
    parts.push(cap);
  }

  return parts;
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
  // 二战军舰灰基调，仅保留淡化的偏移阵营色与半透明感嵌边条纹
  const roofColor = Color3.Lerp(STEEL_LIGHT, teamLight, tint(0.07));
  const sideColor = Color3.Lerp(STEEL_MID, teamDark, tint(0.06));
  const bevelColor = Color3.Lerp(TRIM_STEEL_COLOR, teamLight, tint(0.08));
  const seamStripe = Color3.Lerp(STEEL_LIGHT, teamLight, tint(0.34));

  const w = isTwin ? 1.24 : 0.92;
  const h = radius * (isTwin ? 0.62 : 0.56);
  const collarH = radius * 0.1;
  const collarScale = Math.min(w, 1.08);

  const bottomPoly = scalePolygon(BASE_OCTAGON, radius, radius * w);
  const midPoly = scalePolygon(MID_OCTAGON, radius, radius * w);
  const roofPoly = scalePolygon(ROOF_OCTAGON, radius, radius * w);

  const parts: Mesh[] = [
    // 16 边底部旋转座圈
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
      STEEL_DARK,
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
    b.makeFlatBox(`${name}_mantletFrame`, scene, radius * 0.22, radius * (isTwin ? 0.96 : 0.5), h * 0.54, radius * 0.74, 0, -h * 0.48, STEEL_DARK),
    b.makeFlatBox(`${name}_bustleBox`, scene, radius * 0.22, radius * 0.68 * w, h * 0.42, -radius * 0.98, 0, -h * 0.54, STEEL_DARK),
    b.makeFlatBox(
      `${name}_bustleLouverL`,
      scene,
      radius * 0.06,
      radius * 0.22 * w,
      h * 0.24,
      -radius * 1.1,
      radius * 0.18 * w,
      -h * 0.54,
      TRIM_STEEL_COLOR,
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
      TRIM_STEEL_COLOR,
    ),
    ...buildHullOpticsAndTrim(name, scene, radius, w, h, isTwin, bevelColor, b),
  ];

  if (isTwin) {
    parts.push(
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
        STEEL_DARK,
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
        STEEL_DARK,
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
        TRIM_STEEL_COLOR,
      ),
    );
  } else {
    parts.push(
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
        STEEL_DARK,
      ),
      b.makeFlatBox(`${name}_sightVane`, scene, radius * 0.22, radius * 0.08, radius * 0.12, radius * 0.26, 0, -h - radius * 0.08, TRIM_STEEL_COLOR),
    );
  }

  return b.mergeTurretParts(name, parts, scene);
}

/** 构建精致的 127mm 系列 3D 炮管网格（12 边圆筒、帆布防爆靴、后坐滑轨、抽烟器、膛口与炮膛） */
export function create127TurretBarrelMesh(
  name: string,
  scene: Scene,
  radius: number,
  barrelLen: number,
  isTwin: boolean,
  b: TurretMeshBuilders,
): Mesh {
  const parts: Mesh[] = [];
  const elevationRad = 0.095;
  const startX = radius * 0.6;
  const zBase = -radius * 0.33;

  const makeHorizontalCyl = (
    partName: string,
    diameterTop: number,
    diameterBottom: number,
    length: number,
    xCenter: number,
    y: number,
    z: number,
    color: Color3,
  ) => {
    const cyl = MeshBuilder.CreateCylinder(partName, { diameterTop, diameterBottom, height: length, tessellation: 12 }, scene);
    cyl.rotation.z = -Math.PI / 2;
    cyl.position.set(xCenter, y, z);
    cyl.bakeCurrentTransformIntoVertices();
    cyl.convertToFlatShadedMesh();
    b.paintVerticalShade(cyl, color);
    return cyl;
  };

  const addRefinedBarrel = (suffix: string, yOffset: number, len: number, r: number) => {
    const bootLen = len * 0.12;
    const cradleLen = len * 0.28;
    const cradleX = startX + bootLen * 0.65;
    const midStart = cradleX + cradleLen * 0.88;
    const midLen = len * 0.36;
    const chaseStart = midStart + midLen - len * 0.02;
    const chaseLen = Math.max(len * 0.26, startX + len - chaseStart);
    const evacLen = len * 0.11;
    const muzzleLen = len * 0.085;
    const tipX = chaseStart + chaseLen;

    parts.push(
      makeHorizontalCyl(`${name}_boot_${suffix}`, r * 2.95, r * 3.35, bootLen, startX + bootLen * 0.42, yOffset, zBase, BOOT_COLOR),
      makeHorizontalCyl(`${name}_cradle_${suffix}`, r * 2.48, r * 2.72, cradleLen, cradleX + cradleLen / 2, yOffset, zBase, BARREL_DARK),
      makeHorizontalCyl(
        `${name}_recup_${suffix}`,
        r * 0.78,
        r * 0.88,
        cradleLen * 0.82,
        cradleX + cradleLen * 0.46,
        yOffset,
        zBase - r * 1.42,
        TRIM_STEEL_COLOR,
      ),
      makeHorizontalCyl(`${name}_mid_${suffix}`, r * 1.98, r * 2.26, midLen, midStart + midLen / 2, yOffset, zBase, BARREL_COLOR),
      makeHorizontalCyl(`${name}_chase_${suffix}`, r * 1.66, r * 1.92, chaseLen, chaseStart + chaseLen / 2, yOffset, zBase, BARREL_COLOR),
      makeHorizontalCyl(`${name}_evac_${suffix}`, r * 2.22, r * 2.26, evacLen, midStart + midLen * 0.78, yOffset, zBase, TRIM_STEEL_COLOR),
      makeHorizontalCyl(`${name}_muzzle_${suffix}`, r * 2.18, r * 2.08, muzzleLen, tipX - muzzleLen / 2, yOffset, zBase, BARREL_DARK),
      makeHorizontalCyl(`${name}_bore_${suffix}`, r * 1.15, r * 1.15, len * 0.02, tipX + len * 0.005, yOffset, zBase, BORE_COLOR),
    );
  };

  if (isTwin) {
    const gap = radius * 0.32;
    const len = barrelLen * 1.04;
    const r = radius * 0.132;
    addRefinedBarrel("l", gap, len, r);
    addRefinedBarrel("r", -gap, len, r);
    parts.push(b.makeFlatBox(`${name}_yoke`, scene, radius * 0.16, gap * 2 + r, r * 1.1, startX + len * 0.12, 0, zBase - r * 1.1, STEEL_DARK));
  } else {
    addRefinedBarrel("c", 0, barrelLen * 1.08, radius * 0.145);
  }

  const merged = b.mergeTurretParts(name, parts, scene);
  merged.rotation.y = elevationRad;
  merged.bakeCurrentTransformIntoVertices();
  return merged;
}
