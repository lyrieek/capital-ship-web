// 武器调试页的 Babylon GUI 控制面板（含 Grid 3D 火炮预览、仰角控制与视角切换）与右上角 FPS 显示
import { Color4, FreeCamera, RenderTargetTexture, Vector3, type Scene } from "@babylonjs/core";
import { Button, Control, Grid, Image as GuiImage, Rectangle, ScrollViewer, Slider, StackPanel, TextBlock } from "@babylonjs/gui";
import { acquireGuiLayer } from "../babylon/gui";
import {
  createTurret3D,
  getTurretSpec,
  getWeaponKindSpec,
  getWeaponSpec,
  isWeaponKindImplemented,
  TURRET_SPECS,
  WEAPON_IDS,
  WEAPON_KIND_IDS,
  type TurretSpec,
  type TurretVariant,
  type WeaponId,
} from "../weapons";

const SALVO_MIN = 1;
const SALVO_MAX = 50;
const PLANNED_WEAPON_KINDS = WEAPON_KIND_IDS.filter((kind) => !isWeaponKindImplemented(kind));
const THUMB_W = 104;
const THUMB_H = 84;
const TURRET_GRID_COLS = 3;
const THUMB_LAYER = 268_435_456;

export type DebugTeam = "blue" | "red";
export type WeaponsCameraView = "top" | "angled";

export interface WeaponsGuiState {
  weapon: WeaponId;
  turret: TurretVariant;
  team: DebugTeam;
  cameraView: WeaponsCameraView;
  autoElevation: boolean;
  elevationDeg: number;
  salvo: number;
  bend: number;
  showPath: boolean;
  showTrail: boolean;
  showTarget: boolean;
  autoFire: boolean;
  live: number;
  fired: number;
  hits: number;
}

