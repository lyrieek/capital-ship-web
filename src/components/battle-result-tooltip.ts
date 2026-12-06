import type { Scene } from "@babylonjs/core";
import { Control, Grid, Rectangle, StackPanel, TextBlock } from "@babylonjs/gui";
import type { ScoreBreakdown, ScoreBreakdownItem, ScoreResult } from "../game/Score";
import { makeText, RESULT_FONT_FAMILY, type Translate } from "./battle-result-table";

const TOOLTIP_WIDTH = 308;
const TOOLTIP_ROW_HEIGHT = 22;
const TOOLTIP_HEADER_HEIGHT = 28;
const TOOLTIP_TOTAL_HEIGHT = 28;
const TOOLTIP_PADDING_V = 28;
const CURSOR_OFFSET_X = 18;
const CURSOR_OFFSET_Y = 12;
const EDGE_MARGIN = 12;

export interface ScoreTooltipPayload {
  shipName: string;
  score: ScoreResult;
  breakdown: ScoreBreakdown;
}

export interface ScoreTooltipController {
  show(payload: ScoreTooltipPayload, t: Translate, pointerX: number, pointerY: number): void;
  move(pointerX: number, pointerY: number): void;
  hide(): void;
}

function formatDelta(item: ScoreBreakdownItem): string {
  if (item.key === "base") return String(item.delta);
  return item.delta > 0 ? `+${item.delta}` : String(item.delta);
}

function deltaColor(item: ScoreBreakdownItem): string {
  if (item.key === "base") return "#cfe3f5";
  return item.delta > 0 ? "#86efac" : "#fca5a5";
}

function buildItemsGrid(items: readonly ScoreBreakdownItem[], t: Translate): Grid {
  const grid = new Grid("scoreTooltipGrid");
  grid.width = "100%";
  grid.height = `${items.length * TOOLTIP_ROW_HEIGHT}px`;
  grid.addColumnDefinition(0.7);
  grid.addColumnDefinition(0.3);
  items.forEach(() => grid.addRowDefinition(TOOLTIP_ROW_HEIGHT, true));

  items.forEach((item, index) => {
    const label = makeText(
      `scoreTooltipLabel_${index}`,
      t(`battleRecord.scoreItems.${item.key}`, item.count === undefined ? undefined : { count: item.count }),
      "rgba(206,230,248,0.88)",
      13,
      "400",
    );
    label.width = "100%";
    label.height = "100%";
    label.textHorizontalAlignment = TextBlock.HORIZONTAL_ALIGNMENT_LEFT;
    grid.addControl(label, index, 0);

    const value = makeText(`scoreTooltipVal_${index}`, formatDelta(item), deltaColor(item), 13, "700");
    value.width = "100%";
    value.height = "100%";
    value.textHorizontalAlignment = TextBlock.HORIZONTAL_ALIGNMENT_RIGHT;
    grid.addControl(value, index, 1);
  });

  return grid;
}

/**
 * 积分明细悬浮提示控制器：挂载在 modal 图层最上方，随鼠标悬停积分列显示并自动避让画布边缘。
 */
