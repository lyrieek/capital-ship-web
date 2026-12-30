import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { PointerEventTypes, type Scene, type FreeCamera } from "@babylonjs/core";
import { useTranslation } from "react-i18next";
import { getGameInstance, initializeGame, getRestrictAreas, getGameSpeedMultiplier, clearGameInstance, toggleAutoTorpedoEnabled } from "../game/Game";
import { endPerfFrame, recordSimSample } from "../game/perf";
import { disposeRender, getShipSelection, initRender, resizeRender, renderGame, getRestrictError } from "../game/render";
import { panCameraBy, scenePointToWorld, getCameraFocus, setCameraFocus } from "../game/camera-focus";
import { clearHudToast, showHudToast } from "../game/hud-toast";
import { cancelTorpedoAim, confirmTorpedoAim, enterTorpedoAim, isTorpedoAiming } from "../game/torpedo-aim";
import type { Ship } from "../ship/ship";
import { setTerrainField } from "../terrain";
import { getOceanKind, setOceanKind } from "../expanse";
import {
  adjustCameraHeading,
  adjustCameraTilt,
  adjustShipCameraDistance,
  applyZoomToCamera,
  enterOverviewForOrbitDrag,
  getCameraHeading,
  getMsaaEnabled,
  getShipCameraTarget,
  getZoom,
  isShipFreeLook,
  resetCameraTilt,
  setCameraViewMode,
  setShipCameraTarget,
  subscribeMsaaEnabled,
  toggleShipFreeLook,
  zoomBy,
} from "../babylon";
import { bindAttackKey } from "../game/selection";
import { isHudControlHovered, isUiBlocking } from "../game/ui-state";
import { W, H } from "../game/utils";
import { MIN_VIEW_H, MIN_VIEW_W } from "../game/world";
import { fitViewport, type ViewportSize } from "../game/viewport";
import { usePreventContextMenu } from "../hooks/use-prevent-context-menu";
import { getMap, getMaps, type GameMap } from "../map";
import {
  createFleetShips,
  createRandomFleetSelection,
  DEFAULT_FLEET_SCALE,
  generateRandomTeamFleet,
  getFleetBudget,
  type FleetScale,
  type FleetSelection,
  type FleetShips,
  type FleetTeam,
} from "../game/fleet";
import type { HpTimelineSnapshot, ShipBattleRecord } from "../game/BattleRecord";
import Hud from "./Hud";
import MapSelect from "./MapSelect";
import BattleResult from "./BattleResult";
import PausePanel from "./PausePanel";
import Minimap from "./Minimap";
import Model from "./Model";

// Keyboard viewport panning: WASD and arrow keys, in world units per second.
const PAN_KEYS = new Set(["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"]);
const CODE_TO_KEY: Record<string, string> = {
  KeyW: "w",
  KeyA: "a",
  KeyS: "s",
  KeyD: "d",
  KeyE: "e",
  KeyV: "v",
  KeyT: "t",
  ArrowUp: "arrowup",
  ArrowDown: "arrowdown",
  ArrowLeft: "arrowleft",
  ArrowRight: "arrowright",
  Escape: "escape",
  Pause: "pause",
  F2: "f2",
  ShiftLeft: "shift",
  ShiftRight: "shift",
};
const NO_TORPEDO_TOAST_THROTTLE_MS = 10_000;
const PAN_SPEED = 760;

function resolveShortcutKey(event: KeyboardEvent): string {
  return CODE_TO_KEY[event.code] ?? event.key.toLowerCase();
}
const KEY_ROTATE_SPEED = 1.2;
const MIDDLE_ORBIT_YAW_SENSITIVITY = 0.0034;
const MIDDLE_ORBIT_PITCH_SENSITIVITY = 0.0028;
const FREE_LOOK_YAW_SENSITIVITY = 0.0055;
const FREE_LOOK_PITCH_SENSITIVITY = 0.0042;
const MIDDLE_DRAG_DEADZONE_PX = 4;
const MIDDLE_DBLCLICK_MS = 320;

function preventMiddleMouseDown(event: MouseEvent): void {
  if (event.button === 1) event.preventDefault();
}

