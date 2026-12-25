// 地物渲染：把 TerrainItem 列表同步成 Babylon 网格。
// 地物是静态的，正常只在初始化时 sync 一次；保留 sync 是为了以后支持「战斗中被击毁 / 动态生成」。
// 同一类型的地物被静态合批为一个 Mesh（顶点已烘入世界变换），把 N 个地物的 N 次绘制降为每类 1 次。
import { type Material, Mesh, type Observer, type Scene, type StandardMaterial } from "@babylonjs/core";
import { worldToScene } from "../babylon";
import type { OceanKind } from "../expanse";
import { createIslandMaterial, createIslandMesh, createIslandShoalMesh, sampleIslandSurface } from "./island";
import { createIslandShaderMaterial } from "./island-shader";
import { createTerrainPropShaderMaterial } from "./prop-shader";
import { createReefMaterial, createReefMesh, createReefShoalMesh } from "./reef";
import { createReefWaveShaderMaterial, type ReefWaveMaterialHandle } from "./reef-shader";
import { createTerrainShoreMaterial, type TerrainShoreMaterialHandle } from "./shore-shader";
import { createShipyardCraneMesh, createShipyardFlagMesh, createShipyardMaterial, createShipyardMesh } from "./shipyard";
import {
  createAccentForest,
  createBushForest,
  createCanopyForest,
  createGrassForest,
  createSecondaryTreeForest,
  createStuntedTreeForest,
  createTerrainShadowBatch,
  createTreeForest,
  createWildflowerForest,
  placeIslandFoliage,
  type LocalFoliagePlacement,
  type ShadowInstance,
} from "./foliage";
import {
  buildIslandZoneProfile,
  createBoulderPrototype,
  createCragPrototype,
  createRubblePrototype,
  createSlabPrototype,
  createThinInstanceBatch,
  placeIslandProps,
  type LocalPropPlacement,
  type PropInstance,
} from "./props";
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
  private readonly materials = new Map<TerrainKind, Material>();
  // 静态合批后的网格：每类地物一个 Mesh
  private readonly batches = new Map<TerrainKind, Mesh>();
  // 水下 3D 岩架与拍岸碎浪：所有岛屿与礁石共享同一份水下折射着色器合批（1 次绘制）
  private shoalBatch: Mesh | null = null;
  private shoalMaterial: TerrainShoreMaterialHandle | null = null;
  // 礁石实时海浪交互着色器句柄（每帧同步海面 uTime 与海域波幅，与海浪严格同相）
  private reefWaveMaterial: ReefWaveMaterialHandle | null = null;
  // 岛屿 3D 装饰：多树种林冠/乔木/灌木/野草/花丛/点缀、多地质原型岩石与贴坡落影（共用植被/岩石 2 份同源着色器）
  private decorationBatches: Mesh[] = [];
  private sharedFoliageMaterial: Material | null = null;
  private sharedRockMaterial: Material | null = null;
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

  /** 同步海面时间与海域类型，使礁石实时淹没/露出与拍礁白沫和海浪波峰严格同相 */
  syncOcean(time: number, kind: OceanKind): void {
    this.reefWaveMaterial?.syncOcean(time, kind);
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
    this.reefWaveMaterial?.dispose();
    this.reefWaveMaterial = null;
    this.disposeDecorations();
    for (const material of this.materials.values()) material.dispose();
    this.materials.clear();
  }

  private getMaterial(kind: TerrainKind): Material {
    const existing = this.materials.get(kind);
    if (existing) return existing;
    if (kind === "island") {
      const shaderMat = createIslandShaderMaterial(`terrainMaterial_${kind}`, this.scene, this.style);
      this.materials.set(kind, shaderMat);
      return shaderMat;
    }
    if (kind === "reef") {
      const handle = createReefWaveShaderMaterial(`terrainMaterial_${kind}`, this.scene, this.style);
      this.reefWaveMaterial = handle;
      this.materials.set(kind, handle.material);
      return handle.material;
    }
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
        : item.kind === "reef"
          ? createReefMesh(`terrain_${item.id}`, this.scene, spec, item, this.style)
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
    if (kind === "reef") batch.alphaIndex = 2;
    batch.isPickable = false;
    // 合批后的网格同样静态：冻结世界矩阵（identity），省掉每帧矩阵计算
    batch.freezeWorldMatrix();
    return batch;
  }

  private getShoalMaterial(): TerrainShoreMaterialHandle {
    if (this.shoalMaterial) return this.shoalMaterial;
    this.shoalMaterial = createTerrainShoreMaterial(this.scene, this.style);
    return this.shoalMaterial;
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
          : createReefShoalMesh(`shoal_${item.id}`, this.scene, spec, item, this.style);
      mesh.renderingGroupId = this.renderingGroupId;
      mesh.isPickable = false;
      this.applyTransform(mesh, item);
      meshes.push(mesh);
    }
    if (meshes.length === 0) return;

    const batch = Mesh.MergeMeshes(meshes, true, true);
    if (!batch) throw new Error("[terrain] 水下岩架与浅滩网格合并失败");
    batch.name = "terrainBatch_shoal";
    batch.material = this.getShoalMaterial().material;
    batch.renderingGroupId = this.renderingGroupId;
    batch.alphaIndex = 0;
    batch.isPickable = false;
    batch.hasVertexAlpha = true;
    batch.freezeWorldMatrix();
    this.shoalBatch = batch;
  }

  private disposeDecorations(): void {
    for (const m of this.decorationBatches) {
      if (m.material && m.material !== this.sharedFoliageMaterial && m.material !== this.sharedRockMaterial) {
        m.material.dispose();
      }
      m.dispose();
    }
    this.decorationBatches = [];
    this.sharedFoliageMaterial?.dispose();
    this.sharedFoliageMaterial = null;
    this.sharedRockMaterial?.dispose();
    this.sharedRockMaterial = null;
  }

  private buildIslandDecorations(items: readonly TerrainItem[]): void {
    this.disposeDecorations();

    const shipyards = items.filter((it) => it.kind === "shipyard");
    const primaryInstances: PropInstance[] = [];
    const secondaryInstances: PropInstance[] = [];
    const canopyInstances: PropInstance[] = [];
    const stuntedInstances: PropInstance[] = [];
    const bushInstances: PropInstance[] = [];
    const accentInstances: PropInstance[] = [];
    const grassInstances: PropInstance[] = [];
    const flowerInstances: PropInstance[] = [];

    const boulderInstances: PropInstance[] = [];
    const slabInstances: PropInstance[] = [];
    const cragInstances: PropInstance[] = [];
    const rubbleInstances: PropInstance[] = [];
    const shadowInstances: ShadowInstance[] = [];

    // 太阳光投射落影的水平偏移单位方向（场景空间向屏幕左下投影）
    const shadowDirX = -0.57;
    const shadowDirY = -0.82;
    const sunShadowAngle = Math.atan2(shadowDirY, shadowDirX);

    for (const item of items) {
      if (item.kind !== "island") continue;
      const spec = getTerrainSpec(item.kind);
      const base = worldToScene(item.x, item.y, 0);
      const surfaceAt = (wx: number, wy: number) => sampleIslandSurface(item, wx, wy, spec, this.style);
      const zoneProfile = buildIslandZoneProfile(item, spec.radius, shipyards);

      const pushDropShadow = (wx: number, wy: number, shOffset: number, radiusX: number, radiusY: number) => {
        const sx = wx + shadowDirX * shOffset;
        const sy = wy - shadowDirY * shOffset;
        const surf = surfaceAt(sx, sy);
        shadowInstances.push({
          x: base.x + sx,
          y: base.y - sy,
          z: base.z + surf.z - 0.28 - surf.slope * 0.65,
          radiusX: radiusX * 1.18,
          radiusY: radiusY * 0.96,
          nx: surf.nx,
          ny: surf.ny,
          nz: surf.nz,
          sunAngle: sunShadowAngle,
        });
      };

      const pushFoliageList = (
        src: readonly LocalFoliagePlacement[],
        dst: PropInstance[],
        baseSink: number,
        alignWeight: number,
        shadowOffset = 0,
        shadowRadius = 0,
      ) => {
        for (const f of src) {
          const surf = surfaceAt(f.x, f.y);
          const avgS = (f.scaleX + f.scaleY) * 0.5;
          // 坡面越陡树根微深埋，杜绝斜坡下侧露根悬空
          const slopeSink = surf.slope * (alignWeight < 0.4 ? 3.8 : 1.4) * avgS;
          dst.push({
            x: base.x + f.x,
            y: base.y - f.y,
            z: base.z + surf.z + baseSink + slopeSink,
            scaleX: f.scaleX,
            scaleY: f.scaleY,
            scaleZ: f.scaleZ,
            angle: f.angle,
            tiltX: f.tiltX,
            tiltY: f.tiltY,
            normX: surf.nx,
            normY: surf.ny,
            normZ: surf.nz,
            alignWeight,
            colorR: f.colorR,
            colorG: f.colorG,
            colorB: f.colorB,
          });
          if (shadowRadius > 0) {
            pushDropShadow(f.x, f.y, shadowOffset * f.scaleZ, shadowRadius * avgS, shadowRadius * avgS);
          }
        }
      };

      const pushRockList = (src: readonly LocalPropPlacement[], dst: PropInstance[], alignWeight: number, shadowMul = 0) => {
        for (const rk of src) {
          const surf = surfaceAt(rk.x, rk.y);
          dst.push({
            x: base.x + rk.x,
            y: base.y - rk.y,
            z: base.z + surf.z + rk.sink,
            scaleX: rk.scaleX,
            scaleY: rk.scaleY,
            scaleZ: rk.scaleZ,
            angle: rk.angle,
            tiltX: rk.tiltX,
            tiltY: rk.tiltY,
            normX: surf.nx,
            normY: surf.ny,
            normZ: surf.nz,
            alignWeight,
            colorR: rk.colorR,
            colorG: rk.colorG,
            colorB: rk.colorB,
          });
          if (shadowMul > 0 && rk.scaleX >= 0.72) {
            pushDropShadow(rk.x, rk.y, 3.0 * rk.scaleZ, shadowMul * rk.scaleX, shadowMul * 0.92 * rk.scaleY);
          }
        }
      };

      // 先放岩石，再把内陆露头岩锚点传给植被，形成“石旁有草有灌、陡崖无大树”的生态共生
      const rocks = placeIslandProps(item, spec.radius, shipyards, this.style, zoneProfile, surfaceAt);
      pushRockList(rocks.boulders, boulderInstances, 0.62, 8.2);
      pushRockList(rocks.slabs, slabInstances, 0.88, 9.0);
      pushRockList(rocks.crags, cragInstances, 0.48, 8.5);
      pushRockList(rocks.rubbles, rubbleInstances, 0.94);

      const rockAnchors = [...rocks.slabs, ...rocks.crags, ...rocks.boulders];
      const foliage = placeIslandFoliage(item, spec.radius, shipyards, this.style, zoneProfile, surfaceAt, rockAnchors);
      pushFoliageList(foliage.primary, primaryInstances, 0.35, 0.18, 9.0, 11.0);
      pushFoliageList(foliage.secondary, secondaryInstances, 0.35, 0.18, 8.4, 11.8);
      pushFoliageList(foliage.canopies, canopyInstances, 0.4, 0.16, 7.6, 15.0);
      pushFoliageList(foliage.stunted, stuntedInstances, 0.35, 0.32, 4.8, 7.8);
      pushFoliageList(foliage.bushes, bushInstances, 0.45, 0.85);
      pushFoliageList(foliage.accents, accentInstances, 0.28, 0.9);
      pushFoliageList(foliage.grass, grassInstances, 0.18, 0.88);
      pushFoliageList(foliage.flowers, flowerInstances, 0.25, 0.92);
    }

    const foliageMat = createTerrainPropShaderMaterial("islandFoliageShader", this.scene, this.style, false);
    const rockMat = createTerrainPropShaderMaterial("islandRockShader", this.scene, this.style, true);
    this.sharedFoliageMaterial = foliageMat;
    this.sharedRockMaterial = rockMat;

    const pushBatch = (mesh: Mesh | null) => {
      if (mesh) this.decorationBatches.push(mesh);
    };

    pushBatch(createTreeForest("islandTreesPrimary", this.scene, this.renderingGroupId, primaryInstances, this.style, foliageMat));
    pushBatch(createSecondaryTreeForest("islandTreesSecondary", this.scene, this.renderingGroupId, secondaryInstances, this.style, foliageMat));
    pushBatch(createCanopyForest("islandCanopies", this.scene, this.renderingGroupId, canopyInstances, this.style, foliageMat));
    pushBatch(createStuntedTreeForest("islandTreesStunted", this.scene, this.renderingGroupId, stuntedInstances, this.style, foliageMat));
    pushBatch(createBushForest("islandBushes", this.scene, this.renderingGroupId, bushInstances, this.style, foliageMat));
    pushBatch(createAccentForest("islandAccents", this.scene, this.renderingGroupId, accentInstances, this.style, foliageMat));
    pushBatch(createGrassForest("islandGrass", this.scene, this.renderingGroupId, grassInstances, this.style, foliageMat));
    pushBatch(createWildflowerForest("islandFlowers", this.scene, this.renderingGroupId, flowerInstances, this.style, foliageMat));

    const rockGroups: readonly [string, readonly PropInstance[], (n: string, s: Scene, st: TerrainStyle) => Mesh][] = [
      ["islandRocksBoulder", boulderInstances, createBoulderPrototype],
      ["islandRocksSlab", slabInstances, createSlabPrototype],
      ["islandRocksCrag", cragInstances, createCragPrototype],
      ["islandRocksRubble", rubbleInstances, createRubblePrototype],
    ];
    for (const [batchName, list, createProto] of rockGroups) {
      if (list.length === 0) continue;
      pushBatch(
        createThinInstanceBatch(
          batchName,
          this.scene,
          createProto(`${batchName}_proto`, this.scene, this.style),
          this.renderingGroupId,
          list,
          true,
          rockMat,
        ),
      );
    }
    pushBatch(createTerrainShadowBatch("islandShadows", this.scene, this.renderingGroupId, shadowInstances));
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
      this.getMaterial("shipyard") as StandardMaterial,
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
