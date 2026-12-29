// 海军造船局独立路由宿主（极薄 Canvas 壳层，零 React UI 面板，核心逻辑全在纯 Babylon 控制器 shipyard-controller.ts）。
import { useEffect, useRef, type ChangeEvent } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { usePreventContextMenu } from "../hooks/use-prevent-context-menu";
import { mountShipyardController, type ShipyardControllerHandle } from "./shipyard-controller";
import "../playground/playground.css";

export default function ShipyardPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const controllerRef = useRef<ShipyardControllerHandle | null>(null);
  const translateRef = useRef(t);
  translateRef.current = t;
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  usePreventContextMenu(canvasRef);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctrl = mountShipyardController({
      canvas,
      t: (key, opts) => translateRef.current(key, opts),
      onRequestFileImport: () => fileInputRef.current?.click(),
      onSeaTrial: (classId) => navigateRef.current(`/ship?class=${encodeURIComponent(classId)}`),
    });
    controllerRef.current = ctrl;
    return () => {
      controllerRef.current = null;
      ctrl.dispose();
    };
  }, []);

  useEffect(() => {
    controllerRef.current?.refreshLanguage();
  }, [i18n.language, t]);

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    file
      .text()
      .then((text) => controllerRef.current?.importJsonText(text))
      .catch(() => null);
  };

  return (
    <div className="playground">
      <div className="playground-body">
        <section className="playground-preview">
          <canvas ref={canvasRef} className="playground-canvas" />
          <input ref={fileInputRef} type="file" accept=".json,application/json" style={{ display: "none" }} onChange={handleFileChange} />
        </section>
      </div>
    </div>
  );
}
