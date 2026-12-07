import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { Scene } from "@babylonjs/core";
import { Button, Control, Image as GuiImage, Rectangle, StackPanel, TextBlock } from "@babylonjs/gui";
import { useTranslation } from "react-i18next";
import { acquireGuiLayer } from "../babylon/gui";
import { getGameInstance } from "../game/Game";
import { popUiBlocker, pushUiBlocker } from "../game/ui-state";
import type { HpTimelineSnapshot, ShipBattleRecord } from "../game/BattleRecord";
import { createBattleResultAnimator, type BattleResultAnimator } from "./battle-result-anim";
import { createHpChart, type HpChartController } from "./battle-result-chart";
import {
  fillResultsTable,
  formatDuration,
  makeText,
  RESULT_FONT_FAMILY,
  TABLE_PADDING,
  toggleSort,
  type SortState,
  type Translate,
} from "./battle-result-table";
import { createScoreTooltip, type ScoreTooltipController } from "./battle-result-tooltip";

const PANEL_WIDTH = 980;

// 矢量 SVG 图标（显式声明宽高，确保 Babylon GUI 绘制到 2D Canvas 时清晰锐利）
const REMATCH_ICON_URL = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#f4faff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>',
)}`;

const PORT_ICON_URL = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#cde4f7" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="5" r="2.5"/><line x1="12" y1="7.5" x2="12" y2="21"/><path d="M5 13H2a10 10 0 0 0 20 0h-3"/><line x1="8" y1="11" x2="16" y2="11"/></svg>',
)}`;

interface WinnerTheme {
  accent: string;
  panelBorder: string;
  titleGlow: string;
}

function getWinnerTheme(winnerTeam: "red" | "blue" | null): WinnerTheme {
  if (winnerTeam === "red") {
    return {
      accent: "#ff7b6b",
      panelBorder: "rgba(255,142,126,0.52)",
      titleGlow: "rgba(255,100,82,0.45)",
    };
  }
  if (winnerTeam === "blue") {
    return {
      accent: "#7cc4ff",
      panelBorder: "rgba(124,196,255,0.52)",
      titleGlow: "rgba(80,175,255,0.45)",
    };
  }
  return {
    accent: "#cbd5e1",
    panelBorder: "rgba(160,198,228,0.48)",
    titleGlow: "rgba(180,210,235,0.35)",
  };
}

// 空表 / 记录被清空时输出到控制台的现场信息：
// 区分「对局实例没了」和「对局还在但记录条目为空」，方便定位是哪条链路把数据弄丢。
function battleDiagnostics(results: readonly ShipBattleRecord[], cached: readonly ShipBattleRecord[], scene: Scene | null): Record<string, unknown> {
  const game = getGameInstance();
  return {
    liveResults: results.length,
    cachedResults: cached.length,
    sceneReady: Boolean(scene),
    hasGameInstance: Boolean(game),
    gameOver: game?.over ?? null,
    gameTime: game ? Math.round(game.time * 100) / 100 : null,
    winnerTeam: game?.winnerTeam ?? null,
    endTimer: game?.endTimer ?? null,
    shipCount: game?.ships.length ?? null,
    aliveShips: game ? game.ships.filter((ship) => ship.alive).length : null,
    recordEntries: game?.record.size ?? null,
    projectileCount: game?.projectiles.length ?? null,
    ships: game?.ships.map((ship) => ({ name: ship.name, team: ship.team, hp: ship.hp })),
  };
}

function makeMetaChip(name: string, text: string): Rectangle {
  const chip = new Rectangle(name);
  chip.height = "28px";
  chip.cornerRadius = 14;
  chip.thickness = 1;
  chip.color = "rgba(125,180,220,0.26)";
  chip.background = "rgba(14,38,60,0.72)";
  chip.adaptWidthToChildren = true;

  const label = new TextBlock(`${name}_txt`, text);
  label.fontFamily = RESULT_FONT_FAMILY;
  label.fontSize = 13;
  label.fontWeight = "500";
  label.color = "rgba(205,230,248,0.88)";
  label.resizeToFit = true;
  label.paddingLeft = "12px";
  label.paddingRight = "12px";
  label.textHorizontalAlignment = TextBlock.HORIZONTAL_ALIGNMENT_CENTER;
  label.textVerticalAlignment = TextBlock.VERTICAL_ALIGNMENT_CENTER;
  chip.addControl(label);
  return chip;
}