function attachMiddleTiltControls(canvas: HTMLCanvasElement): () => void {
  let pointerDown = false;
  let dragActive = false;
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastY = 0;
  let freeLookLastX: number | null = null;
  let freeLookLastY: number | null = null;
  let lastMiddleClickAt = 0;

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 1 || isUiBlocking()) return;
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

    if (!getShipCameraTarget() || !isShipFreeLook() || isUiBlocking() || isHudControlHovered()) {
      freeLookLastX = null;
      freeLookLastY = null;
      return;
    }
    if (freeLookLastX === null || freeLookLastY === null) {
      freeLookLastX = event.clientX;
      freeLookLastY = event.clientY;
      return;
    }
    const dx = event.clientX - freeLookLastX;
    const dy = event.clientY - freeLookLastY;
    freeLookLastX = event.clientX;
    freeLookLastY = event.clientY;
    adjustCameraTilt(dx * FREE_LOOK_YAW_SENSITIVITY, -dy * FREE_LOOK_PITCH_SENSITIVITY);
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
    freeLookLastX = null;
    freeLookLastY = null;
  };

  canvas.addEventListener("mousedown", preventMiddleMouseDown);
  canvas.addEventListener("pointerdown", onPointerDown);
  globalThis.addEventListener("pointermove", onPointerMove);
  globalThis.addEventListener("pointerup", onPointerUp);
  globalThis.addEventListener("pointercancel", onCancel);
  globalThis.addEventListener("blur", onCancel);

  return () => {
    canvas.removeEventListener("mousedown", preventMiddleMouseDown);
    canvas.removeEventListener("pointerdown", onPointerDown);
    globalThis.removeEventListener("pointermove", onPointerMove);
    globalThis.removeEventListener("pointerup", onPointerUp);
    globalThis.removeEventListener("pointercancel", onCancel);
    globalThis.removeEventListener("blur", onCancel);
  };
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable;
}

function handleShipCameraToggle(event: KeyboardEvent, panKeys: Set<string>): void {
  if (getShipCameraTarget()) {
    event.preventDefault();
    cancelTorpedoAim();
    setShipCameraTarget(null);
    setCameraViewMode("autoOverview");
    return;
  }
  const activeSelection = getShipSelection();
  const selected = activeSelection?.list ?? [];
  if (selected.length === 1 && selected[0].alive) {
    event.preventDefault();
    setShipCameraTarget(selected[0]);
    activeSelection?.clear();
    activeSelection?.setHovered(null);
    panKeys.clear();
  }
}

function handleSelectTeamAll(event: KeyboardEvent): void {
  if (getShipCameraTarget()) return;
  const activeSelection = getShipSelection();
  const selected = activeSelection?.list ?? [];
  if (selected.length !== 1 || !selected[0].alive) return;
  const game = getGameInstance();
  if (!game) return;
  event.preventDefault();
  const { team } = selected[0];
  activeSelection?.selectMany(game.ships.filter((ship) => ship.alive && ship.team === team));
}

interface RotateKeyState {
  left: boolean;
  right: boolean;
}

