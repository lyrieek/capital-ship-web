// 地物渲染：把 TerrainItem 列表同步成 Babylon 网格。
// 地物是静态的，正常只在初始化时 sync 一次；保留 sync 是为了以后支持「战斗中被击毁 / 动态生成」。
// 同一类型的地物被静态合批为一个 Mesh（顶点已烘入世界变换），把 N 个地物的 N 次绘制降为每类 1 次。
import { Color3, Mesh, type Observer, type Scene, StandardMaterial } from "@babylonjs/core";
import { worldToScene } from "../babylon";
import { createIslandMaterial, createIslandMesh, createIslandShoalMesh, islandSurfaceZ } from "./island";
import { createReefMaterial, createReefMesh, createReefShoalMesh } from "./reef";
import { createShipyardCraneMesh, createShipyardFlagMesh, createShipyardMaterial, createShipyardMesh } from "./shipyard";
import { createBushForest, createTreeForest, placeIslandFoliage } from "./foliage";
import { createRockPrototype, createSoilMoundPrototype, createThinInstanceBatch, placeIslandProps, type PropInstance } from "./props";
import { getTerrainSpec, type TerrainSpec } from "./spec";
import type { TerrainStyle } from "./style";
import { TROPICAL_STYLE } from "./style-tropical";
import { TERRAIN_KINDS, type TerrainItem, type TerrainKind } from "./types";

/** 地物 Z 值：与海面同高，靠渲染分组压在海面之上 */
export const TERRAIN_Z = 0;
/** 地物渲染分组：必须与舰船同组（RG_SHIP = 1），否则会被海面（组 0）盖住 */
export const TERRAIN_RENDERING_GROUP = 1;

/** 单个地物的网格 / 材质工厂 */
interface TerrainFactory {
  createMesh(name: string, scene: Scene, spec: TerrainSpec, item: TerrainItem): Mesh;
  createMaterial(name: string, scene: Scene): StandardMaterial;
}

// 类型 → 工厂。新增地物类型时只改这里、spec 表和对应文件
const FACTORIES: Record<TerrainKind, TerrainFactory> = {
  island: { createMesh: createIslandMesh, createMaterial: createIslandMaterial },
  reef: { createMesh: createReefMesh, createMaterial: createReefMaterial },
  shipyard: { createMesh: createShipyardMesh, createMaterial: createShipyardMaterial },
};

/** 地物渲染参数 */
export interface TerrainRenderOptions {
  /** Babylon 场景 */
  scene: Scene;
  /** 地图地形风格，缺省热带海岛风 */
  style?: TerrainStyle;
  /** 渲染分组，缺省 TERRAIN_RENDERING_GROUP */
  renderingGroupId?: number;
  /** 场景 Z 值，缺省 TERRAIN_Z */
  z?: number;
}

/** 港口运行时渲染状态 */
export interface TerrainPortState {
  id: string;
  alive: boolean;
  hitFlash: number;
}

interface AnimatedShipyardPart {
  id: string;
  kind: "crane" | "flag";
  mesh: Mesh;
  baseRot: number;
  speed: number;
  amp: number;
  phase: number;
  active: boolean;
}

interface ShipyardInstance {
  id: string;
  mesh: Mesh;
  material: StandardMaterial;
  alive: boolean;
  lastFlash: number;
}

