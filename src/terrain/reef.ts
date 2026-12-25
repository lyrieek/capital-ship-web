// 礁石：由「起伏潮间岩盘 + 高礁尖 + 中潮肩岩 + 低矮潮间暗礁」三级高度梯度组成，
// 配合 reef-shader.ts 的实时海浪解析高度，使高礁常露可辨、中低礁随涌浪波峰波谷周期性漫没/浮现。
import { Color3, Mesh, type Scene, StandardMaterial, VertexBuffer, VertexData } from "@babylonjs/core";
import { createIndexedUnitSphere } from "./prop-shader";
import { createSubmergedRockMesh } from "./shore-shader";
import type { TerrainSpec } from "./spec";
import type { RgbColor, TerrainStyle } from "./style";
import { TROPICAL_STYLE } from "./style-tropical";
import type { TerrainItem } from "./types";

function toColor3(c: RgbColor): Color3 {
  return new Color3(c.r, c.g, c.b);
}

// 确定性伪随机（MINSTD），保证同一 seed 每次生成的礁石完全一致
function makeRng(seed: number): () => number {
  let s = Math.abs(Math.floor(seed * 997 + 13)) % 2_147_483_647;
  if (s <= 0) s = 1;
  return () => {
    s = (s * 16_807) % 2_147_483_647;
    return s / 2_147_483_647;
  };
}

interface ReefRockOpts {
  name: string;
  scene: Scene;
  style: TerrainStyle;
  rockSeed: number;
  maxHeight: number;
  rx: number;
  ry: number;
  rz: number;
  cx: number;
  cy: number;
  cz: number;
  rotZ: number;
  taper: number;
  rings: number;
  segs: number;
}

/** 生成一块雕塑感强的礁石岩体（带层理阶梯、斜削尖顶与风格化干湿岩色） */
function createSculptedReefRock(opts: ReefRockOpts): Mesh {
  const { name, scene, style, rockSeed, maxHeight, rx, ry, rz, cx, cy, cz, rotZ, taper, rings, segs } = opts;
  const mesh = createIndexedUnitSphere(name, scene, rings, segs);
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
  const indices = mesh.getIndices();
  if (!positions || !indices) return mesh;

  const cosR = Math.cos(rotZ);
  const sinR = Math.sin(rotZ);
  const pal = style.palette;
  const rockWet = toColor3(pal.boulderWet);
  const rockMid = toColor3(pal.boulderMid);
  const rockDry = toColor3(pal.boulderDry);
  const rockPeak = toColor3(pal.rockPeak);

  for (let i = 0; i < positions.length; i += 3) {
    const ux = positions[i];
    const uy = positions[i + 1];
    const uz = positions[i + 2];

    const hT = Math.max(0, Math.min(1, (-uz + 0.5) / 1.5));
    const widthTaper = 1.12 - hT * taper;
    const n1 = Math.sin(ux * 3.1 + rockSeed * 1.9) * Math.cos(uy * 2.9 - rockSeed * 1.4);
    const n2 = Math.cos(uz * 4.2 + ux * 2.1 + rockSeed * 2.7) * 0.45;
    const shelf = Math.sin(uz * 5.6 + n1) * 0.07;
    const rad = (0.85 + 0.24 * (n1 * 0.6 + n2 * 0.4) + shelf) * widthTaper;

    const lx = ux * rx * rad;
    const ly = uy * ry * rad;
    // 底部微收并向下延伸，避免在海浪退至深波谷时露出悬空底边
    const lz = (uz * rz + ux * (uz < 0 ? rz * 0.14 : 0)) * (uz < 0 ? 1.0 : 0.72);

    positions[i] = lx * cosR - ly * sinR + cx;
    positions[i + 1] = lx * sinR + ly * cosR + cy;
    positions[i + 2] = lz + cz;
  }

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);

  const colors = new Float32Array((positions.length / 3) * 4);
  for (let i = 0, v = 0; i < positions.length; i += 3, v += 4) {
    const px = positions[i];
    const py = positions[i + 1];
    const pz = positions[i + 2];
    const nz = normals[i + 2];
    const hRatio = Math.min(1, Math.max(0, (-pz + 1.5) / Math.max(2, maxHeight + 2)));
    const ridge = Math.min(1, Math.max(0, -nz)) * 0.22;
    const strata = Math.sin(pz * 0.9 + px * 0.14 + py * 0.11 + rockSeed) * 0.08;
    const tone = Math.min(1, Math.max(0, hRatio * 0.8 + ridge + strata));

    let base = tone < 0.46 ? Color3.Lerp(rockWet, rockMid, tone / 0.46) : Color3.Lerp(rockMid, rockDry, (tone - 0.46) / 0.54);
    if (hRatio > 0.76 && -nz > 0.5) {
      base = Color3.Lerp(base, rockPeak, (hRatio - 0.76) * 1.4);
    }
    const shade = 0.9 + 0.16 * (Math.sin(px * 0.24 - py * 0.21 + rockSeed) * 0.5 + 0.5);
    colors[v] = Math.min(1, base.r * shade);
    colors[v + 1] = Math.min(1, base.g * shade);
    colors[v + 2] = Math.min(1, base.b * shade);
    colors[v + 3] = 1;
  }

  mesh.updateVerticesData(VertexBuffer.PositionKind, positions);
  mesh.updateVerticesData(VertexBuffer.NormalKind, normals);
  mesh.setVerticesData(VertexBuffer.ColorKind, colors);
  mesh.removeVerticesData(VertexBuffer.UVKind);
  mesh.useVertexColors = true;
  return mesh;
}

