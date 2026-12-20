import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";

/**
 * The only bridge between the renderer and the main process. It exposes a
 * single RPC function (method names are validated by the main process
 * router), window controls and an event subscription. No Node.js API, no
 * ipcRenderer object and no arbitrary channel is reachable from the page.
 */
type Listener = (event: { type: string; payload?: unknown }) => void;

const api = {
  rpc: (method: string, payload?: unknown): Promise<unknown> => {
    if (typeof method !== "string" || method.length > 80) return Promise.reject(new Error("invalid method"));
    return ipcRenderer.invoke("solvaryn:rpc", method, payload);
  },
  window: {
    minimize: () => ipcRenderer.invoke("solvaryn:window", "minimize"),
    toggleMaximize: () => ipcRenderer.invoke("solvaryn:window", "toggleMaximize"),
    close: () => ipcRenderer.invoke("solvaryn:window", "close"),
    isMaximized: () => ipcRenderer.invoke("solvaryn:window", "isMaximized"),
    reload: () => ipcRenderer.invoke("solvaryn:window", "reload"),
  },
  onEvent: (listener: Listener): (() => void) => {
    const handler = (_e: IpcRendererEvent, data: { type: string; payload?: unknown }) => listener(data);
    ipcRenderer.on("solvaryn:event", handler);
    return () => ipcRenderer.removeListener("solvaryn:event", handler);
  },
  platform: process.platform,
};

contextBridge.exposeInMainWorld("solvaryn", api);

export type SolvarynBridge = typeof api;
