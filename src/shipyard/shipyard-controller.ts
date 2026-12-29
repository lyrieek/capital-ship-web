// 海军造船局独立控制器（纯 TS，零 React 依赖）：
// 将 3D 干船坞场景、纯 Babylon GUI 与蓝图持久化组装成一个完整可挂载实例，
// 支持分级 3D 重建、撤销/重做、脏状态标记、冲突一键修复与一键试航。
import { getShipClassSpec, isBuiltinShipClass, registerShipClass, type ShipClassId, type ShipClassSpec } from "../ship/ship-class";
import { shipManager } from "../ship/ship-manager";
import { validateShipClassSpec } from "../ship/ship-spec-json";
import {
  cloneShipClassSpec,
  createCustomBlueprintFromBase,
  deleteCustomBlueprint,
  exportShipBlueprintJson,
  hydrateCustomBlueprints,
  importShipBlueprintJson,
  saveCustomBlueprint,
} from "./blueprint-store";
import { createShipyardGui, type ShipyardGuiCallbacks, type ShipyardGuiState, type ShipyardTab } from "./shipyard-gui";
import { autoFixDeckConflict, findSmartTurretMount } from "./shipyard-helpers";
import { createShipyardScene, type ShipyardCameraPreset, type ShipyardRebuildMode, type ShipyardSceneHandle } from "./shipyard-scene";

const MAX_UNDO_HISTORY = 40;
const UNDO_COALESCE_MS = 380;

export interface ShipyardControllerOptions {
  canvas: HTMLCanvasElement;
  t: (key: string, opts?: Record<string, unknown>) => string;
  onRequestFileImport: () => void;
  onSeaTrial?: (classId: ShipClassId) => void;
}

