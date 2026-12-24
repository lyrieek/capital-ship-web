// 独立可复用的 3D 炮塔集合模块：主游戏舰船（ship/render-visual.ts）与武器调试页（TestWeapons.tsx）共用同一套 3D 炮塔组装。
import { Color3, Mesh, MeshBuilder, type Scene, StandardMaterial, TransformNode, VertexBuffer, VertexData } from "@babylonjs/core";
import type { TurretVariant } from "./launcher";
import { create127TurretBarrelRig, create127TurretHouseMesh } from "./turret-127";
import { create152TripleTurretBarrelRig, create152TripleTurretHouseMesh } from "./turret-152";
import {
  makeBaseContactShadow,
  makeHorizontalBarrelCyl,
  TURRET_BARREL_COLOR,
  TURRET_BARREL_DARK,
  TURRET_STEEL_DARK,
  TURRET_STEEL_LIGHT,
  TURRET_STEEL_MID,
  type TurretBarrelRig,
  type TurretMeshBuilders,
} from "./turret-parts";

/** 公共火炮类型定义 */
export interface TurretSpec {
  id: TurretVariant;
  label: string;
  scale: number;
  /** 炮管数量（单装 1 / 双联 2 / 三联 3） */
  barrels: 1 | 2 | 3;
  /** 最小仰角（度） */
  minElevationDeg: number;
  /** 最大仰角（度） */
  maxElevationDeg: number;
  /** 单发伤害值 */
  damage: number;
  /** 最大射程（像素），超出射程不发射；弹药最多也只飞到这么远 */
  range: number;
  /** 两次射击之间的冷却下限（秒） */
  cooldownMin: number;
  /** 两次射击之间的冷却上限（秒） */
  cooldownMax: number;
}

/** 公共火炮类型集合（主游戏与武器调试页共用，新增火炮类型时只需在此登记） */
export const TURRET_SPECS: readonly TurretSpec[] = [
  {
    id: "heavy",
    label: "102mm炮",
    scale: 1,
    barrels: 1,
    minElevationDeg: 4,
    maxElevationDeg: 38,
    damage: 8,
    range: 950,
    cooldownMin: 1.3,
    cooldownMax: 1.9,
  },
  {
    id: "twin",
    label: "114mm双联炮",
    scale: 1,
    barrels: 2,
    minElevationDeg: 4,
    maxElevationDeg: 40,
    damage: 7,
    range: 1100,
    cooldownMin: 1.7,
    cooldownMax: 2.5,
  },
  {
    id: "light",
    label: "76mm炮",
    scale: 0.85,
    barrels: 1,
    minElevationDeg: 4,
    maxElevationDeg: 45,
    damage: 6,
    range: 800,
    cooldownMin: 1.0,
    cooldownMax: 1.5,
  },
  {
    id: "single127",
    label: "127mm单装炮",
    scale: 1,
    barrels: 1,
    minElevationDeg: 4,
    maxElevationDeg: 45,
    damage: 14,
    range: 1200,
    cooldownMin: 1.8,
    cooldownMax: 2.5,
  },
  {
    id: "twin127",
    label: "127mm双联炮",
    scale: 1.06,
    barrels: 2,
    minElevationDeg: 4,
    maxElevationDeg: 45,
    damage: 11,
    range: 1280,
    cooldownMin: 2.1,
    cooldownMax: 2.9,
  },
  {
    id: "triple152",
    label: "152mm三联炮",
    scale: 1.08,
    barrels: 3,
    minElevationDeg: 4,
    maxElevationDeg: 42,
    damage: 12,
    range: 1450,
    cooldownMin: 3.0,
    cooldownMax: 3.8,
  },
];

export function getTurretSpec(id: TurretVariant): TurretSpec {
  return TURRET_SPECS.find((item) => item.id === id) ?? TURRET_SPECS[0];
}

const BARBETTE_COLOR = Color3.FromHexString("#38414a");
const DEFAULT_ELEVATION_RAD = 0.09;

