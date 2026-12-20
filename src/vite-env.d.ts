/// <reference types="vite/client" />

declare global {
  interface SolvarynBridge {
    rpc(method: string, payload?: unknown): Promise<{ ok: true; data: unknown } | { ok: false; error: { code: string; message: string; details?: Record<string, unknown> } }>;
    window: {
      minimize(): Promise<boolean>;
      toggleMaximize(): Promise<boolean>;
      close(): Promise<boolean>;
      isMaximized(): Promise<boolean>;
      reload(): Promise<boolean>;
    };
    onEvent(listener: (event: { type: string; payload?: unknown }) => void): () => void;
    platform: string;
  }
  interface Window {
    solvaryn?: SolvarynBridge;
  }
}

export {};
