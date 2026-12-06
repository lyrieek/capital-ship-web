// 岛屿 3D 岩石与土壤修饰物：海岸巨石、山体露头岩、土壤 / 砾石堆。
// 全部使用 ThinInstance 批量绘制，每类原型仅占 1 次 DrawCall，样式由 TerrainStyle 决定。
import { Color3, Matrix, type Mesh, MeshBuilder, Quaternion, type Scene, StandardMaterial, Vector3, VertexBuffer, VertexData } from "@babylonjs/core";
import { islandRadiusAt, islandSdfNormalized } from "./coastline";
import type { RgbColor, TerrainStyle } from "./style";
import { TROPICAL_STYLE } from "./style-tropical";
import type { TerrainItem } from "./types";

/** 通用 ThinInstance 变换（支持非均匀缩放） */
export interface PropInstance {
  x: number;
  y: number;
  z: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  angle: number;
}

/** 局部摆位信息（世界单位偏移，y 向下） */
export interface LocalPropPlacement {
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  angle: number;
  /** 半埋深度（正值表示向下沉入地表，避免漂浮） */
  sink: number;
}

function toColor3(c: RgbColor): Color3 {
  return new Color3(c.r, c.g, c.b);
}

// 确定性伪随机（MINSTD）
function makeRng(seed: number): () => number {
  let s = Math.abs(Math.floor(seed * 7919 + 31)) % 2_147_483_647;
  if (s <= 0) s = 1;
  return () => {
    s = (s * 16_807) % 2_147_483_647;
    return s / 2_147_483_647;
  };
}

/** 检查局部偏移 (x, y) 是否离船厂过近 */
export function isBlockedByShipyard(item: TerrainItem, localX: number, localY: number, shipyards: readonly TerrainItem[], clearance = 110): boolean {
  const wx = item.x + localX;
  const wy = item.y + localY;
  const c2 = clearance * clearance;
  for (const yard of shipyards) {
    const dx = wx - yard.x;
    const dy = wy - yard.y;
    if (dx * dx + dy * dy < c2) return true;
  }
  return false;
}

/** 把原型网格与实例列表组装成单个 ThinInstance 渲染网格 */
export function createThinInstanceBatch(
  name: string,
  scene: Scene,
  prototype: Mesh,
  renderingGroupId: number,
  instances: readonly PropInstance[],
  backFaceCulling = true,
): Mesh | null {
  if (instances.length === 0) {
    prototype.dispose();
    return null;
  }

  prototype.renderingGroupId = renderingGroupId;
  prototype.isPickable = false;

  const material = new StandardMaterial(`${name}_mat`, scene);
  material.diffuseColor = Color3.White();
  material.specularColor = Color3.Black();
  material.emissiveColor = Color3.Black();
  material.backFaceCulling = backFaceCulling;
  material.freeze();
  prototype.material = material;

  const matrixBuffer = new Float32Array(instances.length * 16);
  const tmpPos = new Vector3();
  const tmpScale = new Vector3();
  const tmpRot = new Quaternion();
  const tmpMat = new Matrix();

  for (let i = 0; i < instances.length; i++) {
    const inst = instances[i];
    tmpPos.set(inst.x, inst.y, inst.z);
    tmpScale.set(inst.scaleX, inst.scaleY, inst.scaleZ);
    Quaternion.RotationYawPitchRollToRef(0, 0, inst.angle, tmpRot);
    Matrix.ComposeToRef(tmpScale, tmpRot, tmpPos, tmpMat);
    tmpMat.copyToArray(matrixBuffer, i * 16);
  }

  prototype.thinInstanceSetBuffer("matrix", matrixBuffer, 16, false);
  prototype.thinInstanceCount = instances.length;
  return prototype;
}

