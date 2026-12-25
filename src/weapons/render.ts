// 武器渲染：弹药合批、弹道预览与尾迹
// 主场景和 playground 调试页共用同一套渲染实现。
import {
  Color3,
  DynamicTexture,
  LinesMesh,
  Matrix,
  MeshBuilder,
  Quaternion,
  Vector3,
  VertexBuffer,
  VertexData,
  type Mesh,
  type Scene,
  type StandardMaterial,
} from "@babylonjs/core";
import { createCannonShellMaterial, createCannonShellMesh } from "./cannon";
import { getWeaponSpec, type WeaponId } from "./spec";
import { createSpriteMaterial } from "./texture";
import { createTorpedoTexture, createTorpedoWakeTexture } from "./torpedo";
import { sampleArcZ, sampleCurvePoints } from "./trajectory";
import type { Projectile, WeaponKind } from "./types";

interface PooledLine {
  mesh: LinesMesh;
  positions: Float32Array;
}

// 弹道预览的采样段数
const PATH_SAMPLES = 24;
// 尾迹保留的点数
const TRAIL_POINTS = 12;
// 每种武器至少预留的 thin instance 数量
const INITIAL_INSTANCE_CAPACITY = 64;
// 鱼雷水面尾迹最大长度（世界单位）：很长、很淡的泡沫航迹
const TORPEDO_WAKE_MAX_LENGTH = 460;
// 鱼雷水面尾迹贴图宽度（世界单位，贴图内已做高斯收边）
const TORPEDO_WAKE_WIDTH = 16;
// 尾迹前端相对鱼雷中心的后移比例（贴紧雷尾）
const TORPEDO_WAKE_TAIL_OFFSET_RATIO = 0.42;
// 鱼雷命中或撞岸消失后，残留尾迹从尾部向前端缩短消散的总时长（按最大长度计，秒）
const TORPEDO_WAKE_DISSIPATE_TIME = 2.2;
const TORPEDO_WAKE_SHRINK_SPEED = TORPEDO_WAKE_MAX_LENGTH / TORPEDO_WAKE_DISSIPATE_TIME;
// 主炮炮弹高速曳光拖尾基准尺寸（世界单位）
const CANNON_TRACER_MAX_LENGTH = 54;
const CANNON_TRACER_WIDTH = 5.5;

/** 武器渲染参数 */
export interface WeaponRenderOptions {
  /** Babylon 场景 */
  scene: Scene;
  /** 战场宽度（世界坐标） */
  worldWidth: number;
  /** 战场高度（世界坐标） */
  worldHeight: number;
  /** 渲染分组 */
  renderingGroupId?: number;
  /** 主炮炮弹渲染分组（可与舰船/岛屿同组以启用 3D 遮挡，默认同 renderingGroupId） */
  cannonRenderingGroupId?: number;
  /** 是否绘制曲射弹道预览 */
  showPaths?: boolean;
  /** 是否绘制尾迹 */
  showTrails?: boolean;
}

/** 武器渲染句柄 */
export interface WeaponRender {
  /** 同步所有弹药的可视状态 */
  sync(projectiles: Projectile[], dt?: number): void;
  /** 开关弹道预览 */
  setShowPaths(visible: boolean): void;
  /** 开关尾迹 */
  setShowTrails(visible: boolean): void;
  /** 清空残留的淡出尾迹（重开对局或清空战场时调用） */
  clear(): void;
  /** 释放资源 */
  dispose(): void;
}

/** 渲染器内部使用的场景上下文 */
interface RenderContext {
  scene: Scene;
  worldWidth: number;
  worldHeight: number;
  renderingGroupId: number;
  cannonRenderingGroupId: number;
  /** 弹药所在层：比粒子更靠上，避免烟雾盖住弹体 */
  alphaIndex: number;
}

/** 一种武器的 thin instance 批次：一个 Mesh + 矩阵缓冲 + 逐实例颜色（用于淡出） */
interface ThinBatch {
  mesh: Mesh;
  buffer: Float32Array;
  /** 逐实例 RGBA：未命中淡出时同时压暗颜色和透明度 */
  colorBuffer: Float32Array;
  capacity: number;
}

