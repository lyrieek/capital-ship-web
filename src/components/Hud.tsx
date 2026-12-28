import { useEffect, useRef } from "react";
import type { Scene } from "@babylonjs/core";
import { Control, StackPanel, type Rectangle, type TextBlock } from "@babylonjs/gui";
import { useTranslation } from "react-i18next";
import {
  getCameraViewMode,
  getMsaaEnabled,
  getShipCameraTarget,
  setCameraViewMode,
  setMsaaEnabled,
  subscribeCameraViewMode,
  subscribeMsaaEnabled,
  type CameraViewMode,
} from "../babylon";
import {
  getAutoTorpedoEnabled,
  getGameInstance,
  getGameSpeed,
  setGameSpeed,
  subscribeAutoTorpedoEnabled,
  toggleAutoTorpedoEnabled,
} from "../game/Game";
import { resetHudControlHovered } from "../game/ui-state";
import { acquireGuiLayer } from "../babylon/gui";
import { createShipViewHud, type ShipViewHud } from "../ship/view-hud";
import { createAimReticle } from "../ship/aim-reticle";
import type { Ship } from "../ship/ship";
import {
  buildCameraIcon,
  buildClockIcon,
  createAutoTorpedoButton,
  createCheckboxPill,
  createHudToast,
  createSegmentedSlider,
  createTopRightStats,
  createTorpedoAimBanner,
  makeTextBlock,
  normalizeSpeed,
  SPEED_OPTIONS,
  type AutoTorpedoButtonHandle,
  type SegmentedSliderHandle,
  type SpeedValue,
} from "./hud-controls";

export interface HudProps {
  scene: Scene | null;
  allow2x?: boolean;
}

