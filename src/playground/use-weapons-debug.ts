import { useCallback, useMemo, useRef, useState, type RefObject } from "react";
import { emitBurst } from "../game/fx";
import type { ParticleFx } from "../game/particle-fx";
import { clamp } from "../game/utils";
import { DEFAULT_TURRET_HALF_ARC } from "../ship/ship-class";
import {
  clampToBounds,
  fireWeapon,
  fireWeaponShot,
  getTurretSpec,
  getWeaponSpec,
  type Projectile,
  type TurretVariant,
  type WeaponId,
  type WeaponRender,
} from "../weapons";
import type { PlaygroundViewport } from "./viewport";
import type { DebugTeam, WeaponsCameraView, WeaponsGuiState } from "./weapons-gui";
import {
  launcherPoint,
  MARKER_COUNT,
  turretMountPoint,
  worldBounds,
  type PendingBarrelKick,
  type PreviewTurret,
  type ShotMarker,
} from "./weapons-scene";

/** 调试页的控件操作：由 Babylon GUI 面板交互触发 */
export interface WeaponsActions {
  onWeaponChange: (weapon: WeaponId) => void;
  onTurretChange: (turret: TurretVariant) => void;
  onTeamChange: (team: DebugTeam) => void;
  onCameraViewChange: (view: WeaponsCameraView) => void;
  onAutoElevationToggle: (auto: boolean) => void;
  onElevationChange: (deg: number) => void;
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

/** 调试页的控件状态与操作 */
export interface WeaponsDebug {
  state: WeaponsGuiState;
  actions: WeaponsActions;
  onLiveChange: (live: number) => void;
  onHit: () => void;
  renderRef: RefObject<WeaponRender | null>;
  particleFxRef: RefObject<ParticleFx | null>;
  previewTurretRef: RefObject<PreviewTurret | null>;
  turretAngleRef: RefObject<number>;
  projectilesRef: RefObject<Projectile[]>;
  markersRef: RefObject<ShotMarker[]>;
  timeRef: RefObject<number>;
  barrelRecoilsRef: RefObject<number[]>;
  pendingKicksRef: RefObject<PendingBarrelKick[]>;
  targetAimRef: RefObject<number>;
  fireAt: (target: { x: number; y: number }, distanceJitter?: number) => void;
}

const DEFAULT_CONFIG = {
  weapon: "shell" as WeaponId,
  turret: "triple203" as TurretVariant,
  team: "blue" as DebugTeam,
  cameraView: "top" as WeaponsCameraView,
  autoElevation: true,
  elevationDeg: 14,
  salvo: 3,
  bend: 0.12,
  showPath: true,
  showTrail: true,
  showTarget: false,
  autoFire: false,
};

// 多联装开火管序：三联炮采用经典 左 -> 右 -> 中 错峰齐射，减少中管炮口冲击波干扰
function getBarrelFireOrder(barrelCount: number): number[] {
  if (barrelCount === 3) return [0, 2, 1];
  if (barrelCount === 2) return [0, 1];
  return [0];
}

export function useWeaponsDebug(viewport: PlaygroundViewport | null): WeaponsDebug {
  const renderRef = useRef<WeaponRender | null>(null);
  const particleFxRef = useRef<ParticleFx | null>(null);
  const previewTurretRef = useRef<PreviewTurret | null>(null);
  const turretAngleRef = useRef(0);
  const projectilesRef = useRef<Projectile[]>([]);
  const markersRef = useRef<ShotMarker[]>([]);
  const timeRef = useRef(0);
  const barrelRecoilsRef = useRef<number[]>([0, 0, 0]);
  const pendingKicksRef = useRef<PendingBarrelKick[]>([]);
  const barrelCursorRef = useRef(0);
  const targetAimRef = useRef(0);

  const [config, setConfig] = useState(DEFAULT_CONFIG);
  const [live, setLive] = useState(0);
  const [fired, setFired] = useState(0);
  const [hits, setHits] = useState(0);

  // 渲染循环里的可变参数走 ref，避免每次改动都重建 Babylon 场景
  const configRef = useRef(config);
  configRef.current = config;
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;

  // 向目标点开火：主炮按真实多炮口坐标逐管发射并触发错峰独立后坐
  const fireAt = useCallback((target: { x: number; y: number }, distanceJitter = 0.18) => {
    const world = viewportRef.current;
    if (!world) return;
    const { weapon, turret, salvo, bend } = configRef.current;
    const spec = getWeaponSpec(weapon);
    const isCannon = spec.kind === "cannon";
    const from = isCannon ? turretMountPoint(world) : launcherPoint(world);
    const dx = target.x - from.x;
    const dy = target.y - from.y;
    const rawAngle = Math.atan2(dy, dx);
    // 主炮在预览页同样遵守后方 30% 盲区限制（超出 ±126° 不开火）
    if (isCannon && Math.abs(rawAngle) > DEFAULT_TURRET_HALF_ARC) return;

    const bounds = worldBounds(world);
    const scale = 1 + (Math.random() * 2 - 1) * distanceJitter;
    const aim = clampToBounds({ x: from.x + dx * scale, y: from.y + dy * scale }, bounds);

    let projectiles: Projectile[] = [];
    if (isCannon) {
      const clampedAngle = clamp(rawAngle, -DEFAULT_TURRET_HALF_ARC, DEFAULT_TURRET_HALF_ARC);
      targetAimRef.current = clampedAngle;
      const turretSpec = getTurretSpec(turret);
      const previewTurret = previewTurretRef.current;
      const muzzleOffsets = previewTurret ? previewTurret.getMuzzleOffsets(turretAngleRef.current) : null;
      const barrelCount = muzzleOffsets?.length ?? turretSpec.barrels;
      const order = getBarrelFireOrder(barrelCount);

      // 确保后坐数组长度与当前炮管数一致
      while (barrelRecoilsRef.current.length < barrelCount) barrelRecoilsRef.current.push(0);
      barrelRecoilsRef.current.length = barrelCount;

      projectiles = [];
      for (let i = 0; i < salvo; i++) {
        const orderSlot = salvo === 1 ? barrelCursorRef.current++ % barrelCount : i % barrelCount;
        const barrelIndex = order[orderSlot] ?? 0;
        const offset = muzzleOffsets?.[barrelIndex];
        const muzzleOverride = offset ? { x: from.x + offset.dx, y: from.y + offset.dy } : undefined;
        const shot = fireWeaponShot(weapon, { ...from, vx: 0, vy: 0 }, from, aim, {
          salvo,
          shotIndex: i,
          damage: turretSpec.damage,
          range: turretSpec.range,
          bend,
          bounds,
          muzzleOverride,
          onMuzzle: (point) => emitBurst(point.x, point.y, spec.muzzleParticles, spec.muzzleColor),
        });
        projectiles.push(shot);

        // 多联装每根炮管错峰 55ms 独立后坐，首管立即后坐
        const staggerDelay = i === 0 ? 0 : Math.min(barrelCount - 1, i) * 0.055;
        if (staggerDelay <= 0) {
          barrelRecoilsRef.current[barrelIndex] = 1;
        } else {
          pendingKicksRef.current.push({ barrelIndex, delay: staggerDelay });
        }
      }
    } else {
      projectiles = fireWeapon(weapon, { ...from, vx: 0, vy: 0 }, from, aim, {
        salvo,
        bend: 0,
        bounds,
        onMuzzle: (point) => emitBurst(point.x, point.y, spec.muzzleParticles, spec.muzzleColor),
      });
    }

    for (const projectile of projectiles) projectilesRef.current.push(projectile);
    markersRef.current.unshift({ x: aim.x, y: aim.y, born: timeRef.current, kind: "shot" });
    if (markersRef.current.length > MARKER_COUNT) markersRef.current.length = MARKER_COUNT;
    setFired((count) => count + projectiles.length);
  }, []);

  // 随机角度 + 随机距离开火（目标点会被限制在画面内）
  const fireRandom = useCallback(() => {
    const world = viewportRef.current;
    if (!world) return;
    const from = launcherPoint(world);
    const base = Math.min(world.width, world.height);
    const angle = (Math.random() * 2 - 1) * (Math.PI / 3);
    const distance = base * (0.24 + Math.random() * 1.2);
    fireAt({ x: from.x + Math.cos(angle) * distance, y: from.y + Math.sin(angle) * distance }, 0.25);
  }, [fireAt]);

  const clear = useCallback(() => {
    projectilesRef.current.length = 0;
    markersRef.current.length = 0;
    pendingKicksRef.current.length = 0;
    particleFxRef.current?.clear();
    renderRef.current?.clear();
    setLive(0);
  }, []);

  const reset = useCallback(() => {
    setConfig(DEFAULT_CONFIG);
    renderRef.current?.setShowPaths(DEFAULT_CONFIG.showPath);
    renderRef.current?.setShowTrails(DEFAULT_CONFIG.showTrail);
    clear();
    setFired(0);
    setHits(0);
  }, [clear]);

  const actions = useMemo<WeaponsActions>(
    () => ({
      onWeaponChange: (weapon) => setConfig((c) => ({ ...c, weapon })),
      onTurretChange: (turret) => {
        const spec = getTurretSpec(turret);
        pendingKicksRef.current.length = 0;
        barrelRecoilsRef.current = Array.from({ length: spec.barrels }, () => 0);
        setConfig((c) => ({ ...c, turret, salvo: spec.barrels }));
      },
      onTeamChange: (team) => setConfig((c) => ({ ...c, team })),
      onCameraViewChange: (cameraView) => setConfig((c) => ({ ...c, cameraView })),
      onAutoElevationToggle: (autoElevation) => setConfig((c) => ({ ...c, autoElevation })),
      onElevationChange: (elevationDeg) => setConfig((c) => ({ ...c, elevationDeg })),
      onSalvoChange: (salvo) => setConfig((c) => ({ ...c, salvo })),
      onBendChange: (bend) => setConfig((c) => ({ ...c, bend })),
      onPathToggle: (showPath) => {
        renderRef.current?.setShowPaths(showPath);
        setConfig((c) => ({ ...c, showPath }));
      },
      onTrailToggle: (showTrail) => {
        renderRef.current?.setShowTrails(showTrail);
        setConfig((c) => ({ ...c, showTrail }));
      },
      onTargetToggle: (showTarget) => setConfig((c) => ({ ...c, showTarget })),
      onAutoFireToggle: (autoFire) => setConfig((c) => ({ ...c, autoFire })),
      onFireRandom: fireRandom,
      onClear: clear,
      onReset: reset,
    }),
    [clear, fireRandom, reset],
  );

  const onLiveChange = useCallback((currentLive: number) => setLive(currentLive), []);
  const onHit = useCallback(() => setHits((count) => count + 1), []);

  return {
    state: { ...config, live, fired, hits },
    actions,
    onLiveChange,
    onHit,
    renderRef,
    particleFxRef,
    previewTurretRef,
    turretAngleRef,
    projectilesRef,
    markersRef,
    timeRef,
    barrelRecoilsRef,
    pendingKicksRef,
    targetAimRef,
    fireAt,
  };
}
