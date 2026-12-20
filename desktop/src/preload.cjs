const { contextBridge, ipcRenderer } = require("electron");

/** All the page gets from the computer; see src/infrastructure/native in the web app. */
contextBridge.exposeInMainWorld("shindukDesktop", {
  platform: process.platform,
  getAutostart: () => ipcRenderer.invoke("autostart:get"),
  setAutostart: (on) => ipcRenderer.invoke("autostart:set", on === true),
  allowDeleting: (folder) => ipcRenderer.invoke("delete:allow", String(folder)),
  allowRestoring: (folder) => ipcRenderer.invoke("restore:allow", String(folder)),
  endRestoring: () => ipcRenderer.invoke("restore:end"),
  setStatus: (status) => ipcRenderer.send("status", status),
});
