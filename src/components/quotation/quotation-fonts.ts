/** For a route's head(): the fonts the document is set in. */
export const QUOTATION_FONTS = {
  rel: "stylesheet",
  href: "https://fonts.googleapis.com/css2?family=Lora:wght@400;500;600&family=Noto+Naskh+Arabic:wght@400;500;600;700&display=swap",
};

const FAMILIES = ["Lora", "Noto Naskh Arabic"];
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

/** The PDF's name and title. Patients see it, so it never names RiayahOS. */
export function pdfTitle(number: string): string {
  return `RiayahCare-Quotation-${number}`;
}

/**
 * Waits for the document's fonts, because a slow connection would otherwise
 * print it in a fallback font. After 8 seconds it goes on anyway.
 */
export async function quotationFontsReady(): Promise<void> {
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
}

/** The browser takes the file name and the PDF's title from the page title. */
export async function printQuotation(number: string): Promise<void> {
  await quotationFontsReady();
  const title = document.title;
  document.title = pdfTitle(number);
  window.addEventListener("afterprint", () => (document.title = title), { once: true });
  window.print();
}
