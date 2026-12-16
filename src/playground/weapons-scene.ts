import { Color3, DynamicTexture, MeshBuilder, Vector3, type LinesMesh, type Mesh, type Scene, type StandardMaterial } from "@babylonjs/core";
import { createPlane, createSpriteMaterial, toCanvas2D } from "../babylon";
import { emitBurst, emitSplash } from "../game/fx";
import type { ParticleFx } from "../game/particle-fx";
import { approachValue, clamp, P } from "../game/utils";
import { DEFAULT_TURRET_HALF_ARC } from "../ship/ship-class";
import {
  clampToBounds,
  createTurret3D,
  getTurretSpec,
  getWeaponSpec,
  paintLauncherPlatform,
  updateProjectiles,
  type Projectile,
  type Turret3DObject,
  type TurretVariant,
  type WeaponId,
  type WeaponRender,
} from "../weapons";
import { playgroundToScene, type PlaygroundViewport } from "./viewport";
import type { DebugTeam, WeaponsGuiHandle, WeaponsGuiState } from "./weapons-gui";
import type { DebugTargetShip } from "./weapons-target";

const TEAM_COLORS: Record<DebugTeam, { light: string; dark: string }> = {
  blue: { light: "#7cc4ff", dark: "#1d5c9e" },
  red: { light: "#ff7b6b", dark: "#b8322a" },
};

const TAU = Math.PI * 2;

// 发射平台位置：留出左侧 Babylon GUI 控制面板宽度（276px），水平适当右移
const LAUNCHER_X_RATIO = 0.28;
const LAUNCHER_Y_RATIO = 0.5;

// 落点标记数量、存活时间与颜色（贴图本身画成白色，用材质自发光染色）
export const MARKER_COUNT = 16;
const MARKER_LIFE = 1.6;
const MARKER_SHOT_COLOR = "#ffd166";

export function launcherPoint(viewport: PlaygroundViewport): { x: number; y: number } {
  return { x: viewport.width * LAUNCHER_X_RATIO, y: viewport.height * LAUNCHER_Y_RATIO };
}

// 炮塔在发射平台中心右偏 +8 世界单位（对应 paintLauncherPlatform 的 width * 0.58）
export function turretMountPoint(viewport: PlaygroundViewport): { x: number; y: number } {
  const base = launcherPoint(viewport);
  return { x: base.x + 8, y: base.y };
}

// 落点允许的范围：随机目标与散布都不会跑出画面
export function worldBounds(viewport: PlaygroundViewport): { width: number; height: number; margin: number } {
  return { width: viewport.width, height: viewport.height, margin: 40 };
}

/** 一次射击的落点标记 */
export interface ShotMarker {
  x: number;
  y: number;
  born: number;
  /** shot-射击落点，splash-落海水花 */
  kind: "shot" | "splash";
}

/** 预览窗内可旋转的 3D 炮塔（与舰船共用 weapons/turret-3d 组装 + 252° 射界边界线） */
export interface PreviewTurret extends Turret3DObject {
  arcEdge: LinesMesh;
}

/** 落点准星标记 */
export interface MarkerMesh {
  shot: Mesh;
}

function paintMarker(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  ctx.clearRect(0, 0, width, height);
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(width / 2, height / 2, width * 0.3, 0, TAU);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(width * 0.12, height / 2);
  ctx.lineTo(width * 0.88, height / 2);
  ctx.moveTo(width / 2, height * 0.12);
  ctx.lineTo(width / 2, height * 0.88);
  ctx.stroke();
}

function paintAim(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  ctx.clearRect(0, 0, width, height);
  ctx.strokeStyle = "#7cc4ff";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(width / 2, height / 2, width * 0.36, 0, TAU);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(width / 2, height / 2, width * 0.08, 0, TAU);
  ctx.stroke();
}

export function createPreviewTurret(scene: Scene, variant: TurretVariant, team: DebugTeam, viewport: PlaygroundViewport): PreviewTurret {
  const palette = TEAM_COLORS[team];
  const turret = createTurret3D({
    name: `previewTurret_${variant}_${team}`,
    scene,
    variant,
    radius: 32,
    barrelLen: 76,
    lightHex: palette.light,
    darkHex: palette.dark,
    includeBarbette: true,
  });

  const mount = turretMountPoint(viewport);
  turret.pivot.position.copyFrom(playgroundToScene(mount.x, mount.y, viewport));

  // 252° 有效射界边界线（后方 30% 为盲区）
  const arcR = 120;
  const arcPts: Vector3[] = [];
  for (let i = 0; i <= 36; i++) {
    const a = -DEFAULT_TURRET_HALF_ARC + (DEFAULT_TURRET_HALF_ARC * 2 * i) / 36;
    arcPts.push(new Vector3(Math.cos(a) * arcR, Math.sin(a) * arcR, 0));
  }
  const arcEdge = MeshBuilder.CreateLineSystem(
    "previewTurretArc",
    {
      lines: [arcPts, [Vector3.Zero(), arcPts[0]], [Vector3.Zero(), arcPts.at(-1)!]],
    },
    scene,
  );
  arcEdge.position.copyFrom(turret.pivot.position);
  arcEdge.color = Color3.FromHexString("#ff6b6b");
  arcEdge.alpha = 0.35;
  arcEdge.isPickable = false;

  return {
    ...turret,
    arcEdge,
    dispose() {
      turret.dispose();
      arcEdge.dispose();
    },
  };
}

