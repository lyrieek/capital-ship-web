// 岛屿植被 3D 原型网格工厂：寒带针叶生态家族、热带椰林雨林生态家族，以及野草簇与苔原/热带花丛微元素。
// 采用共享顶点索引雕塑球体 + 连续弯曲树干 + 两点锚定分枝 + 双面薄叶索引，
// 既杜绝树干/分枝断开错位，又把全图顶点开销压低近 10 倍，并允许所有批次开启硬件背面剔除、共用 1 份冻结材质。
import { Color3, Mesh, MeshBuilder, Quaternion, type Scene, Vector3, VertexBuffer, VertexData } from "@babylonjs/core";
import { createIndexedUnitSphere } from "./props";
import type { RgbColor, TerrainStyle } from "./style";

const PALM_TRUNK_HEIGHT = 25;
const PALM_TRUNK_DIAMETER = 2.0;
const PALM_FROND_LENGTH = 15.0;
const PALM_FROND_WIDTH = 3.5;
const PINE_HEIGHT = 31;

function toColor3(c: RgbColor): Color3 {
  return new Color3(c.r, c.g, c.b);
}

/** 烘焙当前变换后再按世界高度轴 (-Z 向上) + 顶面受光涂顶点色，并移除无用 UV 保证可合批 */
function bakeAndPaintVertical(mesh: Mesh, color: Color3, topBoost = 1.14, bottomShade = 0.72, topColor?: Color3): void {
  mesh.bakeCurrentTransformIntoVertices();
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
  const indices = mesh.getIndices();
  if (!positions || !indices) return;

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  mesh.updateVerticesData(VertexBuffer.NormalKind, normals);

  const count = positions.length / 3;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < count; i++) {
    const z = positions[i * 3 + 2];
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const spanZ = Math.max(0.01, maxZ - minZ);
  const colors = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const t = (positions[i * 3 + 2] - minZ) / spanZ;
    const up = Math.max(0, -normals[i * 3 + 2]);
    const shade = topBoost + (bottomShade - topBoost) * t + up * 0.06;
    const base = topColor ? Color3.Lerp(topColor, color, t) : color;
    colors[i * 4] = Math.min(1, base.r * shade);
    colors[i * 4 + 1] = Math.min(1, base.g * shade);
    colors[i * 4 + 2] = Math.min(1, base.b * shade);
    colors[i * 4 + 3] = 1;
  }
  mesh.setVerticesData(VertexBuffer.ColorKind, colors);
  mesh.removeVerticesData(VertexBuffer.UVKind);
  mesh.useVertexColors = true;
}

/** 创建沿场景 -Z 竖立的圆柱/圆锥，并可选绕垂直 Z 轴旋转 */
function createUprightCylinder(
  name: string,
  opts: { diameterBottom: number; diameterTop: number; height: number; tessellation: number; subdivisions?: number },
  zCenter: number,
  twistZ: number,
  scene: Scene,
  offsetX = 0,
  offsetY = 0,
): Mesh {
  const cyl = MeshBuilder.CreateCylinder(name, opts, scene);
  cyl.rotation.x = -Math.PI / 2;
  cyl.bakeCurrentTransformIntoVertices();
  if (twistZ !== 0) {
    cyl.rotation.z = twistZ;
    cyl.bakeCurrentTransformIntoVertices();
  }
  cyl.position.set(offsetX, offsetY, zCenter);
  return cyl;
}

/**
 * 创建由起点 start 精确连到终点 end 的树干/分枝圆柱（两点锚定，数学上绝不可能错位断开）。
 */
function createAnchoredLimb(
  name: string,
  scene: Scene,
  start: Vector3,
  end: Vector3,
  dBot: number,
  dTop: number,
  sides: number,
  color: Color3,
  topColor?: Color3,
): Mesh {
  const delta = end.subtract(start);
  const len = Math.max(0.01, delta.length());
  const cyl = MeshBuilder.CreateCylinder(name, { diameterBottom: dBot, diameterTop: dTop, height: len, tessellation: sides }, scene);
  const dir = delta.scale(1 / len);
  const q = Quaternion.Identity();
  Quaternion.FromUnitVectorsToRef(Vector3.Up(), dir, q);
  cyl.rotationQuaternion = q;
  cyl.position.copyFrom(start.add(end).scale(0.5));
  bakeAndPaintVertical(cyl, color, 1.06, 0.72, topColor);
  return cyl;
}

interface CurvedTrunkOpts {
  height: number;
  dBot: number;
  dTop: number;
  leanX: number;
  leanY: number;
  colorBot: Color3;
  colorTop: Color3;
  rings?: number;
  sides?: number;
}

