// 程序化低面数（Low-Poly）3D 舰船与炮塔网格构建器（纯顶点色 + 受光材质）。
// 坐标系约定：海面为 XY 平面（z = 0），相机在 -Z 侧看向 +Z，高度沿 -Z 抬升，吃水线以下为 +Z。
import { Color3, Mesh, MeshBuilder, type Scene, StandardMaterial, Vector3, VertexBuffer, VertexData } from "@babylonjs/core";
import { createLitVertexMaterial } from "../weapons";
import {
  DEFAULT_TURRET_RADIUS,
  getTurretMountZFromHull,
  type BoxModuleSpec,
  type BridgeModuleSpec,
  type FunnelModuleSpec,
  type HullBoxColorRole,
  type MastModuleSpec,
  type ShipHullModuleSpec,
  type ShipHullSpec,
  type TorpedoPodModuleSpec,
} from "./hull-spec";
import type { Ship } from "./ship";
import { buildBridgeWindowSlit, buildDeckAndHullDetails, buildFunnelSteamPipe } from "./hull-details";
import { getShipClassSpec, type ShipClassId, type ShipClassSpec, type ShipTurretSpec } from "./ship-class";

// 舰体通用配色（二战军舰低明度灰调：海军灰舷侧 + 深灰甲板 + 浅灰上层建筑）
const WATERLINE_COLOR = Color3.FromHexString("#1f262c");
const WARSHIP_HULL_GRAY = Color3.FromHexString("#7d8790");
const DECK_COLOR = Color3.FromHexString("#434c55");
const BRIDGE_COLOR = Color3.FromHexString("#8b949d");
const BRIDGE_ROOF_COLOR = Color3.FromHexString("#a3acb5");
const FUNNEL_COLOR = Color3.FromHexString("#363f48");
const FUNNEL_CAP_COLOR = Color3.FromHexString("#1c2228");
const BARBETTE_COLOR = Color3.FromHexString("#414a53");
const MAST_COLOR = Color3.FromHexString("#b2bac2");
const TORPEDO_TUBE_COLOR = Color3.FromHexString("#5a646e");
const LIFEBOAT_COLOR = Color3.FromHexString("#d4dadf");
const BREAKWATER_COLOR = Color3.FromHexString("#56606a");

