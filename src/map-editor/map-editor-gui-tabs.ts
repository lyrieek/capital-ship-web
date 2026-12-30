// 海图局 Babylon GUI 四大交互页签构建器（海图 / 地物 / 战区 / 蓝图），均采用持久控件 + 增量 sync 避免拖拽滑块断连。
import { InputText, StackPanel, type Button } from "@babylonjs/gui";
import { WORLD_H, WORLD_W } from "../game/world";
import { isBuiltinMap, resolveZoneSpawn, type MapSpec, type MapTeam, type MapZone } from "../map";
import { hydrateZonesWithTerrainShipyards } from "../map/GameMap";
import {
  addSliderControl,
  makeLabel,
  makePillButton,
  makeRow,
  makeSectionHeader,
  setButtonEnabled,
  styleSelectableButton,
} from "../shipyard/shipyard-gui-widgets";
import { resolveIslandLobes } from "../terrain/coastline";
import type { TerrainPlacement } from "../terrain/layout";
import type { TerrainStyleId } from "../terrain/style-registry";
import type { IslandLobe } from "../terrain/types";
import { findValidCoastAngleForIsland, listHostIslandIds, nextSeedWithSameSkeleton, setIslandSkeletonPoints } from "./map-editor-helpers";
import type { MapEditorGuiCallbacks, MapEditorGuiState } from "./map-editor-gui";

export const MAP_EDITOR_CONTENT_W = 310;

const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;

function resolveEffectiveSeed(placement: TerrainPlacement, index: number, defaultSeed: number): number {
  return placement.seed ?? Math.abs(Math.floor(defaultSeed * 13 + index * 7 + 1));
}

function patchTerrainAt(spec: MapSpec, index: number, patch: Partial<TerrainPlacement>): MapSpec {
  const cur = spec.terrain[index];
  if (!cur) return spec;
  const next = [...spec.terrain];
  next[index] = { ...cur, ...patch };
  return { ...spec, terrain: next };
}

function patchIslandLobeAt(spec: MapSpec, terrainIdx: number, lobeIdx: number, patch: Partial<IslandLobe>): MapSpec {
  const cur = spec.terrain[terrainIdx];
  if (!cur || cur.kind !== "island") return spec;
  const effSeed = resolveEffectiveSeed(cur, terrainIdx, spec.defaultSeed);
  const baseLobes = resolveIslandLobes(effSeed, cur.lobes);
  if (lobeIdx < 0 || lobeIdx >= baseLobes.length) return spec;
  const nextLobes = baseLobes.map((l) => ({ x: l.x, y: l.y, r: l.r, peakHeight: l.peakHeight }));
  nextLobes[lobeIdx] = { ...nextLobes[lobeIdx], ...patch };
  return patchTerrainAt(spec, terrainIdx, { lobes: nextLobes });
}

function patchZoneByTeam(spec: MapSpec, team: MapTeam, updater: (zone: MapZone) => MapZone): MapSpec {
  let changed = false;
  const nextZones = spec.zones.map((z) => {
    if (z.team !== team) return z;
    changed = true;
    return updater(z);
  });
  return changed ? { ...spec, zones: nextZones } : spec;
}

function makeInputBox(name: string, placeholder: string, widthPx: number, heightPx = 28): InputText {
  const input = new InputText(name, "");
  input.width = `${widthPx}px`;
  input.height = `${heightPx}px`;
  input.color = "#eef6ff";
  input.background = "rgba(14, 30, 46, 0.92)";
  input.focusedBackground = "rgba(22, 48, 72, 0.98)";
  input.thickness = 1;
  input.fontSize = 12;
  input.placeholderText = placeholder;
  input.placeholderColor = "#6f93b0";
  return input;
}

