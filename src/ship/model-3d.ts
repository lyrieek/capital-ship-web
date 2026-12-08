// 程序化低面数（Low-Poly）3D 舰船与炮塔网格构建器（纯顶点色 + 受光材质）。
// 坐标系约定：海面为 XY 平面（z = 0），相机在 -Z 侧看向 +Z，高度沿 -Z 抬升，吃水线以下为 +Z。
import { Color3, Mesh, MeshBuilder, type Scene, StandardMaterial, Vector3, VertexBuffer, VertexData } from "@babylonjs/core";
import { SHIP_BOW } from "../game/textures";
import { createLitVertexMaterial } from "../weapons";
import type { Ship } from "./ship";
import { getShipClassSpec } from "./ship-class";

// 舰体通用配色
const WATERLINE_COLOR = Color3.FromHexString("#1b242c");
const DECK_COLOR = Color3.FromHexString("#3c4650");
const BRIDGE_COLOR = Color3.FromHexString("#7b8691");
const BRIDGE_ROOF_COLOR = Color3.FromHexString("#9aa5b0");
const FUNNEL_COLOR = Color3.FromHexString("#2f3740");
const FUNNEL_CAP_COLOR = Color3.FromHexString("#191e24");
const BARBETTE_COLOR = Color3.FromHexString("#38414a");
const MAST_COLOR = Color3.FromHexString("#aeb7c0");
const TORPEDO_TUBE_COLOR = Color3.FromHexString("#525c66");
const LIFEBOAT_COLOR = Color3.FromHexString("#d8dee4");
const BREAKWATER_COLOR = Color3.FromHexString("#4a5560");

/** 舰种 3D 高度与比例参数 */
interface HullHeightProfile {
  /** 吃水深度（+Z） */
  draft: number;
  /** 主干舷高度（-Z） */
  freeboard: number;
  /** 甲板厚度（-Z） */
  deckThick: number;
  /** 炮圈底座高度（-Z） */
  barbetteHeight: number;
  /** 舰桥高度 */
  bridgeHeight: number;
  /** 烟囱高度 */
  funnelHeight: number;
}

const HULL_PROFILES: Record<Ship["shipClass"], HullHeightProfile> = {
  torpedoBoat: {
    draft: 1.8,
    freeboard: 4.8,
    deckThick: 0.7,
    barbetteHeight: 1.3,
    bridgeHeight: 6.0,
    funnelHeight: 5.0,
  },
  frigate: {
    draft: 2.5,
    freeboard: 7.2,
    deckThick: 0.9,
    barbetteHeight: 1.8,
    bridgeHeight: 9.8,
    funnelHeight: 8.2,
  },
};

/** 某舰种甲板上炮圈顶面的局部 Z 坐标（负值表示高于海面） */
export function getTurretMountZ(shipClass: Ship["shipClass"], shipSize: number): number {
  const p = HULL_PROFILES[shipClass];
  return -(p.freeboard + p.deckThick + p.barbetteHeight) * shipSize;
}

function paintVertexColor(mesh: Mesh, color: Color3, topTint = 1.04, bottomTint = 0.84): void {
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
    const z = positions[i * 3 + 2];
    // z 越小越高（越亮），z 越大越低（假 AO 压暗）
    const t = (z - minZ) / spanZ;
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
  paintVertexColor(box, color);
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
  // Babylon CreateCylinder 默认沿 Y 轴；绕 X 轴转 90° 使高度沿 Z 轴（-Z 为顶）
  const cyl = MeshBuilder.CreateCylinder(name, { diameterTop, diameterBottom, height, tessellation }, scene);
  cyl.rotation.x = -Math.PI / 2;
  cyl.position.set(x, y, zCenter);
  cyl.bakeCurrentTransformIntoVertices();
  cyl.convertToFlatShadedMesh();
  paintVertexColor(cyl, color);
  return cyl;
}

