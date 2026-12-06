// 岛屿植被系统：根据 TerrainStyle 自动选择热带椰林或寒带针叶冷杉，并搭配低矮灌木丛。
// 每种植物原型共用一份 ThinInstance 网格，全图一次绘制完成。
import { Color3, Mesh, MeshBuilder, type Scene, VertexBuffer } from "@babylonjs/core";
import { islandSdfNormalized } from "./coastline";
import { createThinInstanceBatch, isBlockedByShipyard, type PropInstance } from "./props";
import type { RgbColor, TerrainStyle } from "./style";
import { TROPICAL_STYLE } from "./style-tropical";
import type { TerrainItem } from "./types";

const TREE_MIN_SCALE = 0.75;
const MAX_TREES_PER_ISLAND = 14;
const MAX_BUSHES_PER_ISLAND = 16;

// 椰子树尺寸
const PALM_TRUNK_HEIGHT = 26;
const PALM_TRUNK_DIAMETER = 1.8;
const PALM_FROND_LENGTH = 12;
const PALM_FROND_WIDTH = 2;
const PALM_FROND_COUNT = 6;

// 寒带冷杉尺寸
const PINE_HEIGHT = 28;

export interface LocalFoliagePlacement {
  x: number;
  y: number;
  scale: number;
  angle: number;
}

function toColor3(c: RgbColor): Color3 {
  return new Color3(c.r, c.g, c.b);
}

function makeRng(seed: number): () => number {
  let s = Math.abs(Math.floor(seed * 7919 + 17)) % 2_147_483_647;
  if (s <= 0) s = 1;
  return () => {
    s = (s * 16_807) % 2_147_483_647;
    return s / 2_147_483_647;
  };
}

function paintVertices(mesh: Mesh, color: Color3): void {
  const count = mesh.getTotalVertices();
  const colors = Array.from({ length: count }, () => [color.r, color.g, color.b, 1]).flat();
  mesh.setVerticesData(VertexBuffer.ColorKind, colors);
  mesh.useVertexColors = true;
}

/** 热带椰子树原型 */
function createPalmPrototype(name: string, scene: Scene, style: TerrainStyle): Mesh {
  const pal = style.palette;
  const parts: Mesh[] = [];
  const h = PALM_TRUNK_HEIGHT;
  const leanX = 2.6;

  const lower = MeshBuilder.CreateCylinder(
    `${name}_trunk0`,
    { diameterBottom: PALM_TRUNK_DIAMETER * 1.15, diameterTop: PALM_TRUNK_DIAMETER * 0.85, height: h * 0.55, tessellation: 7 },
    scene,
  );
  lower.rotation.x = -Math.PI / 2;
  lower.rotation.y = 0.08;
  lower.position.set(leanX * 0.25, 0, -h * 0.275);
  paintVertices(lower, toColor3(pal.treeTrunkBase));
  parts.push(lower);

  const upper = MeshBuilder.CreateCylinder(
    `${name}_trunk1`,
    { diameterBottom: PALM_TRUNK_DIAMETER * 0.85, diameterTop: PALM_TRUNK_DIAMETER * 0.55, height: h * 0.5, tessellation: 7 },
    scene,
  );
  upper.rotation.x = -Math.PI / 2;
  upper.rotation.y = 0.18;
  upper.position.set(leanX * 0.78, 0, -h * 0.75);
  paintVertices(upper, toColor3(pal.treeTrunkTop));
  parts.push(upper);

  for (let i = 0; i < PALM_FROND_COUNT; i++) {
    const angle = (i / PALM_FROND_COUNT) * Math.PI * 2;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);

    const inner = MeshBuilder.CreatePlane(`${name}_frondIn${i}`, { width: PALM_FROND_WIDTH, height: PALM_FROND_LENGTH * 0.55 }, scene);
    inner.position.set(leanX + cosA * (PALM_FROND_LENGTH * 0.26), sinA * (PALM_FROND_LENGTH * 0.26), -h - 0.5);
    inner.rotation.z = angle - Math.PI / 2;
    inner.rotation.x = -0.14;
    paintVertices(inner, toColor3(pal.treeLeafInner));
    parts.push(inner);

    const outer = MeshBuilder.CreatePlane(`${name}_frondOut${i}`, { width: PALM_FROND_WIDTH * 0.65, height: PALM_FROND_LENGTH * 0.52 }, scene);
    outer.position.set(leanX + cosA * (PALM_FROND_LENGTH * 0.74), sinA * (PALM_FROND_LENGTH * 0.74), -h + 0.7);
    outer.rotation.z = angle - Math.PI / 2;
    outer.rotation.x = 0.26;
    paintVertices(outer, toColor3(pal.treeLeafOuter));
    parts.push(outer);
  }

  const palm = Mesh.MergeMeshes(parts, true, true);
  if (!palm) throw new Error(`[terrain] 椰子树网格合并失败: ${name}`);
  palm.name = name;
  palm.useVertexColors = true;
  return palm;
}

