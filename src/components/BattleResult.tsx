import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { Scene } from "@babylonjs/core";
import { Control, Rectangle, StackPanel, type TextBlock } from "@babylonjs/gui";
import { useTranslation } from "react-i18next";
import { acquireGuiLayer } from "../babylon/gui";
import { getGameInstance } from "../game/Game";
import { popUiBlocker, pushUiBlocker } from "../game/ui-state";
import type { HpTimelineSnapshot, ShipBattleRecord } from "../game/BattleRecord";
import { createModalShell, makeActionButton, makeMetaChip, PORT_ICON_URL, REMATCH_ICON_URL } from "./battle-modal-ui";
import { createBattleResultAnimator, type BattleResultAnimator } from "./battle-result-anim";
import { createHpChart, type HpChartController } from "./battle-result-chart";
import { fillResultsTable, formatDuration, makeText, TABLE_PADDING, toggleSort, type SortState, type Translate } from "./battle-result-table";
import { createScoreTooltip, type ScoreTooltipController } from "./battle-result-tooltip";

const PANEL_WIDTH = 1048;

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

function buildPanelRefs(
  scene: Scene,
  root: Control & { addControl: (control: Control) => void },
  onRematch: () => void,
  onReturnToPort: () => void,
  getRows: () => readonly Control[],
): PanelRefs {
  const { backdrop, panel, accentBar, stack } = createModalShell(root, "battleResult", PANEL_WIDTH);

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