export interface WeaponsGuiCallbacks {
  t: (key: string) => string;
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

export interface WeaponsGuiHandle {
  sync(state: WeaponsGuiState): void;
  setLiveElevationDeg(deg: number): void;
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

function styleTurretCard(card: Rectangle, active: boolean): void {
  card.background = active ? "rgba(38, 104, 162, 0.88)" : "rgba(18, 36, 54, 0.82)";
  card.color = active ? "#7cc4ff" : "#264866";
  card.thickness = active ? 1.5 : 1;
}

/** 离屏渲染公共 3D 炮塔缩略图并写入 Babylon GUI Image */
function renderTurretThumbnails(scene: Scene, images: Map<TurretVariant, GuiImage>, isDisposed: () => boolean): void {
  const thumbCam = new FreeCamera("turretThumbCam", new Vector3(18, -48, -50), scene);
  thumbCam.setTarget(new Vector3(14, 0, -4));
  thumbCam.fov = 0.72;
  thumbCam.minZ = 1;
  thumbCam.maxZ = 200;
  thumbCam.layerMask = THUMB_LAYER;

  const rtt = new RenderTargetTexture("turretThumbRtt", { width: THUMB_W, height: THUMB_H }, scene, false);
  rtt.clearColor = new Color4(0, 0, 0, 0);
  rtt.activeCamera = thumbCam;

  const canvas = document.createElement("canvas");
  canvas.width = THUMB_W;
  canvas.height = THUMB_H;
  const ctx = canvas.getContext("2d");

  const removeRttFromScene = () => {
    const idx = scene.customRenderTargets.indexOf(rtt);
    if (idx !== -1) scene.customRenderTargets.splice(idx, 1);
  };

  const cleanup = () => {
    removeRttFromScene();
    rtt.dispose();
    thumbCam.dispose();
  };

  const renderNext = (index: number): void => {
    if (isDisposed() || index >= TURRET_SPECS.length || !ctx) {
      cleanup();
      return;
    }

    const spec = TURRET_SPECS[index];
    const img = images.get(spec.id);
    if (!img) {
      renderNext(index + 1);
      return;
    }

    const turret = createTurret3D({
      name: `thumb_${spec.id}`,
      scene,
      variant: spec.id,
      radius: 14,
      barrelLen: 32,
      lightHex: "#7cc4ff",
      darkHex: "#1d5c9e",
      scale: spec.scale,
      includeBarbette: true,
    });
    turret.setAimAngle(-0.42);
    // 缩略图给予轻微上扬的炮口仰角（~14°），展示炮塔与炮管的立体层次
    turret.setElevation(0.24);
    turret.pivot.computeWorldMatrix(true);
    turret.trunnionPivot.computeWorldMatrix(true);
    turret.houseMesh.computeWorldMatrix(true);
    for (const barrel of turret.barrelMeshes) {
      barrel.computeWorldMatrix(true);
      barrel.layerMask = THUMB_LAYER;
    }
    turret.barbetteMesh?.computeWorldMatrix(true);
    thumbCam.getViewMatrix(true);
    turret.houseMesh.layerMask = THUMB_LAYER;
    if (turret.barbetteMesh) turret.barbetteMesh.layerMask = THUMB_LAYER;
    rtt.renderList = [turret.houseMesh, ...turret.barrelMeshes, ...(turret.barbetteMesh ? [turret.barbetteMesh] : [])];

    turret.material.forceCompilation(turret.houseMesh, () => {
      if (isDisposed()) {
        turret.dispose();
        cleanup();
        return;
      }
      if (!scene.customRenderTargets.includes(rtt)) {
        scene.customRenderTargets.push(rtt);
      }
      rtt.onAfterRenderObservable.addOnce(() => {
        removeRttFromScene();
        const readPromise = rtt.readPixels();
        if (!readPromise) {
          turret.dispose();
          renderNext(index + 1);
          return;
        }
        readPromise
          .then((pixels) => {
            turret.dispose();
            if (isDisposed() || !pixels) {
              cleanup();
              return;
            }
            const src = new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength);
            let hasVisiblePixel = false;
            for (let p = 3; p < src.length; p += 4) {
              if (src[p] > 0) {
                hasVisiblePixel = true;
                break;
              }
            }
            if (!hasVisiblePixel) {
              scene.onAfterRenderObservable.addOnce(() => renderNext(index));
              return;
            }
            const imgData = ctx.createImageData(THUMB_W, THUMB_H);
            const dst = imgData.data;
            const rowBytes = THUMB_W * 4;
            for (let y = 0; y < THUMB_H; y++) {
              const srcOffset = (THUMB_H - 1 - y) * rowBytes;
              dst.set(src.subarray(srcOffset, srcOffset + rowBytes), y * rowBytes);
            }
            ctx.putImageData(imgData, 0, 0);
            img.source = canvas.toDataURL();
            img.markAsDirty();
            renderNext(index + 1);
          })
          .catch(() => {
            turret.dispose();
            cleanup();
          });
      });
    });
  };

  renderNext(0);
}

/** 构建 Babylon Grid UI 展示公共火炮集合 */
function buildTurretGrid(
  specs: readonly TurretSpec[],
  t: (key: string, opts?: Record<string, unknown>) => string,
  onSelect: (id: TurretVariant) => void,
): {
  grid: Grid;
  cards: Map<TurretVariant, Rectangle>;
  images: Map<TurretVariant, GuiImage>;
} {
  const cols = Math.min(TURRET_GRID_COLS, Math.max(1, specs.length));
  const rows = Math.ceil(specs.length / cols);
  const rowHeight = 104;

  const grid = new Grid("turretGrid");
  grid.width = "100%";
  grid.height = `${rows * rowHeight + 8}px`;
  grid.paddingTop = "4px";
  grid.paddingBottom = "4px";
  for (let c = 0; c < cols; c++) grid.addColumnDefinition(1 / cols);
  for (let r = 0; r < rows; r++) grid.addRowDefinition(rowHeight, true);

  const cards = new Map<TurretVariant, Rectangle>();
  const images = new Map<TurretVariant, GuiImage>();

  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i];
    const row = Math.floor(i / cols);
    const col = i % cols;

    const card = new Rectangle(`turretCard_${spec.id}`);
    card.width = "84px";
    card.height = "96px";
    card.cornerRadius = 6;
    card.thickness = 1;
    card.hoverCursor = "pointer";
    card.onPointerClickObservable.add(() => onSelect(spec.id));

