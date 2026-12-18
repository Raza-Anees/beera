// The only things the page can ask the app for. The page talks to the core directly with the token.
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("beera", {
  connection: () => ipcRenderer.invoke("beera:connection"),
  startCore: () => ipcRenderer.invoke("beera:start-core"),
  stopCore: () => ipcRenderer.invoke("beera:stop-core"),
  openPath: (p: string) => ipcRenderer.invoke("beera:open-path", p),
});
