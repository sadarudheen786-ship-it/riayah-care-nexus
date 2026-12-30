/** Makes a picture smaller in the browser before it is uploaded. */

const CANNOT = "This picture cannot be opened. Use a JPG or PNG picture.";

export async function drawSmall(source: Blob, maxSide: number): Promise<HTMLCanvasElement> {
  let image: ImageBitmap | HTMLImageElement | null = await createImageBitmap(source).catch(
    () => null,
  );
  // A drawing (SVG) opens only as an image element.
  if (!image && source.type === "image/svg+xml") {
    const url = URL.createObjectURL(source);
    const element = new Image();
    element.src = url;
    image = await element.decode().then(
      () => element,
      () => null,
    );
    URL.revokeObjectURL(url);
  }
  if (!image) throw new Error(CANNOT);
  const [width, height] = [image.width || 600, image.height || 600];
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error(CANNOT);
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  if (image instanceof ImageBitmap) image.close();
  return canvas;
}

/** A smaller JPEG as base64, so a phone photo of any size makes a light PDF. */
export const smallJpeg = async (source: Blob, maxSide: number): Promise<string> =>
  (await drawSmall(source, maxSide)).toDataURL("image/jpeg", 0.88).split(",")[1];

/** The bytes of a file as base64. */
export async function fileBase64(file: Blob): Promise<string> {
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error("The file could not be read."));
    reader.readAsDataURL(file);
  });
  return url.slice(url.indexOf(",") + 1);
}
