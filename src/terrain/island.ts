// 岛屿：用 Babylon 的真实网格生成，不用 Canvas 贴图。
// 支持 1/2/3 点 SDF 融合轮廓、多峰山脊高度场、阶地峭壁以及由 TerrainStyle 驱动的地表色带。
import { Color3, Mesh, type Scene, StandardMaterial, VertexData } from "@babylonjs/core";
import { getIslandLobes, islandRadiusAt, islandSdfNormalized } from "./coastline";
import type { TerrainSpec } from "./spec";
import type { RgbColor, TerrainStyle } from "./style";
import { TROPICAL_STYLE } from "./style-tropical";
import type { TerrainItem } from "./types";

export { islandRadiusAt } from "./coastline";

// 岸线微沉深度（略高于外围浅滩裙边的 z=0.45，保证实心沙滩始终压在浅滩之上）
const SINK = 0.35;
const RINGS = 14;
const SEGMENTS = 64;

function toColor3(c: RgbColor): Color3 {
  return new Color3(c.r, c.g, c.b);
}

// 平滑最大值：把多个山峰平滑融合成山脊与鞍部
function smax(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.max(a, b) + h * h * k * 0.25;
}

// 确定性 2D 表面微扰（0..1），用于土壤/草地斑驳与山脊起伏
function surfaceNoise(nx: number, ny: number, seed: number): number {
  const a = Math.sin(nx * 2.7 + seed * 1.3) * Math.cos(ny * 2.4 - seed * 0.9);
  const b = 0.5 * Math.sin((nx + ny) * 4.8 + seed * 2.7);
  const c = 0.25 * Math.cos((nx - ny) * 7.6 - seed * 3.9);
  return Math.min(1, Math.max(0, ((a + b + c) / 1.75) * 0.5 + 0.5));
}

// 多峰高度剖面：围绕 1~3 个控制点各自隆起，并在岸线处平滑归零
function heightAt(nx: number, ny: number, sdf: number, seed: number, style: TerrainStyle): number {
  if (sdf >= 0) return 0;

  // 岸线内侧约 14% 半径范围为平坦滩涂/沙带，再往内迅速抬升
  const inland = -sdf;
  const beachT = Math.min(1, Math.max(0, (inland - 0.06) / 0.2));
  if (beachT <= 0) return 0;
  const coastEnvelope = beachT * beachT * (3 - 2 * beachT);

  const lobes = getIslandLobes(seed);
  let peak = 0;
  for (let i = 0; i < lobes.length; i++) {
    const lobe = lobes[i];
    const dist = Math.hypot(nx - lobe.x, ny - lobe.y) / Math.max(0.25, lobe.r);
    const h = lobe.peakHeight * Math.max(0, 1 - dist * 0.88) ** 0.85;
    peak = i === 0 ? h : smax(peak, h, 0.22);
  }

  const ridge = 1 - style.profile.ridgeAmp * 0.35 + style.profile.ridgeAmp * surfaceNoise(nx * 1.15, ny * 1.15, seed);
  let raw = coastEnvelope * Math.max(0.18, peak) * ridge;

  // 轻微阶地 / 峭壁陡坎效果：让局部坡度更分明，便于混出裸岩峭壁
  const ts = style.profile.terraceStrength;
  if (ts > 0.01 && raw > 0.12) {
    const steps = 3.5;
    const stepped = (Math.floor(raw * steps) + ((raw * steps) % 1) ** 1.8) / steps;
    raw = raw * (1 - ts) + stepped * ts;
  }

  return raw;
}

/**
 * 岛屿局部坐标 (x, y) 处的地表高度（场景 z，向上为负）。
 * 返回的是「未乘 item.scale」的局部值：网格整体会被缩放，调用方需要再乘 scale。
 */
export function islandSurfaceZ(x: number, y: number, spec: TerrainSpec, seed: number, style: TerrainStyle = TROPICAL_STYLE): number {
  const rInv = 1 / Math.max(1, spec.radius);
  const nx = x * rInv;
  const ny = y * rInv;
  const sdf = islandSdfNormalized(nx, ny, seed);
  if (sdf >= 0) return SINK;
  const r = Math.hypot(x, y);
  const edge = islandRadiusAt(Math.atan2(y, x), spec, seed);
  const t = edge > 0 ? Math.min(1, r / edge) : 1;
  return -(spec.height * heightAt(nx, ny, sdf, seed, style) - SINK * t);
}

