// 礁石：由「水下岩盘 + 主副碎岩簇」组成，顶点带位置扰动与干湿岩色渐变，
// 浅滩白沫裙边由 createReefShoalMesh() 单独生成并合批半透明渲染。
import { Color3, Mesh, MeshBuilder, type Scene, StandardMaterial, VertexBuffer, VertexData } from "@babylonjs/core";
import { createSubmergedRockMesh } from "./shore-shader";
import type { TerrainSpec } from "./spec";
import type { TerrainItem } from "./types";

// 岩色分层：水线湿岩 → 中层青灰岩 → 顶部风化浅岩
const ROCK_WET = Color3.FromHexString("#2c3b42");
const ROCK_MID = Color3.FromHexString("#526369");
const ROCK_DRY = Color3.FromHexString("#8a979a");

// 水下暗礁岩架色带（浅水湿岩 -> 水下青灰岩脊 -> 深海暗礁底座）
const REEF_SUBMERGED_SHALLOW = Color3.FromHexString("#5c747a");
const REEF_SUBMERGED_MID = Color3.FromHexString("#3a5a66");
const REEF_SUBMERGED_DEEP = Color3.FromHexString("#1e4252");

// 确定性伪随机（MINSTD），保证同一 seed 每次生成的礁石完全一致
function makeRng(seed: number): () => number {
  let s = Math.abs(Math.floor(seed * 997 + 13)) % 2_147_483_647;
  if (s <= 0) s = 1;
  return () => {
    s = (s * 16_807) % 2_147_483_647;
    return s / 2_147_483_647;
  };
}

// 确定性三维微扰：让多面体顶点呈现自然棱角，不依赖外部噪声库
function vertexJitter(x: number, y: number, z: number, seed: number): number {
  const n = Math.sin(x * 3.7 + seed * 1.9) * Math.cos(y * 4.3 - seed * 2.7) + 0.5 * Math.sin((z + x) * 6.1 + seed * 4.1);
  return 0.82 + 0.24 * (n * 0.5 + 0.5);
}

/** 对单个岩块做顶点扰动并烘焙干湿岩顶点色 */
function sculptRock(
  mesh: Mesh,
  rockSeed: number,
  maxHeight: number,
  scaleX: number,
  scaleY: number,
  scaleZ: number,
  offsetX: number,
  offsetY: number,
  offsetZ: number,
  rotZ: number,
): void {
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
  const indices = mesh.getIndices();
  if (!positions || !indices) return;

  const cosR = Math.cos(rotZ);
  const sinR = Math.sin(rotZ);

  for (let i = 0; i < positions.length; i += 3) {
    const px = positions[i];
    const py = positions[i + 1];
    const pz = positions[i + 2];

    const jitter = vertexJitter(px, py, pz, rockSeed);
    const lx = px * scaleX * jitter;
    const ly = py * scaleY * jitter;
    const lz = pz * scaleZ * (0.85 + 0.3 * (jitter - 0.82) * 2);

    // 绕 Z 轴旋转并平移到礁石局部坐标
    positions[i] = lx * cosR - ly * sinR + offsetX;
    positions[i + 1] = lx * sinR + ly * cosR + offsetY;
    positions[i + 2] = lz + offsetZ;
  }

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);

  const colors = new Float32Array((positions.length / 3) * 4);
  for (let i = 0, v = 0; i < positions.length; i += 3, v += 4) {
    const z = positions[i + 2];
    // 朝向相机（-Z）越近 -1 越受光
    const nz = normals[i + 2];
    // 高度占比（0 = 水线以下，1 = 最高点）
    const hRatio = Math.min(1, Math.max(0, -z / Math.max(1, maxHeight)));
    // 顶部朝向角加成，突出尖脊风化亮色
    const ridge = Math.min(1, Math.max(0, -nz)) * 0.22;
    const tone = Math.min(1, hRatio * 0.88 + ridge);

    const base = tone < 0.5 ? Color3.Lerp(ROCK_WET, ROCK_MID, tone * 2) : Color3.Lerp(ROCK_MID, ROCK_DRY, (tone - 0.5) * 2);
    // 轻微明暗噪波，避免纯色感
    const shade = 0.92 + 0.14 * (Math.sin(positions[i] * 0.25 + rockSeed) * 0.5 + 0.5);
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
}

