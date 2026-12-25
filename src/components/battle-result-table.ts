import { Control, Grid, Image as GuiImage, Rectangle, ScrollViewer, StackPanel, TextBlock } from "@babylonjs/gui";
import type { DeathInfo, ShipBattleRecord } from "../game/BattleRecord";
import { computeScoreBreakdown, rankScores, type ScoreBreakdown, type ScoreResult } from "../game/Score";
import { MAP_TEAM_COLORS } from "../map/types";
import { getShipClassCode } from "../ship/ship-class";
import { getShipSideSvgUrl } from "./ship-side-svg";

export const RESULT_FONT_FAMILY = "system-ui, -apple-system, 'Segoe UI', sans-serif";
export const HEADER_ROW_HEIGHT = 36;
export const ROW_HEIGHT = 34;
export const ROW_GAP = 2;
export const TABLE_PADDING = 10;
const MAX_VISIBLE_ROWS = 11;
const MAX_TABLE_BODY_HEIGHT = MAX_VISIBLE_ROWS * ROW_HEIGHT + (MAX_VISIBLE_ROWS - 1) * ROW_GAP;

// 阵营 / 舰影 / 舰船 / 存活时间 / 杀敌数 / 伤害 / 积分 / 死亡原因
const SILHOUETTE_COL_WIDTH = 138;
const SILHOUETTE_CODE_WIDTH = 28;
const SILHOUETTE_WIDTH = 90;
const SILHOUETTE_HEIGHT = 18;

interface TableColumn {
  readonly key: string;
  readonly sortIndex: number | null;
  readonly width: number;
  readonly isPixel: boolean;
  readonly align: TextAlign;
  readonly headerKey: string | null;
}

const COLUMNS: readonly TableColumn[] = [
  { key: "team", sortIndex: 0, width: 0.82, isPixel: false, align: "center", headerKey: "battleRecord.team" },
  { key: "silhouette", sortIndex: null, width: SILHOUETTE_COL_WIDTH, isPixel: true, align: "center", headerKey: null },
  { key: "ship", sortIndex: 1, width: 1.55, isPixel: false, align: "left", headerKey: "battleRecord.ship" },
  { key: "survival", sortIndex: 2, width: 0.9, isPixel: false, align: "center", headerKey: "battleRecord.survival" },
  { key: "kills", sortIndex: 3, width: 0.72, isPixel: false, align: "center", headerKey: "battleRecord.kills" },
  { key: "damage", sortIndex: 4, width: 0.92, isPixel: false, align: "center", headerKey: "battleRecord.damage" },
  { key: "score", sortIndex: 5, width: 1.05, isPixel: false, align: "center", headerKey: "battleRecord.score" },
  { key: "deathReason", sortIndex: 6, width: 3.04, isPixel: false, align: "left", headerKey: "battleRecord.deathReason" },
];

const HEADER_FONT_SIZE = 14;
const TABLE_FONT_SIZE = 15;
const SHIP_FONT_SIZE = 16;

// 死因句子需要把「舰名」单独染成阵营色，用占位符切开模板
const SHIP_TOKEN = "\uE000";
const DEATH_TEXT_COLOR = "rgba(218,236,250,0.82)";
const DEATH_FONT_SIZE = 14;

export type TextAlign = "left" | "center" | "right";
export type Translate = (key: string, options?: Record<string, unknown>) => string;
export type SortState = { kind: "default" } | { kind: "asc"; column: number } | { kind: "desc"; column: number };

export interface ScoreHoverData {
  shipName: string;
  score: ScoreResult;
  breakdown: ScoreBreakdown;
}

export interface ScoreHoverHandlers {
  onEnter: (data: ScoreHoverData) => void;
  onMove: (x: number, y: number) => void;
  onLeave: () => void;
}

interface RowWithScore {
  row: ShipBattleRecord;
  score: ScoreResult;
  breakdown: ScoreBreakdown;
}

interface DeathSegment {
  text: string;
  color: string;
  fontWeight: string;
}

export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