function fillMetaChips(metaRow: StackPanel, subtitle: string, results: readonly ShipBattleRecord[], t: Translate): void {
  metaRow.clearControls();
  const chips: string[] = [];
  if (subtitle) chips.push(subtitle);

  if (results.length > 0) {
    let maxDuration = 0;
    let redTotal = 0;
    let redAlive = 0;
    let blueTotal = 0;
    let blueAlive = 0;
    for (const row of results) {
      if (row.survivalTime > maxDuration) maxDuration = row.survivalTime;
      if (row.team === "red") {
        redTotal += 1;
        if (row.alive) redAlive += 1;
      } else {
        blueTotal += 1;
        if (row.alive) blueAlive += 1;
      }
    }
    chips.push(
      t("battleRecord.duration", { time: formatDuration(maxDuration) }),
      t("battleRecord.fleetSummary", { redAlive, redTotal, blueAlive, blueTotal }),
    );
  }

  chips.forEach((text, index) => {
    metaRow.addControl(makeMetaChip(`battleResultChip_${index}`, text));
  });
}

function makeActionButton(name: string, iconUrl: string, primary: boolean): { button: Button; labelBlock: TextBlock } {
  const button = new Button(name);
  button.width = "172px";
  button.height = "44px";
  button.cornerRadius = 10;
  button.thickness = 1;
  button.hoverCursor = "pointer";

  const baseBg = primary ? "rgba(38,112,182,0.96)" : "rgba(15,38,60,0.92)";
  const hoverBg = primary ? "rgba(56,142,218,1)" : "rgba(24,56,86,0.96)";
  const baseBorder = primary ? "rgba(154,218,255,0.92)" : "rgba(125,180,220,0.48)";
  const hoverBorder = primary ? "#d8f0ff" : "rgba(165,216,250,0.82)";
  const baseShadow = primary ? "rgba(42,140,224,0.35)" : "rgba(0,0,0,0.35)";
  const hoverShadow = primary ? "rgba(86,186,255,0.55)" : "rgba(70,150,210,0.32)";

  button.color = baseBorder;
  button.background = baseBg;
  button.shadowBlur = primary ? 14 : 10;
  button.shadowColor = baseShadow;

  button.pointerEnterAnimation = () => {
    button.background = hoverBg;
    button.color = hoverBorder;
    button.shadowBlur = primary ? 20 : 14;
    button.shadowColor = hoverShadow;
  };
  button.pointerOutAnimation = () => {
    button.background = baseBg;
    button.color = baseBorder;
    button.shadowBlur = primary ? 14 : 10;
    button.shadowColor = baseShadow;
    button.scaleX = 1;
    button.scaleY = 1;
  };
  button.pointerDownAnimation = () => {
    button.scaleX = 0.97;
    button.scaleY = 0.97;
  };
  button.pointerUpAnimation = () => {
    button.scaleX = 1;
    button.scaleY = 1;
  };

  const inner = new StackPanel(`${name}_inner`);
  inner.isVertical = false;
  inner.spacing = 8;
  inner.height = "100%";
  inner.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  inner.adaptWidthToChildren = true;
  inner.isHitTestVisible = false;

  const icon = new GuiImage(`${name}_icon`, iconUrl);
  icon.width = "18px";
  icon.height = "18px";
  icon.stretch = GuiImage.STRETCH_UNIFORM;
  icon.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  inner.addControl(icon);

  const labelBlock = new TextBlock(`${name}_label`, "");
  labelBlock.fontFamily = RESULT_FONT_FAMILY;
  labelBlock.fontSize = 15;
  labelBlock.fontWeight = primary ? "700" : "600";
  labelBlock.color = primary ? "#f4faff" : "#d4e8f9";
  labelBlock.resizeToFit = true;
  labelBlock.textVerticalAlignment = TextBlock.VERTICAL_ALIGNMENT_CENTER;
  inner.addControl(labelBlock);

  button.addControl(inner);
  return { button, labelBlock };
}

export interface BattleResultProps {
  scene: Scene | null;
  open: boolean;
  title: string;
  titleColor?: string;
  subtitle?: string;
  winnerTeam: "red" | "blue" | null;
  results: readonly ShipBattleRecord[];
  hpTimeline?: HpTimelineSnapshot | null;
  onRematch?: () => void;
  onRestart: () => void;
}

interface PanelRefs {
  backdrop: Rectangle;
  panel: Rectangle;
  accentBar: Rectangle;
  badge: TextBlock;
  title: TextBlock;
  metaRow: StackPanel;
  tableHost: Rectangle;
  hpChart: HpChartController;
  footer: StackPanel;
  rematchLabel: TextBlock;
  portLabel: TextBlock;
  tooltip: ScoreTooltipController;
  animator: BattleResultAnimator;
}

