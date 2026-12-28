// A photo as it is kept: small, and a new drawing of it, so that it says nothing
// of where, when or with what it was taken.
const LONGEST_SIDE = 1200;

export async function smallJpeg(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, LONGEST_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  // Smaller until the core takes it.
  for (const quality of [0.8, 0.6, 0.4, 0.25]) {
    const data = canvas.toDataURL("image/jpeg", quality).split(",")[1] ?? "";
    if (data.length <= 390_000) return data;
  }
  throw new Error("too large");
}