/** 发射平台网格 */
export function createLauncherMesh(scene: Scene, weapon: WeaponId, viewport: PlaygroundViewport): Mesh {
  const texture = new DynamicTexture("launcherTexture", { width: 200, height: 100 }, scene, true);
  paintLauncherPlatform(toCanvas2D(texture), 200, 100, weapon, getWeaponSpec(weapon).kind === "cannon");
  texture.update();
  const mesh = createPlane("launcher", 100, 50, scene);
  mesh.material = createSpriteMaterial("launcherMaterial", texture, scene);
  mesh.alphaIndex = 1;
  const point = launcherPoint(viewport);
  mesh.position.copyFrom(playgroundToScene(point.x, point.y, viewport));
  mesh.isPickable = false;
  return mesh;
}

/** 落点标记池 */
export function createMarkerPool(scene: Scene): MarkerMesh[] {
  const markerTexture = new DynamicTexture("markerTexture", { width: 48, height: 48 }, scene, true);
  paintMarker(toCanvas2D(markerTexture), 48, 48);
  markerTexture.update();

  const pool: MarkerMesh[] = [];
  for (let i = 0; i < MARKER_COUNT; i++) {
    const shot = createPlane(`marker_${i}`, 26, 26, scene);
    shot.material = createSpriteMaterial(`markerMaterial_${i}`, markerTexture, scene);
    shot.isPickable = false;
    shot.setEnabled(false);
    pool.push({ shot });
  }
  return pool;
}

/** 鼠标瞄准标记 */
export function createAimMesh(scene: Scene): Mesh {
  const texture = new DynamicTexture("aimTexture", { width: 48, height: 48 }, scene, true);
  paintAim(toCanvas2D(texture), 48, 48);
  texture.update();
  const mesh = createPlane("aim", 30, 30, scene);
  mesh.material = createSpriteMaterial("aimMaterial", texture, scene);
  mesh.isPickable = false;
  mesh.setEnabled(false);
  return mesh;
}

/** 更新落点标记的显示与淡出 */
export function updateMarkers(pool: MarkerMesh[], markers: ShotMarker[], now: number, viewport: PlaygroundViewport): void {
  for (let i = 0; i < pool.length; i++) {
    const entry = pool[i];
    entry.shot.setEnabled(false);

    const marker = markers[i];
    if (!marker) continue;
    const age = now - marker.born;
    if (age > MARKER_LIFE) continue;

    const mesh = entry.shot;
    mesh.setEnabled(true);
    mesh.position.copyFrom(playgroundToScene(marker.x, marker.y, viewport));
    const material = mesh.material as StandardMaterial;
    material.emissiveColor = Color3.FromHexString(MARKER_SHOT_COLOR);
    mesh.scaling.setAll(1);
    material.alpha = Math.max(0, 1 - age / MARKER_LIFE);
  }
}

export interface WeaponsCanvasEventsOptions {
  canvas: HTMLCanvasElement;
  viewport: PlaygroundViewport;
  gui: WeaponsGuiHandle;
  aimMesh: Mesh;
  isCannon: () => boolean;
  onFire: (point: { x: number; y: number }) => void;
  onAimUpdate: (point: { x: number; y: number }, clampedAngle: number | null) => void;
}