/** 生成岩石原型（多面体棱角扰动 + 干湿岩色分层） */
export function createRockPrototype(name: string, scene: Scene, style: TerrainStyle = TROPICAL_STYLE): Mesh {
  // subdivisions=1 为 20 面低模（传入 0 会被 Babylon 按 falsy 回退为默认 4，膨胀 16 倍面数）
  const mesh = MeshBuilder.CreateIcoSphere(name, { radius: 8, subdivisions: 1, flat: true }, scene);
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
  const indices = mesh.getIndices();
  if (!positions || !indices) return mesh;

  const pal = style.palette;
  const wet = toColor3(pal.boulderWet);
  const mid = toColor3(pal.boulderMid);
  const dry = toColor3(pal.boulderDry);
  const isVolcanic = style.id === "boreal-volcanic";

  for (let i = 0; i < positions.length; i += 3) {
    const px = positions[i];
    const py = positions[i + 1];
    const pz = positions[i + 2];
    const jitter = 0.8 + 0.36 * (Math.sin(px * 0.9 + py * 1.3) * Math.cos(pz * 1.1) * 0.5 + 0.5);
    positions[i] = px * jitter;
    positions[i + 1] = py * jitter * (isVolcanic ? 0.92 : 1.05);
    // 场景坐标 -Z 向上；火山玄武岩更尖锐，热带礁石更低矮平缓
    positions[i + 2] = pz * (isVolcanic ? 1.05 : 0.72) * jitter;
  }

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);

  const colors = new Float32Array((positions.length / 3) * 4);
  for (let i = 0, v = 0; i < positions.length; i += 3, v += 4) {
    const z = positions[i + 2];
    const nz = normals[i + 2];
    const hRatio = Math.min(1, Math.max(0, (-z + 4) / 11));
    const ridge = Math.min(1, Math.max(0, -nz)) * 0.25;
    const tone = Math.min(1, hRatio * 0.8 + ridge);
    const c = tone < 0.5 ? Color3.Lerp(wet, mid, tone * 2) : Color3.Lerp(mid, dry, (tone - 0.5) * 2);
    colors[v] = c.r;
    colors[v + 1] = c.g;
    colors[v + 2] = c.b;
    colors[v + 3] = 1;
  }

  mesh.updateVerticesData(VertexBuffer.PositionKind, positions);
  mesh.updateVerticesData(VertexBuffer.NormalKind, normals);
  mesh.setVerticesData(VertexBuffer.ColorKind, colors);
  mesh.removeVerticesData(VertexBuffer.UVKind);
  mesh.useVertexColors = true;
  return mesh;
}

/** 生成土壤 / 砾石堆原型（扁平微隆起） */
export function createSoilMoundPrototype(name: string, scene: Scene, style: TerrainStyle = TROPICAL_STYLE): Mesh {
  // subdivisions=1 为 20 面低模（传入 0 会被 Babylon 按 falsy 回退为默认 4，膨胀 16 倍面数）
  const mesh = MeshBuilder.CreateIcoSphere(name, { radius: 9, subdivisions: 1, flat: true }, scene);
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
  const indices = mesh.getIndices();
  if (!positions || !indices) return mesh;

  const baseColor = toColor3(style.palette.soilMound);

  for (let i = 0; i < positions.length; i += 3) {
    const px = positions[i];
    const py = positions[i + 1];
    const pz = positions[i + 2];
    const jitter = 0.86 + 0.25 * (Math.sin(px * 0.7 - py * 0.9) * 0.5 + 0.5);
    positions[i] = px * jitter;
    positions[i + 1] = py * jitter * 0.92;
    positions[i + 2] = pz * 0.34 * jitter;
  }

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);

  const colors = new Float32Array((positions.length / 3) * 4);
  for (let i = 0, v = 0; i < positions.length; i += 3, v += 4) {
    const nz = normals[i + 2];
    const shade = 0.78 + 0.28 * Math.min(1, Math.max(0, -nz));
    colors[v] = Math.min(1, baseColor.r * shade);
    colors[v + 1] = Math.min(1, baseColor.g * shade);
    colors[v + 2] = Math.min(1, baseColor.b * shade);
    colors[v + 3] = 1;
  }

  mesh.updateVerticesData(VertexBuffer.PositionKind, positions);
  mesh.updateVerticesData(VertexBuffer.NormalKind, normals);
  mesh.setVerticesData(VertexBuffer.ColorKind, colors);
  mesh.removeVerticesData(VertexBuffer.UVKind);
  mesh.useVertexColors = true;
  return mesh;
}