/** 创建单根连续弯曲的树干（通过细分圆柱顶点沿抛物线平滑弯曲，100% 不断裂且无多余端盖） */
function createCurvedTrunk(name: string, scene: Scene, opts: CurvedTrunkOpts): Mesh {
  const { height, dBot, dTop, leanX, leanY, colorBot, colorTop, rings = 5, sides = 6 } = opts;
  const cyl = createUprightCylinder(
    name,
    { diameterBottom: dBot, diameterTop: dTop, height: height + 1.4, tessellation: sides, subdivisions: rings },
    -height * 0.5 + 0.7,
    0,
    scene,
  );
  cyl.bakeCurrentTransformIntoVertices();
  const pos = cyl.getVerticesData(VertexBuffer.PositionKind);
  if (pos) {
    for (let i = 0; i < pos.length; i += 3) {
      const z = pos[i + 2];
      // u = 0 在树根，u = 1 在树顶
      const u = Math.min(1, Math.max(0, -z / Math.max(1, height)));
      const curve = u * u * (1.2 - 0.2 * u);
      // 树根处轻微外扩（板根防悬空）
      const rootFlare = u < 0.16 ? 1 + (0.16 - u) * 1.4 : 1;
      pos[i] = pos[i] * rootFlare + leanX * curve;
      pos[i + 1] = pos[i + 1] * rootFlare + leanY * curve;
    }
    cyl.updateVerticesData(VertexBuffer.PositionKind, pos);
  }
  bakeAndPaintVertical(cyl, colorBot, 1.08, 0.74, colorTop);
  return cyl;
}

/** 雕琢柔和有机的轻量索引叶冠（仅 14~23 共享顶点，比 flat icosphere 省 10 倍顶点） */
function createSculptedFoliagePad(
  name: string,
  scene: Scene,
  opts: {
    x: number;
    y: number;
    z: number;
    rx: number;
    ry: number;
    rz: number;
    rotZ: number;
    seed: number;
    col: Color3;
    rings?: number;
    segs?: number;
  },
): Mesh {
  const pad = createIndexedUnitSphere(name, scene, opts.rings ?? 3, opts.segs ?? 7);
  const pos = pad.getVerticesData(VertexBuffer.PositionKind);
  if (pos) {
    for (let i = 0; i < pos.length; i += 3) {
      const ux = pos[i];
      const uy = pos[i + 1];
      const uz = pos[i + 2];
      const clump =
        0.85 + 0.24 * (Math.sin(ux * 3.1 + opts.seed) * Math.cos(uy * 2.9 - opts.seed * 0.7) * 0.6 + Math.sin(uz * 3.6 + opts.seed) * 0.4 + 0.5);
      const zMul = uz > 0 ? 0.68 : 1.04;
      pos[i] = ux * opts.rx * clump;
      pos[i + 1] = uy * opts.ry * clump;
      pos[i + 2] = uz * opts.rz * zMul * (0.9 + 0.14 * clump);
    }
    pad.updateVerticesData(VertexBuffer.PositionKind, pos);
  }
  pad.rotation.z = opts.rotZ;
  pad.position.set(opts.x, opts.y, opts.z);
  bakeAndPaintVertical(pad, opts.col, 1.15, 0.7);
  return pad;
}

/** 创建一片双面可见的 3D 弧形收尖薄叶（正反两面各 5 顶点、共 6 三角面，法线各自独立且允许整批开启硬件背面剔除） */
function createTaperedBlade(name: string, scene: Scene, width: number, length: number, archDrop: number, color: Color3): Mesh {
  const w0 = width * 0.48;
  const w1 = width * 0.34;
  const l1 = length * 0.52;
  const front = [-w0, 0, 0, w0, 0, 0, -w1, l1, -length * 0.18, w1, l1, -length * 0.18, 0, length, archDrop];
  // 正反面拆成独立顶点组，避免 ComputeNormals 把正反面法线相互抵消成零向量
  const positions = [...front, ...front];
  const indices = [0, 1, 3, 0, 3, 2, 2, 3, 4, 5, 8, 6, 5, 7, 8, 7, 9, 8];
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.normals = normals;

  const blade = new Mesh(name, scene);
  data.applyToMesh(blade);
  bakeAndPaintVertical(blade, color, 1.14, 0.76);
  return blade;
}