/** Tab 1：海图基础设置（风格、种子与快捷新增地物） */
export function buildMapTabSection(initial: MapEditorGuiState, isSyncing: () => boolean, callbacks: MapEditorGuiCallbacks) {
  const { t, onPatchSpec } = callbacks;
  const section = new StackPanel("mapTabSection");
  section.width = `${MAP_EDITOR_CONTENT_W}px`;
  section.spacing = 6;

  section.addControl(makeSectionHeader(t("mapEditor.styleTitle")));
  const styleRow = makeRow("mapStyleRow", MAP_EDITOR_CONTENT_W, 28, 6);
  const styleW = Math.floor((MAP_EDITOR_CONTENT_W - 6) / 2);
  const styleBtns = new Map<TerrainStyleId, Button>();
  const styleDefs: readonly { id: TerrainStyleId; label: string }[] = [
    { id: "tropical", label: t("mapEditor.styleTropical") },
    { id: "boreal-volcanic", label: t("mapEditor.styleBoreal") },
  ];
  for (const s of styleDefs) {
    const btn = makePillButton(`mapStyle_${s.id}`, s.label, styleW, 28);
    btn.onPointerClickObservable.add(() => onPatchSpec((m) => (m.styleId === s.id ? m : { ...m, styleId: s.id }), "full"));
    styleRow.addControl(btn);
    styleBtns.set(s.id, btn);
  }
  section.addControl(styleRow);

  section.addControl(makeSectionHeader(t("mapEditor.seedSection")));
  const seedSlider = addSliderControl(section, {
    name: "mapDefaultSeed",
    label: t("mapEditor.defaultSeed"),
    widthPx: MAP_EDITOR_CONTENT_W,
    min: 1,
    max: 99,
    step: 1,
    initialValue: initial.spec.defaultSeed,
    format: (v) => `#${Math.round(v)}`,
    isSyncing,
    onChange: (v) => onPatchSpec((m) => ({ ...m, defaultSeed: Math.round(v) }), "terrain", "defaultSeed"),
  });

  const randSeedBtn = makePillButton("randomSeedBtn", t("mapEditor.randomSeed"), MAP_EDITOR_CONTENT_W, 26);
  randSeedBtn.onPointerClickObservable.add(() => {
    const nextSeed = 1 + Math.floor(Math.random() * 99);
    onPatchSpec((m) => ({ ...m, defaultSeed: nextSeed }), "terrain");
  });
  section.addControl(randSeedBtn);

  section.addControl(makeSectionHeader(t("mapEditor.quickAddSection")));
  const quickRow = makeRow("quickAddRow", MAP_EDITOR_CONTENT_W, 28, 5);
  const qW = Math.floor((MAP_EDITOR_CONTENT_W - 10) / 3);
  const addIslandBtn = makePillButton("quickAddIsland", t("mapEditor.addIsland"), qW, 28);
  addIslandBtn.onPointerClickObservable.add(() => callbacks.onAddTerrain("island"));
  const addReefBtn = makePillButton("quickAddReef", t("mapEditor.addReef"), qW, 28);
  addReefBtn.onPointerClickObservable.add(() => callbacks.onAddTerrain("reef"));
  const addSyBtn = makePillButton("quickAddShipyard", t("mapEditor.addShipyard"), qW, 28);
  addSyBtn.onPointerClickObservable.add(() => callbacks.onAddTerrain("shipyard"));
  quickRow.addControl(addIslandBtn);
  quickRow.addControl(addReefBtn);
  quickRow.addControl(addSyBtn);
  section.addControl(quickRow);

  const mirrorBtn = makePillButton("mirrorRedToBlueBtn", t("mapEditor.mirrorRedToBlue"), MAP_EDITOR_CONTENT_W, 28);
  mirrorBtn.background = "rgba(44, 86, 134, 0.9)";
  mirrorBtn.color = "#e6f4ff";
  mirrorBtn.onPointerClickObservable.add(() => callbacks.onMirrorRedToBlue());
  section.addControl(mirrorBtn);

  const metaLabel = makeLabel("", "#8cb6d6", 11, 20);
  section.addControl(metaLabel);

  return {
    section,
    sync(state: MapEditorGuiState) {
      for (const [id, btn] of styleBtns) styleSelectableButton(btn, state.spec.styleId === id);
      seedSlider.sync(state.spec.defaultSeed);
      metaLabel.text = `ID: ${state.spec.id} · v${state.spec.schemaVersion}`;
    },
  };
}

