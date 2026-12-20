import { useCallback, useEffect, useRef, useState } from "react";
import { rpc, RpcError } from "./rpc";
import { useAppStore } from "@/core/app-store";
import { toast } from "@/shared/ui/toast";

/** Loads data from an RPC method and reloads when deps change. */
export function useRpc<T>(method: string | null, payload?: unknown, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<RpcError | null>(null);
  const [loading, setLoading] = useState(Boolean(method));
  const seq = useRef(0);
  const key = JSON.stringify(payload ?? null);

  const reload = useCallback(async () => {
    if (!method) return;
    const id = ++seq.current;
    setLoading(true);
    try {
      const result = await rpc<T>(method, payload);
      if (id === seq.current) {
        setData(result);
        setError(null);
      }
    } catch (e) {
      if (id === seq.current) setError(e instanceof RpcError ? e : new RpcError("INTERNAL", String(e)));
    } finally {
      if (id === seq.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [method, key, ...deps]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { data, error, loading, reload, setData };
}

/** Translates an RPC error for display. */
export function errorMessage(error: unknown): string {
  const t = useAppStore.getState().t;
  if (error instanceof RpcError) {
    const params = (error.details ?? {}) as Record<string, unknown>;
    if (error.code === "VALIDATION" && error.fields && Object.keys(error.fields).length) return t("error.validation");
    return t(error.message, params);
  }
  return error instanceof Error ? error.message : String(error);
}

/** Runs a mutation, shows a toast and returns the result (or undefined on failure). */
export async function act<T>(fn: () => Promise<T>, success?: string): Promise<T | undefined> {
  try {
    const result = await fn();
    if (success) toast.success(success);
    return result;
  } catch (error) {
    toast.error(errorMessage(error));
    return undefined;
  }
}

export function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(id);
  }, [value, ms]);
  return v;
}

type Handler = (e: KeyboardEvent) => void;

/** Registers keyboard shortcuts such as "ctrl+n", "f2", "ctrl+shift+f". */
export function useHotkeys(map: Record<string, Handler>, deps: unknown[] = [], enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      const parts: string[] = [];
      if (e.ctrlKey || e.metaKey) parts.push("ctrl");
      if (e.shiftKey) parts.push("shift");
      if (e.altKey) parts.push("alt");
      parts.push(e.key.toLowerCase());
      const combo = parts.join("+");
      const handler = map[combo];
      if (!handler) return;
      if (document.querySelector("[role=dialog]") && !combo.startsWith("ctrl+k")) return;
      e.preventDefault();
      handler(e);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, ...deps]);
}
