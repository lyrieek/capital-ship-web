// 海洋调试页的 Babylon GUI 控制面板与右上角 FPS 显示
import type { Scene } from "@babylonjs/core";
import { Button, Control, Rectangle, ScrollViewer, Slider, StackPanel, TextBlock } from "@babylonjs/gui";
import type { CameraViewMode } from "../babylon";
import { acquireGuiLayer } from "../babylon/gui";
import type { OceanKind } from "../expanse";

const DEG = "\u00B0";
export const SEGMENT_OPTIONS = [64, 128, 200, 256] as const;

export interface ExpanseGuiState {
  kind: OceanKind;
  amplitude: number;
  waveJitter: number;
  specStrength: number;
  specPower: number;
  azimuth: number;
  elevation: number;
  paused: boolean;
  timeScale: number;
  segments: number;
  showStats: boolean;
  cameraMode: CameraViewMode;
}

export interface ExpanseGuiCallbacks {
  t: (key: string) => string;
  onKindChange: (kind: OceanKind) => void;
  onAmplitudeChange: (value: number) => void;
  onWaveJitterChange: (value: number) => void;
  onSpecStrengthChange: (value: number) => void;
  onSpecPowerChange: (value: number) => void;
  onAzimuthChange: (value: number) => void;
  onElevationChange: (value: number) => void;
  onTogglePaused: () => void;
  onTimeScaleChange: (value: number) => void;
  onSegmentsChange: (segments: number) => void;
  onCameraModeChange: (mode: CameraViewMode) => void;
  onResetTilt: () => void;
  onToggleStats: () => void;
  onReset: () => void;
}

export interface ExpanseGuiHandle {
  sync(state: ExpanseGuiState): void;
  isPointerOver(): boolean;
  dispose(): void;
}

function makeLabel(text: string, color = "#cfe4f7", fontSize = 13, height = 20, bold = false): TextBlock {
  const block = new TextBlock();
  block.text = text;
  block.color = color;
  block.fontSize = fontSize;
  block.fontWeight = bold ? "600" : "400";
  block.height = `${height}px`;
  block.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  return block;
}

function makeSectionHeader(title: string): TextBlock {
  const header = makeLabel(title, "#7cc4ff", 13, 24, true);
  header.paddingTop = "6px";
  return header;
}

function makePillButton(name: string, label: string, width = "100%", height = 30): Button {
  const btn = Button.CreateSimpleButton(name, label);
  btn.width = width;
  btn.height = `${height}px`;
  btn.cornerRadius = 6;
  btn.thickness = 1;
  btn.fontSize = 13;
  btn.color = "#d8e9f8";
  btn.background = "rgba(25, 48, 70, 0.78)";
  btn.hoverCursor = "pointer";
  if (btn.textBlock) {
    btn.textBlock.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  }
  return btn;
}

function styleSelectableButton(btn: Button, active: boolean): void {
  btn.background = active ? "rgba(44, 118, 178, 0.92)" : "rgba(22, 42, 62, 0.78)";
  btn.color = active ? "#ffffff" : "#b8d2ea";
  btn.thickness = active ? 1.5 : 1;
}

function makeRow(name: string, height = 30, spacing = 8): StackPanel {
  const row = new StackPanel(name);
  row.isVertical = false;
  row.height = `${height}px`;
  row.width = "100%";
  row.spacing = spacing;
  return row;
}

interface SliderControl {
  sync(value: number): void;
}