export function toggleSort(sort: SortState, column: number): SortState {
  if (sort.kind === "asc" && sort.column === column) return { kind: "desc", column };
  if (sort.kind === "desc" && sort.column === column) return { kind: "default" };
  return { kind: "asc", column };
}

function shipLabel(name: string, nameKey: string | undefined, t: Translate): string {
  if (!nameKey) return name;
  const label = t(nameKey);
  return label && label !== nameKey ? label : name;
}

function sortIndicator(sort: SortState, column: number): string {
  if (sort.kind === "default") return column === 5 ? "▼" : "";
  return sort.column === column ? (sort.kind === "asc" ? "▲" : "▼") : "";
}

function compareByColumn(a: RowWithScore, b: RowWithScore, column: number): number {
  switch (column) {
    case 0: {
      return a.row.team.localeCompare(b.row.team);
    }
    case 1: {
      return a.row.name.localeCompare(b.row.name);
    }
    case 2: {
      return a.row.survivalTime - b.row.survivalTime;
    }
    case 3: {
      return a.row.kills - b.row.kills;
    }
    case 4: {
      return a.row.damageDealt - b.row.damageDealt;
    }
    case 5: {
      return a.score.score - b.score.score;
    }
    case 6: {
      return (b.row.alive ? 1 : 0) - (a.row.alive ? 1 : 0) || (a.row.death?.killerName ?? "").localeCompare(b.row.death?.killerName ?? "");
    }
    default: {
      return 0;
    }
  }
}

function sortRows(
  results: readonly ShipBattleRecord[],
  scoreResults: readonly ScoreResult[],
  breakdowns: readonly ScoreBreakdown[],
  sort: SortState,
): { results: ShipBattleRecord[]; scoreResults: ScoreResult[]; breakdowns: ScoreBreakdown[] } {
  const paired = results.map((row, index) => ({ row, score: scoreResults[index], breakdown: breakdowns[index] }));
  if (sort.kind === "default") {
    paired.sort((a, b) => b.score.score - a.score.score || a.row.name.localeCompare(b.row.name));
  } else {
    const dir = sort.kind === "asc" ? 1 : -1;
    paired.sort((a, b) => dir * compareByColumn(a, b, sort.column) || a.row.name.localeCompare(b.row.name));
  }
  return {
    results: paired.map((p) => p.row),
    scoreResults: paired.map((p) => p.score),
    breakdowns: paired.map((p) => p.breakdown),
  };
}

export function makeText(name: string, text: string, color: string, fontSize: number, fontWeight: string): TextBlock {
  const block = new TextBlock(name, text);
  block.color = color;
  block.fontFamily = RESULT_FONT_FAMILY;
  block.fontSize = fontSize;
  block.fontWeight = fontWeight;
  block.textHorizontalAlignment = TextBlock.HORIZONTAL_ALIGNMENT_CENTER;
  block.textVerticalAlignment = TextBlock.VERTICAL_ALIGNMENT_CENTER;
  return block;
}

function alignText(block: TextBlock, align: TextAlign): void {
  block.textHorizontalAlignment =
    align === "left"
      ? TextBlock.HORIZONTAL_ALIGNMENT_LEFT
      : align === "right"
        ? TextBlock.HORIZONTAL_ALIGNMENT_RIGHT
        : TextBlock.HORIZONTAL_ALIGNMENT_CENTER;
}

function makeCell(name: string, text: string, color: string, fontSize: number, fontWeight: string, align: TextAlign = "center"): TextBlock {
  const cell = makeText(name, text, color, fontSize, fontWeight);
  cell.width = "100%";
  cell.height = "100%";
  alignText(cell, align);
  return cell;
}

function createRowGrid(name: string): Grid {
  const grid = new Grid(name);
  grid.width = "100%";
  grid.height = "100%";
  for (const col of COLUMNS) {
    grid.addColumnDefinition(col.width, col.isPixel);
  }
  grid.addRowDefinition(1);
  return grid;
}

