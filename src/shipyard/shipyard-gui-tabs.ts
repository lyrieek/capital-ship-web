// 海军造船局 Babylon GUI 三大页签构建器（舰体 / 主炮 / 蓝图），均采用纯 Babylon GUI 控件（含原生 InputText 蓝图改名框）。
import { Control, InputText, StackPanel, type Button } from "@babylonjs/gui";
import { DEFAULT_SHIP_STERN, DEFAULT_STERN_WIDTH_RATIO } from "../ship/hull-spec";
import {
  DEFAULT_TURRET_HALF_ARC_DEG,
  isBuiltinShipClass,
  resolveMountVariant,
  type ShipActionType,
  type ShipClassSpec,
  type ShipTurretSpec,
  type ShipTurretVariant,
} from "../ship/ship-class";
import { TURRET_SPECS, getTurretSpec } from "../weapons/turret-3d";
import { estimateShipMetrics } from "./blueprint-store";
import type { ShipyardDerivedAnalysis, ShipyardGuiCallbacks, ShipyardGuiState } from "./shipyard-gui";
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

const STANDARD_RANGING_CURVE: readonly number[] = [1.3, 0.82, 0.68];
const ACTION_TYPES: readonly { id: ShipActionType; label: string }[] = [
  { id: "torpedoBoat", label: "PT" },
  { id: "frigate", label: "DE" },
  { id: "destroyer", label: "DD" },
  { id: "heavyCruiser", label: "CA" },
];
const HULL_CODES = ["PT", "DE", "DD", "CL", "CA", "BB", "CS"] as const;

function resolveEffectiveActionType(spec: ShipClassSpec): ShipActionType {
  if (spec.actionType) return spec.actionType;
  return spec.id === "frigate" ? "frigate" : "torpedoBoat";
}

function buildHullDimensionSliders(section: StackPanel, initial: ShipyardGuiState, isSyncing: () => boolean, callbacks: ShipyardGuiCallbacks) {
  const { t, onPatchSpec } = callbacks;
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
    onChange: (v) => onPatchSpec((s) => ({ ...s, len: v }), "full", "len"),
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
    onChange: (v) => onPatchSpec((s) => ({ ...s, wid: v }), "full", "wid"),
  });
  const bowSlider = addSliderControl(section, {
    name: "hullBow",
    label: t("shipyard.bowLength"),
    widthPx: SHIPYARD_CONTENT_W,
    min: 14,
    max: 96,
    step: 2,
    initialValue: initial.spec.hull.bowLength,
    format: (v) => `${Math.round(v)}`,
    isSyncing,
    onChange: (v) => onPatchSpec((s) => ({ ...s, hull: { ...s.hull, bowLength: v } }), "full", "bowLength"),
  });
  const sternSlider = addSliderControl(section, {
    name: "hullStern",
    label: t("shipyard.sternLength"),
    widthPx: SHIPYARD_CONTENT_W,
    min: 10,
    max: 76,
    step: 2,
    initialValue: initial.spec.hull.sternLength ?? DEFAULT_SHIP_STERN,
    format: (v) => `${Math.round(v)}`,
    isSyncing,
    onChange: (v) => onPatchSpec((s) => ({ ...s, hull: { ...s.hull, sternLength: v } }), "full", "sternLength"),
  });
  const sternWidSlider = addSliderControl(section, {
    name: "hullSternWid",
    label: t("shipyard.sternWidthRatio"),
    widthPx: SHIPYARD_CONTENT_W,
    min: 0.35,
    max: 0.95,
    step: 0.02,
    initialValue: initial.spec.hull.sternWidthRatio ?? DEFAULT_STERN_WIDTH_RATIO,
    format: (v) => `${Math.round(v * 100)}%`,
    isSyncing,
    onChange: (v) => onPatchSpec((s) => ({ ...s, hull: { ...s.hull, sternWidthRatio: Math.round(v * 100) / 100 } }), "full", "sternWidthRatio"),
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
    onChange: (v) => onPatchSpec((s) => ({ ...s, hull: { ...s.hull, freeboard: v } }), "full", "freeboard"),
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
    onChange: (v) => onPatchSpec((s) => ({ ...s, hull: { ...s.hull, draft: v } }), "full", "draft"),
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
      onPatchSpec(
        (s) => ({
          ...s,
          hull: {
            ...s.hull,
            forecastle: v <= 0.05 ? undefined : { startXRatio: s.hull.forecastle?.startXRatio ?? 0.13, height: v },
          },
        }),
        "full",
        "forecastle",
      ),
  });
  return { lenSlider, widSlider, bowSlider, sternSlider, sternWidSlider, freeboardSlider, draftSlider, fcSlider };
}