/** 建起伏潮间岩盘底座：浪谷退去时露出湿滑暗礁盘，浪峰涌来时彻底沉入水下 */
function createReefBedMesh(name: string, scene: Scene, radius: number, seed: number, style: TerrainStyle): Mesh {
  const segments = 22;
  const rings = 3;
  const wet = toColor3(style.palette.boulderWet);
  const mid = toColor3(style.palette.boulderMid);

  const positions: number[] = [0, 0, -1.6];
  const colors: number[] = [mid.r * 0.85, mid.g * 0.85, mid.b * 0.85, 1];
  const indices: number[] = [];

  for (let ring = 1; ring <= rings; ring++) {
    const t = ring / rings;
    for (let s = 0; s < segments; s++) {
      const angle = (s / segments) * Math.PI * 2;
      const wobble = 0.76 + 0.16 * Math.sin(angle * 3 + seed * 1.7) + 0.09 * Math.cos(angle * 5 - seed * 2.3);
      const bump = Math.sin(angle * 4 + seed * 2.9 + t * 2.1) * 1.1 * (1 - t * 0.5);
      const r = radius * wobble * t;
      // 中心略高（z ≈ -1.6），向外缓降并深入水下（z ≈ +3.6），保证大波谷也不露底边
      const z = -1.6 + t * t * 5.2 + bump;
      positions.push(Math.cos(angle) * r, Math.sin(angle) * r, z);
      const c = Color3.Lerp(mid, wet, Math.min(1, t * 1.15)).scale(0.88 - 0.14 * t);
      colors.push(c.r, c.g, c.b, 1);
    }
  }

  for (let s = 0; s < segments; s++) {
    indices.push(0, 1 + s, 1 + ((s + 1) % segments));
  }
  for (let ring = 1; ring < rings; ring++) {
    const inner = 1 + (ring - 1) * segments;
    const outer = 1 + ring * segments;
    for (let s = 0; s < segments; s++) {
      const next = (s + 1) % segments;
      indices.push(inner + s, outer + s, outer + next, inner + s, outer + next, inner + next);
    }
  }

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  let normalZ = 0;
  for (let i = 2; i < normals.length; i += 3) normalZ += normals[i];

  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.normals = normals;
  data.colors = colors;

  const mesh = new Mesh(name, scene);
  data.applyToMesh(mesh);
  if (normalZ > 0) mesh.flipFaces(true);
  mesh.useVertexColors = true;
  return mesh;
}

/**
 * 建一片多高度梯度礁石（高礁尖常露 + 中潮肩岩半淹半露 + 低矮潮间暗礁随浪出没）
 */
