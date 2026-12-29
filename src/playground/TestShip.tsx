import { useCallback, useEffect, useRef, useState } from "react";
import type { Engine, FreeCamera, Scene } from "@babylonjs/core";
import { useTranslation } from "react-i18next";
import {
  adjustCameraTilt,
  applyZoomToCamera,
  createBabylonScene,
  enterOverviewForOrbitDrag,
  getCameraHeading,
  getCameraViewMode,
  getViewHeight,
  resetCameraTilt,
  setCameraBaseSize,
  setCameraViewMode,
  setZoom,
  subscribeCameraViewMode,
  updateCameraViewMode,
  zoomBy,
  type CameraViewMode,
} from "../babylon";
import { createOceanSurface, type OceanSurface } from "../expanse";
import { screenToWorld, setCameraFocus } from "../game/camera-focus";
import { resolveCollisions } from "../game/collision";
import { issueSelectionSail } from "../game/movement";
import { RestrictAreaImpl } from "../game/RestrictAreaImpl";
import { bindAttackKey, bindPointerInput, ShipSelection } from "../game/selection";
import { H, W } from "../game/utils";
import type { MapZone } from "../map/types";
import { createShip, getTeamColors, type Ship } from "../ship/index";
import type { ShipMotionTarget } from "../ship/ship";
import { createShipHudLayer, type ShipHudLayer } from "../ship/hud";
import { createShipVisual, disposeShipVisual, syncShipVisual, type ShipVisual } from "../ship/render-visual";
import { getShipClassIds, getShipClassSpec, hasShipClass, type ShipClassId } from "../ship/ship-class";
import { shiftHue } from "../ship/ship-manager";
import { usePreventContextMenu } from "../hooks/use-prevent-context-menu";
import Model from "../components/Model";
import {
  createShipGui,
  type SelectedShipSnapshot,
  type ShipClassFilter,
  type ShipGuiHandle,
  type ShipGuiState,
  type ShipOceanMode,
  type ShipTeamFilter,
} from "./ship-gui";
import { playgroundWorldView, resizePlaygroundScene, usePlaygroundViewport, type PlaygroundViewport } from "./viewport";
import "./playground.css";

// 渲染分组：海面在最底层
const RG_OCEAN = 0;
// 调试页至少显示 1600 x 900 的世界区域（与主游戏基准视口一致）
const DEMO_VIEW = { width: 1600, height: 900 };
// 左侧 Babylon GUI 面板占 ~330px，把舰队与限制区整体向右偏移，避免被面板遮挡
const FORMATION_OFFSET_X = 160;
const DEMO_CENTER_X = W / 2 + FORMATION_OFFSET_X;
const DEMO_CENTER_Y = H / 2;
const DEMO_ZONE_W = 580;
const DEMO_ZONE_H = 800;
const DEMO_ZONE_GAP = 60;

// 中键旋转 / 滚轮缩放参数（与主游戏及海洋调试页一致）
const MIDDLE_ORBIT_YAW_SENSITIVITY = 0.0034;
const MIDDLE_ORBIT_PITCH_SENSITIVITY = 0.0028;
const MIDDLE_DRAG_DEADZONE_PX = 4;
const MIDDLE_DBLCLICK_MS = 320;
const WHEEL_ZOOM_SENSITIVITY = 0.0012;

// 演示模拟伤害数值
const DEMO_DAMAGE = 25;

const demoZone = (id: string, team: "red" | "blue", minX: number, maxX: number, spawn: { x: number; y: number }): MapZone => ({
  id,
  team,
  bounds: { minX, maxX, minY: DEMO_CENTER_Y - DEMO_ZONE_H / 2, maxY: DEMO_CENTER_Y + DEMO_ZONE_H / 2 },
  spawn,
});