/**
 * 构建一个沿 Z 轴挤出的凸多边形棱柱（顶面在 zTop，底面在 zBottom；要求 polygon2D 按逆时针排列）。
 * 所有面使用独立顶点（flat-shaded），以获得清晰的 Low-Poly 棱角明暗。
 */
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

  // 计算中心点用于扇形封盖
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

  // 1. 顶面（朝 -Z，从 -Z 看顺时针为正面）
  const topStart = positions.length / 3;
  pushVert(cxTop, cyTop, zTop, topColor, 1.03);
  for (let i = 0; i < n; i++) {
    pushVert(polygonTop[i][0], polygonTop[i][1], zTop, topColor, 1.0);
  }
  for (let i = 0; i < n; i++) {
    const next = (i + 1) % n;
    indices.push(topStart, topStart + 1 + next, topStart + 1 + i);
  }

  // 2. 底面（朝 +Z）
  const botStart = positions.length / 3;
  pushVert(cxBot, cyBot, zBottom, sideColor, 0.72);
  for (let i = 0; i < n; i++) {
    pushVert(polygonBottom[i][0], polygonBottom[i][1], zBottom, sideColor, 0.75);
  }
  for (let i = 0; i < n; i++) {
    const next = (i + 1) % n;
    indices.push(botStart, botStart + 1 + i, botStart + 1 + next);
  }

  // 3. 侧面（每个面独立 4 个顶点，保证平直法线和垂直明暗渐变）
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

/** 舰体五边形轮廓（逆时针：右舷尾 → 右舷肩 → 舰首 → 左舷肩 → 左舷尾） */
function hullPolygon(len: number, wid: number, bow: number, scaleXY = 1): [number, number][] {
  const hl = (len / 2) * scaleXY;
  const hw = (wid / 2) * scaleXY;
  const shoulderX = (len / 2 - bow) * scaleXY;
  return [
    [-hl, -hw],
    [shoulderX, -hw],
    [hl, 0],
    [shoulderX, hw],
    [-hl, hw],
  ];
}

function mergeParts(name: string, parts: Mesh[], scene: Scene): Mesh {
  for (const part of parts) {
    // 部分内置网格（Box/Cylinder）自带 uv，而自定义棱柱没有；纯顶点色材质不需要 uv，统一移除以保证属性集一致
    part.removeVerticesData(VertexBuffer.UVKind);
    part.computeWorldMatrix(true);
  }
  const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, false);
  if (!merged) {
    return new Mesh(name, scene);
  }
  merged.name = name;
  merged.useVertexColors = true;
  return merged;
}

/** 创建受光标准材质（顶点色驱动颜色，支持命中闪白与沉船压暗/淡出） */
export function createLitShipMaterial(name: string, scene: Scene): StandardMaterial {
  return createLitVertexMaterial(name, scene);
}

/** 创建舰船水线柔和暗影（紧贴海面的椭圆顶点透明渐变网格，无需贴图） */
export function createShipShadowMesh(name: string, ship: Ship, scene: Scene, shipSize: number, renderingGroupId: number): Mesh {
  const rx = ship.len * 0.54 * shipSize;
  const ry = ship.wid * 0.68 * shipSize;
  const segments = 20;
  const positions: number[] = [0, 0, 0];
  const colors: number[] = [0, 0, 0, 0.36];
  const indices: number[] = [];

  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    positions.push(Math.cos(a) * rx, Math.sin(a) * ry, 0);
    colors.push(0, 0, 0, 0);
  }
  for (let i = 0; i < segments; i++) {
    const next = (i + 1) % segments;
    indices.push(0, 1 + next, 1 + i);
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
  mesh.hasVertexAlpha = true;
  mesh.isPickable = false;
  mesh.renderingGroupId = renderingGroupId;
  mesh.alphaIndex = 0;

  const mat = new StandardMaterial(`${name}_mat`, scene);
  mat.diffuseColor = Color3.Black();
  mat.emissiveColor = Color3.Black();
  mat.specularColor = Color3.Black();
  mat.disableDepthWrite = true;
  mesh.material = mat;
  return mesh;
}

