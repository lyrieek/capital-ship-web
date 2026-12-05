// 岛屿：用 Babylon 的真实网格生成，不用 Canvas 贴图。
//
// 网格朝向：海平面是 XY 平面，相机在 -Z 一侧看向 +Z，
// 所以高度沿 -Z 抬升（岛顶 z 为负，岸线略沉到 z > 0，浅滩裙边在更外侧渐隐）。
import { Color3, Mesh, type Scene, StandardMaterial, VertexData } from "@babylonjs/core";
import { islandRadiusAt } from "./coastline";
import type { TerrainSpec } from "./spec";
import type { TerrainItem } from "./types";

export { islandRadiusAt } from "./coastline";

// 岸线微沉深度（略高于外围浅滩裙边的 z=0.45，保证实心沙滩始终压在浅滩之上）
const SINK = 0.35;
// 网格细分：静态合批后仅 1 次绘制，适度加密可消除折线感并呈现细腻坡度明暗
const RINGS = 12;
const SEGMENTS = 56;

// 地表色带：湿沙 → 干沙 → 浅/深草地 → 陡坡岩石
const WET_SAND = Color3.FromHexString("#b5a074");
const SAND = Color3.FromHexString("#e7d8ab");
const GRASS_LIGHT = Color3.FromHexString("#5b8a57");
const GRASS_DARK = Color3.FromHexString("#3d6844");
const ROCK = Color3.FromHexString("#6a726d");
const ROCK_PEAK = Color3.FromHexString("#89908a");

// 浅滩裙边色：拍岸白沫 → 浅海青绿 → 深海蓝（外缘透明）
const SHOAL_FOAM = Color3.FromHexString("#c2ecee");
const SHOAL_TURQUOISE = Color3.FromHexString("#2ea3a4");
const SHOAL_EDGE = Color3.FromHexString("#146e82");

// 确定性 2D 表面微扰（0..1），用于草地斑驳与山脊起伏
function surfaceNoise(nx: number, ny: number, seed: number): number {
  const a = Math.sin(nx * 2.5 + seed * 1.3) * Math.cos(ny * 2.2 - seed * 0.9);
  const b = 0.5 * Math.sin((nx + ny) * 4.6 + seed * 2.7);
  const c = 0.25 * Math.cos((nx - ny) * 7.3 - seed * 3.9);
  return Math.min(1, Math.max(0, ((a + b + c) / 1.75) * 0.5 + 0.5));
}

// 径向基础剖面：t=0 是岛心，t=1 是岸线；t >= 0.85 为平坦沙滩带
function baseProfile(t: number): number {
  return Math.max(0, 1 - t / 0.85) ** 0.78;
}

// 组合高度剖面（0..~1.12）：在径向包络内叠加多峰山脊起伏，岸线处平滑归零
function heightAt(x: number, y: number, t: number, spec: TerrainSpec, seed: number): number {
  const base = baseProfile(t);
  if (base <= 0) return 0;
  const nx = x / Math.max(1, spec.radius);
  const ny = y / Math.max(1, spec.radius);
  const ridge = 0.74 + 0.42 * surfaceNoise(nx, ny, seed);
  return base * ridge;
}

/**
 * 岛屿局部坐标 (x, y) 处的地表高度（场景 z，向上为负）。
 * 返回的是「未乘 item.scale」的局部值：网格整体会被缩放，调用方需要再乘 scale。
 */
export function islandSurfaceZ(x: number, y: number, spec: TerrainSpec, seed: number): number {
  const r = Math.hypot(x, y);
  const edge = islandRadiusAt(Math.atan2(y, x), spec, seed);
  if (edge <= 0) return 0;
  const t = Math.min(1, r / edge);
  return -(spec.height * heightAt(x, y, t, spec, seed) - SINK * t);
}

// 根据高度剖面、坡度与局部噪波计算顶点色
function computeVertexColor(x: number, y: number, profile: number, slope: number, spec: TerrainSpec, seed: number): Color3 {
  const nx = x / Math.max(1, spec.radius);
  const ny = y / Math.max(1, spec.radius);
  const patch = surfaceNoise(nx * 1.8, ny * 1.8, seed + 7.1);

  // 1. 湿沙 → 干沙 → 草地基础色
  let color = SAND.clone();
  if (profile < 0.06) {
    color = Color3.Lerp(WET_SAND, SAND, profile / 0.06);
  } else if (profile >= 0.2) {
    const grass = Color3.Lerp(GRASS_DARK, GRASS_LIGHT, patch);
    const grassBlend = Math.min(1, (profile - 0.2) / 0.24);
    color = Color3.Lerp(SAND, grass, grassBlend);
  }

  // 2. 陡坡与高脊混入裸岩色（俯视下山脊立体感主要靠坡度岩色体现）
  const rockFactor = Math.min(1, Math.max(0, (slope - 0.24) * 2.4 + Math.max(0, profile - 0.72) * 1.4));
  if (rockFactor > 0.01) {
    const rock = Color3.Lerp(ROCK, ROCK_PEAK, Math.min(1, profile));
    color = Color3.Lerp(color, rock, rockFactor * 0.85);
  }

  // 3. 轻微地形明暗（谷地略暗，山脊略亮）
  const shade = 0.9 + 0.14 * patch;
  color.scaleToRef(shade, color);
  return color;
}