/** 鱼雷尾迹快照：记录前端位置与方向，消失时从尾部向前端逐步缩短至 0 */
interface TorpedoWakeSnapshot {
  headX: number;
  headY: number;
  ux: number;
  uy: number;
  length: number;
  angle: number;
  alpha: number;
}

interface TorpedoWakeLayer {
  sync(projectiles: Projectile[], dt: number): void;
  clear(): void;
  dispose(): void;
}

interface CannonTracerLayer {
  sync(projectiles: Projectile[]): void;
  clear(): void;
  dispose(): void;
}

function resizeThinBatch(batch: ThinBatch, needed: number): void {
  if (needed <= batch.capacity) return;
  const capacity = Math.max(needed, batch.capacity * 2);
  const buffer = new Float32Array(capacity * 16);
  batch.mesh.thinInstanceSetBuffer("matrix", buffer, 16, false);
  const colorBuffer = new Float32Array(capacity * 4);
  colorBuffer.fill(1);
  batch.mesh.thinInstanceSetBuffer("instanceColor", colorBuffer, 4, false);
  batch.buffer = buffer;
  batch.colorBuffer = colorBuffer;
  batch.capacity = capacity;
}

/** 生成主炮曳光弹拖尾贴图（前端暖金高光 -> 中段琥珀橙 -> 尾端淡烟消散） */
function createCannonTracerTexture(scene: Scene): DynamicTexture {
  const texture = new DynamicTexture("cannonTracerTex", { width: 64, height: 16 }, scene, true);
  const ctx = texture.getContext();
  ctx.clearRect(0, 0, 64, 16);

  // 水平梯度：左侧尾端透明淡烟 -> 右侧弹尾亮金橙
  const grad = ctx.createLinearGradient(0, 8, 64, 8);
  grad.addColorStop(0, "rgba(220, 210, 195, 0)");
  grad.addColorStop(0.35, "rgba(245, 175, 85, 0.22)");
  grad.addColorStop(0.76, "rgba(255, 206, 108, 0.65)");
  grad.addColorStop(1, "rgba(255, 248, 210, 0.92)");

  // 细长楔形核心：贴近弹尾略宽、向后收细
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(64, 5.2);
  ctx.lineTo(0, 7.6);
  ctx.lineTo(0, 8.4);
  ctx.lineTo(64, 10.8);
  ctx.closePath();
  ctx.fill();

  // 柔和外晕
  const glow = ctx.createLinearGradient(0, 8, 64, 8);
  glow.addColorStop(0, "rgba(255, 160, 60, 0)");
  glow.addColorStop(0.65, "rgba(255, 185, 80, 0.16)");
  glow.addColorStop(1, "rgba(255, 232, 150, 0.35)");
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.moveTo(64, 2.2);
  ctx.lineTo(8, 7.2);
  ctx.lineTo(8, 8.8);
  ctx.lineTo(64, 13.8);
  ctx.closePath();
  ctx.fill();

  texture.hasAlpha = true;
  texture.update();
  return texture;
}