/** 构建多联鱼雷发射管模块（局部围绕 x, y, zDeck） */
function createTorpedoPodParts(
  name: string,
  scene: Scene,
  x: number,
  y: number,
  zDeck: number,
  tubeLen: number,
  tubeDia: number,
  tubeCount: number,
  yawRad: number,
  shipSize: number,
): Mesh[] {
  const mountH = 1.1 * shipSize;
  const zTubes = zDeck - mountH - tubeDia * 0.55;
  const parts: Mesh[] = [
    makeFlatBox(`${name}_base`, scene, tubeLen * 0.48, tubeDia * (tubeCount + 0.3), mountH, x, y, zDeck - mountH / 2, BARBETTE_COLOR),
  ];

  const spacing = tubeDia * 1.08;
  const startOffset = -((tubeCount - 1) * spacing) / 2;
  for (let i = 0; i < tubeCount; i++) {
    const localY = startOffset + i * spacing;
    const tube = MeshBuilder.CreateCylinder(`${name}_tube_${i}`, { diameter: tubeDia, height: tubeLen, tessellation: 8 }, scene);
    tube.rotation.z = -Math.PI / 2;
    tube.position.set(0, localY, 0);
    tube.bakeCurrentTransformIntoVertices();
    tube.rotation.z = yawRad;
    tube.position.set(x, y, zTubes);
    tube.bakeCurrentTransformIntoVertices();
    tube.convertToFlatShadedMesh();
    paintVertexColor(tube, TORPEDO_TUBE_COLOR);
    parts.push(tube);
  }
  return parts;
}

/** 构建舰船桅杆与雷达横桁 */
function createMastParts(
  name: string,
  scene: Scene,
  x: number,
  zBase: number,
  height: number,
  baseDia: number,
  yardWidth: number,
  shipSize: number,
): Mesh[] {
  const zMid = zBase - height / 2;
  const zYard = zBase - height * 0.72;
  return [
    makeFlatCylinder(`${name}_pole`, scene, baseDia * 0.45, baseDia, height, 6, x, 0, zMid, MAST_COLOR),
    makeFlatBox(`${name}_yard`, scene, 0.7 * shipSize, yardWidth, 0.55 * shipSize, x, 0, zYard, MAST_COLOR),
    makeFlatBox(`${name}_radar`, scene, 1.4 * shipSize, yardWidth * 0.42, 0.9 * shipSize, x, 0, zBase - height - 0.35 * shipSize, BRIDGE_ROOF_COLOR),
  ];
}

/** 构建船首 V 形防浪板 */
function createBreakwaterParts(name: string, scene: Scene, x: number, halfSpanY: number, zDeck: number, shipSize: number): Mesh[] {
  const h = 1.05 * shipSize;
  const thick = 0.85 * shipSize;
  const wingLen = halfSpanY * 1.15;
  const makeWing = (suffix: string, side: 1 | -1) => {
    const wing = MeshBuilder.CreateBox(`${name}_${suffix}`, { width: thick, height: wingLen, depth: h }, scene);
    wing.rotation.z = side * 0.42;
    wing.position.set(x - halfSpanY * 0.2, side * (halfSpanY * 0.52), zDeck - h / 2);
    wing.bakeCurrentTransformIntoVertices();
    wing.convertToFlatShadedMesh();
    paintVertexColor(wing, BREAKWATER_COLOR);
    return wing;
  };
  return [makeWing("l", 1), makeWing("r", -1)];
}

