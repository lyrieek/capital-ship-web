// 海军造船局：100% 纯 Babylon GUI 主壳层、顶部视角栏与底部指标/校验条（零 React DOM 依赖）。
import type { Scene } from "@babylonjs/core";
import { Control, Rectangle, ScrollViewer, StackPanel, type Button } from "@babylonjs/gui";
import { acquireGuiLayer } from "../babylon/gui";
import { analyzeShipTurretArcs, checkShipDeckInterference } from "../ship/deck-layout";
import { getShipClassIds, getShipClassSpec, isBuiltinShipClass, resolveMountVariant, type ShipClassId, type ShipClassSpec } from "../ship/ship-class";
import { getTurretSpec } from "../weapons/turret-3d";
import { estimateShipMetrics } from "./blueprint-store";
import { SHIPYARD_CONTENT_W, buildBlueprintTabSection, buildHullTabSection, buildTurretTabSection } from "./shipyard-gui-tabs";
import { makeLabel, makePillButton, makeRow, makeSectionHeader, styleSelectableButton } from "./shipyard-gui-widgets";
import type { ShipyardCameraPreset, ShipyardTeam } from "./shipyard-scene";

export type ShipyardTab = "hull" | "turret" | "blueprint";

export interface ShipyardGuiState {
  spec: ShipClassSpec;
  draftName: string;
  activeTab: ShipyardTab;
  selectedTurretIndex: number;
  team: ShipyardTeam;
  oceanVisible: boolean;
  sweepDemo: boolean;
  cameraPreset: ShipyardCameraPreset;
  statusMessage: { kind: "info" | "ok" | "error"; text: string } | null;
}

export interface ShipyardGuiCallbacks {
  t: (key: string, opts?: Record<string, unknown>) => string;
  onSelectClass: (id: ShipClassId) => void;
  onCreateCustomFromCurrent: () => void;
  onTabChange: (tab: ShipyardTab) => void;
  onPatchSpec: (updater: (draft: ShipClassSpec) => ShipClassSpec) => void;
  onNameInputChange: (name: string) => void;
  onSelectTurret: (index: number) => void;
  onAddTurret: () => void;
  onRemoveTurret: () => void;
  onCameraPreset: (preset: ShipyardCameraPreset) => void;
  onToggleTeam: () => void;
  onToggleOcean: () => void;
  onToggleSweepDemo: () => void;
  onSaveBlueprint: () => void;
  onExportJson: () => void;
  onImportJson: () => void;
  onCopyJson: () => void;
  onResetCurrent: () => void;
  onDeleteCustom: () => void;
}

export interface ShipyardGuiHandle {
  sync(state: ShipyardGuiState): void;
  isPointerOver(clientX: number, clientY: number, canvasRect: DOMRect): boolean;
  dispose(): void;
}

function resolveClassDisplayName(id: ShipClassId, spec: ShipClassSpec, t: ShipyardGuiCallbacks["t"]): string {
  const code = spec.code ? `[${spec.code}] ` : "";
  const label = spec.name ?? t(spec.nameKey, { defaultValue: id });
  return `${code}${label}`;
}