function roughenSpruceTier(cone: Mesh, tierIndex: number): void {
  const pos = cone.getVerticesData(VertexBuffer.PositionKind);
  if (!pos) return;
  for (let v = 0; v < pos.length; v += 3) {
    const px = pos[v];
    const py = pos[v + 1];
    const pz = pos[v + 2];
    if (Math.hypot(px, py) <= 1.0) continue;
    const ang = Math.atan2(py, px);
    const branch = 0.85 + 0.26 * (Math.sin(ang * 4 + tierIndex * 1.7) * 0.6 + Math.cos(ang * 7 - tierIndex * 1.1) * 0.4 + 0.5);
    pos[v] = px * branch;
    pos[v + 1] = py * branch;
    if (pz > 0) pos[v + 2] = pz + (branch - 0.92) * 1.9;
  }
  cone.updateVerticesData(VertexBuffer.PositionKind, pos);
}

// ============================================================================
// 热带植被原型家族
// ============================================================================

/** 热带原型 1：海岸弯干椰子树（单根连续弧形树干 + 椰果冠心 + 双层弧形羽叶） */
export function createPalmPrototype(name: string, scene: Scene, style: TerrainStyle, heightScale = 1, leanScale = 1): Mesh {
  const pal = style.palette;
  const h = PALM_TRUNK_HEIGHT * heightScale;
  const leanX = 4.2 * leanScale;

  const trunk = createCurvedTrunk(`${name}_trunk`, scene, {
    height: h,
    dBot: PALM_TRUNK_DIAMETER * 1.32,
    dTop: PALM_TRUNK_DIAMETER * 0.54,
    leanX,
    leanY: 0,
    colorBot: toColor3(pal.treeTrunkBase),
    colorTop: toColor3(pal.treeTrunkTop),
    rings: 5,
    sides: 6,
  });

  const hub = createIndexedUnitSphere(`${name}_hub`, scene, 2, 6);
  hub.scaling.set(2.2, 2.2, 1.6);
  hub.position.set(leanX, 0, -h + 0.4);
  bakeAndPaintVertical(hub, toColor3(pal.treeTrunkBase).scale(0.84), 1.04, 0.76);

  const parts: Mesh[] = [trunk, hub];
  const innerColor = toColor3(pal.treeLeafInner);
  const outerColor = toColor3(pal.treeLeafOuter);
  const brightLeaf = Color3.Lerp(outerColor, new Color3(0.76, 0.9, 0.48), 0.3);

  const lowerCount = 7;
  for (let i = 0; i < lowerCount; i++) {
    const angle = (i / lowerCount) * Math.PI * 2;
    const frond = createTaperedBlade(`${name}_fl${i}`, scene, PALM_FROND_WIDTH, PALM_FROND_LENGTH, 3.6, i % 2 === 0 ? innerColor : outerColor);
    frond.rotation.z = angle - Math.PI / 2;
    frond.position.set(leanX, 0, -h - 0.2);
    frond.bakeCurrentTransformIntoVertices();
    parts.push(frond);
  }

  const upperCount = 4;
  for (let i = 0; i < upperCount; i++) {
    const angle = ((i + 0.5) / upperCount) * Math.PI * 2;
    const frond = createTaperedBlade(`${name}_fu${i}`, scene, PALM_FROND_WIDTH * 0.8, PALM_FROND_LENGTH * 0.64, 1.0, brightLeaf);
    frond.rotation.z = angle - Math.PI / 2;
    frond.position.set(leanX, 0, -h - 1.2);
    frond.bakeCurrentTransformIntoVertices();
    parts.push(frond);
  }

  const palm = Mesh.MergeMeshes(parts, true, true);
  if (!palm) throw new Error(`[terrain] 椰子树网格合并失败: ${name}`);
  palm.name = name;
  palm.useVertexColors = true;
  return palm;
}

/** 热带原型 2：双株/母子丛生椰树 */
export function createTwinPalmPrototype(name: string, scene: Scene, style: TerrainStyle): Mesh {
  const tall = createPalmPrototype(`${name}_tall`, scene, style, 1.08, 1.1);
  const young = createPalmPrototype(`${name}_young`, scene, style, 0.72, 1.22);
  young.rotation.z = 2.45;
  young.position.set(-1.6, 1.2, 0);
  young.bakeCurrentTransformIntoVertices();
  const merged = Mesh.MergeMeshes([tall, young], true, true);
  if (!merged) throw new Error(`[terrain] 双株椰树网格合并失败: ${name}`);
  merged.name = name;
  merged.useVertexColors = true;
  return merged;
}