/** 创建受光顶点色标准材质（炮塔与舰船共用同一套光照参数） */
export function createLitVertexMaterial(name: string, scene: Scene): StandardMaterial {
  const mat = new StandardMaterial(name, scene);
  mat.diffuseColor = Color3.White();
  mat.specularColor = new Color3(0.14, 0.14, 0.14);
  mat.emissiveColor = Color3.Black();
  mat.backFaceCulling = true;
  return mat;
}

function paintVerticalShade(mesh: Mesh, color: Color3, topTint = 1.04, bottomTint = 0.84): void {
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
  if (!positions) return;
  const count = positions.length / 3;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < count; i++) {
    const z = positions[i * 3 + 2];
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const spanZ = Math.max(0.001, maxZ - minZ);
  const colors = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const t = (positions[i * 3 + 2] - minZ) / spanZ;
    const shade = topTint + (bottomTint - topTint) * t;
    colors[i * 4] = Math.min(1, color.r * shade);
    colors[i * 4 + 1] = Math.min(1, color.g * shade);
    colors[i * 4 + 2] = Math.min(1, color.b * shade);
    colors[i * 4 + 3] = 1;
  }
  mesh.setVerticesData(VertexBuffer.ColorKind, colors);
  mesh.useVertexColors = true;
}

function makeFlatBox(
  name: string,
  scene: Scene,
  width: number,
  depthY: number,
  heightZ: number,
  x: number,
  y: number,
  zCenter: number,
  color: Color3,
): Mesh {
  const box = MeshBuilder.CreateBox(name, { width, height: depthY, depth: heightZ }, scene);
  box.position.set(x, y, zCenter);
  box.convertToFlatShadedMesh();
  paintVerticalShade(box, color);
  return box;
}

function makeFlatCylinder(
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
): Mesh {
  const cyl = MeshBuilder.CreateCylinder(name, { diameterTop, diameterBottom, height, tessellation }, scene);
  cyl.rotation.x = -Math.PI / 2;
  cyl.position.set(x, y, zCenter);
  cyl.bakeCurrentTransformIntoVertices();
  cyl.convertToFlatShadedMesh();
  paintVerticalShade(cyl, color);
  return cyl;
}

function createPrismMesh(
  name: string,
  scene: Scene,
  polygonTop: readonly [number, number][],
  polygonBottom: readonly [number, number][],
  zTop: number,
  zBottom: number,
  topColor: Color3,
  sideColor: Color3,
): Mesh {
  const n = polygonTop.length;
  const positions: number[] = [];
  const indices: number[] = [];
  const colors: number[] = [];

  const pushVert = (x: number, y: number, z: number, c: Color3, shade = 1) => {
    positions.push(x, y, z);
    colors.push(Math.min(1, c.r * shade), Math.min(1, c.g * shade), Math.min(1, c.b * shade), 1);
  };

  let cxTop = 0;
  let cyTop = 0;
  let cxBot = 0;
  let cyBot = 0;
  for (let i = 0; i < n; i++) {
    cxTop += polygonTop[i][0];
    cyTop += polygonTop[i][1];
    cxBot += polygonBottom[i][0];
    cyBot += polygonBottom[i][1];
  }
  cxTop /= n;
  cyTop /= n;
  cxBot /= n;
  cyBot /= n;

  const topStart = positions.length / 3;
  pushVert(cxTop, cyTop, zTop, topColor, 1.03);
  for (let i = 0; i < n; i++) pushVert(polygonTop[i][0], polygonTop[i][1], zTop, topColor, 1.0);
  for (let i = 0; i < n; i++) {
    const next = (i + 1) % n;
    indices.push(topStart, topStart + 1 + next, topStart + 1 + i);
  }

  const botStart = positions.length / 3;
  pushVert(cxBot, cyBot, zBottom, sideColor, 0.72);
  for (let i = 0; i < n; i++) pushVert(polygonBottom[i][0], polygonBottom[i][1], zBottom, sideColor, 0.75);
  for (let i = 0; i < n; i++) {
    const next = (i + 1) % n;
    indices.push(botStart, botStart + 1 + i, botStart + 1 + next);
  }

  for (let i = 0; i < n; i++) {
    const next = (i + 1) % n;
    const [x0t, y0t] = polygonTop[i];
    const [x1t, y1t] = polygonTop[next];
    const [x0b, y0b] = polygonBottom[i];
    const [x1b, y1b] = polygonBottom[next];

    const base = positions.length / 3;
    pushVert(x0t, y0t, zTop, sideColor, 1.02);
    pushVert(x1t, y1t, zTop, sideColor, 1.02);
    pushVert(x1b, y1b, zBottom, sideColor, 0.82);
    pushVert(x0b, y0b, zBottom, sideColor, 0.82);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);

  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.normals = normals;
  data.colors = colors;

  const mesh = new Mesh(name, scene);
  data.applyToMesh(mesh);
  mesh.useVertexColors = true;
  return mesh;
}