export function createScoreTooltip(scene: Scene, root: Control & { addControl: (control: Control) => void }): ScoreTooltipController {
  const box = new Rectangle("scoreTooltipBox");
  box.width = `${TOOLTIP_WIDTH}px`;
  box.cornerRadius = 10;
  box.thickness = 1;
  box.color = "rgba(125,196,245,0.48)";
  box.background = "rgba(5,16,30,0.96)";
  box.shadowBlur = 22;
  box.shadowOffsetY = 8;
  box.shadowColor = "rgba(0,0,0,0.62)";
  box.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  box.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  box.adaptHeightToChildren = true;
  box.isHitTestVisible = false;
  box.isVisible = false;
  root.addControl(box);

  // Babylon GUI 的 padding 会连同边框/背景一起内缩，因此内边距必须设在透明内层容器上
  const content = new Rectangle("scoreTooltipContent");
  content.width = "100%";
  content.thickness = 0;
  content.background = "transparent";
  content.setPadding("14px", "18px", "14px", "18px");
  content.adaptHeightToChildren = true;
  box.addControl(content);

  const stack = new StackPanel("scoreTooltipStack");
  stack.isVertical = true;
  stack.width = "100%";
  stack.spacing = 6;
  content.addControl(stack);

  let estimatedHeight = 140;

  const positionAt = (pointerX: number, pointerY: number) => {
    const engine = scene.getEngine();
    const viewW = engine.getRenderWidth(true);
    const viewH = engine.getRenderHeight(true);

    let left = pointerX + CURSOR_OFFSET_X;
    if (left + TOOLTIP_WIDTH + EDGE_MARGIN > viewW) {
      left = pointerX - TOOLTIP_WIDTH - CURSOR_OFFSET_X;
    }
    left = Math.max(EDGE_MARGIN, Math.min(left, viewW - TOOLTIP_WIDTH - EDGE_MARGIN));

    let top = pointerY + CURSOR_OFFSET_Y;
    if (top + estimatedHeight + EDGE_MARGIN > viewH) {
      top = viewH - estimatedHeight - EDGE_MARGIN;
    }
    top = Math.max(EDGE_MARGIN, top);

    box.left = `${Math.round(left)}px`;
    box.top = `${Math.round(top)}px`;
  };

  return {
    show(payload, t, pointerX, pointerY) {
      stack.clearControls();

      const header = new Grid("scoreTooltipHeader");
      header.width = "100%";
      header.height = `${TOOLTIP_HEADER_HEIGHT}px`;
      header.addColumnDefinition(0.65);
      header.addColumnDefinition(0.35);
      header.addRowDefinition(1);

      const shipText = new TextBlock("scoreTooltipShip", payload.shipName);
      shipText.fontFamily = RESULT_FONT_FAMILY;
      shipText.fontSize = 14;
      shipText.fontWeight = "700";
      shipText.color = "#eaf5ff";
      shipText.textHorizontalAlignment = TextBlock.HORIZONTAL_ALIGNMENT_LEFT;
      shipText.textVerticalAlignment = TextBlock.VERTICAL_ALIGNMENT_CENTER;
      header.addControl(shipText, 0, 0);

      const subText = makeText("scoreTooltipSub", t("battleRecord.scoreDetailTitle"), "rgba(148,198,234,0.75)", 12, "600");
      subText.width = "100%";
      subText.height = "100%";
      subText.textHorizontalAlignment = TextBlock.HORIZONTAL_ALIGNMENT_RIGHT;
      header.addControl(subText, 0, 1);
      stack.addControl(header);

      const topDivider = new Rectangle("scoreTooltipDivTop");
      topDivider.width = "100%";
      topDivider.height = "1px";
      topDivider.thickness = 0;
      topDivider.background = "rgba(125,180,220,0.22)";
      stack.addControl(topDivider);

      stack.addControl(buildItemsGrid(payload.breakdown.items, t));

      const bottomDivider = new Rectangle("scoreTooltipDivBot");
      bottomDivider.width = "100%";
      bottomDivider.height = "1px";
      bottomDivider.thickness = 0;
      bottomDivider.background = "rgba(125,180,220,0.22)";
      stack.addControl(bottomDivider);

      const totalRow = new Grid("scoreTooltipTotal");
      totalRow.width = "100%";
      totalRow.height = `${TOOLTIP_TOTAL_HEIGHT}px`;
      totalRow.addColumnDefinition(0.5);
      totalRow.addColumnDefinition(0.5);
      totalRow.addRowDefinition(1);

      const totalLabel = makeText("scoreTooltipTotalLabel", t("battleRecord.scoreTotal"), "#dbeefe", 14, "700");
      totalLabel.width = "100%";
      totalLabel.height = "100%";
      totalLabel.textHorizontalAlignment = TextBlock.HORIZONTAL_ALIGNMENT_LEFT;
      totalRow.addControl(totalLabel, 0, 0);

      const totalVal = makeText("scoreTooltipTotalVal", `${payload.score.score} (${payload.score.grade})`, payload.score.color, 15, "800");
      totalVal.width = "100%";
      totalVal.height = "100%";
      totalVal.textHorizontalAlignment = TextBlock.HORIZONTAL_ALIGNMENT_RIGHT;
      totalRow.addControl(totalVal, 0, 1);
      stack.addControl(totalRow);

      estimatedHeight = TOOLTIP_PADDING_V + TOOLTIP_HEADER_HEIGHT + TOOLTIP_TOTAL_HEIGHT + payload.breakdown.items.length * TOOLTIP_ROW_HEIGHT + 30;
      positionAt(pointerX, pointerY);
      box.isVisible = true;
    },
    move(pointerX, pointerY) {
      if (!box.isVisible) return;
      positionAt(pointerX, pointerY);
    },
    hide() {
      box.isVisible = false;
    },
  };
}