function attachKeyboardControls(
  panKeys: Set<string>,
  rotateState: RotateKeyState,
  onTogglePause: (event: KeyboardEvent) => void,
  onManualTorpedo: () => void,
): () => void {
  const handleKeyDown = (event: KeyboardEvent) => {
    const key = resolveShortcutKey(event);
    if (isEditableTarget(event.target)) return;
    // Don't swallow browser shortcuts like Ctrl+D / Cmd+W.
    if (event.ctrlKey || event.metaKey || event.altKey) return;

    if (!event.repeat && (key === "escape" || key === "pause")) {
      onTogglePause(event);
      return;
    }

    if (!isUiBlocking()) {
      if (key === "shift") {
        if (panKeys.delete("a")) rotateState.left = true;
        if (panKeys.delete("d")) rotateState.right = true;
      } else if (event.shiftKey && (key === "a" || key === "d")) {
        event.preventDefault();
        panKeys.delete(key);
        if (key === "a") rotateState.left = true;
        else rotateState.right = true;
        return;
      }
    }

    if (!event.repeat && !isUiBlocking()) {
      if (key === "e") {
        handleShipCameraToggle(event, panKeys);
        return;
      }
      if (key === "v") {
        if (getShipCameraTarget()) {
          event.preventDefault();
          toggleShipFreeLook();
        }
        return;
      }
      if (key === "t") {
        event.preventDefault();
        if (event.shiftKey) {
          toggleAutoTorpedoEnabled();
        } else {
          onManualTorpedo();
        }
        return;
      }
      if (key === "f2") {
        handleSelectTeamAll(event);
        return;
      }
    }

    if (isUiBlocking() || getShipCameraTarget() || !PAN_KEYS.has(key)) return;
    event.preventDefault();
    panKeys.add(key);
  };
  const handleKeyUp = (event: KeyboardEvent) => {
    const key = resolveShortcutKey(event);
    panKeys.delete(key);
    if (key === "a") rotateState.left = false;
    if (key === "d") rotateState.right = false;
    if (key === "shift") {
      rotateState.left = false;
      rotateState.right = false;
    }
  };
  const handleBlur = () => {
    panKeys.clear();
    rotateState.left = false;
    rotateState.right = false;
  };

  globalThis.addEventListener("keydown", handleKeyDown);
  globalThis.addEventListener("keyup", handleKeyUp);
  globalThis.addEventListener("blur", handleBlur);

  return () => {
    globalThis.removeEventListener("keydown", handleKeyDown);
    globalThis.removeEventListener("keyup", handleKeyUp);
    globalThis.removeEventListener("blur", handleBlur);
    panKeys.clear();
  };
}

interface BattleStageProps {
  map: GameMap;
  fleets: FleetShips;
  enablePorts: boolean;
  onRematch: () => void;
  onChangeMap: () => void;
}

