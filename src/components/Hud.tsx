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
import {
  getAutoTorpedoEnabled,
  getGameInstance,
  getGameSpeed,
  setGameSpeed,
  subscribeAutoTorpedoEnabled,
  toggleAutoTorpedoEnabled,
} from "../game/Game";
import { getTorpedoAimShips, isTorpedoAiming, isTorpedoCancelHintPulsing } from "../game/torpedo-aim";
import { resetHudControlHovered, setHudControlHovered } from "../game/ui-state";
import { acquireGuiLayer } from "../babylon/gui";
import { createShipViewHud, type ShipViewHud } from "../ship/view-hud";
import { createAimReticle } from "../ship/aim-reticle";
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

function buildTorpedoIcon(name: string): { root: Rectangle; setColor: (color: string) => void } {
  const box = new Rectangle(`${name}_iconBox`);
  box.width = "16px";
  box.height = "14px";
  box.thickness = 0;
  box.background = "transparent";
  box.isHitTestVisible = false;
  box.isPointerBlocker = false;
  box.rotation = -0.44;

  const body = new Rectangle(`${name}_torpBody`);
  body.width = "10px";
  body.height = "3.5px";
  body.cornerRadius = 1.5;
  body.thickness = 0;
  body.background = ICON_COLOR;
  body.left = "0px";
  body.isHitTestVisible = false;
  body.isPointerBlocker = false;
  box.addControl(body);

  const head = new Rectangle(`${name}_torpHead`);
  head.width = "3px";
  head.height = "2.5px";
  head.cornerRadius = 1.2;
  head.thickness = 0;
  head.background = ICON_COLOR;
  head.left = "5.5px";
  head.isHitTestVisible = false;
  head.isPointerBlocker = false;
  box.addControl(head);

  const fin = new Rectangle(`${name}_torpFin`);
  fin.width = "2px";
  fin.height = "6.5px";
  fin.cornerRadius = 0.5;
  fin.thickness = 0;
  fin.background = ICON_COLOR;
  fin.left = "-5.5px";
  fin.isHitTestVisible = false;
  fin.isPointerBlocker = false;
  box.addControl(fin);

  return {
    root: box,
    setColor(color: string) {
      body.background = color;
      head.background = color;
      fin.background = color;
    },
  };
}

interface AutoTorpedoButtonHandle {
  button: Rectangle;
  tooltip: Rectangle;
  setEnabled: (enabled: boolean) => void;
  refreshText: () => void;
}

function createAutoTorpedoButton(
  initialEnabled: boolean,
  getLabel: (enabled: boolean) => string,
  getTooltip: (enabled: boolean) => string,
  onToggle: () => void,
): AutoTorpedoButtonHandle {
  let enabled = initialEnabled;
  let hovered = false;

  const button = new Rectangle("hudAutoTorpedoBtn");
  button.adaptWidthToChildren = true;
  button.height = "30px";
  button.cornerRadius = 6;
  button.thickness = 1;
  button.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  button.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  button.left = "22px";
  button.top = "14px";
  button.hoverCursor = "pointer";
  button.isPointerBlocker = true;

  const row = new StackPanel("hudAutoTorpedoRow");
  row.isVertical = false;
  row.height = "30px";
  row.adaptWidthToChildren = true;
  row.paddingLeft = "10px";
  row.paddingRight = "10px";
  row.spacing = 6;
  row.isHitTestVisible = false;
  button.addControl(row);

  const icon = buildTorpedoIcon("hudAutoTorpedo");
  row.addControl(icon.root);

  const label = new TextBlock("hudAutoTorpedoLabel", getLabel(enabled));
  label.fontFamily = "system-ui, sans-serif";
  label.fontSize = 12;
  label.fontWeight = "500";
  label.resizeToFit = true;
  label.height = "30px";
  label.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  label.isHitTestVisible = false;
  row.addControl(label);

  const tooltip = new Rectangle("hudAutoTorpedoTooltip");
  tooltip.adaptWidthToChildren = true;
  tooltip.height = "26px";
  tooltip.cornerRadius = 5;
  tooltip.thickness = 1;
  tooltip.color = "rgba(155, 210, 245, 0.25)";
  tooltip.background = "rgba(8, 18, 30, 0.92)";
  tooltip.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  tooltip.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  tooltip.left = "22px";
  tooltip.top = "49px";
  tooltip.paddingLeft = "9px";
  tooltip.paddingRight = "9px";
  tooltip.isVisible = false;
  tooltip.isHitTestVisible = false;
  tooltip.isPointerBlocker = false;

  const tooltipText = new TextBlock("hudAutoTorpedoTooltipText", getTooltip(enabled));
  tooltipText.color = "#cfe6f8";
  tooltipText.fontFamily = "system-ui, sans-serif";
  tooltipText.fontSize = 11.5;
  tooltipText.resizeToFit = true;
  tooltipText.height = "26px";
  tooltipText.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  tooltipText.isHitTestVisible = false;
  tooltip.addControl(tooltipText);

  const syncVisuals = () => {
    if (enabled) {
      button.color = hovered ? "rgba(175, 225, 255, 0.52)" : "rgba(155, 210, 245, 0.3)";
      button.background = hovered ? "rgba(26, 56, 86, 0.72)" : "rgba(18, 40, 62, 0.52)";
      label.color = "#d4ecff";
      icon.setColor("#9bd7ff");
    } else {
      button.color = hovered ? "rgba(180, 200, 220, 0.36)" : "rgba(150, 175, 198, 0.2)";
      button.background = hovered ? "rgba(22, 34, 48, 0.68)" : "rgba(12, 22, 34, 0.45)";
      label.color = "#8ea6bc";
      icon.setColor("#7d95aa");
    }
    label.text = getLabel(enabled);
    tooltipText.text = getTooltip(enabled);
  };

  syncVisuals();

  button.onPointerEnterObservable.add(() => {
    hovered = true;
    tooltip.isVisible = true;
    setHudControlHovered(true);
    syncVisuals();
  });
  button.onPointerOutObservable.add(() => {
    hovered = false;
    tooltip.isVisible = false;
    setHudControlHovered(false);
    syncVisuals();
  });
  button.onPointerClickObservable.add(() => {
    onToggle();
  });

  return {
    button,
    tooltip,
    setEnabled(next: boolean) {
      enabled = next;
      syncVisuals();
    },
    refreshText() {
      label.text = getLabel(enabled);
      tooltipText.text = getTooltip(enabled);
    },
  };
}