function mergeTurretParts(name: string, parts: Mesh[], scene: Scene): Mesh {
  for (const part of parts) {
    part.removeVerticesData(VertexBuffer.UVKind);
    part.computeWorldMatrix(true);
  }
  const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, false);
  if (!merged) return new Mesh(name, scene);
  merged.name = name;
  merged.useVertexColors = true;
  return merged;
}

const SHARED_BUILDERS: TurretMeshBuilders = {
  makeFlatBox,
  makeFlatCylinder,
  createPrismMesh,
  paintVerticalShade,
  mergeTurretParts,
};

/** 构建 3D 炮塔炮室（局部原点位于炮座底面中心，朝向 +X） */
export function createTurretHouseMesh(
  name: string,
  scene: Scene,
  radius: number,
  lightHex: string,
  darkHex: string,
  variant: TurretVariant,
  teamTintScale = 1,
): Mesh {
  if (variant === "single127" || variant === "twin127") {
    return create127TurretHouseMesh(name, scene, radius, lightHex, darkHex, variant === "twin127", SHARED_BUILDERS, teamTintScale);
  }
  if (variant === "triple152") {
    return create152TripleTurretHouseMesh(name, scene, radius, lightHex, darkHex, SHARED_BUILDERS, teamTintScale);
  }

  const tintScale = Math.max(0, teamTintScale);
  const tint = (weight: number) => Math.min(1, weight * tintScale);
  const teamLight = Color3.FromHexString(lightHex);
  const teamDark = Color3.FromHexString(darkHex);
  // 二战军舰灰基调，仅保留淡化的偏移阵营色（顶面识别条呈现半透明嵌边效果）
  const roofColor = Color3.Lerp(TURRET_STEEL_LIGHT, teamLight, tint(0.07));
  const sideColor = Color3.Lerp(TURRET_STEEL_MID, teamDark, tint(0.06));
  const seamStripe = Color3.Lerp(TURRET_STEEL_LIGHT, teamLight, tint(0.34));

  if (variant === "light") {
    const baseH = radius * 0.16;
    const shieldH = radius * 0.44;
    const lightParts: Mesh[] = [
      makeBaseContactShadow(`${name}_aoShadow`, scene, radius * 1.78, 0, SHARED_BUILDERS, 12),
      makeFlatCylinder(`${name}_base`, scene, radius * 1.65, radius * 1.75, baseH, 10, 0, 0, -baseH / 2, TURRET_STEEL_DARK),
      makeFlatBox(`${name}_frontShield`, scene, radius * 0.24, radius * 1.18, shieldH, radius * 0.44, 0, -baseH - shieldH / 2, roofColor),
      makeFlatBox(
        `${name}_cheekL`,
        scene,
        radius * 0.62,
        radius * 0.18,
        shieldH * 0.88,
        radius * 0.14,
        radius * 0.52,
        -baseH - (shieldH * 0.88) / 2,
        sideColor,
      ),
      makeFlatBox(
        `${name}_cheekR`,
        scene,
        radius * 0.62,
        radius * 0.18,
        shieldH * 0.88,
        radius * 0.14,
        -radius * 0.52,
        -baseH - (shieldH * 0.88) / 2,
        sideColor,
      ),
      makeFlatBox(`${name}_breech`, scene, radius * 0.56, radius * 0.36, radius * 0.28, -radius * 0.05, 0, -baseH - radius * 0.14, TURRET_STEEL_DARK),
    ];
    return mergeTurretParts(name, lightParts, scene);
  }

  const w = variant === "twin" ? 1.15 : 1.0;
  const h = radius * (variant === "twin" ? 0.58 : 0.5);

  const bottomPoly: [number, number][] = [
    [-radius * 0.94, -radius * 0.5 * w],
    [radius * 0.36, -radius * 0.82 * w],
    [radius * 0.88, -radius * 0.46 * w],
    [radius * 0.88, radius * 0.46 * w],
    [radius * 0.36, radius * 0.82 * w],
    [-radius * 0.94, radius * 0.5 * w],
  ];
  const topPoly: [number, number][] = [
    [-radius * 0.86, -radius * 0.4 * w],
    [radius * 0.28, -radius * 0.66 * w],
    [radius * 0.72, -radius * 0.36 * w],
    [radius * 0.72, radius * 0.36 * w],
    [radius * 0.28, radius * 0.66 * w],
    [-radius * 0.86, radius * 0.4 * w],
  ];

  const heavyParts: Mesh[] = [
    makeBaseContactShadow(`${name}_aoShadow`, scene, radius * 1.84 * Math.min(w, 1.05), 0, SHARED_BUILDERS, 14),
    createPrismMesh(`${name}_house`, scene, topPoly, bottomPoly, -h, 0, roofColor, sideColor),
    makeFlatBox(
      `${name}_mantlet`,
      scene,
      radius * 0.22,
      radius * (variant === "twin" ? 0.92 : 0.48),
      h * 0.52,
      radius * 0.72,
      0,
      -h * 0.48,
      TURRET_STEEL_DARK,
    ),
    makeFlatBox(`${name}_earL`, scene, radius * 0.28, radius * 0.22, h * 0.46, -radius * 0.05, radius * 0.8 * w, -h * 0.48, TURRET_STEEL_DARK),
    makeFlatBox(`${name}_earR`, scene, radius * 0.28, radius * 0.22, h * 0.46, -radius * 0.05, -radius * 0.8 * w, -h * 0.48, TURRET_STEEL_DARK),
    makeFlatBox(`${name}_stripe`, scene, radius * 0.32, radius * 0.74 * w, radius * 0.08, -radius * 0.52, 0, -h - radius * 0.04, seamStripe),
  ];

  return mergeTurretParts(name, heavyParts, scene);
}