function buildTopToolbar(scene: Scene, root: Control & { addControl(c: Control): void }, callbacks: ShipyardGuiCallbacks) {
  const bar = new Rectangle("shipyardTopBar");
  bar.width = "612px";
  bar.height = "38px";
  bar.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  bar.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  bar.left = "-20px";
  bar.top = "14px";
  bar.cornerRadius = 8;
  bar.thickness = 1;
  bar.color = "#2b4d6b";
  bar.background = "rgba(9, 20, 32, 0.86)";
  bar.isPointerBlocker = true;
  root.addControl(bar);

  const row = makeRow("shipyardTopRow", 592, 28, 6);
  row.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  row.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  bar.addControl(row);

  const presets: readonly { id: ShipyardCameraPreset; key: string }[] = [
    { id: "hero", key: "shipyard.viewHero" },
    { id: "side", key: "shipyard.viewSide" },
    { id: "top", key: "shipyard.viewTop" },
    { id: "bow", key: "shipyard.viewBow" },
  ];
  const presetButtons = new Map<ShipyardCameraPreset, Button>();
  for (const p of presets) {
    const btn = makePillButton(`viewBtn_${p.id}`, callbacks.t(p.key), 58, 26);
    btn.onPointerClickObservable.add(() => callbacks.onCameraPreset(p.id));
    row.addControl(btn);
    presetButtons.set(p.id, btn);
  }

  const sweepBtn = makePillButton("sweepDemoBtn", callbacks.t("shipyard.sweepDemo"), 84, 26);
  sweepBtn.onPointerClickObservable.add(() => callbacks.onToggleSweepDemo());
  row.addControl(sweepBtn);

  const teamBtn = makePillButton("teamToggleBtn", callbacks.t("ship.teamBlue"), 64, 26);
  teamBtn.onPointerClickObservable.add(() => callbacks.onToggleTeam());
  row.addControl(teamBtn);

  const oceanBtn = makePillButton("oceanToggleBtn", callbacks.t("shipyard.oceanOn"), 68, 26);
  oceanBtn.onPointerClickObservable.add(() => callbacks.onToggleOcean());
  row.addControl(oceanBtn);

  const fpsLabel = makeLabel("60 FPS", "#8ce0b0", 12, 26, true);
  fpsLabel.width = "64px";
  fpsLabel.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  row.addControl(fpsLabel);

  let lastFps = -1;
  let lastTick = 0;
  const engine = scene.getEngine();
  const fpsObserver = scene.onBeforeRenderObservable.add(() => {
    const now = performance.now();
    if (now - lastTick < 300) return;
    lastTick = now;
    const fps = Math.round(engine.getFps());
    if (fps !== lastFps) {
      lastFps = fps;
      fpsLabel.text = `${fps} FPS`;
    }
  });

  return {
    panel: bar,
    sync(state: ShipyardGuiState) {
      for (const [id, btn] of presetButtons) styleSelectableButton(btn, state.cameraPreset === id);
      styleSelectableButton(sweepBtn, state.sweepDemo, "rgba(31, 138, 108, 0.92)");
      styleSelectableButton(teamBtn, true, state.team === "red" ? "rgba(178, 56, 56, 0.9)" : "rgba(44, 118, 178, 0.9)");
      if (teamBtn.textBlock) {
        teamBtn.textBlock.text = state.team === "red" ? callbacks.t("ship.teamRed") : callbacks.t("ship.teamBlue");
      }
      styleSelectableButton(oceanBtn, state.oceanVisible);
      if (oceanBtn.textBlock) {
        oceanBtn.textBlock.text = state.oceanVisible ? callbacks.t("shipyard.oceanOn") : callbacks.t("shipyard.oceanGrid");
      }
    },
    dispose() {
      scene.onBeforeRenderObservable.remove(fpsObserver);
    },
  };
}

function buildBottomStatusBar(root: Control & { addControl(c: Control): void }, callbacks: ShipyardGuiCallbacks) {
  const card = new Rectangle("shipyardStatusBar");
  card.width = "612px";
  card.height = "88px";
  card.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  card.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
  card.left = "-20px";
  card.top = "-16px";
  card.cornerRadius = 10;
  card.thickness = 1;
  card.color = "#2b4d6b";
  card.background = "rgba(9, 20, 32, 0.88)";
  card.isPointerBlocker = true;
  root.addControl(card);

  const stack = new StackPanel("shipyardStatusStack");
  stack.width = "584px";
  stack.spacing = 4;
  stack.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  card.addControl(stack);

  const metricsLine = makeLabel("", "#e2f1ff", 13, 22, true);
  const arcLine = makeLabel("", "#9ad8ff", 12, 20);
  const checkLine = makeLabel("", "#8ce0b0", 12, 22, true);
  stack.addControl(metricsLine);
  stack.addControl(arcLine);
  stack.addControl(checkLine);

  return {
    panel: card,
    sync(state: ShipyardGuiState) {
      const m = estimateShipMetrics(state.spec);
      metricsLine.text = callbacks.t("shipyard.metricsLine", {
        tonnage: m.tonnage,
        steel: m.steelCost,
        oil: m.oilCost,
        budget: state.spec.cost ?? m.recommendedBudget,
        speed: m.cruiseSpeed,
        barrels: m.totalBarrels,
        dps: m.gunDps,
      });

      const arcs = analyzeShipTurretArcs(state.spec);
      const selIdx = state.selectedTurretIndex;
      const mount = state.spec.turrets[selIdx];
      const arc = arcs[selIdx];
      if (mount && arc) {
        const variant = resolveMountVariant(mount);
        const tSpec = getTurretSpec(variant);
        const tLabel = callbacks.t(tSpec.labelKey, { defaultValue: tSpec.label });
        if (arc.configuredHalfArcDeg - arc.effectiveHalfArcDeg > 0.5) {
          arcLine.color = "#fbbf24";
          arcLine.text = callbacks.t("shipyard.arcClipped", {
            index: selIdx + 1,
            label: tLabel,
            effective: arc.effectiveHalfArcDeg,
            configured: arc.configuredHalfArcDeg,
          });
        } else {
          arcLine.color = "#9ad8ff";
          arcLine.text = callbacks.t("shipyard.arcClear", {
            index: selIdx + 1,
            label: tLabel,
            effective: arc.effectiveHalfArcDeg,
          });
        }
      } else {
        arcLine.color = "#8aa5be";
        arcLine.text = callbacks.t("shipyard.noTurretSelected");
      }

      const interference = checkShipDeckInterference(state.spec);
      if (state.statusMessage) {
        checkLine.color = state.statusMessage.kind === "error" ? "#ff7b7b" : state.statusMessage.kind === "ok" ? "#8ce0b0" : "#7cc4ff";
        checkLine.text = state.statusMessage.text;
      } else if (interference.ok) {
        checkLine.color = "#8ce0b0";
        checkLine.text = callbacks.t("shipyard.deckValid");
      } else {
        checkLine.color = "#ff7b7b";
        const firstConflict = interference.conflicts[0];
        const msg = firstConflict
          ? callbacks.t(firstConflict.messageKey, { ...firstConflict.messageParams, defaultValue: firstConflict.message })
          : callbacks.t("shipyard.deckInvalid");
        checkLine.text = `✕ ${msg}`;
      }
    },
  };
}

