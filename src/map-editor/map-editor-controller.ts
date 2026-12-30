// 海图局独立控制器（纯 TS，零 React 依赖）：
// 将 3D 海图视口、纯 Babylon GUI 与自定义海图存储组装成一个可挂载实例，
// 支持分级 3D 重建、撤销/重做、脏状态标记、一键冲突修复与一键试玩。
import { isBuiltinMap, registerMap, validateMapSpec, type MapSpec } from "../map";
import { resolveIslandLobes } from "../terrain/coastline";
import type { TerrainKind } from "../terrain/types";
import { createMapEditorGui, type MapEditorGuiCallbacks, type MapEditorGuiState, type MapEditorTab } from "./map-editor-gui";
import { autoFixMapIssues, findSmartTerrainPlacement, mirrorRedToBlue, removeTerrainAt } from "./map-editor-helpers";
import { createMapEditorScene, type MapEditorCameraPreset, type MapEditorRebuildMode, type MapEditorSceneHandle } from "./map-editor-scene";
import { cloneMapSpec, createCustomMapFromBase, deleteCustomMap, exportMapJson, hydrateCustomMaps, importMapJson, saveCustomMap } from "./map-store";

const MAX_UNDO_HISTORY = 40;
const UNDO_COALESCE_MS = 380;

export interface MapEditorControllerOptions {
  canvas: HTMLCanvasElement;
  t: (key: string, opts?: Record<string, unknown>) => string;
  onRequestFileImport: () => void;
  onPlaytest?: (mapId: string) => void;
}

export interface MapEditorControllerHandle {
  importJsonText(rawText: string): void;
  refreshLanguage(): void;
  dispose(): void;
}