const DEMO_ZONES: MapZone[] = [
  demoZone("demo-red", "red", DEMO_CENTER_X - DEMO_ZONE_GAP / 2 - DEMO_ZONE_W, DEMO_CENTER_X - DEMO_ZONE_GAP / 2, {
    x: DEMO_CENTER_X - DEMO_ZONE_GAP / 2 - DEMO_ZONE_W * 0.5,
    y: DEMO_CENTER_Y,
  }),
  demoZone("demo-blue", "blue", DEMO_CENTER_X + DEMO_ZONE_GAP / 2, DEMO_CENTER_X + DEMO_ZONE_GAP / 2 + DEMO_ZONE_W, {
    x: DEMO_CENTER_X + DEMO_ZONE_GAP / 2 + DEMO_ZONE_W * 0.5,
    y: DEMO_CENTER_Y,
  }),
];

function preventMiddleDown(event: MouseEvent): void {
  if (event.button === 1) event.preventDefault();
}

function bindShipCameraEvents(
  canvas: HTMLCanvasElement,
  scene: Scene,
  gui: ShipGuiHandle,
  onWorldCursor: (point: { x: number; y: number }) => void,
  oceanSurface: OceanSurface,
): () => void {
  const toWorld = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return screenToWorld(scene, clientX, clientY, rect);
  };

  let pointerDown = false;
  let dragActive = false;
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastY = 0;
  let lastMiddleClickAt = 0;

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 1 || gui.isPointerOver()) return;
    if (event.cancelable) event.preventDefault();
    pointerDown = true;
    dragActive = false;
    startX = event.clientX;
    startY = event.clientY;
    lastX = event.clientX;
    lastY = event.clientY;
  };

  const onPointerMove = (event: PointerEvent) => {
    if (pointerDown) {
      if (!dragActive) {
        if (Math.hypot(event.clientX - startX, event.clientY - startY) < MIDDLE_DRAG_DEADZONE_PX) return;
        dragActive = true;
        enterOverviewForOrbitDrag();
        lastX = event.clientX;
        lastY = event.clientY;
        return;
      }
      const dx = event.clientX - lastX;
      const dy = event.clientY - lastY;
      lastX = event.clientX;
      lastY = event.clientY;
      adjustCameraTilt(dx * MIDDLE_ORBIT_YAW_SENSITIVITY, -dy * MIDDLE_ORBIT_PITCH_SENSITIVITY);
      return;
    }

    if (event.target !== canvas) return;
    const point = toWorld(event.clientX, event.clientY);
    if (point) onWorldCursor(point);
  };

  const onPointerUp = (event: PointerEvent) => {
    if (!pointerDown || event.button !== 1) return;
    if (!dragActive) {
      const now = performance.now();
      if (now - lastMiddleClickAt <= MIDDLE_DBLCLICK_MS) {
        resetCameraTilt();
        lastMiddleClickAt = 0;
      } else {
        lastMiddleClickAt = now;
      }
    }
    pointerDown = false;
    dragActive = false;
  };

  const onCancel = () => {
    pointerDown = false;
    dragActive = false;
  };

  const onWheel = (event: WheelEvent) => {
    if (gui.isPointerOver()) return;
    if (event.cancelable) event.preventDefault();
    zoomBy(Math.exp(-event.deltaY * WHEEL_ZOOM_SENSITIVITY));
    if (scene.activeCamera) {
      applyZoomToCamera(scene.activeCamera as FreeCamera);
    }
    oceanSurface.setViewHeight(getViewHeight());
  };

  canvas.addEventListener("mousedown", preventMiddleDown);
  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("auxclick", preventMiddleDown);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  globalThis.addEventListener("pointermove", onPointerMove);
  globalThis.addEventListener("pointerup", onPointerUp);
  globalThis.addEventListener("pointercancel", onCancel);
  globalThis.addEventListener("blur", onCancel);

  return () => {
    canvas.removeEventListener("mousedown", preventMiddleDown);
    canvas.removeEventListener("pointerdown", onPointerDown);
    canvas.removeEventListener("auxclick", preventMiddleDown);
    canvas.removeEventListener("wheel", onWheel);
    globalThis.removeEventListener("pointermove", onPointerMove);
    globalThis.removeEventListener("pointerup", onPointerUp);
    globalThis.removeEventListener("pointercancel", onCancel);
    globalThis.removeEventListener("blur", onCancel);
  };
}