export function buildHullTabSection(initial: ShipyardGuiState, isSyncing: () => boolean, callbacks: ShipyardGuiCallbacks) {
  const section = new StackPanel("shipyardHullSection");
  section.width = `${SHIPYARD_CONTENT_W}px`;
  section.spacing = 5;

  const { t, onPatchSpec } = callbacks;
  section.addControl(makeSectionHeader(t("shipyard.hullDimensions")));
  const dims = buildHullDimensionSliders(section, initial, isSyncing, callbacks);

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
    onChange: (v) => onPatchSpec((s) => ({ ...s, maxHp: v }), "none", "maxHp"),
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
    onChange: (v) => onPatchSpec((s) => ({ ...s, cruiseFactor: v }), "none", "cruiseFactor"),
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
    onChange: (v) => onPatchSpec((s) => ({ ...s, cost: v }), "none", "cost"),
  });

  const syncCostBtn = makePillButton("syncRecommendedCostBtn", t("shipyard.syncRecommendedCost"), SHIPYARD_CONTENT_W, 28);
  syncCostBtn.onPointerClickObservable.add(() => {
    onPatchSpec((s) => ({ ...s, cost: estimateShipMetrics(s, false).recommendedBudget }), "none");
  });
  section.addControl(syncCostBtn);

  section.addControl(makeSectionHeader(t("shipyard.tacticsSection")));
  const actionRow = makeRow("hullActionTypeRow", SHIPYARD_CONTENT_W, 26, 6);
  const actionButtons = new Map<ShipActionType, Button>();
  for (const item of ACTION_TYPES) {
    const btn = makePillButton(`actionType_${item.id}`, item.label, 67, 26);
    btn.onPointerClickObservable.add(() => onPatchSpec((s) => ({ ...s, actionType: item.id }), "none"));
    actionRow.addControl(btn);
    actionButtons.set(item.id, btn);
  }
  section.addControl(actionRow);

  const rangingBtn = makePillButton("hullRangingBtn", t("shipyard.rangingOff"), SHIPYARD_CONTENT_W, 26);
  rangingBtn.onPointerClickObservable.add(() => {
    onPatchSpec(
      (s) => ({
        ...s,
        rangingScatterMultipliers: s.rangingScatterMultipliers?.length ? undefined : [...STANDARD_RANGING_CURVE],
      }),
      "none",
    );
  });
  section.addControl(rangingBtn);

  return {
    section,
    sync(spec: ShipClassSpec) {
      dims.lenSlider.sync(spec.len);
      dims.widSlider.sync(spec.wid);
      dims.bowSlider.sync(spec.hull.bowLength);
      dims.sternSlider.sync(spec.hull.sternLength ?? DEFAULT_SHIP_STERN);
      dims.sternWidSlider.sync(spec.hull.sternWidthRatio ?? DEFAULT_STERN_WIDTH_RATIO);
      dims.freeboardSlider.sync(spec.hull.freeboard);
      dims.draftSlider.sync(spec.hull.draft);
      dims.fcSlider.sync(spec.hull.forecastle?.height ?? 0);
      hpSlider.sync(spec.maxHp);
      cruiseSlider.sync(spec.cruiseFactor);
      costSlider.sync(spec.cost ?? 10);

      const act = resolveEffectiveActionType(spec);
      for (const [id, btn] of actionButtons) styleSelectableButton(btn, id === act);

      const hasRanging = Boolean(spec.rangingScatterMultipliers?.length);
      styleSelectableButton(rangingBtn, hasRanging, "rgba(31, 138, 108, 0.92)");
      if (rangingBtn.textBlock) {
        rangingBtn.textBlock.text = hasRanging ? t("shipyard.rangingOn") : t("shipyard.rangingOff");
      }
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
  patchSelectedTurret: (fn: (m: ShipTurretSpec) => ShipTurretSpec, mode?: "none" | "gizmo" | "turrets" | "full", patchKey?: string) => void,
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
    onChange: (v) => patchSelectedTurret((m) => ({ ...m, offsetRatio: Math.round(v * 1000) / 1000 }), "full", "turretOffset"),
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
    onChange: (v) => patchSelectedTurret((m) => ({ ...m, scale: Math.round(v * 100) / 100 }), "full", "turretScale"),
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
      patchSelectedTurret(
        (m) => {
          const rounded = Math.round(v * 10) / 10;
          return {
            ...m,
            zLift: rounded > 0 ? rounded : undefined,
            pedestal: rounded > 0 && !m.mountOn ? (m.pedestal ?? "auto") : m.pedestal,
          };
        },
        "full",
        "turretZLift",
      ),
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
    onChange: (v) => patchSelectedTurret((m) => ({ ...m, halfArcDeg: Math.round(v) }), "gizmo", "turretHalfArc"),
  });
  const turnRateSlider: SliderControlHandle = addSliderControl(section, {
    name: "turretTurnRate",
    label: t("shipyard.turnRateScale"),
    widthPx: SHIPYARD_CONTENT_W,
    min: 0.4,
    max: 2.0,
    step: 0.05,
    initialValue: firstTurret?.turnRateScale ?? 1,
    format: (v) => `×${v.toFixed(2)}`,
    isSyncing,
    onChange: (v) => patchSelectedTurret((m) => ({ ...m, turnRateScale: Math.round(v * 100) / 100 }), "none", "turretTurnRate"),
  });
  return { offsetSlider, scaleSlider, zLiftSlider, halfArcSlider, turnRateSlider };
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

