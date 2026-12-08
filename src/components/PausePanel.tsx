import { useEffect, useId, useRef } from "react";
import type { Scene } from "@babylonjs/core";
import { Control, Grid, Rectangle, StackPanel, TextBlock } from "@babylonjs/gui";
import { useTranslation } from "react-i18next";
import { acquireGuiLayer } from "../babylon/gui";
import { popUiBlocker, pushUiBlocker } from "../game/ui-state";
import { createModalShell, makeActionButton, makeMetaChip, PLAY_ICON_URL, PORT_ICON_URL, REMATCH_ICON_URL } from "./battle-modal-ui";
import { createBattleResultAnimator, type BattleResultAnimator } from "./battle-result-anim";
import { makeText, RESULT_FONT_FAMILY, type Translate } from "./battle-result-table";

const PANEL_WIDTH = 720;
const SHORTCUT_ROW_HEIGHT = 30;
const SHORTCUT_ROW_GAP = 4;

const SHORTCUT_KEYS = [
  "select",
  "multiSelect",
  "move",
  "attack",
  "torpedo",
  "autoTorpedo",
  "selectTeam",
  "pan",
  "zoom",
  "tilt",
  "rotate",
  "shipCam",
  "headingMode",
  "pause",
  "toggleHeader",
] as const;

export interface PausePanelProps {
  scene: Scene | null;
  open: boolean;
  subtitle?: string;
  onResume: () => void;
  onRestart: () => void;
  onReturnToPort: () => void;
}

interface PausePanelRefs {
  backdrop: Rectangle;
  panel: Rectangle;
  badge: TextBlock;
  title: TextBlock;
  metaRow: StackPanel;
  shortcutsTitle: TextBlock;
  shortcutsList: StackPanel;
  footer: StackPanel;
  restartLabel: TextBlock;
  resumeLabel: TextBlock;
  portLabel: TextBlock;
  animator: BattleResultAnimator;
}

function makeShortcutRow(index: number, keyLabel: string, description: string): Rectangle {
  const row = new Rectangle(`pauseShortcutRow_${index}`);
  row.width = "100%";
  row.height = `${SHORTCUT_ROW_HEIGHT}px`;
  row.cornerRadius = 6;
  row.thickness = 0;
  row.background = index % 2 === 0 ? "rgba(12,34,56,0.52)" : "rgba(8,24,40,0.34)";
  row.paddingLeft = "10px";
  row.paddingRight = "10px";

  const grid = new Grid(`pauseShortcutGrid_${index}`);
  grid.width = "100%";
  grid.height = "100%";
  grid.addColumnDefinition(0.32);
  grid.addColumnDefinition(0.68);
  row.addControl(grid);

  const keyBox = new Rectangle(`pauseShortcutKeyBox_${index}`);
  keyBox.height = "22px";
  keyBox.cornerRadius = 5;
  keyBox.thickness = 1;
  keyBox.color = "rgba(125,180,220,0.38)";
  keyBox.background = "rgba(18,48,78,0.88)";
  keyBox.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  keyBox.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  keyBox.adaptWidthToChildren = true;

  const keyText = new TextBlock(`pauseShortcutKey_${index}`, keyLabel);
  keyText.fontFamily = RESULT_FONT_FAMILY;
  keyText.fontSize = 12;
  keyText.fontWeight = "700";
  keyText.color = "#e6f2fb";
  keyText.resizeToFit = true;
  keyText.paddingLeft = "9px";
  keyText.paddingRight = "9px";
  keyText.textVerticalAlignment = TextBlock.VERTICAL_ALIGNMENT_CENTER;
  keyBox.addControl(keyText);
  grid.addControl(keyBox, 0, 0);

  const descText = new TextBlock(`pauseShortcutDesc_${index}`, description);
  descText.fontFamily = RESULT_FONT_FAMILY;
  descText.fontSize = 13;
  descText.fontWeight = "500";
  descText.color = "rgba(216,236,252,0.9)";
  descText.textHorizontalAlignment = TextBlock.HORIZONTAL_ALIGNMENT_LEFT;
  descText.textVerticalAlignment = TextBlock.VERTICAL_ALIGNMENT_CENTER;
  descText.textWrapping = false;
  grid.addControl(descText, 0, 1);

  return row;
}

function fillShortcuts(list: StackPanel, t: Translate): Rectangle[] {
  list.clearControls();
  const rows: Rectangle[] = [];
  SHORTCUT_KEYS.forEach((keyId, index) => {
    const row = makeShortcutRow(index, t(`pausePanel.shortcuts.${keyId}.key`), t(`pausePanel.shortcuts.${keyId}.desc`));
    list.addControl(row);
    rows.push(row);
  });
  return rows;
}

