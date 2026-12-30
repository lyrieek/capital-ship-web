// 海图局：100% 纯 Babylon GUI 主壳层、顶部视角/撤销/图层栏与底部指标/校验/一键修复条（零 React DOM 依赖）。
import type { Scene } from "@babylonjs/core";
import { Control, Rectangle, ScrollViewer, StackPanel, type Button } from "@babylonjs/gui";
import { acquireGuiLayer } from "../babylon/gui";
import { getMaps, isBuiltinMap, validateMapSpec, type MapSpec } from "../map";
import { makeLabel, makePillButton, makeRow, makeSectionHeader, setButtonEnabled, styleSelectableButton } from "../shipyard/shipyard-gui-widgets";
import type { TerrainKind } from "../terrain/types";
import {
  MAP_EDITOR_CONTENT_W,
  buildBlueprintTabSection,
  buildMapTabSection,
  buildTerrainTabSection,
  buildZonesTabSection,
} from "./map-editor-gui-tabs";
import { estimateMapMetrics } from "./map-store";
import type { MapEditorCameraPreset, MapEditorRebuildMode } from "./map-editor-scene";

export type MapEditorTab = "map" | "terrain" | "zones" | "blueprint";

const PANEL_W = 350;
const RIGHT_BAR_W = 684;
const RIGHT_BAR_INNER_W = 662;

export interface MapEditorGuiState {
  spec: MapSpec;
  baselineSpec: MapSpec;
  draftName: string;
  draftDescription: string;
  activeTab: MapEditorTab;
  selectedTerrainIndex: number;
  selectedLobeIndex: number;
  cameraPreset: MapEditorCameraPreset;
  oceanVisible: boolean;
  gridVisible: boolean;
  zonesVisible: boolean;
  shipyardCheckVisible: boolean;
  isDirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
  statusMessage: { kind: "info" | "ok" | "error"; text: string } | null;
}

export interface MapEditorGuiCallbacks {
  t: (key: string, opts?: Record<string, unknown>) => string;
  onSelectMap: (id: string) => void;
  onCreateCustomCopy: () => void;
  onTabChange: (tab: MapEditorTab) => void;
  onPatchSpec: (updater: (draft: MapSpec) => MapSpec, rebuildMode?: MapEditorRebuildMode, patchKey?: string) => void;
  onSelectTerrain: (index: number, focus?: boolean) => void;
  onSelectLobe: (lobeIndex: number) => void;
  onAddTerrain: (kind: TerrainKind) => void;
  onRemoveSelectedTerrain: () => void;
  onAutoFix: () => void;
  onMirrorRedToBlue: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onNameInputChange: (name: string) => void;
  onDescriptionInputChange: (desc: string) => void;
  onSaveMap: () => void;
  onResetCurrent: () => void;
  onCameraPreset: (preset: MapEditorCameraPreset) => void;
  onToggleOcean: () => void;
  onToggleGrid: () => void;
  onToggleZones: () => void;
  onToggleShipyardCheck: () => void;
  onPlaytest: () => void;
  onExportJson: () => void;
  onImportJson: () => void;
  onCopyJson: () => void;
  onDeleteCustom: () => void;
}

export interface MapEditorGuiHandle {
  sync(state: MapEditorGuiState): void;
  isPointerOver(clientX: number, clientY: number, canvasRect: DOMRect): boolean;
  dispose(): void;
}

function resolveMapDisplayName(spec: { id: string; name?: string; nameKey: string }, t: MapEditorGuiCallbacks["t"]): string {
  return spec.name ?? t(spec.nameKey, { defaultValue: spec.id });
}