/** 构建鱼雷艇上层建筑与装备细节 */
function createTorpedoBoatSuperstructure(
  name: string,
  scene: Scene,
  len: number,
  wid: number,
  zDeck: number,
  profile: HullHeightProfile,
  bridgeColor: Color3,
  shipSize: number,
  includeTorpedoTubes = true,
): Mesh[] {
  const bridgeX = -0.01 * len;
  const bridgeLen = 0.14 * len;
  const bridgeWid = wid * 0.52;
  const tier1H = profile.bridgeHeight * 0.64 * shipSize;
  const tier2H = profile.bridgeHeight * 0.36 * shipSize;
  const funnelX = -0.125 * len;
  const funnelH = profile.funnelHeight * shipSize;
  const funnelD = wid * 0.21;

  return [
    // 主驾驶室 + 顶部观察台
    makeFlatBox(`${name}_bridge1`, scene, bridgeLen, bridgeWid, tier1H, bridgeX, 0, zDeck - tier1H / 2, bridgeColor),
    makeFlatBox(
      `${name}_bridge2`,
      scene,
      bridgeLen * 0.62,
      bridgeWid * 0.72,
      tier2H,
      bridgeX + bridgeLen * 0.1,
      0,
      zDeck - tier1H - tier2H / 2,
      BRIDGE_ROOF_COLOR,
    ),
    // 紧凑雷达桅杆
    ...createMastParts(
      `${name}_mast`,
      scene,
      bridgeX + bridgeLen * 0.12,
      zDeck - tier1H - tier2H,
      5.2 * shipSize,
      1.3 * shipSize,
      wid * 0.36,
      shipSize,
    ),
    // 烟囱
    makeFlatCylinder(`${name}_funnel`, scene, funnelD * 0.88, funnelD, funnelH, 8, funnelX, 0, zDeck - funnelH / 2, FUNNEL_COLOR),
    makeFlatCylinder(
      `${name}_funnelCap`,
      scene,
      funnelD * 0.94,
      funnelD * 0.92,
      0.7 * shipSize,
      8,
      funnelX,
      0,
      zDeck - funnelH - 0.25 * shipSize,
      FUNNEL_CAP_COLOR,
    ),
    // 左右舷双联鱼雷发射管
    ...(includeTorpedoTubes
      ? [
          ...createTorpedoPodParts(`${name}_torpL`, scene, -0.08 * len, wid * 0.35, zDeck, 12.5 * shipSize, 1.45 * shipSize, 2, 0.14, shipSize),
          ...createTorpedoPodParts(`${name}_torpR`, scene, -0.08 * len, -wid * 0.35, zDeck, 12.5 * shipSize, 1.45 * shipSize, 2, -0.14, shipSize),
        ]
      : []),
    // 舰首防浪板 + 舰尾深水炸弹架
    ...createBreakwaterParts(`${name}_bw`, scene, 0.33 * len, wid * 0.24, zDeck, shipSize),
    makeFlatBox(
      `${name}_rackL`,
      scene,
      5.5 * shipSize,
      2.2 * shipSize,
      1.2 * shipSize,
      -0.41 * len,
      wid * 0.22,
      zDeck - 0.6 * shipSize,
      BARBETTE_COLOR,
    ),
    makeFlatBox(
      `${name}_rackR`,
      scene,
      5.5 * shipSize,
      2.2 * shipSize,
      1.2 * shipSize,
      -0.41 * len,
      -wid * 0.22,
      zDeck - 0.6 * shipSize,
      BARBETTE_COLOR,
    ),
  ];
}

