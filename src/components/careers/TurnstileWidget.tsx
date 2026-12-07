"use client";

import { useEffect, useRef, useState } from "react";

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string;
          theme?: "light" | "dark" | "auto";
          size?: "normal" | "compact" | "flexible";
          appearance?: "always" | "execute" | "interaction-only";
          callback?: (token: string) => void;
          "expired-callback"?: () => void;
          "error-callback"?: (errorCode?: string) => void;
        }
      ) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId: string) => void;
    };
  }
}

const TURNSTILE_SCRIPT_SRC =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

let scriptPromise: Promise<void> | null = null;

function loadTurnstileScript(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (window.turnstile) return Promise.resolve();
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${TURNSTILE_SCRIPT_SRC}"]`
    );
    if (existing) {
      if (window.turnstile) {
        resolve();
        return;
      }
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener(
        "error",
        () => {
          scriptPromise = null;
          reject(new Error("Failed to load Cloudflare Turnstile."));
        },
        { once: true }
      );
      return;
    }

    const script = document.createElement("script");
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      scriptPromise = null;
      reject(new Error("Failed to load Cloudflare Turnstile."));
    };
    document.head.appendChild(script);
  });

  return scriptPromise;
}

export default function TurnstileWidget({
  siteKey,
  resetCounter,
  onTokenChange,
  onExpired,
  onError,
}: {
  siteKey: string;
  resetCounter: number;
  onTokenChange: (token: string) => void;
  onExpired?: () => void;
  onError?: (message: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [hasWidgetError, setHasWidgetError] = useState(false);

  const onTokenRef = useRef(onTokenChange);
  const onExpiredRef = useRef(onExpired);
  const onErrorRef = useRef(onError);

  onTokenRef.current = onTokenChange;
  onExpiredRef.current = onExpired;
  onErrorRef.current = onError;

  useEffect(() => {
    if (!siteKey) return;
    let cancelled = false;

    loadTurnstileScript()
      .then(() => {
        if (cancelled || !containerRef.current || !window.turnstile) return;

        // Avoid double-rendering if a widget already exists in this container
        if (widgetIdRef.current) {
          try {
            window.turnstile.remove(widgetIdRef.current);
          } catch {
            // ignore stale widget cleanup errors
          }
          widgetIdRef.current = null;
        }

        setLoadFailed(false);
        setHasWidgetError(false);
        widgetIdRef.current = window.turnstile.render(containerRef.current, {
          sitekey: siteKey,
          theme: "light",
          size: "flexible",
          appearance: "always",
          callback: (token: string) => {
            setHasWidgetError(false);
            onTokenRef.current(token);
          },
          "expired-callback": () => {
            onTokenRef.current("");
            onExpiredRef.current?.();
          },
          "error-callback": (errorCode?: string) => {
            setHasWidgetError(true);
            onTokenRef.current("");
            if (errorCode === "110200") {
              onErrorRef.current?.(
                "Domain not authorized for Cloudflare Turnstile (110200). Add this hostname (e.g. localhost) under Hostname Management in Cloudflare Dashboard."
              );
              return;
            }
            onErrorRef.current?.(
              errorCode
                ? `Security verification failed (${errorCode}). Please retry the check.`
                : "Security verification failed. Please retry the check."
            );
          },
        });
      })
      .catch(() => {
        if (!cancelled) {
          setLoadFailed(true);
          onTokenRef.current("");
          onErrorRef.current?.(
            "Unable to load security verification widget. Please disable blockers or refresh."
          );
        }
      });

    return () => {
      cancelled = true;
      onTokenRef.current("");
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // ignore cleanup errors
        }
        widgetIdRef.current = null;
      }
    };
  }, [siteKey]);

  useEffect(() => {
    if (resetCounter === 0) return;
    onTokenRef.current("");
    if (widgetIdRef.current && window.turnstile) {
      try {
        window.turnstile.reset(widgetIdRef.current);
      } catch {
        // ignore reset error if widget was unmounted
      }
    }
  }, [resetCounter]);

  if (!siteKey) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
        Security verification is not configured. Please contact support.
      </div>
    );
  }

  const handleManualRetry = () => {
    setHasWidgetError(false);
    onTokenRef.current("");
    if (widgetIdRef.current && window.turnstile) {
      try {
        window.turnstile.reset(widgetIdRef.current);
      } catch {
        // ignore reset error
      }
    }
  };

  return (
    <div className="space-y-1.5">
      <div ref={containerRef} className="min-h-[65px] w-full overflow-hidden rounded-xl" />
      {(loadFailed || hasWidgetError) && (
        <div className="flex items-center justify-between gap-2">
          {loadFailed && (
            <p className="text-[11px] font-medium text-red-600">
              Security widget failed to load. Disable blockers or retry.
            </p>
          )}
          {hasWidgetError && !loadFailed && (
            <button
              type="button"
              onClick={handleManualRetry}
              className="text-[11px] font-semibold text-brand-orange hover:underline"
            >
              Retry security check
            </button>
          )}
        </div>
      )}
    </div>
  );
}
