// A small picture of each project's model, taken as the 3D view draws it, for
// its card on the start screen. Losing one loses nothing.

const KEY = "openform.picture:";
const WIDTH = 440;
const HEIGHT = 264;

export function readPicture(folder: string) {
  try {
    return localStorage.getItem(KEY + folder) ?? "";
  } catch {
    return "";
  }
}

/** To be called while the drawing is still there, which is as it is made. */
export function keepPicture(folder: string, from: HTMLCanvasElement) {
  const small = document.createElement("canvas");
  small.width = WIDTH;
  small.height = HEIGHT;
  const fit = Math.min(WIDTH / from.width, HEIGHT / from.height);
  const width = from.width * fit;
  const height = from.height * fit;
  try {
    const paper = small.getContext("2d");
    if (!paper || !width || !height) return;
    paper.drawImage(from, (WIDTH - width) / 2, (HEIGHT - height) / 2, width, height);
    localStorage.setItem(KEY + folder, small.toDataURL("image/png"));
  } catch {
    // Full or refused storage: the card goes without.
  }
}

/** Drops the pictures of projects that are no longer listed. */
export function keepPicturesOf(folders: readonly string[]) {
  try {
    for (const key of Object.keys(localStorage))
      if (key.startsWith(KEY) && !folders.includes(key.slice(KEY.length))) localStorage.removeItem(key);
  } catch {
    // As above.
  }
}
