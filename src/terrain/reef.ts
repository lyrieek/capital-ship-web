// 礁石：由「水下岩盘 + 主副碎岩簇」组成，顶点带位置扰动与干湿岩色渐变，
// 浅滩白沫裙边由 createReefShoalMesh() 单独生成并合批半透明渲染。
import { Color3, Mesh, MeshBuilder, type Scene, StandardMaterial, VertexBuffer, VertexData } from "@babylonjs/core";
import type { TerrainSpec } from "./spec";
import type { TerrainItem } from "./types";

// 岩色分层：水线湿岩 → 中层青灰岩 → 顶部风化浅岩
const ROCK_WET = Color3.FromHexString("#2c3b42");
const ROCK_MID = Color3.FromHexString("#526369");
const ROCK_DRY = Color3.FromHexString("#8a979a");

// 浅滩 / 碎浪裙边色（供半透明合批使用）
const SHOAL_FOAM = Color3.FromHexString("#a9e3e8");
const SHOAL_EDGE = Color3.FromHexString("#1b768c");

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

/** 建一层贴近水面的不规则岩盘，把零散岩块连成整片暗礁 */
function createReefBedMesh(name: string, scene: Scene, radius: number, seed: number): Mesh {
  const segments = 20;
  const positions: number[] = [0, 0, -0.35];
  const colors: number[] = [ROCK_WET.r, ROCK_WET.g, ROCK_WET.b, 1];
  const indices: number[] = [];

  for (let s = 0; s < segments; s++) {
    const angle = (s / segments) * Math.PI * 2;
    const wobble = 0.72 + 0.16 * Math.sin(angle * 3 + seed * 1.7) + 0.1 * Math.cos(angle * 5 - seed * 2.3);
    const r = radius * wobble;
    positions.push(Math.cos(angle) * r, Math.sin(angle) * r, 0.35);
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
 * 建礁石外围浅滩 / 碎浪裙边（半透明顶点色，供静态合批使用）
 */
export function createReefShoalMesh(name: string, scene: Scene, spec: TerrainSpec, item: TerrainItem): Mesh {
  const seed = item.seed ?? 0;
  const segments = 24;
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const innerScale = 0.55;
  const outerScale = 1.24;

  for (let ring = 0; ring < 2; ring++) {
    const isOuter = ring === 1;
    const baseR = spec.radius * (isOuter ? outerScale : innerScale);
    const color = isOuter ? SHOAL_EDGE : SHOAL_FOAM;
    const alpha = isOuter ? 0 : 0.42;
    for (let s = 0; s < segments; s++) {
      const angle = (s / segments) * Math.PI * 2;
      const wobble = 0.88 + 0.14 * Math.sin(angle * 3 + seed * 1.7) + 0.08 * Math.cos(angle * 5 - seed * 2.3);
      const r = baseR * wobble;
      // z = 0.25 略低于实心岩盘，利用组内深度测试避免盖住礁石本体
      positions.push(Math.cos(angle) * r, Math.sin(angle) * r, 0.25);
      colors.push(color.r, color.g, color.b, alpha);
    }
  }

  for (let s = 0; s < segments; s++) {
    const next = (s + 1) % segments;
    const i0 = s;
    const i1 = next;
    const o0 = segments + s;
    const o1 = segments + next;
    indices.push(i0, o0, o1, i0, o1, i1);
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
  mesh.hasVertexAlpha = true;
  return mesh;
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