function makeShipSilhouetteCell(name: string, row: ShipBattleRecord): Control {
  const panel = new StackPanel(name);
  panel.isVertical = false;
  panel.height = "100%";
  panel.spacing = 6;
  panel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  panel.adaptWidthToChildren = true;
  panel.isHitTestVisible = false;

  const codeBadge = new Rectangle(`${name}_code`);
  codeBadge.width = `${SILHOUETTE_CODE_WIDTH}px`;
  codeBadge.height = `${SILHOUETTE_HEIGHT}px`;
  codeBadge.cornerRadius = 4;
  codeBadge.thickness = 1;
  codeBadge.color = "rgba(125,180,220,0.34)";
  codeBadge.background = "rgba(18,46,72,0.72)";
  codeBadge.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  codeBadge.isHitTestVisible = false;

  const codeText = makeText(`${name}_codeTxt`, getShipClassCode(row.ship.shipClass), "#cfe9fb", 11, "700");
  codeBadge.addControl(codeText);
  panel.addControl(codeBadge);

  const img = new GuiImage(`${name}_img`, getShipSideSvgUrl(row.ship.shipClass, row.ship.light, row.ship.dark));
  img.width = `${SILHOUETTE_WIDTH}px`;
  img.height = `${SILHOUETTE_HEIGHT}px`;
  img.stretch = GuiImage.STRETCH_UNIFORM;
  img.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  img.isHitTestVisible = false;
  panel.addControl(img);

  if (!row.alive) {
    panel.alpha = 0.42;
  }
  return panel;
}

function makeTeamBadgeCell(name: string, team: "red" | "blue", t: Translate): Control {
  const isRed = team === "red";
  const badge = new Rectangle(name);
  badge.width = "54px";
  badge.height = "22px";
  badge.cornerRadius = 11;
  badge.thickness = 1;
  badge.color = isRed ? "rgba(255,123,107,0.52)" : "rgba(124,196,255,0.52)";
  badge.background = isRed ? "rgba(255,123,107,0.14)" : "rgba(124,196,255,0.14)";

  const label = makeText(`${name}_txt`, t(isRed ? "battleRecord.teams.red" : "battleRecord.teams.blue"), MAP_TEAM_COLORS[team], 13, "700");
  badge.addControl(label);
  return badge;
}

function makeShipCell(name: string, row: ShipBattleRecord, scoreResult: ScoreResult, t: Translate): Control {
  const panel = new StackPanel(name);
  panel.isVertical = false;
  panel.height = "100%";
  panel.spacing = 8;
  panel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  panel.adaptWidthToChildren = true;

  const shipName = shipLabel(row.name, row.nameKey, t);
  const nameBlock = new TextBlock(`${name}_ship`, shipName);
  nameBlock.fontFamily = RESULT_FONT_FAMILY;
  nameBlock.fontSize = SHIP_FONT_SIZE;
  nameBlock.fontWeight = scoreResult.label ? "700" : "500";
  nameBlock.color = scoreResult.label === "MVP" ? "#fef3c7" : "#e2f1fc";
  nameBlock.resizeToFit = true;
  nameBlock.textHorizontalAlignment = TextBlock.HORIZONTAL_ALIGNMENT_LEFT;
  nameBlock.textVerticalAlignment = TextBlock.VERTICAL_ALIGNMENT_CENTER;
  panel.addControl(nameBlock);

  if (scoreResult.label) {
    const isMvp = scoreResult.label === "MVP";
    const badgeColor = isMvp ? "#fbbf24" : "#7dd3fc";
    const labelContainer = new Rectangle(`${name}_labelContainer`);
    labelContainer.thickness = 1;
    labelContainer.color = isMvp ? "rgba(251,191,36,0.75)" : "rgba(125,211,252,0.7)";
    labelContainer.background = isMvp ? "rgba(251,191,36,0.16)" : "rgba(125,211,252,0.14)";
    labelContainer.cornerRadius = 5;
    labelContainer.height = "20px";
    labelContainer.adaptWidthToChildren = true;

    const labelBlock = new TextBlock(`${name}_label`, scoreResult.label);
    labelBlock.fontFamily = RESULT_FONT_FAMILY;
    labelBlock.fontSize = 12;
    labelBlock.fontWeight = "800";
    labelBlock.fontStyle = "italic";
    labelBlock.color = badgeColor;
    labelBlock.resizeToFit = true;
    labelBlock.paddingLeft = "8px";
    labelBlock.paddingRight = "10px";
    labelBlock.textHorizontalAlignment = TextBlock.HORIZONTAL_ALIGNMENT_CENTER;
    labelBlock.textVerticalAlignment = TextBlock.VERTICAL_ALIGNMENT_CENTER;

    labelContainer.addControl(labelBlock);
    panel.addControl(labelContainer);
  }

  return panel;
}