/** 热带原型 3：内陆雨林宽冠大乔木（轻量索引雕塑 5 团树冠） */
export function createTropicalCanopyPrototype(name: string, scene: Scene, style: TerrainStyle): Mesh {
  const pal = style.palette;
  const deepLeaf = toColor3(pal.treeLeafInner).scale(0.9);
  const midLeaf = Color3.Lerp(toColor3(pal.treeLeafInner), toColor3(pal.treeLeafOuter), 0.55);
  const sunLeaf = Color3.Lerp(toColor3(pal.treeLeafOuter), new Color3(0.7, 0.88, 0.44), 0.28);

  const trunk = createCurvedTrunk(`${name}_trunk`, scene, {
    height: 13.5,
    dBot: 4.0,
    dTop: 1.9,
    leanX: 0.9,
    leanY: -0.4,
    colorBot: toColor3(pal.treeTrunkBase),
    colorTop: toColor3(pal.treeTrunkTop),
    rings: 3,
    sides: 6,
  });
  const parts: Mesh[] = [trunk];

  const pads = [
    { x: 0.6, y: -0.3, z: -15.0, rx: 10.6, ry: 9.8, rz: 5.4, rotZ: 0.2, seed: 1.1, col: sunLeaf, rings: 4, segs: 7 },
    { x: -6.4, y: 3.4, z: -11.8, rx: 7.8, ry: 7.0, rz: 4.3, rotZ: 1.2, seed: 2.7, col: midLeaf, rings: 3, segs: 7 },
    { x: 6.0, y: -3.6, z: -11.0, rx: 7.4, ry: 7.8, rz: 4.1, rotZ: 2.4, seed: 4.3, col: deepLeaf, rings: 3, segs: 7 },
    { x: 2.5, y: 5.8, z: -12.4, rx: 6.6, ry: 6.2, rz: 3.8, rotZ: 0.8, seed: 5.9, col: midLeaf, rings: 3, segs: 6 },
    { x: -4.4, y: -4.8, z: -10.2, rx: 6.0, ry: 5.8, rz: 3.4, rotZ: 3.1, seed: 7.5, col: deepLeaf, rings: 3, segs: 6 },
  ];
  for (let i = 0; i < pads.length; i++) {
    parts.push(createSculptedFoliagePad(`${name}_pad${i}`, scene, pads[i]));
  }

  const canopy = Mesh.MergeMeshes(parts, true, true);
  if (!canopy) throw new Error(`[terrain] 阔叶树冠网格合并失败: ${name}`);
  canopy.name = name;
  canopy.useVertexColors = true;
  return canopy;
}

/** 热带原型 4：海岸阔叶小乔木 / 露兜树（两点精确锚定分枝，绝不断裂） */
export function createTropicalCoastalTreePrototype(name: string, scene: Scene, style: TerrainStyle): Mesh {
  const pal = style.palette;
  const leafA = Color3.Lerp(toColor3(pal.bushInner), toColor3(pal.treeLeafOuter), 0.45);
  const leafB = Color3.Lerp(toColor3(pal.treeLeafOuter), new Color3(0.68, 0.85, 0.46), 0.22);
  const barkBot = toColor3(pal.treeTrunkBase);
  const barkTop = toColor3(pal.treeTrunkTop);

  const mainTrunk = createAnchoredLimb(`${name}_tr0`, scene, new Vector3(0, 0, 1.0), new Vector3(1.1, -0.3, -9.2), 2.5, 1.2, 6, barkBot, barkTop);
  const branch = createAnchoredLimb(`${name}_tr1`, scene, new Vector3(0.3, 0, -3.6), new Vector3(-3.2, 2.0, -8.2), 1.5, 0.85, 5, barkBot, barkTop);
  const parts: Mesh[] = [mainTrunk, branch];

  const pads = [
    { x: 1.2, y: -0.4, z: -9.8, rx: 6.0, ry: 5.2, rz: 3.4, rotZ: 0.3, seed: 2.1, col: leafB, rings: 3, segs: 7 },
    { x: -3.5, y: 2.2, z: -8.6, rx: 4.8, ry: 4.6, rz: 2.9, rotZ: 1.5, seed: 4.8, col: leafA, rings: 3, segs: 6 },
    { x: 2.8, y: 2.6, z: -8.0, rx: 4.1, ry: 3.8, rz: 2.5, rotZ: 2.7, seed: 7.2, col: leafA, rings: 3, segs: 6 },
  ];
  for (let i = 0; i < pads.length; i++) {
    parts.push(createSculptedFoliagePad(`${name}_cr${i}`, scene, pads[i]));
  }

  const merged = Mesh.MergeMeshes(parts, true, true);
  if (!merged) throw new Error(`[terrain] 海岸阔叶小乔木合并失败: ${name}`);
  merged.name = name;
  merged.useVertexColors = true;
  return merged;
}

