import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import en from "./locales/en.json";
import zh from "./locales/zh.json";

function detectInitialLanguage(): "zh" | "en" {
  const nav = globalThis.navigator;
  const preferred = (nav?.languages?.[0] ?? nav?.language ?? "").toLowerCase();
  return preferred === "zh" || preferred.startsWith("zh-") || preferred.startsWith("zh_") ? "zh" : "en";
}

i18n.use(initReactI18next).init({
  lng: detectInitialLanguage(),
  fallbackLng: "en",
  debug: true,
  resources: {
    en: { translation: en },
    zh: { translation: zh },
  },
});