const BUILTIN_DISPLAY_NAMES: Record<string, { red: { name: string; nameKey: string }; blue: { name: string; nameKey: string } }> = {
  torpedoBoat: { red: { name: "红-鱼雷艇", nameKey: "shipHud.names.redTb" }, blue: { name: "蓝-鱼雷艇", nameKey: "shipHud.names.blueTb" } },
  frigate: { red: { name: "红-护航舰", nameKey: "shipHud.names.redFf" }, blue: { name: "蓝-护航舰", nameKey: "shipHud.names.blueFf" } },
  destroyer: { red: { name: "红-驱逐舰", nameKey: "shipHud.names.redDd" }, blue: { name: "蓝-驱逐舰", nameKey: "shipHud.names.blueDd" } },
  lightCruiser: { red: { name: "红-轻巡洋舰", nameKey: "shipHud.names.redCl" }, blue: { name: "蓝-轻巡洋舰", nameKey: "shipHud.names.blueCl" } },
  heavyCruiser: { red: { name: "红-重巡洋舰", nameKey: "shipHud.names.redCa" }, blue: { name: "蓝-重巡洋舰", nameKey: "shipHud.names.blueCa" } },
};

function getShipDisplayName(classId: ShipClassId, team: "red" | "blue", t: (key: string) => string): { name: string; nameKey?: string } {
  const builtin = BUILTIN_DISPLAY_NAMES[classId];
  if (builtin) return builtin[team];
  const spec = getShipClassSpec(classId);
  const className = spec.name ?? t(spec.nameKey);
  const prefix = team === "red" ? t("ship.teamRed") : t("ship.teamBlue");
  return { name: `${prefix}-${className}` };
}

function createFilteredShips(classFilter: ShipClassFilter, teamFilter: ShipTeamFilter, hueOffset: number, t: (key: string) => string): Ship[] {
  const allClasses = getShipClassIds();
  const classes: ShipClassId[] = classFilter === "all" ? allClasses : [classFilter];
  const teams: ("red" | "blue")[] = teamFilter === "both" ? ["red", "blue"] : [teamFilter];
  const result: Ship[] = [];

  for (const team of teams) {
    const dir = team === "red" ? 1 : -1;
    const baseColors = getTeamColors(team);
    const light = shiftHue(baseColors.light, hueOffset);
    const dark = shiftHue(baseColors.dark, hueOffset);
    const isSingleTeam = teams.length === 1;
    const centerX = isSingleTeam
      ? DEMO_CENTER_X
      : team === "red"
        ? DEMO_CENTER_X - DEMO_ZONE_GAP / 2 - DEMO_ZONE_W * 0.5
        : DEMO_CENTER_X + DEMO_ZONE_GAP / 2 + DEMO_ZONE_W * 0.5;
    const count = classes.length;
    const spacingY = count <= 1 ? 0 : Math.min(260, (DEMO_ZONE_H - 220) / (count - 1));
    const startY = DEMO_CENTER_Y - (spacingY * (count - 1)) / 2;

    for (let i = 0; i < count; i++) {
      const classId = classes[i];
      const { name, nameKey } = getShipDisplayName(classId, team, t);
      const isLarge = classId === "destroyer" || classId === "lightCruiser" || classId === "heavyCruiser";
      const xOffset = count > 1 && !isSingleTeam && !isLarge ? (i % 2 === 0 ? -70 : 60) * dir : 0;
      result.push(
        createShip({
          shipClass: classId,
          team,
          light,
          dark,
          name,
          nameKey,
          x: centerX + xOffset,
          y: startY + i * spacingY,
          dir,
        }),
      );
    }
  }

  return result;
}