// 一场战斗：创建 Babylon 场景、驱动主循环，并在结束时提供再来一局与回港的入口。
// oxlint-disable-next-line max-lines-per-function
function BattleStage({ map, fleets, enablePorts, onRematch, onChangeMap }: BattleStageProps) {
  const { t } = useTranslation();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [scene, setScene] = useState<Scene | null>(null);
  const renderedGameRef = useRef<ReturnType<typeof getGameInstance>>(null);
  const [sceneVersion, setSceneVersion] = useState(0);
  const [msaa, setMsaa] = useState(() => getMsaaEnabled());
  const [gameOver, setGameOver] = useState(false);
  const [winnerTeam, setWinnerTeam] = useState<"red" | "blue" | null>(null);
  // 结算数据在战斗结束瞬间抓成快照，之后不再依赖随时可能被清理的 gameInstance。
  // 否则只要对局实例被清空或重建，面板就会变成空表 / 已显示的记录又消失。
  const [results, setResults] = useState<ShipBattleRecord[]>([]);
  const resultsRef = useRef<ShipBattleRecord[]>([]);
  const [hpTimeline, setHpTimeline] = useState<HpTimelineSnapshot | null>(null);
  const hpTimelineRef = useRef<HpTimelineSnapshot | null>(null);
  const [restrictError, setRestrictError] = useState<string | null>(null);
  const [showRestrictError, setShowRestrictError] = useState(false);
  const [paused, setPaused] = useState(false);
  // Refs keep the render loop's closure from going stale.
  const gameOverRef = useRef(false);
  const winnerTeamRef = useRef<"red" | "blue" | null>(null);
  const pausedRef = useRef(false);
  const showRestrictErrorRef = useRef(false);
  // Last mouse position in world coordinates, used for F-key aiming.
  const mouseRef = useRef<{ x: number; y: number }>({ x: W / 2, y: H / 2 });
  // Held WASD / arrow keys, applied every frame by the render loop.
  const panKeysRef = useRef(new Set<string>());
  // 可用空间与运行时视口：固定 16:9，最小 MIN_VIEW_W x MIN_VIEW_H。
  const fillRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<ViewportSize | null>(null);
  const [viewport, setViewport] = useState<ViewportSize | null>(null);
  const [tooSmall, setTooSmall] = useState(false);
  const [available, setAvailable] = useState({ width: 0, height: 0 });
  // 渲染循环每帧读取：窗口小于最低要求时冻结推进与绘制。
  const blockedRef = useRef(false);

  // Block the context menu so right-click fleet orders work.
  usePreventContextMenu(canvasRef);

  // 视口跟随浏览器可用空间：等比放到最大，放不下最低要求时冻结并提示。
  useEffect(() => {
    const fill = fillRef.current;
    if (!fill) return;

    const update = () => {
      const width = fill.clientWidth;
      const height = fill.clientHeight;
      const fitted = fitViewport(width, height);
      blockedRef.current = fitted === null;
      setTooSmall(fitted === null);
      setAvailable((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
      if (!fitted) return;
      viewportRef.current = fitted;
      setViewport((prev) => (prev && prev.width === fitted.width && prev.height === fitted.height ? prev : fitted));
    };

    update();
    const observer = new ResizeObserver(update);
    observer.observe(fill);
    return () => observer.disconnect();
  }, []);

  const ready = viewport !== null;

  // 订阅 HUD 的 MSAA 开关：切换时仅重建 WebGL 画布上下文，不重置当前对局
  useEffect(() => subscribeMsaaEnabled(setMsaa), []);

  // 对局生命周期：只在切换地图 / 编队时重建 Game 与地形数据
  useEffect(() => {
    // 新对局：清掉上一局的结算快照与提示状态，避免面板闪回旧记录
    clearHudToast(true);
    gameOverRef.current = false;
    winnerTeamRef.current = null;
    pausedRef.current = false;
    showRestrictErrorRef.current = false;
    resultsRef.current = [];
    hpTimelineRef.current = null;
    setGameOver(false);
    setWinnerTeam(null);
    setPaused(false);
    setShowRestrictError(false);
    setResults([]);
    setHpTimeline(null);

    // 地图决定地形摆位与限制区；initializeGame 必须在 initRender 之前完成。
    initializeGame(map, fleets, { enablePorts });

    return () => {
      renderedGameRef.current = null;
      clearGameInstance();
      setTerrainField(null);
    };
  }, [map, fleets, enablePorts]);

  // 渲染生命周期：首次拿到合法视口时创建 Babylon 场景；切换 MSAA 时只重建画布上下文并保留相机与对局。
  // oxlint-disable-next-line max-lines-per-function
  useEffect(() => {
    if (!ready) return;
    const canvas = canvasRef.current;
    const size = viewportRef.current;
    const activeGame = getGameInstance();
    if (!canvas || !size || !activeGame) return;

    const preserveCamera = renderedGameRef.current === activeGame;
    renderedGameRef.current = activeGame;

    const engine = initRender(canvas, getRestrictAreas(), size, { antialias: msaa, preserveCamera });
    const nextScene = engine.scenes[0] ?? null;
    setScene(nextScene);
    setSceneVersion((v) => v + 1);

    // F key: make the selected ships fire at the mouse world position.
    const selection = getShipSelection();
    if (nextScene && selection) {
      bindAttackKey(nextScene, () => {
        if (isUiBlocking() || getShipCameraTarget()) return;
        const game = getGameInstance();
        if (!game) return;
        const aim = scenePointToWorld(nextScene, nextScene.pointerX, nextScene.pointerY) ?? mouseRef.current;
        mouseRef.current = aim;
        game.focusFireAt(selection.list, aim.x, aim.y);
      });
    }

    const detachMiddleTilt = attachMiddleTiltControls(canvas);

    const pointerObserver = nextScene?.onPointerObservable.add((info) => {
      if (info.type === PointerEventTypes.POINTERMOVE) {
        const point = scenePointToWorld(nextScene, nextScene.pointerX, nextScene.pointerY);
        if (point) mouseRef.current = point;
        return;
      }
      if (info.type === PointerEventTypes.POINTERWHEEL) {
        if (isUiBlocking()) return;
        const event = info.event as WheelEvent;
        if (event.cancelable) event.preventDefault();
        if (getShipCameraTarget()) {
          adjustShipCameraDistance(Math.exp(event.deltaY * 0.001));
          return;
        }
        const before = scenePointToWorld(nextScene, nextScene.pointerX, nextScene.pointerY);
        if (!before) return;

        const factor = Math.exp(-event.deltaY * 0.0012);
        const oldZoom = getZoom();
        zoomBy(factor);
        if (getZoom() === oldZoom) return;

        const camera = nextScene.activeCamera as FreeCamera | null;
        if (camera) applyZoomToCamera(camera);

        const after = scenePointToWorld(nextScene, nextScene.pointerX, nextScene.pointerY);
        if (!after) return;
        const focus = getCameraFocus();
        setCameraFocus(focus.x + before.x - after.x, focus.y + before.y - after.y, 2);
      }
    });

    // WASD / arrow keys + Shift+A/D + T / Shift+T + E / Esc / Pause / V camera & pause shortcuts.
    const panKeys = panKeysRef.current;
    const rotateState: RotateKeyState = { left: false, right: false };
    const detachKeyboard = attachKeyboardControls(
      panKeys,
      rotateState,
      (event) => {
        if (gameOverRef.current || showRestrictErrorRef.current) return;
        if (pausedRef.current) {
          event.preventDefault();
          pausedRef.current = false;
          setPaused(false);
          return;
        }
        if (isUiBlocking()) return;
        if (resolveShortcutKey(event) === "escape" && getShipCameraTarget()) {
          event.preventDefault();
          cancelTorpedoAim();
          setShipCameraTarget(null);
          setCameraViewMode("autoOverview");
          return;
        }
        event.preventDefault();
        panKeys.clear();
        pausedRef.current = true;
        setPaused(true);
      },
      () => {
        const game = getGameInstance();
        if (!game || game.over || !nextScene) return;
        const aim = scenePointToWorld(nextScene, nextScene.pointerX, nextScene.pointerY) ?? mouseRef.current;
        mouseRef.current = aim;
        if (isTorpedoAiming()) {
          confirmTorpedoAim(aim.x, aim.y);
          return;
        }
        const shipTarget = getShipCameraTarget() as Ship | null;
        const candidates = shipTarget ? [shipTarget] : (getShipSelection()?.list ?? []);
        const enterResult = enterTorpedoAim(candidates, aim.x, aim.y);
        if (enterResult === "no-torpedo") {
          showHudToast("hud.noTorpedoToast", {
            throttleKey: "no-torpedo",
            throttleMs: NO_TORPEDO_TOAST_THROTTLE_MS,
          });
        }
      },
    );

    let last = performance.now();
    engine.runRenderLoop(() => {
      const now = performance.now();
      const rawDt = Math.min((now - last) / 1000, 0.05);
      last = now;
      // 窗口小于最低要求：暂停推进与绘制，等待用户调整到可渲染尺寸。
      if (blockedRef.current) return;
      if (pausedRef.current) {
        nextScene?.render();
        return;
      }
      const dt = rawDt * getGameSpeedMultiplier();

      const game = getGameInstance();
      if (!game) {
        // 对局实例被外部清理的瞬间（例如热更新 / 重挂载）不推进模拟，
        // 但仍渲染最后一帧，避免已打开的结算面板跟着整屏消失。
        nextScene?.render();
        return;
      }
      const frameStart = performance.now();
      const simStart = frameStart;
      game.update(dt);
      recordSimSample(performance.now() - simStart);

      // Keyboard panning & Shift+A/D rotation use real time and are not affected by 2x game speed.
      const rotateDir = (rotateState.right ? 1 : 0) - (rotateState.left ? 1 : 0);
      if (rotateDir !== 0) {
        adjustCameraHeading(rotateDir * KEY_ROTATE_SPEED * rawDt);
      }
      if (!getShipCameraTarget()) {
        const dx = (panKeys.has("d") || panKeys.has("arrowright") ? 1 : 0) - (panKeys.has("a") || panKeys.has("arrowleft") ? 1 : 0);
        const dy = (panKeys.has("s") || panKeys.has("arrowdown") ? 1 : 0) - (panKeys.has("w") || panKeys.has("arrowup") ? 1 : 0);
        if (dx !== 0 || dy !== 0) {
          const length = Math.hypot(dx, dy);
          const step = (PAN_SPEED * rawDt) / length;
          const heading = getCameraHeading();
          const cosH = Math.cos(heading);
          const sinH = Math.sin(heading);
          panCameraBy((dx * cosH - dy * sinH) * step, (dx * sinH + dy * cosH) * step);
        }
      }

      renderGame(game, dt);
      endPerfFrame(performance.now() - frameStart, now);

      // Restrict-area errors stop the loop and show a modal instead of drawing out-of-bounds ships.
      const err = getRestrictError();
      if (err && !showRestrictErrorRef.current) {
        showRestrictErrorRef.current = true;
        setRestrictError(err);
        setShowRestrictError(true);
        engine.stopRenderLoop();
      }

      // Sync game-over state into React via refs to avoid stale closure values.
      if (game.over !== gameOverRef.current || game.winnerTeam !== winnerTeamRef.current) {
        gameOverRef.current = game.over;
        winnerTeamRef.current = game.winnerTeam;
        // 结束的那一笔立刻冻结结算数据：面板只读这份快照，
        // 后续即使 gameInstance 被清理 / 重建，也不会把已显示的记录清空。
        if (game.over && resultsRef.current.length === 0) {
          const snapshot = game.record.getResults();
          const timeline = game.record.getHpTimeline();
          resultsRef.current = snapshot;
          hpTimelineRef.current = timeline;
          setResults(snapshot);
          setHpTimeline(timeline);
        }
        setGameOver(game.over);
        setWinnerTeam(game.winnerTeam);
      }
    });

    return () => {
      detachMiddleTilt();
      detachKeyboard();
      if (pointerObserver && nextScene) nextScene.onPointerObservable.remove(pointerObserver);
      engine.stopRenderLoop();
      disposeRender();
      setScene(null);
    };
  }, [map, fleets, ready, msaa]);

  // 可用空间变化后同步相机 / HUD / 海面与 backbuffer。
  useLayoutEffect(() => {
    if (!viewport) return;
    resizeRender(viewport.width, viewport.height);
  }, [viewport]);

  // 游戏结束后回到选图界面；选择新地图会重新挂载整个战场。
  const handleRestart = useCallback(() => {
    onChangeMap();
  }, [onChangeMap]);

  const handlePauseResume = useCallback(() => {
    pausedRef.current = false;
    setPaused(false);
  }, []);

  const handlePauseRestart = useCallback(() => {
    pausedRef.current = false;
    setPaused(false);
    onRematch();
  }, [onRematch]);

  const winnerText = winnerTeam === "red" ? t("hud.winnerRed") : winnerTeam === "blue" ? t("hud.winnerBlue") : t("hud.winnerDraw");
  const subtitle = t("battleRecord.mapInfo", { name: t(map.nameKey) });
  const stageHidden = tooSmall || viewport === null;

  return (
    <div className="battle-fill" ref={fillRef}>
      <div
        className={stageHidden ? "battle-stage is-blocked" : "battle-stage"}
        style={viewport ? { width: viewport.width, height: viewport.height } : undefined}
      >
        <canvas
          key={msaa ? "msaa-on" : "msaa-off"}
          ref={canvasRef}
          id="c"
          className="battle-canvas"
          onContextMenu={(event) => event.preventDefault()}
        />
        {scene ? <Hud key={sceneVersion} scene={scene} allow2x={true} /> : null}
        <Minimap dimmed={gameOver || paused} />
        <PausePanel
          scene={scene}
          open={paused && !gameOver && !showRestrictError}
          subtitle={subtitle}
          onResume={handlePauseResume}
          onRestart={handlePauseRestart}
          onReturnToPort={handleRestart}
        />
        <BattleResult
          scene={scene}
          open={gameOver}
          title={winnerText}
          titleColor={winnerTeam === "red" ? "#ff7b6b" : winnerTeam === "blue" ? "#7cc4ff" : "#cfe3f5"}
          subtitle={subtitle}
          winnerTeam={winnerTeam}
          results={results}
          hpTimeline={hpTimeline}
          onRematch={onRematch}
          onRestart={handleRestart}
        />
        <Model
          scene={scene}
          open={showRestrictError}
          title={t("ship.restrictErrorTitle")}
          message={restrictError ?? ""}
          actions={[
            {
              label: t("ship.restrictErrorButton"),
              onClick: () => {
                showRestrictErrorRef.current = false;
                setShowRestrictError(false);
                setRestrictError(null);
              },
            },
          ]}
        />
      </div>
      {tooSmall ? (
        <div className="viewport-too-small" role="alert">
          <h2>{t("viewport.tooSmallTitle")}</h2>
          <p>
            {t("viewport.tooSmallBody", {
              width: MIN_VIEW_W,
              height: MIN_VIEW_H,
              availableWidth: available.width,
              availableHeight: available.height,
            })}
          </p>
        </div>
      ) : null}
    </div>
  );
}

export interface BattleCanvasProps {
  onBattleActiveChange?: (active: boolean) => void;
}

// 选图 → 战斗 → 结束后返回选图。战场以地图 id 为 key，换图时完整重建场景。
// 舰队选择放在这一层，战斗结束返回选图时仍保留上一次的编队。
export default function BattleCanvas({ onBattleActiveChange }: BattleCanvasProps) {
  const [searchParams] = useSearchParams();
  const requestedMapId = searchParams.get("map");
  const autoplayRequested = searchParams.get("autoplay") === "1";
  const autoplayHandledRef = useRef<string | null>(null);
  const [battle, setBattle] = useState<{ map: GameMap; fleets: FleetShips } | null>(null);
  const [rematchSeq, setRematchSeq] = useState(0);
  const [enableDeepSea, setEnableDeepSea] = useState(() => getOceanKind() === "deep");
  const [enablePorts, setEnablePorts] = useState(false);
  const [fleetScale, setFleetScale] = useState<FleetScale>(DEFAULT_FLEET_SCALE);
  const fleetBudget = getFleetBudget(fleetScale);
  const [selection, setSelection] = useState<FleetSelection>(() => createRandomFleetSelection(getFleetBudget(DEFAULT_FLEET_SCALE)));

  useEffect(() => {
    if (!autoplayRequested || !requestedMapId || autoplayHandledRef.current === requestedMapId) return;
    const targetMap = getMap(requestedMapId);
    if (!targetMap) return;
    autoplayHandledRef.current = requestedMapId;
    setBattle({ map: targetMap, fleets: createFleetShips(selection) });
    onBattleActiveChange?.(true);
  }, [autoplayRequested, onBattleActiveChange, requestedMapId, selection]);

  const rerollTeam = useCallback(
    (team: FleetTeam) => {
      setSelection((prev) => {
        const other = team === "red" ? prev.blue : prev.red;
        const usedNames = new Set(other.map((s) => s.name));
        const nextTeam = generateRandomTeamFleet(team, fleetBudget, usedNames);
        return team === "red" ? { ...prev, red: nextTeam } : { ...prev, blue: nextTeam };
      });
    },
    [fleetBudget],
  );

  const rerollAll = useCallback(() => {
    setSelection(createRandomFleetSelection(fleetBudget));
  }, [fleetBudget]);

  // 换档位按新预算为双方重新随机编队
  const changeFleetScale = useCallback((scale: FleetScale) => {
    setFleetScale(scale);
    setSelection(createRandomFleetSelection(getFleetBudget(scale)));
  }, []);

  const handleEnableDeepSeaChange = useCallback((enabled: boolean) => {
    setEnableDeepSea(enabled);
    setOceanKind(enabled ? "deep" : "shallow");
  }, []);

  if (!battle) {
    return (
      <MapSelect
        maps={getMaps()}
        initialMapId={requestedMapId}
        selection={selection}
        fleetScale={fleetScale}
        fleetBudget={fleetBudget}
        enableDeepSea={enableDeepSea}
        onEnableDeepSeaChange={handleEnableDeepSeaChange}
        enablePorts={enablePorts}
        onEnablePortsChange={setEnablePorts}
        onFleetScaleChange={changeFleetScale}
        onRerollTeam={rerollTeam}
        onRerollAll={rerollAll}
        onSelect={(map, fleets) => {
          setBattle({ map, fleets });
          onBattleActiveChange?.(true);
        }}
      />
    );
  }

  return (
    <BattleStage
      key={`${battle.map.id}-${rematchSeq}`}
      map={battle.map}
      fleets={battle.fleets}
      enablePorts={enablePorts}
      onRematch={() => setRematchSeq((seq) => seq + 1)}
      onChangeMap={() => {
        setBattle(null);
        onBattleActiveChange?.(false);
      }}
    />
  );
}