function buildTopToolbar(root: Control & { addControl(c: Control): void }, callbacks: MapEditorGuiCallbacks) {
  const { t } = callbacks;
  const bar = new Rectangle("mapEditorTopBar");
  bar.width = `${RIGHT_BAR_W}px`;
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

  const row = makeRow("mapEditorTopRow", RIGHT_BAR_INNER_W, 28, 4);
  row.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  row.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  bar.addControl(row);

  const undoBtn = makePillButton("mapUndoBtn", "↶", 30, 26);
  undoBtn.onPointerClickObservable.add(() => callbacks.onUndo());
  const redoBtn = makePillButton("mapRedoBtn", "↷", 30, 26);
  redoBtn.onPointerClickObservable.add(() => callbacks.onRedo());
  row.addControl(undoBtn);
  row.addControl(redoBtn);

  const presets: readonly { id: MapEditorCameraPreset; label: string; width: number }[] = [
    { id: "overview", label: t("mapEditor.camOverview"), width: 66 },
    { id: "tilt", label: t("mapEditor.camTilt"), width: 66 },
    { id: "red", label: t("mapEditor.camRed"), width: 54 },
    { id: "blue", label: t("mapEditor.camBlue"), width: 54 },
  ];
  const presetBtns = new Map<MapEditorCameraPreset, Button>();
  for (const preset of presets) {
    const btn = makePillButton(`cam_${preset.id}`, preset.label, preset.width, 26);
    btn.onPointerClickObservable.add(() => callbacks.onCameraPreset(preset.id));
    row.addControl(btn);
    presetBtns.set(preset.id, btn);
  }

  const gridBtn = makePillButton("toggleGrid", t("mapEditor.layerGrid"), 76, 26);
  gridBtn.onPointerClickObservable.add(() => callbacks.onToggleGrid());
  const zonesBtn = makePillButton("toggleZones", t("mapEditor.layerZones"), 72, 26);
  zonesBtn.onPointerClickObservable.add(() => callbacks.onToggleZones());
  const checkBtn = makePillButton("toggleCheck", t("mapEditor.layerShipyard"), 78, 26);
  checkBtn.onPointerClickObservable.add(() => callbacks.onToggleShipyardCheck());
  const oceanBtn = makePillButton("toggleOcean", t("mapEditor.layerOcean"), 66, 26);
  oceanBtn.onPointerClickObservable.add(() => callbacks.onToggleOcean());
  row.addControl(gridBtn);
  row.addControl(zonesBtn);
  row.addControl(checkBtn);
  row.addControl(oceanBtn);

  return {
    sync(state: MapEditorGuiState) {
      setButtonEnabled(undoBtn, state.canUndo);
      setButtonEnabled(redoBtn, state.canRedo);
      for (const [id, btn] of presetBtns) styleSelectableButton(btn, state.cameraPreset === id);
      styleSelectableButton(gridBtn, state.gridVisible, "rgba(35, 118, 138, 0.9)");
      styleSelectableButton(zonesBtn, state.zonesVisible, "rgba(35, 118, 138, 0.9)");
      styleSelectableButton(checkBtn, state.shipyardCheckVisible, "rgba(35, 118, 138, 0.9)");
      styleSelectableButton(oceanBtn, state.oceanVisible, "rgba(35, 118, 138, 0.9)");
    },
  };
}