function createShell(root: Control & { addControl: (control: Control) => void }): {
  backdrop: Rectangle;
  panel: Rectangle;
  accentBar: Rectangle;
  stack: StackPanel;
} {
  const backdrop = new Rectangle("battleResultBackdrop");
  backdrop.width = "100%";
  backdrop.height = "100%";
  backdrop.background = "rgba(2,8,16,0.78)";
  backdrop.thickness = 0;
  backdrop.isPointerBlocker = true;
  backdrop.isVisible = false;
  root.addControl(backdrop);

  const panel = new Rectangle("battleResultPanel");
  panel.width = `${PANEL_WIDTH}px`;
  panel.cornerRadius = 18;
  panel.thickness = 1.5;
  panel.color = "rgba(125,180,220,0.52)";
  panel.background = "rgba(6,18,32,0.96)";
  panel.shadowBlur = 36;
  panel.shadowOffsetY = 14;
  panel.shadowColor = "rgba(0,0,0,0.68)";
  panel.clipChildren = true;
  panel.adaptHeightToChildren = true;
  panel.isVisible = false;
  root.addControl(panel);

  const accentBar = new Rectangle("battleResultAccentBar");
  accentBar.width = "100%";
  accentBar.height = "4px";
  accentBar.thickness = 0;
  accentBar.background = "#7cc4ff";
  accentBar.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  panel.addControl(accentBar);

  const content = new Rectangle("battleResultContent");
  content.width = "100%";
  content.thickness = 0;
  content.background = "transparent";
  content.setPadding("18px", "34px", "18px", "34px");
  content.adaptHeightToChildren = true;
  panel.addControl(content);

  const stack = new StackPanel("battleResultStack");
  stack.isVertical = true;
  stack.spacing = 8;
  stack.width = "100%";
  content.addControl(stack);

  return { backdrop, panel, accentBar, stack };
}

function buildPanelRefs(
  scene: Scene,
  root: Control & { addControl: (control: Control) => void },
  onRematch: () => void,
  onReturnToPort: () => void,
  getRows: () => readonly Control[],
): PanelRefs {
  const { backdrop, panel, accentBar, stack } = createShell(root);

  const badge = makeText("battleResultBadge", "", "rgba(148,198,234,0.76)", 12, "700");
  badge.height = "18px";
  stack.addControl(badge);

  const titleBlock = makeText("battleResultTitle", "", "#e6f2fb", 28, "800");
  titleBlock.height = "36px";
  titleBlock.shadowBlur = 14;
  titleBlock.shadowColor = "rgba(80,175,255,0.45)";
  stack.addControl(titleBlock);

  const metaRow = new StackPanel("battleResultMetaRow");
  metaRow.isVertical = false;
  metaRow.spacing = 10;
  metaRow.height = "30px";
  metaRow.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  metaRow.adaptWidthToChildren = true;
  stack.addControl(metaRow);

  const divider = new Rectangle("battleResultDivider");
  divider.width = "100%";
  divider.height = "1px";
  divider.thickness = 0;
  divider.background = "rgba(125,180,220,0.2)";
  stack.addControl(divider);

  const tableHost = new Rectangle("battleResultTable");
  tableHost.width = "100%";
  tableHost.height = "160px";
  tableHost.cornerRadius = 12;
  tableHost.thickness = 1;
  tableHost.color = "rgba(125,180,220,0.22)";
  tableHost.background = "rgba(3,12,22,0.68)";
  tableHost.setPadding(`${TABLE_PADDING}px`, "12px", `${TABLE_PADDING}px`, "12px");
  stack.addControl(tableHost);

  const hpChart = createHpChart(root);
  stack.addControl(hpChart.host);

  const footer = new StackPanel("battleResultFooter");
  footer.isVertical = false;
  footer.spacing = 14;
  footer.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  footer.height = "46px";
  footer.paddingTop = "2px";
  footer.adaptWidthToChildren = true;
  stack.addControl(footer);

  const rematchBtn = makeActionButton("battleResultRematch", REMATCH_ICON_URL, true);
  rematchBtn.button.onPointerUpObservable.add(onRematch);
  footer.addControl(rematchBtn.button);

  const portBtn = makeActionButton("battleResultReturnPort", PORT_ICON_URL, false);
  portBtn.button.onPointerUpObservable.add(onReturnToPort);
  footer.addControl(portBtn.button);

  const tooltip = createScoreTooltip(scene, root);
  const animator = createBattleResultAnimator(scene, { backdrop, panel, chart: hpChart.host, footer, getRows });

  return {
    backdrop,
    panel,
    accentBar,
    badge,
    title: titleBlock,
    metaRow,
    tableHost,
    hpChart,
    footer,
    rematchLabel: rematchBtn.labelBlock,
    portLabel: portBtn.labelBlock,
    tooltip,
    animator,
  };
}

/**
 * 战斗结算面板：使用 Babylon GUI 原生控件（全屏 ADT + Grid / StackPanel / Button），
 * 与游戏内 HUD、弹窗保持同一套深海战术视觉语言，带背景渐暗、顶部掉落入场动画与积分明细浮层。
 */