/** 热带原型 6：海滩风化倒木与蕨类点缀 */
export function createTropicalAccentPrototype(name: string, scene: Scene, style: TerrainStyle): Mesh {
  const pal = style.palette;
  const log = MeshBuilder.CreateCylinder(`${name}_log`, { diameterBottom: 2.3, diameterTop: 1.3, height: 11.8, tessellation: 6 }, scene);
  log.rotation.z = Math.PI / 2 - 0.14;
  log.position.set(0, 0, -0.8);
  bakeAndPaintVertical(log, Color3.Lerp(toColor3(pal.treeTrunkTop), new Color3(0.72, 0.68, 0.6), 0.38), 1.1, 0.7);
  const parts: Mesh[] = [log];

  const fernCol = Color3.Lerp(toColor3(pal.bushOuter), toColor3(pal.treeLeafOuter), 0.55);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.3;
    const frond = createTaperedBlade(`${name}_f${i}`, scene, 1.9, 5.4, 1.4, fernCol);
    frond.rotation.z = a;
    frond.position.set(-2.5, 1.2, -1.2);
    frond.bakeCurrentTransformIntoVertices();
    parts.push(frond);
  }

  const merged = Mesh.MergeMeshes(parts, true, true);
  if (!merged) throw new Error(`[terrain] 热带倒木合并失败: ${name}`);
  merged.name = name;
  merged.useVertexColors = true;
  return merged;
}

// ============================================================================
// 寒带植被原型家族
// ============================================================================

/** 寒带原型 1：高耸尖塔云杉（4 层星状垂枝 + 根部外扩，高性价比低顶点） */
export function createSpireSprucePrototype(name: string, scene: Scene, style: TerrainStyle, heightScale = 1): Mesh {
  const pal = style.palette;
  const h = PINE_HEIGHT * heightScale;

  const trunk = createUprightCylinder(
    `${name}_trunk`,
    { diameterBottom: 3.1, diameterTop: 1.0, height: h * 0.44 + 2.0, tessellation: 6 },
    -h * 0.21 + 1.0,
    0,
    scene,
  );
  bakeAndPaintVertical(trunk, toColor3(pal.treeTrunkBase), 1.05, 0.68);
  const parts: Mesh[] = [trunk];

  const inner = toColor3(pal.treeLeafInner);
  const outer = toColor3(pal.treeLeafOuter);
  const tip = Color3.Lerp(outer, new Color3(0.48, 0.66, 0.56), 0.25);

  const layers = [
    { z: -h * 0.32, lh: h * 0.33, dBot: 14.2 * heightScale, dTop: 2.0, twist: 0.0, col: inner },
    { z: -h * 0.52, lh: h * 0.3, dBot: 11.4 * heightScale, dTop: 1.5, twist: 0.48, col: Color3.Lerp(inner, outer, 0.38) },
    { z: -h * 0.72, lh: h * 0.27, dBot: 8.4 * heightScale, dTop: 1.0, twist: 0.96, col: outer },
    { z: -h * 0.9, lh: h * 0.24, dBot: 5.2 * heightScale, dTop: 0.25, twist: 1.44, col: tip },
  ];

  for (let i = 0; i < layers.length; i++) {
    const l = layers[i];
    const cone = createUprightCylinder(
      `${name}_tier${i}`,
      { diameterBottom: l.dBot, diameterTop: l.dTop, height: l.lh, tessellation: 7 },
      l.z,
      l.twist,
      scene,
    );
    roughenSpruceTier(cone, i);
    bakeAndPaintVertical(cone, l.col, 1.15, 0.74);
    parts.push(cone);
  }

  const spruce = Mesh.MergeMeshes(parts, true, true);
  if (!spruce) throw new Error(`[terrain] 尖塔云杉网格合并失败: ${name}`);
  spruce.name = name;
  spruce.useVertexColors = true;
  return spruce;
}

