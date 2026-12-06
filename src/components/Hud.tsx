import { useEffect, useRef } from "react";
import type { Scene } from "@babylonjs/core";
import { Control, Ellipse, Rectangle, StackPanel, TextBlock } from "@babylonjs/gui";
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
import { getGameSpeed, setGameSpeed } from "../game/Game";
import { acquireGuiLayer } from "../babylon/gui";
import { createShipViewHud, type ShipViewHud } from "../ship/view-hud";
import type { Ship } from "../ship/ship";

export interface HudProps {
  scene: Scene | null;
  allow2x?: boolean;
}

type SpeedValue = "1" | "1.5" | "2";

const SPEED_OPTIONS: readonly { value: SpeedValue; label: string }[] = [
  { value: "1", label: "1x" },
  { value: "1.5", label: "1.5x" },
  { value: "2", label: "2x" },
];

const ICON_COLOR = "#bedcf0";

function makeIconPart(name: string, width: number, height: number, left = 0, top = 0): Rectangle {
  const part = new Rectangle(name);
  part.width = `${width}px`;
  part.height = `${height}px`;
  part.left = `${left}px`;
  part.top = `${top}px`;
  part.thickness = 0;
  part.background = ICON_COLOR;
  part.isHitTestVisible = false;
  part.isPointerBlocker = false;
  return part;
}

function buildCameraIcon(name: string): Rectangle {
  const box = new Rectangle(`${name}_iconBox`);
  box.width = "16px";
  box.height = "14px";
  box.thickness = 0;
  box.background = "transparent";
  box.isHitTestVisible = false;
  box.isPointerBlocker = false;

  const body = new Rectangle(`${name}_camBody`);
  body.width = "9px";
  body.height = "8px";
  body.cornerRadius = 1.5;
  body.thickness = 1.5;
  body.color = ICON_COLOR;
  body.background = "transparent";
  body.left = "-2px";
  body.isHitTestVisible = false;
  body.isPointerBlocker = false;
  box.addControl(body);

  const lens = new Rectangle(`${name}_camLens`);
  lens.width = "4px";
  lens.height = "5px";
  lens.cornerRadius = 0.5;
  lens.thickness = 1.5;
  lens.color = ICON_COLOR;
  lens.background = "transparent";
  lens.left = "4.5px";
  lens.isHitTestVisible = false;
  lens.isPointerBlocker = false;
  box.addControl(lens);

  box.addControl(makeIconPart(`${name}_camTop`, 3.5, 1.5, -2, -4.5));
  return box;
}

function buildClockIcon(name: string): Rectangle {
  const box = new Rectangle(`${name}_iconBox`);
  box.width = "16px";
  box.height = "14px";
  box.thickness = 0;
  box.background = "transparent";
  box.isHitTestVisible = false;
  box.isPointerBlocker = false;

  const ring = new Ellipse(`${name}_clockRing`);
  ring.width = "12px";
  ring.height = "12px";
  ring.thickness = 1.5;
  ring.color = ICON_COLOR;
  ring.background = "transparent";
  ring.isHitTestVisible = false;
  ring.isPointerBlocker = false;
  box.addControl(ring);

  // 分针与时针
  box.addControl(makeIconPart(`${name}_clockMin`, 1.5, 4, 0, -1.5));
  box.addControl(makeIconPart(`${name}_clockHour`, 3.5, 1.5, 1.2, 0.5));
  return box;
}

function normalizeSpeed(speed: number): SpeedValue {
  if (speed === 1) return "1";
  if (speed === 1.5) return "1.5";
  return "2";
}