/** Tab 2：地物列表与选中地物全参数编辑 */
export function buildTerrainTabSection(initial: MapEditorGuiState, isSyncing: () => boolean, callbacks: MapEditorGuiCallbacks) {
  const { t, onPatchSpec } = callbacks;
  const section = new StackPanel("terrainTabSection");
  section.width = `${MAP_EDITOR_CONTENT_W}px`;
  section.spacing = 5;

  const actionRow = makeRow("terrainActionRow", MAP_EDITOR_CONTENT_W, 26, 4);
  const btnW = Math.floor((MAP_EDITOR_CONTENT_W - 12) / 4);
  const addIslandBtn = makePillButton("tAddIsland", t("mapEditor.addIsland"), btnW, 26);
  addIslandBtn.onPointerClickObservable.add(() => callbacks.onAddTerrain("island"));
  const addReefBtn = makePillButton("tAddReef", t("mapEditor.addReef"), btnW, 26);
  addReefBtn.onPointerClickObservable.add(() => callbacks.onAddTerrain("reef"));
  const addSyBtn = makePillButton("tAddSy", t("mapEditor.addShipyard"), btnW, 26);
  addSyBtn.onPointerClickObservable.add(() => callbacks.onAddTerrain("shipyard"));
  const delBtn = makePillButton("tDelSelected", t("mapEditor.removeSelected"), btnW, 26);
  delBtn.background = "rgba(130, 42, 46, 0.85)";
  delBtn.color = "#ffe0e0";
  delBtn.onPointerClickObservable.add(() => callbacks.onRemoveSelectedTerrain());
  actionRow.addControl(addIslandBtn);
  actionRow.addControl(addReefBtn);
  actionRow.addControl(addSyBtn);
  actionRow.addControl(delBtn);
  section.addControl(actionRow);

  const listHeader = makeSectionHeader(t("mapEditor.terrainList"));
  section.addControl(listHeader);
  const listStack = new StackPanel("terrainListStack");
  listStack.width = `${MAP_EDITOR_CONTENT_W}px`;
  listStack.spacing = 4;
  section.addControl(listStack);

  let activeIdx = initial.selectedTerrainIndex;
  let activeLobeIdx = initial.selectedLobeIndex;
  let lastListSig = "";
  const listButtons: Button[] = [];

  // 选中地物编辑区
  const editBox = new StackPanel("terrainEditBox");
  editBox.width = `${MAP_EDITOR_CONTENT_W}px`;
  editBox.spacing = 5;
  section.addControl(editBox);

  const editHeader = makeSectionHeader(t("mapEditor.selectedProps"));
  const shapeHintLabel = makeLabel("", "#8cb6d6", 11, 18);
  editBox.addControl(editHeader);
  editBox.addControl(shapeHintLabel);

  // 岛屿骨架点型切换（单点 / 双点 / 三点 + 同点型换形态）
  const islandShapeBox = new StackPanel("islandShapeBox");
  islandShapeBox.width = `${MAP_EDITOR_CONTENT_W}px`;
  islandShapeBox.spacing = 4;
  const skeletonRow = makeRow("islandSkeletonRow", MAP_EDITOR_CONTENT_W, 26, 4);
  const skBtnW = Math.floor((MAP_EDITOR_CONTENT_W - 12) / 4);
  const skeletonBtns = new Map<1 | 2 | 3, Button>();
  const skeletonDefs: readonly { points: 1 | 2 | 3; label: string }[] = [
    { points: 1, label: t("mapEditor.island1Pt") },
    { points: 2, label: t("mapEditor.island2Pt") },
    { points: 3, label: t("mapEditor.island3Pt") },
  ];
  const applySkeletonPoints = (points: 1 | 2 | 3) => {
    onPatchSpec((m) => {
      const cur = m.terrain[activeIdx];
      if (!cur || cur.kind !== "island") return m;
      const curSeed = resolveEffectiveSeed(cur, activeIdx, m.defaultSeed);
      return patchTerrainAt(m, activeIdx, { seed: setIslandSkeletonPoints(curSeed, points), lobes: undefined });
    }, "terrain");
  };
  for (const def of skeletonDefs) {
    const btn = makePillButton(`islandSk_${def.points}`, def.label, skBtnW, 26);
    btn.onPointerClickObservable.add(() => applySkeletonPoints(def.points));
    skeletonRow.addControl(btn);
    skeletonBtns.set(def.points, btn);
  }
  const rerollShapeBtn = makePillButton("islandRerollShape", t("mapEditor.rerollShape"), skBtnW, 26);
  rerollShapeBtn.background = "rgba(35, 102, 134, 0.9)";
  rerollShapeBtn.onPointerClickObservable.add(() => {
    onPatchSpec((m) => {
      const cur = m.terrain[activeIdx];
      if (!cur || cur.kind !== "island") return m;
      const curSeed = resolveEffectiveSeed(cur, activeIdx, m.defaultSeed);
      return patchTerrainAt(m, activeIdx, { seed: nextSeedWithSameSkeleton(curSeed), lobes: undefined });
    }, "terrain");
  });
  skeletonRow.addControl(rerollShapeBtn);
  islandShapeBox.addControl(skeletonRow);

  // 控制点选择行（点 1 / 点 2 / 点 3 + 重置为种子生成）
  const lobeSelectRow = makeRow("islandLobeSelectRow", MAP_EDITOR_CONTENT_W, 24, 4);
  const lobeBtnW = Math.floor((MAP_EDITOR_CONTENT_W - 12) / 4);
  const lobeBtns: Button[] = [];
  const selectLobe = (idx: number) => callbacks.onSelectLobe(idx);
  for (let i = 0; i < 3; i++) {
    const btn = makePillButton(`islandLobeBtn_${i}`, t("mapEditor.lobeIndex", { index: i + 1 }), lobeBtnW, 24);
    const idx = i;
    btn.onPointerClickObservable.add(() => selectLobe(idx));
    lobeSelectRow.addControl(btn);
    lobeBtns.push(btn);
  }
  const resetLobesBtn = makePillButton("islandResetLobes", t("mapEditor.resetLobes"), lobeBtnW, 24);
  resetLobesBtn.onPointerClickObservable.add(() => {
    onPatchSpec((m) => patchTerrainAt(m, activeIdx, { lobes: undefined }), "terrain");
  });
  lobeSelectRow.addControl(resetLobesBtn);
  islandShapeBox.addControl(lobeSelectRow);

  const lobeXSlider = addSliderControl(islandShapeBox, {
    name: "islandLobeX",
    label: t("mapEditor.lobeX"),
    widthPx: MAP_EDITOR_CONTENT_W,
    min: -1.4,
    max: 1.4,
    step: 0.02,
    initialValue: 0,
    format: (v) => v.toFixed(2),
    isSyncing,
    onChange: (v) =>
      onPatchSpec(
        (m) => patchIslandLobeAt(m, activeIdx, activeLobeIdx, { x: Math.round(v * 50) / 50 }),
        "terrain",
        `lx_${activeIdx}_${activeLobeIdx}`,
      ),
  });
  const lobeYSlider = addSliderControl(islandShapeBox, {
    name: "islandLobeY",
    label: t("mapEditor.lobeY"),
    widthPx: MAP_EDITOR_CONTENT_W,
    min: -1.4,
    max: 1.4,
    step: 0.02,
    initialValue: 0,
    format: (v) => v.toFixed(2),
    isSyncing,
    onChange: (v) =>
      onPatchSpec(
        (m) => patchIslandLobeAt(m, activeIdx, activeLobeIdx, { y: Math.round(v * 50) / 50 }),
        "terrain",
        `ly_${activeIdx}_${activeLobeIdx}`,
      ),
  });
  const lobeRSlider = addSliderControl(islandShapeBox, {
    name: "islandLobeR",
    label: t("mapEditor.lobeRadius"),
    widthPx: MAP_EDITOR_CONTENT_W,
    min: 0.25,
    max: 1.45,
    step: 0.02,
    initialValue: 0.7,
    format: (v) => v.toFixed(2),
    isSyncing,
    onChange: (v) =>
      onPatchSpec(
        (m) => patchIslandLobeAt(m, activeIdx, activeLobeIdx, { r: Math.round(v * 50) / 50 }),
        "terrain",
        `lr_${activeIdx}_${activeLobeIdx}`,
      ),
  });
  const lobeHSlider = addSliderControl(islandShapeBox, {
    name: "islandLobePeak",
    label: t("mapEditor.lobePeakHeight"),
    widthPx: MAP_EDITOR_CONTENT_W,
    min: 0.3,
    max: 1.8,
    step: 0.05,
    initialValue: 1,
    format: (v) => `×${v.toFixed(2)}`,
    isSyncing,
    onChange: (v) =>
      onPatchSpec(
        (m) => patchIslandLobeAt(m, activeIdx, activeLobeIdx, { peakHeight: Math.round(v * 20) / 20 }),
        "terrain",
        `lh_${activeIdx}_${activeLobeIdx}`,
      ),
  });
  editBox.addControl(islandShapeBox);

  // 自由坐标滑块组
  const freeCoordBox = new StackPanel("freeCoordBox");
  freeCoordBox.width = `${MAP_EDITOR_CONTENT_W}px`;
  freeCoordBox.spacing = 4;
  const uSlider = addSliderControl(freeCoordBox, {
    name: "terrainU",
    label: t("mapEditor.posU"),
    widthPx: MAP_EDITOR_CONTENT_W,
    min: 0.05,
    max: 0.95,
    step: 0.01,
    initialValue: 0.5,
    format: (v) => `${Math.round(v * 100)}%`,
    isSyncing,
    onChange: (v) => onPatchSpec((m) => patchTerrainAt(m, activeIdx, { u: Math.round(v * 100) / 100 }), "terrain", `u_${activeIdx}`),
  });
  const vSlider = addSliderControl(freeCoordBox, {
    name: "terrainV",
    label: t("mapEditor.posV"),
    widthPx: MAP_EDITOR_CONTENT_W,
    min: 0.05,
    max: 0.95,
    step: 0.01,
    initialValue: 0.5,
    format: (v) => `${Math.round(v * 100)}%`,
    isSyncing,
    onChange: (v) => onPatchSpec((m) => patchTerrainAt(m, activeIdx, { v: Math.round(v * 100) / 100 }), "terrain", `v_${activeIdx}`),
  });
  const rotSlider = addSliderControl(freeCoordBox, {
    name: "terrainRot",
    label: t("mapEditor.rotationDeg"),
    widthPx: MAP_EDITOR_CONTENT_W,
    min: -180,
    max: 180,
    step: 5,
    initialValue: 0,
    format: (v) => `${Math.round(v)}°`,
    isSyncing,
    onChange: (v) => onPatchSpec((m) => patchTerrainAt(m, activeIdx, { rotation: Math.round(v) * DEG_TO_RAD }), "terrain", `rot_${activeIdx}`),
  });
  editBox.addControl(freeCoordBox);

  // 贴岸船厂专属区
  const attachBox = new StackPanel("attachBox");
  attachBox.width = `${MAP_EDITOR_CONTENT_W}px`;
  attachBox.spacing = 4;
  const hostBtn = makePillButton("cycleHostBtn", "", MAP_EDITOR_CONTENT_W, 26);
  hostBtn.onPointerClickObservable.add(() => {
    onPatchSpec((m) => {
      const cur = m.terrain[activeIdx];
      if (!cur || cur.kind !== "shipyard") return m;
      const hosts = listHostIslandIds(m.terrain);
      if (hosts.length === 0) return m;
      const curPos = cur.attachTo ? hosts.indexOf(cur.attachTo) : -1;
      const nextHost = hosts[(curPos + 1) % hosts.length];
      const valid = findValidCoastAngleForIsland(m.terrain, activeIdx, nextHost, cur.coastAngleDeg ?? 0, m.defaultSeed);
      return patchTerrainAt(m, activeIdx, {
        attachTo: nextHost,
        coastAngleDeg: valid ?? cur.coastAngleDeg ?? 0,
        u: undefined,
        v: undefined,
        rotation: undefined,
      });
    }, "terrain");
  });
  attachBox.addControl(hostBtn);

  const coastAngleSlider = addSliderControl(attachBox, {
    name: "coastAngle",
    label: t("mapEditor.coastAngle"),
    widthPx: MAP_EDITOR_CONTENT_W,
    min: -180,
    max: 180,
    step: 1,
    initialValue: 0,
    format: (v) => `${Math.round(v)}°`,
    isSyncing,
    onChange: (v) => onPatchSpec((m) => patchTerrainAt(m, activeIdx, { coastAngleDeg: Math.round(v) }), "terrain", `coast_${activeIdx}`),
  });
  editBox.addControl(attachBox);

  // 船厂定位模式切换（贴岸吸附 ↔ 自由坐标）
  const syModeBtn = makePillButton("syToggleModeBtn", "", MAP_EDITOR_CONTENT_W, 26);
  syModeBtn.onPointerClickObservable.add(() => {
    onPatchSpec((m) => {
      const cur = m.terrain[activeIdx];
      if (!cur || cur.kind !== "shipyard") return m;
      if (cur.attachTo === undefined) {
        const hosts = listHostIslandIds(m.terrain);
        const hostId = hosts[0];
        if (!hostId) return m;
        const preferred = cur.team === "blue" ? -160 : 15;
        const valid = findValidCoastAngleForIsland(m.terrain, activeIdx, hostId, preferred, m.defaultSeed);
        return patchTerrainAt(m, activeIdx, {
          attachTo: hostId,
          coastAngleDeg: valid ?? preferred,
          u: undefined,
          v: undefined,
          rotation: undefined,
        });
      }
      return patchTerrainAt(m, activeIdx, {
        attachTo: undefined,
        coastAngleDeg: undefined,
        u: cur.team === "blue" ? 0.78 : 0.22,
        v: 0.5,
        rotation: cur.team === "blue" ? Math.PI : 0,
      });
    }, "terrain");
  });
  editBox.addControl(syModeBtn);

  // 船厂阵营切换
  const teamRow = makeRow("shipyardTeamRow", MAP_EDITOR_CONTENT_W, 26, 6);
  const halfW = Math.floor((MAP_EDITOR_CONTENT_W - 6) / 2);
  const redTeamBtn = makePillButton("syTeamRed", t("mapEditor.teamRedShort"), halfW, 26);
  redTeamBtn.onPointerClickObservable.add(() => onPatchSpec((m) => patchTerrainAt(m, activeIdx, { team: "red" }), "terrain"));
  const blueTeamBtn = makePillButton("syTeamBlue", t("mapEditor.teamBlueShort"), halfW, 26);
  blueTeamBtn.onPointerClickObservable.add(() => onPatchSpec((m) => patchTerrainAt(m, activeIdx, { team: "blue" }), "terrain"));
  teamRow.addControl(redTeamBtn);
  teamRow.addControl(blueTeamBtn);
  editBox.addControl(teamRow);

  // 通用缩放与形状种子
  const scaleSlider = addSliderControl(editBox, {
    name: "terrainScale",
    label: t("mapEditor.scale"),
    widthPx: MAP_EDITOR_CONTENT_W,
    min: 0.6,
    max: 2.5,
    step: 0.05,
    initialValue: 1,
    format: (v) => `×${v.toFixed(2)}`,
    isSyncing,
    onChange: (v) => onPatchSpec((m) => patchTerrainAt(m, activeIdx, { scale: Math.round(v * 100) / 100 }), "terrain", `scale_${activeIdx}`),
  });
  const itemSeedSlider = addSliderControl(editBox, {
    name: "terrainSeed",
    label: t("mapEditor.itemSeed"),
    widthPx: MAP_EDITOR_CONTENT_W,
    min: 0,
    max: 99,
    step: 1,
    initialValue: 0,
    format: (v) => `#${Math.round(v)}`,
    isSyncing,
    onChange: (v) => onPatchSpec((m) => patchTerrainAt(m, activeIdx, { seed: Math.round(v) }), "terrain", `seed_${activeIdx}`),
  });

  const emptyHint = makeLabel(t("mapEditor.selectTerrainHint"), "#8cb6d6", 12, 28);
  section.addControl(emptyHint);

  return {
    section,
    sync(state: MapEditorGuiState) {
      activeIdx = state.selectedTerrainIndex;
      activeLobeIdx = state.selectedLobeIndex;
      listHeader.text = `${t("mapEditor.terrainList")} (${state.spec.terrain.length})`;
      setButtonEnabled(delBtn, activeIdx >= 0 && activeIdx < state.spec.terrain.length);

      const listSig = state.spec.terrain.map((x, i) => `${i}:${x.kind}:${x.id ?? ""}:${x.attachTo ?? ""}`).join("|");
      if (listSig !== lastListSig) {
        lastListSig = listSig;
        listStack.clearControls();
        listButtons.length = 0;
        for (let i = 0; i < state.spec.terrain.length; i++) {
          const item = state.spec.terrain[i];
          const tag = item.kind === "island" ? "🏝" : item.kind === "shipyard" ? "⚓" : "🪨";
          const idText = item.id ?? `${item.kind}_${i}`;
          const btn = makePillButton(`tList_${i}`, `${tag} #${i + 1} ${idText}`, MAP_EDITOR_CONTENT_W, 24);
          btn.onPointerClickObservable.add(() => callbacks.onSelectTerrain(i, true));
          listStack.addControl(btn);
          listButtons.push(btn);
        }
      }
      for (let i = 0; i < listButtons.length; i++) {
        styleSelectableButton(listButtons[i], i === activeIdx);
      }

      const sel = state.spec.terrain[activeIdx];
      editBox.isVisible = Boolean(sel);
      emptyHint.isVisible = !sel;
      if (!sel) return;

      const isAttached = sel.attachTo !== undefined;
      freeCoordBox.isVisible = !isAttached;
      attachBox.isVisible = isAttached;
      syModeBtn.isVisible = sel.kind === "shipyard";
      teamRow.isVisible = sel.kind === "shipyard";
      if (sel.kind === "shipyard" && syModeBtn.textBlock) {
        syModeBtn.textBlock.text = isAttached ? t("mapEditor.switchToFreeShipyard") : t("mapEditor.switchToAttachShipyard");
      }

      const effectiveSeed = resolveEffectiveSeed(sel, activeIdx, state.spec.defaultSeed);
      const isIsland = sel.kind === "island";
      islandShapeBox.isVisible = isIsland;
      if (isIsland) {
        const lobes = resolveIslandLobes(effectiveSeed, sel.lobes);
        const curPoints = Math.min(3, Math.max(1, lobes.length)) as 1 | 2 | 3;
        for (const [pts, btn] of skeletonBtns) {
          styleSelectableButton(btn, pts === curPoints, "rgba(44, 132, 108, 0.94)");
        }
        const safeLobeIdx = Math.min(Math.max(0, activeLobeIdx), lobes.length - 1);
        activeLobeIdx = safeLobeIdx;
        for (let i = 0; i < lobeBtns.length; i++) {
          const exists = i < lobes.length;
          setButtonEnabled(lobeBtns[i], exists);
          styleSelectableButton(lobeBtns[i], exists && i === safeLobeIdx, "rgba(32, 132, 168, 0.95)");
        }
        setButtonEnabled(resetLobesBtn, Boolean(sel.lobes && sel.lobes.length > 0));
        const activeLobe = lobes[safeLobeIdx];
        if (activeLobe) {
          lobeXSlider.sync(activeLobe.x);
          lobeYSlider.sync(activeLobe.y);
          lobeRSlider.sync(activeLobe.r);
          lobeHSlider.sync(activeLobe.peakHeight);
        }
        shapeHintLabel.text = sel.lobes
          ? t("mapEditor.islandCustomLobesHint", { points: lobes.length })
          : t("mapEditor.islandSkeletonHint", { points: lobes.length });
      } else {
        shapeHintLabel.text = t("mapEditor.itemKindHint", { kind: t(`mapEditor.kind.${sel.kind}`) });
      }

      if (isAttached) {
        if (hostBtn.textBlock) {
          hostBtn.textBlock.text = t("mapEditor.attachHost", { host: sel.attachTo });
        }
        coastAngleSlider.sync(sel.coastAngleDeg ?? 0);
      } else {
        uSlider.sync(sel.u ?? 0.5);
        vSlider.sync(sel.v ?? 0.5);
        rotSlider.sync(Math.round((sel.rotation ?? 0) * RAD_TO_DEG));
      }

      if (sel.kind === "shipyard") {
        styleSelectableButton(redTeamBtn, sel.team === "red", "rgba(182, 68, 60, 0.92)");
        styleSelectableButton(blueTeamBtn, sel.team === "blue", "rgba(44, 118, 178, 0.94)");
      }
      scaleSlider.sync(sel.scale ?? 1);
      itemSeedSlider.sync(Math.max(0, Math.min(99, effectiveSeed)));
    },
  };
}

