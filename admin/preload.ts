import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("licAdmin", {
  call: (method: string, payload?: unknown) => ipcRenderer.invoke("admin:call", method, payload),
  onLocked: (listener: () => void) => {
    const fn = () => listener();
    ipcRenderer.on("admin:locked", fn);
    return () => ipcRenderer.removeListener("admin:locked", fn);
  },
});
