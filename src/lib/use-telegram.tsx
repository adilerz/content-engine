"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { usePathname } from "next/navigation";

export type TelegramWebApp = {
  initData: string;
  platform?: string;
  version?: string;
  isFullscreen?: boolean;
  isVersionAtLeast?: (version: string) => boolean;
  ready: () => void;
  expand: () => void;
  requestFullscreen?: () => void;
  onEvent?: (event: string, callback: () => void) => void;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
  disableVerticalSwipes?: () => void;
  BackButton?: {
    show: () => void;
    hide: () => void;
    onClick: (callback: () => void) => void;
    offClick: (callback: () => void) => void;
  };
  HapticFeedback?: {
    impactOccurred: (style: "light" | "medium" | "heavy" | "rigid" | "soft") => void;
    notificationOccurred: (type: "error" | "success" | "warning") => void;
  };
};

declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebApp };
  }
}

export type TelegramStatus = "connecting" | "ready" | "outside";

const BACKGROUND = "#0b0c0f";
const CONNECT_TIMEOUT_MS = 2500;

type TelegramState = { initData: string; status: TelegramStatus };

const TelegramContext = createContext<TelegramState>({ initData: "", status: "connecting" });

let configured = false;

function mark(webApp: TelegramWebApp) {
  const root = document.documentElement;
  root.dataset.tgFullscreen = webApp.isFullscreen ? "true" : "false";
  root.dataset.tgPlatform = webApp.platform || "unknown";
}

function goFullscreen(webApp: TelegramWebApp) {
  if (webApp.isFullscreen) return;
  if (webApp.isVersionAtLeast && !webApp.isVersionAtLeast("8.0")) return;
  try {
    webApp.requestFullscreen?.();
  } catch {
    webApp.expand();
  }
}

function configure(webApp: TelegramWebApp) {
  if (configured) return;
  configured = true;
  webApp.ready();
  webApp.expand();
  webApp.disableVerticalSwipes?.();
  webApp.setHeaderColor?.(BACKGROUND);
  webApp.setBackgroundColor?.(BACKGROUND);
  webApp.onEvent?.("fullscreenChanged", () => mark(webApp));
  webApp.onEvent?.("fullscreenFailed", () => {
    mark(webApp);
    webApp.expand();
  });
  goFullscreen(webApp);
  mark(webApp);
  const retry = () => {
    goFullscreen(webApp);
    window.setTimeout(() => mark(webApp), 400);
  };
  window.addEventListener("pointerdown", retry, { once: true });
}

export function TelegramProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<TelegramState>({ initData: "", status: "connecting" });

  useEffect(() => {
    let timer: number | undefined;
    let cancelled = false;
    const startedAt = Date.now();

    const attempt = () => {
      if (cancelled) return;
      const webApp = window.Telegram?.WebApp;
      if (webApp?.initData) {
        configure(webApp);
        setState({ initData: webApp.initData, status: "ready" });
        return;
      }
      if (Date.now() - startedAt >= CONNECT_TIMEOUT_MS) {
        setState({ initData: "", status: "outside" });
        return;
      }
      timer = window.setTimeout(attempt, 50);
    };

    attempt();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  return <TelegramContext.Provider value={state}>{children}</TelegramContext.Provider>;
}

export function useTelegram() {
  const { initData, status } = useContext(TelegramContext);
  const pathname = usePathname() || "/";
  const projectId = useMemo(() => {
    const match = pathname.match(/^\/projects\/([^/]+)/);
    return match ? decodeURIComponent(match[1]) : "content-engine";
  }, [pathname]);
  return { initData, status, projectId };
}