/**
 * 建一座岛
 * @param name Mesh 名
 * @param scene Babylon 场景
 * @param spec 岛屿参数（半径 / 高度）
 * @param item 摆位（缩放 / 种子）
 */
export function createIslandMesh(name: string, scene: Scene, spec: TerrainSpec, item: TerrainItem): Mesh {
  const seed = item.seed ?? 0;
  const positions: number[] = [];
  const indices: number[] = [];
  const profiles: number[] = [];

  // 岛心
  const centerProfile = heightAt(0, 0, 0, spec, seed);
  positions.push(0, 0, -spec.height * centerProfile);
  profiles.push(centerProfile);

  // 同心环
  for (let ring = 1; ring <= RINGS; ring++) {
    const t = ring / RINGS;
    for (let s = 0; s < SEGMENTS; s++) {
      const angle = (s / SEGMENTS) * Math.PI * 2;
      const r = islandRadiusAt(angle, spec, seed) * t;
      const x = Math.cos(angle) * r;
      const y = Math.sin(angle) * r;
      const profile = heightAt(x, y, t, spec, seed);
      // 岸线外缘微沉 SINK，保证浅滩裙边不穿帮
      const z = -(spec.height * profile - SINK * t);
      positions.push(x, y, z);
      profiles.push(profile);
    }
  }

  // 三角面：中心扇形 + 环间四边形
  for (let s = 0; s < SEGMENTS; s++) {
    indices.push(0, 1 + s, 1 + ((s + 1) % SEGMENTS));
  }
  for (let ring = 1; ring < RINGS; ring++) {
    const inner = 1 + (ring - 1) * SEGMENTS;
    const outer = 1 + ring * SEGMENTS;
    for (let s = 0; s < SEGMENTS; s++) {
      const next = (s + 1) % SEGMENTS;
      indices.push(inner + s, outer + s, outer + next, inner + s, outer + next, inner + next);
    }
  }

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  let normalZ = 0;
  for (let i = 2; i < normals.length; i += 3) normalZ += normals[i];

  // 先算出法线再烘焙顶点色，这样可以根据真实坡度混入岩石色
  const colors: number[] = [];
  for (let i = 0; i < profiles.length; i++) {
    const pi = i * 3;
    const nz = normals[pi + 2];
    const slope = 1 - Math.min(1, Math.abs(nz));
    const c = computeVertexColor(positions[pi], positions[pi + 1], profiles[i], slope, spec, seed);
    colors.push(Math.min(1, c.r), Math.min(1, c.g), Math.min(1, c.b), 1);
  }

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
 * 建岛屿外围浅滩 / 拍岸浪花裙边（半透明顶点色，供静态合批使用）
 */
export function createIslandShoalMesh(name: string, scene: Scene, spec: TerrainSpec, item: TerrainItem): Mesh {
  const seed = item.seed ?? 0;
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  // 三圈：内圈贴岸白沫 → 中圈浅海青绿 → 外圈透明消隐
  const rings = [
    { scale: 0.94, color: SHOAL_FOAM, alpha: 0.45 },
    { scale: 1.05, color: SHOAL_TURQUOISE, alpha: 0.28 },
    { scale: 1.18, color: SHOAL_EDGE, alpha: 0 },
  ];

  for (const ring of rings) {
    for (let s = 0; s < SEGMENTS; s++) {
      const angle = (s / SEGMENTS) * Math.PI * 2;
      const r = islandRadiusAt(angle, spec, seed) * ring.scale;
      // z = 0.45 > SINK(0.35)，利用同组深度测试被实心沙滩自然遮挡，只在岸线外侧可见
      positions.push(Math.cos(angle) * r, Math.sin(angle) * r, 0.45);
      colors.push(ring.color.r, ring.color.g, ring.color.b, ring.alpha);
    }
  }

  for (let ring = 0; ring < rings.length - 1; ring++) {
    const inner = ring * SEGMENTS;
    const outer = (ring + 1) * SEGMENTS;
    for (let s = 0; s < SEGMENTS; s++) {
      const next = (s + 1) % SEGMENTS;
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
  mesh.hasVertexAlpha = true;
  return mesh;
}

/** 岛屿材质：白色底 + 顶点色 + 受光，斜视角时才有体积感 */
export function createIslandMaterial(name: string, scene: Scene): StandardMaterial {
  const material = new StandardMaterial(name, scene);
  material.diffuseColor = Color3.White();
  material.specularColor = Color3.Black();
  material.emissiveColor = Color3.Black();
  material.backFaceCulling = false;
  return material;
}