/** 绑定武器预览画布的鼠标瞄准与点击开火事件 */
export function bindWeaponsCanvasEvents(options: WeaponsCanvasEventsOptions): () => void {
  const { canvas, viewport, gui, aimMesh, isCannon, onFire, onAimUpdate } = options;

  const toWorld = (event: MouseEvent) => {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: ((event.clientX - rect.left) / rect.width) * viewport.width,
      y: ((event.clientY - rect.top) / rect.height) * viewport.height,
    };
  };

  const handleClick = (event: MouseEvent) => {
    if (gui.isPointerOver()) return;
    const point = toWorld(event);
    if (point) onFire(point);
  };

  const handleMove = (event: MouseEvent) => {
    if (gui.isPointerOver()) {
      aimMesh.setEnabled(false);
      return;
    }
    const point = toWorld(event);
    if (!point) return;
    aimMesh.setEnabled(true);
    aimMesh.position.set(point.x - viewport.width / 2, viewport.height / 2 - point.y, 0);

    if (isCannon()) {
      const mount = turretMountPoint(viewport);
      const angle = Math.atan2(point.y - mount.y, point.x - mount.x);
      const inBlindZone = Math.abs(angle) > DEFAULT_TURRET_HALF_ARC;
      const clampedAngle = clamp(angle, -DEFAULT_TURRET_HALF_ARC, DEFAULT_TURRET_HALF_ARC);
      const mat = aimMesh.material as StandardMaterial;
      mat.emissiveColor = Color3.FromHexString(inBlindZone ? "#ff6b6b" : "#7cc4ff");
      onAimUpdate(point, clampedAngle);
    } else {
      onAimUpdate(point, null);
    }
  };

  const handleLeave = () => aimMesh.setEnabled(false);

  canvas.addEventListener("click", handleClick);
  canvas.addEventListener("mousemove", handleMove);
  canvas.addEventListener("mouseleave", handleLeave);

  return () => {
    canvas.removeEventListener("click", handleClick);
    canvas.removeEventListener("mousemove", handleMove);
    canvas.removeEventListener("mouseleave", handleLeave);
  };
}

export interface WeaponsFrameContext {
  dt: number;
  viewport: PlaygroundViewport;
  state: WeaponsGuiState;
  targetShip: DebugTargetShip | null;
  lastCursor: { x: number; y: number } | null;
  autoFireTimer: number;
  turretAngle: number;
  recoil: number;
  targetAim: number;
  time: number;
  projectiles: Projectile[];
  markers: ShotMarker[];
  markerPool: MarkerMesh[];
  previewTurret: PreviewTurret | null;
  weaponRender: WeaponRender;
  particleFx: ParticleFx;
  fireAt: (target: { x: number; y: number }, distanceJitter?: number) => void;
  onHit: () => void;
}

export interface WeaponsFrameResult {
  autoFireTimer: number;
  turretAngle: number;
  recoil: number;
}

/** 单帧推进武器预览场景：靶船、自动连射、弹道、粒子、落点标记与炮塔转向/后坐 */
export function stepWeaponsFrame(ctx: WeaponsFrameContext): WeaponsFrameResult {
  const { dt, viewport, state, targetShip, lastCursor, projectiles, markers, markerPool, previewTurret, weaponRender, particleFx, fireAt, onHit } =
    ctx;
  targetShip?.update(dt, viewport);

  let autoFireTimer = ctx.autoFireTimer;
  if (state.autoFire) {
    autoFireTimer -= dt;
    if (autoFireTimer <= 0) {
      const spec = getWeaponSpec(state.weapon);
      const turretSpec = spec.kind === "cannon" ? getTurretSpec(state.turret) : null;
      const cdMin = turretSpec ? turretSpec.cooldownMin : spec.cooldownMin;
      const cdMax = turretSpec ? turretSpec.cooldownMax : spec.cooldownMax;
      autoFireTimer = cdMin + Math.random() * (cdMax - cdMin);
      const aim =
        state.showTarget && targetShip
          ? { x: targetShip.x, y: targetShip.y }
          : (lastCursor ?? { x: viewport.width * 0.72, y: viewport.height * 0.5 });
      fireAt(aim, 0.08);
    }
  } else {
    autoFireTimer = 0;
  }

  const activeTargets = state.showTarget && targetShip ? [targetShip] : [];
  updateProjectiles(dt, {
    projectiles,
    targets: activeTargets,
    worldWidth: viewport.width,
    worldHeight: viewport.height,
    onHit: (projectile, target, x, y) => {
      const spec = getWeaponSpec(projectile.type);
      target.takeDamage(projectile.dmg);
      emitBurst(x, y, projectile.type === "torp" ? 18 : 10, spec.muzzleColor);
      onHit();
    },
    onLanded: (_projectile, x, y) => {
      const splash = clampToBounds({ x, y }, worldBounds(viewport));
      emitSplash(splash.x, splash.y);
    },
  });

  weaponRender.sync(projectiles, dt);
  particleFx.sync(dt);
  updateMarkers(markerPool, markers, ctx.time, viewport);

  let turretAngle = ctx.turretAngle;
  let recoil = ctx.recoil;
  if (previewTurret) {
    const turnScale = state.turret === "light" ? 1.8 : state.turret === "twin" ? 0.9 : 1;
    const clampedTarget = clamp(ctx.targetAim, -DEFAULT_TURRET_HALF_ARC, DEFAULT_TURRET_HALF_ARC);
    turretAngle = approachValue(turretAngle, clampedTarget, P.turretTurnRate * turnScale * dt);
    previewTurret.setAimAngle(turretAngle);

    recoil = Math.max(0, recoil - dt * 4.5);
    previewTurret.setRecoil(recoil, 9 / getTurretSpec(state.turret).scale);
  }

  return { autoFireTimer, turretAngle, recoil };
}
