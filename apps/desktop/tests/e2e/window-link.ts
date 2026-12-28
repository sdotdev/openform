// Stands in for openform's own window, so that a browser test can see the buttons
// that only the app has. A test switches them on with `window.openformWindow`.
const asked: string[] | undefined = (window as { openformWindow?: string[] }).openformWindow;

export const frame = {
  buttons: asked !== undefined,
  lights: false,
  minimize: () => void asked?.push("minimize"),
  toggleMaximize: () => void asked?.push("toggle maximize"),
  close: () => void asked?.push("close"),
  isMaximized: async () => false,
};
