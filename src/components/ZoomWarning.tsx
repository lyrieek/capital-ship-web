import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

export interface BrowserZoomState {
  zoomed: boolean;
  percent: number | null;
}

const STANDARD_OS_DPRS = [1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 3];

function isStandardOsDpr(dpr: number): boolean {
  return STANDARD_OS_DPRS.some((std) => Math.abs(dpr - std) <= 0.015);
}

/**
 * 检测浏览器页面缩放是否偏离 100%（区分于操作系统本身的 HiDPI 缩放）：
 * 1. visualViewport.scale != 1：触控板/触屏双指缩放；
 * 2. outerWidth / innerWidth：桌面端 Ctrl + +/- 缩放，并通过纵向视口比例与非标准 DPR 排除侧边 DevTools 误判。
 */
export function detectBrowserZoom(): BrowserZoomState {
  if (globalThis.window === undefined) {
    return { zoomed: false, percent: null };
  }

  const vvScale = globalThis.visualViewport?.scale ?? 1;
  if (Math.abs(vvScale - 1) > 0.02) {
    return { zoomed: true, percent: Math.round(vvScale * 100) };
  }

  const { innerWidth, outerWidth, innerHeight, outerHeight, devicePixelRatio } = globalThis;
  const dpr = devicePixelRatio || 1;
  const nonStandardDpr = !isStandardOsDpr(dpr);

  if (outerWidth > 0 && innerWidth > 0) {
    const widthRatio = outerWidth / innerWidth;
    if (widthRatio < 0.96) {
      return { zoomed: true, percent: Math.round(widthRatio * 100) };
    }
    if (widthRatio > 1.06 && widthRatio < 2.5) {
      const heightDelta = outerHeight - innerHeight;
      const approxHeightZoom = outerHeight / Math.max(1, innerHeight + 90);
      const approxFullZoom = outerHeight / Math.max(1, innerHeight);
      const heightMatches = heightDelta > 80 && (Math.abs(widthRatio - approxHeightZoom) < 0.12 || Math.abs(widthRatio - approxFullZoom) < 0.08);
      if (nonStandardDpr || heightMatches) {
        return { zoomed: true, percent: Math.round(widthRatio * 100) };
      }
    }
  }

  if (nonStandardDpr) {
    return { zoomed: true, percent: dpr < 1 ? Math.round(dpr * 100) : null };
  }

  return { zoomed: false, percent: null };
}

export interface ZoomWarningProps {
  variant: "inline" | "floating";
}

export default function ZoomWarning({ variant }: ZoomWarningProps) {
  const { t } = useTranslation();
  const [zoom, setZoom] = useState<BrowserZoomState>(() => detectBrowserZoom());

  useEffect(() => {
    const refresh = () => {
      const next = detectBrowserZoom();
      setZoom((prev) => (prev.zoomed === next.zoomed && prev.percent === next.percent ? prev : next));
    };

    refresh();
    const vv = globalThis.visualViewport;
    globalThis.addEventListener("resize", refresh);
    globalThis.addEventListener("focus", refresh);
    vv?.addEventListener("resize", refresh);

    return () => {
      globalThis.removeEventListener("resize", refresh);
      globalThis.removeEventListener("focus", refresh);
      vv?.removeEventListener("resize", refresh);
    };
  }, []);

  if (!zoom.zoomed) return null;

  const badgeLabel = zoom.percent === null ? t("zoomWarning.badgeShort") : `${zoom.percent}%`;
  const titleText = zoom.percent === null ? t("zoomWarning.titleUnknown") : t("zoomWarning.title", { percent: zoom.percent });

  return (
    <div className={`zoom-warning zoom-warning-${variant}`}>
      <button type="button" className="zoom-warning-trigger" aria-label={titleText}>
        <svg className="zoom-warning-icon" viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <path
            d="M10 2.4 18.2 16.8a1 1 0 0 1-.87 1.5H2.67a1 1 0 0 1-.87-1.5L10 2.4Z"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinejoin="round"
          />
          <path d="M10 7.6v4.3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="10" cy="14.6" r="1" fill="currentColor" />
        </svg>
        <span className="zoom-warning-label">{badgeLabel}</span>
      </button>
      <div className="zoom-warning-tooltip" role="tooltip">
        <p className="zoom-warning-tooltip-title">{titleText}</p>
        <p className="zoom-warning-tooltip-desc">{t("zoomWarning.hint")}</p>
      </div>
    </div>
  );
}
