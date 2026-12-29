// 海军造船局 Babylon GUI 三大页签构建器（舰体 / 主炮 / 蓝图），均采用纯 Babylon GUI 控件（含原生 InputText 蓝图改名框）。
import { Control, InputText, StackPanel, type Button } from "@babylonjs/gui";
import { checkShipDeckInterference } from "../ship/deck-layout";
import {
  DEFAULT_TURRET_HALF_ARC_DEG,
  isBuiltinShipClass,
  resolveMountVariant,
  type ShipClassSpec,
  type ShipTurretSpec,
  type ShipTurretVariant,
} from "../ship/ship-class";
import { TURRET_SPECS } from "../weapons/turret-3d";
import { estimateShipMetrics } from "./blueprint-store";
import type { ShipyardGuiCallbacks, ShipyardGuiState } from "./shipyard-gui";
import {
  addSliderControl,
  makeLabel,
  makePillButton,
  makeRow,
  makeSectionHeader,
  setButtonEnabled,
  styleSelectableButton,
  type SliderControlHandle,
} from "./shipyard-gui-widgets";

export const SHIPYARD_CONTENT_W = 286;

export function buildHullTabSection(initial: ShipyardGuiState, isSyncing: () => boolean, callbacks: ShipyardGuiCallbacks) {
  const section = new StackPanel("shipyardHullSection");
  section.width = `${SHIPYARD_CONTENT_W}px`;
  section.spacing = 5;

  const { t, onPatchSpec } = callbacks;
  section.addControl(makeSectionHeader(t("shipyard.hullDimensions")));

  const lenSlider = addSliderControl(section, {
    name: "hullLen",
    label: t("shipyard.len"),
    widthPx: SHIPYARD_CONTENT_W,
    min: 80,
    max: 360,
    step: 2,
    initialValue: initial.spec.len,
    format: (v) => `${Math.round(v)}`,
    isSyncing,
    onChange: (v) => onPatchSpec((s) => ({ ...s, len: v })),
  });
  const widSlider = addSliderControl(section, {
    name: "hullWid",
    label: t("shipyard.wid"),
    widthPx: SHIPYARD_CONTENT_W,
    min: 20,
    max: 64,
    step: 1,
    initialValue: initial.spec.wid,
    format: (v) => `${Math.round(v)}`,
    isSyncing,
    onChange: (v) => onPatchSpec((s) => ({ ...s, wid: v })),
  });
  const freeboardSlider = addSliderControl(section, {
    name: "hullFreeboard",
    label: t("shipyard.freeboard"),
    widthPx: SHIPYARD_CONTENT_W,
    min: 3,
    max: 14,
    step: 0.2,
    initialValue: initial.spec.hull.freeboard,
    format: (v) => v.toFixed(1),
    isSyncing,
    onChange: (v) => onPatchSpec((s) => ({ ...s, hull: { ...s.hull, freeboard: v } })),
  });
  const draftSlider = addSliderControl(section, {
    name: "hullDraft",
    label: t("shipyard.draft"),
    widthPx: SHIPYARD_CONTENT_W,
    min: 1.2,
    max: 6,
    step: 0.1,
    initialValue: initial.spec.hull.draft,
    format: (v) => v.toFixed(1),
    isSyncing,
    onChange: (v) => onPatchSpec((s) => ({ ...s, hull: { ...s.hull, draft: v } })),
  });
  const fcSlider = addSliderControl(section, {
    name: "hullForecastle",
    label: t("shipyard.forecastleHeight"),
    widthPx: SHIPYARD_CONTENT_W,
    min: 0,
    max: 4,
    step: 0.2,
    initialValue: initial.spec.hull.forecastle?.height ?? 0,
    format: (v) => (v <= 0.05 ? t("shipyard.off") : v.toFixed(1)),
    isSyncing,
    onChange: (v) =>
      onPatchSpec((s) => ({
        ...s,
        hull: {
          ...s.hull,
          forecastle: v <= 0.05 ? undefined : { startXRatio: s.hull.forecastle?.startXRatio ?? 0.13, height: v },
        },
      })),
  });

  section.addControl(makeSectionHeader(t("shipyard.hullPerformance")));

  const hpSlider = addSliderControl(section, {
    name: "hullMaxHp",
    label: t("ships.hp"),
    widthPx: SHIPYARD_CONTENT_W,
    min: 100,
    max: 2500,
    step: 20,
    initialValue: initial.spec.maxHp,
    format: (v) => `${Math.round(v)}`,
    isSyncing,
    onChange: (v) => onPatchSpec((s) => ({ ...s, maxHp: v })),
  });
  const cruiseSlider = addSliderControl(section, {
    name: "hullCruise",
    label: t("shipyard.cruiseFactor"),
    widthPx: SHIPYARD_CONTENT_W,
    min: 0.24,
    max: 0.64,
    step: 0.01,
    initialValue: initial.spec.cruiseFactor,
    format: (v) => `×${v.toFixed(2)}`,
    isSyncing,
    onChange: (v) => onPatchSpec((s) => ({ ...s, cruiseFactor: v })),
  });
  const costSlider = addSliderControl(section, {
    name: "hullCost",
    label: t("shipyard.budgetCost"),
    widthPx: SHIPYARD_CONTENT_W,
    min: 5,
    max: 100,
    step: 5,
    initialValue: initial.spec.cost ?? 10,
    format: (v) => `${Math.round(v)}`,
    isSyncing,
    onChange: (v) => onPatchSpec((s) => ({ ...s, cost: v })),
  });

  const syncCostBtn = makePillButton("syncRecommendedCostBtn", t("shipyard.syncRecommendedCost"), SHIPYARD_CONTENT_W, 28);
  syncCostBtn.onPointerClickObservable.add(() => {
    onPatchSpec((s) => ({ ...s, cost: estimateShipMetrics(s).recommendedBudget }));
  });
  section.addControl(syncCostBtn);

  return {
    section,
    sync(spec: ShipClassSpec) {
      lenSlider.sync(spec.len);
      widSlider.sync(spec.wid);
      freeboardSlider.sync(spec.hull.freeboard);
      draftSlider.sync(spec.hull.draft);
      fcSlider.sync(spec.hull.forecastle?.height ?? 0);
      hpSlider.sync(spec.maxHp);
      cruiseSlider.sync(spec.cruiseFactor);
      costSlider.sync(spec.cost ?? 10);
    },
  };
}

