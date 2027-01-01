/** The face models under /models/human/ (copied there by scripts/generate-assets.ts). */
export const FACE_MODELS = ["blazeface", "facemesh", "faceres"] as const;

/** The worker's answer when a model could not be loaded: no photo can be looked at until it can. */
export const MODELS_MISSING = "models-missing";