function makeScoreCell(name: string, shipName: string, scoreResult: ScoreResult, breakdown: ScoreBreakdown, hover?: ScoreHoverHandlers): Control {
  const host = new Rectangle(`${name}_host`);
  host.width = "100%";
  host.height = "100%";
  host.thickness = 0;
  host.background = "transparent";
  host.hoverCursor = "help";

  const panel = new StackPanel(name);
  panel.isVertical = false;
  panel.height = "100%";
  panel.spacing = 6;
  panel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  panel.adaptWidthToChildren = true;
  panel.isHitTestVisible = false;

  const valueBlock = new TextBlock(`${name}_val`, String(scoreResult.score));
  valueBlock.fontFamily = RESULT_FONT_FAMILY;
  valueBlock.fontSize = TABLE_FONT_SIZE + 1;
  valueBlock.fontWeight = "700";
  valueBlock.color = scoreResult.color;
  valueBlock.resizeToFit = true;
  valueBlock.textVerticalAlignment = TextBlock.VERTICAL_ALIGNMENT_CENTER;
  panel.addControl(valueBlock);

  const gradeBadge = new Rectangle(`${name}_grade`);
  gradeBadge.width = "22px";
  gradeBadge.height = "20px";
  gradeBadge.cornerRadius = 5;
  gradeBadge.thickness = 1;
  gradeBadge.color = scoreResult.color;
  gradeBadge.background = "rgba(8,22,38,0.65)";

  const gradeText = makeText(`${name}_gradeTxt`, scoreResult.grade, scoreResult.color, 12, "800");
  gradeBadge.addControl(gradeText);
  panel.addControl(gradeBadge);
  host.addControl(panel);

  if (hover) {
    host.onPointerEnterObservable.add(() => {
      hover.onEnter({ shipName, score: scoreResult, breakdown });
    });
    host.onPointerMoveObservable.add((coordinates) => {
      hover.onMove(coordinates.x, coordinates.y);
    });
    host.onPointerOutObservable.add(() => {
      hover.onLeave();
    });
  }

  return host;
}

function makeAliveBadgeCell(name: string, t: Translate): Control {
  const wrapper = new StackPanel(name);
  wrapper.isVertical = false;
  wrapper.height = "100%";
  wrapper.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  wrapper.adaptWidthToChildren = true;

  const badge = new Rectangle(`${name}_pill`);
  badge.height = "22px";
  badge.cornerRadius = 11;
  badge.thickness = 1;
  badge.color = "rgba(134,239,172,0.45)";
  badge.background = "rgba(34,197,94,0.14)";
  badge.adaptWidthToChildren = true;

  const label = new TextBlock(`${name}_txt`, `● ${t("battleRecord.alive")}`);
  label.fontFamily = RESULT_FONT_FAMILY;
  label.fontSize = 13;
  label.fontWeight = "600";
  label.color = "#86efac";
  label.resizeToFit = true;
  label.paddingLeft = "11px";
  label.paddingRight = "12px";
  label.textHorizontalAlignment = TextBlock.HORIZONTAL_ALIGNMENT_CENTER;
  label.textVerticalAlignment = TextBlock.VERTICAL_ALIGNMENT_CENTER;
  badge.addControl(label);

  wrapper.addControl(badge);
  return wrapper;
}

function deathWeaponLabel(death: DeathInfo, t: Translate): string {
  return t(`deathCause.weapons.${death.weapon}`);
}