function createAnimatedShipyardParts(
  scene: Scene,
  items: readonly TerrainItem[],
  shipyardMaterials: Map<string, StandardMaterial>,
  fallbackMat: StandardMaterial,
  renderingGroupId: number,
  z: number,
): AnimatedShipyardPart[] {
  const result: AnimatedShipyardPart[] = [];
  let idx = 0;

  for (const item of items) {
    if (item.kind !== "shipyard") continue;
    const spec = getTerrainSpec("shipyard");
    const scale = item.scale ?? 1;
    const rotZ = -(item.rotation ?? 0);
    const cos = Math.cos(rotZ);
    const sin = Math.sin(rotZ);
    const base = worldToScene(item.x, item.y, z);
    const phase = (item.seed ?? idx * 17) * 0.7;
    const mat = shipyardMaterials.get(item.id) ?? fallbackMat;

    const placePart = (
      kind: "crane" | "flag",
      mesh: Mesh,
      localX: number,
      localY: number,
      localZ: number,
      baseRot: number,
      speed: number,
      amp: number,
      p: number,
    ) => {
      mesh.material = mat;
      mesh.renderingGroupId = renderingGroupId;
      mesh.isPickable = false;
      mesh.position.set(base.x + (localX * cos - localY * sin) * scale, base.y + (localX * sin + localY * cos) * scale, base.z + localZ * scale);
      mesh.rotation.z = baseRot;
      mesh.scaling.set(scale, scale, scale);
      result.push({ id: item.id, kind, mesh, baseRot, speed, amp, phase: p, active: true });
    };

    const crane = createShipyardCraneMesh(`shipyardCrane_${item.id}`, scene, spec, item);
    placePart("crane", crane.mesh, crane.localX, crane.localY, crane.localZ, rotZ, 0.65, 0.34, phase);

    const flag = createShipyardFlagMesh(`shipyardFlag_${item.id}`, scene, spec, item);
    placePart("flag", flag.mesh, flag.localX, flag.localY, flag.localZ, rotZ, 2.6, 0.16, phase + 1.1);

    idx += 1;
  }

  return result;
}

/** 地物渲染器：负责把 TerrainItem 列表同步为 Babylon 网格并管理生命周期 */
export class TerrainRender {
  private readonly scene: Scene;
  private readonly style: TerrainStyle;
  private readonly renderingGroupId: number;
  private readonly z: number;

  // 碰撞不在这里：地物只负责画，舰船 vs 地形的判定在 game/collision.ts。
  // 材质按类型缓存：同类型地物共用一份，几何形状差异靠 seed 体现在网格上
  private readonly materials = new Map<TerrainKind, StandardMaterial>();
  // 静态合批后的网格：每类地物一个 Mesh
  private readonly batches = new Map<TerrainKind, Mesh>();
  // 浅滩 / 碎浪裙边：所有岛屿与礁石共享同一份半透明合批（1 次绘制）
  private shoalBatch: Mesh | null = null;
  private shoalMaterial: StandardMaterial | null = null;
  // 岛屿 3D 装饰：树木、灌木、岩石、土壤堆（各 1 次 thin instance 绘制）
  private treeForest: Mesh | null = null;
  private bushForest: Mesh | null = null;
  private rockBatch: Mesh | null = null;
  private moundBatch: Mesh | null = null;
  // 船厂独立实例（支持每座港口独立的受击闪白与摧毁压暗）
  private readonly shipyardEntries = new Map<string, ShipyardInstance>();
  // 船厂长期动画部件（龙门吊臂左右晃动 + 阵营旗帜飘动）
  private animatedParts: AnimatedShipyardPart[] = [];
  private animObserver: Observer<Scene> | null = null;

  constructor(options: TerrainRenderOptions) {
    this.scene = options.scene;
    this.style = options.style ?? TROPICAL_STYLE;
    this.renderingGroupId = options.renderingGroupId ?? TERRAIN_RENDERING_GROUP;
    this.z = options.z ?? TERRAIN_Z;
  }

  /** 按数据创建 / 更新 / 移除可视对象 */
  sync(items: readonly TerrainItem[]): void {
    // 释放旧合批
    for (const batch of this.batches.values()) batch.dispose();
    this.batches.clear();
    // 岛屿与礁石静态合批；船厂保留每座独立实例以支持受击闪白与摧毁态
    for (const kind of TERRAIN_KINDS) {
      if (kind === "shipyard") continue;
      const batch = this.buildBatch(kind, items);
      if (batch) this.batches.set(kind, batch);
    }

    this.buildShipyards(items);
    this.buildShoalBatch(items);
    this.buildIslandDecorations(items);
    this.buildAnimatedShipyardParts(items);
  }