/** 寒带原型 2：宽冠苍劲海岸老松（连续微曲主干 + 两点锚定分枝 + 5 团轻量索引扁阔松冠） */
export function createBroadPinePrototype(name: string, scene: Scene, style: TerrainStyle): Mesh {
  const pal = style.palette;
  const barkBot = toColor3(pal.treeTrunkBase);
  const barkTop = toColor3(pal.treeTrunkTop);

  const trunk = createCurvedTrunk(`${name}_tr`, scene, {
    height: 19.2,
    dBot: 3.6,
    dTop: 1.2,
    leanX: 1.0,
    leanY: -0.4,
    colorBot: barkBot,
    colorTop: barkTop,
    rings: 4,
    sides: 6,
  });
  const b1 = createAnchoredLimb(`${name}_br1`, scene, new Vector3(0.5, -0.2, -10.8), new Vector3(4.0, 1.8, -14.8), 1.35, 0.7, 5, barkBot, barkTop);
  const b2 = createAnchoredLimb(`${name}_br2`, scene, new Vector3(0.4, -0.1, -10.2), new Vector3(-3.6, -2.2, -13.6), 1.25, 0.65, 5, barkBot, barkTop);
  const parts: Mesh[] = [trunk, b1, b2];

  const darkPin = toColor3(pal.treeLeafInner).scale(0.94);
  const midPin = Color3.Lerp(toColor3(pal.treeLeafInner), toColor3(pal.treeLeafOuter), 0.52);
  const lightPin = Color3.Lerp(toColor3(pal.treeLeafOuter), new Color3(0.48, 0.66, 0.52), 0.26);

  const pads = [
    { x: -3.6, y: -2.2, z: -13.6, rx: 6.8, ry: 5.8, rz: 2.8, rotZ: 0.4, seed: 1.3, col: darkPin, rings: 3, segs: 7 },
    { x: 4.0, y: 1.8, z: -14.8, rx: 6.4, ry: 5.6, rz: 2.7, rotZ: 1.7, seed: 2.9, col: darkPin, rings: 3, segs: 7 },
    { x: -1.8, y: 4.0, z: -16.8, rx: 5.8, ry: 5.2, rz: 2.6, rotZ: 2.6, seed: 4.5, col: midPin, rings: 3, segs: 6 },
    { x: 2.4, y: -3.2, z: -17.4, rx: 5.6, ry: 5.0, rz: 2.5, rotZ: 0.9, seed: 6.1, col: midPin, rings: 3, segs: 6 },
    { x: 0.4, y: 0.2, z: -19.8, rx: 7.2, ry: 6.4, rz: 3.3, rotZ: 1.2, seed: 7.7, col: lightPin, rings: 3, segs: 7 },
  ];
  for (let i = 0; i < pads.length; i++) {
    parts.push(createSculptedFoliagePad(`${name}_pad${i}`, scene, pads[i]));
  }

  const merged = Mesh.MergeMeshes(parts, true, true);
  if (!merged) throw new Error(`[terrain] 宽冠老松网格合并失败: ${name}`);
  merged.name = name;
  merged.useVertexColors = true;
  return merged;
}

/** 寒带原型 3：混交云杉-松林簇 */
export function createBorealCopsePrototype(name: string, scene: Scene, style: TerrainStyle): Mesh {
  const tall = createSpireSprucePrototype(`${name}_spruce`, scene, style, 1.04);
  const broad = createBroadPinePrototype(`${name}_broad`, scene, style);
  broad.scaling.set(0.72, 0.72, 0.72);
  broad.rotation.z = 1.6;
  broad.position.set(7.8, -4.4, 0);
  broad.bakeCurrentTransformIntoVertices();

  const sapling = createSpireSprucePrototype(`${name}_sap`, scene, style, 0.56);
  sapling.rotation.z = 3.2;
  sapling.position.set(-5.6, -5.0, 0);
  sapling.bakeCurrentTransformIntoVertices();

  const merged = Mesh.MergeMeshes([tall, broad, sapling], true, true);
  if (!merged) throw new Error(`[terrain] 寒带混交林簇网格合并失败: ${name}`);
  merged.name = name;
  merged.useVertexColors = true;
  return merged;
}

/** 寒带原型 4：海岸风剪矮松（连续弯曲斜干 + 3 团迎风松冠） */
export function createDwarfPinePrototype(name: string, scene: Scene, style: TerrainStyle): Mesh {
  const pal = style.palette;
  const trunk = createCurvedTrunk(`${name}_tr`, scene, {
    height: 8.6,
    dBot: 2.3,
    dTop: 0.95,
    leanX: 3.2,
    leanY: -0.4,
    colorBot: toColor3(pal.treeTrunkBase),
    colorTop: toColor3(pal.treeTrunkTop),
    rings: 3,
    sides: 5,
  });
  const parts: Mesh[] = [trunk];

  const c1 = Color3.Lerp(toColor3(pal.treeLeafInner), toColor3(pal.bushInner), 0.3);
  const c2 = Color3.Lerp(toColor3(pal.treeLeafOuter), toColor3(pal.bushOuter), 0.3);
  const pads = [
    { x: 2.6, y: 0.2, z: -7.4, rx: 5.8, ry: 4.4, rz: 2.4, rotZ: 0.2, seed: 1.8, col: c1, rings: 3, segs: 6 },
    { x: 5.4, y: -1.2, z: -9.0, rx: 4.8, ry: 3.6, rz: 2.0, rotZ: 1.3, seed: 3.9, col: c2, rings: 3, segs: 6 },
    { x: 0.6, y: 2.0, z: -6.4, rx: 3.8, ry: 3.2, rz: 1.8, rotZ: 2.4, seed: 6.2, col: c1, rings: 3, segs: 6 },
  ];
  for (let i = 0; i < pads.length; i++) {
    parts.push(createSculptedFoliagePad(`${name}_t${i}`, scene, pads[i]));
  }

  const merged = Mesh.MergeMeshes(parts, true, true);
  if (!merged) throw new Error(`[terrain] 风剪矮松合并失败: ${name}`);
  merged.name = name;
  merged.useVertexColors = true;
  return merged;
}

