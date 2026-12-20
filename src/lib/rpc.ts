/** Typed access to the main process. Every call goes through the validated IPC router. */
export class RpcError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "RpcError";
  }

  get fields(): Record<string, string> {
    return (this.details?.fields as Record<string, string>) ?? {};
  }
}

type Listener = (code: string) => void;
const sessionListeners = new Set<Listener>();

/** Notified when the main process reports a lost or locked session. */
export function onSessionProblem(listener: Listener): () => void {
  sessionListeners.add(listener);
  return () => sessionListeners.delete(listener);
}

export function hasBridge(): boolean {
  return typeof window !== "undefined" && Boolean(window.solvaryn);
}

export async function rpc<T = unknown>(method: string, payload?: unknown): Promise<T> {
  if (!window.solvaryn) throw new RpcError("UNAVAILABLE", "error.noBridge");
  const result = await window.solvaryn.rpc(method, payload);
  if (!result.ok) {
    if (result.error.code === "UNAUTHENTICATED" || result.error.code === "SESSION_LOCKED") {
      for (const l of sessionListeners) l(result.error.code);
    }
    throw new RpcError(result.error.code, result.error.message, result.error.details);
  }
  return result.data as T;
}