/** Tab 3：红蓝限制区边界与出生点编辑 */
export function buildZonesTabSection(initial: MapEditorGuiState, isSyncing: () => boolean, callbacks: MapEditorGuiCallbacks) {
  const { t, onPatchSpec } = callbacks;
  const section = new StackPanel("zonesTabSection");
  section.width = `${MAP_EDITOR_CONTENT_W}px`;
  section.spacing = 6;

  let activeTeam: MapTeam = "red";
  const teamRow = makeRow("zoneTeamRow", MAP_EDITOR_CONTENT_W, 28, 6);
  const halfW = Math.floor((MAP_EDITOR_CONTENT_W - 6) / 2);
  const redBtn = makePillButton("zoneTabRed", t("mapEditor.teamRed"), halfW, 28);
  const blueBtn = makePillButton("zoneTabBlue", t("mapEditor.teamBlue"), halfW, 28);
  teamRow.addControl(redBtn);
  teamRow.addControl(blueBtn);
  section.addControl(teamRow);

  const boundsHeader = makeSectionHeader(t("mapEditor.zoneBoundsSection"));
  section.addControl(boundsHeader);

  const minXSlider = addSliderControl(section, {
    name: "zoneMinX",
    label: "minX",
    widthPx: MAP_EDITOR_CONTENT_W,
    min: 0,
    max: WORLD_W - 240,
    step: 20,
    initialValue: 0,
    format: (v) => `${Math.round(v)}`,
    isSyncing,
    onChange: (v) =>
      onPatchSpec(
        (m) =>
          patchZoneByTeam(m, activeTeam, (z) => ({
            ...z,
            bounds: { ...z.bounds, minX: Math.min(v, z.bounds.maxX - 240) },
          })),
        "gizmo",
        `zMinX_${activeTeam}`,
      ),
  });
  const maxXSlider = addSliderControl(section, {
    name: "zoneMaxX",
    label: "maxX",
    widthPx: MAP_EDITOR_CONTENT_W,
    min: 240,
    max: WORLD_W,
    step: 20,
    initialValue: WORLD_W,
    format: (v) => `${Math.round(v)}`,
    isSyncing,
    onChange: (v) =>
      onPatchSpec(
        (m) =>
          patchZoneByTeam(m, activeTeam, (z) => ({
            ...z,
            bounds: { ...z.bounds, maxX: Math.max(v, z.bounds.minX + 240) },
          })),
        "gizmo",
        `zMaxX_${activeTeam}`,
      ),
  });
  const minYSlider = addSliderControl(section, {
    name: "zoneMinY",
    label: "minY",
    widthPx: MAP_EDITOR_CONTENT_W,
    min: 0,
    max: WORLD_H - 240,
    step: 20,
    initialValue: 0,
    format: (v) => `${Math.round(v)}`,
    isSyncing,
    onChange: (v) =>
      onPatchSpec(
        (m) =>
          patchZoneByTeam(m, activeTeam, (z) => ({
            ...z,
            bounds: { ...z.bounds, minY: Math.min(v, z.bounds.maxY - 240) },
          })),
        "gizmo",
        `zMinY_${activeTeam}`,
      ),
  });
  const maxYSlider = addSliderControl(section, {
    name: "zoneMaxY",
    label: "maxY",
    widthPx: MAP_EDITOR_CONTENT_W,
    min: 240,
    max: WORLD_H,
    step: 20,
    initialValue: WORLD_H,
    format: (v) => `${Math.round(v)}`,
    isSyncing,
    onChange: (v) =>
      onPatchSpec(
        (m) =>
          patchZoneByTeam(m, activeTeam, (z) => ({
            ...z,
            bounds: { ...z.bounds, maxY: Math.max(v, z.bounds.minY + 240) },
          })),
        "gizmo",
        `zMaxY_${activeTeam}`,
      ),
  });

  section.addControl(makeSectionHeader(t("mapEditor.spawnLabel")));
  const spawnModeBtn = makePillButton("toggleSpawnModeBtn", "", MAP_EDITOR_CONTENT_W, 28);
  spawnModeBtn.onPointerClickObservable.add(() => {
    onPatchSpec((m) => {
      const hydrated = hydrateZonesWithTerrainShipyards(m.zones, m.terrain, m.defaultSeed);
      return patchZoneByTeam(m, activeTeam, (z) => {
        const isShipyardMode = z.spawn.x === 0 && z.spawn.y === 0;
        if (isShipyardMode) {
          const hz = hydrated.find((item) => item.team === activeTeam);
          const fallback = hz ? resolveZoneSpawn(hz) : undefined;
          const cx = fallback ? Math.round(fallback.x) : Math.round((z.bounds.minX + z.bounds.maxX) * 0.5);
          const cy = fallback ? Math.round(fallback.y) : Math.round((z.bounds.minY + z.bounds.maxY) * 0.5);
          return { ...z, spawn: { x: Math.max(10, cx), y: Math.max(10, cy) } };
        }
        return { ...z, spawn: { x: 0, y: 0 } };
      });
    }, "gizmo");
  });
  section.addControl(spawnModeBtn);

  const spawnXSlider = addSliderControl(section, {
    name: "zoneSpawnX",
    label: "spawn.x",
    widthPx: MAP_EDITOR_CONTENT_W,
    min: 20,
    max: WORLD_W - 20,
    step: 20,
    initialValue: 300,
    format: (v) => `${Math.round(v)}`,
    isSyncing,
    onChange: (v) =>
      onPatchSpec((m) => patchZoneByTeam(m, activeTeam, (z) => ({ ...z, spawn: { ...z.spawn, x: v } })), "gizmo", `zSpX_${activeTeam}`),
  });
  const spawnYSlider = addSliderControl(section, {
    name: "zoneSpawnY",
    label: "spawn.y",
    widthPx: MAP_EDITOR_CONTENT_W,
    min: 20,
    max: WORLD_H - 20,
    step: 20,
    initialValue: 300,
    format: (v) => `${Math.round(v)}`,
    isSyncing,
    onChange: (v) =>
      onPatchSpec((m) => patchZoneByTeam(m, activeTeam, (z) => ({ ...z, spawn: { ...z.spawn, y: v } })), "gizmo", `zSpY_${activeTeam}`),
  });

  const resolvedLabel = makeLabel("", "#8cb6d6", 11, 20);
  section.addControl(resolvedLabel);

  let latestState = initial;
  const syncView = (state: MapEditorGuiState) => {
    latestState = state;
    styleSelectableButton(redBtn, activeTeam === "red", "rgba(182, 68, 60, 0.92)");
    styleSelectableButton(blueBtn, activeTeam === "blue", "rgba(44, 118, 178, 0.94)");

    const rawZone = state.spec.zones.find((z) => z.team === activeTeam);
    if (!rawZone) return;
    minXSlider.sync(rawZone.bounds.minX);
    maxXSlider.sync(rawZone.bounds.maxX);
    minYSlider.sync(rawZone.bounds.minY);
    maxYSlider.sync(rawZone.bounds.maxY);

    const followShipyard = rawZone.spawn.x === 0 && rawZone.spawn.y === 0;
    if (spawnModeBtn.textBlock) {
      spawnModeBtn.textBlock.text = followShipyard ? t("mapEditor.spawnModeShipyard") : t("mapEditor.spawnModeCustom");
    }
    styleSelectableButton(spawnModeBtn, followShipyard, "rgba(35, 118, 138, 0.9)");
    spawnXSlider.setEnabled(!followShipyard);
    spawnYSlider.setEnabled(!followShipyard);
    if (!followShipyard) {
      spawnXSlider.sync(rawZone.spawn.x);
      spawnYSlider.sync(rawZone.spawn.y);
    }

    const hydrated = hydrateZonesWithTerrainShipyards(state.spec.zones, state.spec.terrain, state.spec.defaultSeed);
    const hz = hydrated.find((z) => z.team === activeTeam);
    const actual = hz ? resolveZoneSpawn(hz) : undefined;
    resolvedLabel.text = actual
      ? `${t("mapEditor.actualSpawn")}: (${Math.round(actual.x)}, ${Math.round(actual.y)})`
      : t("mapEditor.missingShipyardSpawn");
  };

  redBtn.onPointerClickObservable.add(() => {
    activeTeam = "red";
    syncView(latestState);
  });
  blueBtn.onPointerClickObservable.add(() => {
    activeTeam = "blue";
    syncView(latestState);
  });

  return { section, sync: syncView };
}