/** 寒带原型 6：风化倒木与断树桩（带苔藓斑块与伴生草叶） */
export function createBorealSnagPrototype(name: string, scene: Scene, style: TerrainStyle): Mesh {
  const pal = style.palette;
  const barkCol = Color3.Lerp(toColor3(pal.treeTrunkBase), new Color3(0.48, 0.47, 0.45), 0.38);
  const cutCol = Color3.Lerp(toColor3(pal.treeTrunkTop), new Color3(0.68, 0.64, 0.56), 0.45);
  const mossCol = Color3.Lerp(toColor3(pal.bushInner), toColor3(pal.grassLight), 0.42);

  const stump = createUprightCylinder(
    `${name}_stump`,
    { diameterBottom: 3.8, diameterTop: 2.2, height: 5.2, tessellation: 6 },
    -1.8,
    0.2,
    scene,
    -2.6,
    0.8,
  );
  bakeAndPaintVertical(stump, barkCol, 1.08, 0.68);

  const log = MeshBuilder.CreateCylinder(`${name}_log`, { diameterBottom: 2.5, diameterTop: 1.5, height: 11.2, tessellation: 6 }, scene);
  log.rotation.z = Math.PI / 2 - 0.28;
  log.rotation.y = 0.08;
  log.position.set(2.4, -0.6, -0.8);
  bakeAndPaintVertical(log, cutCol, 1.1, 0.68);

  const moss = createSculptedFoliagePad(`${name}_moss`, scene, {
    x: 1.4,
    y: -0.4,
    z: -2.0,
    rx: 2.8,
    ry: 1.6,
    rz: 1.0,
    rotZ: 0.3,
    seed: 3.4,
    col: mossCol,
    rings: 2,
    segs: 6,
  });
  const parts: Mesh[] = [stump, log, moss];

  for (let i = 0; i < 3; i++) {
    const a = i * 2.1 + 0.5;
    const blade = createTaperedBlade(`${name}_g${i}`, scene, 1.1, 3.8, 0.8, mossCol);
    blade.rotation.z = a;
    blade.position.set(-1.6, 1.6, -0.2);
    blade.bakeCurrentTransformIntoVertices();
    parts.push(blade);
  }

  const merged = Mesh.MergeMeshes(parts, true, true);
  if (!merged) throw new Error(`[terrain] 寒带倒木树桩合并失败: ${name}`);
  merged.name = name;
  merged.useVertexColors = true;
  return merged;
}

// ============================================================================
// 低矮灌木丛 + 微元素（野草簇 / 苔原与热带花丛）
// ============================================================================

/** 低矮灌木丛（轻量 3 团索引叶簇，比此前减少 15 倍顶点且支持硬件背面剔除） */
export function createBushPrototype(name: string, scene: Scene, style: TerrainStyle): Mesh {
  const pal = style.palette;
  const parts: Mesh[] = [];
  const inner = toColor3(pal.bushInner);
  const outer = toColor3(pal.bushOuter);
  const isPalm = style.palette.foliageKind === "palm";

  const pads = [
    { x: 0, y: 0, z: -1.8, rx: 4.8, ry: 4.2, rz: isPalm ? 2.6 : 2.1, rotZ: 0.2, seed: 1.2, col: inner, rings: 3, segs: 6 },
    { x: 3.1, y: 1.5, z: -1.4, rx: 3.6, ry: 3.0, rz: isPalm ? 2.1 : 1.7, rotZ: 1.4, seed: 3.5, col: outer, rings: 3, segs: 6 },
    { x: -2.6, y: -1.7, z: -1.3, rx: 3.3, ry: 3.1, rz: isPalm ? 1.9 : 1.6, rotZ: 2.6, seed: 5.8, col: inner, rings: 2, segs: 6 },
  ];
  for (let i = 0; i < pads.length; i++) {
    parts.push(createSculptedFoliagePad(`${name}_puff${i}`, scene, pads[i]));
  }

  if (isPalm) {
    const fernCol = Color3.Lerp(outer, toColor3(pal.treeLeafOuter), 0.42);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.35;
      const frond = createTaperedBlade(`${name}_fern${i}`, scene, 2.0, 6.0, 1.8, fernCol);
      frond.rotation.z = a;
      frond.position.set(0, 0, -1.2);
      frond.bakeCurrentTransformIntoVertices();
      parts.push(frond);
    }
  }

  const bush = Mesh.MergeMeshes(parts, true, true);
  if (!bush) throw new Error(`[terrain] 灌木网格合并失败: ${name}`);
  bush.name = name;
  bush.useVertexColors = true;
  return bush;
}

