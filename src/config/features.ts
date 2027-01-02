import { featuresSchema, type FeaturesConfig } from "./schema.ts";

/** ✏️ Feature switches. Turn things off here instead of deleting code. */
const features: FeaturesConfig = {
  themeToggle: true,
  pwa: true,
  installPrompt: { enabled: true, delaySeconds: 25, snoozeDays: 14 },
  updateNotice: { enabled: true, snoozeDays: 3 },
  offlineBanner: true,
  people: true,
  scan: true,
  readText: true,
  faceSearch: true,
  media: {
    keepOpened: { enabled: true, phoneMB: 200, desktopMB: 500 },
    lightCopy: { enabled: true, px: 1280, fromMB: 1 },
    nextPhoto: true,
    thumbBatches: true,
    videoAhead: true,
    streamAudio: true,
  },
  toaster: { enabled: true, position: "top-center" },
};

export const featuresConfig = featuresSchema.parse(features);
