// 舰船调试页的 Babylon GUI 控制面板与右上角 FPS 显示
import type { Scene } from "@babylonjs/core";
import { Button, Control, Rectangle, ScrollViewer, Slider, StackPanel, TextBlock } from "@babylonjs/gui";
import type { CameraViewMode } from "../babylon";
import { acquireGuiLayer } from "../babylon/gui";
import { getShipClassIds, getShipClassSpec, type ShipClassId, type ShipClassSpec } from "../ship/ship-class";
import { P } from "../game/utils";

export type ShipClassFilter = "all" | ShipClassId;
export type ShipTeamFilter = "both" | "red" | "blue";
export type ShipOceanMode = "shallow" | "deep" | "off";

export const SHIP_SIZE_MIN = 0.5;
export const SHIP_SIZE_MAX = 2.0;
export const SHIP_SIZE_STEP = 0.1;

export const HUE_OFFSET_MIN = -180;
export const HUE_OFFSET_MAX = 180;
export const HUE_OFFSET_STEP = 5;

export const TEAM_TINT_MIN = 0;
export const TEAM_TINT_MAX = 2.5;
export const TEAM_TINT_STEP = 0.1;

export const GRAY_BRIGHTNESS_MIN = 0.7;
export const GRAY_BRIGHTNESS_MAX = 1.3;
export const GRAY_BRIGHTNESS_STEP = 0.05;

export interface SelectedShipSnapshot {
  name: string;
  team: "red" | "blue";
  shipClass: ShipClassId;
  hp: number;
  maxHp: number;
  speed: number;
  state: string;
}

export interface ShipGuiState {
  classFilter: ShipClassFilter;
  teamFilter: ShipTeamFilter;
  shipSize: number;
  hueOffset: number;
  teamTintScale: number;
  grayBrightness: number;
  oceanMode: ShipOceanMode;
  showRestrictArea: boolean;
  paused: boolean;
  cameraMode: CameraViewMode;
  selectedCount: number;
  totalCount: number;
  aliveCount: number;
  selectedShip: SelectedShipSnapshot | null;
}

export interface ShipGuiCallbacks {
  t: (key: string) => string;
  onClassFilterChange: (filter: ShipClassFilter) => void;
  onTeamFilterChange: (filter: ShipTeamFilter) => void;
  onShipSizeChange: (size: number) => void;
  onHueOffsetChange: (deg: number) => void;
  onTeamTintScaleChange: (scale: number) => void;
  onGrayBrightnessChange: (brightness: number) => void;
  onResetColors: () => void;
  onOceanModeChange: (mode: ShipOceanMode) => void;
  onToggleRestrictArea: () => void;
  onTogglePaused: () => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onDamageSelected: () => void;
  onFireDemo: () => void;
  onHealAll: () => void;
  onReset: () => void;
  onCameraModeChange: (mode: CameraViewMode) => void;
  onResetTilt: () => void;
}