/** 3D 野草 / 海岸芦苇簇（5 片双面弧形收尖草叶，共 25 顶点） */
export function createGrassTuftPrototype(name: string, scene: Scene, style: TerrainStyle): Mesh {
  const pal = style.palette;
  const isPalm = style.palette.foliageKind === "palm";
  const baseGreen = Color3.Lerp(toColor3(pal.grassDark), toColor3(pal.bushOuter), 0.45);
  const dryTip = isPalm
    ? Color3.Lerp(toColor3(pal.grassLight), new Color3(0.78, 0.84, 0.42), 0.35)
    : Color3.Lerp(toColor3(pal.grassLight), new Color3(0.64, 0.62, 0.44), 0.38);
  const parts: Mesh[] = [];

  const count = 5;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + (i % 2) * 0.25;
    const len = 4.5 + (i % 3) * 1.4;
    const w = 1.2 + (i % 2) * 0.35;
    const col = i % 2 === 0 ? baseGreen : dryTip;
    const blade = createTaperedBlade(`${name}_b${i}`, scene, w, len, 0.9 + (i % 3) * 0.35, col);
    blade.rotation.z = a;
    blade.position.set(Math.cos(a) * 0.5, Math.sin(a) * 0.5, 0.2);
    blade.bakeCurrentTransformIntoVertices();
    parts.push(blade);
  }

  const tuft = Mesh.MergeMeshes(parts, true, true);
  if (!tuft) throw new Error(`[terrain] 野草簇网格合并失败: ${name}`);
  tuft.name = name;
  tuft.useVertexColors = true;
  return tuft;
}

/** 低矮花丛 / 苔原石楠点缀（轻量索引叶垫 + 4 朵低面花苞，仅 ~36 顶点） */
export function createWildflowerPrototype(name: string, scene: Scene, style: TerrainStyle): Mesh {
  const pal = style.palette;
  const isPalm = style.palette.foliageKind === "palm";
  const leafCol = Color3.Lerp(toColor3(pal.bushInner), toColor3(pal.grassLight), 0.38);
  const bloomA = isPalm ? new Color3(0.88, 0.44, 0.34) : new Color3(0.62, 0.44, 0.58);
  const bloomB = isPalm ? new Color3(0.92, 0.78, 0.34) : new Color3(0.76, 0.72, 0.46);

  const parts: Mesh[] = [
    createSculptedFoliagePad(`${name}_base`, scene, {
      x: 0,
      y: 0,
      z: -0.9,
      rx: 3.4,
      ry: 3.0,
      rz: 1.2,
      rotZ: 0.3,
      seed: 2.4,
      col: leafCol,
      rings: 2,
      segs: 6,
    }),
  ];

  const blooms = [
    { x: 1.2, y: 0.7, z: -2.0, r: 0.9, col: bloomA },
    { x: -1.4, y: 0.9, z: -1.9, r: 0.84, col: bloomB },
    { x: 0.3, y: -1.3, z: -1.9, r: 0.86, col: bloomA },
    { x: -0.6, y: -0.2, z: -2.2, r: 0.78, col: bloomB },
  ];
  for (let i = 0; i < blooms.length; i++) {
    const bl = blooms[i];
    const dot = createIndexedUnitSphere(`${name}_fl${i}`, scene, 2, 4);
    dot.scaling.set(bl.r * 1.15, bl.r, bl.r * 0.75);
    dot.position.set(bl.x, bl.y, bl.z);
    bakeAndPaintVertical(dot, bl.col, 1.12, 0.82);
    parts.push(dot);
  }

  const merged = Mesh.MergeMeshes(parts, true, true);
  if (!merged) throw new Error(`[terrain] 花丛点缀网格合并失败: ${name}`);
  merged.name = name;
  merged.useVertexColors = true;
  return merged;
}