export function createReefMesh(name: string, scene: Scene, spec: TerrainSpec, item: TerrainItem, style: TerrainStyle = TROPICAL_STYLE): Mesh {
  const seed = item.seed ?? 0;
  const rng = makeRng(seed);
  const isVolcanic = style.id === "boreal-volcanic";
  const parts: Mesh[] = [createReefBedMesh(`${name}_bed`, scene, spec.radius * 0.88, seed, style)];

  // 1. 高礁尖（1~2 块）：顶部达 z = -11..-16，保证高波峰时依然清晰标示礁石障碍位置
  const mainCount = rng() > 0.45 ? 2 : 1;
  for (let i = 0; i < mainCount; i++) {
    const angle = rng() * Math.PI * 2;
    const dist = spec.radius * (i === 0 ? 0.06 + rng() * 0.16 : 0.22 + rng() * 0.16);
    const rx = spec.radius * (0.24 + rng() * 0.1);
    const ry = rx * (0.72 + rng() * 0.34);
    const rz = spec.height * (0.86 + rng() * 0.34) * (isVolcanic ? 1.12 : 0.96);
    parts.push(
      createSculptedReefRock({
        name: `${name}_main${i}`,
        scene,
        style,
        rockSeed: seed * 13.7 + i * 4.3,
        maxHeight: spec.height * 1.25,
        rx,
        ry,
        rz,
        cx: Math.cos(angle) * dist,
        cy: Math.sin(angle) * dist,
        cz: -spec.height * (0.22 + rng() * 0.12),
        rotZ: rng() * Math.PI * 2,
        taper: isVolcanic ? 0.56 : 0.38,
        rings: 4,
        segs: 7,
      }),
    );
  }

  // 2. 中潮肩岩（3~4 块）：顶部在 z = -4..-8，大浪峰到来时被漫过激起白沫，浪谷时湿润浮出
  const midCount = 3 + (rng() > 0.5 ? 1 : 0);
  for (let i = 0; i < midCount; i++) {
    const angle = (i / midCount) * Math.PI * 2 + (rng() - 0.5) * 0.7 + seed;
    const dist = spec.radius * (0.28 + rng() * 0.26);
    const rx = spec.radius * (0.17 + rng() * 0.1);
    const ry = rx * (0.68 + rng() * 0.38);
    const rz = spec.height * (0.46 + rng() * 0.26);
    parts.push(
      createSculptedReefRock({
        name: `${name}_mid${i}`,
        scene,
        style,
        rockSeed: seed * 17.1 + i * 5.9,
        maxHeight: spec.height,
        rx,
        ry,
        rz,
        cx: Math.cos(angle) * dist,
        cy: Math.sin(angle) * dist,
        cz: -spec.height * (0.04 + rng() * 0.12),
        rotZ: rng() * Math.PI * 2,
        taper: isVolcanic ? 0.44 : 0.28,
        rings: 3,
        segs: 6,
      }),
    );
  }

  // 3. 低矮潮间暗礁（4~5 块）：顶部在 z = -2.4..+1.0，随每轮涌浪反复淹没与现身
  const lowCount = 4 + (rng() > 0.55 ? 1 : 0);
  for (let i = 0; i < lowCount; i++) {
    const angle = ((i + 0.5) / lowCount) * Math.PI * 2 + (rng() - 0.5) * 0.65 - seed * 0.7;
    const dist = spec.radius * (0.46 + rng() * 0.32);
    const rx = spec.radius * (0.13 + rng() * 0.09);
    const ry = rx * (0.65 + rng() * 0.42);
    const rz = spec.height * (0.24 + rng() * 0.18);
    parts.push(
      createSculptedReefRock({
        name: `${name}_low${i}`,
        scene,
        style,
        rockSeed: seed * 23.3 + i * 7.1,
        maxHeight: spec.height * 0.7,
        rx,
        ry,
        rz,
        cx: Math.cos(angle) * dist,
        cy: Math.sin(angle) * dist,
        cz: 0.6 + rng() * 1.4,
        rotZ: rng() * Math.PI * 2,
        taper: 0.24,
        rings: 3,
        segs: 6,
      }),
    );
  }

  const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, false);
  if (!merged) throw new Error(`[terrain] 礁石网格合并失败: ${name}`);
  merged.name = name;
  merged.useVertexColors = true;
  return merged;
}

/**
 * 建礁石真实 3D 水下暗礁基座与半沉暗礁散石（按 seed 随机化延伸方位与坡度，避免礁石雷同）
 */