function makeDeathSegments(death: DeathInfo, shipName: string, t: Translate): DeathSegment[] {
  if (death.relation === "self") {
    return [
      {
        text: t("deathCause.lines.self", { weapon: deathWeaponLabel(death, t) }),
        color: DEATH_TEXT_COLOR,
        fontWeight: "400",
      },
    ];
  }

  const tone = `${death.relation}${death.tone === "far" ? "Far" : "Close"}`;
  const line = t(`deathCause.lines.${tone}.${death.variant}`, {
    adjective: t(`deathCause.adjectives.${tone}`),
    relation: t(`deathCause.relations.${death.relation}`),
    weapon: deathWeaponLabel(death, t),
    ship: SHIP_TOKEN,
  });
  const [before, after = ""] = line.split(SHIP_TOKEN);
  return [
    { text: before, color: DEATH_TEXT_COLOR, fontWeight: "400" },
    { text: shipName, color: MAP_TEAM_COLORS[death.killerTeam], fontWeight: "700" },
    { text: after, color: DEATH_TEXT_COLOR, fontWeight: "400" },
  ].filter((segment) => segment.text.length > 0);
}

function makeDeathCell(name: string, row: ShipBattleRecord, t: Translate): Control {
  if (!row.death) {
    return makeCell(name, t("deathCause.unknown"), DEATH_TEXT_COLOR, DEATH_FONT_SIZE, "400", "left");
  }

  const panel = new StackPanel(name);
  panel.isVertical = false;
  panel.height = "100%";
  panel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  panel.adaptWidthToChildren = true;

  const shipName = shipLabel(row.death.killerName, row.death.killerNameKey, t);
  makeDeathSegments(row.death, shipName, t).forEach((segment, index) => {
    const block = new TextBlock(`${name}_part${index}`, segment.text);
    block.fontFamily = RESULT_FONT_FAMILY;
    block.fontSize = DEATH_FONT_SIZE;
    block.fontWeight = segment.fontWeight;
    block.color = segment.color;
    block.resizeToFit = true;
    block.textHorizontalAlignment = TextBlock.HORIZONTAL_ALIGNMENT_LEFT;
    block.textVerticalAlignment = TextBlock.VERTICAL_ALIGNMENT_CENTER;
    panel.addControl(block);
  });

  return panel;
}

function makeSortableHeaderCell(name: string, text: string, active: boolean, align: TextAlign, onClick: () => void): Control {
  const cell = new Rectangle(name);
  cell.thickness = 0;
  cell.width = "100%";
  cell.height = "100%";
  cell.isPointerBlocker = true;
  cell.hoverCursor = "pointer";
  cell.onPointerUpObservable.add(() => onClick());

  const baseColor = active ? "#7dd3fc" : "rgba(164,204,232,0.82)";
  const block = makeText(`${name}_text`, text, baseColor, HEADER_FONT_SIZE, active ? "700" : "600");
  block.width = "100%";
  block.height = "100%";
  alignText(block, align);
  cell.addControl(block);

  cell.onPointerEnterObservable.add(() => {
    block.color = "#e0f2fe";
  });
  cell.onPointerOutObservable.add(() => {
    block.color = baseColor;
  });

  return cell;
}

function createHeaderRow(t: Translate, sort: SortState, onHeaderClick: (column: number) => void): Rectangle {
  const headerBar = new Rectangle("battleResultHeaderBar");
  headerBar.width = "100%";
  headerBar.height = `${HEADER_ROW_HEIGHT}px`;
  headerBar.cornerRadius = 7;
  headerBar.thickness = 1;
  headerBar.color = "rgba(125,180,220,0.22)";
  headerBar.background = "rgba(16,42,66,0.72)";

  const grid = createRowGrid("battleResultHeaderGrid");
  headerBar.addControl(grid);

  COLUMNS.forEach((col, gridCol) => {
    if (col.sortIndex === null || col.headerKey === null) return;
    const text = t(col.headerKey);
    const indicator = sortIndicator(sort, col.sortIndex);
    const label = indicator ? `${text} ${indicator}` : text;
    const isSorted =
      ((sort.kind === "asc" || sort.kind === "desc") && sort.column === col.sortIndex) || (sort.kind === "default" && col.sortIndex === 5);
    const sortIndex = col.sortIndex;
    grid.addControl(
      makeSortableHeaderCell(`battleResultHeader_${sortIndex}`, label, isSorted, col.align, () => onHeaderClick(sortIndex)),
      0,
      gridCol,
    );
  });

  return headerBar;
}