/** 主炮炮弹高速曳光拖尾层（单批次 ThinInstance 合批） */
function createCannonTracerLayer(context: RenderContext): CannonTracerLayer {
  const texture = createCannonTracerTexture(context.scene);
  const material = createSpriteMaterial("cannonTracerMaterial", texture, context.scene);
  const mesh = MeshBuilder.CreatePlane("cannonTracerBatch", { width: 1, height: 1 }, context.scene);
  mesh.material = material;
  mesh.renderingGroupId = context.cannonRenderingGroupId;
  mesh.alphaIndex = context.alphaIndex;
  mesh.isPickable = false;
  mesh.alwaysSelectAsActiveMesh = true;

  const buffer = new Float32Array(INITIAL_INSTANCE_CAPACITY * 16);
  mesh.thinInstanceSetBuffer("matrix", buffer, 16, false);
  const colorBuffer = new Float32Array(INITIAL_INSTANCE_CAPACITY * 4);
  colorBuffer.fill(1);
  mesh.thinInstanceSetBuffer("instanceColor", colorBuffer, 4, false);
  mesh.thinInstanceCount = 0;
  mesh.isVisible = false;

  const batch: ThinBatch = { mesh, buffer, colorBuffer, capacity: INITIAL_INSTANCE_CAPACITY };
  const tmpPos = new Vector3();
  const tmpScale = new Vector3();
  const tmpYaw = new Quaternion();
  const tmpPitch = new Quaternion();
  const tmpRot = new Quaternion();
  const tmpMat = new Matrix();

  function sync(projectiles: Projectile[]): void {
    let count = 0;
    for (const p of projectiles) {
      if (p.kind === "cannon") count += 1;
    }
    if (count === 0) {
      batch.mesh.thinInstanceCount = 0;
      batch.mesh.isVisible = false;
      return;
    }

    resizeThinBatch(batch, count);
    let idx = 0;
    const halfW = context.worldWidth / 2;
    const halfH = context.worldHeight / 2;
    for (const p of projectiles) {
      if (p.kind !== "cannon") continue;
      const horizSpeed = Math.hypot(p.vx, p.vy);
      const totalSpeed = Math.hypot(horizSpeed, p.vz);
      if (totalSpeed <= 1e-4) continue;

      const traveled = Math.hypot(p.x - p.arc.curve.x0, p.y - p.arc.curve.y0);
      const caliberScale = Math.max(0.85, Math.min(1.35, 0.78 + p.dmg * 0.022));
      const length = Math.min(CANNON_TRACER_MAX_LENGTH * caliberScale, Math.max(8, traveled * 0.85));
      const fade = p.fade ?? 1;
      const effLen = length * fade;

      const ux = p.vx / totalSpeed;
      const uy = p.vy / totalSpeed;
      const uz = p.vz / totalSpeed;
      const tailOffset = effLen * 0.5 + 4;
      tmpPos.set(p.x - ux * tailOffset - halfW, halfH - (p.y - uy * tailOffset), p.z - uz * tailOffset);
      tmpScale.set(effLen, CANNON_TRACER_WIDTH * caliberScale, 1);

      const yaw = -Math.atan2(p.vy, p.vx);
      const pitch = horizSpeed > 1e-4 ? Math.atan2(-p.vz, horizSpeed) : 0;
      Quaternion.RotationYawPitchRollToRef(0, 0, yaw, tmpYaw);
      Quaternion.RotationYawPitchRollToRef(pitch, 0, 0, tmpPitch);
      tmpYaw.multiplyToRef(tmpPitch, tmpRot);
      Matrix.ComposeToRef(tmpScale, tmpRot, tmpPos, tmpMat);
      tmpMat.copyToArray(batch.buffer, idx * 16);

      const cOff = idx * 4;
      batch.colorBuffer[cOff] = 1;
      batch.colorBuffer[cOff + 1] = 1;
      batch.colorBuffer[cOff + 2] = 1;
      batch.colorBuffer[cOff + 3] = 0.88 * fade;
      idx += 1;
    }

    batch.mesh.thinInstanceCount = idx;
    batch.mesh.isVisible = idx > 0;
    if (idx > 0) {
      batch.mesh.thinInstanceBufferUpdated("matrix");
      batch.mesh.thinInstanceBufferUpdated("instanceColor");
    }
  }

  function clear(): void {
    batch.mesh.thinInstanceCount = 0;
    batch.mesh.isVisible = false;
  }

  function dispose(): void {
    clear();
    mesh.dispose();
    material.dispose();
    texture.dispose();
  }

  return { sync, clear, dispose };
}

/**
 * 鱼雷专属水面尾迹层（ThinInstance 单批次合批）：
 * 紧跟每发鱼雷拉出一条很长很淡的白色泡沫航迹；命中或撞岸后留在原位缓慢消散。
 */
