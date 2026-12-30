// 岛屿 3D 岩石修饰物、岛内分区画像与 ThinInstance 批量组装。
// 岩石拆分为 4 种地质原型（海蚀巨石、断层斜插岩板、尖峭棱柱岩、碎石裙边簇），
// 配合非等比缩放、微倾角与逐实例色彩微扰（instanceColor），在极少 DrawCall 下实现丰富随机变化。
import {
  Axis,
  Color3,
  type Material,
  Matrix,
  Mesh,
  Quaternion,
  type Scene,
  StandardMaterial,
  Vector3,
  VertexBuffer,
  VertexData,
} from "@babylonjs/core";
import { islandRadiusAt, islandSdfNormalized } from "./coastline";
import type { IslandSurfaceSample } from "./island";
import { createIndexedUnitSphere } from "./prop-shader";
import type { RgbColor, TerrainStyle } from "./style";
import { TROPICAL_STYLE } from "./style-tropical";
import type { TerrainItem } from "./types";

export { createIndexedUnitSphere } from "./prop-shader";

/** 通用 ThinInstance 变换（支持坡面法线贴合、非等比缩放、局部微倾与逐实例染色调制） */
export interface PropInstance {
  x: number;
  y: number;
  z: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  /** 绕垂直 Z 轴的平面朝向（弧度） */
  angle: number;
  /** 绕局部 X 轴倾斜（弧度，先倾斜再绕 Z 轴转向） */
  tiltX?: number;
  /** 绕局部 Y 轴倾斜（弧度，先倾斜再绕 Z 轴转向） */
  tiltY?: number;
  /** 地表场景空间单位法线（朝天为 -Z），配合 alignWeight 让物体顺坡贴合 */
  normX?: number;
  normY?: number;
  normZ?: number;
  /** 法线贴合权重 0..1（0=垂直向天，1=完全顺坡贴合） */
  alignWeight?: number;
  /** 逐实例颜色乘子（与网格顶点色相乘，默认 1） */
  colorR?: number;
  colorG?: number;
  colorB?: number;
}

/** 局部摆位信息（世界单位偏移，y 向下） */
export interface LocalPropPlacement {
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  angle: number;
  tiltX: number;
  tiltY: number;
  colorR: number;
  colorG: number;
  colorB: number;
  /** 半埋深度（正值表示向下沉入地表，避免漂浮） */
  sink: number;
}

/** 岩石原型种类 */
export type RockKind = "boulder" | "slab" | "crag" | "rubble";

/** 单座岛屿的岩石摆位结果（按地质原型分桶） */
export interface IslandRockPlacements {
  boulders: LocalPropPlacement[];
  slabs: LocalPropPlacement[];
  crags: LocalPropPlacement[];
  rubbles: LocalPropPlacement[];
}

/** 岛内圆形功能分区（局部世界坐标偏移，y 向下） */
export interface IslandZoneCircle {
  x: number;
  y: number;
  radius: number;
}