export interface ShipyardControllerHandle {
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

function defaultDisplayName(spec: { id: string; name?: string; nameKey: string }, t: ShipyardControllerOptions["t"]): string {
  return spec.name ?? t(spec.nameKey, { defaultValue: spec.id });
}

/** 合并草稿名称（用于导出/复制 JSON，避免漏掉尚未点击保存的改名） */
function specWithDraftName(state: ShipyardGuiState, t: ShipyardControllerOptions["t"]): ShipClassSpec {
  const cleanName = state.draftName.trim();
  if (!cleanName || cleanName === defaultDisplayName(state.spec, t)) return state.spec;
  return { ...state.spec, name: cleanName };
}

function createInitialGuiState(t: ShipyardControllerOptions["t"]): ShipyardGuiState {
  const initialSpec = cloneShipClassSpec("destroyer");
  return {
    spec: initialSpec,
    baselineSpec: initialSpec,
    draftName: defaultDisplayName(initialSpec, t),
    activeTab: "hull",
    selectedTurretIndex: 0,
    team: "blue",
    oceanVisible: true,
    sweepDemo: false,
    showAllArcs: false,
    cameraPreset: "hero",
    isDirty: false,
    canUndo: false,
    canRedo: false,
    statusMessage: null,
  };
}

function isEditableElementFocused(): boolean {
  const active = document.activeElement;
  if (!active) return false;
  const tag = active.tagName.toLowerCase();
  return tag === "input" || tag === "textarea" || (active as HTMLElement).isContentEditable;
}

interface ControllerRuntime {
  t: ShipyardControllerOptions["t"];
  getState(): ShipyardGuiState;
  getScene(): ShipyardSceneHandle | null;
  pushState(next: ShipyardGuiState, rebuildMode?: ShipyardRebuildMode): void;
  resetHistory(baseSpec: ShipClassSpec, baseName: string): void;
  recordUndoSnapshot(patchKey?: string): void;
  flashStatus(kind: "info" | "ok" | "error", text: string): void;
  createCustomCopy(targetName?: string): ShipClassId | null;
  applySpecMutation(updater: (draft: ShipClassSpec) => ShipClassSpec, mode?: ShipyardRebuildMode, patchKey?: string): void;
  doUndo(): void;
  doRedo(): void;
  onRequestFileImport: () => void;
  onSeaTrial?: (classId: ShipClassId) => void;
}

function buildShipyardCallbacks(rt: ControllerRuntime): ShipyardGuiCallbacks {
  const { t } = rt;
  return {
    t,
    onSelectClass(id: ShipClassId) {
      const cloned = cloneShipClassSpec(id);
      const name = defaultDisplayName(cloned, t);
      rt.resetHistory(cloned, name);
      rt.pushState(
        {
          ...rt.getState(),
          spec: cloned,
          baselineSpec: cloned,
          draftName: name,
          selectedTurretIndex: cloned.turrets.length > 0 ? 0 : -1,
          statusMessage: null,
        },
        "full",
      );
    },
    onCreateCustomFromCurrent() {
      rt.createCustomCopy();
    },
    onTabChange: (tab: ShipyardTab) => rt.pushState({ ...rt.getState(), activeTab: tab }, "none"),
    onPatchSpec: (updater, mode, key) => rt.applySpecMutation(updater, mode, key),
    onNameInputChange: (name: string) => rt.pushState({ ...rt.getState(), draftName: name }, "none"),
    onSelectTurret(index: number) {
      rt.getScene()?.setSelectedTurret(index);
      rt.pushState({ ...rt.getState(), selectedTurretIndex: index }, "none");
    },
    onAddTurret() {
      const state = rt.getState();
      if (state.spec.turrets.length >= 8) return;
      rt.recordUndoSnapshot();
      const nextTurrets = [...state.spec.turrets, findSmartTurretMount(state.spec)];
      rt.pushState({ ...state, spec: { ...state.spec, turrets: nextTurrets }, selectedTurretIndex: nextTurrets.length - 1 }, "full");
    },
    onRemoveTurret() {
      const state = rt.getState();
      if (state.spec.turrets.length <= 1 || state.selectedTurretIndex < 0) return;
      rt.recordUndoSnapshot();
      const nextTurrets = state.spec.turrets.filter((_, idx) => idx !== state.selectedTurretIndex);
      const nextIdx = Math.max(0, Math.min(state.selectedTurretIndex, nextTurrets.length - 1));
      rt.pushState({ ...state, spec: { ...state.spec, turrets: nextTurrets }, selectedTurretIndex: nextIdx }, "full");
    },
    onAutoFixConflict() {
      const state = rt.getState();
      const res = autoFixDeckConflict(state.spec);
      if (!res.fixed) {
        rt.flashStatus("error", t("shipyard.autoFixNone"));
        return;
      }
      rt.recordUndoSnapshot();
      rt.pushState({ ...state, spec: res.spec }, "full");
      rt.flashStatus("ok", t("shipyard.autoFixOk"));
    },
    onUndo: () => rt.doUndo(),
    onRedo: () => rt.doRedo(),
    onCameraPreset(preset: ShipyardCameraPreset) {
      rt.getScene()?.setCameraPreset(preset, true);
      rt.pushState({ ...rt.getState(), cameraPreset: preset }, "none");
    },
    onToggleTeam() {
      const state = rt.getState();
      const nextTeam = state.team === "blue" ? "red" : "blue";
      rt.getScene()?.setTeam(nextTeam);
      rt.pushState({ ...state, team: nextTeam }, "none");
    },
    onToggleOcean() {
      const state = rt.getState();
      const nextOcean = !state.oceanVisible;
      rt.getScene()?.setOceanVisible(nextOcean);
      rt.pushState({ ...state, oceanVisible: nextOcean }, "none");
    },
    onToggleSweepDemo() {
      const state = rt.getState();
      const nextSweep = !state.sweepDemo;
      rt.getScene()?.setSweepDemo(nextSweep);
      rt.pushState({ ...state, sweepDemo: nextSweep }, "none");
    },
    onToggleShowAllArcs() {
      const state = rt.getState();
      const nextAll = !state.showAllArcs;
      rt.getScene()?.setShowAllArcs(nextAll);
      rt.pushState({ ...state, showAllArcs: nextAll }, "none");
    },
    onSaveBlueprint() {
      const state = rt.getState();
      const cleanName = state.draftName.trim() || defaultDisplayName(state.spec, t);
      if (isBuiltinShipClass(state.spec.id)) {
        rt.createCustomCopy(cleanName === defaultDisplayName(state.spec, t) ? `${cleanName}-改` : cleanName);
        return;
      }
      const res = saveCustomBlueprint({ ...state.spec, name: cleanName });
      if (!res.ok) {
        rt.flashStatus("error", res.errors[0] ?? t("shipyard.saveFailed"));
        return;
      }
      const loaded = cloneShipClassSpec(res.spec.id);
      rt.resetHistory(loaded, cleanName);
      rt.pushState({ ...state, spec: loaded, baselineSpec: loaded, draftName: cleanName }, "full");
      rt.flashStatus("ok", t("shipyard.savedOk", { name: cleanName }));
    },
    onSeaTrial() {
      if (!rt.onSeaTrial) return;
      const state = rt.getState();
      const check = validateShipClassSpec(state.spec);
      if (!check.ok) {
        rt.flashStatus("error", check.errors[0] ?? t("shipyard.saveFailed"));
        return;
      }
      if (!state.isDirty) {
        rt.onSeaTrial(state.spec.id);
        return;
      }
      const cleanName = state.draftName.trim() || defaultDisplayName(state.spec, t);
      if (!isBuiltinShipClass(state.spec.id)) {
        const res = saveCustomBlueprint({ ...state.spec, name: cleanName });
        if (!res.ok) {
          rt.flashStatus("error", res.errors[0] ?? t("shipyard.saveFailed"));
          return;
        }
        rt.onSeaTrial(res.spec.id);
        return;
      }
      // 内置舰种有未保存试改：注册临时内存预览蓝图直接试航（不污染 localStorage）
      const previewId = `trial_${state.spec.id}`;
      registerShipClass({ ...structuredClone(state.spec), id: previewId, name: `${cleanName} (试航)` });
      rt.onSeaTrial(previewId);
    },
    onExportJson() {
      const exportSpec = specWithDraftName(rt.getState(), t);
      triggerJsonDownload(`${exportSpec.id}.ship.json`, exportShipBlueprintJson(exportSpec));
      rt.flashStatus("ok", t("shipyard.exportedOk", { file: `${exportSpec.id}.ship.json` }));
    },
    onImportJson: rt.onRequestFileImport,
    onCopyJson() {
      if (!navigator.clipboard) {
        rt.flashStatus("error", t("shipyard.copyFailed"));
        return;
      }
      const exportSpec = specWithDraftName(rt.getState(), t);
      const json = exportShipBlueprintJson(exportSpec);
      navigator.clipboard
        .writeText(json)
        .then(() => rt.flashStatus("ok", t("shipyard.copiedOk")))
        .catch(() => rt.flashStatus("error", t("shipyard.copyFailed")));
    },
    onResetCurrent() {
      const state = rt.getState();
      const base = cloneShipClassSpec(getShipClassSpec(state.spec.id).id);
      const name = defaultDisplayName(base, t);
      rt.resetHistory(base, name);
      rt.pushState({ ...state, spec: base, baselineSpec: base, draftName: name, selectedTurretIndex: base.turrets.length > 0 ? 0 : -1 }, "full");
      rt.flashStatus("info", t("shipyard.resetOk"));
    },
    onDeleteCustom() {
      const state = rt.getState();
      if (isBuiltinShipClass(state.spec.id)) return;
      const removedId = state.spec.id;
      deleteCustomBlueprint(removedId);
      const affectedCount = shipManager.fallbackRemovedClass(removedId, "torpedoBoat");
      const fallback = cloneShipClassSpec("destroyer");
      const name = defaultDisplayName(fallback, t);
      rt.resetHistory(fallback, name);
      rt.pushState({ ...state, spec: fallback, baselineSpec: fallback, draftName: name, selectedTurretIndex: 0 }, "full");
      rt.flashStatus(
        "info",
        affectedCount > 0 ? t("shipyard.deletedWithFallback", { id: removedId, count: affectedCount }) : t("shipyard.deletedOk", { id: removedId }),
      );
    },
  };
}

/** 挂载纯 Babylon 海军造船局完整会话 */
export function mountShipyardController(options: ShipyardControllerOptions): ShipyardControllerHandle {
  const { canvas, t, onRequestFileImport, onSeaTrial } = options;
  hydrateCustomBlueprints();

  let state = createInitialGuiState(t);
  let baselineName = state.draftName;
  let undoStack: ShipClassSpec[] = [];
  let redoStack: ShipClassSpec[] = [];
  let lastPatchKey = "";
  let lastPatchAt = 0;
  let statusTimer = 0;
  let scene: ShipyardSceneHandle | null = null;
  let gui: ReturnType<typeof createShipyardGui> | null = null;

  const pushState = (next: ShipyardGuiState, rebuildMode: ShipyardRebuildMode = "none"): void => {
    state = {
      ...next,
      isDirty: next.spec !== next.baselineSpec || next.draftName.trim() !== baselineName.trim(),
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0,
    };
    scene?.setSpec(state.spec, state.selectedTurretIndex, rebuildMode);
    gui?.sync(state);
  };

  const resetHistory = (_baseSpec: ShipClassSpec, baseName: string) => {
    baselineName = baseName;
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

  const flashStatus = (kind: "info" | "ok" | "error", text: string): void => {
    globalThis.clearTimeout(statusTimer);
    pushState({ ...state, statusMessage: { kind, text } }, "none");
    statusTimer = globalThis.setTimeout(() => pushState({ ...state, statusMessage: null }, "none"), 3600);
  };

  const createCustomCopy = (targetName?: string) => {
    const cleanName = (targetName ?? `${defaultDisplayName(state.spec, t)}-改`).trim() || `${state.spec.code ?? "CS"}-改`;
    const saved = saveCustomBlueprint(createCustomBlueprintFromBase(state.spec, cleanName));
    if (!saved.ok) {
      flashStatus("error", saved.errors[0] ?? t("shipyard.saveFailed"));
      return null;
    }
    const loaded = cloneShipClassSpec(saved.spec.id);
    resetHistory(loaded, cleanName);
    pushState({ ...state, spec: loaded, baselineSpec: loaded, draftName: cleanName, activeTab: "blueprint" }, "full");
    flashStatus("ok", t("shipyard.savedOk", { name: cleanName }));
    return loaded.id;
  };

  const applySpecMutation = (updater: (draft: ShipClassSpec) => ShipClassSpec, mode: ShipyardRebuildMode = "full", patchKey?: string) => {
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
    const nextIdx = prev.turrets.length > 0 ? Math.min(state.selectedTurretIndex, prev.turrets.length - 1) : -1;
    pushState({ ...state, spec: prev, selectedTurretIndex: nextIdx, statusMessage: null }, "full");
  };

  const doRedo = () => {
    const next = redoStack.pop();
    if (!next) return;
    undoStack.push(state.spec);
    lastPatchKey = "";
    const nextIdx = next.turrets.length > 0 ? Math.min(state.selectedTurretIndex, next.turrets.length - 1) : -1;
    pushState({ ...state, spec: next, selectedTurretIndex: nextIdx, statusMessage: null }, "full");
  };

  scene = createShipyardScene(canvas, {
    onTurretPick(index) {
      if (index < 0) {
        if (state.selectedTurretIndex < 0) return;
        pushState({ ...state, selectedTurretIndex: -1 }, "none");
        return;
      }
      pushState({ ...state, selectedTurretIndex: index, activeTab: "turret" }, "none");
    },
    onTurretDragOffset(index, offsetRatio) {
      applySpecMutation(
        (s) => {
          const cur = s.turrets[index];
          if (!cur || cur.offsetRatio === offsetRatio) return s;
          const nextTurrets = [...s.turrets];
          nextTurrets[index] = { ...cur, offsetRatio };
          return { ...s, turrets: nextTurrets };
        },
        "full",
        `dragTurret_${index}`,
      );
    },
  });
  scene.setSpec(state.spec, state.selectedTurretIndex, "full");

  const callbacks = buildShipyardCallbacks({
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
    onSeaTrial,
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

  gui = createShipyardGui(scene.scene, state, callbacks);
  scene.setPointerHitTester((clientX, clientY, rect) => gui?.isPointerOver(clientX, clientY, rect) ?? false);

  return {
    importJsonText(rawText: string) {
      try {
        const saved = saveCustomBlueprint(importShipBlueprintJson(rawText));
        if (!saved.ok) {
          flashStatus("error", saved.errors[0] ?? t("shipyard.importFailed"));
          return;
        }
        const loaded = cloneShipClassSpec(saved.spec.id);
        const name = defaultDisplayName(loaded, t);
        resetHistory(loaded, name);
        pushState({ ...state, spec: loaded, baselineSpec: loaded, draftName: name, selectedTurretIndex: 0 }, "full");
        flashStatus("ok", t("shipyard.importedOk", { name }));
      } catch (err) {
        flashStatus("error", err instanceof Error ? err.message : t("shipyard.importFailed"));
      }
    },
    refreshLanguage() {
      if (!scene) return;
      gui?.dispose();
      gui = createShipyardGui(scene.scene, state, callbacks);
    },
    dispose() {
      globalThis.removeEventListener("keydown", onKeyDown);
      globalThis.clearTimeout(statusTimer);
      gui?.dispose();
      scene?.dispose();
    },
  };
}