  /** 同步港口受击闪白与摧毁状态（停止吊臂、隐藏旗帜、废墟化压暗） */
  syncPorts(ports: readonly TerrainPortState[]): void {
    for (const port of ports) {
      const entry = this.shipyardEntries.get(port.id);
      if (!entry) continue;

      if (entry.alive !== port.alive) {
        entry.alive = port.alive;
        if (!port.alive) this.markPortDestroyed(entry, port.id);
      }

      if (Math.abs(port.hitFlash - entry.lastFlash) > 0.01) {
        entry.lastFlash = port.hitFlash;
        const flash = Math.max(0, Math.min(1, port.hitFlash));
        entry.material.emissiveColor.set(flash * 0.72, flash * 0.62, flash * 0.52);
      }
    }
  }

  /** 释放全部资源 */
  dispose(): void {
    this.disposeAnimatedShipyardParts();
    this.disposeShipyards();
    for (const batch of this.batches.values()) batch.dispose();
    this.batches.clear();
    this.shoalBatch?.dispose();
    this.shoalBatch = null;
    this.shoalMaterial?.dispose();
    this.shoalMaterial = null;
    this.disposeDecorations();
    for (const material of this.materials.values()) material.dispose();
    this.materials.clear();
  }

  private getMaterial(kind: TerrainKind): StandardMaterial {
    const existing = this.materials.get(kind);
    if (existing) return existing;
    const material = FACTORIES[kind].createMaterial(`terrainMaterial_${kind}`, this.scene);
    // 地物材质是静态的：冻结后跳过每帧的 effect/define 检查
    material.freeze();
    this.materials.set(kind, material);
    return material;
  }

  private createMesh(item: TerrainItem): Mesh {
    const spec = getTerrainSpec(item.kind);
    const mesh =
      item.kind === "island"
        ? createIslandMesh(`terrain_${item.id}`, this.scene, spec, item, this.style)
        : FACTORIES[item.kind].createMesh(`terrain_${item.id}`, this.scene, spec, item);
    mesh.material = this.getMaterial(item.kind);
    mesh.renderingGroupId = this.renderingGroupId;
    // TODO: 地物是否参与拾取（点击查看名称 / 耐久）？需要时改 true，并把 id / kind 挂到 metadata
    mesh.isPickable = false;
    return mesh;
  }

  private applyTransform(mesh: Mesh, item: TerrainItem): void {
    const scale = item.scale ?? 1;
    // 网格可能被冻结过（见下），更新前先解冻
    mesh.unfreezeWorldMatrix();
    mesh.position.copyFrom(worldToScene(item.x, item.y, this.z));
    // 绕 Z 轴旋转 = 在海平面内打转（Z 是高度轴）。
    // 注意：rotation 存的是世界角度（Y 向下、顺时针为正），场景坐标 Y 向上，
    // 所以这里必须取反，否则船厂的“靠陆 / 靠海”会整个翻转。
    mesh.rotation.z = -(item.rotation ?? 0);
    mesh.scaling.set(scale, scale, scale);
    // 地物是静态的：冻结世界矩阵，省掉每帧的矩阵计算。
    mesh.freezeWorldMatrix();
  }

  private buildBatch(kind: TerrainKind, items: readonly TerrainItem[]): Mesh | null {
    const meshes: Mesh[] = [];
    for (const item of items) {
      if (item.kind !== kind) continue;
      const mesh = this.createMesh(item);
      this.applyTransform(mesh, item);
      meshes.push(mesh);
    }
    if (meshes.length === 0) return null;
    // 合批：把同类地物的顶点烘入一个 Mesh，绘制次数从 N 降到 1；disposeSource=true 会释放源网格
    const batch = Mesh.MergeMeshes(meshes, true, true);
    if (!batch) throw new Error(`[terrain] 地物网格合并失败: ${kind}`);
    batch.name = `terrainBatch_${kind}`;
    batch.material = this.getMaterial(kind);
    batch.renderingGroupId = this.renderingGroupId;
    batch.isPickable = false;
    // 合批后的网格同样静态：冻结世界矩阵（identity），省掉每帧矩阵计算
    batch.freezeWorldMatrix();
    return batch;
  }