    const img = new GuiImage(`turretThumb_${spec.id}`);
    img.width = "76px";
    img.height = "64px";
    img.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    img.top = "5px";
    img.stretch = GuiImage.STRETCH_UNIFORM;
    card.addControl(img);

    const label = new TextBlock(`turretLabel_${spec.id}`, t(spec.labelKey, { defaultValue: spec.label }));
    label.fontSize = 11;
    label.color = "#d8ebff";
    label.height = "20px";
    label.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
    label.top = "-4px";
    card.addControl(label);

    grid.addControl(card, row, col);
    cards.set(spec.id, card);
    images.set(spec.id, img);
  }

  return { grid, cards, images };
}

function createFpsBlock(scene: Scene, root: Control & { addControl(control: Control): void }) {
  const fpsBlock = new TextBlock("weaponsHudFps");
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
export function createWeaponsGui(scene: Scene, initialState: WeaponsGuiState, callbacks: WeaponsGuiCallbacks): WeaponsGuiHandle {
  const { t } = callbacks;
  const layer = acquireGuiLayer(scene, "hud");
  const root = layer.container;
  let pointerOver = false;
  let disposed = false;
  let syncingElevationSlider = false;
  let latestState = initialState;

  const updateFps = createFpsBlock(scene, root);

  // 左侧 Babylon GUI 控制面板（内边距充足，文字清晰）
  const panel = new Rectangle("weaponsGuiPanel");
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

  const scroll = new ScrollViewer("weaponsGuiScroll");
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

  const stack = new StackPanel("weaponsGuiStack");
  stack.width = "268px";
  stack.spacing = 7;
  scroll.addControl(stack);

  stack.addControl(makeLabel(t("weapons.controls"), "#eef6ff", 17, 28, true));

  // 1. 武器选择
  stack.addControl(makeSectionHeader(t("weapons.weapon")));
  const weaponButtons = new Map<WeaponId, Button>();
  for (const id of WEAPON_IDS) {
    const btn = makePillButton(`weaponBtn_${id}`, t(`weapons.${id}`), "100%", 30);
    btn.onPointerClickObservable.add(() => callbacks.onWeaponChange(id));
    stack.addControl(btn);
    weaponButtons.set(id, btn);
  }

  // 2. 火炮类型（Babylon Grid 展示公共火炮集合 TURRET_SPECS）
  stack.addControl(makeSectionHeader(t("weapons.turretType")));
  const { grid: turretGrid, cards: turretCards, images: turretImages } = buildTurretGrid(TURRET_SPECS, t, callbacks.onTurretChange);
  stack.addControl(turretGrid);

  scene.onAfterRenderObservable.addOnce(() => {
    if (!disposed) renderTurretThumbnails(scene, turretImages, () => disposed);
  });

  // 3. 视角切换（俯视作战 / 侧斜特写）
  stack.addControl(makeSectionHeader("预览视角"));
  const viewRow = new StackPanel("viewRow");
  viewRow.isVertical = false;
  viewRow.height = "30px";
  viewRow.width = "100%";
  viewRow.spacing = 8;
  const topViewBtn = makePillButton("viewTopBtn", "俯视作战", "130px", 28);
  const angledViewBtn = makePillButton("viewAngledBtn", "侧斜特写", "130px", 28);
  topViewBtn.onPointerClickObservable.add(() => callbacks.onCameraViewChange("top"));
  angledViewBtn.onPointerClickObservable.add(() => callbacks.onCameraViewChange("angled"));
  viewRow.addControl(topViewBtn);
  viewRow.addControl(angledViewBtn);
  stack.addControl(viewRow);

  // 4. 炮口仰角控制（随瞄准距离自动抬起 / 手动调节）
  stack.addControl(makeSectionHeader("炮口仰角"));
  const elevModeRow = new StackPanel("elevModeRow");
  elevModeRow.isVertical = false;
  elevModeRow.height = "30px";
  elevModeRow.width = "100%";
  elevModeRow.spacing = 8;
  const autoElevBtn = makePillButton("autoElevBtn", "随距离自动", "130px", 28);
  const manualElevBtn = makePillButton("manualElevBtn", "手动仰角", "130px", 28);
  autoElevBtn.onPointerClickObservable.add(() => callbacks.onAutoElevationToggle(true));
  manualElevBtn.onPointerClickObservable.add(() => callbacks.onAutoElevationToggle(false));
  elevModeRow.addControl(autoElevBtn);
  elevModeRow.addControl(manualElevBtn);
  stack.addControl(elevModeRow);

  const elevHeader = new StackPanel("elevHeader");
  elevHeader.isVertical = false;
  elevHeader.height = "20px";
  elevHeader.width = "100%";
  const elevTitle = makeLabel("当前仰角", "#cfe4f7", 13, 20);
  elevTitle.width = "194px";
  const elevValue = makeLabel(`${Math.round(initialState.elevationDeg)}°`, "#8ce0b0", 13, 20, true);
  elevValue.width = "70px";
  elevValue.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  elevHeader.addControl(elevTitle);
  elevHeader.addControl(elevValue);
  stack.addControl(elevHeader);

  const elevSlider = new Slider("elevSlider");
  elevSlider.minimum = 0;
  elevSlider.maximum = 45;
  elevSlider.step = 1;
  elevSlider.value = initialState.elevationDeg;
  elevSlider.height = "20px";
  elevSlider.width = "100%";
  elevSlider.color = "#5fb5ff";
  elevSlider.background = "#1d3347";
  elevSlider.borderColor = "#355a7a";
  elevSlider.isThumbCircle = true;
  elevSlider.thumbWidth = "15px";
  elevSlider.onValueChangedObservable.add((val) => {
    if (syncingElevationSlider) return;
    const rounded = Math.round(val);
    elevValue.text = `${rounded}°`;
    if (latestState.autoElevation) callbacks.onAutoElevationToggle(false);
    callbacks.onElevationChange(rounded);
  });
  stack.addControl(elevSlider);

  // 5. 阵营涂装切换（红方 / 蓝方）
  stack.addControl(makeSectionHeader("阵营涂装"));
  const teamRow = new StackPanel("teamRow");
  teamRow.isVertical = false;
  teamRow.height = "30px";
  teamRow.width = "100%";
  teamRow.spacing = 8;
  const blueTeamBtn = makePillButton("teamBlueBtn", "蓝方涂装", "130px", 28);
  const redTeamBtn = makePillButton("teamRedBtn", "红方涂装", "130px", 28);
  blueTeamBtn.onPointerClickObservable.add(() => callbacks.onTeamChange("blue"));
  redTeamBtn.onPointerClickObservable.add(() => callbacks.onTeamChange("red"));
  teamRow.addControl(blueTeamBtn);
  teamRow.addControl(redTeamBtn);
  stack.addControl(teamRow);

  // 6. 靶船与连射测试开关
  stack.addControl(makeSectionHeader("靶船与连射"));
  const testRow = new StackPanel("testRow");
  testRow.isVertical = false;
  testRow.height = "30px";
  testRow.width = "100%";
  testRow.spacing = 8;
  const targetBtn = makePillButton("targetToggle", "移动靶船", "130px", 28);
  const autoFireBtn = makePillButton("autoFireToggle", "自动连射", "130px", 28);
  targetBtn.onPointerClickObservable.add(() => callbacks.onTargetToggle(!latestState.showTarget));
  autoFireBtn.onPointerClickObservable.add(() => callbacks.onAutoFireToggle(!latestState.autoFire));
  testRow.addControl(targetBtn);
  testRow.addControl(autoFireBtn);
  stack.addControl(testRow);

  // 7. 规划中武器
  if (PLANNED_WEAPON_KINDS.length > 0) {
    stack.addControl(makeSectionHeader(t("weapons.planned")));
    for (const kind of PLANNED_WEAPON_KINDS) {
      const label = t(getWeaponKindSpec(kind).nameKey);
      stack.addControl(makeLabel(`• ${label}`, "rgba(160, 185, 210, 0.58)", 12, 18));
    }
  }

  // 8. 发射参数
  stack.addControl(makeSectionHeader(t("weapons.fire")));

  const salvoRow = new StackPanel("salvoRow");
  salvoRow.isVertical = false;
  salvoRow.height = "30px";
  salvoRow.width = "100%";
  salvoRow.spacing = 6;
  const salvoLabel = makeLabel(t("weapons.salvo"), "#cfe4f7", 13, 30);
  salvoLabel.width = "116px";
  const salvoMinus = makePillButton("salvoMinus", "-", "34px", 28);
  const salvoValue = makeLabel(String(initialState.salvo), "#ffffff", 13, 28, true);
  salvoValue.width = "42px";
  salvoValue.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  const salvoPlus = makePillButton("salvoPlus", "+", "34px", 28);
  salvoMinus.onPointerClickObservable.add(() => callbacks.onSalvoChange(Math.max(SALVO_MIN, latestState.salvo - 1)));
  salvoPlus.onPointerClickObservable.add(() => callbacks.onSalvoChange(Math.min(SALVO_MAX, latestState.salvo + 1)));
  salvoRow.addControl(salvoLabel);
  salvoRow.addControl(salvoMinus);
  salvoRow.addControl(salvoValue);
  salvoRow.addControl(salvoPlus);
  stack.addControl(salvoRow);

  const bendHeader = new StackPanel("bendHeader");
  bendHeader.isVertical = false;
  bendHeader.height = "20px";
  bendHeader.width = "100%";
  const bendTitle = makeLabel(t("weapons.bend"), "#cfe4f7", 13, 20);
  bendTitle.width = "194px";
  const bendValue = makeLabel(initialState.bend.toFixed(2), "#8ce0b0", 13, 20, true);
  bendValue.width = "70px";
  bendValue.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  bendHeader.addControl(bendTitle);
  bendHeader.addControl(bendValue);
  stack.addControl(bendHeader);

  const bendSlider = new Slider("bendSlider");
  bendSlider.minimum = 0;
  bendSlider.maximum = 0.3;
  bendSlider.step = 0.01;
  bendSlider.value = initialState.bend;
  bendSlider.height = "20px";
  bendSlider.width = "100%";
  bendSlider.color = "#5fb5ff";
  bendSlider.background = "#1d3347";
  bendSlider.borderColor = "#355a7a";
  bendSlider.isThumbCircle = true;
  bendSlider.thumbWidth = "15px";
  bendSlider.onValueChangedObservable.add((val) => {
    const rounded = Math.round(val * 100) / 100;
    bendValue.text = rounded.toFixed(2);
    callbacks.onBendChange(rounded);
  });
  stack.addControl(bendSlider);

  const toggleRow = new StackPanel("toggleRow");
  toggleRow.isVertical = false;
  toggleRow.height = "30px";
  toggleRow.width = "100%";
  toggleRow.spacing = 8;
  const pathBtn = makePillButton("pathToggle", t("weapons.showPath"), "130px", 28);
  const trailBtn = makePillButton("trailToggle", t("weapons.showTrail"), "130px", 28);
  pathBtn.onPointerClickObservable.add(() => callbacks.onPathToggle(!latestState.showPath));
  trailBtn.onPointerClickObservable.add(() => callbacks.onTrailToggle(!latestState.showTrail));
  toggleRow.addControl(pathBtn);
  toggleRow.addControl(trailBtn);
  stack.addControl(toggleRow);

  const fireBtn = makePillButton("fireRandomBtn", t("weapons.fireRandom"), "100%", 30);
  fireBtn.background = "rgba(38, 108, 162, 0.9)";
  fireBtn.onPointerClickObservable.add(() => callbacks.onFireRandom());
  stack.addControl(fireBtn);

  const actionRow = new StackPanel("actionRow");
  actionRow.isVertical = false;
  actionRow.height = "30px";
  actionRow.width = "100%";
  actionRow.spacing = 8;
  const clearBtn = makePillButton("clearBtn", t("weapons.clear"), "130px", 28);
  const resetBtn = makePillButton("resetBtn", t("weapons.reset"), "130px", 28);
  clearBtn.onPointerClickObservable.add(() => callbacks.onClear());
  resetBtn.onPointerClickObservable.add(() => callbacks.onReset());
  actionRow.addControl(clearBtn);
  actionRow.addControl(resetBtn);
  stack.addControl(actionRow);

  const hintLabel = makeLabel(t("weapons.hint").replace("，", "，\n"), "rgba(180, 212, 240, 0.78)", 12, 40);
  hintLabel.textWrapping = true;
  stack.addControl(hintLabel);

  stack.addControl(makeSectionHeader("武器数据"));
  const statsBlock = makeLabel("", "#b8d2ea", 12, 132);
  statsBlock.textWrapping = true;
  statsBlock.lineSpacing = "4px";
  stack.addControl(statsBlock);

  const renderObserver = scene.onAfterRenderObservable.add(updateFps);

  const sync = (state: WeaponsGuiState) => {
    latestState = state;
    for (const [id, btn] of weaponButtons) styleSelectableButton(btn, state.weapon === id);
    for (const [id, card] of turretCards) styleTurretCard(card, state.turret === id);
    styleSelectableButton(topViewBtn, state.cameraView === "top");
    styleSelectableButton(angledViewBtn, state.cameraView === "angled");
    styleSelectableButton(autoElevBtn, state.autoElevation);
    styleSelectableButton(manualElevBtn, !state.autoElevation);
    styleSelectableButton(blueTeamBtn, state.team === "blue");
    styleSelectableButton(redTeamBtn, state.team === "red");
    styleSelectableButton(targetBtn, state.showTarget);
    styleSelectableButton(autoFireBtn, state.autoFire);
    salvoValue.text = String(state.salvo);
    if (!state.autoElevation && Math.abs(elevSlider.value - state.elevationDeg) > 0.5) {
      syncingElevationSlider = true;
      elevSlider.value = state.elevationDeg;
      elevValue.text = `${Math.round(state.elevationDeg)}°`;
      syncingElevationSlider = false;
    }
    if (Math.abs(bendSlider.value - state.bend) > 0.001) {
      bendSlider.value = state.bend;
    }
    bendValue.text = state.bend.toFixed(2);
    styleSelectableButton(pathBtn, state.showPath);
    styleSelectableButton(trailBtn, state.showTrail);

    const spec = getWeaponSpec(state.weapon);
    const turretSpec = spec.kind === "cannon" ? getTurretSpec(state.turret) : null;
    const range = turretSpec ? turretSpec.range : spec.range;
    const damage = turretSpec ? turretSpec.damage : spec.damage;
    const cooldownMin = turretSpec ? turretSpec.cooldownMin : spec.cooldownMin;
    const cooldownMax = turretSpec ? turretSpec.cooldownMax : spec.cooldownMax;
    const hitRate = state.fired > 0 ? Math.round((state.hits / state.fired) * 100) : 0;
    statsBlock.text = [
      `${t("weapons.live")}: ${state.live}    ${t("weapons.fired")}: ${state.fired}`,
      `命中: ${state.hits}    命中率: ${hitRate}%`,
      `${t("weapons.defaultSalvo")}: ${turretSpec ? `${turretSpec.barrels}管` : `${spec.salvoMin}~${spec.salvoMax}`}`,
      `${t("weapons.speed")}: ${spec.speed}    ${t("weapons.range")}: ${range}`,
      `${t("weapons.damage")}: ${damage}`,
      `${t("weapons.cooldown")}: ${cooldownMin}~${cooldownMax}`,
    ].join("\n");
  };

  let lastLiveElev = -1;
  const setLiveElevationDeg = (deg: number) => {
    const rounded = Math.round(deg);
    if (rounded === lastLiveElev) return;
    lastLiveElev = rounded;
    elevValue.text = `${rounded}°`;
    if (latestState.autoElevation && Math.abs(elevSlider.value - rounded) > 0.5) {
      syncingElevationSlider = true;
      elevSlider.value = rounded;
      syncingElevationSlider = false;
    }
  };

  sync(initialState);

  return {
    sync,
    setLiveElevationDeg,
    isPointerOver: () => pointerOver,
    dispose() {
      disposed = true;
      scene.onAfterRenderObservable.remove(renderObserver);
      layer.dispose();
    },
  };
}