/** 建一层贴近水面的不规则岩盘，并向下略微咬入水下岩座，避免礁石漂浮感 */
function createReefBedMesh(name: string, scene: Scene, radius: number, seed: number): Mesh {
  const segments = 20;
  const positions: number[] = [0, 0, -0.4];
  const colors: number[] = [ROCK_WET.r * 1.08, ROCK_WET.g * 1.08, ROCK_WET.b * 1.08, 1];
  const indices: number[] = [];

  for (let s = 0; s < segments; s++) {
    const angle = (s / segments) * Math.PI * 2;
    const wobble = 0.72 + 0.16 * Math.sin(angle * 3 + seed * 1.7) + 0.1 * Math.cos(angle * 5 - seed * 2.3);
    const r = radius * wobble;
    positions.push(Math.cos(angle) * r, Math.sin(angle) * r, 0.9);
    colors.push(ROCK_WET.r * 0.85, ROCK_WET.g * 0.85, ROCK_WET.b * 0.85, 1);
  }

  for (let s = 0; s < segments; s++) {
    indices.push(0, 1 + s, 1 + ((s + 1) % segments));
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
 * 建一片礁石
 * @param name Mesh 名
 * @param scene Babylon 场景
 * @param spec 礁石参数（半径 / 高度）
 * @param item 摆位（缩放 / 种子）
 */
export function createReefMesh(name: string, scene: Scene, spec: TerrainSpec, item: TerrainItem): Mesh {
  const seed = item.seed ?? 0;
  const rng = makeRng(seed);
  // 1. 底层暗礁盘
  const parts: Mesh[] = [createReefBedMesh(`${name}_bed`, scene, spec.radius * 0.82, seed)];

  // 2. 主岩（1~2 块偏心高岩）+ 碎岩簇（5 块低矮散岩）
  const mainCount = rng() > 0.45 ? 2 : 1;
  const subCount = 5;
  const total = mainCount + subCount;

  for (let i = 0; i < total; i++) {
    const isMain = i < mainCount;
    const angle = isMain ? rng() * Math.PI * 2 : (i / subCount) * Math.PI * 2 + (rng() - 0.5) * 0.7 + seed;
    const dist = isMain ? spec.radius * (0.08 + rng() * 0.22) : spec.radius * (0.32 + rng() * 0.34);
    const size = isMain ? spec.radius * (0.28 + rng() * 0.1) : spec.radius * (0.14 + rng() * 0.12);
    const heightScale = isMain ? 0.65 + rng() * 0.25 : 0.32 + rng() * 0.22;

    // subdivisions=1 的二十面体有足够三角面承接顶点扰动，又保持硬朗岩块感
    const rock = MeshBuilder.CreateIcoSphere(`${name}_rock${i}`, { radius: size, subdivisions: 1, flat: true }, scene);
    const zOffset = isMain ? -spec.height * 0.35 : -spec.height * 0.12;
    sculptRock(
      rock,
      seed * 13.7 + i * 3.1,
      spec.height,
      1 + (rng() - 0.5) * 0.35,
      0.85 + (rng() - 0.5) * 0.3,
      heightScale,
      Math.cos(angle) * dist,
      Math.sin(angle) * dist,
      zOffset,
      rng() * Math.PI * 2,
    );
    parts.push(rock);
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
export function createReefShoalMesh(name: string, scene: Scene, spec: TerrainSpec, item: TerrainItem): Mesh {
  const seed = item.seed ?? 0;
  const rng = makeRng(seed + 19.3);
  const segments = 32;
  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const spurAngle = rng() * Math.PI * 2;
  const waveAngle = rng() * Math.PI * 2;
  const shelfScaleBias = 0.72 + rng() * 0.56;

  // 5 圈真实向下倾斜的水下暗礁山体：压暗沉底，只在一侧伸出较明显的浅岩舌
  const rings = [
    { scale: 0.48, depth: 0.25, u: 0.0, color: ROCK_WET.scale(0.76), relief: 0.3 },
    { scale: 0.76, depth: 0.9, u: 0.22, color: REEF_SUBMERGED_SHALLOW.scale(0.7), relief: 0.85 },
    { scale: 1.05, depth: 3.1, u: 0.48, color: REEF_SUBMERGED_MID.scale(0.68), relief: 1.85 },
    { scale: 1.34, depth: 7.0, u: 0.75, color: REEF_SUBMERGED_MID.scale(0.56), relief: 2.3 },
    { scale: 1.64, depth: 12.8, u: 1.0, color: REEF_SUBMERGED_DEEP.scale(0.5), relief: 1.5 },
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

  // 在礁石外围水下生成 2~4 块半沉水下暗礁石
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
        baseColor: REEF_SUBMERGED_MID,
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

/** 礁石材质：白色底 + 顶点干湿岩色 + 受光 */
export function createReefMaterial(name: string, scene: Scene): StandardMaterial {
  const material = new StandardMaterial(name, scene);
  material.diffuseColor = Color3.White();
  material.specularColor = Color3.Black();
  material.emissiveColor = Color3.Black();
  material.backFaceCulling = false;
  return material;
}
