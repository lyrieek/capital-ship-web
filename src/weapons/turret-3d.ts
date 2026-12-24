// 独立可复用的 3D 炮塔集合模块：主游戏舰船（ship/render-visual.ts）与武器调试页（TestWeapons.tsx）共用同一套 3D 炮塔组装。
import { Color3, Mesh, MeshBuilder, type Scene, StandardMaterial, TransformNode, VertexBuffer, VertexData } from "@babylonjs/core";
import type { TurretVariant } from "./launcher";
import { create127TurretBarrelMesh, create127TurretHouseMesh, type TurretMeshBuilders } from "./turret-127";

/** 公共火炮类型定义 */
export interface TurretSpec {
  id: TurretVariant;
  label: string;
  scale: number;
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
  { id: "heavy", label: "102mm炮", scale: 1, damage: 8, range: 950, cooldownMin: 1.3, cooldownMax: 1.9 },
  { id: "twin", label: "114mm双联炮", scale: 1, damage: 10, range: 1100, cooldownMin: 1.6, cooldownMax: 2.4 },
  { id: "light", label: "76mm炮", scale: 0.85, damage: 6, range: 800, cooldownMin: 1.0, cooldownMax: 1.5 },
  { id: "single127", label: "127mm单装炮", scale: 1, damage: 14, range: 1200, cooldownMin: 1.8, cooldownMax: 2.5 },
  { id: "twin127", label: "127mm双联炮", scale: 1.06, damage: 18, range: 1280, cooldownMin: 2.1, cooldownMax: 2.9 },
];

export function getTurretSpec(id: TurretVariant): TurretSpec {
  return TURRET_SPECS.find((item) => item.id === id) ?? TURRET_SPECS[0];
}

const TURRET_STEEL_DARK = Color3.FromHexString("#475059");
const TURRET_STEEL_MID = Color3.FromHexString("#6a737d");
const TURRET_STEEL_LIGHT = Color3.FromHexString("#8e98a2");
const BARREL_COLOR = Color3.FromHexString("#77808a");
const BARREL_DARK = Color3.FromHexString("#434b53");
const BARBETTE_COLOR = Color3.FromHexString("#38414a");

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
    createPrismMesh(`${name}_house`, scene, topPoly, bottomPoly, -h, 0, roofColor, sideColor),
    makeFlatBox(`${name}_earL`, scene, radius * 0.28, radius * 0.22, h * 0.46, -radius * 0.05, radius * 0.8 * w, -h * 0.48, TURRET_STEEL_DARK),
    makeFlatBox(`${name}_earR`, scene, radius * 0.28, radius * 0.22, h * 0.46, -radius * 0.05, -radius * 0.8 * w, -h * 0.48, TURRET_STEEL_DARK),
    makeFlatBox(`${name}_stripe`, scene, radius * 0.32, radius * 0.74 * w, radius * 0.08, -radius * 0.52, 0, -h - radius * 0.04, seamStripe),
  ];

  return mergeTurretParts(name, heavyParts, scene);
}

