import { useEffect, useRef } from "react";
import type { Mesh, Scene } from "@babylonjs/core";
import { useTranslation } from "react-i18next";
import { createBabylonScene } from "../babylon";
import { createParticleFx } from "../game/particle-fx";
import { createWeaponRender, getWeaponSpec } from "../weapons";
import { usePlaygroundViewport, type PlaygroundViewport } from "./viewport";
import { useWeaponsDebug } from "./use-weapons-debug";
import { createWeaponsGui, type WeaponsGuiHandle } from "./weapons-gui";
import {
  bindWeaponsCanvasEvents,
  createAimMesh,
  createLauncherMesh,
  createMarkerPool,
  createPreviewTurret,
  createWeaponsCameraRig,
  stepWeaponsFrame,
  type WeaponsCameraRig,
} from "./weapons-scene";
import { createDebugTargetShip, type DebugTargetShip } from "./weapons-target";
import "./playground.css";
import "./TestWeapons.css";

// 武器调试页：控制面板与右上角 FPS 均由 Babylon GUI 渲染，
// 便于不启动整局对战就单独调试炮弹曲射、鱼雷齐射与公共火炮模型。
// oxlint-disable-next-line max-lines-per-function
export default function TestWeapons() {
  const { t } = useTranslation();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const previewRef = useRef<HTMLElement>(null);
  const viewport = usePlaygroundViewport(previewRef);
  const viewportRef = useRef<PlaygroundViewport | null>(viewport);
  viewportRef.current = viewport;
  const {
    state,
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
  } = useWeaponsDebug(viewport);
  const stateRef = useRef(state);
  stateRef.current = state;
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const tRef = useRef(t);
  tRef.current = t;

  const launcherRef = useRef<Mesh | null>(null);
  const targetShipRef = useRef<DebugTargetShip | null>(null);
  const guiRef = useRef<WeaponsGuiHandle | null>(null);
  const cameraRigRef = useRef<WeaponsCameraRig | null>(null);
  const elevationRadRef = useRef(0.12);
  const autoFireTimerRef = useRef(0);
  const lastCursorRef = useRef<{ x: number; y: number } | null>(null);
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

    const cameraRig = createWeaponsCameraRig(thisScene, viewport);
    cameraRig.setView(stateRef.current.cameraView);
    cameraRigRef.current = cameraRig;

    const gui = createWeaponsGui(thisScene, stateRef.current, {
      t: (key) => tRef.current(key),
      onWeaponChange: (w) => actionsRef.current.onWeaponChange(w),
      onTurretChange: (v) => actionsRef.current.onTurretChange(v),
      onTeamChange: (team) => actionsRef.current.onTeamChange(team),
      onCameraViewChange: (view) => actionsRef.current.onCameraViewChange(view),
      onAutoElevationToggle: (auto) => actionsRef.current.onAutoElevationToggle(auto),
      onElevationChange: (deg) => actionsRef.current.onElevationChange(deg),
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

      const next = stepWeaponsFrame({
        dt,
        viewport,
        state: stateRef.current,
        gui,
        targetShip: targetShipRef.current,
        lastCursor: lastCursorRef.current,
        autoFireTimer: autoFireTimerRef.current,
        turretAngle: turretAngleRef.current,
        elevationRad: elevationRadRef.current,
        barrelRecoils: barrelRecoilsRef.current,
        pendingKicks: pendingKicksRef.current,
        targetAim: targetAimRef.current,
        time: timeRef.current,
        projectiles: projectilesRef.current,
        markers: markersRef.current,
        markerPool,
        previewTurret: previewTurretRef.current,
        weaponRender,
        particleFx,
        fireAt,
        onHit,
      });
      autoFireTimerRef.current = next.autoFireTimer;
      turretAngleRef.current = next.turretAngle;
      elevationRadRef.current = next.elevationRad;

      thisScene.render();

      frames += 1;
      // 弹药统计限流，避免每帧触发 React 重渲染
      if (frames % 15 === 0) onLiveChange(projectilesRef.current.length);
    });

    const unbindEvents = bindWeaponsCanvasEvents({
      scene: thisScene,
      canvas,
      viewport,
      gui,
      aimMesh,
      isCannon: () => weaponKindRef.current === "cannon",
      onFire: (point) => fireAt(point),
      onAimUpdate: (point, clampedAngle) => {
        lastCursorRef.current = point;
        if (clampedAngle !== null) targetAimRef.current = clampedAngle;
      },
    });

    return () => {
      unbindEvents();
      cameraRig.dispose();
      cameraRigRef.current = null;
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
  }, [
    fireAt,
    onHit,
    onLiveChange,
    particleFxRef,
    previewTurretRef,
    turretAngleRef,
    projectilesRef,
    markersRef,
    timeRef,
    barrelRecoilsRef,
    pendingKicksRef,
    targetAimRef,
    renderRef,
    viewport,
  ]);

  useEffect(() => {
    guiRef.current?.sync(state);
  }, [state]);

  useEffect(() => {
    cameraRigRef.current?.setView(state.cameraView);
  }, [state.cameraView]);

  useEffect(() => {
    const scene = sceneRef.current;
    const currentViewport = viewportRef.current;
    if (!scene || !currentViewport) return;
    const isCannon = getWeaponSpec(state.weapon).kind === "cannon";
    launcherRef.current?.dispose();
    launcherRef.current = isCannon ? null : createLauncherMesh(scene, state.weapon, currentViewport);
    previewTurretRef.current?.dispose();
    previewTurretRef.current = isCannon ? createPreviewTurret(scene, state.turret, state.team, currentViewport) : null;
    if (previewTurretRef.current) {
      previewTurretRef.current.setAimAngle(turretAngleRef.current);
      previewTurretRef.current.setElevation(elevationRadRef.current);
    }
  }, [state.weapon, state.turret, state.team, previewTurretRef, turretAngleRef]);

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
