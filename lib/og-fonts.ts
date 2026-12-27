import { readFile } from "node:fs/promises";
import { join } from "node:path";

// The image renderer cannot read .woff2, and the site's own Geist file lacks
// most Vietnamese letters, so images use these files.
const fontFiles = {
  GeistSans: {
    400: "assets/fonts/Geist-Regular.ttf",
    600: "assets/fonts/Geist-SemiBold.ttf",
  },
} as const;

/** Load a local font file for use in ImageResponse (Open Graph images). */
export const loadLocalFont = (
  fontName: keyof typeof fontFiles,
  weight: 400 | 600
): Promise<Buffer> =>
  readFile(join(process.cwd(), fontFiles[fontName][weight]));