export default function BattleResult({
  scene,
  open,
  title,
  titleColor = "#e6f2fb",
  subtitle = "",
  winnerTeam,
  results,
  hpTimeline = null,
  onRematch,
  onRestart,
}: BattleResultProps) {
  const { t } = useTranslation();
  const id = useId();
  const latestRef = useRef({ onRematch, onRestart });
  const [sort, setSort] = useState<SortState>({ kind: "default" });
  const onHeaderClick = useCallback((column: number) => setSort((prev) => toggleSort(prev, column)), []);
  const refsRef = useRef<PanelRefs | null>(null);
  const rowControlsRef = useRef<Rectangle[]>([]);
  const wasOpenRef = useRef(false);
  // 空表格只报一次错，避免面板重绘时刷屏
  const emptyTableLoggedRef = useRef(false);
  // 已成功渲染的记录快照：外部数据意外被清空时用它兜底，表格不会突然消失
  const renderedResultsRef = useRef<readonly ShipBattleRecord[]>([]);
  const clearedResultsLoggedRef = useRef(false);

  useEffect(() => {
    latestRef.current = { onRematch, onRestart };
  }, [onRematch, onRestart]);

  // 模态打开时暂停场景指针输入，避免点遮罩也选了船
  useEffect(() => {
    if (!open) return;
    pushUiBlocker();
    return () => popUiBlocker();
  }, [open]);

  useEffect(() => {
    if (!scene) return;
    const layer = acquireGuiLayer(scene, "modal");
    const refs = buildPanelRefs(
      scene,
      layer.container,
      () => (latestRef.current.onRematch ?? latestRef.current.onRestart)(),
      () => latestRef.current.onRestart(),
      () => rowControlsRef.current,
    );
    refsRef.current = refs;

    return () => {
      refs.tooltip.hide();
      refs.hpChart.hideTooltip();
      refs.animator.stop();
      layer.dispose();
      refsRef.current = null;
      rowControlsRef.current = [];
      wasOpenRef.current = false;
    };
  }, [scene, id]);

  useEffect(() => {
    const refs = refsRef.current;
    if (!refs) return;

    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;

    refs.backdrop.isVisible = open;
    refs.panel.isVisible = open;
    refs.tooltip.hide();
    refs.hpChart.hideTooltip();
    if (!open) {
      refs.animator.stop();
      rowControlsRef.current = [];
      emptyTableLoggedRef.current = false;
      clearedResultsLoggedRef.current = false;
      renderedResultsRef.current = [];
      setSort((prev) => (prev.kind === "default" ? prev : { kind: "default" }));
      return;
    }

    // 正常情况下 results 是战斗结束瞬间冻结的快照。
    // 若上游数据因对局实例被清理等原因变成空数组，保留最后一次成功渲染的记录，
    // 避免已经显示出来的表格突然变空（记录“过一会自动消失”）。
    const visibleResults = results.length > 0 ? results : renderedResultsRef.current;
    if (results.length === 0 && visibleResults.length > 0 && !clearedResultsLoggedRef.current) {
      clearedResultsLoggedRef.current = true;
      // oxlint-disable-next-line no-console
      console.warn("[BattleResult] 结算数据被置空，已保留上一次快照", {
        title,
        subtitle,
        sort,
        ...battleDiagnostics(results, visibleResults, scene),
      });
    }
    if (visibleResults.length === 0 && !emptyTableLoggedRef.current) {
      emptyTableLoggedRef.current = true;
      // oxlint-disable-next-line no-console
      console.error("[BattleResult] 战斗结束但没有任何舰船记录，结算表格为空", {
        title,
        subtitle,
        winnerTeam,
        sort,
        ...battleDiagnostics(results, visibleResults, scene),
      });
    }
    if (visibleResults.length > 0) renderedResultsRef.current = visibleResults;

    const theme = getWinnerTheme(winnerTeam);
    refs.panel.color = theme.panelBorder;
    refs.accentBar.background = theme.accent;
    refs.badge.text = t("battleRecord.reportBadge");
    refs.title.text = title;
    refs.title.color = titleColor;
    refs.title.shadowColor = theme.titleGlow;
    refs.rematchLabel.text = t("battleRecord.rematch");
    refs.portLabel.text = t("battleRecord.returnToPort");

    fillMetaChips(refs.metaRow, subtitle, visibleResults, t);
    rowControlsRef.current = fillResultsTable(refs.tableHost, visibleResults, t, winnerTeam, sort, onHeaderClick, {
      onEnter: (data) => refs.tooltip.show(data, t, scene?.pointerX ?? 0, scene?.pointerY ?? 0),
      onMove: (x, y) => refs.tooltip.move(x, y),
      onLeave: () => refs.tooltip.hide(),
    });
    refs.hpChart.update(hpTimeline, t);

    if (justOpened) {
      refs.animator.start();
    }
  }, [scene, open, title, titleColor, subtitle, winnerTeam, results, hpTimeline, t, sort, onHeaderClick]);

  return null;
}