function createTorpedoWakeLayer(context: RenderContext): TorpedoWakeLayer {
  const texture = createTorpedoWakeTexture(context.scene);
  const material = createSpriteMaterial("torpedoWakeMaterial", texture, context.scene);
  const mesh = MeshBuilder.CreatePlane("torpedoWakeBatch", { width: 1, height: 1 }, context.scene);
  mesh.material = material;
  // 与船尾迹同层：与舰船/鱼雷同组（RG_SHIP），alphaIndex=0 排在鱼雷弹体（alphaIndex=1）之下，
  // 同时接受 3D 舰体与岛屿的深度遮挡，不遮挡舰船
  mesh.renderingGroupId = context.renderingGroupId;
  mesh.alphaIndex = 0;
  mesh.isPickable = false;
  mesh.alwaysSelectAsActiveMesh = true;

  const buffer = new Float32Array(INITIAL_INSTANCE_CAPACITY * 16);
  mesh.thinInstanceSetBuffer("matrix", buffer, 16, false);
  const colorBuffer = new Float32Array(INITIAL_INSTANCE_CAPACITY * 4);
  colorBuffer.fill(1);
  mesh.thinInstanceSetBuffer("instanceColor", colorBuffer, 4, false);
  mesh.thinInstanceCount = 0;
  mesh.isVisible = false;

  const batch: ThinBatch = { mesh, buffer, colorBuffer, capacity: INITIAL_INSTANCE_CAPACITY };
  const activeWakes = new Map<Projectile, TorpedoWakeSnapshot>();
  const fadingWakes: TorpedoWakeSnapshot[] = [];

  const tmpPosition = new Vector3();
  const tmpScale = new Vector3();
  const tmpRotation = new Quaternion();
  const tmpMatrix = new Matrix();

  function writeWake(index: number, wake: TorpedoWakeSnapshot): void {
    const cx = wake.headX - wake.ux * (wake.length * 0.5);
    const cy = wake.headY - wake.uy * (wake.length * 0.5);
    tmpPosition.set(cx - context.worldWidth / 2, context.worldHeight / 2 - cy, 0);
    tmpScale.set(wake.length, TORPEDO_WAKE_WIDTH, 1);
    Quaternion.RotationYawPitchRollToRef(0, 0, wake.angle, tmpRotation);
    Matrix.ComposeToRef(tmpScale, tmpRotation, tmpPosition, tmpMatrix);
    tmpMatrix.copyToArray(batch.buffer, index * 16);

    // 长度缩到最后极短一段时同步压低透明度，避免最后几像素突然跳没
    const endFade = Math.min(1, wake.length / 28);
    const alpha = Math.max(0, Math.min(1, wake.alpha * endFade));
    const offset = index * 4;
    batch.colorBuffer[offset] = 1;
    batch.colorBuffer[offset + 1] = 1;
    batch.colorBuffer[offset + 2] = 1;
    batch.colorBuffer[offset + 3] = alpha;
  }

  function sync(projectiles: Projectile[], dt: number): void {
    const seen = new Set<Projectile>();
    const liveWakes: TorpedoWakeSnapshot[] = [];

    for (const projectile of projectiles) {
      if (projectile.kind !== "torpedo") continue;
      seen.add(projectile);

      const speed = Math.hypot(projectile.vx, projectile.vy);
      if (speed <= 1e-4) continue;
      const traveled = Math.hypot(projectile.x - projectile.arc.curve.x0, projectile.y - projectile.arc.curve.y0);
      const fade = projectile.fade ?? 1;
      // 射程耗尽淡出时，尾迹长度随 fade 从尾部向雷尾缩短，而不是整条一起淡没
      const length = Math.min(TORPEDO_WAKE_MAX_LENGTH, traveled) * fade;
      if (length <= 1) continue;

      const ux = projectile.vx / speed;
      const uy = projectile.vy / speed;
      const tailOffset = getWeaponSpec(projectile.type).spriteWidth * TORPEDO_WAKE_TAIL_OFFSET_RATIO;
      const snapshot: TorpedoWakeSnapshot = {
        headX: projectile.x - ux * tailOffset,
        headY: projectile.y - uy * tailOffset,
        ux,
        uy,
        length,
        angle: -Math.atan2(projectile.vy, projectile.vx),
        alpha: Math.min(1, fade * 1.5),
      };
      activeWakes.set(projectile, snapshot);
      liveWakes.push(snapshot);
    }

    // 本帧刚消失的鱼雷（命中目标 / 撞岸）：把最后一条尾迹转入原地从后往前缩短消散
    for (const [projectile, snapshot] of activeWakes) {
      if (seen.has(projectile)) continue;
      activeWakes.delete(projectile);
      if (snapshot.alpha > 0.02 && snapshot.length > 2) fadingWakes.push(snapshot);
    }

    const shrinkStep = dt > 0 ? TORPEDO_WAKE_SHRINK_SPEED * dt : 0;
    let writeIdx = 0;
    for (const wake of fadingWakes) {
      wake.length -= shrinkStep;
      if (wake.length > 1) {
        fadingWakes[writeIdx] = wake;
        writeIdx++;
      }
    }
    fadingWakes.length = writeIdx;

    const total = liveWakes.length + fadingWakes.length;
    if (total === 0) {
      batch.mesh.thinInstanceCount = 0;
      batch.mesh.isVisible = false;
      return;
    }

    resizeThinBatch(batch, total);
    let idx = 0;
    for (const wake of liveWakes) {
      writeWake(idx, wake);
      idx++;
    }
    for (const wake of fadingWakes) {
      writeWake(idx, wake);
      idx++;
    }
    batch.mesh.thinInstanceCount = total;
    batch.mesh.isVisible = true;
    batch.mesh.thinInstanceBufferUpdated("matrix");
    batch.mesh.thinInstanceBufferUpdated("instanceColor");
  }

  function clear(): void {
    activeWakes.clear();
    fadingWakes.length = 0;
    batch.mesh.thinInstanceCount = 0;
    batch.mesh.isVisible = false;
  }

  function dispose(): void {
    clear();
    mesh.dispose();
    material.dispose();
    texture.dispose();
  }

  return { sync, clear, dispose };
}