function buildTurretVariantButtons(
  section: StackPanel,
  t: ShipyardGuiCallbacks["t"],
  onSelectVariant: (variant: ShipTurretVariant) => void,
): Map<ShipTurretVariant, Button> {
  const map = new Map<ShipTurretVariant, Button>();
  for (let i = 0; i < TURRET_SPECS.length; i += 2) {
    const pair = TURRET_SPECS.slice(i, i + 2);
    const row = makeRow(`turretVarRow_${i}`, SHIPYARD_CONTENT_W, 26, 6);
    const btnW = pair.length === 1 ? SHIPYARD_CONTENT_W : 140;
    for (const item of pair) {
      const btn = makePillButton(`turretVar_${item.id}`, t(item.labelKey, { defaultValue: item.label }), btnW, 26);
      btn.onPointerClickObservable.add(() => onSelectVariant(item.id));
      row.addControl(btn);
      map.set(item.id, btn);
    }
    section.addControl(row);
  }
  return map;
}

function buildTurretSliders(
  section: StackPanel,
  firstTurret: ShipTurretSpec | undefined,
  isSyncing: () => boolean,
  t: ShipyardGuiCallbacks["t"],
  patchSelectedTurret: (fn: (m: ShipTurretSpec) => ShipTurretSpec) => void,
) {
  const offsetSlider: SliderControlHandle = addSliderControl(section, {
    name: "turretOffset",
    label: t("shipyard.offsetRatio"),
    widthPx: SHIPYARD_CONTENT_W,
    min: -0.46,
    max: 0.44,
    step: 0.005,
    initialValue: firstTurret?.offsetRatio ?? 0.2,
    format: (v) => v.toFixed(3),
    isSyncing,
    onChange: (v) => patchSelectedTurret((m) => ({ ...m, offsetRatio: Math.round(v * 1000) / 1000 })),
  });
  const scaleSlider: SliderControlHandle = addSliderControl(section, {
    name: "turretScale",
    label: t("shipyard.turretScale"),
    widthPx: SHIPYARD_CONTENT_W,
    min: 0.65,
    max: 1.35,
    step: 0.05,
    initialValue: firstTurret?.scale ?? 1,
    format: (v) => `${v.toFixed(2)}x`,
    isSyncing,
    onChange: (v) => patchSelectedTurret((m) => ({ ...m, scale: Math.round(v * 100) / 100 })),
  });
  const zLiftSlider: SliderControlHandle = addSliderControl(section, {
    name: "turretZLift",
    label: t("shipyard.zLift"),
    widthPx: SHIPYARD_CONTENT_W,
    min: 0,
    max: 10,
    step: 0.2,
    initialValue: firstTurret?.zLift ?? 0,
    format: (v) => v.toFixed(1),
    isSyncing,
    onChange: (v) =>
      patchSelectedTurret((m) => {
        const rounded = Math.round(v * 10) / 10;
        return {
          ...m,
          zLift: rounded > 0 ? rounded : undefined,
          pedestal: rounded > 0 && !m.mountOn ? (m.pedestal ?? "auto") : m.pedestal,
        };
      }),
  });
  const halfArcSlider: SliderControlHandle = addSliderControl(section, {
    name: "turretHalfArc",
    label: t("shipyard.halfArcDeg"),
    widthPx: SHIPYARD_CONTENT_W,
    min: 60,
    max: 160,
    step: 2,
    initialValue: firstTurret?.halfArcDeg ?? DEFAULT_TURRET_HALF_ARC_DEG,
    format: (v) => `±${Math.round(v)}°`,
    isSyncing,
    onChange: (v) => patchSelectedTurret((m) => ({ ...m, halfArcDeg: Math.round(v) })),
  });
  return { offsetSlider, scaleSlider, zLiftSlider, halfArcSlider };
}