/** 构建护卫舰上层建筑与装备细节（舰桥前置在主炮与舯部炮之间，烟囱与尾甲板室在舯后） */
function createFrigateSuperstructure(
  name: string,
  scene: Scene,
  len: number,
  wid: number,
  zDeck: number,
  profile: HullHeightProfile,
  bridgeColor: Color3,
  shipSize: number,
): Mesh[] {
  const bridgeX = 0.155 * len;
  const bridgeLen = 0.12 * len;
  const bridgeWid = wid * 0.54;
  const tier1H = profile.bridgeHeight * 0.52 * shipSize;
  const tier2H = profile.bridgeHeight * 0.48 * shipSize;

  const funnelX = -0.115 * len;
  const funnelH = profile.funnelHeight * shipSize;
  const funnelD = wid * 0.26;

  const aftHouseX = -0.225 * len;
  const aftHouseH = 4.2 * shipSize;

  return [
    // 前主舰桥 + 露天翼桥 + 上层指挥塔
    makeFlatBox(`${name}_bridge1`, scene, bridgeLen, bridgeWid, tier1H, bridgeX, 0, zDeck - tier1H / 2, bridgeColor),
    makeFlatBox(
      `${name}_wings`,
      scene,
      bridgeLen * 0.45,
      wid * 0.76,
      1.1 * shipSize,
      bridgeX + bridgeLen * 0.08,
      0,
      zDeck - tier1H + 0.4 * shipSize,
      BRIDGE_ROOF_COLOR,
    ),
    makeFlatBox(
      `${name}_bridge2`,
      scene,
      bridgeLen * 0.64,
      bridgeWid * 0.7,
      tier2H,
      bridgeX + bridgeLen * 0.06,
      0,
      zDeck - tier1H - tier2H / 2,
      BRIDGE_ROOF_COLOR,
    ),
    // 主桅杆
    ...createMastParts(
      `${name}_mast`,
      scene,
      bridgeX - bridgeLen * 0.12,
      zDeck - tier1H - tier2H,
      8.2 * shipSize,
      1.8 * shipSize,
      wid * 0.44,
      shipSize,
    ),
    // 主烟囱
    makeFlatCylinder(`${name}_funnel`, scene, funnelD * 0.88, funnelD, funnelH, 8, funnelX, 0, zDeck - funnelH / 2, FUNNEL_COLOR),
    makeFlatCylinder(
      `${name}_funnelCap`,
      scene,
      funnelD * 0.94,
      funnelD * 0.92,
      0.9 * shipSize,
      8,
      funnelX,
      0,
      zDeck - funnelH - 0.35 * shipSize,
      FUNNEL_CAP_COLOR,
    ),
    // 舯后甲板室 + 副桅
    makeFlatBox(`${name}_aftHouse`, scene, 0.095 * len, wid * 0.44, aftHouseH, aftHouseX, 0, zDeck - aftHouseH / 2, bridgeColor),
    ...createMastParts(`${name}_aftMast`, scene, aftHouseX, zDeck - aftHouseH, 4.6 * shipSize, 1.2 * shipSize, wid * 0.28, shipSize),
    // 左右舷三联鱼雷发射管
    ...createTorpedoPodParts(`${name}_torpL`, scene, -0.17 * len, wid * 0.36, zDeck, 14.5 * shipSize, 1.35 * shipSize, 3, 0.12, shipSize),
    ...createTorpedoPodParts(`${name}_torpR`, scene, -0.17 * len, -wid * 0.36, zDeck, 14.5 * shipSize, 1.35 * shipSize, 3, -0.12, shipSize),
    // 左右舷舰载小艇
    makeFlatBox(
      `${name}_boatL`,
      scene,
      9.5 * shipSize,
      3.0 * shipSize,
      2.0 * shipSize,
      -0.11 * len,
      wid * 0.38,
      zDeck - 1.3 * shipSize,
      LIFEBOAT_COLOR,
    ),
    makeFlatBox(
      `${name}_boatR`,
      scene,
      9.5 * shipSize,
      3.0 * shipSize,
      2.0 * shipSize,
      -0.11 * len,
      -wid * 0.38,
      zDeck - 1.3 * shipSize,
      LIFEBOAT_COLOR,
    ),
    // 舰首防浪板 + 舰尾起降/作业平台标块
    ...createBreakwaterParts(`${name}_bw`, scene, 0.385 * len, wid * 0.25, zDeck, shipSize),
    makeFlatBox(`${name}_sternPad`, scene, 11 * shipSize, wid * 0.48, 0.45 * shipSize, -0.455 * len, 0, zDeck - 0.22 * shipSize, BARBETTE_COLOR),
  ];
}

export type HullMeshShip = Pick<Ship, "shipClass" | "len" | "wid" | "light" | "dark">;

export interface HullMeshOptions {
  includeTorpedoTubes?: boolean;
}

/** 仅构建鱼雷艇双联鱼雷发射管网格（用于港口建造阶段分步显示武器） */
export function createShipTorpedoTubeMesh(name: string, ship: HullMeshShip, scene: Scene, shipSize: number): Mesh {
  const profile = HULL_PROFILES[ship.shipClass];
  const len = ship.len * shipSize;
  const wid = ship.wid * shipSize;
  const zDeckTop = -(profile.freeboard + profile.deckThick) * shipSize;
  const parts = [
    ...createTorpedoPodParts(`${name}_torpL`, scene, -0.08 * len, wid * 0.35, zDeckTop, 12.5 * shipSize, 1.45 * shipSize, 2, 0.14, shipSize),
    ...createTorpedoPodParts(`${name}_torpR`, scene, -0.08 * len, -wid * 0.35, zDeckTop, 12.5 * shipSize, 1.45 * shipSize, 2, -0.14, shipSize),
  ];
  return mergeParts(name, parts, scene);
}

