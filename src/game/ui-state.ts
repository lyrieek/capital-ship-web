// UI 阻塞计数：模态/遮罩打开时，场景级指针输入应暂停，避免「点 UI 也选了船」。
// 用计数而不是布尔值，允许多个 UI 同时声明阻塞。
let blockers = 0;
let hudHoverCount = 0;
let middleOrbitDragging = false;

export function pushUiBlocker(): void {
  blockers += 1;
}

export function popUiBlocker(): void {
  blockers = Math.max(0, blockers - 1);
}

export function isUiBlocking(): boolean {
  return blockers > 0;
}

export function setHudControlHovered(hovered: boolean): void {
  hudHoverCount = hovered ? hudHoverCount + 1 : Math.max(0, hudHoverCount - 1);
}

export function resetHudControlHovered(): void {
  hudHoverCount = 0;
}

export function isHudControlHovered(): boolean {
  return hudHoverCount > 0;
}

export function setMiddleOrbitDragging(dragging: boolean): void {
  middleOrbitDragging = dragging;
}

export function isMiddleOrbitDragging(): boolean {
  return middleOrbitDragging;
}