export interface ShipGuiHandle {
  sync(state: ShipGuiState): void;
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

function makePillButton(name: string, label: string, width = "100%", height = 28): Button {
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
  const fpsBlock = new TextBlock("shipHudFps");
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

function resolveShipSpecForGui(classId: ShipClassId): ShipClassSpec {
  return getShipClassSpec(classId);
}

function resolveClassLabel(classId: ShipClassId, t: (key: string) => string): string {
  const spec = resolveShipSpecForGui(classId);
  return spec.name ?? t(spec.nameKey);
}

function getPlaygroundShipClassIds(): ShipClassId[] {
  return getShipClassIds();
}

// oxlint-disable-next-line max-statements max-lines-per-function
export function createShipGui(scene: Scene, initialState: ShipGuiState, callbacks: ShipGuiCallbacks): ShipGuiHandle {
  const { t } = callbacks;
  const layer = acquireGuiLayer(scene, "hud");
  const root = layer.container;
  let pointerOver = false;
  let syncing = false;

  const updateFps = createFpsBlock(scene, root);

  const panel = new Rectangle("shipGuiPanel");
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

  const scroll = new ScrollViewer("shipGuiScroll");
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

  const stack = new StackPanel("shipGuiStack");
  stack.width = "268px";
  stack.spacing = 7;
  scroll.addControl(stack);

  stack.addControl(makeLabel(t("ship.controls"), "#eef6ff", 17, 28, true));

  // 1. 展示舰种（全部 / 各已注册舰种）
  stack.addControl(makeSectionHeader(t("ship.displayClass")));
  const classButtons = new Map<ShipClassFilter, Button>();
  const allClassBtn = makePillButton("classBtn_all", t("ship.classAll"), "100%", 28);
  allClassBtn.onPointerClickObservable.add(() => callbacks.onClassFilterChange("all"));
  stack.addControl(allClassBtn);
  classButtons.set("all", allClassBtn);

  const classIds = getPlaygroundShipClassIds();
  for (let i = 0; i < classIds.length; i += 2) {
    const row = makeRow(`classRow_${i}`, 28, 8);
    const pair = classIds.slice(i, i + 2);
    const btnWidth = pair.length === 1 ? "268px" : "130px";
    for (const id of pair) {
      const btn = makePillButton(`classBtn_${id}`, resolveClassLabel(id, t), btnWidth, 28);
      btn.onPointerClickObservable.add(() => callbacks.onClassFilterChange(id));
      row.addControl(btn);
      classButtons.set(id, btn);
    }
    stack.addControl(row);
  }

  // 2. 展示阵营（双方 / 红方 / 蓝方）
  stack.addControl(makeSectionHeader(t("ship.displayTeam")));
  const teamRow = makeRow("teamRow", 28, 6);
  const teamBothBtn = makePillButton("teamBtn_both", t("ship.teamBoth"), "85px", 28);
  const teamRedBtn = makePillButton("teamBtn_red", t("ship.teamRed"), "85px", 28);
  const teamBlueBtn = makePillButton("teamBtn_blue", t("ship.teamBlue"), "85px", 28);
  teamBothBtn.onPointerClickObservable.add(() => callbacks.onTeamFilterChange("both"));
  teamRedBtn.onPointerClickObservable.add(() => callbacks.onTeamFilterChange("red"));
  teamBlueBtn.onPointerClickObservable.add(() => callbacks.onTeamFilterChange("blue"));
  teamRow.addControl(teamBothBtn);
  teamRow.addControl(teamRedBtn);
  teamRow.addControl(teamBlueBtn);
  stack.addControl(teamRow);

  // 3. 缩放比例滑块
  stack.addControl(makeSectionHeader(t("ship.shipSize")));
  const sizeSlider = addSliderControl(stack, {
    name: "shipSize",
    label: t("ship.scaleLabel"),
    min: SHIP_SIZE_MIN,
    max: SHIP_SIZE_MAX,
    step: SHIP_SIZE_STEP,
    initialValue: initialState.shipSize,
    format: (v) => `${v.toFixed(1)}x`,
    isSyncing: () => syncing,
    onChange: callbacks.onShipSizeChange,
  });

  // 3b. 颜色参数（色相偏移 / 阵营色浓度 / 军舰灰明度）
  stack.addControl(makeSectionHeader(t("ship.colorSection")));
  const hueSlider = addSliderControl(stack, {
    name: "hueOffset",
    label: t("ship.hueOffset"),
    min: HUE_OFFSET_MIN,
    max: HUE_OFFSET_MAX,
    step: HUE_OFFSET_STEP,
    initialValue: initialState.hueOffset,
    format: (v) => `${v > 0 ? "+" : ""}${Math.round(v)}°`,
    isSyncing: () => syncing,
    onChange: callbacks.onHueOffsetChange,
  });
  const tintSlider = addSliderControl(stack, {
    name: "teamTintScale",
    label: t("ship.teamTintScale"),
    min: TEAM_TINT_MIN,
    max: TEAM_TINT_MAX,
    step: TEAM_TINT_STEP,
    initialValue: initialState.teamTintScale,
    format: (v) => `${v.toFixed(1)}x`,
    isSyncing: () => syncing,
    onChange: callbacks.onTeamTintScaleChange,
  });
  const brightnessSlider = addSliderControl(stack, {
    name: "grayBrightness",
    label: t("ship.grayBrightness"),
    min: GRAY_BRIGHTNESS_MIN,
    max: GRAY_BRIGHTNESS_MAX,
    step: GRAY_BRIGHTNESS_STEP,
    initialValue: initialState.grayBrightness,
    format: (v) => v.toFixed(2),
    isSyncing: () => syncing,
    onChange: callbacks.onGrayBrightnessChange,
  });
  const resetColorsBtn = makePillButton("resetColorsBtn", t("ship.resetColors"), "100%", 26);
  resetColorsBtn.onPointerClickObservable.add(() => callbacks.onResetColors());
  stack.addControl(resetColorsBtn);

  // 4. 海面与辅助显示
  stack.addControl(makeSectionHeader(t("ship.environment")));
  const oceanRow = makeRow("oceanRow", 28, 6);
  const oceanShallowBtn = makePillButton("oceanShallowBtn", t("expanse.shallow"), "85px", 28);
  const oceanDeepBtn = makePillButton("oceanDeepBtn", t("expanse.deep"), "85px", 28);
  const oceanOffBtn = makePillButton("oceanOffBtn", t("ship.oceanOff"), "85px", 28);
  oceanShallowBtn.onPointerClickObservable.add(() => callbacks.onOceanModeChange("shallow"));
  oceanDeepBtn.onPointerClickObservable.add(() => callbacks.onOceanModeChange("deep"));
  oceanOffBtn.onPointerClickObservable.add(() => callbacks.onOceanModeChange("off"));
  oceanRow.addControl(oceanShallowBtn);
  oceanRow.addControl(oceanDeepBtn);
  oceanRow.addControl(oceanOffBtn);
  stack.addControl(oceanRow);

  const toggleRow = makeRow("toggleRow", 28, 8);
  const restrictBtn = makePillButton("restrictToggleBtn", t("ship.showRestrict"), "130px", 28);
  const pauseBtn = makePillButton("pauseToggleBtn", initialState.paused ? t("expanse.resume") : t("expanse.pause"), "130px", 28);
  restrictBtn.onPointerClickObservable.add(() => callbacks.onToggleRestrictArea());
  pauseBtn.onPointerClickObservable.add(() => callbacks.onTogglePaused());
  toggleRow.addControl(restrictBtn);
  toggleRow.addControl(pauseBtn);
  stack.addControl(toggleRow);

  // 5. 互动操作
  stack.addControl(makeSectionHeader(t("ship.actions")));
  const selectRow = makeRow("selectRow", 28, 8);
  const selectAllBtn = makePillButton("selectAllBtn", t("ship.selectAll"), "130px", 28);
  const clearSelBtn = makePillButton("clearSelectionBtn", t("ship.clearSelection"), "130px", 28);
  selectAllBtn.onPointerClickObservable.add(() => callbacks.onSelectAll());
  clearSelBtn.onPointerClickObservable.add(() => callbacks.onClearSelection());
  selectRow.addControl(selectAllBtn);
  selectRow.addControl(clearSelBtn);
  stack.addControl(selectRow);

  const combatRow = makeRow("combatRow", 28, 8);
  const damageBtn = makePillButton("damageBtn", t("ship.damageTest"), "130px", 28);
  const fireBtn = makePillButton("fireDemoBtn", t("ship.fireTest"), "130px", 28);
  damageBtn.onPointerClickObservable.add(() => callbacks.onDamageSelected());
  fireBtn.onPointerClickObservable.add(() => callbacks.onFireDemo());
  combatRow.addControl(damageBtn);
  combatRow.addControl(fireBtn);
  stack.addControl(combatRow);

  const resetRow = makeRow("resetRow", 28, 8);
  const healBtn = makePillButton("healAllBtn", t("ship.healAll"), "130px", 28);
  const resetBtn = makePillButton("resetBtn", t("ship.reset"), "130px", 28);
  healBtn.onPointerClickObservable.add(() => callbacks.onHealAll());
  resetBtn.onPointerClickObservable.add(() => callbacks.onReset());
  resetRow.addControl(healBtn);
  resetRow.addControl(resetBtn);
  stack.addControl(resetRow);

  // 6. 视角控制
  stack.addControl(makeSectionHeader(t("expanse.camera")));
  const cameraModeRow = makeRow("cameraModeRow", 28, 8);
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

  const cameraHint = makeLabel(t("expanse.cameraHint"), "rgba(180, 212, 240, 0.78)", 12, 34);
  cameraHint.textWrapping = true;
  stack.addControl(cameraHint);

  // 7. 操作提示
  const hintLabel = makeLabel(t("ship.hint"), "rgba(180, 212, 240, 0.78)", 12, 44);
  hintLabel.textWrapping = true;
  stack.addControl(hintLabel);

  // 8. 舰船数据
  stack.addControl(makeSectionHeader(t("ship.stats")));
  const statsBlock = makeLabel("", "#b8d2ea", 12, 132);
  statsBlock.textWrapping = true;
  statsBlock.lineSpacing = "4px";
  stack.addControl(statsBlock);

  const renderObserver = scene.onAfterRenderObservable.add(updateFps);

  const sync = (state: ShipGuiState) => {
    syncing = true;
    try {
      for (const [id, btn] of classButtons) {
        styleSelectableButton(btn, state.classFilter === id);
      }
      styleSelectableButton(teamBothBtn, state.teamFilter === "both");
      styleSelectableButton(teamRedBtn, state.teamFilter === "red");
      styleSelectableButton(teamBlueBtn, state.teamFilter === "blue");

      sizeSlider.sync(state.shipSize);
      hueSlider.sync(state.hueOffset);
      tintSlider.sync(state.teamTintScale);
      brightnessSlider.sync(state.grayBrightness);

      styleSelectableButton(oceanShallowBtn, state.oceanMode === "shallow");
      styleSelectableButton(oceanDeepBtn, state.oceanMode === "deep");
      styleSelectableButton(oceanOffBtn, state.oceanMode === "off");

      styleSelectableButton(restrictBtn, state.showRestrictArea);
      if (pauseBtn.textBlock) {
        pauseBtn.textBlock.text = state.paused ? t("expanse.resume") : t("expanse.pause");
      }
      styleSelectableButton(pauseBtn, state.paused);

      clearSelBtn.isEnabled = state.selectedCount > 0;
      clearSelBtn.alpha = state.selectedCount > 0 ? 1 : 0.45;

      styleSelectableButton(orthoBtn, state.cameraMode === "ortho");
      styleSelectableButton(overviewBtn, state.cameraMode === "autoOverview");

      const lines = [`${t("ship.selected")}: ${state.selectedCount}    ${t("ship.aliveCount")}: ${state.aliveCount}/${state.totalCount}`];

      if (state.selectedShip) {
        const s = state.selectedShip;
        const spec = resolveShipSpecForGui(s.shipClass);
        const teamLabel = s.team === "red" ? t("ship.teamRed") : t("ship.teamBlue");
        lines.push(
          `${s.name} (${teamLabel} · ${resolveClassLabel(s.shipClass, t)})`,
          `${t("shipHud.panel.hp")}: ${Math.round(s.hp)}/${s.maxHp}    ${t("shipHud.panel.speed")}: ${Math.round(s.speed)}`,
          `${t("ships.size")}: ${spec.len}×${spec.wid}    ${t("ships.guns")}: ${spec.turrets.length}`,
          `${t("ships.torpedoSalvo")}: ${spec.torpedoSalvoMax > 0 ? `${spec.torpedoSalvoMin}~${spec.torpedoSalvoMax}` : "—"}`,
        );
      } else if (state.classFilter === "all") {
        lines.push(t("ship.classHint"));
      } else {
        const spec = resolveShipSpecForGui(state.classFilter);
        lines.push(
          `${resolveClassLabel(spec.id, t)} (${spec.id})`,
          `${t("ships.size")}: ${spec.len}×${spec.wid}    ${t("ships.hp")}: ${spec.maxHp}`,
          `${t("ships.guns")}: ${spec.turrets.length}    ${t("ships.speed")}: ${Math.round(P.moveSpeed * spec.cruiseFactor)}`,
          `${t("ships.torpedoSalvo")}: ${spec.torpedoSalvoMax > 0 ? `${spec.torpedoSalvoMin}~${spec.torpedoSalvoMax}` : "—"}`,
        );
      }

      statsBlock.text = lines.join("\n");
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
