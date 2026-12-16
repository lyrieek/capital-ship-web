import { useCallback, useMemo, useRef, useState, type RefObject } from "react";
import { emitBurst } from "../game/fx";
import type { ParticleFx } from "../game/particle-fx";
import { clamp } from "../game/utils";
import { DEFAULT_TURRET_HALF_ARC } from "../ship/ship-class";
import {
  clampToBounds,
  fireWeapon,
  getTurretSpec,
  getWeaponSpec,
  type Projectile,
  type TurretVariant,
  type WeaponId,
  type WeaponRender,
} from "../weapons";
import type { PlaygroundViewport } from "./viewport";
import type { DebugTeam, WeaponsGuiState } from "./weapons-gui";
import { launcherPoint, MARKER_COUNT, turretMountPoint, worldBounds, type ShotMarker } from "./weapons-scene";

/** 调试页的控件操作：由 Babylon GUI 面板交互触发 */
export interface WeaponsActions {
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

/** 调试页的控件状态与操作 */
export interface WeaponsDebug {
  state: WeaponsGuiState;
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

const DEFAULT_CONFIG = {
  weapon: "shell" as WeaponId,
  turret: "heavy" as TurretVariant,
  team: "blue" as DebugTeam,
  salvo: 3,
  bend: 0.12,
  showPath: true,
  showTrail: true,
  showTarget: false,
  autoFire: false,
};

export function useWeaponsDebug(viewport: PlaygroundViewport | null): WeaponsDebug {
  const renderRef = useRef<WeaponRender | null>(null);
  const particleFxRef = useRef<ParticleFx | null>(null);
  const projectilesRef = useRef<Projectile[]>([]);
  const markersRef = useRef<ShotMarker[]>([]);
  const timeRef = useRef(0);
  const recoilRef = useRef(0);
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

  // 向目标点开火：距离随机抖动，并触发与主游戏共用的炮口焰粒子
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
    if (isCannon) {
      targetAimRef.current = clamp(rawAngle, -DEFAULT_TURRET_HALF_ARC, DEFAULT_TURRET_HALF_ARC);
      recoilRef.current = 1;
    }
    const bounds = worldBounds(world);
    const scale = 1 + (Math.random() * 2 - 1) * distanceJitter;
    const aim = clampToBounds({ x: from.x + dx * scale, y: from.y + dy * scale }, bounds);
    const turretSpec = isCannon ? getTurretSpec(turret) : null;
    const projectiles = fireWeapon(weapon, { ...from, vx: 0, vy: 0 }, from, aim, {
      salvo,
      damage: turretSpec?.damage,
      range: turretSpec?.range,
      bend: isCannon ? bend : 0,
      bounds,
      onMuzzle: (point) => emitBurst(point.x, point.y, spec.muzzleParticles, spec.muzzleColor),
    });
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
      onTurretChange: (turret) => setConfig((c) => ({ ...c, turret })),
      onTeamChange: (team) => setConfig((c) => ({ ...c, team })),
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
    projectilesRef,
    markersRef,
    timeRef,
    recoilRef,
    targetAimRef,
    fireAt,
  };
}
