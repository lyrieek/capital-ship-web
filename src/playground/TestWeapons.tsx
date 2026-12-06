import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { Color3, DynamicTexture, MeshBuilder, Vector3, type LinesMesh, type Scene, type Mesh, type StandardMaterial } from "@babylonjs/core";
import { useTranslation } from "react-i18next";
import {
  clampToBounds,
  createTurret3D,
  createWeaponRender,
  fireWeapon,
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
import { emitBurst, emitSplash } from "../game/fx";
import { createParticleFx, type ParticleFx } from "../game/particle-fx";
import { approachValue, clamp, P } from "../game/utils";
import { DEFAULT_TURRET_HALF_ARC } from "../ship/ship-class";
import { createBabylonScene, createPlane, createSpriteMaterial, toCanvas2D } from "../babylon";
import { playgroundToScene, usePlaygroundViewport, type PlaygroundViewport } from "./viewport";
import { createWeaponsGui, type DebugTeam, type WeaponsGuiHandle, type WeaponsGuiState } from "./weapons-gui";
import { createDebugTargetShip, type DebugTargetShip } from "./weapons-target";
import "./playground.css";
import "./TestWeapons.css";

const TEAM_COLORS: Record<DebugTeam, { light: string; dark: string }> = {
  blue: { light: "#7cc4ff", dark: "#1d5c9e" },
  red: { light: "#ff7b6b", dark: "#b8322a" },
};

const TAU = Math.PI * 2;

// 发射平台位置：留出左侧 Babylon GUI 控制面板宽度（276px），水平适当右移
const LAUNCHER_X_RATIO = 0.28;
const LAUNCHER_Y_RATIO = 0.5;
// 落点标记数量与存活时间
const MARKER_COUNT = 16;
const MARKER_LIFE = 1.6;

function launcherPoint(viewport: PlaygroundViewport): { x: number; y: number } {
  return { x: viewport.width * LAUNCHER_X_RATIO, y: viewport.height * LAUNCHER_Y_RATIO };
}

// 炮塔在发射平台中心右偏 +8 世界单位（对应 paintLauncherPlatform 的 width * 0.58）
function turretMountPoint(viewport: PlaygroundViewport): { x: number; y: number } {
  const base = launcherPoint(viewport);
  return { x: base.x + 8, y: base.y };
}

// 落点允许的范围：随机目标与散布都不会跑出画面
function worldBounds(viewport: PlaygroundViewport) {
  return { width: viewport.width, height: viewport.height, margin: 40 };
}

type PlaneMesh = Mesh;

/** 一次射击的落点标记 */
interface ShotMarker {
  x: number;
  y: number;
  born: number;
  /** shot-射击落点，splash-落海水花 */
  kind: "shot" | "splash";
}

/** 调试页的控件状态：同步到 Babylon GUI 控制面板 */
type WeaponsState = WeaponsGuiState;

/** 调试页的控件操作：由 Babylon GUI 面板交互触发 */
interface WeaponsActions {
  onWeaponChange: (weapon: WeaponId) => void;
  onTurretChange: (turret: TurretVariant) => void;
  onTeamChange: (team: DebugTeam) => void;
  onSalvoChange: (salvo: number) => void;
  onBendChange: (bend: number) => void;
  onPathToggle: (value: boolean) => void;
  onTrailToggle: (value: boolean) => void;
  onTargetToggle: (value: boolean) => void;
  onAutoFireToggle: (value: boolean) => void;
  onFireRandom: () => void;
  onClear: () => void;
  onReset: () => void;
}
// 绘制调试用的发射平台
function paintLauncher(ctx: CanvasRenderingContext2D, width: number, height: number, weapon: WeaponId): void {
  paintLauncherPlatform(ctx, width, height, weapon, getWeaponSpec(weapon).kind === "cannon");
}

// 落点标记颜色（贴图本身画成白色，用材质自发光染色）
const MARKER_SHOT_COLOR = "#ffd166";

// 绘制落点标记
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

// 绘制鼠标瞄准标记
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

// 预览窗内可旋转的 3D 炮塔（与舰船共用 weapons/turret-3d 组装 + 252° 射界边界线）
interface PreviewTurret extends Turret3DObject {
  arcEdge: LinesMesh;
}

function createPreviewTurret(scene: Scene, variant: TurretVariant, team: DebugTeam, viewport: PlaygroundViewport): PreviewTurret {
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

// 发射平台
function createLauncherMesh(scene: Scene, weapon: WeaponId, viewport: PlaygroundViewport): ReturnType<typeof createPlane> {
  const texture = new DynamicTexture("launcherTexture", { width: 200, height: 100 }, scene, true);
  paintLauncher(toCanvas2D(texture), 200, 100, weapon);
  texture.update();
  const mesh = createPlane("launcher", 100, 50, scene);
  mesh.material = createSpriteMaterial("launcherMaterial", texture, scene);
  mesh.alphaIndex = 1;
  const point = launcherPoint(viewport);
  mesh.position.copyFrom(playgroundToScene(point.x, point.y, viewport));
  mesh.isPickable = false;
  return mesh;
}

// 落点准星标记
interface MarkerMesh {
  shot: PlaneMesh;
}

// 落点标记池
function createMarkerPool(scene: Scene): MarkerMesh[] {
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

// 鼠标瞄准标记
function createAimMesh(scene: Scene): ReturnType<typeof createPlane> {
  const texture = new DynamicTexture("aimTexture", { width: 48, height: 48 }, scene, true);
  paintAim(toCanvas2D(texture), 48, 48);
  texture.update();
  const mesh = createPlane("aim", 30, 30, scene);
  mesh.material = createSpriteMaterial("aimMaterial", texture, scene);
  mesh.isPickable = false;
  mesh.setEnabled(false);
  return mesh;
}

// 更新落点标记的显示与淡出
function updateMarkers(pool: MarkerMesh[], markers: ShotMarker[], now: number, viewport: PlaygroundViewport): void {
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

/** 调试页的控件状态与操作 */
interface WeaponsDebug {
  state: WeaponsState;
  actions: WeaponsActions;
  onLiveChange: (live: number) => void;
  onHit: () => void;
  renderRef: RefObject<WeaponRender | null>;
  particleFxRef: RefObject<ParticleFx | null>;
  projectilesRef: RefObject<Projectile[]>;
  markersRef: RefObject<ShotMarker[]>;
  timeRef: RefObject<number>;
  recoilRef: RefObject<number>;
  targetAimRef: RefObject<number>;
  fireAt: (target: { x: number; y: number }, distanceJitter?: number) => void;
}

function useWeaponsDebug(viewport: PlaygroundViewport | null): WeaponsDebug {
  const renderRef = useRef<WeaponRender | null>(null);
  const particleFxRef = useRef<ParticleFx | null>(null);
  const projectilesRef = useRef<Projectile[]>([]);
  const markersRef = useRef<ShotMarker[]>([]);
  const timeRef = useRef(0);
  const recoilRef = useRef(0);
  const targetAimRef = useRef(0);
  // 渲染循环里的可变参数走 ref，避免每次改动都重建 Babylon 场景
  const weaponRef = useRef<WeaponId>("shell");
  const turretRef = useRef<TurretVariant>("heavy");
  const salvoRef = useRef(3);
  const bendRef = useRef(0.12);
  const viewportRef = useRef<PlaygroundViewport | null>(viewport);
  viewportRef.current = viewport;

  const [weapon, setWeapon] = useState<WeaponId>("shell");
  const [turret, setTurret] = useState<TurretVariant>("heavy");
  const [team, setTeam] = useState<DebugTeam>("blue");
  const [salvo, setSalvo] = useState(3);
  const [bend, setBend] = useState(0.12);
  const [showPath, setShowPath] = useState(true);
  const [showTrail, setShowTrail] = useState(true);
  const [showTarget, setShowTarget] = useState(false);
  const [autoFire, setAutoFire] = useState(false);
  const [live, setLive] = useState(0);
  const [fired, setFired] = useState(0);
  const [hits, setHits] = useState(0);

  // 向目标点开火：距离随机抖动，并触发与主游戏共用的炮口焰粒子
  const fireAt = useCallback((target: { x: number; y: number }, distanceJitter = 0.18) => {
    const world = viewportRef.current;
    if (!world) return;
    const id = weaponRef.current;
    const spec = getWeaponSpec(id);
    const isCannon = spec.kind === "cannon";
    const from = isCannon ? turretMountPoint(world) : launcherPoint(world);
    const dx = target.x - from.x;
    const dy = target.y - from.y;
    const rawAngle = Math.atan2(dy, dx);
    // 主炮在预览页同样遵守后方 30% 盲区限制（超出 ±126° 不开火）
    if (isCannon && Math.abs(rawAngle) > DEFAULT_TURRET_HALF_ARC) return;
    if (isCannon) {
      targetAimRef.current = clamp(rawAngle, -DEFAULT_TURRET_HALF_ARC, DEFAULT_TURRET_HALF_ARC);
      recoilRef.current = 1;
    }
    const bounds = worldBounds(world);
    const scale = 1 + (Math.random() * 2 - 1) * distanceJitter;
    const aim = clampToBounds({ x: from.x + dx * scale, y: from.y + dy * scale }, bounds);
    const turretSpec = isCannon ? getTurretSpec(turretRef.current) : null;
    const projectiles = fireWeapon(id, { ...from, vx: 0, vy: 0 }, from, aim, {
      salvo: salvoRef.current,
      damage: turretSpec?.damage,
      range: turretSpec?.range,
      bend: isCannon ? bendRef.current : 0,
      bounds,
      onMuzzle: (point) => emitBurst(point.x, point.y, spec.muzzleParticles, spec.muzzleColor),
    });
    for (const projectile of projectiles) projectilesRef.current.push(projectile);
    markersRef.current.unshift({
      x: aim.x,
      y: aim.y,
      born: timeRef.current,
      kind: "shot",
    });
    if (markersRef.current.length > MARKER_COUNT) markersRef.current.length = MARKER_COUNT;
    setFired((count) => count + projectiles.length);
  }, []);

  const changeWeapon = useCallback((next: WeaponId) => {
    weaponRef.current = next;
    setWeapon(next);
  }, []);

  const changeTurret = useCallback((next: TurretVariant) => {
    turretRef.current = next;
    setTurret(next);
  }, []);

  const changeTeam = useCallback((next: DebugTeam) => {
    setTeam(next);
  }, []);

  const changeSalvo = useCallback((value: number) => {
    salvoRef.current = value;
    setSalvo(value);
  }, []);

  const changeBend = useCallback((value: number) => {
    bendRef.current = value;
    setBend(value);
  }, []);

  const togglePath = useCallback((value: boolean) => {
    renderRef.current?.setShowPaths(value);
    setShowPath(value);
  }, []);

  const toggleTrail = useCallback((value: boolean) => {
    renderRef.current?.setShowTrails(value);
    setShowTrail(value);
  }, []);

  const toggleTarget = useCallback((value: boolean) => {
    setShowTarget(value);
  }, []);

  const toggleAutoFire = useCallback((value: boolean) => {
    setAutoFire(value);
  }, []);

  // 随机角度 + 随机距离开火（目标点会被限制在画面内）
  const fireRandom = useCallback(() => {
    const world = viewportRef.current;
    if (!world) return;
    const from = launcherPoint(world);
    const base = Math.min(world.width, world.height);
    const angle = (Math.random() * 2 - 1) * (Math.PI / 3);
    const distance = base * (0.24 + Math.random() * 1.2);
    fireAt(
      {
        x: from.x + Math.cos(angle) * distance,
        y: from.y + Math.sin(angle) * distance,
      },
      0.25,
    );
  }, [fireAt]);

  const clear = useCallback(() => {
    projectilesRef.current.length = 0;
    markersRef.current.length = 0;
    particleFxRef.current?.clear();
    renderRef.current?.clear();
    setLive(0);
  }, []);

  const reset = useCallback(() => {
    changeWeapon("shell");
    changeTurret("heavy");
    changeTeam("blue");
    changeSalvo(3);
    changeBend(0.12);
    togglePath(true);
    toggleTrail(true);
    toggleTarget(false);
    toggleAutoFire(false);
    clear();
    setFired(0);
    setHits(0);
  }, [changeBend, changeSalvo, changeTeam, changeTurret, changeWeapon, clear, toggleAutoFire, togglePath, toggleTarget, toggleTrail]);

  const onLiveChange = useCallback((currentLive: number) => {
    setLive(currentLive);
  }, []);

  const onHit = useCallback(() => {
    setHits((count) => count + 1);
  }, []);

  const state: WeaponsState = {
    weapon,
    turret,
    team,
    salvo,
    bend,
    showPath,
    showTrail,
    showTarget,
    autoFire,
    live,
    fired,
    hits,
  };
  const actions: WeaponsActions = {
    onWeaponChange: changeWeapon,
    onTurretChange: changeTurret,
    onTeamChange: changeTeam,
    onSalvoChange: changeSalvo,
    onBendChange: changeBend,
    onPathToggle: togglePath,
    onTrailToggle: toggleTrail,
    onTargetToggle: toggleTarget,
    onAutoFireToggle: toggleAutoFire,
    onFireRandom: fireRandom,
    onClear: clear,
    onReset: reset,
  };

  return {
    state,
    actions,
    onLiveChange,
    onHit,
    renderRef,
    particleFxRef,
    projectilesRef,
    markersRef,
    timeRef,
    recoilRef,
    targetAimRef,
    fireAt,
  };
}

// 武器调试页：控制面板与右上角 FPS 均由 Babylon GUI 渲染，
// 便于不启动整局对战就单独调试炮弹曲射、鱼雷齐射与公共火炮模型。
export default function TestWeapons() {
  const { t } = useTranslation();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const previewRef = useRef<HTMLElement>(null);
  const viewport = usePlaygroundViewport(previewRef);
  const viewportRef = useRef<PlaygroundViewport | null>(viewport);
  viewportRef.current = viewport;
  const { state, actions, onLiveChange, onHit, renderRef, particleFxRef, projectilesRef, markersRef, timeRef, recoilRef, targetAimRef, fireAt } =
    useWeaponsDebug(viewport);
  const stateRef = useRef(state);
  stateRef.current = state;
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const tRef = useRef(t);
  tRef.current = t;

  const launcherRef = useRef<PlaneMesh | null>(null);
  const previewTurretRef = useRef<PreviewTurret | null>(null);
  const targetShipRef = useRef<DebugTargetShip | null>(null);
  const guiRef = useRef<WeaponsGuiHandle | null>(null);
  const turretAngleRef = useRef(0);
  const autoFireTimerRef = useRef(0);
  const lastCursorRef = useRef<{ x: number; y: number } | null>(null);
  const turretVariantRef = useRef<TurretVariant>(state.turret);
  turretVariantRef.current = state.turret;
  const weaponKindRef = useRef(getWeaponSpec(state.weapon).kind);
  weaponKindRef.current = getWeaponSpec(state.weapon).kind;
  const sceneRef = useRef<Scene | null>(null);

  useEffect(() => {
    if (!viewport) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const babylon = createBabylonScene({
      canvas,
      clearColor: [0.03, 0.09, 0.14, 1],
      width: viewport.width,
      height: viewport.height,
    });
    const thisScene = babylon.scene;
    sceneRef.current = thisScene;

    const gui = createWeaponsGui(thisScene, stateRef.current, {
      t: (key) => tRef.current(key),
      onWeaponChange: (w) => actionsRef.current.onWeaponChange(w),
      onTurretChange: (v) => actionsRef.current.onTurretChange(v),
      onTeamChange: (team) => actionsRef.current.onTeamChange(team),
      onSalvoChange: (n) => actionsRef.current.onSalvoChange(n),
      onBendChange: (b) => actionsRef.current.onBendChange(b),
      onPathToggle: (v) => actionsRef.current.onPathToggle(v),
      onTrailToggle: (v) => actionsRef.current.onTrailToggle(v),
      onTargetToggle: (v) => actionsRef.current.onTargetToggle(v),
      onAutoFireToggle: (v) => actionsRef.current.onAutoFireToggle(v),
      onFireRandom: () => actionsRef.current.onFireRandom(),
      onClear: () => actionsRef.current.onClear(),
      onReset: () => actionsRef.current.onReset(),
    });
    guiRef.current = gui;

    if (getWeaponSpec(stateRef.current.weapon).kind === "cannon") {
      previewTurretRef.current = createPreviewTurret(thisScene, stateRef.current.turret, stateRef.current.team, viewport);
    } else {
      launcherRef.current = createLauncherMesh(thisScene, stateRef.current.weapon, viewport);
    }
    const targetShip = createDebugTargetShip(thisScene, viewport, stateRef.current.team);
    targetShip.setEnabled(stateRef.current.showTarget);
    targetShipRef.current = targetShip;

    const markerPool = createMarkerPool(thisScene);
    const aimMesh = createAimMesh(thisScene);

    // 复用主游戏的粒子表现系统（炮口焰 / 水花 / 命中爆炸 / 尾流 / 黑烟）
    const particleFx = createParticleFx(thisScene, 1, { worldWidth: viewport.width, worldHeight: viewport.height });
    particleFxRef.current = particleFx;

    const weaponRender = createWeaponRender({
      scene: thisScene,
      worldWidth: viewport.width,
      worldHeight: viewport.height,
      renderingGroupId: 1,
      showPaths: true,
      showTrails: true,
    });
    renderRef.current = weaponRender;

    let last = performance.now();
    let frames = 0;
    babylon.engine.runRenderLoop(() => {
      const now = performance.now();
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      timeRef.current += dt;

      const currentTarget = targetShipRef.current;
      currentTarget?.update(dt, viewport);

      // 自动连射模式：按当前武器真实冷却时间自动向靶船或准星开火
      if (stateRef.current.autoFire) {
        autoFireTimerRef.current -= dt;
        if (autoFireTimerRef.current <= 0) {
          const spec = getWeaponSpec(stateRef.current.weapon);
          const turretSpec = spec.kind === "cannon" ? getTurretSpec(turretVariantRef.current) : null;
          const cdMin = turretSpec ? turretSpec.cooldownMin : spec.cooldownMin;
          const cdMax = turretSpec ? turretSpec.cooldownMax : spec.cooldownMax;
          autoFireTimerRef.current = cdMin + Math.random() * (cdMax - cdMin);
          const aim =
            stateRef.current.showTarget && currentTarget
              ? { x: currentTarget.x, y: currentTarget.y }
              : (lastCursorRef.current ?? { x: viewport.width * 0.72, y: viewport.height * 0.5 });
          fireAt(aim, 0.08);
        }
      } else {
        autoFireTimerRef.current = 0;
      }

      const activeTargets = stateRef.current.showTarget && currentTarget ? [currentTarget] : [];
      updateProjectiles(dt, {
        projectiles: projectilesRef.current,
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
          // 落海：触发与主游戏共用的粒子水花与同心波纹
          const splash = clampToBounds({ x, y }, worldBounds(viewport));
          emitSplash(splash.x, splash.y);
        },
      });
      weaponRender.sync(projectilesRef.current, dt);
      particleFx.sync(dt);
      updateMarkers(markerPool, markersRef.current, timeRef.current, viewport);

      // 预览窗炮塔跟随鼠标平滑转向（不穿过后方 30% 盲区），开火仅炮管后坐
      const previewTurret = previewTurretRef.current;
      if (previewTurret) {
        const turnScale = turretVariantRef.current === "light" ? 1.8 : turretVariantRef.current === "twin" ? 0.9 : 1;
        const clampedTarget = clamp(targetAimRef.current, -DEFAULT_TURRET_HALF_ARC, DEFAULT_TURRET_HALF_ARC);
        turretAngleRef.current = approachValue(turretAngleRef.current, clampedTarget, P.turretTurnRate * turnScale * dt);
        previewTurret.setAimAngle(turretAngleRef.current);

        recoilRef.current = Math.max(0, recoilRef.current - dt * 4.5);
        previewTurret.setRecoil(recoilRef.current, 9 / getTurretSpec(turretVariantRef.current).scale);
      }

      thisScene.render();

      frames += 1;
      // 弹药统计限流，避免每帧触发 React 重渲染
      if (frames % 15 === 0) {
        onLiveChange(projectilesRef.current.length);
      }
    });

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
      if (point) fireAt(point);
    };

    const handleMove = (event: MouseEvent) => {
      if (gui.isPointerOver()) {
        aimMesh.setEnabled(false);
        return;
      }
      const point = toWorld(event);
      if (!point) return;
      lastCursorRef.current = point;
      aimMesh.setEnabled(true);
      aimMesh.position.set(point.x - viewport.width / 2, viewport.height / 2 - point.y, 0);

      if (weaponKindRef.current === "cannon") {
        const mount = turretMountPoint(viewport);
        const angle = Math.atan2(point.y - mount.y, point.x - mount.x);
        const inBlindZone = Math.abs(angle) > DEFAULT_TURRET_HALF_ARC;
        targetAimRef.current = clamp(angle, -DEFAULT_TURRET_HALF_ARC, DEFAULT_TURRET_HALF_ARC);
        const mat = aimMesh.material as StandardMaterial;
        mat.emissiveColor = Color3.FromHexString(inBlindZone ? "#ff6b6b" : "#7cc4ff");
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
      gui.dispose();
      guiRef.current = null;
      targetShipRef.current?.dispose();
      targetShipRef.current = null;
      particleFx.dispose();
      particleFxRef.current = null;
      babylon.dispose();
      weaponRender.dispose();
      previewTurretRef.current?.dispose();
      previewTurretRef.current = null;
      launcherRef.current?.dispose();
      launcherRef.current = null;
      sceneRef.current = null;
      renderRef.current = null;
    };
  }, [fireAt, onHit, onLiveChange, particleFxRef, projectilesRef, markersRef, timeRef, recoilRef, targetAimRef, renderRef, viewport]);

  useEffect(() => {
    guiRef.current?.sync(state);
  }, [state]);

  useEffect(() => {
    const scene = sceneRef.current;
    const currentViewport = viewportRef.current;
    if (!scene || !currentViewport) return;
    const isCannon = getWeaponSpec(state.weapon).kind === "cannon";
    launcherRef.current?.dispose();
    launcherRef.current = isCannon ? null : createLauncherMesh(scene, state.weapon, currentViewport);
    previewTurretRef.current?.dispose();
    previewTurretRef.current = isCannon ? createPreviewTurret(scene, state.turret, state.team, currentViewport) : null;
  }, [state.weapon, state.turret, state.team]);

  useEffect(() => {
    const scene = sceneRef.current;
    const currentViewport = viewportRef.current;
    if (!scene || !currentViewport) return;
    targetShipRef.current?.dispose();
    const nextTarget = createDebugTargetShip(scene, currentViewport, state.team);
    nextTarget.setEnabled(state.showTarget);
    targetShipRef.current = nextTarget;
  }, [state.team, state.showTarget]);

  return (
    <div className="playground">
      <div className="playground-body">
        <section className="playground-preview" ref={previewRef}>
          <canvas ref={canvasRef} className="playground-canvas" />
        </section>
      </div>
    </div>
  );
}