function snapshotSelectedShip(selection: ShipSelection): SelectedShipSnapshot | null {
  if (selection.count !== 1) return null;
  const ship = selection.list[0];
  if (!ship) return null;
  return {
    name: ship.name,
    team: ship.team,
    shipClass: ship.shipClass,
    hp: ship.hp,
    maxHp: ship.maxHp,
    speed: Math.hypot(ship.vx, ship.vy),
    state: ship.state,
  };
}

// F 键或模拟开火：选中的舰船向鼠标位置或前方开火（仅演示后坐力与受击）
function demoAttack(ships: readonly Ship[], selection: ShipSelection, mouse: { x: number; y: number } | null): void {
  const targets = selection.count > 0 ? selection.list : ships;
  for (const ship of targets) {
    if (ship.alive) ship.recoil = 1;
  }

  if (!mouse) return;
  let target: Ship | null = null;
  let nearest = Number.POSITIVE_INFINITY;
  for (const candidate of ships) {
    if (!candidate.alive) continue;
    const distance = (candidate.x - mouse.x) ** 2 + (candidate.y - mouse.y) ** 2;
    if (distance < nearest) {
      nearest = distance;
      target = candidate;
    }
  }
  if (target && nearest < 150 ** 2) {
    target.takeDamage(20);
    target.hitFlash = 1;
  }
}

interface ShipSceneRuntime {
  engine: Engine;
  scene: Scene;
  hudLayer: ShipHudLayer;
  oceanSurface: OceanSurface;
  restrictAreas: RestrictAreaImpl[];
  worldWidth: number;
  worldHeight: number;
}

