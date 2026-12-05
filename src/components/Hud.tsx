import { useEffect, useRef } from "react";
import type { Scene } from "@babylonjs/core";
import { Button, Control, StackPanel, TextBlock } from "@babylonjs/gui";
import { useTranslation } from "react-i18next";
import { getGameSpeed, setGameSpeed } from "../game/Game";
import { acquireGuiLayer } from "../babylon/gui";

export interface HudProps {
  scene: Scene | null;
  allow2x?: boolean;
}

// 工厂函数：统一创建带对齐样式的 TextBlock
function makeTextBlock(
  name: string,
  color: string,
  fontWeight: string,
  fontSize: number,
  align: "left" | "right" | "center",
  vertical: "top" | "center" | "bottom",
  left: string | number,
  top: string | number,
  width: string,
  height: number,
): TextBlock {
  const tb = new TextBlock(name);
  tb.color = color;
  tb.fontFamily = "system-ui, sans-serif";
  tb.fontWeight = fontWeight;
  tb.fontSize = fontSize;
  tb.textHorizontalAlignment =
    align === "left"
      ? TextBlock.HORIZONTAL_ALIGNMENT_LEFT
      : align === "right"
        ? TextBlock.HORIZONTAL_ALIGNMENT_RIGHT
        : TextBlock.HORIZONTAL_ALIGNMENT_CENTER;
  tb.textVerticalAlignment =
    vertical === "top"
      ? TextBlock.VERTICAL_ALIGNMENT_TOP
      : vertical === "bottom"
        ? TextBlock.VERTICAL_ALIGNMENT_BOTTOM
        : TextBlock.VERTICAL_ALIGNMENT_CENTER;
  tb.horizontalAlignment =
    align === "left"
      ? TextBlock.HORIZONTAL_ALIGNMENT_LEFT
      : align === "right"
        ? TextBlock.HORIZONTAL_ALIGNMENT_RIGHT
        : TextBlock.HORIZONTAL_ALIGNMENT_CENTER;
  tb.verticalAlignment =
    vertical === "top"
      ? TextBlock.VERTICAL_ALIGNMENT_TOP
      : vertical === "bottom"
        ? TextBlock.VERTICAL_ALIGNMENT_BOTTOM
        : TextBlock.VERTICAL_ALIGNMENT_CENTER;
  tb.left = typeof left === "number" ? `${left}px` : left;
  tb.top = typeof top === "number" ? `${top}px` : top;
  tb.width = width;
  tb.height = `${height}px`;
  return tb;
}

// 全屏 HUD：用 Babylon GUI（AdvancedDynamicTexture + TextBlock）替代原 Canvas 贴图
export default function Hud({ scene, allow2x }: HudProps) {
  const { t } = useTranslation();
  const titleRef = useRef<TextBlock | null>(null);
  const weaponRef = useRef<TextBlock | null>(null);
  const selectionHintRef = useRef<TextBlock | null>(null);
  const speedBtnRef = useRef<Button | null>(null);

  useEffect(() => {
    if (!scene) return;
    const layer = acquireGuiLayer(scene, "hud");
    const root = layer.container;

    const title = makeTextBlock("hudTitle", "#b4d7f5", "600", 15, "left", "top", 22, 32, "20%", 20);
    root.addControl(title);
    titleRef.current = title;

    const weapon = makeTextBlock("hudWeapon", "#8cb4cd", "400", 13, "right", "top", -22, 32, "55%", 20);
    root.addControl(weapon);
    weaponRef.current = weapon;

    // 右上角帧率显示：节流刷新，避免每帧触发 GUI 纹理重绘
    const fpsBlock = makeTextBlock("hudFps", "#8ce0b0", "500", 12, "right", "top", -22, 12, "120px", 18);
    const engine = scene.getEngine();
    let lastFps = -1;
    let lastTick = 0;
    fpsBlock.text = `${Math.round(engine.getFps())} FPS`;
    root.addControl(fpsBlock);
    const fpsObserver = scene.onAfterRenderObservable.add(() => {
      const now = performance.now();
      if (now - lastTick < 300) return;
      lastTick = now;
      const fps = Math.round(engine.getFps());
      if (fps !== lastFps) {
        lastFps = fps;
        fpsBlock.text = `${fps} FPS`;
      }
    });

    const selectionHint = makeTextBlock("hudSelectionHint", "rgba(180,215,245,0.7)", "400", 13, "left", "bottom", 22, -18, "70%", 18);
    root.addControl(selectionHint);
    selectionHintRef.current = selectionHint;

    // [2x] 小按钮：贴在标题（占40%宽度）后面，仅在 allow2x 为 true 时显示
    const speedStack = new StackPanel("speedStack");
    speedStack.isVertical = true;
    speedStack.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    speedStack.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    speedStack.left = "16%";
    speedStack.top = "26px";
    root.addControl(speedStack);

    const speedBtn = new Button("speedBtn");
    speedBtn.width = "52px";
    speedBtn.height = "26px";
    speedBtn.color = "white";
    speedBtn.background = "rgba(48,120,190,0.5)";
    speedBtn.cornerRadius = 4;
    speedBtn.thickness = 1;
    speedBtn.isPointerBlocker = true;
    speedBtn.isVisible = allow2x === true;
    const speedLabel = new TextBlock("speedBtnLabel", "[2x]");
    speedLabel.color = "white";
    speedLabel.fontSize = 14;
    speedLabel.textHorizontalAlignment = TextBlock.HORIZONTAL_ALIGNMENT_CENTER;
    speedLabel.textVerticalAlignment = TextBlock.VERTICAL_ALIGNMENT_CENTER;
    speedBtn.addControl(speedLabel);
    speedBtn.onPointerUpObservable.add(() => {
      const next = getGameSpeed() === 1 ? 2 : 1;
      setGameSpeed(next);
      speedLabel.text = `[${next}x]`;
    });
    speedStack.addControl(speedBtn);
    speedBtnRef.current = speedBtn;

    return () => {
      scene.onAfterRenderObservable.remove(fpsObserver);
      layer.dispose();
      titleRef.current = null;
      weaponRef.current = null;
      selectionHintRef.current = null;
      speedBtnRef.current = null;
    };
  }, [scene]);

  // allow2x 变化时只更新按钮可见性，不重建整个 HUD（避免文本消失）
  useEffect(() => {
    if (speedBtnRef.current) {
      speedBtnRef.current.isVisible = allow2x === true;
    }
  }, [allow2x]);

  // 根据状态更新文案与可见性（i18n）
  useEffect(() => {
    if (!titleRef.current || !weaponRef.current) return;
    titleRef.current.text = t("hud.title");
    weaponRef.current.text = t("hud.weaponInfo");
    if (selectionHintRef.current) selectionHintRef.current.text = t("hud.selectionHint");
  }, [t]);

  return null;
}