function addSliderControl(
  stack: StackPanel,
  options: {
    name: string;
    label: string;
    min: number;
    max: number;
    step: number;
    initialValue: number;
    format: (value: number) => string;
    isSyncing: () => boolean;
    onChange: (value: number) => void;
  },
): SliderControl {
  const header = makeRow(`${options.name}Header`, 20, 0);
  const title = makeLabel(options.label, "#cfe4f7", 13, 20);
  title.width = "194px";
  const valueLabel = makeLabel(options.format(options.initialValue), "#8ce0b0", 13, 20, true);
  valueLabel.width = "70px";
  valueLabel.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  header.addControl(title);
  header.addControl(valueLabel);
  stack.addControl(header);

  const slider = new Slider(`${options.name}Slider`);
  slider.minimum = options.min;
  slider.maximum = options.max;
  slider.step = options.step;
  slider.value = options.initialValue;
  slider.height = "20px";
  slider.width = "100%";
  slider.color = "#5fb5ff";
  slider.background = "#1d3347";
  slider.borderColor = "#355a7a";
  slider.isThumbCircle = true;
  slider.thumbWidth = "15px";
  slider.onValueChangedObservable.add((val) => {
    const snapped = Math.round(val / options.step) * options.step;
    const clamped = Math.min(options.max, Math.max(options.min, snapped));
    valueLabel.text = options.format(clamped);
    if (!options.isSyncing()) {
      options.onChange(clamped);
    }
  });
  stack.addControl(slider);

  return {
    sync(value: number) {
      if (Math.abs(slider.value - value) > options.step * 0.25) {
        slider.value = value;
      }
      valueLabel.text = options.format(value);
    },
  };
}

function createFpsBlock(scene: Scene, root: Control & { addControl(control: Control): void }) {
  const fpsBlock = new TextBlock("expanseHudFps");
  fpsBlock.color = "#8ce0b0";
  fpsBlock.fontWeight = "500";
  fpsBlock.fontSize = 12;
  fpsBlock.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  fpsBlock.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  fpsBlock.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  fpsBlock.left = "-22px";
  fpsBlock.top = "12px";
  fpsBlock.width = "120px";
  fpsBlock.height = "18px";

  const engine = scene.getEngine();
  let lastFps = -1;
  let lastTick = 0;
  fpsBlock.text = `${Math.round(engine.getFps())} FPS`;
  root.addControl(fpsBlock);

  return () => {
    const now = performance.now();
    if (now - lastTick < 300) return;
    lastTick = now;
    const fps = Math.round(engine.getFps());
    if (fps !== lastFps) {
      lastFps = fps;
      fpsBlock.text = `${fps} FPS`;
    }
  };
}