function rowColors(scoreResult: ScoreResult, index: number): { baseBg: string; hoverBg: string; border: string; accent: string | null } {
  if (scoreResult.label === "MVP") {
    return {
      baseBg: "rgba(251,191,36,0.10)",
      hoverBg: "rgba(251,191,36,0.17)",
      border: "rgba(251,191,36,0.34)",
      accent: "#fbbf24",
    };
  }
  if (scoreResult.label === "SVP") {
    return {
      baseBg: "rgba(125,211,252,0.08)",
      hoverBg: "rgba(125,211,252,0.15)",
      border: "rgba(125,211,252,0.28)",
      accent: "#7dd3fc",
    };
  }
  const even = index % 2 === 0;
  return {
    baseBg: even ? "rgba(12,32,52,0.52)" : "rgba(7,22,38,0.42)",
    hoverBg: "rgba(28,66,100,0.55)",
    border: "rgba(125,180,220,0.08)",
    accent: null,
  };
}

function createDataRow(
  row: ShipBattleRecord,
  scoreResult: ScoreResult,
  breakdown: ScoreBreakdown,
  index: number,
  t: Translate,
  scoreHover?: ScoreHoverHandlers,
): Rectangle {
  const palette = rowColors(scoreResult, index);
  const rowBox = new Rectangle(`battleResultRow_${index}`);
  rowBox.width = "100%";
  rowBox.height = `${ROW_HEIGHT}px`;
  rowBox.cornerRadius = 7;
  rowBox.thickness = 1;
  rowBox.color = palette.border;
  rowBox.background = palette.baseBg;

  rowBox.onPointerEnterObservable.add(() => {
    rowBox.background = palette.hoverBg;
  });
  rowBox.onPointerOutObservable.add(() => {
    rowBox.background = palette.baseBg;
  });

  if (palette.accent) {
    const accent = new Rectangle(`battleResultRowAccent_${index}`);
    accent.width = "3px";
    accent.height = "22px";
    accent.cornerRadius = 2;
    accent.thickness = 0;
    accent.background = palette.accent;
    accent.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    accent.left = "3px";
    rowBox.addControl(accent);
  }

  const grid = createRowGrid(`battleResultRowGrid_${index}`);
  rowBox.addControl(grid);

  const displayName = shipLabel(row.name, row.nameKey, t);
  grid.addControl(makeTeamBadgeCell(`battleResultCell_${index}_0`, row.team, t), 0, 0);
  grid.addControl(makeShipSilhouetteCell(`battleResultCell_${index}_silhouette`, row), 0, 1);
  grid.addControl(makeShipCell(`battleResultCell_${index}_1`, row, scoreResult, t), 0, 2);
  grid.addControl(makeCell(`battleResultCell_${index}_2`, formatDuration(row.survivalTime), "#cbe4f6", TABLE_FONT_SIZE, "500"), 0, 3);
  grid.addControl(
    makeCell(
      `battleResultCell_${index}_3`,
      String(row.kills),
      row.kills > 0 ? "#fbbf24" : "rgba(190,218,240,0.65)",
      TABLE_FONT_SIZE,
      row.kills > 0 ? "700" : "400",
    ),
    0,
    4,
  );
  const damageText = String(Math.round(row.damageDealt));
  grid.addControl(
    makeCell(
      `battleResultCell_${index}_4`,
      damageText,
      row.damageDealt > 0 ? "#fcd34d" : "rgba(190,218,240,0.65)",
      TABLE_FONT_SIZE,
      row.damageDealt > 0 ? "600" : "400",
    ),
    0,
    5,
  );
  grid.addControl(makeScoreCell(`battleResultCell_${index}_5`, displayName, scoreResult, breakdown, scoreHover), 0, 6);
  grid.addControl(row.alive ? makeAliveBadgeCell(`battleResultCell_${index}_6`, t) : makeDeathCell(`battleResultCell_${index}_6`, row, t), 0, 7);

  return rowBox;
}