function buildBottomBar(root: Control & { addControl(c: Control): void }, callbacks: MapEditorGuiCallbacks) {
  const { t } = callbacks;
  const bar = new Rectangle("mapEditorBottomBar");
  bar.width = `${RIGHT_BAR_W}px`;
  bar.height = "86px";
  bar.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  bar.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
  bar.left = "-20px";
  bar.top = "-14px";
  bar.cornerRadius = 8;
  bar.thickness = 1;
  bar.color = "#2b4d6b";
  bar.background = "rgba(9, 20, 32, 0.88)";
  bar.isPointerBlocker = true;
  root.addControl(bar);

  const stack = new StackPanel("mapEditorBottomStack");
  stack.width = `${RIGHT_BAR_INNER_W}px`;
  stack.spacing = 2;
  stack.paddingTop = "6px";
  bar.addControl(stack);

  const metricsLabel = makeLabel("", "#d8eefc", 12, 22, true);
  const selectedLabel = makeLabel("", "#9fd0ee", 12, 20);
  const statusRow = makeRow("mapStatusRow", RIGHT_BAR_INNER_W, 24, 6);
  const statusLabel = makeLabel("", "#7ce3a1", 12, 22);
  statusLabel.width = `${RIGHT_BAR_INNER_W - 96}px`;
  const autoFixBtn = makePillButton("mapAutoFixBtn", t("mapEditor.autoFix"), 90, 22);
  autoFixBtn.background = "rgba(184, 96, 36, 0.94)";
  autoFixBtn.color = "#ffffff";
  autoFixBtn.onPointerClickObservable.add(() => callbacks.onAutoFix());
  statusRow.addControl(statusLabel);
  statusRow.addControl(autoFixBtn);

  stack.addControl(metricsLabel);
  stack.addControl(selectedLabel);
  stack.addControl(statusRow);

  return {
    sync(state: MapEditorGuiState) {
      const m = estimateMapMetrics(state.spec, true);
      metricsLabel.text = t("mapEditor.metricsLine", {
        islands: m.islandCount,
        reefs: m.reefCount,
        shipyards: m.shipyardCount,
        openWater: m.openWaterPct,
        spawnDist: m.spawnDistance,
        kb: (m.jsonBytes / 1024).toFixed(1),
      });

      const sel = state.spec.terrain[state.selectedTerrainIndex];
      if (sel) {
        const posDesc =
          sel.attachTo === undefined
            ? `u=${(sel.u ?? 0).toFixed(2)}, v=${(sel.v ?? 0).toFixed(2)}`
            : `attachTo=${sel.attachTo} (${sel.coastAngleDeg ?? 0}°)`;
        selectedLabel.text = t("mapEditor.selectedTerrainLine", {
          index: state.selectedTerrainIndex + 1,
          kind: t(`mapEditor.kind.${sel.kind}`),
          id: sel.id ?? `${sel.kind}_${state.selectedTerrainIndex}`,
          pos: posDesc,
          scale: (sel.scale ?? 1).toFixed(2),
        });
      } else {
        selectedLabel.text = t("mapEditor.viewportHint");
      }

      const check = validateMapSpec(state.spec);
      autoFixBtn.isVisible = !check.ok;

      if (state.statusMessage) {
        statusLabel.text = state.statusMessage.text;
        statusLabel.color = state.statusMessage.kind === "error" ? "#ff8b8b" : state.statusMessage.kind === "ok" ? "#7ce3a1" : "#8ecaff";
        return;
      }

      if (check.ok) {
        statusLabel.text = t("mapEditor.mapValid");
        statusLabel.color = "#7ce3a1";
      } else {
        statusLabel.text = `⚠ ${check.errors[0] ?? t("mapEditor.mapInvalid")}`;
        statusLabel.color = "#ff8b8b";
      }
    },
  };
}