/** 单座岛屿的生态密度与内部分区画像（树林与岩石共用，确保同一座岛的林地/空地/裸岩区彼此协调） */
export interface IslandZoneProfile {
  /** 岛屿树木密度倍率（疏岛 0.38..0.65，中岛 0.80..1.15，密岛 1.25..1.65） */
  treeDensityMult: number;
  /** 岛屿灌木密度倍率 */
  bushDensityMult: number;
  /** 岛屿岩石密度倍率（疏林岛通常岩石更丰富） */
  rockDensityMult: number;
  /** 岛屿整体树木尺度倾向（0.74 偏紧凑矮林 ~ 1.18 偏高大乔木） */
  treeScaleBias: number;
  /** 密林核心聚落区（2~3 个） */
  groves: IslandZoneCircle[];
  /** 林间空地 / 开阔草甸区（1~2 个，即使密岛也保留留白） */
  clearings: IslandZoneCircle[];
  /** 裸岩露头区（1~2 个，集中出现岩板、棱柱岩与碎石，抑制高大乔木） */
  rockZones: IslandZoneCircle[];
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

/** 检查点是否落在任意分区圆内 */
export function isInsideZones(x: number, y: number, zones: readonly IslandZoneCircle[], radiusScale = 1): boolean {
  for (const z of zones) {
    const dx = x - z.x;
    const dy = y - z.y;
    const r = z.radius * radiusScale;
    if (dx * dx + dy * dy <= r * r) return true;
  }
  return false;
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

/** 计算单座岛屿的生态密度与内部功能分区（确定性，同 seed 结果一致） */
export function buildIslandZoneProfile(item: TerrainItem, islandRadius: number, shipyards: readonly TerrainItem[]): IslandZoneProfile {
  const scale = item.scale ?? 1;
  const seed = item.seed ?? 0;
  const rot = item.rotation ?? 0;
  const cosR = Math.cos(rot);
  const sinR = Math.sin(rot);
  const rWorld = Math.max(1, islandRadius * scale);
  const rng = makeRng(seed * 13 + 73);

  const sdfAtLocal = (lx: number, ly: number): number => {
    const rx = cosR * lx + sinR * ly;
    const ry = -sinR * lx + cosR * ly;
    return islandSdfNormalized(rx / rWorld, -ry / rWorld, seed, item.lobes);
  };

  // 1. 决定整座岛的疏密性格与尺度倾向（疏岛 / 均衡岛 / 密林岛）
  const moodRoll = rng();
  let treeDensityMult = 1;
  let bushDensityMult = 1;
  let rockDensityMult = 1;
  let treeScaleBias = 1;

  if (moodRoll < 0.26) {
    // 疏林多岩岛
    treeDensityMult = 0.38 + rng() * 0.28;
    bushDensityMult = 0.55 + rng() * 0.35;
    rockDensityMult = 1.2 + rng() * 0.4;
    treeScaleBias = 0.74 + rng() * 0.22;
  } else if (moodRoll < 0.66) {
    // 均衡混合岛
    treeDensityMult = 0.8 + rng() * 0.35;
    bushDensityMult = 0.85 + rng() * 0.32;
    rockDensityMult = 0.88 + rng() * 0.3;
    treeScaleBias = 0.84 + rng() * 0.26;
  } else {
    // 密林丰茂岛（内部仍保留空地与裸岩区）
    treeDensityMult = 1.25 + rng() * 0.42;
    bushDensityMult = 1.15 + rng() * 0.38;
    rockDensityMult = 0.78 + rng() * 0.32;
    treeScaleBias = 0.9 + rng() * 0.28;
  }

  const pickInlandPoint = (maxR: number, minSdf: number, avoid: readonly IslandZoneCircle[], minGap: number): { x: number; y: number } | null => {
    for (let i = 0; i < 18; i++) {
      const a = rng() * Math.PI * 2;
      const r = Math.sqrt(rng()) * rWorld * maxR;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      if (sdfAtLocal(x, y) > minSdf) continue;
      if (isBlockedByShipyard(item, x, y, shipyards, 95)) continue;
      let tooNear = false;
      for (const other of avoid) {
        if (Math.hypot(x - other.x, y - other.y) < minGap) {
          tooNear = true;
          break;
        }
      }
      if (!tooNear) return { x, y };
    }
    return null;
  };

  // 2. 生成 2~3 个密林核心聚落
  const groves: IslandZoneCircle[] = [];
  const groveTarget = 2 + (Math.abs(Math.floor(seed)) % 2);
  for (let i = 0; i < groveTarget; i++) {
    const pt = pickInlandPoint(0.6, -0.26, groves, rWorld * 0.38);
    if (pt) {
      groves.push({ x: pt.x, y: pt.y, radius: rWorld * (0.24 + rng() * 0.14) });
    }
  }

  // 3. 生成 1~2 个开阔草甸 / 林间空地（越密的岛越需要留白）
  const clearings: IslandZoneCircle[] = [];
  const clearingTarget = treeDensityMult > 1.15 ? 2 : 1 + (rng() < 0.45 ? 1 : 0);
  for (let i = 0; i < clearingTarget; i++) {
    const pt = pickInlandPoint(0.62, -0.22, clearings, rWorld * 0.42);
    if (pt) {
      clearings.push({ x: pt.x, y: pt.y, radius: rWorld * (0.2 + rng() * 0.13) });
    }
  }

  // 4. 生成 1~2 个裸岩露头区（尽量避开林心，形成“一侧密林、一侧岩坡”的格局）
  const rockZones: IslandZoneCircle[] = [];
  const rockZoneTarget = rockDensityMult > 1.1 ? 2 : 1 + (rng() < 0.4 ? 1 : 0);
  for (let i = 0; i < rockZoneTarget; i++) {
    const pt = pickInlandPoint(0.68, -0.22, [...rockZones, ...groves.slice(0, 1)], rWorld * 0.36);
    if (pt) {
      rockZones.push({ x: pt.x, y: pt.y, radius: rWorld * (0.18 + rng() * 0.12) });
    }
  }

  return { treeDensityMult, bushDensityMult, rockDensityMult, treeScaleBias, groves, clearings, rockZones };
}

/** 把原型网格与实例列表组装成单个 ThinInstance 渲染网格（静态 VBO、冻结矩阵、坡面法线贴合、共享材质与 instanceColor） */
export function createThinInstanceBatch(
  name: string,
  scene: Scene,
  prototype: Mesh,
  renderingGroupId: number,
  instances: readonly PropInstance[],
  backFaceCulling = true,
  sharedMaterial?: Material,
): Mesh | null {
  if (instances.length === 0) {
    prototype.dispose();
    return null;
  }

  prototype.renderingGroupId = renderingGroupId;
  prototype.isPickable = false;

  if (sharedMaterial) {
    prototype.material = sharedMaterial;
  } else {
    const material = new StandardMaterial(`${name}_mat`, scene);
    material.diffuseColor = Color3.White();
    material.specularColor = Color3.Black();
    material.emissiveColor = Color3.Black();
    material.backFaceCulling = backFaceCulling;
    material.freeze();
    prototype.material = material;
  }

  const matrixBuffer = new Float32Array(instances.length * 16);
  const colorBuffer = new Float32Array(instances.length * 4);
  const skyUp = new Vector3(0, 0, -1);
  const tmpPos = new Vector3();
  const tmpScale = new Vector3();
  const tmpUp = new Vector3();
  const qSlope = new Quaternion();
  const qYaw = new Quaternion();
  const qTilt = new Quaternion();
  const tmpRot = new Quaternion();
  const tmpMat = new Matrix();

  for (let i = 0; i < instances.length; i++) {
    const inst = instances[i];
    tmpPos.set(inst.x, inst.y, inst.z);
    tmpScale.set(inst.scaleX, inst.scaleY, inst.scaleZ);
    Quaternion.RotationAxisToRef(Axis.Z, inst.angle, qYaw);
    const tx = inst.tiltX ?? 0;
    const ty = inst.tiltY ?? 0;
    if (tx !== 0 || ty !== 0) {
      Quaternion.RotationYawPitchRollToRef(ty, tx, 0, qTilt);
      qYaw.multiplyToRef(qTilt, tmpRot);
    } else {
      tmpRot.copyFrom(qYaw);
    }

    const align = inst.alignWeight ?? 0;
    if (align > 0.001 && inst.normZ !== undefined) {
      const nx = (inst.normX ?? 0) * align;
      const ny = (inst.normY ?? 0) * align;
      const nz = -1 * (1 - align) + inst.normZ * align;
      const len = Math.hypot(nx, ny, nz);
      if (len > 0.001) {
        tmpUp.set(nx / len, ny / len, nz / len);
        Quaternion.FromUnitVectorsToRef(skyUp, tmpUp, qSlope);
        qSlope.multiplyToRef(tmpRot, tmpRot);
      }
    }

    Matrix.ComposeToRef(tmpScale, tmpRot, tmpPos, tmpMat);
    tmpMat.copyToArray(matrixBuffer, i * 16);

    const ci = i * 4;
    colorBuffer[ci] = inst.colorR ?? 1;
    colorBuffer[ci + 1] = inst.colorG ?? 1;
    colorBuffer[ci + 2] = inst.colorB ?? 1;
    colorBuffer[ci + 3] = 1;
  }

  prototype.thinInstanceSetBuffer("matrix", matrixBuffer, 16, true);
  prototype.thinInstanceSetBuffer("instanceColor", colorBuffer, 4, true);
  prototype.thinInstanceCount = instances.length;
  prototype.thinInstanceRefreshBoundingInfo(false);
  prototype.doNotSyncBoundingInfo = true;
  prototype.freezeWorldMatrix();
  return prototype;
}

/** 辅助：按岩石世界高度 (-Z 向上)、法线朝上度与局部裂隙噪波烘焙层次丰富的地质顶点色 */
function bakeRockVertexColors(mesh: Mesh, style: TerrainStyle, dryBoost = 0, wetMix = 0, mossAmount = 0): void {
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
  const indices = mesh.getIndices();
  if (!positions || !indices) return;

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);

  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (let i = 2; i < positions.length; i += 3) {
    const z = positions[i];
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const spanZ = Math.max(0.01, maxZ - minZ);

  const pal = style.palette;
  const wet = toColor3(pal.boulderWet);
  const mid = toColor3(pal.boulderMid);
  const dry = toColor3(pal.boulderDry);
  const peak = toColor3(pal.rockPeak);
  const soil = toColor3(pal.soilMound);
  const moss = Color3.Lerp(toColor3(pal.grassDark), toColor3(pal.grassLight), 0.35);

  const colors = new Float32Array((positions.length / 3) * 4);
  for (let i = 0, v = 0; i < positions.length; i += 3, v += 4) {
    const px = positions[i];
    const py = positions[i + 1];
    const pz = positions[i + 2];
    const hRatio = Math.min(1, Math.max(0, (maxZ - pz) / spanZ));
    const upFacing = Math.min(1, Math.max(0, -normals[i + 2]));

    // 岩层条纹与局部矿物斑驳
    const strata = Math.sin(pz * 1.15 + px * 0.28 + py * 0.22) * 0.5 + 0.5;
    const grain = Math.sin(px * 1.9 - py * 1.7 + pz * 1.3) * 0.5 + 0.5;
    const tone = Math.min(1, Math.max(0, hRatio * 0.62 + upFacing * 0.26 + strata * 0.14 + dryBoost - wetMix * (1 - hRatio)));

    let c = tone < 0.45 ? Color3.Lerp(wet, mid, tone / 0.45) : Color3.Lerp(mid, dry, (tone - 0.45) / 0.55);
    if (hRatio > 0.72 && upFacing > 0.55) {
      c = Color3.Lerp(c, peak, (hRatio - 0.72) * 1.1);
    }
    // 顶部朝上缓面轻微覆苔/地衣，让内陆岩块与草坡更融合
    if (mossAmount > 0.01 && upFacing > 0.62 && hRatio > 0.42) {
      const mFactor = ((upFacing - 0.62) / 0.38) * mossAmount * (0.55 + 0.45 * grain);
      c = Color3.Lerp(c, moss, Math.min(0.55, mFactor));
    }
    if (wetMix > 0.01 && hRatio < 0.32) {
      c = Color3.Lerp(c, soil, (1 - hRatio / 0.32) * wetMix * 0.32);
    }
    // 底部接触压暗与微颗粒明暗
    const baseAO = 0.76 + 0.24 * Math.min(1, hRatio * 2.2);
    const shade = baseAO * (0.92 + 0.14 * grain);
    colors[v] = Math.min(1, c.r * shade);
    colors[v + 1] = Math.min(1, c.g * shade);
    colors[v + 2] = Math.min(1, c.b * shade);
    colors[v + 3] = 1;
  }

  mesh.updateVerticesData(VertexBuffer.NormalKind, normals);
  mesh.setVerticesData(VertexBuffer.ColorKind, colors);
  mesh.removeVerticesData(VertexBuffer.UVKind);
  mesh.useVertexColors = true;
}

/** 辅助：对球体顶点施加多频层理+解理面切削，雕出自然风化岩石轮廓 */
function sculptRockVertices(mesh: Mesh, rx: number, ry: number, rz: number, seed: number, angularity: number): void {
  const pos = mesh.getVerticesData(VertexBuffer.PositionKind);
  if (!pos) return;
  for (let i = 0; i < pos.length; i += 3) {
    const ux = pos[i];
    const uy = pos[i + 1];
    const uz = pos[i + 2];
    const n1 = Math.sin(ux * 2.6 + seed * 1.7) * Math.cos(uy * 2.3 - seed * 1.1);
    const n2 = Math.cos(uz * 3.8 + ux * 1.9 + seed * 2.3) * 0.5;
    const ridge = Math.abs(Math.sin(ux * 1.8 - uy * 2.2 + seed)) * angularity;
    // 顶部轻微削平形成风化台面，侧面带阶梯层理
    const shelf = Math.sin(uz * 5.2 + n1 * 1.2) * 0.06 * angularity;
    const rad = 0.86 + 0.22 * (n1 * 0.6 + n2 * 0.4) - ridge * 0.14 + shelf;
    const topCap = uz < -0.58 ? -0.58 + (uz + 0.58) * 0.42 : uz;
    pos[i] = ux * rx * rad;
    pos[i + 1] = uy * ry * rad;
    pos[i + 2] = topCap * rz * (uz < 0 ? 1.0 : 0.66) * (0.92 + 0.14 * n2);
  }
  mesh.updateVerticesData(VertexBuffer.PositionKind, pos);
}

/** 原型 1：海蚀浑圆巨石（双块咬合索引雕塑岩体，省 10 倍顶点且表面平滑自然） */
export function createBoulderPrototype(name: string, scene: Scene, style: TerrainStyle = TROPICAL_STYLE): Mesh {
  const isVolcanic = style.id === "boreal-volcanic";
  const parts: Mesh[] = [];

  const main = createIndexedUnitSphere(`${name}_main`, scene, 4, 7);
  sculptRockVertices(main, 8.8, isVolcanic ? 7.4 : 8.2, isVolcanic ? 6.2 : 5.2, 1.3, isVolcanic ? 0.55 : 0.32);
  main.position.set(0, 0, -0.6);
  main.bakeCurrentTransformIntoVertices();
  bakeRockVertexColors(main, style, 0.02, 0.18, 0.22);
  parts.push(main);

  const sub = createIndexedUnitSphere(`${name}_sub`, scene, 3, 6);
  sculptRockVertices(sub, 5.2, 4.4, 3.6, 4.7, isVolcanic ? 0.5 : 0.3);
  sub.rotation.z = 1.2;
  sub.position.set(5.4, -2.6, 0.2);
  sub.bakeCurrentTransformIntoVertices();
  bakeRockVertexColors(sub, style, -0.04, 0.24, 0.18);
  parts.push(sub);

  const merged = Mesh.MergeMeshes(parts, true, true);
  if (!merged) throw new Error(`[terrain] 巨石网格合并失败: ${name}`);
  merged.name = name;
  merged.useVertexColors = true;
  return merged;
}

/** 原型 2：断层斜插岩板 / 露头基岩（3 层阶梯解理块石，高性价比共享索引顶点） */
export function createSlabPrototype(name: string, scene: Scene, style: TerrainStyle = TROPICAL_STYLE): Mesh {
  const parts: Mesh[] = [];
  const specs = [
    { x: 0, y: 0, z: -1.4, rx: 10.6, ry: 6.0, rz: 4.9, shear: 0.34, rotZ: 0.0, tiltY: 0.22, seed: 2.1, dry: 0.08, rings: 4, segs: 7 },
    { x: -4.4, y: 3.2, z: -0.5, rx: 6.8, ry: 4.5, rz: 3.4, shear: 0.28, rotZ: 0.34, tiltY: 0.18, seed: 5.4, dry: -0.02, rings: 3, segs: 6 },
    { x: 4.8, y: -2.4, z: 0.2, rx: 5.2, ry: 3.8, rz: 2.6, shear: 0.24, rotZ: -0.25, tiltY: 0.15, seed: 8.2, dry: -0.06, rings: 3, segs: 6 },
  ];

  for (let s = 0; s < specs.length; s++) {
    const sp = specs[s];
    const block = createIndexedUnitSphere(`${name}_slab${s}`, scene, sp.rings, sp.segs);
    sculptRockVertices(block, sp.rx, sp.ry, sp.rz, sp.seed, 0.65);
    const pos = block.getVerticesData(VertexBuffer.PositionKind);
    if (pos) {
      for (let i = 0; i < pos.length; i += 3) {
        pos[i] += -pos[i + 2] * sp.shear;
      }
      block.updateVerticesData(VertexBuffer.PositionKind, pos);
    }
    block.rotationQuaternion = Quaternion.RotationAxis(Axis.Z, sp.rotZ).multiply(Quaternion.RotationAxis(Axis.Y, sp.tiltY));
    block.position.set(sp.x, sp.y, sp.z);
    block.bakeCurrentTransformIntoVertices();
    bakeRockVertexColors(block, style, sp.dry, 0.12, 0.32);
    parts.push(block);
  }

  const merged = Mesh.MergeMeshes(parts, true, true);
  if (!merged) throw new Error(`[terrain] 断层岩板网格合并失败: ${name}`);
  merged.name = name;
  merged.useVertexColors = true;
  return merged;
}

/** 原型 3：尖峭棱柱岩 / 礁角危岩（多段阶梯玄武岩柱 + 碎裂岩肩） */
export function createCragPrototype(name: string, scene: Scene, style: TerrainStyle = TROPICAL_STYLE): Mesh {
  const isVolcanic = style.id === "boreal-volcanic";
  const parts: Mesh[] = [];
  const spires = [
    {
      x: 0,
      y: 0,
      z: -2.6,
      rx: isVolcanic ? 5.6 : 6.4,
      ry: isVolcanic ? 4.8 : 5.6,
      rz: isVolcanic ? 11.4 : 8.6,
      rotZ: 0.2,
      tiltX: 0.1,
      seed: 3.1,
      dry: 0.1,
      rings: 4,
      segs: 7,
    },
    { x: 5.0, y: -2.2, z: -1.2, rx: 4.2, ry: 3.6, rz: isVolcanic ? 7.8 : 6.0, rotZ: -0.8, tiltX: 0.22, seed: 6.7, dry: 0.0, rings: 4, segs: 6 },
    { x: -4.4, y: 2.6, z: -0.6, rx: 3.9, ry: 3.4, rz: isVolcanic ? 6.2 : 5.0, rotZ: 2.0, tiltX: 0.18, seed: 9.3, dry: -0.05, rings: 3, segs: 6 },
    { x: 1.4, y: 4.0, z: 0.1, rx: 4.5, ry: 3.2, rz: 3.2, rotZ: 1.1, tiltX: 0.12, seed: 11.8, dry: -0.08, rings: 3, segs: 6 },
  ];

  for (let p = 0; p < spires.length; p++) {
    const sp = spires[p];
    const rock = createIndexedUnitSphere(`${name}_sp${p}`, scene, sp.rings, sp.segs);
    const pos = rock.getVerticesData(VertexBuffer.PositionKind);
    if (pos) {
      for (let i = 0; i < pos.length; i += 3) {
        const ux = pos[i];
        const uy = pos[i + 1];
        const uz = pos[i + 2];
        const heightT = Math.max(0, Math.min(1, (-uz + 0.5) / 1.5));
        const taper = 1.15 - heightT * (isVolcanic ? 0.62 : 0.44);
        const step = Math.floor(heightT * 3.5) * 0.06;
        const facet = 0.86 + 0.24 * Math.sin(Math.atan2(uy, ux) * 3 + sp.seed + uz * 2.2);
        pos[i] = ux * sp.rx * taper * facet;
        pos[i + 1] = uy * sp.ry * taper * facet;
        pos[i + 2] = (uz * sp.rz - step * sp.rz * 0.4 + ux * (uz < 0 ? 1.6 : 0)) * (uz < 0 ? 1.0 : 0.55);
      }
      rock.updateVerticesData(VertexBuffer.PositionKind, pos);
    }
    rock.rotationQuaternion = Quaternion.RotationAxis(Axis.Z, sp.rotZ).multiply(Quaternion.RotationAxis(Axis.X, sp.tiltX));
    rock.position.set(sp.x, sp.y, sp.z);
    rock.bakeCurrentTransformIntoVertices();
    bakeRockVertexColors(rock, style, sp.dry, 0.1, 0.18);
    parts.push(rock);
  }

  const merged = Mesh.MergeMeshes(parts, true, true);
  if (!merged) throw new Error(`[terrain] 棱柱危岩网格合并失败: ${name}`);
  merged.name = name;
  merged.useVertexColors = true;
  return merged;
}

/** 原型 4：碎石裙边簇 / 岩屑堆（6 块轻量索引碎石，极低顶点占用） */
export function createRubblePrototype(name: string, scene: Scene, style: TerrainStyle = TROPICAL_STYLE): Mesh {
  const parts: Mesh[] = [];
  const stones = [
    { x: 0, y: 0, r: 3.8, sx: 1.25, sy: 0.92, sz: 0.42, rotZ: 0.3 },
    { x: 4.2, y: 1.7, r: 2.9, sx: 1.15, sy: 0.84, sz: 0.46, rotZ: 1.4 },
    { x: -3.5, y: 2.0, r: 2.5, sx: 1.1, sy: 0.98, sz: 0.4, rotZ: 2.5 },
    { x: -1.5, y: -3.4, r: 3.1, sx: 1.22, sy: 0.78, sz: 0.38, rotZ: 4.1 },
    { x: 3.0, y: -2.8, r: 2.1, sx: 1.05, sy: 0.9, sz: 0.44, rotZ: 5.2 },
    { x: -5.0, y: -0.9, r: 1.9, sx: 1.18, sy: 0.85, sz: 0.36, rotZ: 0.9 },
  ];

  for (let i = 0; i < stones.length; i++) {
    const st = stones[i];
    const pebble = createIndexedUnitSphere(`${name}_st${i}`, scene, 2, 5);
    pebble.scaling.set(st.r * st.sx, st.r * st.sy, st.r * st.sz);
    pebble.rotation.z = st.rotZ;
    pebble.position.set(st.x, st.y, -st.r * st.sz * 0.32);
    pebble.bakeCurrentTransformIntoVertices();
    bakeRockVertexColors(pebble, style, -0.05 + (i % 3) * 0.04, 0.32, 0.16);
    parts.push(pebble);
  }

  const merged = Mesh.MergeMeshes(parts, true, true);
  if (!merged) throw new Error(`[terrain] 碎石簇网格合并失败: ${name}`);
  merged.name = name;
  merged.useVertexColors = true;
  return merged;
}

/** 兼容旧调用的导出别名 */
export const createRockPrototype = createBoulderPrototype;

interface RockPlaceCtx {
  item: TerrainItem;
  islandRadius: number;
  scale: number;
  seed: number;
  cosR: number;
  sinR: number;
  rWorld: number;
  isVolcanic: boolean;
  density: number;
  sizeBase: number;
  shipyards: readonly TerrainItem[];
  zoneProfile: IslandZoneProfile;
  rng: () => number;
  sdfAtLocal: (lx: number, ly: number) => number;
  surfaceAt?: (lx: number, ly: number) => IslandSurfaceSample;
  tint: (spread?: number) => [number, number, number];
  out: IslandRockPlacements;
}

function makeRockEntry(
  rng: () => number,
  tint: (spread?: number) => [number, number, number],
  x: number,
  y: number,
  scale: number,
  tiltMax: number,
  sink: number,
  spread = 0.14,
): LocalPropPlacement {
  const [colorR, colorG, colorB] = tint(spread);
  return {
    x,
    y,
    scaleX: scale * (0.86 + rng() * 0.4),
    scaleY: scale * (0.8 + rng() * 0.36),
    scaleZ: scale * (0.72 + rng() * 0.44),
    angle: rng() * Math.PI * 2,
    tiltX: (rng() - 0.5) * tiltMax,
    tiltY: (rng() - 0.5) * tiltMax,
    colorR,
    colorG,
    colorB,
    sink,
  };
}

function placeShoreRockClusters(ctx: RockPlaceCtx): void {
  const { item, islandRadius, scale, seed, cosR, sinR, isVolcanic, density, sizeBase, shipyards, rng, tint, out } = ctx;
  const shoreClusters = Math.max(2, Math.round((2.4 + rng() * 1.8) * scale * density));
  const specDummy = { kind: "island" as const, radius: islandRadius, height: 0, solid: true, collisionRadius: 0, color: "" };

  for (let c = 0, placed = 0; c < shoreClusters * 4 && placed < shoreClusters; c++) {
    const angle = rng() * Math.PI * 2;
    const edgeR = islandRadiusAt(angle, specDummy, seed) * scale * (0.89 + rng() * 0.1);
    const sx = Math.cos(angle) * edgeR;
    const sy = -Math.sin(angle) * edgeR;
    const anchorX = cosR * sx - sinR * sy;
    const anchorY = sinR * sx + cosR * sy;
    if (isBlockedByShipyard(item, anchorX, anchorY, shipyards)) continue;
    placed += 1;

    const heroS = (0.85 + rng() * 0.72) * sizeBase;
    const useCrag = rng() < (isVolcanic ? 0.52 : 0.28);
    (useCrag ? out.crags : out.boulders).push(makeRockEntry(rng, tint, anchorX, anchorY, heroS, useCrag ? 0.22 : 0.45, useCrag ? 2.0 : 1.8, 0.15));

    const satCount = 1 + Math.floor(rng() * 3);
    for (let k = 0; k < satCount; k++) {
      const sa = rng() * Math.PI * 2;
      const dist = (7.5 + rng() * 11) * heroS;
      const wx = anchorX + Math.cos(sa) * dist;
      const wy = anchorY + Math.sin(sa) * dist;
      if (isBlockedByShipyard(item, wx, wy, shipyards)) continue;
      if (k === 0) {
        out.rubbles.push(makeRockEntry(rng, tint, wx, wy, heroS * 0.85, 0.16, 1.1, 0.12));
      } else {
        out.boulders.push(makeRockEntry(rng, tint, wx, wy, heroS * (0.42 + rng() * 0.36), 0.6, 1.4, 0.12));
      }
    }
  }
}

function pushCompanionRubble(ctx: RockPlaceCtx, cx: number, cy: number, scale: number, slope: number): void {
  const { item, shipyards, rng, tint, out } = ctx;
  const ra = rng() * Math.PI * 2;
  const dist = (7.5 + rng() * 6) * scale;
  const rx = cx + Math.cos(ra) * dist;
  const ry = cy + Math.sin(ra) * dist;
  if (!isBlockedByShipyard(item, rx, ry, shipyards)) {
    out.rubbles.push(makeRockEntry(rng, tint, rx, ry, scale * 0.82, 0.12, 1.2 + slope * 2.5, 0.12));
  }
}

function placeRockZoneOutcrops(ctx: RockPlaceCtx): void {
  const { item, density, sizeBase, shipyards, zoneProfile, rng, sdfAtLocal, surfaceAt, tint, out } = ctx;
  for (const rz of zoneProfile.rockZones) {
    const groupCount = Math.max(2, Math.round((2.2 + rng() * 1.8) * density));
    for (let attempt = 0, placed = 0; attempt < groupCount * 8 && placed < groupCount; attempt++) {
      const a = rng() * Math.PI * 2;
      const d = Math.sqrt(rng()) * rz.radius * 0.92;
      const ax = rz.x + Math.cos(a) * d;
      const ay = rz.y + Math.sin(a) * d;
      if (sdfAtLocal(ax, ay) > -0.22 || isBlockedByShipyard(item, ax, ay, shipyards)) continue;
      const surf = surfaceAt?.(ax, ay);
      if (surf && surf.slope < 0.06 && surf.rockMask < 0.08 && rng() < 0.55) continue;
      placed += 1;

      const baseS = (0.85 + rng() * 0.65) * sizeBase;
      const roll = rng();
      const target = roll < 0.55 ? out.slabs : roll < 0.85 ? out.crags : out.boulders;
      const entry = makeRockEntry(rng, tint, ax, ay, baseS, roll >= 0.85 ? 0.35 : 0.16, 2.2 + (surf?.slope ?? 0) * 4.5);
      if (surf && roll < 0.55 && surf.slope > 0.06) entry.angle = Math.atan2(surf.ny, surf.nx) + (rng() - 0.5) * 0.55;
      target.push(entry);
      if (rng() < 0.72) pushCompanionRubble(ctx, ax, ay, baseS, surf?.slope ?? 0);
    }
  }
}

/** 沿岛屿真实陡坡与高脊裸岩区（rockMask 高处）顺坡嵌出基岩露头，实现地貌精准贴合 */
function placeRidgeBedrockOutcrops(ctx: RockPlaceCtx): void {
  const { item, scale, rWorld, density, sizeBase, shipyards, rng, sdfAtLocal, surfaceAt, tint, out } = ctx;
  const targetCount = Math.max(2, Math.round(3.0 * scale * density));
  for (let attempt = 0, placed = 0; attempt < targetCount * 16 && placed < targetCount; attempt++) {
    const a = rng() * Math.PI * 2;
    const r = Math.sqrt(rng()) * rWorld * 0.78;
    const wx = Math.cos(a) * r;
    const wy = Math.sin(a) * r;
    if (sdfAtLocal(wx, wy) > -0.2 || isBlockedByShipyard(item, wx, wy, shipyards)) continue;
    const surf = surfaceAt?.(wx, wy);
    if (surf && surf.rockMask < 0.16 && surf.slope < 0.14) continue;
    placed += 1;

    const s = (0.78 + rng() * 0.56) * sizeBase;
    const useCrag = surf && surf.profile > 0.58 && rng() < 0.42;
    const entry = makeRockEntry(rng, tint, wx, wy, s, 0.16, 2.2 + (surf?.slope ?? 0) * 5.0);
    if (surf && surf.slope > 0.06) entry.angle = Math.atan2(surf.ny, surf.nx) + (rng() - 0.5) * 0.45;
    (useCrag ? out.crags : out.slabs).push(entry);
    if (rng() < 0.6) pushCompanionRubble(ctx, wx, wy, s, surf?.slope ?? 0);
  }
}

/** 为单座岛屿生成多地质原型岩石（海岸岬角巨石/危岩 + 裸岩区斜插岩板 + 真实陡坡基岩露头 + 伴生碎石簇） */
export function placeIslandProps(
  item: TerrainItem,
  islandRadius: number,
  shipyards: readonly TerrainItem[],
  style: TerrainStyle,
  profile?: IslandZoneProfile,
  surfaceAt?: (lx: number, ly: number) => IslandSurfaceSample,
): IslandRockPlacements {
  const scale = item.scale ?? 1;
  const seed = item.seed ?? 0;
  const rng = makeRng(seed + 41);
  const zoneProfile = profile ?? buildIslandZoneProfile(item, islandRadius, shipyards);
  const rot = item.rotation ?? 0;
  const cosR = Math.cos(rot);
  const sinR = Math.sin(rot);
  const rWorld = Math.max(1, islandRadius * scale);

  const out: IslandRockPlacements = { boulders: [], slabs: [], crags: [], rubbles: [] };
  const ctx: RockPlaceCtx = {
    item,
    islandRadius,
    scale,
    seed,
    cosR,
    sinR,
    rWorld,
    isVolcanic: style.id === "boreal-volcanic",
    density: style.profile.boulderDensity * zoneProfile.rockDensityMult,
    sizeBase: Math.min(1.22, Math.max(0.72, scale)),
    shipyards,
    zoneProfile,
    rng,
    sdfAtLocal: (lx, ly) => {
      const rx = cosR * lx + sinR * ly;
      const ry = -sinR * lx + cosR * ly;
      return islandSdfNormalized(rx / rWorld, -ry / rWorld, seed, item.lobes);
    },
    surfaceAt,
    tint: (spread = 0.18) => {
      // 矿物色偏：冷青灰岩 / 暖褐风化岩 / 偏暗玄武岩 / 偏亮灰白岩
      const v = 0.98 + (rng() - 0.5) * spread * 2;
      const temp = (rng() - 0.5) * 0.2;
      const olive = (rng() - 0.5) * 0.08;
      return [
        Math.min(1.26, Math.max(0.7, v + temp * 0.85)),
        Math.min(1.26, Math.max(0.7, v + olive * 0.5)),
        Math.min(1.26, Math.max(0.7, v - temp * 0.75)),
      ];
    },
    out,
  };

  placeShoreRockClusters(ctx);
  placeRockZoneOutcrops(ctx);
  placeRidgeBedrockOutcrops(ctx);
  return out;
}