function listMountableModuleIds(spec: ShipClassSpec, currentMountOn?: string): (string | undefined)[] {
  const result: (string | undefined)[] = [undefined];
  for (const mod of spec.hull.modules) {
    if (!mod.id) continue;
    if (mod.kind === "mast" || mod.kind === "funnel" || mod.kind === "breakwater" || mod.kind === "floatplane") continue;
    if (!result.includes(mod.id)) result.push(mod.id);
  }
  if (currentMountOn && !result.includes(currentMountOn)) result.push(currentMountOn);
  return result;
}

export function buildTurretTabSection(initial: ShipyardGuiState, isSyncing: () => boolean, callbacks: ShipyardGuiCallbacks) {
  const section = new StackPanel("shipyardTurretSection");
  section.width = `${SHIPYARD_CONTENT_W}px`;
  section.spacing = 5;

  const { t, onPatchSpec } = callbacks;
  let currentSelectedIdx = initial.selectedTurretIndex;
  let currentSpec = initial.spec;

  const patchSelectedTurret = (patch: (mount: ShipTurretSpec) => ShipTurretSpec) => {
    onPatchSpec((s) => {
      if (currentSelectedIdx < 0 || currentSelectedIdx >= s.turrets.length) return s;
      const nextTurrets = [...s.turrets];
      nextTurrets[currentSelectedIdx] = patch(nextTurrets[currentSelectedIdx]);
      return { ...s, turrets: nextTurrets };
    });
  };

  section.addControl(makeSectionHeader(t("shipyard.turretSlots")));
  const slotListContainer = new StackPanel("turretSlotList");
  slotListContainer.width = `${SHIPYARD_CONTENT_W}px`;
  slotListContainer.spacing = 5;
  section.addControl(slotListContainer);

  const slotActionRow = makeRow("turretSlotActions", SHIPYARD_CONTENT_W, 28, 6);
  const addTurretBtn = makePillButton("addTurretBtn", t("shipyard.addTurret"), 140, 28);
  const removeTurretBtn = makePillButton("removeTurretBtn", t("shipyard.removeTurret"), 140, 28);
  addTurretBtn.onPointerClickObservable.add(() => callbacks.onAddTurret());
  removeTurretBtn.onPointerClickObservable.add(() => callbacks.onRemoveTurret());
  slotActionRow.addControl(addTurretBtn);
  slotActionRow.addControl(removeTurretBtn);
  section.addControl(slotActionRow);

  section.addControl(makeSectionHeader(t("shipyard.turretVariant")));
  const variantButtons = buildTurretVariantButtons(section, t, (variant) => patchSelectedTurret((m) => ({ ...m, variant })));

  section.addControl(makeSectionHeader(t("shipyard.turretPlacement")));
  const sliders = buildTurretSliders(section, initial.spec.turrets[0], isSyncing, t, patchSelectedTurret);

  const facingRow = makeRow("turretFacingRow", SHIPYARD_CONTENT_W, 26, 6);
  const fwdBtn = makePillButton("turretFacingFwd", t("shipyard.facingForward"), 140, 26);
  const aftBtn = makePillButton("turretFacingAft", t("shipyard.facingAft"), 140, 26);
  fwdBtn.onPointerClickObservable.add(() => patchSelectedTurret((m) => ({ ...m, facing: "forward" })));
  aftBtn.onPointerClickObservable.add(() => patchSelectedTurret((m) => ({ ...m, facing: "aft" })));
  facingRow.addControl(fwdBtn);
  facingRow.addControl(aftBtn);
  section.addControl(facingRow);

  const mountOnBtn = makePillButton("turretMountOnBtn", t("shipyard.mountSurface", { host: t("shipyard.mountMainDeck") }), SHIPYARD_CONTENT_W, 26);
  mountOnBtn.onPointerClickObservable.add(() => {
    patchSelectedTurret((m) => {
      const choices = listMountableModuleIds(currentSpec, m.mountOn);
      const curIdx = choices.indexOf(m.mountOn);
      const nextHost = choices[(curIdx + 1) % choices.length];
      return { ...m, mountOn: nextHost };
    });
  });
  section.addControl(mountOnBtn);

  const pedRow = makeRow("turretPedestalRow", SHIPYARD_CONTENT_W, 26, 6);
  const pedAutoBtn = makePillButton("turretPedAuto", t("shipyard.pedestalAuto"), 140, 26);
  const pedNoneBtn = makePillButton("turretPedNone", t("shipyard.pedestalNone"), 140, 26);
  pedAutoBtn.onPointerClickObservable.add(() => patchSelectedTurret((m) => ({ ...m, pedestal: "auto" })));
  pedNoneBtn.onPointerClickObservable.add(() => patchSelectedTurret((m) => ({ ...m, pedestal: "none" })));
  pedRow.addControl(pedAutoBtn);
  pedRow.addControl(pedNoneBtn);
  section.addControl(pedRow);

  section.addControl(makeSectionHeader(t("shipyard.firepowerGlobal")));
  const cdSlider = addSliderControl(section, {
    name: "gunCdFactor",
    label: t("shipyard.gunCooldownFactor"),
    widthPx: SHIPYARD_CONTENT_W,
    min: 0.6,
    max: 2.4,
    step: 0.1,
    initialValue: initial.spec.gunCooldownFactor,
    format: (v) => `×${v.toFixed(1)}`,
    isSyncing,
    onChange: (v) => onPatchSpec((s) => ({ ...s, gunCooldownFactor: Math.round(v * 10) / 10 })),
  });
  const torpSlider = addSliderControl(section, {
    name: "torpSalvoMax",
    label: t("shipyard.torpedoSalvoMax"),
    widthPx: SHIPYARD_CONTENT_W,
    min: 0,
    max: 8,
    step: 1,
    initialValue: initial.spec.torpedoSalvoMax,
    format: (v) => (v === 0 ? t("shipyard.off") : `${Math.max(1, v - 2)}–${Math.round(v)}`),
    isSyncing,
    onChange: (v) => {
      const maxVal = Math.round(v);
      const minVal = maxVal === 0 ? 0 : Math.max(1, maxVal - 2);
      onPatchSpec((s) => ({ ...s, torpedoSalvoMin: minVal, torpedoSalvoMax: maxVal }));
    },
  });

  let slotCountRendered = -1;
  const slotButtons: Button[] = [];

  const rebuildSlotButtons = (count: number) => {
    while (slotListContainer.children.length > 0) {
      const child = slotListContainer.children.at(-1)!;
      slotListContainer.removeControl(child);
      child.dispose();
    }
    slotButtons.length = 0;
    slotCountRendered = count;

    for (let i = 0; i < count; i += 4) {
      const slice = Math.min(4, count - i);
      const row = makeRow(`slotRow_${i}`, SHIPYARD_CONTENT_W, 26, 6);
      const btnW = Math.floor((SHIPYARD_CONTENT_W - 6 * (slice - 1)) / slice);
      for (let j = 0; j < slice; j++) {
        const idx = i + j;
        const btn = makePillButton(`slotBtn_${idx}`, `#${idx + 1}`, btnW, 26);
        btn.onPointerClickObservable.add(() => callbacks.onSelectTurret(idx));
        row.addControl(btn);
        slotButtons.push(btn);
      }
      slotListContainer.addControl(row);
    }
  };

  return {
    section,
    sync(state: ShipyardGuiState) {
      currentSelectedIdx = state.selectedTurretIndex;
      currentSpec = state.spec;
      const count = state.spec.turrets.length;
      if (count !== slotCountRendered) rebuildSlotButtons(count);
      for (let i = 0; i < slotButtons.length; i++) styleSelectableButton(slotButtons[i], i === currentSelectedIdx);

      setButtonEnabled(addTurretBtn, count < 8);
      setButtonEnabled(removeTurretBtn, count > 1);

      const mount = state.spec.turrets[currentSelectedIdx];
      const hasMount = Boolean(mount);
      sliders.offsetSlider.setEnabled(hasMount);
      sliders.scaleSlider.setEnabled(hasMount);
      sliders.zLiftSlider.setEnabled(hasMount);
      sliders.halfArcSlider.setEnabled(hasMount);
      setButtonEnabled(mountOnBtn, hasMount);

      if (mount) {
        const variant = resolveMountVariant(mount);
        for (const [id, btn] of variantButtons) styleSelectableButton(btn, id === variant);
        sliders.offsetSlider.sync(mount.offsetRatio);
        sliders.scaleSlider.sync(mount.scale);
        sliders.zLiftSlider.sync(mount.zLift ?? 0);
        sliders.halfArcSlider.sync(mount.halfArcDeg ?? DEFAULT_TURRET_HALF_ARC_DEG);
        styleSelectableButton(fwdBtn, mount.facing !== "aft");
        styleSelectableButton(aftBtn, mount.facing === "aft");

        const hostLabel = mount.mountOn ?? t("shipyard.mountMainDeck");
        if (mountOnBtn.textBlock) {
          mountOnBtn.textBlock.text = t("shipyard.mountSurface", { host: hostLabel });
        }
        styleSelectableButton(mountOnBtn, Boolean(mount.mountOn), "rgba(44, 118, 178, 0.94)");

        const hasHost = Boolean(mount.mountOn);
        setButtonEnabled(pedAutoBtn, !hasHost);
        setButtonEnabled(pedNoneBtn, !hasHost);
        styleSelectableButton(pedAutoBtn, !hasHost && mount.pedestal !== "none");
        styleSelectableButton(pedNoneBtn, !hasHost && mount.pedestal === "none");
      } else {
        setButtonEnabled(pedAutoBtn, false);
        setButtonEnabled(pedNoneBtn, false);
      }

      cdSlider.sync(state.spec.gunCooldownFactor);
      torpSlider.sync(state.spec.torpedoSalvoMax);
    },
  };
}