/** 为单座岛屿生成海岸巨石、内陆露头岩与土壤砾石堆（局部世界偏移，y 向下） */
export function placeIslandProps(
  item: TerrainItem,
  islandRadius: number,
  shipyards: readonly TerrainItem[],
  style: TerrainStyle,
): { rocks: LocalPropPlacement[]; mounds: LocalPropPlacement[] } {
  const scale = item.scale ?? 1;
  const seed = item.seed ?? 0;
  const rng = makeRng(seed + 41);
  const rocks: LocalPropPlacement[] = [];
  const mounds: LocalPropPlacement[] = [];

  const rot = item.rotation ?? 0;
  const cosR = Math.cos(rot);
  const sinR = Math.sin(rot);
  const rWorld = Math.max(1, islandRadius * scale);

  // 辅助：局部世界偏移 -> 归一化 SDF（与 islandSurfaceZ 一致）
  const sdfAtLocal = (lx: number, ly: number): number => {
    const rx = cosR * lx + sinR * ly;
    const ry = -sinR * lx + cosR * ly;
    return islandSdfNormalized(rx / rWorld, -ry / rWorld, seed);
  };

  // 1. 海岸巨石：沿水线或岬角边缘放置
  const shoreCount = Math.round((3 + Math.floor(rng() * 4)) * scale * style.profile.boulderDensity);
  for (let i = 0; i < shoreCount * 3 && rocks.length < shoreCount; i++) {
    const angle = rng() * Math.PI * 2;
    const specDummy = { kind: "island" as const, radius: islandRadius, height: 0, solid: true, collisionRadius: 0, color: "" };
    const edgeR = islandRadiusAt(angle, specDummy, seed) * scale * (0.9 + rng() * 0.12);
    // 场景局部坐标 (cos*r, sin*r) 转回世界偏移
    const sx = Math.cos(angle) * edgeR;
    const sy = -Math.sin(angle) * edgeR;
    const wx = cosR * sx - sinR * sy;
    const wy = sinR * sx + cosR * sy;

    if (isBlockedByShipyard(item, wx, wy, shipyards)) continue;
    const s = (0.75 + rng() * 0.85) * Math.min(1.2, Math.max(0.7, scale));
    rocks.push({
      x: wx,
      y: wy,
      scaleX: s * (0.85 + rng() * 0.45),
      scaleY: s * (0.8 + rng() * 0.45),
      scaleZ: s * (0.75 + rng() * 0.55),
      angle: rng() * Math.PI * 2,
      sink: 1.5,
    });
  }

  // 2. 山体露头岩：内陆高坡点缀
  const inlandRockCount = Math.round((2 + Math.floor(rng() * 4)) * scale * style.profile.boulderDensity);
  const targetTotalRocks = shoreCount + inlandRockCount;
  for (let attempt = 0; attempt < inlandRockCount * 6 && rocks.length < targetTotalRocks; attempt++) {
    const a = rng() * Math.PI * 2;
    const r = Math.sqrt(rng()) * rWorld * 0.82;
    const wx = Math.cos(a) * r;
    const wy = Math.sin(a) * r;
    if (sdfAtLocal(wx, wy) > -0.22) continue;
    if (isBlockedByShipyard(item, wx, wy, shipyards)) continue;

    const s = (0.65 + rng() * 0.7) * Math.min(1.15, Math.max(0.7, scale));
    rocks.push({
      x: wx,
      y: wy,
      scaleX: s * (0.9 + rng() * 0.5),
      scaleY: s * (0.8 + rng() * 0.4),
      scaleZ: s * (0.65 + rng() * 0.5),
      angle: rng() * Math.PI * 2,
      sink: 2.2,
    });
  }

  // 3. 土壤 / 砾石堆：滩涂与植被过渡带
  const moundCount = Math.round((3 + Math.floor(rng() * 4)) * scale * style.profile.soilMoundDensity);
  for (let attempt = 0; attempt < moundCount * 6 && mounds.length < moundCount; attempt++) {
    const a = rng() * Math.PI * 2;
    const r = Math.sqrt(rng()) * rWorld * 0.9;
    const wx = Math.cos(a) * r;
    const wy = Math.sin(a) * r;
    const sdf = sdfAtLocal(wx, wy);
    if (sdf > -0.14 || sdf < -0.58) continue;
    if (isBlockedByShipyard(item, wx, wy, shipyards)) continue;

    const s = (0.8 + rng() * 0.75) * Math.min(1.2, Math.max(0.75, scale));
    mounds.push({
      x: wx,
      y: wy,
      scaleX: s * (1.0 + rng() * 0.45),
      scaleY: s * (0.85 + rng() * 0.4),
      scaleZ: s * (0.7 + rng() * 0.35),
      angle: rng() * Math.PI * 2,
      sink: 1.2,
    });
  }

  return { rocks, mounds };
}
