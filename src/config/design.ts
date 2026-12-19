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
  // Shinduk "Soft Bento" (docs/05-design-direction.md): white rounded cards
  // floating on a softly lit page, gently rounded controls, pastel tiles, one teal face.
  // Depth comes from shadows, not lines. Values the knobs can't express are at
  // the end of globals.css.
  radius: "0.5rem",
  controlShape: "rounded",
  border: "none",
  elevation: "soft",
  density: "comfortable",
  motion: "smooth",
  texture: "none",
  neutral: { hue: 256, chroma: 0.01 },
};

export const designConfig = designSchema.parse(design);
