// 岛屿：用 Babylon 的真实网格生成，不用 Canvas 贴图。
// 支持 1/2/3 点 SDF 融合轮廓、多峰山脊高度场、阶地峭壁以及由 TerrainStyle 驱动的地表色带。
import { Color3, Mesh, type Scene, StandardMaterial, VertexData } from "@babylonjs/core";
import { islandRadiusAt, islandSdfNormalized, resolveIslandLobes } from "./coastline";
import { createSubmergedRockMesh } from "./shore-shader";
import type { TerrainSpec } from "./spec";
import type { RgbColor, TerrainStyle } from "./style";
import { TROPICAL_STYLE } from "./style-tropical";
import type { IslandLobe, TerrainItem } from "./types";

export { islandRadiusAt } from "./coastline";

// 岸线微沉深度：顺滑扎入水下坡体，消除岸线硬台阶
const SINK = 0.65;
const RINGS = 28;
const SEGMENTS = 80;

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
function heightAt(nx: number, ny: number, sdf: number, seed: number, style: TerrainStyle, customLobes?: readonly IslandLobe[]): number {
  if (sdf >= 0) return 0;

  // 岸线内侧约 14% 半径范围为平坦滩涂/沙带，再往内迅速抬升
  const inland = -sdf;
  const beachT = Math.min(1, Math.max(0, (inland - 0.06) / 0.2));
  if (beachT <= 0) return 0;
  const coastEnvelope = beachT * beachT * (3 - 2 * beachT);

  const lobes = resolveIslandLobes(seed, customLobes);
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
export function islandSurfaceZ(
  x: number,
  y: number,
  spec: TerrainSpec,
  seed: number,
  style: TerrainStyle = TROPICAL_STYLE,
  customLobes?: readonly IslandLobe[],
): number {
  const rInv = 1 / Math.max(1, spec.radius);
  const nx = x * rInv;
  const ny = y * rInv;
  const sdf = islandSdfNormalized(nx, ny, seed, customLobes);
  if (sdf >= 0) return SINK;
  const r = Math.hypot(x, y);
  const edge = islandRadiusAt(Math.atan2(y, x), spec, seed, customLobes);
  const t = edge > 0 ? Math.min(1, r / edge) : 1;
  return -(spec.height * heightAt(nx, ny, sdf, seed, style, customLobes) - SINK * t);
}

/** 单点岛屿地貌采样（供植被/岩石生态分区、法线贴合与贴坡阴影统一复用） */
export interface IslandSurfaceSample {
  /** 场景空间高度 z（已乘 item.scale，向上为负） */
  z: number;
  /** 归一化高程剖面 0..1 */
  profile: number;
  /** 归一化岸内深度 -sdf（> 0 在陆内） */
  inland: number;
  /** 真实坡度 0..1（0 水平，越大越陡） */
  slope: number;
  /** 裸岩露头权重 0..1（与 island-shader.ts 同源） */
  rockMask: number;
  /** 场景空间单位表面法线（朝天为 -Z） */
  nx: number;
  ny: number;
  nz: number;
}

/**
 * 采样岛屿在局部世界偏移 (wx, wy)（Y 向下）处的真实高程、坡度、裸岩权重与场景空间法线。
 * 让树木、岩石、灌木、花草与阴影共用与岛屿网格/着色器完全同源的地形场。
 */
export function sampleIslandSurface(
  item: TerrainItem,
  wx: number,
  wy: number,
  spec: TerrainSpec,
  style: TerrainStyle = TROPICAL_STYLE,
): IslandSurfaceSample {
  const scale = item.scale ?? 1;
  const seed = item.seed ?? 0;
  const rot = item.rotation ?? 0;
  const cosR = Math.cos(rot);
  const sinR = Math.sin(rot);
  const invScale = 1 / Math.max(0.001, scale);
  const rInv = 1 / Math.max(1, spec.radius);

  const toLocalScene = (x: number, y: number): [number, number] => [(cosR * x + sinR * y) * invScale, -(-sinR * x + cosR * y) * invScale];

  const [lx, ly] = toLocalScene(wx, wy);
  const sdf = islandSdfNormalized(lx * rInv, ly * rInv, seed, item.lobes);
  const inland = Math.max(0, -sdf);
  const profile = sdf >= 0 ? 0 : heightAt(lx * rInv, ly * rInv, sdf, seed, style, item.lobes);
  const z = islandSurfaceZ(lx, ly, spec, seed, style, item.lobes) * scale;

  // 场景坐标有限差分求表面法线：+X 对应 wx+eps，+Y 对应 wy-eps（世界 Y 向下、场景 Y 向上）
  const eps = Math.max(2.5, 4.0 * scale);
  const [lxR, lyR] = toLocalScene(wx + eps, wy);
  const [lxL, lyL] = toLocalScene(wx - eps, wy);
  const [lxU, lyU] = toLocalScene(wx, wy - eps);
  const [lxD, lyD] = toLocalScene(wx, wy + eps);
  const dzdx =
    ((islandSurfaceZ(lxR, lyR, spec, seed, style, item.lobes) - islandSurfaceZ(lxL, lyL, spec, seed, style, item.lobes)) * scale) / (2 * eps);
  const dzdy =
    ((islandSurfaceZ(lxU, lyU, spec, seed, style, item.lobes) - islandSurfaceZ(lxD, lyD, spec, seed, style, item.lobes)) * scale) / (2 * eps);

  const len = Math.hypot(dzdx, dzdy, 1);
  const nx = dzdx / len;
  const ny = dzdy / len;
  const nz = -1 / len;
  const slope = 1 - Math.min(1, Math.abs(nz));

  const rockRaw = (slope - 0.16 + style.profile.rockSlopeBias) * 3.1 + Math.max(0, profile - 0.64) * 1.9;
  const rockMask = Math.min(1, Math.max(0, (rockRaw - 0.12) / 0.66));

  return { z, profile, inland, slope, rockMask, nx, ny, nz };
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

  if (profile < 0.085) {
    // 贴近水线的潮湿渐变带：越靠近水线越湿润发暗，顺滑衔接到水下岩坡
    const wetT = Math.min(1, profile / 0.085);
    const wetDark = wetSand.scale(0.76 + 0.24 * wetT);
    color = Color3.Lerp(wetDark, sand, wetT * wetT);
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
  const uvs: number[] = [];
  const rInv = 1 / Math.max(1, spec.radius);

  // 岛心
  const centerSdf = islandSdfNormalized(0, 0, seed, item.lobes);
  const centerProfile = heightAt(0, 0, centerSdf, seed, style, item.lobes);
  positions.push(0, 0, -spec.height * centerProfile);
  profiles.push(centerProfile);
  uvs.push(centerProfile, Math.max(0, -centerSdf));

  // 沿着 SDF 精确岸线向内收缩的同心环
  for (let ring = 1; ring <= RINGS; ring++) {
    const t = ring / RINGS;
    for (let s = 0; s < SEGMENTS; s++) {
      const angle = (s / SEGMENTS) * Math.PI * 2;
      const r = islandRadiusAt(angle, spec, seed, item.lobes) * t;
      const x = Math.cos(angle) * r;
      const y = Math.sin(angle) * r;
      const nx = x * rInv;
      const ny = y * rInv;
      const sdf = islandSdfNormalized(nx, ny, seed, item.lobes);
      const profile = heightAt(nx, ny, sdf, seed, style, item.lobes);
      const z = -(spec.height * profile - SINK * t);
      positions.push(x, y, z);
      profiles.push(profile);
      uvs.push(profile, Math.max(0, -sdf));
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
  data.uvs = uvs;
  data.colors = colors;

  const mesh = new Mesh(name, scene);
  data.applyToMesh(mesh);
  if (normalZ > 0) mesh.flipFaces(true);
  mesh.useVertexColors = true;
  return mesh;
}

// 确定性伪随机（用于每座岛水下暗礁与浅滩的差异化分布）
function makeIslandRng(seed: number): () => number {
  let s = Math.abs(Math.floor(seed * 1301 + 37)) % 2_147_483_647;
  if (s <= 0) s = 1;
  return () => {
    s = (s * 16_807) % 2_147_483_647;
    return s / 2_147_483_647;
  };
}

/**
 * 建岛屿真实 3D 水下非对称岩架与半沉水下暗礁（带随机地理差异：一侧陡崖深水、一侧宽缓浅滩 + 随机水下散石）
 */
export function createIslandShoalMesh(name: string, scene: Scene, spec: TerrainSpec, item: TerrainItem, style: TerrainStyle = TROPICAL_STYLE): Mesh {
  const seed = item.seed ?? 0;
  const rng = makeIslandRng(seed);
  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const pal = style.palette;

  // 每座岛有独立的主/次浅滩方位、陡缓偏好与浪花聚集方向，避免多岛地图千篇一律
  const shoalAngle = rng() * Math.PI * 2;
  const secondaryAngle = shoalAngle + (0.9 + rng() * 1.4);
  const islandShoalBias = 0.48 + rng() * 0.82;
  const waveAngle = rng() * Math.PI * 2;

  // 水下底质色：故意偏暗沉冷灰/深沙，模拟海水吸收红光后的真实沉底感
  const wetShore = toColor3(pal.wetSand).scale(0.68);
  const shallowShelf = Color3.Lerp(toColor3(pal.wetSand), toColor3(pal.rock), 0.58).scale(0.62);
  const midShelf = Color3.Lerp(toColor3(pal.rock), toColor3(pal.shoalEdge), 0.54).scale(0.54);
  const deepShelf = toColor3(pal.shoalEdge).scale(0.46);

  const rings = [
    { baseOut: -0.06, depth: 0.25, u: 0.0, color: wetShore, relief: 0.12 },
    { baseOut: 0.01, depth: 0.72, u: 0.22, color: wetShore, relief: 0.35 },
    { baseOut: 0.1, depth: 2.8, u: 0.44, color: shallowShelf, relief: 1.15 },
    { baseOut: 0.21, depth: 6.6, u: 0.66, color: midShelf, relief: 1.9 },
    { baseOut: 0.34, depth: 11.5, u: 0.85, color: deepShelf, relief: 2.2 },
    { baseOut: 0.48, depth: 17.0, u: 1.0, color: deepShelf, relief: 1.4 },
  ];

  for (const ring of rings) {
    for (let s = 0; s < SEGMENTS; s++) {
      const angle = (s / SEGMENTS) * Math.PI * 2;
      const baseR = islandRadiusAt(angle, spec, seed, item.lobes);
      const lobe1 = 0.5 + 0.5 * Math.cos(angle - shoalAngle);
      const lobe2 = 0.5 + 0.5 * Math.cos(angle - secondaryAngle);
      const gentleFactor = Math.min(1, Math.max(0, (lobe1 * 0.72 + lobe2 * 0.28) * islandShoalBias));

      const shelfRidge = 0.5 + 0.3 * Math.sin(angle * 5 + seed * 2.1 + ring.u * 1.2) + 0.2 * Math.cos(angle * 8 - seed * 3.4);
      const outScale = ring.baseOut < 0 ? 1 + ring.baseOut : 1 + ring.baseOut * (0.36 + 0.96 * gentleFactor);
      const r = baseR * outScale * (1 + (shelfRidge - 0.5) * 0.09 * ring.u);
      const x = Math.cos(angle) * r;
      const y = Math.sin(angle) * r;

      const depthSlope = 1.42 - 0.72 * gentleFactor;
      const z = Math.max(0.18, ring.depth * depthSlope + (0.5 - shelfRidge) * ring.relief);

      // uv.y 编码局部浪花/浅滩权重（0.10..0.78）：同一座岛不同岸段的浪花强弱各异
      const waveBias = 0.5 + 0.5 * Math.cos(angle - waveAngle);
      const shoreWeight = Math.min(0.78, Math.max(0.1, 0.18 + gentleFactor * 0.32 + waveBias * 0.28));

      positions.push(x, y, z);
      uvs.push(ring.u, shoreWeight);
      const tone = 0.85 + 0.26 * shelfRidge;
      colors.push(Math.min(1, ring.color.r * tone), Math.min(1, ring.color.g * tone), Math.min(1, ring.color.b * tone), 1);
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
  data.uvs = uvs;
  data.colors = colors;

  const slopeMesh = new Mesh(`${name}_slope`, scene);
  data.applyToMesh(slopeMesh);
  if (normalZ > 0) slopeMesh.flipFaces(true);
  slopeMesh.useVertexColors = true;
  slopeMesh.hasVertexAlpha = true;

  // 在浅滩或礁角水下随机生成 3~7 块半沉水下暗礁散石，斜视角转动镜头时可见真实水下岩块
  const parts: Mesh[] = [slopeMesh];
  const rockCount = 3 + Math.floor(rng() * 5);
  const rockBaseColor = toColor3(pal.rock).scale(0.56);
  for (let i = 0; i < rockCount; i++) {
    const angle = i < 2 ? shoalAngle + (rng() - 0.5) * 1.5 : rng() * Math.PI * 2;
    const baseR = islandRadiusAt(angle, spec, seed, item.lobes);
    const outFactor = 1.03 + rng() * 0.22;
    const dist = baseR * outFactor;
    const rx = spec.radius * (0.045 + rng() * 0.055);
    const ry = rx * (0.65 + rng() * 0.55);
    const rz = 1.4 + rng() * 2.2;
    const depthZ = 1.5 + rng() * 3.5;
    const uApprox = Math.min(0.72, 0.26 + (outFactor - 1) * 1.8);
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
        baseColor: rockBaseColor,
        uApprox,
        seed: seed * 17.3 + i * 5.9,
      }),
    );
  }

  const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, false);
  if (!merged) return slopeMesh;
  merged.name = name;
  merged.useVertexColors = true;
  merged.hasVertexAlpha = true;
  return merged;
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