function rebuildTurretSlotButtons(slotListContainer: StackPanel, count: number, onSelectTurret: (index: number) => void): Button[] {
  while (slotListContainer.children.length > 0) {
    const child = slotListContainer.children.at(-1)!;
    slotListContainer.removeControl(child);
    child.dispose();
  }
  const buttons: Button[] = [];
  for (let i = 0; i < count; i += 4) {
    const slice = Math.min(4, count - i);
    const row = makeRow(`slotRow_${i}`, SHIPYARD_CONTENT_W, 26, 6);
    const btnW = Math.floor((SHIPYARD_CONTENT_W - 6 * (slice - 1)) / slice);
    for (let j = 0; j < slice; j++) {
      const idx = i + j;
      const btn = makePillButton(`slotBtn_${idx}`, `#${idx + 1}`, btnW, 26);
      btn.onPointerClickObservable.add(() => onSelectTurret(idx));
      row.addControl(btn);
      buttons.push(btn);
    }
    slotListContainer.addControl(row);
  }
  return buttons;
}

function styleTurretSlotButtons(slotButtons: readonly Button[], spec: ShipClassSpec, selectedIdx: number, derived: ShipyardDerivedAnalysis): void {
  const conflictIndices = new Set<number>();
  for (const c of derived.interference.conflicts) {
    conflictIndices.add(c.turretIndex);
    if (c.otherIndex !== undefined) conflictIndices.add(c.otherIndex);
  }

  for (let i = 0; i < slotButtons.length; i++) {
    const btn = slotButtons[i];
    const mount = spec.turrets[i];
    const arrow = mount?.facing === "aft" ? "↓" : "↑";
    const hasConflict = conflictIndices.has(i);
    const arc = derived.arcs[i];
    const isClipped = Boolean(arc && arc.configuredHalfArcDeg - arc.effectiveHalfArcDeg > 0.5);
    if (btn.textBlock) btn.textBlock.text = `#${i + 1}${arrow}`;

    const isSelected = i === selectedIdx;
    if (hasConflict) {
      styleSelectableButton(btn, isSelected, "rgba(196, 52, 52, 0.94)");
      if (!isSelected) btn.background = "rgba(128, 34, 34, 0.72)";
      btn.color = "#ffdede";
    } else if (isClipped) {
      styleSelectableButton(btn, isSelected, "rgba(176, 114, 24, 0.94)");
      if (!isSelected) btn.color = "#fde68a";
    } else {
      styleSelectableButton(btn, isSelected);
    }
  }
}