export function buildBlueprintTabSection(isSyncing: () => boolean, callbacks: ShipyardGuiCallbacks) {
  const section = new StackPanel("shipyardBlueprintSection");
  section.width = `${SHIPYARD_CONTENT_W}px`;
  section.spacing = 6;
  const { t } = callbacks;

  section.addControl(makeSectionHeader(t("shipyard.blueprintNameLabel")));
  const nameInput = new InputText("bpNameInput", "");
  nameInput.width = `${SHIPYARD_CONTENT_W}px`;
  nameInput.height = "30px";
  nameInput.fontSize = 13;
  nameInput.color = "#eef6ff";
  nameInput.background = "rgba(15, 31, 48, 0.92)";
  nameInput.focusedBackground = "rgba(22, 48, 72, 0.96)";
  nameInput.thickness = 1;
  nameInput.onTextChangedObservable.add((input) => {
    if (!isSyncing()) {
      callbacks.onNameInputChange(input.text);
    }
  });
  section.addControl(nameInput);

  section.addControl(makeSectionHeader(t("shipyard.blueprintActions")));

  const saveBtn = makePillButton("bpSaveBtn", t("shipyard.saveBlueprint"), SHIPYARD_CONTENT_W, 30);
  saveBtn.background = "rgba(31, 138, 108, 0.92)";
  saveBtn.color = "#ffffff";
  saveBtn.onPointerClickObservable.add(() => callbacks.onSaveBlueprint());
  section.addControl(saveBtn);

  const ioRow = makeRow("bpIoRow", SHIPYARD_CONTENT_W, 28, 6);
  const exportBtn = makePillButton("bpExportBtn", t("shipyard.exportJson"), 140, 28);
  const importBtn = makePillButton("bpImportBtn", t("shipyard.importJson"), 140, 28);
  exportBtn.onPointerClickObservable.add(() => callbacks.onExportJson());
  importBtn.onPointerClickObservable.add(() => callbacks.onImportJson());
  ioRow.addControl(exportBtn);
  ioRow.addControl(importBtn);
  section.addControl(ioRow);

  const utilRow = makeRow("bpUtilRow", SHIPYARD_CONTENT_W, 28, 6);
  const copyBtn = makePillButton("bpCopyBtn", t("shipyard.copyJson"), 140, 28);
  const resetBtn = makePillButton("bpResetBtn", t("shipyard.resetCurrent"), 140, 28);
  copyBtn.onPointerClickObservable.add(() => callbacks.onCopyJson());
  resetBtn.onPointerClickObservable.add(() => callbacks.onResetCurrent());
  utilRow.addControl(copyBtn);
  utilRow.addControl(resetBtn);
  section.addControl(utilRow);

  const deleteBtn = makePillButton("bpDeleteBtn", t("shipyard.deleteCustom"), SHIPYARD_CONTENT_W, 28);
  deleteBtn.background = "rgba(148, 44, 44, 0.85)";
  deleteBtn.onPointerClickObservable.add(() => callbacks.onDeleteCustom());
  section.addControl(deleteBtn);

  section.addControl(makeSectionHeader(t("shipyard.blueprintMeta")));
  const metaText = makeLabel("", "#b8d2ea", 12, 118);
  metaText.textWrapping = true;
  metaText.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  section.addControl(metaText);

  return {
    section,
    sync(spec: ShipClassSpec, draftName: string) {
      const isCustom = !isBuiltinShipClass(spec.id);
      if (nameInput.text !== draftName) {
        nameInput.text = draftName;
      }
      setButtonEnabled(deleteBtn, isCustom);
      const metrics = estimateShipMetrics(spec);
      const interference = checkShipDeckInterference(spec);
      metaText.text = [
        `Schema: v${spec.schemaVersion ?? 1} · ID: ${spec.id}`,
        `${t("shipyard.metaType")}: ${isCustom ? t("shipyard.customTag") : t("shipyard.builtinTag")}`,
        `${t("shipyard.metaCounts")}: ${spec.turrets.length} ${t("shipyard.turretUnit")} / ${spec.hull.modules.length} ${t("shipyard.moduleUnit")}`,
        `${t("shipyard.metaSize")}: ${metrics.jsonBytes} bytes`,
        `${t("shipyard.metaCheck")}: ${interference.ok ? "OK" : `${interference.conflicts.length} conflicts`}`,
      ].join("\n");
    },
  };
}