/** 创建海军造船局纯 Babylon GUI 面板与 HUD */
export function createShipyardGui(scene: Scene, initialState: ShipyardGuiState, callbacks: ShipyardGuiCallbacks): ShipyardGuiHandle {
  const layer = acquireGuiLayer(scene, "hud");
  const root = layer.container;
  let syncing = false;

  const topBar = buildTopToolbar(scene, root, callbacks);
  const statusBar = buildBottomStatusBar(root, callbacks);
  topBar.panel.transformCenterX = 1;
  topBar.panel.transformCenterY = 0;
  statusBar.panel.transformCenterX = 1;
  statusBar.panel.transformCenterY = 1;

  const panel = new Rectangle("shipyardLeftPanel");
  panel.width = "332px";
  panel.height = "94%";
  panel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  panel.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  panel.left = "18px";
  panel.cornerRadius = 10;
  panel.thickness = 1;
  panel.color = "#2b4d6b";
  panel.background = "rgba(9, 20, 32, 0.9)";
  panel.isPointerBlocker = true;
  root.addControl(panel);

  const blockerPanels: readonly Control[] = [panel, topBar.panel, statusBar.panel];

  // 小视口自适应：右侧顶栏/底栏保持 612px 内部排版，窄屏时按可用宽度等比缩放，避免与左侧 332px 面板重叠
  const syncResponsiveLayout = () => {
    const adtW = layer.adt.getSize().width;
    if (adtW <= 0) return;
    const availRight = Math.max(260, adtW - 350 - 36);
    const barScale = Math.min(1, availRight / 612);
    topBar.panel.scaleX = barScale;
    topBar.panel.scaleY = barScale;
    statusBar.panel.scaleX = barScale;
    statusBar.panel.scaleY = barScale;
  };
  syncResponsiveLayout();
  const engine = scene.getEngine();
  const resizeObserver = engine.onResizeObservable.add(syncResponsiveLayout);

  const scroll = new ScrollViewer("shipyardLeftScroll");
  scroll.width = "100%";
  scroll.height = "100%";
  scroll.thickness = 0;
  scroll.paddingTop = "12px";
  scroll.paddingBottom = "12px";
  scroll.paddingLeft = "16px";
  scroll.paddingRight = "14px";
  scroll.barSize = 6;
  scroll.barColor = "#3c678d";
  scroll.barBackground = "rgba(15, 30, 45, 0.4)";
  panel.addControl(scroll);

  const stack = new StackPanel("shipyardLeftStack");
  stack.width = `${SHIPYARD_CONTENT_W}px`;
  stack.spacing = 6;
  scroll.addControl(stack);

  stack.addControl(makeLabel(callbacks.t("shipyard.title"), "#eef6ff", 17, 26, true));
  const subtitle = makeLabel("", "#8cb6d9", 12, 18);
  stack.addControl(subtitle);

  stack.addControl(makeSectionHeader(callbacks.t("shipyard.blueprintRoster")));
  const rosterContainer = new StackPanel("shipyardRosterList");
  rosterContainer.width = `${SHIPYARD_CONTENT_W}px`;
  rosterContainer.spacing = 5;
  stack.addControl(rosterContainer);

  const cloneNewBtn = makePillButton("createCustomBtn", callbacks.t("shipyard.createCustom"), SHIPYARD_CONTENT_W, 28);
  cloneNewBtn.onPointerClickObservable.add(() => callbacks.onCreateCustomFromCurrent());
  stack.addControl(cloneNewBtn);

  const tabRow = makeRow("shipyardTabRow", SHIPYARD_CONTENT_W, 28, 6);
  const tabHullBtn = makePillButton("tabHullBtn", callbacks.t("shipyard.tabHull"), 91, 28);
  const tabTurretBtn = makePillButton("tabTurretBtn", callbacks.t("shipyard.tabTurret"), 91, 28);
  const tabBpBtn = makePillButton("tabBpBtn", callbacks.t("shipyard.tabBlueprint"), 92, 28);
  tabHullBtn.onPointerClickObservable.add(() => callbacks.onTabChange("hull"));
  tabTurretBtn.onPointerClickObservable.add(() => callbacks.onTabChange("turret"));
  tabBpBtn.onPointerClickObservable.add(() => callbacks.onTabChange("blueprint"));
  tabRow.addControl(tabHullBtn);
  tabRow.addControl(tabTurretBtn);
  tabRow.addControl(tabBpBtn);
  stack.addControl(tabRow);

  const isSyncing = () => syncing;
  const hullTab = buildHullTabSection(initialState, isSyncing, callbacks);
  const turretTab = buildTurretTabSection(initialState, isSyncing, callbacks);
  const blueprintTab = buildBlueprintTabSection(isSyncing, callbacks);
  stack.addControl(hullTab.section);
  stack.addControl(turretTab.section);
  stack.addControl(blueprintTab.section);

  let rosterSignature = "";
  const rosterButtons = new Map<ShipClassId, Button>();

  const syncRoster = (activeId: ShipClassId) => {
    const ids = getShipClassIds();
    const sig = ids.map((id) => `${id}:${getShipClassSpec(id).name ?? ""}`).join("|");
    if (sig !== rosterSignature) {
      rosterSignature = sig;
      rosterButtons.clear();
      while (rosterContainer.children.length > 0) {
        const child = rosterContainer.children.at(-1)!;
        rosterContainer.removeControl(child);
        child.dispose();
      }
      for (let i = 0; i < ids.length; i += 2) {
        const pair = ids.slice(i, i + 2);
        const row = makeRow(`rosterRow_${i}`, SHIPYARD_CONTENT_W, 26, 6);
        const btnW = pair.length === 1 ? SHIPYARD_CONTENT_W : 140;
        for (const id of pair) {
          const spec = getShipClassSpec(id);
          const btn = makePillButton(`rosterBtn_${id}`, resolveClassDisplayName(id, spec, callbacks.t), btnW, 26);
          btn.onPointerClickObservable.add(() => callbacks.onSelectClass(id));
          row.addControl(btn);
          rosterButtons.set(id, btn);
        }
        rosterContainer.addControl(row);
      }
    }
    for (const [id, btn] of rosterButtons) styleSelectableButton(btn, id === activeId);
  };

  const sync = (state: ShipyardGuiState) => {
    syncing = true;
    try {
      const tag = isBuiltinShipClass(state.spec.id) ? callbacks.t("shipyard.builtinTag") : callbacks.t("shipyard.customTag");
      subtitle.text = `${resolveClassDisplayName(state.spec.id, state.spec, callbacks.t)} · ${tag}`;
      syncRoster(state.spec.id);

      styleSelectableButton(tabHullBtn, state.activeTab === "hull");
      styleSelectableButton(tabTurretBtn, state.activeTab === "turret");
      styleSelectableButton(tabBpBtn, state.activeTab === "blueprint");

      hullTab.section.isVisible = state.activeTab === "hull";
      turretTab.section.isVisible = state.activeTab === "turret";
      blueprintTab.section.isVisible = state.activeTab === "blueprint";

      hullTab.sync(state.spec);
      turretTab.sync(state);
      blueprintTab.sync(state.spec, state.draftName);
      topBar.sync(state);
      statusBar.sync(state);
    } finally {
      syncing = false;
    }
  };

  sync(initialState);

  return {
    sync,
    isPointerOver(clientX: number, clientY: number, canvasRect: DOMRect): boolean {
      if (canvasRect.width <= 0 || canvasRect.height <= 0) return false;
      const adtSize = layer.adt.getSize();
      const x = (clientX - canvasRect.left) * (adtSize.width / canvasRect.width);
      const y = (clientY - canvasRect.top) * (adtSize.height / canvasRect.height);
      for (const ctrl of blockerPanels) {
        if (!ctrl.isVisible) continue;
        if (ctrl.contains(x, y)) return true;
      }
      return false;
    },
    dispose() {
      engine.onResizeObservable.remove(resizeObserver);
      topBar.dispose();
      layer.dispose();
    },
  };
}
