// 战场 HUD 轻量 Toast 状态（供快捷键提示、操作反馈使用，支持按 key 节流且不延长已显示 toast 的消失时间）

export interface HudToastOptions {
  /** 节流标识：同一标识在 throttleMs 内只触发一次 */
  throttleKey?: string;
  /** 节流间隔（毫秒） */
  throttleMs?: number;
  /** 本次 toast 持续显示时长（毫秒，默认 2400ms） */
  durationMs?: number;
}

export interface ActiveHudToast {
  messageKey: string;
  alpha: number;
}

const DEFAULT_DURATION_MS = 2400;
const FADE_OUT_MS = 400;

interface ToastEntry {
  messageKey: string;
  expiresAt: number;
}

let activeToast: ToastEntry | null = null;
const lastTriggeredAt = new Map<string, number>();

export function showHudToast(messageKey: string, options: HudToastOptions = {}): boolean {
  const now = performance.now();
  const { throttleKey, throttleMs = 0, durationMs = DEFAULT_DURATION_MS } = options;

  if (throttleKey && throttleMs > 0) {
    const prev = lastTriggeredAt.get(throttleKey);
    if (prev !== undefined && now - prev < throttleMs) {
      return false;
    }
    lastTriggeredAt.set(throttleKey, now);
  }

  activeToast = {
    messageKey,
    expiresAt: now + Math.max(FADE_OUT_MS, durationMs),
  };
  return true;
}

export function getActiveHudToast(now = performance.now()): ActiveHudToast | null {
  if (!activeToast) return null;
  const remaining = activeToast.expiresAt - now;
  if (remaining <= 0) {
    activeToast = null;
    return null;
  }
  const alpha = remaining < FADE_OUT_MS ? Math.max(0, remaining / FADE_OUT_MS) : 1;
  return { messageKey: activeToast.messageKey, alpha };
}

export function clearHudToast(resetThrottle = false): void {
  activeToast = null;
  if (resetThrottle) {
    lastTriggeredAt.clear();
  }
}