function createPooledLine(name: string, pointCount: number, colorHex: string, context: RenderContext): PooledLine {
  const positions = new Float32Array(pointCount * 3);
  const indices: number[] = [];
  for (let i = 0; i < pointCount - 1; i++) indices.push(i, i + 1);
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;

  const mesh = new LinesMesh(name, context.scene);
  data.applyToMesh(mesh, true);
  mesh.color = Color3.FromHexString(colorHex);
  mesh.isPickable = false;
  mesh.alwaysSelectAsActiveMesh = true;
  mesh.renderingGroupId = context.renderingGroupId;
  return { mesh, positions };
}

// 同步弹道预览线（整条贝塞尔曲线），复用顶点缓冲避免每帧分配 Vector3[]
function syncPath(context: RenderContext, pool: PooledLine[], projectile: Projectile, index: number): number {
  let entry = pool[index];
  if (!entry) {
    entry = createPooledLine(`weaponPath_${index}`, PATH_SAMPLES + 1, "#7cc4ff", context);
    pool[index] = entry;
  }

  const points = sampleCurvePoints(projectile.arc.curve, PATH_SAMPLES);
  const { positions, mesh } = entry;
  const halfW = context.worldWidth / 2;
  const halfH = context.worldHeight / 2;
  for (let i = 0; i <= PATH_SAMPLES; i++) {
    const point = points[i];
    const offset = i * 3;
    positions[offset] = point.x - halfW;
    positions[offset + 1] = halfH - point.y;
    positions[offset + 2] = sampleArcZ(projectile.arc.zStart, projectile.arc.arcHeight, i / PATH_SAMPLES);
  }
  mesh.updateVerticesData(VertexBuffer.PositionKind, positions);
  mesh.setEnabled(true);
  mesh.renderingGroupId = projectile.kind === "cannon" ? context.cannonRenderingGroupId : context.renderingGroupId;
  // 未命中的鱼雷进入淡出时，弹道预览也一起变淡
  mesh.alpha = 0.4 * (projectile.fade ?? 1);
  return index + 1;
}