/** 寒带针叶冷杉原型：直立树干 + 3 层圆锥树冠 */
function createPinePrototype(name: string, scene: Scene, style: TerrainStyle): Mesh {
  const pal = style.palette;
  const parts: Mesh[] = [];

  const trunk = MeshBuilder.CreateCylinder(
    `${name}_trunk`,
    { diameterBottom: 2.2, diameterTop: 1.1, height: PINE_HEIGHT * 0.42, tessellation: 6 },
    scene,
  );
  trunk.rotation.x = -Math.PI / 2;
  trunk.position.set(0, 0, -PINE_HEIGHT * 0.21);
  paintVertices(trunk, toColor3(pal.treeTrunkBase));
  parts.push(trunk);

  const layers = [
    { z: -PINE_HEIGHT * 0.44, h: 12, bottomD: 12, color: toColor3(pal.treeLeafInner) },
    { z: -PINE_HEIGHT * 0.68, h: 10.5, bottomD: 9.2, color: Color3.Lerp(toColor3(pal.treeLeafInner), toColor3(pal.treeLeafOuter), 0.5) },
    { z: -PINE_HEIGHT * 0.9, h: 8.5, bottomD: 6.2, color: toColor3(pal.treeLeafOuter) },
  ];
  for (let i = 0; i < layers.length; i++) {
    const l = layers[i];
    const cone = MeshBuilder.CreateCylinder(`${name}_tier${i}`, { diameterBottom: l.bottomD, diameterTop: 0.4, height: l.h, tessellation: 6 }, scene);
    cone.rotation.x = -Math.PI / 2;
    cone.rotation.z = i * 0.52;
    cone.position.set(0, 0, l.z);
    paintVertices(cone, l.color);
    parts.push(cone);
  }

  const pine = Mesh.MergeMeshes(parts, true, true);
  if (!pine) throw new Error(`[terrain] 针叶树网格合并失败: ${name}`);
  pine.name = name;
  pine.useVertexColors = true;
  return pine;
}

/** 低矮灌木丛原型：3 团交错多面体叶簇 */
function createBushPrototype(name: string, scene: Scene, style: TerrainStyle): Mesh {
  const pal = style.palette;
  const parts: Mesh[] = [];
  const inner = toColor3(pal.bushInner);
  const outer = toColor3(pal.bushOuter);

  const tufts = [
    { x: 0, y: 0, z: -2.2, r: 3.8, color: inner },
    { x: 2.2, y: 1.3, z: -1.7, r: 2.8, color: outer },
  ];
  for (let i = 0; i < tufts.length; i++) {
    const t = tufts[i];
    // subdivisions=1 为 20 面低模（传入 0 会被 Babylon 按 falsy 回退为默认 4，膨胀 16 倍面数）
    const puff = MeshBuilder.CreateIcoSphere(`${name}_puff${i}`, { radius: t.r, subdivisions: 1, flat: true }, scene);
    puff.position.set(t.x, t.y, t.z);
    puff.scaling.set(1.1, 1.0, 0.72);
    paintVertices(puff, t.color);
    parts.push(puff);
  }

  const bush = Mesh.MergeMeshes(parts, true, true);
  if (!bush) throw new Error(`[terrain] 灌木网格合并失败: ${name}`);
  bush.name = name;
  bush.useVertexColors = true;
  return bush;
}