// 全屏 HUD：纯 Babylon GUI（AdvancedDynamicTexture + 控件）
export default function Hud({ scene, allow2x }: HudProps) {
  const { t } = useTranslation();
  const selectionHintRef = useRef<TextBlock | null>(null);
  const cameraSliderRef = useRef<SegmentedSliderHandle<CameraViewMode> | null>(null);
  const speedPillRef = useRef<Rectangle | null>(null);
  const shipViewHudRef = useRef<ShipViewHud | null>(null);
  const autoTorpedoRef = useRef<AutoTorpedoButtonHandle | null>(null);
  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    if (!scene) return;
    const layer = acquireGuiLayer(scene, "hud");
    const root = layer.container;

    // 左上角自动鱼雷开关按钮 + 悬浮提示
    const autoTorpedoBtn = createAutoTorpedoButton(
      getAutoTorpedoEnabled(),
      (enabled) => tRef.current(enabled ? "hud.autoTorpedo" : "hud.manualTorpedo"),
      (enabled) => tRef.current(enabled ? "hud.autoTorpedoTooltipOn" : "hud.autoTorpedoTooltipOff"),
      () => toggleAutoTorpedoEnabled(),
    );
    root.addControl(autoTorpedoBtn.button);
    root.addControl(autoTorpedoBtn.tooltip);
    autoTorpedoRef.current = autoTorpedoBtn;

    // 中间上方鱼雷瞄准提示与轻量 Toast
    const torpedoAimBanner = createTorpedoAimBanner();
    root.addControl(torpedoAimBanner.root);
    const hudToast = createHudToast();
    root.addControl(hudToast.root);

    // 右上角游戏时间与帧率显示：节流刷新，避免每帧触发 GUI 纹理重绘
    const engine = scene.getEngine();
    const initialGame = getGameInstance();
    const topRightStats = createTopRightStats(initialGame?.time ?? 0, engine.getFps());
    root.addControl(topRightStats.root);

    const selectionHint = makeTextBlock("hudSelectionHint", "rgba(180,215,245,0.7)", "400", 13, "left", "bottom", 22, -18, "70%", 18);
    root.addControl(selectionHint);
    selectionHintRef.current = selectionHint;

    // E 模式左下角舰船状态面板（血量 / 状态文本 / 航速 / 主炮冷却）
    const shipViewHud = createShipViewHud();
    root.addControl(shipViewHud.root);
    shipViewHudRef.current = shipViewHud;

    // E 模式跟随鼠标的瞄准镜
    const aimReticle = createAimReticle();
    root.addControl(aimReticle.root);

    // 右上角 FPS 下方的控制栏：MSAA 开关 + 镜头模式 + 游戏速率
    const controlsStack = new StackPanel("hudControls");
    controlsStack.isVertical = false;
    controlsStack.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
    controlsStack.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    controlsStack.left = "-22px";
    controlsStack.top = "36px";
    controlsStack.height = "30px";
    controlsStack.spacing = 8;
    controlsStack.adaptWidthToChildren = true;
    root.addControl(controlsStack);

    const msaaCheckbox = createCheckboxPill({
      name: "hudMsaa",
      label: "MSAA",
      initialChecked: getMsaaEnabled(),
      onChange: (enabled) => setMsaaEnabled(enabled),
    });
    controlsStack.addControl(msaaCheckbox.root);

    const cameraSlider = createSegmentedSlider<CameraViewMode>({
      name: "hudCamera",
      buildIcon: buildCameraIcon,
      items: [
        { value: "ortho", label: t("hud.cameraOrtho") },
        { value: "autoOverview", label: t("hud.cameraAutoOverview") },
      ],
      itemWidth: 68,
      initialValue: getCameraViewMode(),
      onChange: (mode) => setCameraViewMode(mode),
    });
    controlsStack.addControl(cameraSlider.root);
    cameraSliderRef.current = cameraSlider;

    const speedSlider = createSegmentedSlider<SpeedValue>({
      name: "hudSpeed",
      buildIcon: buildClockIcon,
      items: SPEED_OPTIONS,
      itemWidth: 42,
      initialValue: normalizeSpeed(getGameSpeed()),
      onChange: (next) => setGameSpeed(Number(next)),
    });
    speedSlider.root.isVisible = allow2x === true;
    controlsStack.addControl(speedSlider.root);
    speedPillRef.current = speedSlider.root;

    const renderCanvas = engine.getRenderingCanvas();
    let hudReadyMarked = false;
    if (renderCanvas) renderCanvas.dataset.hudReady = "false";

    let lastAnimTime = performance.now();
    let lastShipHudTick = 0;
    let lastShipTarget: unknown = null;
    const renderObserver = scene.onAfterRenderObservable.add(() => {
      if (!hudReadyMarked && renderCanvas) {
        hudReadyMarked = true;
        renderCanvas.dataset.hudReady = "true";
      }
      const now = performance.now();
      const animDt = Math.min(0.05, (now - lastAnimTime) / 1000);
      lastAnimTime = now;

      cameraSlider.stepAnimation(animDt);
      speedSlider.stepAnimation(animDt);
      aimReticle.update(scene);

      const shipTarget = getShipCameraTarget();
      if (shipTarget !== lastShipTarget || (shipTarget !== null && now - lastShipHudTick >= 100)) {
        lastShipTarget = shipTarget;
        lastShipHudTick = now;
        shipViewHud.sync((shipTarget as Ship | null) ?? null);
      }

      torpedoAimBanner.sync(tRef.current);
      hudToast.sync(tRef.current, now);
      topRightStats.sync(getGameInstance()?.time, engine.getFps(), now);
    });

    const unsubscribeViewMode = subscribeCameraViewMode((mode) => {
      cameraSlider.setValue(mode);
    });
    const unsubscribeMsaa = subscribeMsaaEnabled((enabled) => {
      msaaCheckbox.setChecked(enabled);
    });
    const unsubscribeAutoTorpedo = subscribeAutoTorpedoEnabled((enabled) => {
      autoTorpedoBtn.setEnabled(enabled);
    });

    return () => {
      resetHudControlHovered();
      unsubscribeAutoTorpedo();
      unsubscribeMsaa();
      unsubscribeViewMode();
      scene.onAfterRenderObservable.remove(renderObserver);
      if (renderCanvas) delete renderCanvas.dataset.hudReady;
      layer.dispose();
      selectionHintRef.current = null;
      cameraSliderRef.current = null;
      speedPillRef.current = null;
      shipViewHudRef.current = null;
      autoTorpedoRef.current = null;
    };
  }, [scene]);

  // allow2x 变化时只更新速率滑块可见性，不重建整个 HUD
  useEffect(() => {
    if (speedPillRef.current) {
      speedPillRef.current.isVisible = allow2x === true;
    }
  }, [allow2x]);

  // 语言切换时更新文案
  useEffect(() => {
    if (selectionHintRef.current) selectionHintRef.current.text = t("hud.selectionHint");
    if (cameraSliderRef.current) {
      cameraSliderRef.current.setLabels([t("hud.cameraOrtho"), t("hud.cameraAutoOverview")]);
    }
    if (shipViewHudRef.current) {
      shipViewHudRef.current.refreshLabels();
      shipViewHudRef.current.sync((getShipCameraTarget() as Ship | null) ?? null);
    }
    if (autoTorpedoRef.current) {
      autoTorpedoRef.current.refreshText();
    }
  }, [t]);

  return null;
}
