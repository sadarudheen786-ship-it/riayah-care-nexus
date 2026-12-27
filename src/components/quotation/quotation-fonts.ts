/** For a route's head(): the fonts the document is set in. */
export const QUOTATION_FONTS = {
  rel: "stylesheet",
  href: "https://fonts.googleapis.com/css2?family=Lora:wght@400;500;600&family=Noto+Naskh+Arabic:wght@400;500;600;700&display=swap",
};

const FAMILIES = ["Lora", "Noto Naskh Arabic"];
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

/**
 * Prints once the document's fonts have arrived, because a slow connection would
 * otherwise print it in a fallback font. After 8 seconds it prints anyway.
 */
export async function printQuotation(): Promise<void> {
  const deadline = Date.now() + 8000;
  const isLoaded = (family: string) =>
    [...document.fonts].some(
      (font) => font.family.replace(/["']/g, "") === family && font.status === "loaded",
    );
  while (
    Date.now() < deadline &&
    !(FAMILIES.every(isLoaded) && document.fonts.status === "loaded")
  ) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  // The pages are laid out again with the new fonts before they are printed.
  await nextFrame();
  await nextFrame();
  window.print();
}
