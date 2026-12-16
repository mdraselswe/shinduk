import { designSchema, type DesignConfig } from "./schema.ts";

/**
 * ✏️ The look of this project, as knobs. Every component reads the tokens
 * these set, so changing a value restyles the whole app (docs/design-system.md).
 *
 * These defaults are deliberately plain: a project that still looks like this
 * has not been designed yet. Pick values with STARTER-KIT Prompt 1 on
 * /dev/directions, then add the project's own fonts, colours and signature.
 */
const design: DesignConfig = {
  // Shinduk "Brass & Teak": soft 14px corners, hairline lines, gentle layered
  // shadows, warm paper greys and a faint grain, like an heirloom chest.
  radius: "0.875rem",
  controlShape: "rounded",
  border: "hairline",
  elevation: "soft",
  density: "comfortable",
  motion: "smooth",
  texture: "grain",
  neutral: { hue: 85, chroma: 0.012 },
};

export const designConfig = designSchema.parse(design);
