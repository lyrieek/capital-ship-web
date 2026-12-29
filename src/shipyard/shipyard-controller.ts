// 海军造船局独立控制器（纯 TS，零 React 依赖）：
// 将 3D 干船坞场景、纯 Babylon GUI 与蓝图持久化组装成一个完整可挂载实例，
// 当前由 /shipyard 路由宿主挂载，未来可直接接入主游戏 Canvas 无缝切换场景。
import { getShipClassSpec, isBuiltinShipClass, type ShipClassId, type ShipClassSpec, type ShipTurretSpec } from "../ship/ship-class";
import { shipManager } from "../ship/ship-manager";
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
import { createShipyardScene, type ShipyardCameraPreset, type ShipyardSceneHandle } from "./shipyard-scene";

export interface ShipyardControllerOptions {
  canvas: HTMLCanvasElement;
  t: (key: string, opts?: Record<string, unknown>) => string;
  onRequestFileImport: () => void;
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

function createNextTurretMount(spec: ShipClassSpec): ShipTurretSpec {
  const last = spec.turrets.at(-1);
  return {
    offsetRatio: last ? Math.max(-0.44, Math.min(0.42, Math.round((last.offsetRatio - 0.1) * 100) / 100)) : 0.2,
    scale: last?.scale ?? 1,
    variant: last?.variant ?? "single127",
    halfArcDeg: 126,
    turnRateScale: last?.turnRateScale ?? 1,
    facing: last?.facing ?? "forward",
  };
}

function createInitialGuiState(t: ShipyardControllerOptions["t"]): ShipyardGuiState {
  const initialSpec = cloneShipClassSpec("destroyer");
  return {
    spec: initialSpec,
    draftName: defaultDisplayName(initialSpec, t),
    activeTab: "hull",
    selectedTurretIndex: 0,
    team: "blue",
    oceanVisible: true,
    sweepDemo: false,
    cameraPreset: "hero",
    statusMessage: null,
  };
}

/** 挂载纯 Babylon 海军造船局完整会话 */
export function mountShipyardController(options: ShipyardControllerOptions): ShipyardControllerHandle {
  const { canvas, t, onRequestFileImport } = options;
  hydrateCustomBlueprints();

  let state = createInitialGuiState(t);
  let statusTimer = 0;
  let scene: ShipyardSceneHandle | null = null;
  let gui: ReturnType<typeof createShipyardGui> | null = null;

  const pushState = (next: ShipyardGuiState, rebuild3d: boolean): void => {
    state = next;
    if (rebuild3d) scene?.setSpec(state.spec, state.selectedTurretIndex);
    gui?.sync(state);
  };

  const flashStatus = (kind: "info" | "ok" | "error", text: string): void => {
    globalThis.clearTimeout(statusTimer);
    pushState({ ...state, statusMessage: { kind, text } }, false);
    statusTimer = globalThis.setTimeout(() => pushState({ ...state, statusMessage: null }, false), 3600);
  };

  const createCustomCopy = (targetName?: string) => {
    const cleanName = (targetName ?? `${defaultDisplayName(state.spec, t)}-改`).trim() || `${state.spec.code ?? "CS"}-改`;
    const saved = saveCustomBlueprint(createCustomBlueprintFromBase(state.spec, cleanName));
    if (!saved.ok) {
      flashStatus("error", saved.errors[0] ?? t("shipyard.saveFailed"));
      return;
    }
    pushState({ ...state, spec: cloneShipClassSpec(saved.spec.id), draftName: cleanName, activeTab: "blueprint" }, true);
    flashStatus("ok", t("shipyard.savedOk", { name: cleanName }));
  };

  scene = createShipyardScene(canvas, {
    onTurretPick(index) {
      pushState({ ...state, selectedTurretIndex: index, activeTab: "turret" }, false);
    },
  });
  scene.setSpec(state.spec, state.selectedTurretIndex);

  const callbacks: ShipyardGuiCallbacks = {
    t,
    onSelectClass(id: ShipClassId) {
      const cloned = cloneShipClassSpec(id);
      pushState(
        {
          ...state,
          spec: cloned,
          draftName: defaultDisplayName(cloned, t),
          selectedTurretIndex: cloned.turrets.length > 0 ? 0 : -1,
          statusMessage: null,
        },
        true,
      );
    },
    onCreateCustomFromCurrent: () => createCustomCopy(),
    onTabChange: (tab: ShipyardTab) => pushState({ ...state, activeTab: tab }, false),
    onPatchSpec: (updater) => pushState({ ...state, spec: updater(state.spec), statusMessage: null }, true),
    onNameInputChange: (name: string) => pushState({ ...state, draftName: name }, false),
    onSelectTurret(index: number) {
      scene?.setSelectedTurret(index);
      pushState({ ...state, selectedTurretIndex: index }, false);
    },
    onAddTurret() {
      if (state.spec.turrets.length >= 8) return;
      const nextTurrets = [...state.spec.turrets, createNextTurretMount(state.spec)];
      pushState({ ...state, spec: { ...state.spec, turrets: nextTurrets }, selectedTurretIndex: nextTurrets.length - 1 }, true);
    },
    onRemoveTurret() {
      if (state.spec.turrets.length <= 1) return;
      const nextTurrets = state.spec.turrets.filter((_, idx) => idx !== state.selectedTurretIndex);
      const nextIdx = Math.max(0, Math.min(state.selectedTurretIndex, nextTurrets.length - 1));
      pushState({ ...state, spec: { ...state.spec, turrets: nextTurrets }, selectedTurretIndex: nextIdx }, true);
    },
    onCameraPreset(preset: ShipyardCameraPreset) {
      scene?.setCameraPreset(preset, true);
      pushState({ ...state, cameraPreset: preset }, false);
    },
    onToggleTeam() {
      const nextTeam = state.team === "blue" ? "red" : "blue";
      scene?.setTeam(nextTeam);
      pushState({ ...state, team: nextTeam }, false);
    },
    onToggleOcean() {
      const nextOcean = !state.oceanVisible;
      scene?.setOceanVisible(nextOcean);
      pushState({ ...state, oceanVisible: nextOcean }, false);
    },
    onToggleSweepDemo() {
      const nextSweep = !state.sweepDemo;
      scene?.setSweepDemo(nextSweep);
      pushState({ ...state, sweepDemo: nextSweep }, false);
    },
    onSaveBlueprint() {
      const cleanName = state.draftName.trim() || defaultDisplayName(state.spec, t);
      if (isBuiltinShipClass(state.spec.id)) {
        createCustomCopy(cleanName === defaultDisplayName(state.spec, t) ? `${cleanName}-改` : cleanName);
        return;
      }
      const res = saveCustomBlueprint({ ...state.spec, name: cleanName });
      if (!res.ok) {
        flashStatus("error", res.errors[0] ?? t("shipyard.saveFailed"));
        return;
      }
      pushState({ ...state, spec: cloneShipClassSpec(res.spec.id), draftName: cleanName }, true);
      flashStatus("ok", t("shipyard.savedOk", { name: cleanName }));
    },
    onExportJson() {
      const exportSpec = specWithDraftName(state, t);
      triggerJsonDownload(`${exportSpec.id}.ship.json`, exportShipBlueprintJson(exportSpec));
      flashStatus("ok", t("shipyard.exportedOk", { file: `${exportSpec.id}.ship.json` }));
    },
    onImportJson: onRequestFileImport,
    onCopyJson() {
      if (!navigator.clipboard) {
        flashStatus("error", t("shipyard.copyFailed"));
        return;
      }
      navigator.clipboard
        .writeText(exportShipBlueprintJson(specWithDraftName(state, t)))
        .then(() => flashStatus("ok", t("shipyard.copiedOk")))
        .catch(() => flashStatus("error", t("shipyard.copyFailed")));
    },
    onResetCurrent() {
      const base = cloneShipClassSpec(getShipClassSpec(state.spec.id).id);
      pushState({ ...state, spec: base, draftName: defaultDisplayName(base, t), selectedTurretIndex: base.turrets.length > 0 ? 0 : -1 }, true);
      flashStatus("info", t("shipyard.resetOk"));
    },
    onDeleteCustom() {
      if (isBuiltinShipClass(state.spec.id)) return;
      const removedId = state.spec.id;
      deleteCustomBlueprint(removedId);
      const affectedCount = shipManager.fallbackRemovedClass(removedId, "torpedoBoat");
      const fallback = cloneShipClassSpec("destroyer");
      pushState({ ...state, spec: fallback, draftName: defaultDisplayName(fallback, t), selectedTurretIndex: 0 }, true);
      flashStatus(
        "info",
        affectedCount > 0 ? t("shipyard.deletedWithFallback", { id: removedId, count: affectedCount }) : t("shipyard.deletedOk", { id: removedId }),
      );
    },
  };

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
        pushState({ ...state, spec: loaded, draftName: defaultDisplayName(loaded, t), selectedTurretIndex: 0 }, true);
        flashStatus("ok", t("shipyard.importedOk", { name: defaultDisplayName(loaded, t) }));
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
      globalThis.clearTimeout(statusTimer);
      gui?.dispose();
      scene?.dispose();
    },
  };
}
