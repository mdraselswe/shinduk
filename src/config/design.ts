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
  // Shinduk "Quiet Vault" (docs/05-design-direction.md): system-grade and
  // plain, so the photos are the colour. Cool greys, hairlines, no shadows at
  // rest, short exact motion.
  radius: "0.625rem",
  controlShape: "rounded",
  border: "hairline",
  elevation: "flat",
  density: "comfortable",
  motion: "crisp",
  texture: "none",
  neutral: { hue: 210, chroma: 0.004 },
};

export const designConfig = designSchema.parse(design);