function buildPausePanelRefs(
  scene: Scene,
  root: Control & { addControl: (control: Control) => void },
  onResume: () => void,
  onRestart: () => void,
  onReturnToPort: () => void,
  getRows: () => readonly Control[],
): PausePanelRefs {
  const { backdrop, panel, accentBar, stack } = createModalShell(root, "pausePanel", PANEL_WIDTH);
  panel.color = "rgba(124,196,255,0.52)";
  accentBar.background = "#7cc4ff";

  const badge = makeText("pausePanelBadge", "", "rgba(148,198,234,0.76)", 12, "700");
  badge.height = "18px";
  stack.addControl(badge);

  const titleBlock = makeText("pausePanelTitle", "", "#e6f2fb", 28, "800");
  titleBlock.height = "36px";
  titleBlock.shadowBlur = 14;
  titleBlock.shadowColor = "rgba(80,175,255,0.45)";
  stack.addControl(titleBlock);

  const metaRow = new StackPanel("pausePanelMetaRow");
  metaRow.isVertical = false;
  metaRow.spacing = 10;
  metaRow.height = "30px";
  metaRow.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  metaRow.adaptWidthToChildren = true;
  stack.addControl(metaRow);

  const divider = new Rectangle("pausePanelDivider");
  divider.width = "100%";
  divider.height = "1px";
  divider.thickness = 0;
  divider.background = "rgba(125,180,220,0.2)";
  stack.addControl(divider);

  const shortcutsHost = new Rectangle("pausePanelShortcutsHost");
  shortcutsHost.width = "100%";
  shortcutsHost.cornerRadius = 12;
  shortcutsHost.thickness = 1;
  shortcutsHost.color = "rgba(125,180,220,0.22)";
  shortcutsHost.background = "rgba(3,12,22,0.68)";
  shortcutsHost.setPadding("16px", "18px", "16px", "18px");
  shortcutsHost.adaptHeightToChildren = true;
  stack.addControl(shortcutsHost);

  const shortcutsWrap = new StackPanel("pausePanelShortcutsWrap");
  shortcutsWrap.isVertical = true;
  shortcutsWrap.spacing = 10;
  shortcutsWrap.width = "100%";
  shortcutsHost.addControl(shortcutsWrap);

  const shortcutsTitle = makeText("pausePanelShortcutsTitle", "", "#9ed2f8", 16, "700");
  shortcutsTitle.textHorizontalAlignment = TextBlock.HORIZONTAL_ALIGNMENT_LEFT;
  shortcutsTitle.paddingLeft = "10px";
  shortcutsTitle.paddingTop = "2px";
  shortcutsTitle.paddingBottom = "2px";
  shortcutsTitle.height = "28px";
  shortcutsWrap.addControl(shortcutsTitle);

  const shortcutsList = new StackPanel("pausePanelShortcutsList");
  shortcutsList.isVertical = true;
  shortcutsList.spacing = SHORTCUT_ROW_GAP;
  shortcutsList.width = "100%";
  shortcutsWrap.addControl(shortcutsList);

  const footer = new StackPanel("pausePanelFooter");
  footer.isVertical = false;
  footer.spacing = 14;
  footer.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  footer.height = "46px";
  footer.paddingTop = "4px";
  footer.adaptWidthToChildren = true;
  stack.addControl(footer);

  const restartBtn = makeActionButton("pausePanelRestart", REMATCH_ICON_URL, false);
  restartBtn.button.onPointerUpObservable.add(onRestart);
  footer.addControl(restartBtn.button);

  const resumeBtn = makeActionButton("pausePanelResume", PLAY_ICON_URL, true);
  resumeBtn.button.onPointerUpObservable.add(onResume);
  footer.addControl(resumeBtn.button);

  const portBtn = makeActionButton("pausePanelReturnPort", PORT_ICON_URL, false);
  portBtn.button.onPointerUpObservable.add(onReturnToPort);
  footer.addControl(portBtn.button);

  const animator = createBattleResultAnimator(scene, { backdrop, panel, footer, getRows });

  return {
    backdrop,
    panel,
    badge,
    title: titleBlock,
    metaRow,
    shortcutsTitle,
    shortcutsList,
    footer,
    restartLabel: restartBtn.labelBlock,
    resumeLabel: resumeBtn.labelBlock,
    portLabel: portBtn.labelBlock,
    animator,
  };
}

/**
 * 战斗暂停面板：使用 Babylon GUI 原生控件，沿用结算面板的顶部掉落入场动画，
 * 展示全部游戏快捷键说明，并提供重新开始与回港按钮。
 */
export default function PausePanel({ scene, open, subtitle = "", onResume, onRestart, onReturnToPort }: PausePanelProps) {
  const { t } = useTranslation();
  const id = useId();
  const latestRef = useRef({ onResume, onRestart, onReturnToPort });
  const refsRef = useRef<PausePanelRefs | null>(null);
  const rowControlsRef = useRef<Rectangle[]>([]);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    latestRef.current = { onResume, onRestart, onReturnToPort };
  }, [onResume, onRestart, onReturnToPort]);

  useEffect(() => {
    if (!open) return;
    pushUiBlocker();
    return () => popUiBlocker();
  }, [open]);

  useEffect(() => {
    if (!scene) return;
    const layer = acquireGuiLayer(scene, "modal");
    const refs = buildPausePanelRefs(
      scene,
      layer.container,
      () => latestRef.current.onResume(),
      () => latestRef.current.onRestart(),
      () => latestRef.current.onReturnToPort(),
      () => rowControlsRef.current,
    );
    refsRef.current = refs;

    return () => {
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
    if (!open) {
      refs.animator.stop();
      rowControlsRef.current = [];
      return;
    }

    refs.badge.text = t("pausePanel.badge");
    refs.title.text = t("pausePanel.title");
    refs.shortcutsTitle.text = t("pausePanel.shortcutsTitle");
    refs.restartLabel.text = t("pausePanel.restart");
    refs.resumeLabel.text = t("pausePanel.resume");
    refs.portLabel.text = t("pausePanel.returnToPort");

    refs.metaRow.clearControls();
    if (subtitle) refs.metaRow.addControl(makeMetaChip("pausePanelMapChip", subtitle));
    refs.metaRow.addControl(makeMetaChip("pausePanelResumeChip", t("pausePanel.resumeHint")));

    rowControlsRef.current = fillShortcuts(refs.shortcutsList, t);

    if (justOpened) {
      refs.animator.start();
    }
  }, [scene, open, subtitle, t]);

  return null;
}