function normalizeSpeed(speed: number): SpeedValue {
  if (speed === 1) return "1";
  if (speed === 1.5) return "1.5";
  return "2";
}

function formatGameTime(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(clamped / 60);
  const seconds = clamped % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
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
    setHudControlHovered(true);
    pill.background = "rgba(20, 56, 86, 0.88)";
  });
  pill.onPointerOutObservable.add(() => {
    setHudControlHovered(false);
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
      setHudControlHovered(true);
      if (item.value !== currentValue) {
        lbl.color = "#d6ecfc";
        btn.background = "rgba(66, 146, 220, 0.22)";
      }
    });
    btn.onPointerOutObservable.add(() => {
      setHudControlHovered(false);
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

    // 中间上方鱼雷瞄准提示（文字加大、左右内边距加宽，分段支持「右键取消」闪烁加粗动画）
    const torpedoAimBanner = new Rectangle("hudTorpedoAimBanner");
    torpedoAimBanner.adaptWidthToChildren = true;
    torpedoAimBanner.height = "36px";
    torpedoAimBanner.cornerRadius = 7;
    torpedoAimBanner.thickness = 1;
    torpedoAimBanner.color = "rgba(82, 224, 255, 0.42)";
    torpedoAimBanner.background = "rgba(8, 22, 36, 0.86)";
    torpedoAimBanner.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    torpedoAimBanner.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    torpedoAimBanner.top = "14px";
    torpedoAimBanner.paddingLeft = "22px";
    torpedoAimBanner.paddingRight = "22px";
    torpedoAimBanner.isVisible = false;
    torpedoAimBanner.isHitTestVisible = false;
    torpedoAimBanner.isPointerBlocker = false;

    const torpedoAimRow = new StackPanel("hudTorpedoAimRow");
    torpedoAimRow.isVertical = false;
    torpedoAimRow.adaptWidthToChildren = true;
    torpedoAimRow.height = "36px";
    torpedoAimRow.isHitTestVisible = false;
    torpedoAimBanner.addControl(torpedoAimRow);

    const makeAimSegment = (name: string) => {
      const tb = new TextBlock(name, "");
      tb.color = "#d4f4ff";
      tb.fontFamily = "system-ui, sans-serif";
      tb.fontSize = 14.5;
      tb.fontWeight = "600";
      tb.resizeToFit = true;
      tb.height = "36px";
      tb.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
      tb.isHitTestVisible = false;
      torpedoAimRow.addControl(tb);
      return tb;
    };

    const torpedoAimPrefix = makeAimSegment("hudTorpedoAimPrefix");
    const torpedoAimCancel = makeAimSegment("hudTorpedoAimCancel");
    const torpedoAimSuffix = makeAimSegment("hudTorpedoAimSuffix");
    root.addControl(torpedoAimBanner);

    // 右上角游戏时间与帧率显示：节流刷新，避免每帧触发 GUI 纹理重绘
    const topRightStats = new StackPanel("hudTopRightStats");
    topRightStats.isVertical = false;
    topRightStats.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
    topRightStats.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    topRightStats.left = "-22px";
    topRightStats.top = "12px";
    topRightStats.height = "18px";
    topRightStats.spacing = 12;
    topRightStats.adaptWidthToChildren = true;
    topRightStats.isHitTestVisible = false;
    topRightStats.isPointerBlocker = false;
    root.addControl(topRightStats);

    const makeStatText = (name: string, color: string, initialText: string): TextBlock => {
      const tb = new TextBlock(name, initialText);
      tb.color = color;
      tb.fontFamily = "system-ui, sans-serif";
      tb.fontWeight = "500";
      tb.fontSize = 12;
      tb.resizeToFit = true;
      tb.height = "18px";
      tb.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
      tb.isHitTestVisible = false;
      tb.isPointerBlocker = false;
      return tb;
    };

    const initialGame = getGameInstance();
    let lastTimeSec = initialGame ? Math.max(0, Math.floor(initialGame.time)) : 0;
    const timeBlock = makeStatText("hudGameTime", "#bedcf0", formatGameTime(lastTimeSec));
    topRightStats.addControl(timeBlock);

    const engine = scene.getEngine();
    let lastFps = -1;
    let lastTick = 0;
    const fpsBlock = makeStatText("hudFps", "#8ce0b0", `${Math.round(engine.getFps())} FPS`);
    topRightStats.addControl(fpsBlock);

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

    let lastAnimTime = performance.now();
    let lastShipHudTick = 0;
    let lastShipTarget: unknown = null;
    const renderObserver = scene.onAfterRenderObservable.add(() => {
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

      const aimShips = isTorpedoAiming() ? getTorpedoAimShips() : [];
      if (aimShips.length > 0) {
        let readyCount = 0;
        let minCd = Infinity;
        for (const ship of aimShips) {
          if (!ship.alive) continue;
          const cd = Math.max(0, ship.torpCD);
          if (cd <= 0.05) readyCount += 1;
          else if (cd < minCd) minCd = cd;
        }
        const ready = readyCount > 0;
        torpedoAimPrefix.text = tRef.current("hud.torpedoAimPrefix");
        torpedoAimCancel.text = tRef.current("hud.torpedoAimCancel");
        if (aimShips.length === 1) {
          torpedoAimSuffix.text = ready
            ? tRef.current("hud.torpedoAimSuffixReady")
            : tRef.current("hud.torpedoAimSuffixCooldown", { time: minCd.toFixed(1) });
        } else {
          torpedoAimSuffix.text = ready
            ? tRef.current("hud.torpedoAimSuffixMultiReady", { ready: readyCount, total: aimShips.length })
            : tRef.current("hud.torpedoAimSuffixCooldown", { time: minCd.toFixed(1) });
        }
        const baseColor = ready ? "#6ee7b7" : "#fde68a";
        const pulsing = isTorpedoCancelHintPulsing();
        torpedoAimPrefix.color = baseColor;
        torpedoAimSuffix.color = baseColor;
        torpedoAimCancel.color = pulsing ? "#ffffff" : baseColor;
        torpedoAimCancel.fontWeight = pulsing ? "900" : "600";
        torpedoAimCancel.fontSize = pulsing ? 16.5 : 14.5;
        torpedoAimBanner.color = ready ? "rgba(52, 211, 153, 0.55)" : "rgba(251, 191, 36, 0.45)";
        if (!torpedoAimBanner.isVisible) torpedoAimBanner.isVisible = true;
      } else if (torpedoAimBanner.isVisible) {
        torpedoAimBanner.isVisible = false;
      }

      const game = getGameInstance();
      const timeSec = game ? Math.max(0, Math.floor(game.time)) : 0;
      if (timeSec !== lastTimeSec) {
        lastTimeSec = timeSec;
        timeBlock.text = formatGameTime(timeSec);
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
    const unsubscribeAutoTorpedo = subscribeAutoTorpedoEnabled((enabled) => {
      autoTorpedoBtn.setEnabled(enabled);
    });

    return () => {
      resetHudControlHovered();
      unsubscribeAutoTorpedo();
      unsubscribeMsaa();
      unsubscribeViewMode();
      scene.onAfterRenderObservable.remove(renderObserver);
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