/** Tab 4：蓝图名称/简介、保存、试玩、导入导出与删除 */
export function buildBlueprintTabSection(initial: MapEditorGuiState, isSyncing: () => boolean, callbacks: MapEditorGuiCallbacks) {
  const { t } = callbacks;
  const section = new StackPanel("blueprintTabSection");
  section.width = `${MAP_EDITOR_CONTENT_W}px`;
  section.spacing = 6;

  section.addControl(makeSectionHeader(t("mapEditor.blueprintActions")));
  section.addControl(makeLabel(t("mapEditor.nameInputLabel"), "#9dc4e2", 11, 18));
  const nameInput = makeInputBox("mapNameInput", t("mapEditor.mapName"), MAP_EDITOR_CONTENT_W, 28);
  nameInput.text = initial.draftName;
  nameInput.onTextChangedObservable.add((inp) => {
    if (!isSyncing()) callbacks.onNameInputChange(inp.text);
  });
  section.addControl(nameInput);

  section.addControl(makeLabel(t("mapEditor.descInputLabel"), "#9dc4e2", 11, 18));
  const descInput = makeInputBox("mapDescInput", t("mapEditor.mapDesc"), MAP_EDITOR_CONTENT_W, 28);
  descInput.text = initial.draftDescription;
  descInput.onTextChangedObservable.add((inp) => {
    if (!isSyncing()) callbacks.onDescriptionInputChange(inp.text);
  });
  section.addControl(descInput);

  const saveBtn = makePillButton("saveMapBtn", t("mapEditor.saveMap"), MAP_EDITOR_CONTENT_W, 30);
  saveBtn.background = "rgba(38, 122, 182, 0.94)";
  saveBtn.color = "#ffffff";
  saveBtn.onPointerClickObservable.add(() => callbacks.onSaveMap());
  section.addControl(saveBtn);

  const playBtn = makePillButton("playtestBtn", t("mapEditor.playtest"), MAP_EDITOR_CONTENT_W, 30);
  playBtn.background = "rgba(35, 132, 92, 0.92)";
  playBtn.color = "#ffffff";
  playBtn.onPointerClickObservable.add(() => callbacks.onPlaytest());
  section.addControl(playBtn);

  const ioRow = makeRow("mapIoRow", MAP_EDITOR_CONTENT_W, 28, 6);
  const halfW = Math.floor((MAP_EDITOR_CONTENT_W - 6) / 2);
  const exportBtn = makePillButton("exportMapBtn", t("mapEditor.exportJson"), halfW, 28);
  exportBtn.onPointerClickObservable.add(() => callbacks.onExportJson());
  const importBtn = makePillButton("importMapBtn", t("mapEditor.importJson"), halfW, 28);
  importBtn.onPointerClickObservable.add(() => callbacks.onImportJson());
  ioRow.addControl(exportBtn);
  ioRow.addControl(importBtn);
  section.addControl(ioRow);

  const utilRow = makeRow("mapUtilRow", MAP_EDITOR_CONTENT_W, 28, 6);
  const copyJsonBtn = makePillButton("copyMapJsonBtn", t("mapEditor.copyJson"), halfW, 28);
  copyJsonBtn.onPointerClickObservable.add(() => callbacks.onCopyJson());
  const resetBtn = makePillButton("resetMapBtn", t("mapEditor.resetCurrent"), halfW, 28);
  resetBtn.onPointerClickObservable.add(() => callbacks.onResetCurrent());
  utilRow.addControl(copyJsonBtn);
  utilRow.addControl(resetBtn);
  section.addControl(utilRow);

  const delBtn = makePillButton("deleteCustomMapBtn", t("mapEditor.deleteCustom"), MAP_EDITOR_CONTENT_W, 28);
  delBtn.background = "rgba(130, 42, 46, 0.85)";
  delBtn.color = "#ffe0e0";
  delBtn.onPointerClickObservable.add(() => callbacks.onDeleteCustom());
  section.addControl(delBtn);

  return {
    section,
    sync(state: MapEditorGuiState) {
      if (nameInput.text !== state.draftName) nameInput.text = state.draftName;
      if (descInput.text !== state.draftDescription) descInput.text = state.draftDescription;
      setButtonEnabled(resetBtn, state.isDirty);
      setButtonEnabled(delBtn, !isBuiltinMap(state.spec.id));
    },
  };
}