// oxlint-disable-next-line max-lines-per-function
export default function TestShip() {
  const { t } = useTranslation();
  const tRef = useRef(t);
  tRef.current = t;

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const previewRef = useRef<HTMLElement>(null);
  const viewport = usePlaygroundViewport(previewRef);
  const viewportRef = useRef<PlaygroundViewport | null>(viewport);
  viewportRef.current = viewport;

  usePreventContextMenu(canvasRef);

  const [classFilter, setClassFilter] = useState<ShipClassFilter>(() => {
    const q = new URLSearchParams(globalThis.location.search).get("class");
    return q && hasShipClass(q) ? q : "all";
  });
  const [teamFilter, setTeamFilter] = useState<ShipTeamFilter>("both");
  const [shipSize, setShipSize] = useState(1);
  const [hueOffset, setHueOffset] = useState(0);
  const [teamTintScale, setTeamTintScale] = useState(1);
  const [grayBrightness, setGrayBrightness] = useState(1);
  const [oceanMode, setOceanMode] = useState<ShipOceanMode>("shallow");
  const [showRestrictArea, setShowRestrictArea] = useState(true);
  const [paused, setPaused] = useState(false);
  const [cameraMode, setCameraModeState] = useState<CameraViewMode>(() => getCameraViewMode());
  const [restrictError, setRestrictError] = useState<string | null>(null);
  const [showRestrictError, setShowRestrictError] = useState(false);
  const [sceneState, setSceneState] = useState<Scene | null>(null);

  const runtimeRef = useRef<ShipSceneRuntime | null>(null);
  const guiRef = useRef<ShipGuiHandle | null>(null);
  const shipsRef = useRef<Ship[]>([]);
  const visualsRef = useRef<Map<Ship, ShipVisual>>(new Map());
  const mouseRef = useRef<{ x: number; y: number } | null>(null);
  const timeRef = useRef(0);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const oceanModeRef = useRef(oceanMode);
  oceanModeRef.current = oceanMode;
  const showRestrictRef = useRef(showRestrictArea);
  showRestrictRef.current = showRestrictArea;
  const classFilterRef = useRef(classFilter);
  classFilterRef.current = classFilter;
  const teamFilterRef = useRef(teamFilter);
  teamFilterRef.current = teamFilter;
  const shipSizeRef = useRef(shipSize);
  shipSizeRef.current = shipSize;
  const hueOffsetRef = useRef(hueOffset);
  hueOffsetRef.current = hueOffset;
  const teamTintScaleRef = useRef(teamTintScale);
  teamTintScaleRef.current = teamTintScale;
  const grayBrightnessRef = useRef(grayBrightness);
  grayBrightnessRef.current = grayBrightness;
  const cameraModeRef = useRef(cameraMode);
  cameraModeRef.current = cameraMode;

  const selectionRef = useRef<ShipSelection | null>(null);

  const syncGui = useCallback(() => {
    const gui = guiRef.current;
    const selection = selectionRef.current;
    if (!gui || !selection) return;
    const ships = shipsRef.current;
    let aliveCount = 0;
    for (const s of ships) {
      if (s.alive) aliveCount += 1;
    }
    const state: ShipGuiState = {
      classFilter: classFilterRef.current,
      teamFilter: teamFilterRef.current,
      shipSize: shipSizeRef.current,
      hueOffset: hueOffsetRef.current,
      teamTintScale: teamTintScaleRef.current,
      grayBrightness: grayBrightnessRef.current,
      oceanMode: oceanModeRef.current,
      showRestrictArea: showRestrictRef.current,
      paused: pausedRef.current,
      cameraMode: cameraModeRef.current,
      selectedCount: selection.count,
      totalCount: ships.length,
      aliveCount,
      selectedShip: snapshotSelectedShip(selection),
    };
    gui.sync(state);
  }, []);

  if (!selectionRef.current) {
    selectionRef.current = new ShipSelection(() => syncGui());
  }

  const moveSelected = useCallback((x: number, y: number) => {
    const selection = selectionRef.current;
    if (!selection) return;
    issueSelectionSail(selection.list, x, y);
  }, []);

  const disposeShips = useCallback(() => {
    for (const visual of visualsRef.current.values()) {
      disposeShipVisual(visual);
    }
    visualsRef.current.clear();
    shipsRef.current = [];
  }, []);

  const spawnShips = useCallback(
    (nextClass: ShipClassFilter, nextTeam: ShipTeamFilter, nextSize: number, nextHueOffset: number, nextTintScale: number) => {
      const runtime = runtimeRef.current;
      const selection = selectionRef.current;
      if (!runtime || !selection) return;

      disposeShips();
      selection.clear();

      const ships = createFilteredShips(nextClass, nextTeam, nextHueOffset, (key) => tRef.current(key));
      shipsRef.current = ships;
      setRestrictError(null);

      // 单阵营居中展示时取消限制区校验，避免舰船被左右两侧限制区拒画
      const enforceZones = nextTeam === "both";
      for (const ship of ships) {
        if (enforceZones) {
          const area = runtime.restrictAreas.find((a) => a.team === ship.team);
          const err = area?.validate(ship);
          if (err) {
            setRestrictError(err);
            continue;
          }
          area?.attach(ship);
        }
        const visual = createShipVisual(ship, runtime.scene, runtime.hudLayer, nextSize, { teamTintScale: nextTintScale });
        visualsRef.current.set(ship, visual);
      }

      syncGui();
    },
    [disposeShips, syncGui],
  );

  const actionsRef = useRef({
    onClassFilterChange: (filter: ShipClassFilter) => {
      setClassFilter(filter);
    },
    onTeamFilterChange: (filter: ShipTeamFilter) => {
      setTeamFilter(filter);
    },
    onShipSizeChange: (size: number) => {
      setShipSize(size);
    },
    onHueOffsetChange: (deg: number) => {
      setHueOffset(deg);
    },
    onTeamTintScaleChange: (scale: number) => {
      setTeamTintScale(scale);
    },
    onGrayBrightnessChange: (brightness: number) => {
      setGrayBrightness(brightness);
    },
    onResetColors: () => {
      setHueOffset(0);
      setTeamTintScale(1);
      setGrayBrightness(1);
    },
    onOceanModeChange: (mode: ShipOceanMode) => {
      setOceanMode(mode);
    },
    onToggleRestrictArea: () => {
      setShowRestrictArea((v) => !v);
    },
    onTogglePaused: () => {
      setPaused((v) => !v);
    },
    onSelectAll: () => {
      selectionRef.current?.selectMany(shipsRef.current);
      syncGui();
    },
    onClearSelection: () => {
      selectionRef.current?.clear();
      syncGui();
    },
    onDamageSelected: () => {
      const selection = selectionRef.current;
      const targets = selection && selection.count > 0 ? selection.list : shipsRef.current;
      for (const ship of targets) {
        if (!ship.alive) continue;
        ship.takeDamage(DEMO_DAMAGE);
        ship.hitFlash = 1;
      }
      syncGui();
    },
    onFireDemo: () => {
      const selection = selectionRef.current;
      if (selection) demoAttack(shipsRef.current, selection, mouseRef.current);
    },
    onHealAll: () => {
      const hasDead = shipsRef.current.some((s) => !s.alive);
      if (hasDead) {
        spawnShips(classFilterRef.current, teamFilterRef.current, shipSizeRef.current, hueOffsetRef.current, teamTintScaleRef.current);
        return;
      }
      for (const ship of shipsRef.current) {
        ship.hp = ship.maxHp;
      }
      syncGui();
    },
    onReset: () => {
      spawnShips(classFilterRef.current, teamFilterRef.current, shipSizeRef.current, hueOffsetRef.current, teamTintScaleRef.current);
    },
    onCameraModeChange: (mode: CameraViewMode) => {
      setCameraViewMode(mode);
    },
    onResetTilt: () => {
      resetCameraTilt();
    },
  });
  actionsRef.current.onHealAll = () => {
    const hasDead = shipsRef.current.some((s) => !s.alive);
    if (hasDead) {
      spawnShips(classFilterRef.current, teamFilterRef.current, shipSizeRef.current, hueOffsetRef.current, teamTintScaleRef.current);
      return;
    }
    for (const ship of shipsRef.current) {
      ship.hp = ship.maxHp;
    }
    syncGui();
  };
  actionsRef.current.onReset = () => {
    spawnShips(classFilterRef.current, teamFilterRef.current, shipSizeRef.current, hueOffsetRef.current, teamTintScaleRef.current);
  };

  useEffect(() => {
    if (restrictError) setShowRestrictError(true);
  }, [restrictError]);

  const ready = viewport !== null;

  useEffect(() => {
    if (!ready) return;
    const canvas = canvasRef.current;
    const initial = viewportRef.current;
    const selection = selectionRef.current;
    if (!canvas || !initial || !selection) return;

    const worldView = playgroundWorldView(initial, DEMO_VIEW);
    setCameraViewMode("ortho");
    resetCameraTilt();
    setCameraBaseSize(worldView.width, worldView.height);
    setZoom(1);
    setCameraModeState(getCameraViewMode());
    const babylon = createBabylonScene({
      canvas,
      clearColor: [0.04, 0.17, 0.27, 1],
      width: worldView.width,
      height: worldView.height,
    });
    const scene = babylon.scene;
    setSceneState(scene);
    setCameraFocus(W / 2, H / 2);

    const hudLayer = createShipHudLayer(scene, initial.width);
    const oceanSurface = createOceanSurface({
      scene,
      kind: oceanModeRef.current === "deep" ? "deep" : "shallow",
      worldWidth: worldView.width,
      worldHeight: worldView.height,
      viewHeight: worldView.height,
      segmentsX: Math.max(64, Math.round(worldView.width / 8)),
      segmentsY: Math.max(36, Math.round(worldView.height / 8)),
      outerMargin: 2400,
      renderingGroupId: RG_OCEAN,
    });
    oceanSurface.mesh.setEnabled(oceanModeRef.current !== "off");

    const restrictAreas = DEMO_ZONES.map((zone) => new RestrictAreaImpl(zone));
    for (const area of restrictAreas) {
      area.draw(scene);
      area.line?.setEnabled(showRestrictRef.current && teamFilterRef.current === "both");
    }

    runtimeRef.current = {
      engine: babylon.engine,
      scene,
      hudLayer,
      oceanSurface,
      restrictAreas,
      worldWidth: worldView.width,
      worldHeight: worldView.height,
    };

    const gui = createShipGui(
      scene,
      {
        classFilter: classFilterRef.current,
        teamFilter: teamFilterRef.current,
        shipSize: shipSizeRef.current,
        hueOffset: hueOffsetRef.current,
        teamTintScale: teamTintScaleRef.current,
        grayBrightness: grayBrightnessRef.current,
        oceanMode: oceanModeRef.current,
        showRestrictArea: showRestrictRef.current,
        paused: pausedRef.current,
        cameraMode: cameraModeRef.current,
        selectedCount: 0,
        totalCount: 0,
        aliveCount: 0,
        selectedShip: null,
      },
      {
        t: (key) => tRef.current(key),
        onClassFilterChange: (f) => actionsRef.current.onClassFilterChange(f),
        onTeamFilterChange: (f) => actionsRef.current.onTeamFilterChange(f),
        onShipSizeChange: (s) => actionsRef.current.onShipSizeChange(s),
        onHueOffsetChange: (d) => actionsRef.current.onHueOffsetChange(d),
        onTeamTintScaleChange: (s) => actionsRef.current.onTeamTintScaleChange(s),
        onGrayBrightnessChange: (b) => actionsRef.current.onGrayBrightnessChange(b),
        onResetColors: () => actionsRef.current.onResetColors(),
        onOceanModeChange: (m) => actionsRef.current.onOceanModeChange(m),
        onToggleRestrictArea: () => actionsRef.current.onToggleRestrictArea(),
        onTogglePaused: () => actionsRef.current.onTogglePaused(),
        onSelectAll: () => actionsRef.current.onSelectAll(),
        onClearSelection: () => actionsRef.current.onClearSelection(),
        onDamageSelected: () => actionsRef.current.onDamageSelected(),
        onFireDemo: () => actionsRef.current.onFireDemo(),
        onHealAll: () => actionsRef.current.onHealAll(),
        onReset: () => actionsRef.current.onReset(),
        onCameraModeChange: (m) => actionsRef.current.onCameraModeChange(m),
        onResetTilt: () => actionsRef.current.onResetTilt(),
      },
    );
    guiRef.current = gui;

    spawnShips(classFilterRef.current, teamFilterRef.current, shipSizeRef.current, hueOffsetRef.current, teamTintScaleRef.current);

    const unbindPointer = bindPointerInput(scene, selection, {
      onMove: (x, y) => {
        if (gui.isPointerOver()) return;
        moveSelected(x, y);
      },
    });
    bindAttackKey(scene, () => demoAttack(shipsRef.current, selection, mouseRef.current));

    const unsubscribeCameraMode = subscribeCameraViewMode((mode) => {
      setCameraModeState(mode);
    });

    const unbindCameraEvents = bindShipCameraEvents(
      canvas,
      scene,
      gui,
      (point) => {
        mouseRef.current = point;
      },
      oceanSurface,
    );

    let last = performance.now();
    let frames = 0;
    babylon.engine.runRenderLoop(() => {
      const now = performance.now();
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;

      if (!pausedRef.current) {
        timeRef.current += dt;
      }
      if (oceanSurface.mesh.isEnabled()) {
        oceanSurface.refresh(timeRef.current, 0, 0, getCameraHeading());
      }
      for (const area of restrictAreas) area.update(pausedRef.current ? 0 : dt);

      selection.retain(shipsRef.current);
      if (!pausedRef.current) {
        for (const ship of shipsRef.current) ship.update(dt);
        // 运行时均为 ShipImpl，物理求解边界提升为 ShipMotionTarget（与 Game.ts 一致）
        resolveCollisions(shipsRef.current as unknown as ShipMotionTarget[], null);
      }
      for (const ship of shipsRef.current) {
        const visual = visualsRef.current.get(ship);
        const selected = selection.has(ship);
        const pinStateBubble = (selected && selection.count === 1) || selection.isHovered(ship);
        if (visual) {
          syncShipVisual(ship, visual, selected, scene, pinStateBubble);
          const bright = grayBrightnessRef.current;
          if (Math.abs(bright - 1) > 0.005) {
            visual.material.diffuseColor.scaleInPlace(bright);
            for (const mat of visual.turretMaterials) {
              mat.diffuseColor.scaleInPlace(bright);
            }
          }
        }
      }

      updateCameraViewMode(scene.activeCamera as FreeCamera | null, W / 2, H / 2, dt);
      scene.render();

      frames += 1;
      // 定期同步选中舰船实时状态（血量/速度/AI 状态）到 Babylon GUI
      if (frames % 12 === 0) syncGui();
    });

    return () => {
      unbindCameraEvents();
      unsubscribeCameraMode();
      unbindPointer();
      disposeShips();
      for (const area of restrictAreas) area.dispose();
      gui.dispose();
      guiRef.current = null;
      hudLayer.dispose();
      babylon.dispose();
      runtimeRef.current = null;
      setSceneState(null);
      setRestrictError(null);
    };
  }, [ready, disposeShips, moveSelected, spawnShips, syncGui]);

  // 切换展示舰种 / 阵营 / 缩放 / 颜色参数时仅重建舰船对象，不重建引擎和海面
  useEffect(() => {
    if (!runtimeRef.current) return;
    spawnShips(classFilter, teamFilter, shipSize, hueOffset, teamTintScale);
  }, [classFilter, teamFilter, shipSize, hueOffset, teamTintScale, spawnShips]);

  // 切换海面模式
  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime) return;
    if (oceanMode === "off") {
      runtime.oceanSurface.mesh.setEnabled(false);
    } else {
      runtime.oceanSurface.mesh.setEnabled(true);
      runtime.oceanSurface.setKind(oceanMode);
    }
    syncGui();
  }, [oceanMode, syncGui]);

  // 切换限制区显示（仅双阵营模式显示）
  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime) return;
    const visible = showRestrictArea && teamFilter === "both";
    for (const area of runtime.restrictAreas) {
      area.line?.setEnabled(visible);
    }
    syncGui();
  }, [showRestrictArea, teamFilter, syncGui]);

  // 同步暂停 / 镜头 / 明度状态到 GUI
  useEffect(() => {
    syncGui();
  }, [paused, cameraMode, grayBrightness, syncGui]);

  // 窗口变化时只调整相机 / 海面 / HUD 尺寸
  useEffect(() => {
    if (!viewport) return;
    const runtime = runtimeRef.current;
    if (!runtime) return;

    const world = resizePlaygroundScene(runtime.engine, runtime.scene, viewport, DEMO_VIEW);
    setCameraBaseSize(world.width, world.height);
    runtime.hudLayer.setViewportWidth(viewport.width);
    runtime.oceanSurface.setViewHeight(world.height);
    runtime.oceanSurface.mesh.scaling.set(world.width / runtime.worldWidth, world.height / runtime.worldHeight, 1);
    runtime.worldWidth = world.width;
    runtime.worldHeight = world.height;
  }, [viewport]);

  return (
    <div className="playground">
      <div className="playground-body">
        <section className="playground-preview" ref={previewRef}>
          <canvas ref={canvasRef} className="playground-canvas" />
        </section>
      </div>
      <Model
        scene={sceneState}
        open={showRestrictError}
        title={t("ship.restrictErrorTitle")}
        message={restrictError ?? ""}
        actions={[
          {
            label: t("ship.restrictErrorButton"),
            onClick: () => {
              setShowRestrictError(false);
            },
          },
        ]}
      />
    </div>
  );
}