function buildFirepowerSliders(section: StackPanel, initial: ShipyardGuiState, isSyncing: () => boolean, callbacks: ShipyardGuiCallbacks) {
  const { t, onPatchSpec } = callbacks;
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
    onChange: (v) => onPatchSpec((s) => ({ ...s, gunCooldownFactor: Math.round(v * 10) / 10 }), "none", "gunCd"),
  });
  const torpMinSlider = addSliderControl(section, {
    name: "torpSalvoMin",
    label: t("shipyard.torpedoSalvoMin"),
    widthPx: SHIPYARD_CONTENT_W,
    min: 0,
    max: 8,
    step: 1,
    initialValue: initial.spec.torpedoSalvoMin,
    format: (v) => (v === 0 ? t("shipyard.off") : `${Math.round(v)}`),
    isSyncing,
    onChange: (v) => {
      const minVal = Math.round(v);
      onPatchSpec((s) => ({ ...s, torpedoSalvoMin: minVal, torpedoSalvoMax: Math.max(s.torpedoSalvoMax, minVal) }), "none", "torpMin");
    },
  });
  const torpMaxSlider = addSliderControl(section, {
    name: "torpSalvoMax",
    label: t("shipyard.torpedoSalvoMax"),
    widthPx: SHIPYARD_CONTENT_W,
    min: 0,
    max: 8,
    step: 1,
    initialValue: initial.spec.torpedoSalvoMax,
    format: (v) => (v === 0 ? t("shipyard.off") : `${Math.round(v)}`),
    isSyncing,
    onChange: (v) => {
      const maxVal = Math.round(v);
      onPatchSpec((s) => ({ ...s, torpedoSalvoMin: Math.min(s.torpedoSalvoMin, maxVal), torpedoSalvoMax: maxVal }), "none", "torpMax");
    },
  });
  return { cdSlider, torpMinSlider, torpMaxSlider };
}

