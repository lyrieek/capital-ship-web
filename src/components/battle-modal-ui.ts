import { Button, Control, Image as GuiImage, Rectangle, StackPanel, TextBlock } from "@babylonjs/gui";
import { RESULT_FONT_FAMILY } from "./battle-result-table";

// 矢量 SVG 图标（显式声明宽高，确保 Babylon GUI 绘制到 2D Canvas 时清晰锐利）
export const REMATCH_ICON_URL = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#f4faff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>',
)}`;

export const PORT_ICON_URL = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#cde4f7" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="5" r="2.5"/><line x1="12" y1="7.5" x2="12" y2="21"/><path d="M5 13H2a10 10 0 0 0 20 0h-3"/><line x1="8" y1="11" x2="16" y2="11"/></svg>',
)}`;

export const PLAY_ICON_URL = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#f4faff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="6 4 20 12 6 20 6 4"/></svg>',
)}`;

export function makeMetaChip(name: string, text: string): Rectangle {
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

export function makeActionButton(name: string, iconUrl: string, primary: boolean): { button: Button; labelBlock: TextBlock } {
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

export function createModalShell(
  root: Control & { addControl: (control: Control) => void },
  prefix: string,
  panelWidth: number,
): {
  backdrop: Rectangle;
  panel: Rectangle;
  accentBar: Rectangle;
  stack: StackPanel;
} {
  const backdrop = new Rectangle(`${prefix}Backdrop`);
  backdrop.width = "100%";
  backdrop.height = "100%";
  backdrop.background = "rgba(2,8,16,0.78)";
  backdrop.thickness = 0;
  backdrop.isPointerBlocker = true;
  backdrop.isVisible = false;
  root.addControl(backdrop);

  const panel = new Rectangle(`${prefix}Panel`);
  panel.width = `${panelWidth}px`;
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

  const accentBar = new Rectangle(`${prefix}AccentBar`);
  accentBar.width = "100%";
  accentBar.height = "4px";
  accentBar.thickness = 0;
  accentBar.background = "#7cc4ff";
  accentBar.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  panel.addControl(accentBar);

  const content = new Rectangle(`${prefix}Content`);
  content.width = "100%";
  content.thickness = 0;
  content.background = "transparent";
  content.setPadding("18px", "34px", "18px", "34px");
  content.adaptHeightToChildren = true;
  panel.addControl(content);

  const stack = new StackPanel(`${prefix}Stack`);
  stack.isVertical = true;
  stack.spacing = 8;
  stack.width = "100%";
  content.addControl(stack);

  return { backdrop, panel, accentBar, stack };
}