export function createMapEditorGui(scene: Scene, initialState: MapEditorGuiState, callbacks: MapEditorGuiCallbacks): MapEditorGuiHandle {
  const { t } = callbacks;
  const layer = acquireGuiLayer(scene, "hud");
  const root = layer.container;
  let syncing = false;
  const isSyncing = () => syncing;

  const panel = new Rectangle("mapEditorPanel");
  panel.width = `${PANEL_W}px`;
  panel.height = "100%";
  panel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  panel.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  panel.background = "rgba(9, 20, 32, 0.9)";
  panel.color = "#2b4d6b";
  panel.thickness = 1;
  panel.isPointerBlocker = true;
  root.addControl(panel);

  const scroll = new ScrollViewer("mapEditorScroll");
  scroll.width = "100%";
  scroll.height = "100%";
  scroll.thickness = 0;
  scroll.barSize = 6;
  scroll.barColor = "#3c6e97";
  scroll.barBackground = "rgba(12, 26, 40, 0.5)";
  scroll.wheelPrecision = 24;
  panel.addControl(scroll);

  const stack = new StackPanel("mapEditorStack");
  stack.width = `${MAP_EDITOR_CONTENT_W}px`;
  stack.spacing = 6;
  stack.paddingTop = "14px";
  stack.paddingBottom = "24px";
  scroll.addControl(stack);

  const titleLabel = makeLabel(t("mapEditor.title"), "#e9f5ff", 18, 28, true);
  const subtitleLabel = makeLabel("", "#8cb6d6", 12, 20);
  stack.addControl(titleLabel);
  stack.addControl(subtitleLabel);

  stack.addControl(makeSectionHeader(t("mapEditor.sectionMaps")));
  const mapListStack = new StackPanel("mapListStack");
  mapListStack.width = `${MAP_EDITOR_CONTENT_W}px`;
  mapListStack.spacing = 5;
  stack.addControl(mapListStack);

  const copyBtn = makePillButton("createCustomMapBtn", t("mapEditor.createCopy"), MAP_EDITOR_CONTENT_W, 28);
  copyBtn.background = "rgba(33, 96, 148, 0.92)";
  copyBtn.color = "#ffffff";
  copyBtn.onPointerClickObservable.add(() => callbacks.onCreateCustomCopy());
  stack.addControl(copyBtn);

  const tabRow = makeRow("mapEditorTabRow", MAP_EDITOR_CONTENT_W, 28, 4);
  const tabs: readonly { id: MapEditorTab; label: string }[] = [
    { id: "map", label: t("mapEditor.tabMap") },
    { id: "terrain", label: t("mapEditor.tabTerrain") },
    { id: "zones", label: t("mapEditor.tabZones") },
    { id: "blueprint", label: t("mapEditor.tabBlueprint") },
  ];
  const tabBtns = new Map<MapEditorTab, Button>();
  const tabWidth = Math.floor((MAP_EDITOR_CONTENT_W - 12) / tabs.length);
  for (const tab of tabs) {
    const btn = makePillButton(`tab_${tab.id}`, tab.label, tabWidth, 28);
    btn.onPointerClickObservable.add(() => callbacks.onTabChange(tab.id));
    tabRow.addControl(btn);
    tabBtns.set(tab.id, btn);
  }
  stack.addControl(tabRow);

  const mapTab = buildMapTabSection(initialState, isSyncing, callbacks);
  const terrainTab = buildTerrainTabSection(initialState, isSyncing, callbacks);
  const zonesTab = buildZonesTabSection(initialState, isSyncing, callbacks);
  const blueprintTab = buildBlueprintTabSection(initialState, isSyncing, callbacks);
  stack.addControl(mapTab.section);
  stack.addControl(terrainTab.section);
  stack.addControl(zonesTab.section);
  stack.addControl(blueprintTab.section);

  const topToolbar = buildTopToolbar(root, callbacks);
  const bottomBar = buildBottomBar(root, callbacks);

  let lastMapListSig = "";
  const mapListButtons = new Map<string, Button>();

  const sync = (state: MapEditorGuiState) => {
    syncing = true;
    try {
      const kindBadge = isBuiltinMap(state.spec.id) ? t("mapEditor.badgeBuiltin") : t("mapEditor.badgeCustom");
      const dirtySuffix = state.isDirty ? `  ·  ${t("mapEditor.dirtyFlag")}` : "";
      subtitleLabel.text = `${state.draftName.trim() || resolveMapDisplayName(state.spec, t)}  ·  ${kindBadge}${dirtySuffix}`;

      const maps = getMaps();
      const mapListSig = maps.map((m) => `${m.id}:${m.name ?? ""}`).join("|");
      if (mapListSig !== lastMapListSig) {
        lastMapListSig = mapListSig;
        mapListStack.clearControls();
        mapListButtons.clear();
        for (const map of maps) {
          const prefix = isBuiltinMap(map.id) ? "" : "★ ";
          const btn = makePillButton(`mapItem_${map.id}`, `${prefix}${resolveMapDisplayName(map, t)}`, MAP_EDITOR_CONTENT_W, 26);
          btn.onPointerClickObservable.add(() => callbacks.onSelectMap(map.id));
          mapListStack.addControl(btn);
          mapListButtons.set(map.id, btn);
        }
      }
      for (const [id, btn] of mapListButtons) styleSelectableButton(btn, state.spec.id === id);

      for (const [id, btn] of tabBtns) styleSelectableButton(btn, state.activeTab === id);
      mapTab.section.isVisible = state.activeTab === "map";
      terrainTab.section.isVisible = state.activeTab === "terrain";
      zonesTab.section.isVisible = state.activeTab === "zones";
      blueprintTab.section.isVisible = state.activeTab === "blueprint";

      mapTab.sync(state);
      terrainTab.sync(state);
      zonesTab.sync(state);
      blueprintTab.sync(state);
      topToolbar.sync(state);
      bottomBar.sync(state);
    } finally {
      syncing = false;
    }
  };

  sync(initialState);

  return {
    sync,
    isPointerOver(clientX: number, clientY: number, canvasRect: DOMRect) {
      const lx = clientX - canvasRect.left;
      const ly = clientY - canvasRect.top;
      if (lx <= PANEL_W) return true;
      if (lx >= canvasRect.width - RIGHT_BAR_W - 24 && ly <= 58) return true;
      if (lx >= canvasRect.width - RIGHT_BAR_W - 24 && ly >= canvasRect.height - 106) return true;
      return false;
    },
    dispose() {
      layer.dispose();
    },
  };
}