function triggerJsonDownload(filename: string, content: string): void {
  const blob = new Blob([content], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function defaultDisplayName(spec: { id: string; name?: string; nameKey: string }, t: MapEditorControllerOptions["t"]): string {
  return spec.name ?? t(spec.nameKey, { defaultValue: spec.id });
}

function defaultDisplayDesc(spec: { description?: string; descriptionKey: string }, t: MapEditorControllerOptions["t"]): string {
  return spec.description ?? t(spec.descriptionKey, { defaultValue: "" });
}

function specWithDraftMeta(state: MapEditorGuiState, t: MapEditorControllerOptions["t"]): MapSpec {
  const cleanName = state.draftName.trim();
  const cleanDesc = state.draftDescription.trim();
  const next: MapSpec = { ...state.spec };
  if (cleanName && cleanName !== defaultDisplayName(state.spec, t)) next.name = cleanName;
  if (cleanDesc && cleanDesc !== defaultDisplayDesc(state.spec, t)) next.description = cleanDesc;
  return next;
}

function isEditableElementFocused(): boolean {
  const active = document.activeElement;
  if (!active) return false;
  const tag = active.tagName.toLowerCase();
  return tag === "input" || tag === "textarea" || (active as HTMLElement).isContentEditable;
}

function createInitialState(t: MapEditorControllerOptions["t"]): MapEditorGuiState {
  const initialSpec = cloneMapSpec("default");
  return {
    spec: initialSpec,
    baselineSpec: initialSpec,
    draftName: defaultDisplayName(initialSpec, t),
    draftDescription: defaultDisplayDesc(initialSpec, t),
    activeTab: "map",
    selectedTerrainIndex: -1,
    selectedLobeIndex: 0,
    cameraPreset: "overview",
    oceanVisible: true,
    gridVisible: true,
    zonesVisible: true,
    shipyardCheckVisible: true,
    isDirty: false,
    canUndo: false,
    canRedo: false,
    statusMessage: null,
  };
}

interface ControllerRuntime {
  t: MapEditorControllerOptions["t"];
  getState(): MapEditorGuiState;
  getScene(): MapEditorSceneHandle | null;
  pushState(next: MapEditorGuiState, rebuildMode?: MapEditorRebuildMode): void;
  resetHistory(baseName: string, baseDesc: string): void;
  recordUndoSnapshot(patchKey?: string): void;
  flashStatus(kind: "info" | "ok" | "error", text: string): void;
  createCustomCopy(targetName?: string, targetDesc?: string): string | null;
  applySpecMutation(updater: (draft: MapSpec) => MapSpec, mode?: MapEditorRebuildMode, patchKey?: string): void;
  doUndo(): void;
  doRedo(): void;
  onRequestFileImport: () => void;
  onPlaytest?: (mapId: string) => void;
}

function buildCallbacks(rt: ControllerRuntime): MapEditorGuiCallbacks {
  const { t } = rt;
  return {
    t,
    onSelectMap(id: string) {
      const cloned = cloneMapSpec(id);
      const name = defaultDisplayName(cloned, t);
      const desc = defaultDisplayDesc(cloned, t);
      rt.resetHistory(name, desc);
      rt.getScene()?.setCameraPreset("overview");
      rt.pushState(
        {
          ...rt.getState(),
          spec: cloned,
          baselineSpec: cloned,
          draftName: name,
          draftDescription: desc,
          selectedTerrainIndex: -1,
          cameraPreset: "overview",
          statusMessage: null,
        },
        "full",
      );
    },
    onCreateCustomCopy: () => {
      rt.createCustomCopy();
    },
    onTabChange: (tab: MapEditorTab) => rt.pushState({ ...rt.getState(), activeTab: tab }, "none"),
    onPatchSpec: (updater, mode, key) => rt.applySpecMutation(updater, mode, key),
    onSelectTerrain(index: number, focus = false) {
      rt.getScene()?.setSelectedTerrain(index, 0);
      if (focus) rt.getScene()?.focusTerrain(index);
      rt.pushState({ ...rt.getState(), selectedTerrainIndex: index, selectedLobeIndex: 0 }, "none");
    },
    onSelectLobe(lobeIndex: number) {
      rt.getScene()?.setSelectedLobe(lobeIndex);
      rt.pushState({ ...rt.getState(), selectedLobeIndex: lobeIndex }, "none");
    },
    onAddTerrain(kind: TerrainKind) {
      const state = rt.getState();
      rt.recordUndoSnapshot();
      const created = findSmartTerrainPlacement(state.spec, kind);
      const nextTerrain = [...state.spec.terrain, created];
      const nextIdx = nextTerrain.length - 1;
      rt.pushState(
        { ...state, spec: { ...state.spec, terrain: nextTerrain }, activeTab: "terrain", selectedTerrainIndex: nextIdx, statusMessage: null },
        "terrain",
      );
      rt.getScene()?.focusTerrain(nextIdx);
    },
    onRemoveSelectedTerrain() {
      const state = rt.getState();
      if (state.selectedTerrainIndex < 0 || state.selectedTerrainIndex >= state.spec.terrain.length) return;
      rt.recordUndoSnapshot();
      const nextSpec = removeTerrainAt(state.spec, state.selectedTerrainIndex);
      const nextIdx = nextSpec.terrain.length > 0 ? Math.min(state.selectedTerrainIndex, nextSpec.terrain.length - 1) : -1;
      rt.pushState({ ...state, spec: nextSpec, selectedTerrainIndex: nextIdx, statusMessage: null }, "terrain");
    },
    onAutoFix() {
      const state = rt.getState();
      const res = autoFixMapIssues(state.spec);
      if (!res.fixed) {
        rt.flashStatus("error", t("mapEditor.autoFixNone"));
        return;
      }
      rt.recordUndoSnapshot();
      rt.pushState({ ...state, spec: res.spec }, "terrain");
      rt.flashStatus("ok", t("mapEditor.autoFixOk"));
    },
    onMirrorRedToBlue() {
      const state = rt.getState();
      rt.recordUndoSnapshot();
      const mirrored = mirrorRedToBlue(state.spec);
      rt.pushState({ ...state, spec: mirrored, selectedTerrainIndex: -1 }, "terrain");
      rt.flashStatus("ok", t("mapEditor.mirrorOk"));
    },
    onUndo: () => rt.doUndo(),
    onRedo: () => rt.doRedo(),
    onNameInputChange: (name: string) => rt.pushState({ ...rt.getState(), draftName: name }, "none"),
    onDescriptionInputChange: (desc: string) => rt.pushState({ ...rt.getState(), draftDescription: desc }, "none"),
    onSaveMap() {
      const state = rt.getState();
      const cleanName = state.draftName.trim() || defaultDisplayName(state.spec, t);
      const cleanDesc = state.draftDescription.trim();
      if (isBuiltinMap(state.spec.id)) {
        const copyName = cleanName === defaultDisplayName(state.spec, t) ? `${cleanName}-改` : cleanName;
        rt.createCustomCopy(copyName, cleanDesc || undefined);
        return;
      }
      const res = saveCustomMap({ ...state.spec, name: cleanName, ...(cleanDesc ? { description: cleanDesc } : {}) });
      if (!res.ok) {
        rt.flashStatus("error", res.errors[0] ?? t("mapEditor.saveFailed"));
        return;
      }
      const loaded = cloneMapSpec(res.spec.id);
      rt.resetHistory(cleanName, cleanDesc);
      rt.pushState({ ...state, spec: loaded, baselineSpec: loaded, draftName: cleanName, draftDescription: cleanDesc }, "full");
      rt.flashStatus("ok", t("mapEditor.savedOk", { name: cleanName }));
    },
    onResetCurrent() {
      const state = rt.getState();
      const base = cloneMapSpec(state.spec.id);
      const name = defaultDisplayName(base, t);
      const desc = defaultDisplayDesc(base, t);
      rt.resetHistory(name, desc);
      rt.pushState({ ...state, spec: base, baselineSpec: base, draftName: name, draftDescription: desc, selectedTerrainIndex: -1 }, "full");
      rt.flashStatus("info", t("mapEditor.resetOk"));
    },
    onCameraPreset(preset: MapEditorCameraPreset) {
      rt.getScene()?.setCameraPreset(preset);
      rt.pushState({ ...rt.getState(), cameraPreset: preset }, "none");
    },
    onToggleOcean() {
      const state = rt.getState();
      const next = !state.oceanVisible;
      rt.getScene()?.setOceanVisible(next);
      rt.pushState({ ...state, oceanVisible: next }, "none");
    },
    onToggleGrid() {
      const state = rt.getState();
      const next = !state.gridVisible;
      rt.getScene()?.setGridVisible(next);
      rt.pushState({ ...state, gridVisible: next }, "none");
    },
    onToggleZones() {
      const state = rt.getState();
      const next = !state.zonesVisible;
      rt.getScene()?.setZonesVisible(next);
      rt.pushState({ ...state, zonesVisible: next }, "none");
    },
    onToggleShipyardCheck() {
      const state = rt.getState();
      const next = !state.shipyardCheckVisible;
      rt.getScene()?.setShipyardCheckVisible(next);
      rt.pushState({ ...state, shipyardCheckVisible: next }, "none");
    },
    onPlaytest() {
      if (!rt.onPlaytest) return;
      const state = rt.getState();
      const check = validateMapSpec(state.spec);
      if (!check.ok) {
        rt.flashStatus("error", check.errors[0] ?? t("mapEditor.mapInvalid"));
        return;
      }
      if (!state.isDirty) {
        rt.onPlaytest(state.spec.id);
        return;
      }
      const cleanName = state.draftName.trim() || defaultDisplayName(state.spec, t);
      if (!isBuiltinMap(state.spec.id)) {
        const saved = saveCustomMap({ ...state.spec, name: cleanName });
        if (!saved.ok) {
          rt.flashStatus("error", saved.errors[0] ?? t("mapEditor.saveFailed"));
          return;
        }
        rt.onPlaytest(saved.spec.id);
        return;
      }
      const previewId = `trial_${state.spec.id}`;
      registerMap({ ...structuredClone(state.spec), id: previewId, name: `${cleanName} (试玩)` });
      rt.onPlaytest(previewId);
    },
    onExportJson() {
      const exportSpec = specWithDraftMeta(rt.getState(), t);
      const filename = `${exportSpec.id}.map.json`;
      triggerJsonDownload(filename, exportMapJson(exportSpec));
      rt.flashStatus("ok", t("mapEditor.exportedOk", { file: filename }));
    },
    onImportJson: rt.onRequestFileImport,
    onCopyJson() {
      if (!navigator.clipboard) {
        rt.flashStatus("error", t("mapEditor.copyFailed"));
        return;
      }
      const exportSpec = specWithDraftMeta(rt.getState(), t);
      navigator.clipboard
        .writeText(exportMapJson(exportSpec))
        .then(() => rt.flashStatus("ok", t("mapEditor.copiedOk")))
        .catch(() => rt.flashStatus("error", t("mapEditor.copyFailed")));
    },
    onDeleteCustom() {
      const state = rt.getState();
      if (isBuiltinMap(state.spec.id)) return;
      const removedId = state.spec.id;
      deleteCustomMap(removedId);
      const fallback = cloneMapSpec("default");
      const name = defaultDisplayName(fallback, t);
      const desc = defaultDisplayDesc(fallback, t);
      rt.resetHistory(name, desc);
      rt.getScene()?.setCameraPreset("overview");
      rt.pushState(
        {
          ...state,
          spec: fallback,
          baselineSpec: fallback,
          draftName: name,
          draftDescription: desc,
          selectedTerrainIndex: -1,
          cameraPreset: "overview",
        },
        "full",
      );
      rt.flashStatus("info", t("mapEditor.deletedOk", { id: removedId }));
    },
  };
}

/** 挂载纯 Babylon 海图局完整会话 */
export function mountMapEditorController(options: MapEditorControllerOptions): MapEditorControllerHandle {
  const { canvas, t, onRequestFileImport, onPlaytest } = options;
  hydrateCustomMaps();

  let state = createInitialState(t);
  let baselineName = state.draftName;
  let baselineDesc = state.draftDescription;
  let undoStack: MapSpec[] = [];
  let redoStack: MapSpec[] = [];
  let lastPatchKey = "";
  let lastPatchAt = 0;
  let statusTimer = 0;
  let scene: MapEditorSceneHandle | null = null;
  let gui: ReturnType<typeof createMapEditorGui> | null = null;

  const pushState = (next: MapEditorGuiState, rebuildMode: MapEditorRebuildMode = "none") => {
    state = {
      ...next,
      isDirty:
        next.spec !== next.baselineSpec || next.draftName.trim() !== baselineName.trim() || next.draftDescription.trim() !== baselineDesc.trim(),
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0,
    };
    scene?.setSpec(state.spec, state.selectedTerrainIndex, rebuildMode, state.selectedLobeIndex);
    gui?.sync(state);
  };

  const resetHistory = (baseName: string, baseDesc: string) => {
    baselineName = baseName;
    baselineDesc = baseDesc;
    undoStack = [];
    redoStack = [];
    lastPatchKey = "";
    lastPatchAt = 0;
  };

  const recordUndoSnapshot = (patchKey?: string) => {
    const now = performance.now();
    const shouldCoalesce = Boolean(patchKey && patchKey === lastPatchKey && now - lastPatchAt < UNDO_COALESCE_MS);
    lastPatchKey = patchKey ?? "";
    lastPatchAt = now;
    if (!shouldCoalesce) {
      undoStack.push(state.spec);
      if (undoStack.length > MAX_UNDO_HISTORY) undoStack.shift();
    }
    redoStack = [];
  };

  const flashStatus = (kind: "info" | "ok" | "error", text: string) => {
    globalThis.clearTimeout(statusTimer);
    pushState({ ...state, statusMessage: { kind, text } }, "none");
    statusTimer = globalThis.setTimeout(() => pushState({ ...state, statusMessage: null }, "none"), 3600);
  };

  const createCustomCopy = (targetName?: string, targetDesc?: string) => {
    const cleanName = (targetName ?? `${defaultDisplayName(state.spec, t)}-改`).trim() || `${state.spec.id}-改`;
    const cleanDesc = targetDesc ?? (state.draftDescription.trim() || undefined);
    const saved = saveCustomMap(createCustomMapFromBase(state.spec, cleanName, cleanDesc));
    if (!saved.ok) {
      flashStatus("error", saved.errors[0] ?? t("mapEditor.saveFailed"));
      return null;
    }
    const loaded = cloneMapSpec(saved.spec.id);
    resetHistory(cleanName, cleanDesc ?? "");
    pushState(
      { ...state, spec: loaded, baselineSpec: loaded, draftName: cleanName, draftDescription: cleanDesc ?? "", activeTab: "blueprint" },
      "full",
    );
    flashStatus("ok", t("mapEditor.savedOk", { name: cleanName }));
    return loaded.id;
  };

  const applySpecMutation = (updater: (draft: MapSpec) => MapSpec, mode: MapEditorRebuildMode = "terrain", patchKey?: string) => {
    const nextSpec = updater(state.spec);
    if (nextSpec === state.spec) return;
    recordUndoSnapshot(patchKey);
    pushState({ ...state, spec: nextSpec, statusMessage: null }, mode);
  };

  const doUndo = () => {
    const prev = undoStack.pop();
    if (!prev) return;
    redoStack.push(state.spec);
    lastPatchKey = "";
    const nextIdx = prev.terrain.length > 0 ? Math.min(state.selectedTerrainIndex, prev.terrain.length - 1) : -1;
    pushState({ ...state, spec: prev, selectedTerrainIndex: nextIdx, statusMessage: null }, "full");
  };

  const doRedo = () => {
    const next = redoStack.pop();
    if (!next) return;
    undoStack.push(state.spec);
    lastPatchKey = "";
    const nextIdx = next.terrain.length > 0 ? Math.min(state.selectedTerrainIndex, next.terrain.length - 1) : -1;
    pushState({ ...state, spec: next, selectedTerrainIndex: nextIdx, statusMessage: null }, "full");
  };

  scene = createMapEditorScene(canvas, {
    onSelectTerrain(index) {
      if (index < 0) {
        if (state.selectedTerrainIndex < 0) return;
        scene?.setSelectedTerrain(-1, 0);
        pushState({ ...state, selectedTerrainIndex: -1, selectedLobeIndex: 0 }, "none");
        return;
      }
      scene?.setSelectedTerrain(index, 0);
      pushState({ ...state, selectedTerrainIndex: index, selectedLobeIndex: 0, activeTab: "terrain" }, "none");
    },
    onSelectLobe(lobeIndex) {
      if (state.selectedLobeIndex === lobeIndex) return;
      pushState({ ...state, selectedLobeIndex: lobeIndex }, "none");
    },
    onDragIslandLobe(terrainIdx, lobeIdx, lx, ly) {
      applySpecMutation(
        (m) => {
          const cur = m.terrain[terrainIdx];
          if (!cur || cur.kind !== "island") return m;
          const effSeed = cur.seed ?? Math.abs(Math.floor(m.defaultSeed * 13 + terrainIdx * 7 + 1));
          const baseLobes = resolveIslandLobes(effSeed, cur.lobes);
          if (lobeIdx < 0 || lobeIdx >= baseLobes.length) return m;
          const nextLobes = baseLobes.map((l) => ({ x: l.x, y: l.y, r: l.r, peakHeight: l.peakHeight }));
          nextLobes[lobeIdx] = { ...nextLobes[lobeIdx], x: lx, y: ly };
          const nextTerrain = [...m.terrain];
          nextTerrain[terrainIdx] = { ...cur, lobes: nextLobes };
          return { ...m, terrain: nextTerrain };
        },
        "terrain",
        `dragLobe_${terrainIdx}_${lobeIdx}`,
      );
    },
    onDragTerrainUV(index, u, v) {
      applySpecMutation(
        (m) => {
          const cur = m.terrain[index];
          if (!cur || (cur.u === u && cur.v === v)) return m;
          const next = [...m.terrain];
          next[index] = { ...cur, u, v };
          return { ...m, terrain: next };
        },
        "terrain",
        `dragUV_${index}`,
      );
    },
    onDragShipyardCoastAngle(index, coastAngleDeg) {
      applySpecMutation(
        (m) => {
          const cur = m.terrain[index];
          if (!cur || cur.coastAngleDeg === coastAngleDeg) return m;
          const next = [...m.terrain];
          next[index] = { ...cur, coastAngleDeg };
          return { ...m, terrain: next };
        },
        "terrain",
        `dragCoast_${index}`,
      );
    },
    onDragZoneSpawn(team, x, y) {
      applySpecMutation(
        (m) => ({
          ...m,
          zones: m.zones.map((z) => (z.team === team ? { ...z, spawn: { x, y } } : z)),
        }),
        "gizmo",
        `dragSpawn_${team}`,
      );
    },
  });
  scene.setSpec(state.spec, state.selectedTerrainIndex, "full");

  const callbacks = buildCallbacks({
    t,
    getState: () => state,
    getScene: () => scene,
    pushState,
    resetHistory,
    recordUndoSnapshot,
    flashStatus,
    createCustomCopy,
    applySpecMutation,
    doUndo,
    doRedo,
    onRequestFileImport,
    onPlaytest,
  });

  const onKeyDown = (event: KeyboardEvent) => {
    if (isEditableElementFocused() || !(event.ctrlKey || event.metaKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key === "z" && !event.shiftKey) {
      event.preventDefault();
      doUndo();
    } else if (key === "y" || (key === "z" && event.shiftKey)) {
      event.preventDefault();
      doRedo();
    }
  };
  globalThis.addEventListener("keydown", onKeyDown);

  gui = createMapEditorGui(scene.scene, state, callbacks);
  scene.setPointerHitTester((clientX, clientY, rect) => gui?.isPointerOver(clientX, clientY, rect) ?? false);

  return {
    importJsonText(rawText: string) {
      try {
        const saved = saveCustomMap(importMapJson(rawText));
        if (!saved.ok) {
          flashStatus("error", saved.errors[0] ?? t("mapEditor.importFailed"));
          return;
        }
        const loaded = cloneMapSpec(saved.spec.id);
        const name = defaultDisplayName(loaded, t);
        const desc = defaultDisplayDesc(loaded, t);
        resetHistory(name, desc);
        pushState(
          { ...state, spec: loaded, baselineSpec: loaded, draftName: name, draftDescription: desc, selectedTerrainIndex: -1, activeTab: "blueprint" },
          "full",
        );
        scene?.setCameraPreset("overview");
        flashStatus("ok", t("mapEditor.importedOk", { name }));
      } catch (err) {
        flashStatus("error", err instanceof Error ? err.message : t("mapEditor.importFailed"));
      }
    },
    refreshLanguage() {
      if (!scene) return;
      gui?.dispose();
      gui = createMapEditorGui(scene.scene, state, callbacks);
    },
    dispose() {
      globalThis.removeEventListener("keydown", onKeyDown);
      globalThis.clearTimeout(statusTimer);
      gui?.dispose();
      scene?.dispose();
    },
  };
}