export function buildTurretTabSection(initial: ShipyardGuiState, isSyncing: () => boolean, callbacks: ShipyardGuiCallbacks) {
  const section = new StackPanel("shipyardTurretSection");
  section.width = `${SHIPYARD_CONTENT_W}px`;
  section.spacing = 5;

  const { t, onPatchSpec } = callbacks;
  let currentSelectedIdx = initial.selectedTurretIndex;
  let currentSpec = initial.spec;

  const patchSelectedTurret = (
    patch: (mount: ShipTurretSpec) => ShipTurretSpec,
    mode: "none" | "gizmo" | "turrets" | "full" = "full",
    patchKey?: string,
  ) => {
    onPatchSpec(
      (s) => {
        if (currentSelectedIdx < 0 || currentSelectedIdx >= s.turrets.length) return s;
        const nextTurrets = [...s.turrets];
        nextTurrets[currentSelectedIdx] = patch(nextTurrets[currentSelectedIdx]);
        return { ...s, turrets: nextTurrets };
      },
      mode,
      patchKey,
    );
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
  const variantButtons = buildTurretVariantButtons(section, t, (variant) => patchSelectedTurret((m) => ({ ...m, variant }), "turrets"));
  const variantStatsLabel = makeLabel("", "#9ad8ff", 11, 18);
  section.addControl(variantStatsLabel);

  section.addControl(makeSectionHeader(t("shipyard.turretPlacement")));
  const sliders = buildTurretSliders(section, initial.spec.turrets[0], isSyncing, t, patchSelectedTurret);

  const facingRow = makeRow("turretFacingRow", SHIPYARD_CONTENT_W, 26, 6);
  const fwdBtn = makePillButton("turretFacingFwd", t("shipyard.facingForward"), 140, 26);
  const aftBtn = makePillButton("turretFacingAft", t("shipyard.facingAft"), 140, 26);
  fwdBtn.onPointerClickObservable.add(() => patchSelectedTurret((m) => ({ ...m, facing: "forward" }), "turrets"));
  aftBtn.onPointerClickObservable.add(() => patchSelectedTurret((m) => ({ ...m, facing: "aft" }), "turrets"));
  facingRow.addControl(fwdBtn);
  facingRow.addControl(aftBtn);
  section.addControl(facingRow);

  const mountOnBtn = makePillButton("turretMountOnBtn", t("shipyard.mountSurface", { host: t("shipyard.mountMainDeck") }), SHIPYARD_CONTENT_W, 26);
  mountOnBtn.onPointerClickObservable.add(() => {
    patchSelectedTurret((m) => {
      const choices = listMountableModuleIds(currentSpec, m.mountOn);
      const curIdx = choices.indexOf(m.mountOn);
      return { ...m, mountOn: choices[(curIdx + 1) % choices.length] };
    }, "full");
  });
  section.addControl(mountOnBtn);

  const pedRow = makeRow("turretPedestalRow", SHIPYARD_CONTENT_W, 26, 6);
  const pedAutoBtn = makePillButton("turretPedAuto", t("shipyard.pedestalAuto"), 140, 26);
  const pedNoneBtn = makePillButton("turretPedNone", t("shipyard.pedestalNone"), 140, 26);
  pedAutoBtn.onPointerClickObservable.add(() => patchSelectedTurret((m) => ({ ...m, pedestal: "auto" }), "full"));
  pedNoneBtn.onPointerClickObservable.add(() => patchSelectedTurret((m) => ({ ...m, pedestal: "none" }), "full"));
  pedRow.addControl(pedAutoBtn);
  pedRow.addControl(pedNoneBtn);
  section.addControl(pedRow);

  const firepower = buildFirepowerSliders(section, initial, isSyncing, callbacks);

  let slotCountRendered = -1;
  let slotButtons: Button[] = [];

  return {
    section,
    sync(state: ShipyardGuiState, derived: ShipyardDerivedAnalysis) {
      currentSelectedIdx = state.selectedTurretIndex;
      currentSpec = state.spec;
      const count = state.spec.turrets.length;
      if (count !== slotCountRendered) {
        slotCountRendered = count;
        slotButtons = rebuildTurretSlotButtons(slotListContainer, count, callbacks.onSelectTurret);
      }
      styleTurretSlotButtons(slotButtons, state.spec, currentSelectedIdx, derived);

      const mount = state.spec.turrets[currentSelectedIdx];
      const hasMount = Boolean(mount);
      setButtonEnabled(addTurretBtn, count < 8);
      setButtonEnabled(removeTurretBtn, count > 1 && hasMount);
      sliders.offsetSlider.setEnabled(hasMount);
      sliders.scaleSlider.setEnabled(hasMount);
      sliders.zLiftSlider.setEnabled(hasMount);
      sliders.halfArcSlider.setEnabled(hasMount);
      sliders.turnRateSlider.setEnabled(hasMount);
      setButtonEnabled(mountOnBtn, hasMount);
      setButtonEnabled(fwdBtn, hasMount);
      setButtonEnabled(aftBtn, hasMount);
      for (const btn of variantButtons.values()) setButtonEnabled(btn, hasMount);

      if (mount) {
        const variant = resolveMountVariant(mount);
        const tSpec = getTurretSpec(variant);
        for (const [id, btn] of variantButtons) styleSelectableButton(btn, id === variant);
        variantStatsLabel.text = t("shipyard.variantStats", {
          barrels: tSpec.barrels,
          damage: tSpec.damage,
          range: tSpec.range,
          cdMin: tSpec.cooldownMin,
          cdMax: tSpec.cooldownMax,
        });
        sliders.offsetSlider.sync(mount.offsetRatio);
        sliders.scaleSlider.sync(mount.scale);
        sliders.zLiftSlider.sync(mount.zLift ?? 0);
        sliders.halfArcSlider.sync(mount.halfArcDeg ?? DEFAULT_TURRET_HALF_ARC_DEG);
        sliders.turnRateSlider.sync(mount.turnRateScale ?? 1);
        styleSelectableButton(fwdBtn, mount.facing !== "aft");
        styleSelectableButton(aftBtn, mount.facing === "aft");

        const hostLabel = mount.mountOn ?? t("shipyard.mountMainDeck");
        if (mountOnBtn.textBlock) mountOnBtn.textBlock.text = t("shipyard.mountSurface", { host: hostLabel });
        styleSelectableButton(mountOnBtn, Boolean(mount.mountOn), "rgba(44, 118, 178, 0.94)");

        const hasHost = Boolean(mount.mountOn);
        setButtonEnabled(pedAutoBtn, !hasHost);
        setButtonEnabled(pedNoneBtn, !hasHost);
        styleSelectableButton(pedAutoBtn, !hasHost && mount.pedestal !== "none");
        styleSelectableButton(pedNoneBtn, !hasHost && mount.pedestal === "none");
      } else {
        variantStatsLabel.text = "";
        for (const btn of variantButtons.values()) styleSelectableButton(btn, false);
        styleSelectableButton(fwdBtn, false);
        styleSelectableButton(aftBtn, false);
        styleSelectableButton(mountOnBtn, false);
        setButtonEnabled(pedAutoBtn, false);
        setButtonEnabled(pedNoneBtn, false);
      }

      firepower.cdSlider.sync(state.spec.gunCooldownFactor);
      firepower.torpMinSlider.sync(state.spec.torpedoSalvoMin);
      firepower.torpMaxSlider.sync(state.spec.torpedoSalvoMax);
    },
  };
}

export function buildBlueprintTabSection(isSyncing: () => boolean, callbacks: ShipyardGuiCallbacks) {
  const section = new StackPanel("shipyardBlueprintSection");
  section.width = `${SHIPYARD_CONTENT_W}px`;
  section.spacing = 6;
  const { t, onPatchSpec } = callbacks;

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

  section.addControl(makeSectionHeader(t("shipyard.hullCodeLabel")));
  const codeRow = makeRow("bpCodeRow", SHIPYARD_CONTENT_W, 26, 4);
  const codeButtons = new Map<string, Button>();
  for (const code of HULL_CODES) {
    const btn = makePillButton(`bpCode_${code}`, code, 37, 26);
    btn.onPointerClickObservable.add(() => onPatchSpec((s) => ({ ...s, code }), "none"));
    codeRow.addControl(btn);
    codeButtons.set(code, btn);
  }
  section.addControl(codeRow);

  section.addControl(makeSectionHeader(t("shipyard.blueprintActions")));

  const saveBtn = makePillButton("bpSaveBtn", t("shipyard.saveBlueprint"), SHIPYARD_CONTENT_W, 30);
  saveBtn.background = "rgba(31, 138, 108, 0.92)";
  saveBtn.color = "#ffffff";
  saveBtn.onPointerClickObservable.add(() => callbacks.onSaveBlueprint());
  section.addControl(saveBtn);

  const trialBtn = makePillButton("bpSeaTrialBtn", t("shipyard.seaTrial"), SHIPYARD_CONTENT_W, 28);
  trialBtn.background = "rgba(44, 118, 178, 0.9)";
  trialBtn.color = "#ffffff";
  trialBtn.onPointerClickObservable.add(() => callbacks.onSeaTrial());
  section.addControl(trialBtn);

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
    sync(state: ShipyardGuiState, derived: ShipyardDerivedAnalysis) {
      const { spec, draftName } = state;
      const isCustom = !isBuiltinShipClass(spec.id);
      if (nameInput.text !== draftName) nameInput.text = draftName;
      for (const [code, btn] of codeButtons) styleSelectableButton(btn, spec.code === code);
      setButtonEnabled(deleteBtn, isCustom);
      saveBtn.thickness = state.isDirty ? 2 : 1;

      if (!section.isVisible) return;
      const metrics = estimateShipMetrics(spec, true);
      const { interference } = derived;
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