// 工厂函数：统一创建带对齐样式的 TextBlock
function makeTextBlock(
  name: string,
  color: string,
  fontWeight: string,
  fontSize: number,
  align: "left" | "right" | "center",
  vertical: "top" | "center" | "bottom",
  left: string | number,
  top: string | number,
  width: string,
  height: number,
): TextBlock {
  const tb = new TextBlock(name);
  tb.color = color;
  tb.fontFamily = "system-ui, sans-serif";
  tb.fontWeight = fontWeight;
  tb.fontSize = fontSize;
  tb.textHorizontalAlignment =
    align === "left"
      ? TextBlock.HORIZONTAL_ALIGNMENT_LEFT
      : align === "right"
        ? TextBlock.HORIZONTAL_ALIGNMENT_RIGHT
        : TextBlock.HORIZONTAL_ALIGNMENT_CENTER;
  tb.textVerticalAlignment =
    vertical === "top"
      ? TextBlock.VERTICAL_ALIGNMENT_TOP
      : vertical === "bottom"
        ? TextBlock.VERTICAL_ALIGNMENT_BOTTOM
        : TextBlock.VERTICAL_ALIGNMENT_CENTER;
  tb.horizontalAlignment =
    align === "left"
      ? Control.HORIZONTAL_ALIGNMENT_LEFT
      : align === "right"
        ? Control.HORIZONTAL_ALIGNMENT_RIGHT
        : Control.HORIZONTAL_ALIGNMENT_CENTER;
  tb.verticalAlignment =
    vertical === "top"
      ? Control.VERTICAL_ALIGNMENT_TOP
      : vertical === "bottom"
        ? Control.VERTICAL_ALIGNMENT_BOTTOM
        : Control.VERTICAL_ALIGNMENT_CENTER;
  tb.left = typeof left === "number" ? `${left}px` : left;
  tb.top = typeof top === "number" ? `${top}px` : top;
  tb.width = width;
  tb.height = `${height}px`;
  return tb;
}

interface CheckboxPillHandle {
  root: Rectangle;
  setChecked: (checked: boolean) => void;
}

// 在 Babylon GUI 中创建与分段滑块同风格的复选框胶囊（固定像素宽，适配横向 StackPanel）
function createCheckboxPill(options: {
  name: string;
  label: string;
  initialChecked: boolean;
  onChange: (checked: boolean) => void;
}): CheckboxPillHandle {
  const { name, label, initialChecked, onChange } = options;
  let checked = initialChecked;

  const pill = new Rectangle(`${name}_pill`);
  pill.width = "76px";
  pill.height = "28px";
  pill.cornerRadius = 14;
  pill.thickness = 1;
  pill.color = "rgba(125, 180, 220, 0.35)";
  pill.background = "rgba(6, 23, 36, 0.82)";
  pill.hoverCursor = "pointer";
  pill.isPointerBlocker = true;

  const box = new Rectangle(`${name}_box`);
  box.width = "14px";
  box.height = "14px";
  box.cornerRadius = 3;
  box.thickness = 1.5;
  box.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  box.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  box.left = "10px";
  box.isHitTestVisible = false;
  box.isPointerBlocker = false;
  pill.addControl(box);

  const checkMark = new TextBlock(`${name}_check`, "✓");
  checkMark.fontFamily = "system-ui, sans-serif";
  checkMark.fontSize = 10;
  checkMark.fontWeight = "700";
  checkMark.color = "#f2f8ff";
  checkMark.isHitTestVisible = false;
  box.addControl(checkMark);

  const lbl = new TextBlock(`${name}_lbl`, label);
  lbl.fontFamily = "system-ui, sans-serif";
  lbl.fontSize = 11.5;
  lbl.fontWeight = "600";
  lbl.width = "44px";
  lbl.height = "20px";
  lbl.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  lbl.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  lbl.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  lbl.left = "28px";
  lbl.isHitTestVisible = false;
  pill.addControl(lbl);

  const syncVisuals = () => {
    box.color = checked ? "rgba(140, 205, 255, 0.9)" : "rgba(150, 195, 225, 0.55)";
    box.background = checked ? "rgba(48, 120, 190, 0.95)" : "transparent";
    checkMark.isVisible = checked;
    lbl.color = checked ? "#f2f8ff" : "rgba(190, 220, 240, 0.78)";
  };
  syncVisuals();

  pill.onPointerEnterObservable.add(() => {
    pill.background = "rgba(20, 56, 86, 0.88)";
  });
  pill.onPointerOutObservable.add(() => {
    pill.background = "rgba(6, 23, 36, 0.82)";
  });
  pill.onPointerUpObservable.add(() => {
    checked = !checked;
    syncVisuals();
    onChange(checked);
  });

  return {
    root: pill,
    setChecked(next: boolean) {
      if (next === checked) return;
      checked = next;
      syncVisuals();
    },
  };
}