export function createReefShoalMesh(name: string, scene: Scene, spec: TerrainSpec, item: TerrainItem, style: TerrainStyle = TROPICAL_STYLE): Mesh {
  const seed = item.seed ?? 0;
  const rng = makeRng(seed + 19.3);
  const segments = 32;
  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const pal = style.palette;
  const rockWet = toColor3(pal.boulderWet);
  const shallow = Color3.Lerp(toColor3(pal.boulderMid), toColor3(pal.shoalMid), 0.35);
  const mid = Color3.Lerp(toColor3(pal.rock), toColor3(pal.shoalEdge), 0.48);
  const deep = toColor3(pal.shoalEdge).scale(0.65);

  const spurAngle = rng() * Math.PI * 2;
  const waveAngle = rng() * Math.PI * 2;
  const shelfScaleBias = 0.72 + rng() * 0.56;

  const rings = [
    { scale: 0.48, depth: 0.25, u: 0.0, color: rockWet.scale(0.76), relief: 0.3 },
    { scale: 0.76, depth: 0.9, u: 0.22, color: shallow.scale(0.7), relief: 0.85 },
    { scale: 1.05, depth: 3.1, u: 0.48, color: mid.scale(0.68), relief: 1.85 },
    { scale: 1.34, depth: 7.0, u: 0.75, color: mid.scale(0.56), relief: 2.3 },
    { scale: 1.64, depth: 12.8, u: 1.0, color: deep.scale(0.5), relief: 1.5 },
  ];

  for (const ring of rings) {
    const baseR = spec.radius * ring.scale;
    for (let s = 0; s < segments; s++) {
      const angle = (s / segments) * Math.PI * 2;
      const lobe = 0.86 + 0.17 * Math.sin(angle * 3 + seed * 1.7) + 0.1 * Math.cos(angle * 5 - seed * 2.3);
      const ridgeSpur = 0.5 + 0.34 * Math.sin(angle * 4 - seed * 1.1 + ring.u * 0.9) + 0.16 * Math.cos(angle * 7 + seed * 3.1);
      const asym = 0.5 + 0.5 * Math.cos(angle - spurAngle);
      const outBoost = 0.75 + 0.45 * asym * shelfScaleBias;
      const r = baseR * lobe * (1 + (outBoost - 1) * ring.u) * (0.94 + 0.14 * ridgeSpur * ring.u);
      const x = Math.cos(angle) * r;
      const y = Math.sin(angle) * r;
      const z = Math.max(0.18, ring.depth * (1.28 - 0.52 * asym) + (0.55 - ridgeSpur) * ring.relief);

      const waveBias = 0.5 + 0.5 * Math.cos(angle - waveAngle);
      const shoreWeight = Math.min(0.75, Math.max(0.15, 0.25 + asym * 0.25 + waveBias * 0.25));

      positions.push(x, y, z);
      uvs.push(ring.u, shoreWeight);
      const shade = 0.84 + 0.3 * ridgeSpur;
      colors.push(Math.min(1, ring.color.r * shade), Math.min(1, ring.color.g * shade), Math.min(1, ring.color.b * shade), 1);
    }
  }

  for (let ring = 0; ring < rings.length - 1; ring++) {
    const inner = ring * segments;
    const outer = (ring + 1) * segments;
    for (let s = 0; s < segments; s++) {
      const next = (s + 1) % segments;
      indices.push(inner + s, outer + s, outer + next, inner + s, outer + next, inner + next);
    }
  }

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  let normalZ = 0;
  for (let i = 2; i < normals.length; i += 3) normalZ += normals[i];

  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.normals = normals;
  data.uvs = uvs;
  data.colors = colors;

  const baseMesh = new Mesh(`${name}_base`, scene);
  data.applyToMesh(baseMesh);
  if (normalZ > 0) baseMesh.flipFaces(true);
  baseMesh.useVertexColors = true;
  baseMesh.hasVertexAlpha = true;

  const parts: Mesh[] = [baseMesh];
  const rockCount = 2 + Math.floor(rng() * 3);
  for (let i = 0; i < rockCount; i++) {
    const angle = i === 0 ? spurAngle + (rng() - 0.5) * 0.9 : rng() * Math.PI * 2;
    const dist = spec.radius * (0.78 + rng() * 0.45);
    const rx = spec.radius * (0.14 + rng() * 0.14);
    const ry = rx * (0.6 + rng() * 0.6);
    const rz = 1.2 + rng() * 1.8;
    const depthZ = 1.2 + rng() * 2.8;
    parts.push(
      createSubmergedRockMesh({
        name: `${name}_subRock_${i}`,
        scene,
        cx: Math.cos(angle) * dist,
        cy: Math.sin(angle) * dist,
        depthZ,
        rx,
        ry,
        rz,
        rotZ: rng() * Math.PI * 2,
        baseColor: mid,
        uApprox: 0.45,
        seed: seed * 11.7 + i * 4.3,
      }),
    );
  }

  const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, false);
  if (!merged) return baseMesh;
  merged.name = name;
  merged.useVertexColors = true;
  merged.hasVertexAlpha = true;
  return merged;
}

/** 礁石材质（回退用标准材质；主场景使用 reef-shader.ts 实时拍浪着色器） */
export function createReefMaterial(name: string, scene: Scene): StandardMaterial {
  const material = new StandardMaterial(name, scene);
  material.diffuseColor = Color3.White();
  material.specularColor = Color3.Black();
  material.emissiveColor = Color3.Black();
  material.backFaceCulling = true;
  return material;
}