// 尾迹线：点数必须恒定，复用顶点缓冲原地更新
function syncTrail(context: RenderContext, pool: PooledLine[], projectile: Projectile, index: number): number {
  let entry = pool[index];
  if (!entry) {
    entry = createPooledLine(`weaponTrail_${index}`, TRAIL_POINTS, "#ffd166", context);
    pool[index] = entry;
  }

  const available = Math.min(TRAIL_POINTS, Math.floor(projectile.trail.length / 3));
  const { positions, mesh } = entry;
  const halfW = context.worldWidth / 2;
  const halfH = context.worldHeight / 2;
  const padCount = TRAIL_POINTS - available;
  const firstX = (projectile.trail[0] ?? projectile.x) - halfW;
  const firstY = halfH - (projectile.trail[1] ?? projectile.y);
  const firstZ = projectile.trail[2] ?? projectile.z;

  for (let i = 0; i < padCount; i++) {
    const offset = i * 3;
    positions[offset] = firstX;
    positions[offset + 1] = firstY;
    positions[offset + 2] = firstZ;
  }
  for (let i = 0; i < available; i++) {
    const x = (projectile.trail[i * 3] ?? projectile.x) - halfW;
    const y = halfH - (projectile.trail[i * 3 + 1] ?? projectile.y);
    const z = projectile.trail[i * 3 + 2] ?? projectile.z;
    const offset = (padCount + i) * 3;
    positions[offset] = x;
    positions[offset + 1] = y;
    positions[offset + 2] = z;
  }
  mesh.updateVerticesData(VertexBuffer.PositionKind, positions);
  mesh.setEnabled(true);
  mesh.renderingGroupId = projectile.kind === "cannon" ? context.cannonRenderingGroupId : context.renderingGroupId;
  // 尾迹跟着弹体一起淡出，避免鱼雷消失后还留着一条亮线
  mesh.alpha = 0.5 * (projectile.fade ?? 1);
  return index + 1;
}

function writeProjectileInstance(
  context: RenderContext,
  batch: ThinBatch,
  index: number,
  projectile: Projectile,
  tmpPosition: Vector3,
  tmpScale: Vector3,
  tmpYaw: Quaternion,
  tmpPitch: Quaternion,
  tmpRotation: Quaternion,
  tmpMatrix: Matrix,
): void {
  const spec = getWeaponSpec(projectile.type);
  tmpPosition.set(projectile.x - context.worldWidth / 2, context.worldHeight / 2 - projectile.y, projectile.z);
  const yaw = -Math.atan2(projectile.vy, projectile.vx);
  if (projectile.kind === "cannon") {
    // 高空微弱放大 + 按炮弹伤害体量微调口径粗细，让主炮/轻炮视觉更有层次
    const altScale = 1 + Math.min(0.25, Math.max(0, -projectile.z) / 320);
    const caliberScale = Math.max(0.85, Math.min(1.28, 0.8 + projectile.dmg * 0.02));
    const impactScale = projectile.fade === undefined ? 1 : 0.25 + 0.75 * projectile.fade;
    const scaleFactor = altScale * caliberScale * impactScale;
    tmpScale.set(spec.spriteWidth * 1.15 * scaleFactor, spec.spriteHeight * 0.88 * scaleFactor, spec.spriteHeight * 0.88 * scaleFactor);
    const horizSpeed = Math.hypot(projectile.vx, projectile.vy);
    const pitch = horizSpeed > 1e-4 ? Math.atan2(-projectile.vz, horizSpeed) : 0;
    Quaternion.RotationYawPitchRollToRef(0, 0, yaw, tmpYaw);
    Quaternion.RotationYawPitchRollToRef(pitch, 0, 0, tmpPitch);
    tmpYaw.multiplyToRef(tmpPitch, tmpRotation);
  } else {
    tmpScale.set(spec.spriteWidth, spec.spriteHeight, 1);
    Quaternion.RotationYawPitchRollToRef(0, 0, yaw, tmpRotation);
  }
  Matrix.ComposeToRef(tmpScale, tmpRotation, tmpPosition, tmpMatrix);
  tmpMatrix.copyToArray(batch.buffer, index * 16);

  // fade 为 undefined 时完全可见；淡出中同时压暗 RGB 和降低 alpha
  const fade = projectile.fade ?? 1;
  const colorOffset = index * 4;
  batch.colorBuffer[colorOffset] = fade;
  batch.colorBuffer[colorOffset + 1] = fade;
  batch.colorBuffer[colorOffset + 2] = fade;
  batch.colorBuffer[colorOffset + 3] = fade;
}