// 根据高度剖面、坡度、局部噪波与风格计算顶点色
function computeVertexColor(nx: number, ny: number, profile: number, slope: number, seed: number, style: TerrainStyle): Color3 {
  const pal = style.palette;
  const prof = style.profile;
  const patch = surfaceNoise(nx * 2.1, ny * 2.1, seed + 7.1);
  const soilPatch = surfaceNoise(nx * 3.4, ny * 3.4, seed + 19.3);

  const wetSand = toColor3(pal.wetSand);
  const sand = toColor3(pal.sand);
  const soil = toColor3(pal.soil);
  const grass = Color3.Lerp(toColor3(pal.grassDark), toColor3(pal.grassLight), patch);
  const rock = toColor3(pal.rock);
  const rockPeak = toColor3(pal.rockPeak);

  // 1. 湿沙 → 干沙 → 土壤过渡带 → 草地/苔藓
  let color = sand.clone();
  const soilStart = 0.14;
  const soilEnd = soilStart + prof.soilBandWidth;

  if (profile < 0.05) {
    color = Color3.Lerp(wetSand, sand, profile / 0.05);
  } else if (profile >= soilStart && profile < soilEnd) {
    const t = (profile - soilStart) / Math.max(0.01, prof.soilBandWidth);
    const soilMix = Math.sin(t * Math.PI) * (0.65 + 0.35 * soilPatch);
    const baseGrass = Color3.Lerp(sand, grass, t);
    color = Color3.Lerp(baseGrass, soil, Math.min(1, soilMix));
  } else if (profile >= soilEnd) {
    // 草地内部偶尔露出局部土壤斑块
    const bareSoil = Math.max(0, soilPatch - 0.62) * 1.4;
    color = Color3.Lerp(grass, soil, Math.min(0.65, bareSoil));
  }

  // 2. 陡坡与高脊混入裸岩 / 玄武岩色
  const rockFactor = Math.min(1, Math.max(0, (slope - 0.2 + prof.rockSlopeBias) * 2.6 + Math.max(0, profile - 0.72) * 1.5));
  if (rockFactor > 0.01) {
    const rockTone = Color3.Lerp(rock, rockPeak, Math.min(1, profile));
    color = Color3.Lerp(color, rockTone, rockFactor * 0.9);
  }

  // 3. 地形微明暗（谷地略暗，山脊略亮）
  const shade = 0.88 + 0.16 * patch;
  color.scaleToRef(shade, color);
  return color;
}

/**
 * 建一座岛
 * @param name Mesh 名
 * @param scene Babylon 场景
 * @param spec 岛屿参数（半径 / 高度）
 * @param item 摆位（缩放 / 种子）
 * @param style 地图地形风格
 */
export function createIslandMesh(name: string, scene: Scene, spec: TerrainSpec, item: TerrainItem, style: TerrainStyle = TROPICAL_STYLE): Mesh {
  const seed = item.seed ?? 0;
  const positions: number[] = [];
  const indices: number[] = [];
  const profiles: number[] = [];
  const rInv = 1 / Math.max(1, spec.radius);

  // 岛心
  const centerSdf = islandSdfNormalized(0, 0, seed);
  const centerProfile = heightAt(0, 0, centerSdf, seed, style);
  positions.push(0, 0, -spec.height * centerProfile);
  profiles.push(centerProfile);

  // 沿着 SDF 精确岸线向内收缩的同心环
  for (let ring = 1; ring <= RINGS; ring++) {
    const t = ring / RINGS;
    for (let s = 0; s < SEGMENTS; s++) {
      const angle = (s / SEGMENTS) * Math.PI * 2;
      const r = islandRadiusAt(angle, spec, seed) * t;
      const x = Math.cos(angle) * r;
      const y = Math.sin(angle) * r;
      const nx = x * rInv;
      const ny = y * rInv;
      const sdf = islandSdfNormalized(nx, ny, seed);
      const profile = heightAt(nx, ny, sdf, seed, style);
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

  // 先算出法线再烘焙顶点色，根据真实坡度混入土壤和岩石色
  const colors: number[] = [];
  for (let i = 0; i < profiles.length; i++) {
    const pi = i * 3;
    const nz = normals[pi + 2];
    const slope = 1 - Math.min(1, Math.abs(nz));
    const c = computeVertexColor(positions[pi] * rInv, positions[pi + 1] * rInv, profiles[i], slope, seed, style);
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
export function createIslandShoalMesh(name: string, scene: Scene, spec: TerrainSpec, item: TerrainItem, style: TerrainStyle = TROPICAL_STYLE): Mesh {
  const seed = item.seed ?? 0;
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const pal = style.palette;

  const rings = [
    { scale: 0.94, color: pal.shoalFoam, alpha: 0.45 },
    { scale: 1.05, color: pal.shoalMid, alpha: 0.28 },
    { scale: 1.18, color: pal.shoalEdge, alpha: 0 },
  ];

  for (const ring of rings) {
    for (let s = 0; s < SEGMENTS; s++) {
      const angle = (s / SEGMENTS) * Math.PI * 2;
      const r = islandRadiusAt(angle, spec, seed) * ring.scale;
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