/** 在岛上按 SDF 与 seed 放置树木与灌木（局部世界偏移，y 向下） */
export function placeIslandFoliage(
  item: TerrainItem,
  islandRadius: number,
  shipyards: readonly TerrainItem[],
  style: TerrainStyle,
): { trees: LocalFoliagePlacement[]; bushes: LocalFoliagePlacement[] } {
  const scale = item.scale ?? 1;
  const seed = item.seed ?? 0;
  const rng = makeRng(seed + 103);

  const trees: LocalFoliagePlacement[] = [];
  const bushes: LocalFoliagePlacement[] = [];

  const rot = item.rotation ?? 0;
  const cosR = Math.cos(rot);
  const sinR = Math.sin(rot);
  const rWorld = Math.max(1, islandRadius * scale);

  const sdfAtLocal = (lx: number, ly: number): number => {
    const rx = cosR * lx + sinR * ly;
    const ry = -sinR * lx + cosR * ly;
    return islandSdfNormalized(rx / rWorld, -ry / rWorld, seed);
  };

  // seed 同时影响该岛植被疏密（个位数 seed 就能切换稀疏/繁茂）
  const lushness = 0.6 + ((seed % 5) / 4) * 0.65;

  if (scale >= TREE_MIN_SCALE) {
    const targetTrees = Math.min(MAX_TREES_PER_ISLAND, Math.max(2, Math.round((2 + scale * 3.5) * lushness * style.profile.treeDensity)));
    const minSpacing = Math.max(24, rWorld * 0.16);
    const tries = targetTrees * 10;

    for (let attempt = 0; attempt < tries && trees.length < targetTrees; attempt++) {
      const theta = rng() * Math.PI * 2;
      const r = Math.sqrt(rng()) * rWorld * 0.85;
      const x = Math.cos(theta) * r;
      const y = Math.sin(theta) * r;

      // 仅长在稳固陆地内（避开沙滩边缘）
      if (sdfAtLocal(x, y) > -0.22) continue;
      if (isBlockedByShipyard(item, x, y, shipyards)) continue;

      let tooClose = false;
      for (const existing of trees) {
        const dx = x - existing.x;
        const dy = y - existing.y;
        if (dx * dx + dy * dy < minSpacing * minSpacing) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;

      trees.push({
        x,
        y,
        scale: (0.82 + rng() * 0.34) * Math.min(1.15, Math.max(0.85, scale)),
        angle: rng() * Math.PI * 2,
      });
    }
  }

  // 灌木丛：围绕树旁或内陆缓坡点缀
  const targetBushes = Math.min(MAX_BUSHES_PER_ISLAND, Math.max(2, Math.round((3 + scale * 4) * lushness * style.profile.bushDensity)));
  const bushTries = targetBushes * 8;
  for (let attempt = 0; attempt < bushTries && bushes.length < targetBushes; attempt++) {
    let x = 0;
    let y = 0;
    if (trees.length > 0 && rng() < 0.55) {
      const host = trees[Math.floor(rng() * trees.length)];
      const a = rng() * Math.PI * 2;
      const d = 10 + rng() * 14;
      x = host.x + Math.cos(a) * d;
      y = host.y + Math.sin(a) * d;
    } else {
      const a = rng() * Math.PI * 2;
      const r = Math.sqrt(rng()) * rWorld * 0.86;
      x = Math.cos(a) * r;
      y = Math.sin(a) * r;
    }
    if (sdfAtLocal(x, y) > -0.18) continue;
    if (isBlockedByShipyard(item, x, y, shipyards)) continue;

    bushes.push({
      x,
      y,
      scale: 0.7 + rng() * 0.65,
      angle: rng() * Math.PI * 2,
    });
  }

  return { trees, bushes };
}

/** 建主树种合批网格（热带椰林或寒带针叶林） */
export function createTreeForest(
  name: string,
  scene: Scene,
  renderingGroupId: number,
  instances: readonly PropInstance[],
  style: TerrainStyle = TROPICAL_STYLE,
): Mesh | null {
  if (instances.length === 0) return null;
  const proto =
    style.palette.foliageKind === "pine"
      ? createPinePrototype(`${name}_pineProto`, scene, style)
      : createPalmPrototype(`${name}_palmProto`, scene, style);
  // 椰子树羽叶为单面 CreatePlane，需关闭背面剔除；针叶冷杉为封闭几何可开启背面剔除
  return createThinInstanceBatch(name, scene, proto, renderingGroupId, instances, style.palette.foliageKind === "pine");
}

/** 建灌木丛合批网格 */
export function createBushForest(
  name: string,
  scene: Scene,
  renderingGroupId: number,
  instances: readonly PropInstance[],
  style: TerrainStyle = TROPICAL_STYLE,
): Mesh | null {
  if (instances.length === 0) return null;
  const proto = createBushPrototype(`${name}_bushProto`, scene, style);
  return createThinInstanceBatch(name, scene, proto, renderingGroupId, instances);
}