/**
 * 创建武器渲染器
 */
export function createWeaponRender(options: WeaponRenderOptions): WeaponRender {
  const context: RenderContext = {
    scene: options.scene,
    worldWidth: options.worldWidth,
    worldHeight: options.worldHeight,
    renderingGroupId: options.renderingGroupId ?? 0,
    cannonRenderingGroupId: options.cannonRenderingGroupId ?? options.renderingGroupId ?? 0,
    alphaIndex: 1,
  };
  let showPaths = options.showPaths ?? false;
  let showTrails = options.showTrails ?? false;

  const materials = new Map<WeaponKind, StandardMaterial>();
  const textures: DynamicTexture[] = [];
  // 每种武器一个 thin instance 批次，弹量再多也只是一次 draw call
  const batches = new Map<WeaponId, ThinBatch>();
  const pathPool: PooledLine[] = [];
  const trailPool: PooledLine[] = [];
  const torpedoWakes = createTorpedoWakeLayer(context);
  const cannonTracers = createCannonTracerLayer(context);

  // 合批时复用的临时对象，避免每发弹药分配 Matrix / Vector3
  const tmpPosition = new Vector3();
  const tmpScale = new Vector3();
  const tmpYaw = new Quaternion();
  const tmpPitch = new Quaternion();
  const tmpRotation = new Quaternion();
  const tmpMatrix = new Matrix();

  function getMaterial(id: WeaponId): StandardMaterial {
    // 贴图与材质按武器大类共享：以后同大类新增型号可以直接复用
    const kind = getWeaponSpec(id).kind;
    const existing = materials.get(kind);
    if (existing) return existing;
    if (kind === "cannon") {
      const material = createCannonShellMaterial(`${kind}Material`, context.scene);
      materials.set(kind, material);
      return material;
    }
    const texture = createTorpedoTexture(context.scene);
    textures.push(texture);
    const material = createSpriteMaterial(`${kind}Material`, texture, context.scene);
    materials.set(kind, material);
    return material;
  }

  function createBatch(id: WeaponId, capacity: number): ThinBatch {
    const kind = getWeaponSpec(id).kind;
    const mesh =
      kind === "cannon"
        ? createCannonShellMesh(`weaponBatch_${id}`, context.scene)
        : MeshBuilder.CreatePlane(`weaponBatch_${id}`, { width: 1, height: 1 }, context.scene);
    mesh.material = getMaterial(id);
    mesh.renderingGroupId = kind === "cannon" ? context.cannonRenderingGroupId : context.renderingGroupId;
    mesh.isPickable = false;
    // 弹药位置每帧变化，关闭视锥裁剪，避免整批被包围盒剔掉
    mesh.alwaysSelectAsActiveMesh = true;
    mesh.alphaIndex = context.alphaIndex;

    const buffer = new Float32Array(capacity * 16);
    mesh.thinInstanceSetBuffer("matrix", buffer, 16, false);
    // 未命中的鱼雷通过逐实例颜色淡出：RGB 压暗、A 降低透明度
    const colorBuffer = new Float32Array(capacity * 4);
    colorBuffer.fill(1);
    mesh.thinInstanceSetBuffer("instanceColor", colorBuffer, 4, false);
    mesh.thinInstanceCount = 0;
    mesh.isVisible = false;

    const batch: ThinBatch = { mesh, buffer, colorBuffer, capacity };
    batches.set(id, batch);
    return batch;
  }

  function ensureBatch(id: WeaponId, needed: number): ThinBatch {
    const existing = batches.get(id);
    if (!existing) return createBatch(id, Math.max(INITIAL_INSTANCE_CAPACITY, needed));
    if (needed <= existing.capacity) return existing;

    // 弹量超过当前容量：换一段更大的矩阵 / 颜色缓冲
    const capacity = Math.max(needed, existing.capacity * 2);
    const buffer = new Float32Array(capacity * 16);
    existing.mesh.thinInstanceSetBuffer("matrix", buffer, 16, false);
    const colorBuffer = new Float32Array(capacity * 4);
    colorBuffer.fill(1);
    existing.mesh.thinInstanceSetBuffer("instanceColor", colorBuffer, 4, false);
    existing.buffer = buffer;
    existing.colorBuffer = colorBuffer;
    existing.capacity = capacity;
    return existing;
  }

  function writeProjectile(batch: ThinBatch, index: number, projectile: Projectile): void {
    writeProjectileInstance(context, batch, index, projectile, tmpPosition, tmpScale, tmpYaw, tmpPitch, tmpRotation, tmpMatrix);
  }

  function sync(projectiles: Projectile[], dt = 1 / 60): void {
    // 不写死具体型号：新增型号时这里会自动按 projectile.type 建批次
    const counts = new Map<WeaponId, number>();
    for (const projectile of projectiles) counts.set(projectile.type, (counts.get(projectile.type) ?? 0) + 1);

    for (const [id, count] of counts) ensureBatch(id, count);

    const cursor = new Map<WeaponId, number>();
    let pathIndex = 0;
    let trailIndex = 0;

    for (const projectile of projectiles) {
      const batch = batches.get(projectile.type);
      const index = cursor.get(projectile.type) ?? 0;
      if (batch) writeProjectile(batch, index, projectile);
      cursor.set(projectile.type, index + 1);

      if (showPaths) pathIndex = syncPath(context, pathPool, projectile, pathIndex);
      if (showTrails) trailIndex = syncTrail(context, trailPool, projectile, trailIndex);
    }

    for (const [id, batch] of batches) {
      const count = counts.get(id) ?? 0;
      batch.mesh.thinInstanceCount = count;
      batch.mesh.isVisible = count > 0;
      if (count > 0) {
        batch.mesh.thinInstanceBufferUpdated("matrix");
        batch.mesh.thinInstanceBufferUpdated("instanceColor");
      }
    }

    torpedoWakes.sync(projectiles, dt);
    cannonTracers.sync(projectiles);

    for (; pathIndex < pathPool.length; pathIndex++) pathPool[pathIndex].mesh.setEnabled(false);
    for (; trailIndex < trailPool.length; trailIndex++) trailPool[trailIndex].mesh.setEnabled(false);
  }

  function clear(): void {
    torpedoWakes.clear();
    cannonTracers.clear();
    for (const batch of batches.values()) {
      batch.mesh.thinInstanceCount = 0;
      batch.mesh.isVisible = false;
    }
  }

  function dispose(): void {
    torpedoWakes.dispose();
    cannonTracers.dispose();
    for (const batch of batches.values()) batch.mesh.dispose();
    batches.clear();
    for (const line of pathPool) line.mesh.dispose();
    for (const line of trailPool) line.mesh.dispose();
    pathPool.length = 0;
    trailPool.length = 0;
    for (const material of materials.values()) material.dispose();
    for (const texture of textures) texture.dispose();
    materials.clear();
    textures.length = 0;
  }

  return {
    sync,
    setShowPaths(visible: boolean) {
      showPaths = visible;
    },
    setShowTrails(visible: boolean) {
      showTrails = visible;
    },
    clear,
    dispose,
  };
}