  private getShoalMaterial(): StandardMaterial {
    if (this.shoalMaterial) return this.shoalMaterial;
    const material = new StandardMaterial("terrainMaterial_shoal", this.scene);
    material.diffuseColor = Color3.White();
    material.specularColor = Color3.Black();
    material.emissiveColor = Color3.FromHexString(this.style.palette.shoalEmissiveHex);
    material.disableDepthWrite = true;
    material.backFaceCulling = false;
    material.freeze();
    this.shoalMaterial = material;
    return material;
  }

  private buildShoalBatch(items: readonly TerrainItem[]): void {
    this.shoalBatch?.dispose();
    this.shoalBatch = null;

    const meshes: Mesh[] = [];
    for (const item of items) {
      if (item.kind !== "island" && item.kind !== "reef") continue;
      const spec = getTerrainSpec(item.kind);
      const mesh =
        item.kind === "island"
          ? createIslandShoalMesh(`shoal_${item.id}`, this.scene, spec, item, this.style)
          : createReefShoalMesh(`shoal_${item.id}`, this.scene, spec, item);
      mesh.renderingGroupId = this.renderingGroupId;
      mesh.isPickable = false;
      this.applyTransform(mesh, item);
      meshes.push(mesh);
    }
    if (meshes.length === 0) return;

    const batch = Mesh.MergeMeshes(meshes, true, true);
    if (!batch) throw new Error("[terrain] 浅滩裙边网格合并失败");
    batch.name = "terrainBatch_shoal";
    batch.material = this.getShoalMaterial();
    batch.renderingGroupId = this.renderingGroupId;
    batch.isPickable = false;
    batch.hasVertexAlpha = true;
    batch.freezeWorldMatrix();
    this.shoalBatch = batch;
  }

  private disposeDecorations(): void {
    for (const m of [this.treeForest, this.bushForest, this.rockBatch, this.moundBatch]) {
      m?.material?.dispose();
      m?.dispose();
    }
    this.treeForest = null;
    this.bushForest = null;
    this.rockBatch = null;
    this.moundBatch = null;
  }

  private buildIslandDecorations(items: readonly TerrainItem[]): void {
    this.disposeDecorations();

    const shipyards = items.filter((it) => it.kind === "shipyard");
    const treeInstances: PropInstance[] = [];
    const bushInstances: PropInstance[] = [];
    const rockInstances: PropInstance[] = [];
    const moundInstances: PropInstance[] = [];

    for (const item of items) {
      if (item.kind !== "island") continue;
      const spec = getTerrainSpec(item.kind);
      const base = worldToScene(item.x, item.y, 0);
      const scale = item.scale ?? 1;
      const seed = item.seed ?? 0;
      const rot = item.rotation ?? 0;
      const cosR = Math.cos(rot);
      const sinR = Math.sin(rot);

      const surfaceZAt = (wx: number, wy: number): number => {
        const lx = (cosR * wx + sinR * wy) / scale;
        const ly = -(-sinR * wx + cosR * wy) / scale;
        return islandSurfaceZ(lx, ly, spec, seed, this.style) * scale;
      };

      const { trees, bushes } = placeIslandFoliage(item, spec.radius, shipyards, this.style);
      for (const t of trees) {
        treeInstances.push({
          x: base.x + t.x,
          y: base.y - t.y,
          z: base.z + surfaceZAt(t.x, t.y),
          scaleX: t.scale,
          scaleY: t.scale,
          scaleZ: t.scale,
          angle: t.angle,
        });
      }
      for (const b of bushes) {
        bushInstances.push({
          x: base.x + b.x,
          y: base.y - b.y,
          z: base.z + surfaceZAt(b.x, b.y) + 0.4,
          scaleX: b.scale,
          scaleY: b.scale,
          scaleZ: b.scale,
          angle: b.angle,
        });
      }

      const { rocks, mounds } = placeIslandProps(item, spec.radius, shipyards, this.style);
      for (const rk of rocks) {
        rockInstances.push({
          x: base.x + rk.x,
          y: base.y - rk.y,
          z: base.z + surfaceZAt(rk.x, rk.y) + rk.sink,
          scaleX: rk.scaleX,
          scaleY: rk.scaleY,
          scaleZ: rk.scaleZ,
          angle: rk.angle,
        });
      }
      for (const md of mounds) {
        moundInstances.push({
          x: base.x + md.x,
          y: base.y - md.y,
          z: base.z + surfaceZAt(md.x, md.y) + md.sink,
          scaleX: md.scaleX,
          scaleY: md.scaleY,
          scaleZ: md.scaleZ,
          angle: md.angle,
        });
      }
    }

    this.treeForest = createTreeForest("islandTrees", this.scene, this.renderingGroupId, treeInstances, this.style);
    this.bushForest = createBushForest("islandBushes", this.scene, this.renderingGroupId, bushInstances, this.style);
    if (rockInstances.length > 0) {
      this.rockBatch = createThinInstanceBatch(
        "islandRocks",
        this.scene,
        createRockPrototype("islandRocks_proto", this.scene, this.style),
        this.renderingGroupId,
        rockInstances,
      );
    }
    if (moundInstances.length > 0) {
      this.moundBatch = createThinInstanceBatch(
        "islandMounds",
        this.scene,
        createSoilMoundPrototype("islandMounds_proto", this.scene, this.style),
        this.renderingGroupId,
        moundInstances,
      );
    }
  }