/** 某舰种或舰体配置下，甲板上炮圈顶面的局部 Z 坐标（负值表示高于海面） */
export function getTurretMountZ(
  shipClassOrHull: ShipClassId | Pick<ShipHullSpec, "freeboard" | "deckThick" | "barbetteHeight">,
  shipSize: number,
): number {
  const hull = typeof shipClassOrHull === "string" ? getShipClassSpec(shipClassOrHull).hull : shipClassOrHull;
  return getTurretMountZFromHull(hull, shipSize);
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
  y: number,
  zBase: number,
  height: number,
  baseDia: number,
  yardWidth: number,
  shipSize: number,
): Mesh[] {
  const zMid = zBase - height / 2;
  const zYard = zBase - height * 0.72;
  return [
    makeFlatCylinder(`${name}_pole`, scene, baseDia * 0.45, baseDia, height, 6, x, y, zMid, MAST_COLOR),
    makeFlatBox(`${name}_yard`, scene, 0.7 * shipSize, yardWidth, 0.55 * shipSize, x, y, zYard, MAST_COLOR),
    makeFlatBox(`${name}_radar`, scene, 1.4 * shipSize, yardWidth * 0.42, 0.9 * shipSize, x, y, zBase - height - 0.35 * shipSize, BRIDGE_ROOF_COLOR),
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

interface ModuleBuildContext {
  name: string;
  scene: Scene;
  len: number;
  wid: number;
  shipSize: number;
  bridgeColor: Color3;
  seamAccentColor: Color3;
}

function resolveBoxColor(role: HullBoxColorRole, bridgeColor: Color3): Color3 {
  if (role === "bridge") return bridgeColor;
  if (role === "roof") return BRIDGE_ROOF_COLOR;
  if (role === "lifeboat") return LIFEBOAT_COLOR;
  if (role === "funnel") return FUNNEL_COLOR;
  return BARBETTE_COLOR;
}

function buildBridgeModule(ctx: ModuleBuildContext, mod: BridgeModuleSpec, idx: number, baseX: number, baseY: number, zBase: number): Mesh[] {
  const bridgeLen = mod.lenRatio * ctx.len;
  const bridgeWid = mod.widRatio * ctx.wid;
  const totalH = mod.height * ctx.shipSize;
  const tier1Ratio = mod.tier2 ? (mod.tier1Ratio ?? 0.64) : 1;
  const tier1H = totalH * tier1Ratio;
  const tier2H = totalH * (1 - tier1Ratio);

  const parts: Mesh[] = [
    // 舰桥底部缝隙：低透明感的阵营色嵌边（仍受偏移色影响）
    makeFlatBox(
      `${ctx.name}_m${idx}_bridgeSeam`,
      ctx.scene,
      bridgeLen + 0.9 * ctx.shipSize,
      bridgeWid + 0.9 * ctx.shipSize,
      0.34 * ctx.shipSize,
      baseX,
      baseY,
      zBase - 0.17 * ctx.shipSize,
      ctx.seamAccentColor,
    ),
    makeFlatBox(`${ctx.name}_m${idx}_bridge1`, ctx.scene, bridgeLen, bridgeWid, tier1H, baseX, baseY, zBase - tier1H / 2, ctx.bridgeColor),
  ];

  if (mod.wings) {
    parts.push(
      makeFlatBox(
        `${ctx.name}_m${idx}_wings`,
        ctx.scene,
        bridgeLen * mod.wings.lenScale,
        ctx.wid * mod.wings.widRatio,
        mod.wings.height * ctx.shipSize,
        baseX + bridgeLen * mod.wings.xShiftRatio,
        baseY,
        zBase - tier1H + mod.wings.zOffset * ctx.shipSize,
        BRIDGE_ROOF_COLOR,
      ),
    );
  }

  if (mod.tier2 && tier2H > 0) {
    const t2Len = bridgeLen * mod.tier2.lenScale;
    const t2Wid = bridgeWid * mod.tier2.widScale;
    const t2X = baseX + bridgeLen * mod.tier2.xShiftRatio;
    const t2Z = zBase - tier1H - tier2H / 2;
    parts.push(
      makeFlatBox(`${ctx.name}_m${idx}_bridge2`, ctx.scene, t2Len, t2Wid, tier2H, t2X, baseY, t2Z, BRIDGE_ROOF_COLOR),
      ...buildBridgeWindowSlit(`${ctx.name}_m${idx}_b2`, ctx.scene, t2X, baseY, t2Z, t2Len, t2Wid, tier2H, {
        makeFlatBox,
        makeFlatCylinder,
      }),
    );
  }

  return parts;
}

function buildFunnelModule(ctx: ModuleBuildContext, mod: FunnelModuleSpec, idx: number, baseX: number, baseY: number, zBase: number): Mesh[] {
  const funnelD = mod.widRatio * ctx.wid;
  const funnelH = mod.height * ctx.shipSize;
  const capH = mod.capHeight * ctx.shipSize;
  const capOffset = (mod.capZOffset ?? 0.25) * ctx.shipSize;
  return [
    // 烟囱底座接缝：隐约的阵营色识别环
    makeFlatCylinder(
      `${ctx.name}_m${idx}_funnelSeam`,
      ctx.scene,
      funnelD * 1.06,
      funnelD * 1.12,
      0.32 * ctx.shipSize,
      8,
      baseX,
      baseY,
      zBase - 0.16 * ctx.shipSize,
      ctx.seamAccentColor,
    ),
    makeFlatCylinder(`${ctx.name}_m${idx}_funnel`, ctx.scene, funnelD * 0.88, funnelD, funnelH, 8, baseX, baseY, zBase - funnelH / 2, FUNNEL_COLOR),
    makeFlatCylinder(
      `${ctx.name}_m${idx}_funnelCap`,
      ctx.scene,
      funnelD * 0.94,
      funnelD * 0.92,
      capH,
      8,
      baseX,
      baseY,
      zBase - funnelH - capOffset,
      FUNNEL_CAP_COLOR,
    ),
    buildFunnelSteamPipe(`${ctx.name}_m${idx}_funnel`, ctx.scene, baseX, baseY, zBase, funnelD, funnelH, ctx.shipSize, {
      makeFlatBox,
      makeFlatCylinder,
    }),
  ];
}

function buildMastModule(ctx: ModuleBuildContext, mod: MastModuleSpec, idx: number, baseX: number, baseY: number, zBase: number): Mesh[] {
  return createMastParts(
    `${ctx.name}_m${idx}_mast`,
    ctx.scene,
    baseX,
    baseY,
    zBase,
    mod.height * ctx.shipSize,
    mod.baseDia * ctx.shipSize,
    mod.yardWidRatio * ctx.wid,
    ctx.shipSize,
  );
}

function buildTorpedoPodModule(ctx: ModuleBuildContext, mod: TorpedoPodModuleSpec, idx: number, baseX: number, zBase: number): Mesh[] {
  const sides: (1 | -1)[] = mod.mirrorY ? [1, -1] : [1];
  const parts: Mesh[] = [];
  for (const side of sides) {
    const suffix = side > 0 ? "L" : "R";
    parts.push(
      ...createTorpedoPodParts(
        `${ctx.name}_m${idx}_torp${suffix}`,
        ctx.scene,
        baseX,
        (mod.yRatio ?? 0) * ctx.wid * side,
        zBase,
        mod.tubeLen * ctx.shipSize,
        mod.tubeDia * ctx.shipSize,
        mod.tubeCount,
        mod.yawRad * side,
        ctx.shipSize,
      ),
    );
  }
  return parts;
}

function buildBoxModule(ctx: ModuleBuildContext, mod: BoxModuleSpec, idx: number, baseX: number, zBase: number): { parts: Mesh[]; zTop: number } {
  const boxLen = mod.len === undefined ? (mod.lenRatio ?? 0.1) * ctx.len : mod.len * ctx.shipSize;
  const boxWid = mod.wid === undefined ? (mod.widRatio ?? 0.2) * ctx.wid : mod.wid * ctx.shipSize;
  const boxH = mod.height * ctx.shipSize;
  const zCenter = mod.zLift === undefined ? zBase - boxH / 2 : zBase - mod.zLift * ctx.shipSize;
  const color = resolveBoxColor(mod.color, ctx.bridgeColor);
  const sides: (1 | -1)[] = mod.mirrorY ? [1, -1] : [1];
  const parts = sides.map((side) => {
    const suffix = mod.mirrorY ? (side > 0 ? "L" : "R") : "";
    const y = (mod.yRatio ?? 0) * ctx.wid * side;
    return makeFlatBox(`${ctx.name}_m${idx}_box${suffix}`, ctx.scene, boxLen, boxWid, boxH, baseX, y, zCenter, color);
  });
  return { parts, zTop: zCenter - boxH / 2 };
}

/** 按声明式模块列表构建 3D 部件，同时记录各带 id 模块的顶部锚点供后续模块挂载 */
function buildHullModules(
  ctx: ModuleBuildContext,
  modules: readonly ShipHullModuleSpec[],
  zDeckTop: number,
  filter?: (mod: ShipHullModuleSpec) => boolean,
): Mesh[] {
  const parts: Mesh[] = [];
  const anchors = new Map<string, { x: number; zTop: number }>();

  for (let i = 0; i < modules.length; i++) {
    const mod = modules[i];
    const parent = mod.mountOn ? anchors.get(mod.mountOn) : undefined;
    const baseX = (parent ? parent.x : 0) + mod.xRatio * ctx.len;
    const baseY = (mod.yRatio ?? 0) * ctx.wid;
    const zBase = parent ? parent.zTop : zDeckTop;

    let zTop = zBase;
    const enabled = !filter || filter(mod);

    if (mod.kind === "bridge") {
      zTop = zBase - mod.height * ctx.shipSize;
      if (enabled) parts.push(...buildBridgeModule(ctx, mod, i, baseX, baseY, zBase));
    } else if (mod.kind === "funnel") {
      const capH = mod.capHeight * ctx.shipSize;
      zTop = zBase - mod.height * ctx.shipSize - capH;
      if (enabled) parts.push(...buildFunnelModule(ctx, mod, i, baseX, baseY, zBase));
    } else if (mod.kind === "mast") {
      zTop = zBase - mod.height * ctx.shipSize;
      if (enabled) parts.push(...buildMastModule(ctx, mod, i, baseX, baseY, zBase));
    } else if (mod.kind === "torpedoPod") {
      if (enabled) parts.push(...buildTorpedoPodModule(ctx, mod, i, baseX, zBase));
    } else if (mod.kind === "breakwater") {
      if (enabled)
        parts.push(...createBreakwaterParts(`${ctx.name}_m${i}_bw`, ctx.scene, baseX, mod.halfSpanWidRatio * ctx.wid, zBase, ctx.shipSize));
    } else {
      const built = buildBoxModule(ctx, mod, i, baseX, zBase);
      zTop = built.zTop;
      if (enabled) parts.push(...built.parts);
      else for (const p of built.parts) p.dispose();
    }

    if (mod.id) anchors.set(mod.id, { x: baseX, zTop });
  }

  return parts;
}

export interface HullMeshShip {
  shipClass?: ShipClassId;
  spec?: Pick<ShipClassSpec, "hull" | "turrets">;
  hull?: ShipHullSpec;
  turrets?: readonly ShipTurretSpec[];
  len: number;
  wid: number;
  light: string;
  dark: string;
}

export interface HullMeshOptions {
  includeTorpedoTubes?: boolean;
  /** 阵营色混入倍率（默认 1；0 为纯军舰灰，越大阵营色与缝隙嵌边越明显） */
  teamTintScale?: number;
}

function resolveHullAndTurrets(ship: Pick<HullMeshShip, "shipClass" | "spec" | "hull" | "turrets">): {
  hull: ShipHullSpec;
  turrets: readonly ShipTurretSpec[];
} {
  const classSpec = ship.spec ?? getShipClassSpec(ship.shipClass ?? "torpedoBoat");
  return {
    hull: ship.hull ?? classSpec.hull,
    turrets: ship.turrets ?? classSpec.turrets,
  };
}

/** 仅构建鱼雷发射管模块网格（用于港口建造阶段分步显示武器） */
export function createShipTorpedoTubeMesh(name: string, ship: HullMeshShip, scene: Scene, shipSize: number): Mesh {
  const { hull } = resolveHullAndTurrets(ship);
  const len = ship.len * shipSize;
  const wid = ship.wid * shipSize;
  const zDeckTop = -(hull.freeboard + hull.deckThick) * shipSize;
  const teamLight = Color3.FromHexString(ship.light);
  const bridgeColor = Color3.Lerp(BRIDGE_COLOR, teamLight, 0.09);
  const seamAccentColor = Color3.Lerp(DECK_COLOR, teamLight, 0.28);

  const parts = buildHullModules(
    { name, scene, len, wid, shipSize, bridgeColor, seamAccentColor },
    hull.modules,
    zDeckTop,
    (mod) => mod.kind === "torpedoPod",
  );
  return mergeParts(name, parts, scene);
}

/** 构建 3D 舰体网格（吃水线 + 干舷船壳 + 甲板 + 缝隙阵营嵌边 + 数据驱动上层建筑 + 炮圈底座） */
export function createShipHullMesh(name: string, ship: HullMeshShip, scene: Scene, shipSize: number, options?: HullMeshOptions): Mesh {
  const includeTorpedoTubes = options?.includeTorpedoTubes ?? true;
  const { hull, turrets } = resolveHullAndTurrets(ship);
  const len = ship.len * shipSize;
  const wid = ship.wid * shipSize;
  const bow = Math.min(hull.bowLength * shipSize, len * 0.48);

  // 二战军舰灰为主色调，仅在缝隙/嵌边处混入较淡、似半透明的阵营色（仍读取 ship.light/dark，因此保留色相偏移）
  const tintScale = Math.max(0, options?.teamTintScale ?? 1);
  const tint = (weight: number) => Math.min(1, weight * tintScale);
  const teamLight = Color3.FromHexString(ship.light);
  const teamDark = Color3.FromHexString(ship.dark);
  const teamMid = Color3.Lerp(teamDark, teamLight, 0.5);
  const hullSideColor = Color3.Lerp(WARSHIP_HULL_GRAY, teamMid, tint(0.08));
  const deckTint = Color3.Lerp(DECK_COLOR, teamDark, tint(0.07));
  const deckEdgeSeam = Color3.Lerp(WARSHIP_HULL_GRAY, teamLight, tint(0.3));
  const waterlineSeamColor = Color3.Lerp(WATERLINE_COLOR, teamLight, tint(0.34));
  const bridgeTeamAccent = Color3.Lerp(BRIDGE_COLOR, teamLight, tint(0.09));
  const seamAccentColor = Color3.Lerp(DECK_COLOR, teamLight, tint(0.28));

  const zDraft = hull.draft * shipSize;
  const zWaterlineTop = -hull.waterlineHeight * shipSize;
  const zFreeboardTop = -hull.freeboard * shipSize;
  const zDeckTop = -(hull.freeboard + hull.deckThick) * shipSize;
  const wlSeamH = Math.min(0.42 * shipSize, Math.abs(zFreeboardTop - zWaterlineTop) * 0.14);

  const barbetteH = hull.barbetteHeight * shipSize;
  const turretRadius = hull.turretRadius ?? DEFAULT_TURRET_RADIUS;

  const superstructure = buildHullModules(
    { name, scene, len, wid, shipSize, bridgeColor: bridgeTeamAccent, seamAccentColor },
    hull.modules,
    zDeckTop,
    includeTorpedoTubes ? undefined : (mod) => mod.kind !== "torpedoPod",
  );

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
    // 1b. 水线接缝细带（低饱和/半透明感的偏移阵营色）
    createPrismMesh(
      `${name}_waterlineSeam`,
      scene,
      hullPolygon(len, wid, bow, 0.986),
      hullPolygon(len, wid, bow, 0.982),
      zWaterlineTop - wlSeamH,
      zWaterlineTop,
      waterlineSeamColor,
      waterlineSeamColor,
    ),
    // 2. 主船壳干舷（二战军舰灰，微外倾凸显立体感）
    createPrismMesh(
      `${name}_hull`,
      scene,
      hullPolygon(len, wid, bow, 1.0),
      hullPolygon(len, wid, bow, 0.975),
      zFreeboardTop,
      zWaterlineTop - wlSeamH,
      hullSideColor,
      hullSideColor,
    ),
    // 3. 主甲板层（舷墙接缝侧边带淡阵营色）
    createPrismMesh(
      `${name}_deck`,
      scene,
      hullPolygon(len - 3 * shipSize, wid - 3.2 * shipSize, bow * 0.92, 1.0),
      hullPolygon(len - 2 * shipSize, wid - 2.2 * shipSize, bow * 0.94, 1.0),
      zDeckTop,
      zFreeboardTop,
      deckTint,
      deckEdgeSeam,
    ),
    // 3b. 甲板拼缝、锚机锚链、系缆桩、舷侧防擦条与小舱盖细节
    ...buildDeckAndHullDetails(name, scene, len, wid, bow, zDeckTop, zFreeboardTop, shipSize, {
      makeFlatBox,
      makeFlatCylinder,
    }),
    // 4. 数据驱动上层建筑与装备细节
    ...superstructure,
    // 5. 甲板炮圈底座（Barbette）：底圈嵌细微阵营缝隙色，背负式炮塔自动增高
    ...turrets.flatMap((mount, i) => {
      const bx = mount.offsetRatio * len;
      const diameter = turretRadius * mount.scale * 2.15 * shipSize;
      const liftH = (mount.zLift ?? 0) * shipSize;
      const totalH = barbetteH + liftH;
      return [
        makeFlatCylinder(
          `${name}_barbetteSeam_${i}`,
          scene,
          diameter * 1.04,
          diameter * 1.08,
          0.26 * shipSize,
          12,
          bx,
          0,
          zDeckTop - 0.13 * shipSize,
          seamAccentColor,
        ),
        makeFlatCylinder(
          `${name}_barbette_${i}`,
          scene,
          diameter * 0.94,
          diameter * (liftH > 0 ? 1.04 : 1),
          totalH,
          12,
          bx,
          0,
          zDeckTop - totalH / 2,
          BARBETTE_COLOR,
        ),
      ];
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
export function getHullGeometryKey(ship: Pick<HullMeshShip, "shipClass" | "len" | "wid" | "light" | "dark">, shipSize: number): string {
  return `${ship.shipClass ?? "custom"}:${ship.len}:${ship.wid}:${ship.light}:${ship.dark}:${shipSize}`;
}

/** 构造炮塔局部位置（挂在 hull 下） */
export function getTurretPivotOffset(
  ship: Pick<HullMeshShip, "shipClass" | "spec" | "hull" | "len">,
  offsetRatio: number,
  shipSize: number,
): Vector3 {
  const { hull } = resolveHullAndTurrets(ship);
  return new Vector3(offsetRatio * ship.len * shipSize, 0, getTurretMountZFromHull(hull, shipSize));
}