// oxlint-disable-next-line max-statements max-lines-per-function
export function createExpanseGui(scene: Scene, initialState: ExpanseGuiState, callbacks: ExpanseGuiCallbacks): ExpanseGuiHandle {
  const { t } = callbacks;
  const layer = acquireGuiLayer(scene, "hud");
  const root = layer.container;
  let pointerOver = false;
  let syncing = false;

  const updateFps = createFpsBlock(scene, root);

  const panel = new Rectangle("expanseGuiPanel");
  panel.width = "308px";
  panel.height = "94%";
  panel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  panel.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  panel.left = "22px";
  panel.cornerRadius = 10;
  panel.thickness = 1;
  panel.color = "#2b4d6b";
  panel.background = "rgba(9, 20, 32, 0.88)";
  panel.isPointerBlocker = true;
  panel.onPointerEnterObservable.add(() => {
    pointerOver = true;
  });
  panel.onPointerOutObservable.add(() => {
    pointerOver = false;
  });
  root.addControl(panel);

  const scroll = new ScrollViewer("expanseGuiScroll");
  scroll.width = "100%";
  scroll.height = "100%";
  scroll.thickness = 0;
  scroll.paddingTop = "14px";
  scroll.paddingBottom = "14px";
  scroll.paddingLeft = "16px";
  scroll.paddingRight = "14px";
  scroll.barSize = 6;
  scroll.barColor = "#3c678d";
  scroll.barBackground = "rgba(15, 30, 45, 0.4)";
  panel.addControl(scroll);

  const stack = new StackPanel("expanseGuiStack");
  stack.width = "268px";
  stack.spacing = 7;
  scroll.addControl(stack);

  stack.addControl(makeLabel(t("expanse.controls"), "#eef6ff", 17, 28, true));

  // 1. 海域类型
  stack.addControl(makeSectionHeader(t("expanse.oceanKind")));
  const kindRow = makeRow("kindRow", 30, 8);
  const shallowBtn = makePillButton("kindShallowBtn", t("expanse.shallow"), "130px", 28);
  const deepBtn = makePillButton("kindDeepBtn", t("expanse.deep"), "130px", 28);
  shallowBtn.onPointerClickObservable.add(() => callbacks.onKindChange("shallow"));
  deepBtn.onPointerClickObservable.add(() => callbacks.onKindChange("deep"));
  kindRow.addControl(shallowBtn);
  kindRow.addControl(deepBtn);
  stack.addControl(kindRow);

  // 2. 动画控制
  stack.addControl(makeSectionHeader(t("expanse.animation")));
  const pauseBtn = makePillButton("pauseBtn", initialState.paused ? t("expanse.resume") : t("expanse.pause"), "100%", 28);
  pauseBtn.onPointerClickObservable.add(() => callbacks.onTogglePaused());
  stack.addControl(pauseBtn);

  const timeScaleSlider = addSliderControl(stack, {
    name: "timeScale",
    label: t("expanse.timeScale"),
    min: 0,
    max: 3,
    step: 0.1,
    initialValue: initialState.timeScale,
    format: (v) => `${v.toFixed(1)}x`,
    isSyncing: () => syncing,
    onChange: callbacks.onTimeScaleChange,
  });

  // 3. 波浪参数
  stack.addControl(makeSectionHeader(t("expanse.wave")));
  const amplitudeSlider = addSliderControl(stack, {
    name: "amplitude",
    label: t("expanse.waveHeight"),
    min: 0,
    max: 2,
    step: 0.05,
    initialValue: initialState.amplitude,
    format: (v) => v.toFixed(2),
    isSyncing: () => syncing,
    onChange: callbacks.onAmplitudeChange,
  });
  const waveJitterSlider = addSliderControl(stack, {
    name: "waveJitter",
    label: t("expanse.waveJitter"),
    min: 0,
    max: 2,
    step: 0.05,
    initialValue: initialState.waveJitter,
    format: (v) => v.toFixed(2),
    isSyncing: () => syncing,
    onChange: callbacks.onWaveJitterChange,
  });
  const specStrengthSlider = addSliderControl(stack, {
    name: "specStrength",
    label: t("expanse.specStrength"),
    min: 0,
    max: 2,
    step: 0.02,
    initialValue: initialState.specStrength,
    format: (v) => v.toFixed(2),
    isSyncing: () => syncing,
    onChange: callbacks.onSpecStrengthChange,
  });
  const specPowerSlider = addSliderControl(stack, {
    name: "specPower",
    label: t("expanse.specPower"),
    min: 8,
    max: 160,
    step: 1,
    initialValue: initialState.specPower,
    format: (v) => v.toFixed(0),
    isSyncing: () => syncing,
    onChange: callbacks.onSpecPowerChange,
  });

  // 4. 光照参数
  stack.addControl(makeSectionHeader(t("expanse.light")));
  const azimuthSlider = addSliderControl(stack, {
    name: "azimuth",
    label: t("expanse.lightAzimuth"),
    min: 0,
    max: 360,
    step: 1,
    initialValue: initialState.azimuth,
    format: (v) => `${v.toFixed(0)}${DEG}`,
    isSyncing: () => syncing,
    onChange: callbacks.onAzimuthChange,
  });
  const elevationSlider = addSliderControl(stack, {
    name: "elevation",
    label: t("expanse.lightElevation"),
    min: 10,
    max: 85,
    step: 1,
    initialValue: initialState.elevation,
    format: (v) => `${v.toFixed(0)}${DEG}`,
    isSyncing: () => syncing,
    onChange: callbacks.onElevationChange,
  });

  // 5. 网格细分数
  stack.addControl(makeSectionHeader(`${t("expanse.mesh")} (${t("expanse.meshSegments")})`));
  const segmentsRow = makeRow("segmentsRow", 30, 6);
  const segmentButtons = new Map<number, Button>();
  for (const seg of SEGMENT_OPTIONS) {
    const btn = makePillButton(`segBtn_${seg}`, String(seg), "62px", 28);
    btn.onPointerClickObservable.add(() => callbacks.onSegmentsChange(seg));
    segmentsRow.addControl(btn);
    segmentButtons.set(seg, btn);
  }
  stack.addControl(segmentsRow);

  // 6. 相机视角与手动倾斜摆动（游戏同款中键拖拽 / 双击复位）
  stack.addControl(makeSectionHeader(t("expanse.camera")));
  const cameraModeRow = makeRow("cameraModeRow", 30, 8);
  const orthoBtn = makePillButton("camOrthoBtn", t("hud.cameraOrtho"), "130px", 28);
  const overviewBtn = makePillButton("camOverviewBtn", t("hud.cameraAutoOverview"), "130px", 28);
  orthoBtn.onPointerClickObservable.add(() => callbacks.onCameraModeChange("ortho"));
  overviewBtn.onPointerClickObservable.add(() => callbacks.onCameraModeChange("autoOverview"));
  cameraModeRow.addControl(orthoBtn);
  cameraModeRow.addControl(overviewBtn);
  stack.addControl(cameraModeRow);

  const resetTiltBtn = makePillButton("resetTiltBtn", t("expanse.resetTilt"), "100%", 28);
  resetTiltBtn.onPointerClickObservable.add(() => callbacks.onResetTilt());
  stack.addControl(resetTiltBtn);

  const cameraHint = makeLabel(t("expanse.cameraHint"), "rgba(180, 212, 240, 0.78)", 12, 36);
  cameraHint.textWrapping = true;
  stack.addControl(cameraHint);

  // 7. 统计开关与重置
  const actionRow = makeRow("actionRow", 30, 8);
  const statsBtn = makePillButton("statsToggleBtn", t("expanse.showStats"), "130px", 28);
  const resetBtn = makePillButton("resetBtn", t("expanse.reset"), "130px", 28);
  statsBtn.onPointerClickObservable.add(() => callbacks.onToggleStats());
  resetBtn.onPointerClickObservable.add(() => callbacks.onReset());
  actionRow.addControl(statsBtn);
  actionRow.addControl(resetBtn);
  stack.addControl(actionRow);

  // 8. 参数读数
  const statsHeader = makeSectionHeader(t("expanse.stats"));
  stack.addControl(statsHeader);
  const statsBlock = makeLabel("", "#b8d2ea", 12, 110);
  statsBlock.textWrapping = true;
  statsBlock.lineSpacing = "4px";
  stack.addControl(statsBlock);

  const renderObserver = scene.onAfterRenderObservable.add(updateFps);

  const sync = (state: ExpanseGuiState) => {
    syncing = true;
    try {
      styleSelectableButton(shallowBtn, state.kind === "shallow");
      styleSelectableButton(deepBtn, state.kind === "deep");
      if (pauseBtn.textBlock) {
        pauseBtn.textBlock.text = state.paused ? t("expanse.resume") : t("expanse.pause");
      }
      styleSelectableButton(pauseBtn, state.paused);
      timeScaleSlider.sync(state.timeScale);
      amplitudeSlider.sync(state.amplitude);
      waveJitterSlider.sync(state.waveJitter);
      specStrengthSlider.sync(state.specStrength);
      specPowerSlider.sync(state.specPower);
      azimuthSlider.sync(state.azimuth);
      elevationSlider.sync(state.elevation);
      for (const [seg, btn] of segmentButtons) {
        styleSelectableButton(btn, state.segments === seg);
      }
      styleSelectableButton(orthoBtn, state.cameraMode === "ortho");
      styleSelectableButton(overviewBtn, state.cameraMode === "autoOverview");
      styleSelectableButton(statsBtn, state.showStats);

      statsHeader.isVisible = state.showStats;
      statsBlock.isVisible = state.showStats;
      statsBlock.text = [
        `${t("expanse.waveHeight")}: ${state.amplitude.toFixed(2)}    ${t("expanse.waveJitter")}: ${state.waveJitter.toFixed(2)}`,
        `${t("expanse.specStrength")}: ${state.specStrength.toFixed(2)}    ${t("expanse.specPower")}: ${state.specPower.toFixed(0)}`,
        `${t("expanse.lightAzimuth")}: ${state.azimuth.toFixed(0)}${DEG}    ${t("expanse.lightElevation")}: ${state.elevation.toFixed(0)}${DEG}`,
        `${t("expanse.meshSegments")}: ${state.segments}`,
      ].join("\n");
    } finally {
      syncing = false;
    }
  };

  sync(initialState);

  return {
    sync,
    isPointerOver: () => pointerOver,
    dispose() {
      scene.onAfterRenderObservable.remove(renderObserver);
      layer.dispose();
    },
  };
}