  private disposeAnimatedShipyardParts(): void {
    if (this.animObserver) {
      this.scene.onBeforeRenderObservable.remove(this.animObserver);
      this.animObserver = null;
    }
    for (const part of this.animatedParts) part.mesh.dispose();
    this.animatedParts.length = 0;
  }

  private buildAnimatedShipyardParts(items: readonly TerrainItem[]): void {
    this.disposeAnimatedShipyardParts();
    const shipyardMaterials = new Map<string, StandardMaterial>();
    for (const [id, entry] of this.shipyardEntries) {
      shipyardMaterials.set(id, entry.material);
    }
    this.animatedParts = createAnimatedShipyardParts(
      this.scene,
      items,
      shipyardMaterials,
      this.getMaterial("shipyard"),
      this.renderingGroupId,
      this.z,
    );
    if (this.animatedParts.length > 0) {
      this.animObserver = this.scene.onBeforeRenderObservable.add(() => {
        const t = performance.now() * 0.001;
        for (const part of this.animatedParts) {
          if (!part.active) continue;
          part.mesh.rotation.z = part.baseRot + Math.sin(t * part.speed + part.phase) * part.amp;
        }
      });
    }
  }

  private disposeShipyards(): void {
    for (const entry of this.shipyardEntries.values()) {
      entry.mesh.dispose();
      entry.material.dispose();
    }
    this.shipyardEntries.clear();
  }

  private buildShipyards(items: readonly TerrainItem[]): void {
    this.disposeShipyards();
    const spec = getTerrainSpec("shipyard");
    for (const item of items) {
      if (item.kind !== "shipyard") continue;
      const mat = createShipyardMaterial(`shipyardMat_${item.id}`, this.scene);
      const mesh = createShipyardMesh(`terrain_${item.id}`, this.scene, spec, item);
      mesh.material = mat;
      mesh.renderingGroupId = this.renderingGroupId;
      mesh.isPickable = false;
      this.applyTransform(mesh, item);
      this.shipyardEntries.set(item.id, { id: item.id, mesh, material: mat, alive: true, lastFlash: 0 });
    }
  }

  private markPortDestroyed(entry: ShipyardInstance, portId: string): void {
    entry.material.diffuseColor.set(0.32, 0.34, 0.36);
    for (const part of this.animatedParts) {
      if (part.id !== portId) continue;
      part.active = false;
      if (part.kind === "flag") part.mesh.setEnabled(false);
    }
  }
}