interface SegmentedSliderHandle<T extends string = string> {
  root: Rectangle;
  setValue: (value: T) => void;
  setLabels: (labels: readonly string[]) => void;
  stepAnimation: (dt: number) => void;
}

// 在 Babylon GUI 中创建带前置不可选中图标的分段滑块
function createSegmentedSlider<T extends string>(options: {
  name: string;
  buildIcon: (name: string) => Rectangle;
  items: readonly { value: T; label: string }[];
  itemWidth: number;
  initialValue: T;
  onChange: (value: T) => void;
}): SegmentedSliderHandle<T> {
  const { name, buildIcon, items, itemWidth, initialValue, onChange } = options;
  const height = 28;
  const pad = 3;
  const iconBoxWidth = 22;
  const innerHeight = height - pad * 2;
  const trackWidth = items.length * itemWidth;
  const pillWidth = pad * 2 + iconBoxWidth + trackWidth;

  const pill = new Rectangle(`${name}_pill`);
  pill.width = `${pillWidth}px`;
  pill.height = `${height}px`;
  pill.cornerRadius = 14;
  pill.thickness = 1;
  pill.color = "rgba(125, 180, 220, 0.35)";
  pill.background = "rgba(6, 23, 36, 0.82)";
  pill.isPointerBlocker = true;

  const icon = buildIcon(name);
  icon.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  icon.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  icon.left = `${pad + 3}px`;
  pill.addControl(icon);

  const track = new Rectangle(`${name}_track`);
  track.width = `${trackWidth}px`;
  track.height = `${innerHeight}px`;
  track.thickness = 0;
  track.background = "transparent";
  track.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  track.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  track.left = `${pad + iconBoxWidth}px`;
  pill.addControl(track);

  let currentValue = initialValue;
  const initialIndex = Math.max(
    0,
    items.findIndex((item) => item.value === initialValue),
  );
  let targetLeft = initialIndex * itemWidth;
  let currentLeft = targetLeft;

  const thumb = new Rectangle(`${name}_thumb`);
  thumb.width = `${itemWidth}px`;
  thumb.height = `${innerHeight}px`;
  thumb.cornerRadius = 11;
  thumb.thickness = 1;
  thumb.color = "rgba(140, 205, 255, 0.55)";
  thumb.background = "rgba(48, 120, 190, 0.95)";
  thumb.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  thumb.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  thumb.left = `${currentLeft}px`;
  thumb.isHitTestVisible = false;
  thumb.isPointerBlocker = false;
  track.addControl(thumb);

  const labels: TextBlock[] = [];
  const buttons: Rectangle[] = [];

  const syncVisuals = () => {
    for (let i = 0; i < items.length; i++) {
      const selected = items[i].value === currentValue;
      labels[i].color = selected ? "#f2f8ff" : "rgba(190, 220, 240, 0.72)";
      buttons[i].background = "transparent";
    }
  };

  items.forEach((item, i) => {
    const btn = new Rectangle(`${name}_opt_${i}`);
    btn.width = `${itemWidth}px`;
    btn.height = `${innerHeight}px`;
    btn.cornerRadius = 11;
    btn.thickness = 0;
    btn.background = "transparent";
    btn.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    btn.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
    btn.left = `${i * itemWidth}px`;
    btn.hoverCursor = "pointer";
    btn.isPointerBlocker = true;

    const lbl = new TextBlock(`${name}_lbl_${i}`, item.label);
    lbl.fontFamily = "system-ui, sans-serif";
    lbl.fontSize = 11.5;
    lbl.fontWeight = "600";
    lbl.color = item.value === currentValue ? "#f2f8ff" : "rgba(190, 220, 240, 0.72)";
    lbl.isHitTestVisible = false;
    btn.addControl(lbl);

    btn.onPointerEnterObservable.add(() => {
      if (item.value !== currentValue) {
        lbl.color = "#d6ecfc";
        btn.background = "rgba(66, 146, 220, 0.22)";
      }
    });
    btn.onPointerOutObservable.add(() => {
      if (item.value !== currentValue) {
        lbl.color = "rgba(190, 220, 240, 0.72)";
        btn.background = "transparent";
      }
    });
    btn.onPointerUpObservable.add(() => {
      if (item.value === currentValue) return;
      currentValue = item.value;
      targetLeft = i * itemWidth;
      syncVisuals();
      onChange(item.value);
    });

    labels.push(lbl);
    buttons.push(btn);
    track.addControl(btn);
  });

  return {
    root: pill,
    setValue(nextValue: T) {
      if (nextValue === currentValue) return;
      const idx = items.findIndex((item) => item.value === nextValue);
      if (idx === -1) return;
      currentValue = nextValue;
      targetLeft = idx * itemWidth;
      syncVisuals();
    },
    setLabels(nextLabels: readonly string[]) {
      for (let i = 0; i < labels.length && i < nextLabels.length; i++) {
        labels[i].text = nextLabels[i];
      }
    },
    stepAnimation(dt: number) {
      if (Math.abs(targetLeft - currentLeft) < 0.25) {
        if (currentLeft !== targetLeft) {
          currentLeft = targetLeft;
          thumb.left = `${currentLeft}px`;
        }
        return;
      }
      const k = 1 - Math.exp(-16 * Math.max(0, dt));
      currentLeft += (targetLeft - currentLeft) * k;
      thumb.left = `${currentLeft}px`;
    },
  };
}