/**
 * 用一份冻结的记录快照重建表格主体（积分、排序、斑马纹、MVP/SVP 高亮都在这里算）。
 * 返回新建的数据行控件数组，供入场错峰淡入动画使用。
 */
export function fillResultsTable(
  tableHost: Rectangle,
  results: readonly ShipBattleRecord[],
  t: Translate,
  winnerTeam: "red" | "blue" | null,
  sort: SortState,
  onHeaderClick: (column: number) => void,
  scoreHover?: ScoreHoverHandlers,
): Rectangle[] {
  const breakdowns = results.map((row) =>
    computeScoreBreakdown({
      kills: row.kills,
      shellHitsDealt: row.shellHitsDealt,
      torpHitsDealt: row.torpHitsDealt,
      shellHitsTaken: row.shellHitsTaken,
      torpHitsTaken: row.torpHitsTaken,
      damageDealt: Math.max(0, row.damageDealt - row.portDamageDealt),
      portDamageDealt: row.portDamageDealt,
      portKills: row.portKills,
      damageTaken: row.damageTaken,
      survivalTime: row.survivalTime,
      alive: row.alive,
      deathSpeedFactor: row.deathSpeedFactor,
      friendlyFireHits: row.friendlyFireHits,
      friendlyFireDamage: row.friendlyFireDamage,
      won: row.team === winnerTeam,
    }),
  );
  const scores = breakdowns.map((item) => item.total);
  const scoreResults = rankScores(
    scores,
    results.map((row) => row.team),
    winnerTeam,
  );
  const { results: sortedResults, scoreResults: sortedScores, breakdowns: sortedBreakdowns } = sortRows(results, scoreResults, breakdowns, sort);

  tableHost.clearControls();

  const outerStack = new StackPanel("battleResultOuterStack");
  outerStack.isVertical = true;
  outerStack.width = "100%";
  outerStack.spacing = ROW_GAP;
  outerStack.addControl(createHeaderRow(t, sort, onHeaderClick));

  const bodyHeight = sortedResults.length > 0 ? sortedResults.length * ROW_HEIGHT + (sortedResults.length - 1) * ROW_GAP : 0;
  const visibleBodyHeight = Math.min(bodyHeight, MAX_TABLE_BODY_HEIGHT);

  const scrollViewer = new ScrollViewer("battleResultScroll");
  scrollViewer.width = "100%";
  scrollViewer.height = `${visibleBodyHeight}px`;
  scrollViewer.thickness = 0;
  scrollViewer.barSize = 8;
  scrollViewer.barColor = "rgba(130,196,244,0.58)";
  scrollViewer.barBackground = "rgba(8,24,42,0.45)";
  scrollViewer.wheelPrecision = 0.35;
  scrollViewer.forceHorizontalBar = false;
  scrollViewer.horizontalBar.isVisible = false;

  const rowsStack = new StackPanel("battleResultRowsStack");
  rowsStack.isVertical = true;
  rowsStack.width = "100%";
  rowsStack.height = `${bodyHeight}px`;
  rowsStack.spacing = ROW_GAP;

  const rowControls: Rectangle[] = [];
  sortedResults.forEach((row, index) => {
    const rowControl = createDataRow(row, sortedScores[index], sortedBreakdowns[index], index, t, scoreHover);
    rowsStack.addControl(rowControl);
    rowControls.push(rowControl);
  });

  scrollViewer.addControl(rowsStack);
  outerStack.addControl(scrollViewer);

  tableHost.height = `${HEADER_ROW_HEIGHT + ROW_GAP + visibleBodyHeight + TABLE_PADDING * 2}px`;
  tableHost.addControl(outerStack);
  return rowControls;
}