/** 构建 3D 舰体网格（吃水线 + 干舷船壳 + 甲板 + 分舰种上层建筑与装备 + 炮圈底座） */
export function createShipHullMesh(name: string, ship: HullMeshShip, scene: Scene, shipSize: number, options?: HullMeshOptions): Mesh {
  const includeTorpedoTubes = options?.includeTorpedoTubes ?? true;
  const profile = HULL_PROFILES[ship.shipClass];
  const len = ship.len * shipSize;
  const wid = ship.wid * shipSize;
  const bow = SHIP_BOW * shipSize;

  const teamLight = Color3.FromHexString(ship.light);
  const teamDark = Color3.FromHexString(ship.dark);
  const hullSideColor = Color3.Lerp(teamDark, teamLight, 0.45);
  const deckTint = Color3.Lerp(DECK_COLOR, teamDark, 0.18);
  const bridgeTeamAccent = Color3.Lerp(BRIDGE_COLOR, teamLight, 0.25);

  const zDraft = profile.draft * shipSize;
  const zWaterlineTop = -0.6 * shipSize;
  const zFreeboardTop = -profile.freeboard * shipSize;
  const zDeckTop = -(profile.freeboard + profile.deckThick) * shipSize;

  const barbetteH = profile.barbetteHeight * shipSize;
  const spec = getShipClassSpec(ship.shipClass);
  const superstructure =
    ship.shipClass === "frigate"
      ? createFrigateSuperstructure(name, scene, len, wid, zDeckTop, profile, bridgeTeamAccent, shipSize)
      : createTorpedoBoatSuperstructure(name, scene, len, wid, zDeckTop, profile, bridgeTeamAccent, shipSize, includeTorpedoTubes);

  const parts: Mesh[] = [
    // 1. 水线以下吃水与防撞暗带（略微内收）
    createPrismMesh(
      `${name}_waterline`,
      scene,
      hullPolygon(len, wid, bow, 0.99),
      hullPolygon(len, wid, bow, 0.9),
      zWaterlineTop,
      zDraft,
      WATERLINE_COLOR,
      WATERLINE_COLOR,
    ),
    // 2. 主船壳干舷（微外倾，凸显军舰侧舷立体感）
    createPrismMesh(
      `${name}_hull`,
      scene,
      hullPolygon(len, wid, bow, 1.0),
      hullPolygon(len, wid, bow, 0.97),
      zFreeboardTop,
      zWaterlineTop,
      hullSideColor,
      hullSideColor,
    ),
    // 3. 主甲板层（略微内收形成舷墙/甲板边沿）
    createPrismMesh(
      `${name}_deck`,
      scene,
      hullPolygon(len - 3 * shipSize, wid - 3.2 * shipSize, bow * 0.92, 1.0),
      hullPolygon(len - 2 * shipSize, wid - 2.2 * shipSize, bow * 0.94, 1.0),
      zDeckTop,
      zFreeboardTop,
      deckTint,
      teamLight,
    ),
    // 4. 分舰种上层建筑与装备细节
    ...superstructure,
    // 5. 甲板炮圈底座（Barbette）：承接各可转动炮塔
    ...spec.turrets.map((mount, i) => {
      const bx = mount.offsetRatio * len;
      const diameter = 9 * mount.scale * 2.15 * shipSize;
      return makeFlatCylinder(
        `${name}_barbette_${i}`,
        scene,
        diameter * 0.94,
        diameter,
        barbetteH,
        12,
        bx,
        0,
        zDeckTop - barbetteH / 2,
        BARBETTE_COLOR,
      );
    }),
  ];

  return mergeParts(name, parts, scene);
}

/** 根据光照亮度与沉船/受击状态更新受光舰船材质 */
export function applyShipMaterialState(mat: StandardMaterial, darken: number, flash: number, alpha: number): void {
  mat.diffuseColor.set(darken, darken, darken);
  mat.emissiveColor.set(flash, flash, flash);
  mat.alpha = alpha;
}

/** 构造与 shipClass/team 无关的几何体缓存 key */
export function getHullGeometryKey(ship: Ship, shipSize: number): string {
  return `${ship.shipClass}:${ship.len}:${ship.wid}:${ship.light}:${ship.dark}:${shipSize}`;
}

/** 构造炮塔局部位置（挂在 hull 下） */
export function getTurretPivotOffset(ship: Pick<Ship, "shipClass" | "len">, offsetRatio: number, shipSize: number): Vector3 {
  return new Vector3(offsetRatio * ship.len * shipSize, 0, getTurretMountZ(ship.shipClass, shipSize));
}