// 全屏 HUD：纯 Babylon GUI（AdvancedDynamicTexture + 控件）
export default function Hud({ scene, allow2x }: HudProps) {
  const { t } = useTranslation();
  const selectionHintRef = useRef<TextBlock | null>(null);
  const cameraSliderRef = useRef<SegmentedSliderHandle<CameraViewMode> | null>(null);
  const speedPillRef = useRef<Rectangle | null>(null);
  const shipViewHudRef = useRef<ShipViewHud | null>(null);

  useEffect(() => {
    if (!scene) return;
    const layer = acquireGuiLayer(scene, "hud");
    const root = layer.container;

    // 右上角帧率显示：节流刷新，避免每帧触发 GUI 纹理重绘
    const fpsBlock = makeTextBlock("hudFps", "#8ce0b0", "500", 12, "right", "top", -22, 12, "120px", 18);
    const engine = scene.getEngine();
    let lastFps = -1;
    let lastTick = 0;
    fpsBlock.text = `${Math.round(engine.getFps())} FPS`;
    root.addControl(fpsBlock);

    const selectionHint = makeTextBlock("hudSelectionHint", "rgba(180,215,245,0.7)", "400", 13, "left", "bottom", 22, -18, "70%", 18);
    root.addControl(selectionHint);
    selectionHintRef.current = selectionHint;

    // E 模式左下角舰船状态面板（血量 / 状态文本 / 航速 / 主炮冷却）
    const shipViewHud = createShipViewHud();
    root.addControl(shipViewHud.root);
    shipViewHudRef.current = shipViewHud;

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

    let lastAnimTime = performance.now();
    let lastShipHudTick = 0;
    let lastShipTarget: unknown = null;
    const renderObserver = scene.onAfterRenderObservable.add(() => {
      const now = performance.now();
      const animDt = Math.min(0.05, (now - lastAnimTime) / 1000);
      lastAnimTime = now;

      cameraSlider.stepAnimation(animDt);
      speedSlider.stepAnimation(animDt);

      const shipTarget = getShipCameraTarget();
      if (shipTarget !== lastShipTarget || (shipTarget !== null && now - lastShipHudTick >= 100)) {
        lastShipTarget = shipTarget;
        lastShipHudTick = now;
        shipViewHud.sync((shipTarget as Ship | null) ?? null);
      }

      if (now - lastTick < 300) return;
      lastTick = now;
      const fps = Math.round(engine.getFps());
      if (fps !== lastFps) {
        lastFps = fps;
        fpsBlock.text = `${fps} FPS`;
      }
    });

    const unsubscribeViewMode = subscribeCameraViewMode((mode) => {
      cameraSlider.setValue(mode);
    });
    const unsubscribeMsaa = subscribeMsaaEnabled((enabled) => {
      msaaCheckbox.setChecked(enabled);
    });

    return () => {
      unsubscribeMsaa();
      unsubscribeViewMode();
      scene.onAfterRenderObservable.remove(renderObserver);
      layer.dispose();
      selectionHintRef.current = null;
      cameraSliderRef.current = null;
      speedPillRef.current = null;
      shipViewHudRef.current = null;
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
  }, [t]);

  return null;
}