/** 构建 3D 炮管耳轴组装（所有炮管局部原点位于耳轴，沿 +X 伸出，支持动态俯仰与独立后坐） */
export function createTurretBarrelRig(name: string, scene: Scene, radius: number, barrelLen: number, variant: TurretVariant): TurretBarrelRig {
  if (variant === "single127" || variant === "twin127") {
    return create127TurretBarrelRig(name, scene, radius, barrelLen, variant === "twin127", SHARED_BUILDERS);
  }
  if (variant === "triple152") {
    return create152TripleTurretBarrelRig(name, scene, radius, barrelLen, SHARED_BUILDERS);
  }

  const trunnionX = variant === "light" ? radius * 0.22 : radius * 0.58;
  const trunnionZ = -radius * (variant === "light" ? 0.32 : 0.28);

  const buildOneBarrel = (suffix: string, yOffset: number, len: number, r: number): { mesh: Mesh; tipX: number } => {
    const parts: Mesh[] = [];
    const sleeveLen = len * 0.26;
    parts.push(
      makeHorizontalBarrelCyl(`${name}_sleeve_${suffix}`, scene, SHARED_BUILDERS, {
        diameterTop: r * 2.5,
        diameterBottom: r * 2.7,
        length: sleeveLen,
        xCenter: sleeveLen * 0.36,
        y: yOffset,
        z: 0,
        color: TURRET_BARREL_DARK,
        tessellation: 8,
      }),
      makeHorizontalBarrelCyl(`${name}_tube_${suffix}`, scene, SHARED_BUILDERS, {
        diameterTop: r * 1.75,
        diameterBottom: r * 2.1,
        length: len,
        xCenter: len / 2,
        y: yOffset,
        z: 0,
        color: TURRET_BARREL_COLOR,
        tessellation: 8,
        muzzleSmoke: 0.22,
      }),
    );
    if (variant !== "light") {
      const muzzleLen = len * 0.09;
      parts.push(
        makeHorizontalBarrelCyl(`${name}_muzzle_${suffix}`, scene, SHARED_BUILDERS, {
          diameterTop: r * 2.25,
          diameterBottom: r * 2.25,
          length: muzzleLen,
          xCenter: len - muzzleLen / 2,
          y: yOffset,
          z: 0,
          color: TURRET_BARREL_DARK,
          tessellation: 8,
          muzzleSmoke: 0.18,
        }),
      );
    }
    return { mesh: mergeTurretParts(`${name}_${suffix}`, parts, scene), tipX: len };
  };

  if (variant === "twin") {
    const gap = radius * 0.29;
    const left = buildOneBarrel("l", gap, barrelLen * 0.94, radius * 0.115);
    const right = buildOneBarrel("r", -gap, barrelLen * 0.94, radius * 0.115);
    return {
      trunnionX,
      trunnionZ,
      barrels: [left.mesh, right.mesh],
      barrelYOffsets: [gap, -gap],
      muzzleLength: left.tipX,
    };
  }

  if (variant === "light") {
    const center = buildOneBarrel("c", 0, barrelLen * 0.72, radius * 0.1);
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

/** 3D 炮塔组装参数 */
export interface Turret3DOptions {
  name: string;
  scene: Scene;
  variant: TurretVariant;
  radius: number;
  barrelLen: number;
  lightHex: string;
  darkHex: string;
  /** 整体缩放（如舰船副炮按 mount.scale 缩放） */
  scale?: number;
  /** 可选外部共享材质；不传则由本对象自行创建并在 dispose() 时释放 */
  material?: StandardMaterial;
  renderingGroupId?: number;
  /** 是否附带炮圈底座（武器调试页独立预览时开启，舰船已内置在甲板上） */
  includeBarbette?: boolean;
  /** 阵营色混入倍率（默认 1；0 为纯军舰灰） */
  teamTintScale?: number;
}

/** 单根炮口在世界平面中的相对偏移（供多炮口开火点与炮口焰使用） */
export interface MuzzleWorldOffset {
  dx: number;
  dy: number;
  dz: number;
}

/** 组装好的独立 3D 炮塔对象 */
export interface Turret3DObject {
  pivot: TransformNode;
  trunnionPivot: TransformNode;
  houseMesh: Mesh;
  /** 兼容主游戏旧引用（指向首根炮管） */
  barrelMesh: Mesh;
  /** 所有独立炮管网格（单装 1 / 双联 2 / 三联 3） */
  barrelMeshes: Mesh[];
  barbetteMesh: Mesh | null;
  material: StandardMaterial;
  setAimAngle(localAngle: number): void;
  setElevation(elevationRad: number): void;
  setRecoil(kickRatio: number, kickDistance: number): void;
  setBarrelRecoils(kickRatios: readonly number[], kickDistance: number): void;
  /** 计算当前朝向与仰角下，每根炮管炮口相对炮塔中心的世界坐标偏移（世界 Y 向下、Z 负值向上） */
  getMuzzleOffsets(aimAngle: number): MuzzleWorldOffset[];
  dispose(): void;
}

/**
 * 组装一门完整的 3D 炮塔对象（pivot + 炮室 + 耳轴节点 + 独立炮管组 + 可选炮圈底座）。
 * 舰船与武器调试页共用同一套实现，确保样式、比例与材质完全一致。
 */
export function createTurret3D(options: Turret3DOptions): Turret3DObject {
  const {
    name,
    scene,
    variant,
    radius,
    barrelLen,
    lightHex,
    darkHex,
    scale = 1,
    renderingGroupId,
    includeBarbette = false,
    teamTintScale = 1,
  } = options;
  const ownsMaterial = !options.material;
  const material = options.material ?? createLitVertexMaterial(`turretMat_${name}`, scene);

  const pivot = new TransformNode(`turretPivot_${name}`, scene);

  const houseMesh = createTurretHouseMesh(`turretHouse_${name}`, scene, radius, lightHex, darkHex, variant, teamTintScale);
  houseMesh.material = material;
  houseMesh.parent = pivot;
  houseMesh.scaling.setAll(scale);
  houseMesh.isPickable = false;
  if (typeof renderingGroupId === "number") houseMesh.renderingGroupId = renderingGroupId;

  const rig = createTurretBarrelRig(`turretBarrel_${name}`, scene, radius, barrelLen, variant);
  const trunnionPivot = new TransformNode(`turretTrunnion_${name}`, scene);
  trunnionPivot.parent = pivot;
  trunnionPivot.position.set(rig.trunnionX * scale, 0, rig.trunnionZ * scale);
  let currentElevation = DEFAULT_ELEVATION_RAD;
  trunnionPivot.rotation.y = currentElevation;

  const barrelMeshes = rig.barrels;
  for (const barrel of barrelMeshes) {
    barrel.material = material;
    barrel.parent = trunnionPivot;
    barrel.scaling.setAll(scale);
    barrel.isPickable = false;
    if (typeof renderingGroupId === "number") barrel.renderingGroupId = renderingGroupId;
  }

  let barbetteMesh: Mesh | null = null;
  if (includeBarbette) {
    const barbetteH = radius * 0.22;
    const dia = radius * 2.15 * scale;
    barbetteMesh = makeFlatCylinder(`turretBarbette_${name}`, scene, dia * 0.94, dia, barbetteH, 14, 0, 0, barbetteH / 2, BARBETTE_COLOR);
    barbetteMesh.removeVerticesData(VertexBuffer.UVKind);
    barbetteMesh.material = material;
    barbetteMesh.parent = pivot;
    barbetteMesh.isPickable = false;
    if (typeof renderingGroupId === "number") barbetteMesh.renderingGroupId = renderingGroupId;
  }

  return {
    pivot,
    trunnionPivot,
    houseMesh,
    barrelMesh: barrelMeshes[0],
    barrelMeshes,
    barbetteMesh,
    material,
    setAimAngle(localAngle: number) {
      pivot.rotation.z = -localAngle;
    },
    setElevation(elevationRad: number) {
      currentElevation = elevationRad;
      trunnionPivot.rotation.y = elevationRad;
    },
    setRecoil(kickRatio: number, kickDistance: number) {
      const offset = -kickRatio * kickDistance * scale;
      for (const barrel of barrelMeshes) {
        barrel.position.x = offset;
      }
    },
    setBarrelRecoils(kickRatios: readonly number[], kickDistance: number) {
      for (let i = 0; i < barrelMeshes.length; i++) {
        const kick = kickRatios[i] ?? 0;
        barrelMeshes[i].position.x = -kick * kickDistance * scale;
      }
    },
    getMuzzleOffsets(aimAngle: number): MuzzleWorldOffset[] {
      const cosA = Math.cos(aimAngle);
      const sinA = Math.sin(aimAngle);
      const forwardLocal = (rig.trunnionX + rig.muzzleLength * Math.cos(currentElevation)) * scale;
      const zLocal = (rig.trunnionZ - rig.muzzleLength * Math.sin(currentElevation)) * scale;
      return rig.barrelYOffsets.map((localY) => {
        // 炮塔局部 Y 轴在 Babylon 场景中朝上，换算到世界坐标（Y 向下）需取反
        const lateralWorld = -localY * scale;
        return {
          dx: cosA * forwardLocal - sinA * lateralWorld,
          dy: sinA * forwardLocal + cosA * lateralWorld,
          dz: zLocal,
        };
      });
    },
    dispose() {
      pivot.dispose();
      if (ownsMaterial) material.dispose();
    },
  };
}
