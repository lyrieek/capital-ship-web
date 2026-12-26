// 海军造船局 Babylon GUI 基础控件工厂（确保所有水平 StackPanel 子项使用显式像素宽度，零布局警告）。
import { Button, Control, Slider, StackPanel, TextBlock } from "@babylonjs/gui";

export interface SliderControlHandle {
  sync(value: number): void;
  setEnabled(enabled: boolean): void;
}

export function makeLabel(text: string, color = "#cfe4f7", fontSize = 13, height = 20, bold = false): TextBlock {
  const block = new TextBlock();
  block.text = text;
  block.color = color;
  block.fontSize = fontSize;
  block.fontWeight = bold ? "600" : "400";
  block.height = `${height}px`;
  block.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  return block;
}

export function makeSectionHeader(title: string): TextBlock {
  const header = makeLabel(title, "#7cc4ff", 13, 24, true);
  header.paddingTop = "6px";
  return header;
}

export function makePillButton(name: string, label: string, widthPx: number, height = 28): Button {
  const btn = Button.CreateSimpleButton(name, label);
  btn.width = `${widthPx}px`;
  btn.height = `${height}px`;
  btn.cornerRadius = 6;
  btn.thickness = 1;
  btn.fontSize = 12;
  btn.color = "#d8e9f8";
  btn.background = "rgba(25, 48, 70, 0.82)";
  btn.hoverCursor = "pointer";
  if (btn.textBlock) {
    btn.textBlock.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    btn.textBlock.textWrapping = false;
  }
  return btn;
}

export function styleSelectableButton(btn: Button, active: boolean, accent = "rgba(44, 118, 178, 0.94)"): void {
  btn.background = active ? accent : "rgba(22, 42, 62, 0.8)";
  btn.color = active ? "#ffffff" : "#b8d2ea";
  btn.thickness = active ? 1.5 : 1;
}

export function setButtonEnabled(btn: Button, enabled: boolean): void {
  btn.isEnabled = enabled;
  btn.alpha = enabled ? 1 : 0.42;
}

export function makeRow(name: string, widthPx: number, height = 28, spacing = 6): StackPanel {
  const row = new StackPanel(name);
  row.isVertical = false;
  row.width = `${widthPx}px`;
  row.height = `${height}px`;
  row.spacing = spacing;
  return row;
}

export function addSliderControl(
  stack: StackPanel,
  options: {
    name: string;
    label: string;
    widthPx: number;
    min: number;
    max: number;
    step: number;
    initialValue: number;
    format: (value: number) => string;
    isSyncing: () => boolean;
    onChange: (value: number) => void;
  },
): SliderControlHandle {
  const valueWidth = 74;
  const titleWidth = Math.max(80, options.widthPx - valueWidth);
  const header = makeRow(`${options.name}Header`, options.widthPx, 19, 0);
  const title = makeLabel(options.label, "#cfe4f7", 12, 19);
  title.width = `${titleWidth}px`;
  const valueLabel = makeLabel(options.format(options.initialValue), "#8ce0b0", 12, 19, true);
  valueLabel.width = `${valueWidth}px`;
  valueLabel.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  header.addControl(title);
  header.addControl(valueLabel);
  stack.addControl(header);

  const slider = new Slider(`${options.name}Slider`);
  slider.minimum = options.min;
  slider.maximum = options.max;
  slider.step = options.step;
  slider.value = options.initialValue;
  slider.height = "18px";
  slider.width = `${options.widthPx}px`;
  slider.color = "#5fb5ff";
  slider.background = "#1d3347";
  slider.borderColor = "#355a7a";
  slider.isThumbCircle = true;
  slider.thumbWidth = "14px";
  slider.onValueChangedObservable.add((val) => {
    const snapped = Math.round(val / options.step) * options.step;
    const clamped = Math.min(options.max, Math.max(options.min, snapped));
    valueLabel.text = options.format(clamped);
    if (!options.isSyncing()) {
      options.onChange(clamped);
    }
  });
  stack.addControl(slider);

  return {
    sync(value: number) {
      if (Math.abs(slider.value - value) > options.step * 0.25) {
        slider.value = value;
      }
      valueLabel.text = options.format(value);
    },
    setEnabled(enabled: boolean) {
      slider.isEnabled = enabled;
      slider.alpha = enabled ? 1 : 0.4;
      header.alpha = enabled ? 1 : 0.45;
    },
  };
}