/** 构建 3D 炮管网格（沿 +X 伸出，带轻微仰角与后坐基座） */
export function createTurretBarrelMesh(name: string, scene: Scene, radius: number, barrelLen: number, variant: TurretVariant): Mesh {
  if (variant === "single127" || variant === "twin127") {
    return create127TurretBarrelMesh(name, scene, radius, barrelLen, variant === "twin127", SHARED_BUILDERS);
  }

  const parts: Mesh[] = [];
  const elevationRad = variant === "light" ? 0.1 : 0.085;

  const addSingleBarrel = (suffix: string, yOffset: number, len: number, r: number) => {
    const startX = variant === "light" ? radius * 0.18 : radius * 0.55;
    const zBase = -radius * (variant === "light" ? 0.32 : 0.28);

    const tube = MeshBuilder.CreateCylinder(
      `${name}_tube_${suffix}`,
      { diameterTop: r * 1.75, diameterBottom: r * 2.1, height: len, tessellation: 8 },
      scene,
    );
    tube.rotation.z = -Math.PI / 2;
    tube.position.set(startX + len / 2, yOffset, zBase);
    tube.bakeCurrentTransformIntoVertices();
    tube.convertToFlatShadedMesh();
    paintVerticalShade(tube, BARREL_COLOR);
    parts.push(tube);

    const sleeveLen = len * 0.24;
    const sleeve = MeshBuilder.CreateCylinder(`${name}_sleeve_${suffix}`, { diameter: r * 2.6, height: sleeveLen, tessellation: 8 }, scene);
    sleeve.rotation.z = -Math.PI / 2;
    sleeve.position.set(startX + sleeveLen / 2, yOffset, zBase);
    sleeve.bakeCurrentTransformIntoVertices();
    sleeve.convertToFlatShadedMesh();
    paintVerticalShade(sleeve, BARREL_DARK);
    parts.push(sleeve);

    if (variant !== "light") {
      const muzzleLen = len * 0.09;
      const muzzle = MeshBuilder.CreateCylinder(`${name}_muzzle_${suffix}`, { diameter: r * 2.25, height: muzzleLen, tessellation: 8 }, scene);
      muzzle.rotation.z = -Math.PI / 2;
      muzzle.position.set(startX + len - muzzleLen / 2, yOffset, zBase);
      muzzle.bakeCurrentTransformIntoVertices();
      muzzle.convertToFlatShadedMesh();
      paintVerticalShade(muzzle, BARREL_DARK);
      parts.push(muzzle);
    }
  };

  if (variant === "twin") {
    const gap = radius * 0.29;
    addSingleBarrel("l", gap, barrelLen * 0.94, radius * 0.115);
    addSingleBarrel("r", -gap, barrelLen * 0.94, radius * 0.115);
  } else if (variant === "light") {
    addSingleBarrel("c", 0, barrelLen * 0.72, radius * 0.1);
  } else {
    addSingleBarrel("c", 0, barrelLen, radius * 0.145);
  }

  const merged = mergeTurretParts(name, parts, scene);
  merged.rotation.y = elevationRad;
  merged.bakeCurrentTransformIntoVertices();
  return merged;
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

/** 组装好的独立 3D 炮塔对象 */
export interface Turret3DObject {
  pivot: TransformNode;
  houseMesh: Mesh;
  barrelMesh: Mesh;
  barbetteMesh: Mesh | null;
  material: StandardMaterial;
  setAimAngle(localAngle: number): void;
  setRecoil(kickRatio: number, kickDistance: number): void;
  dispose(): void;
}

/**
 * 组装一门完整的 3D 炮塔对象（pivot + 炮室 + 炮管 + 可选炮圈底座）。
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

  const barrelMesh = createTurretBarrelMesh(`turretBarrel_${name}`, scene, radius, barrelLen, variant);
  barrelMesh.material = material;
  barrelMesh.parent = pivot;
  barrelMesh.scaling.setAll(scale);
  barrelMesh.isPickable = false;
  if (typeof renderingGroupId === "number") barrelMesh.renderingGroupId = renderingGroupId;

  let barbetteMesh: Mesh | null = null;
  if (includeBarbette) {
    const barbetteH = radius * 0.22;
    const dia = radius * 2.15 * scale;
    barbetteMesh = makeFlatCylinder(`turretBarbette_${name}`, scene, dia * 0.94, dia, barbetteH, 12, 0, 0, barbetteH / 2, BARBETTE_COLOR);
    barbetteMesh.removeVerticesData(VertexBuffer.UVKind);
    barbetteMesh.material = material;
    barbetteMesh.parent = pivot;
    barbetteMesh.isPickable = false;
    if (typeof renderingGroupId === "number") barbetteMesh.renderingGroupId = renderingGroupId;
  }

  return {
    pivot,
    houseMesh,
    barrelMesh,
    barbetteMesh,
    material,
    setAimAngle(localAngle: number) {
      pivot.rotation.z = -localAngle;
    },
    setRecoil(kickRatio: number, kickDistance: number) {
      barrelMesh.position.x = -kickRatio * kickDistance * scale;
    },
    dispose() {
      pivot.dispose();
      if (ownsMaterial) material.dispose();
    },
  };
}
