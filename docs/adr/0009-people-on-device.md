# 0009. People: faces found and grouped on the device

**Status:** accepted · **Date:** 2026-12-18

## Context

People want to find photos by who is in them, like Google Photos, but Shinduk has no paid backend, and faces are sensitive data. Telegram can't do face search.

## Decision

**Everything on the device.** The Human library (`@vladmandic/human`, MIT) runs in a web worker (`src/features/people/faces.worker.ts`). It uses three models: BlazeFace finds faces, FaceMesh lines each face up, and FaceRes gives a 1024-number descriptor. Without the mesh, odd shapes pass as faces and get look-alike descriptors. The library and its models (about 10 MB) are copied from `node_modules` to `public/models/human/` at build time (`scripts/generate-assets.ts`, git-ignored). They are served from our own site, so the CSP stays `'self'`. They are not precached by the service worker (`postbuild.ts` skips `models/`), so people who never use People never download them.

**Thumbnails, not originals.** The indexer reads each photo's 320 px thumbnail (the IndexedDB copy, else Telegram's). It works newest first, a few at a time, in the leader tab. It runs only while the app is on screen and no upload is running, and starts 15 s after the app opens. Vault and trashed photos are never looked at. A photo whose thumbnail can't be had now is tried again in a later session.

**Grouping.** A face joins the person whose mean descriptor is most alike, if that likeness is at least 0.72. Likeness is Human's measure: Euclidean distance, multiplier 25, normalised to 0.2–0.8. Otherwise the face starts a new person. People in fewer than 2 photos stay out of sight unless named. The person can fix mistakes by hand: "Same person?" suggestions for groups whose likeness is at least 0.62, merging, "Not this person" for selected photos, and hiding.

**Group photos.** Faces in one photo are placed biggest first, and one person is in a photo at most once. Faces narrower than 12% of the thumbnail (people far away) need a likeness of at least 0.82, and they don't move a person's average face. When these rules change (`GROUPING_VERSION`), faces already found are grouped again once. Named and hidden people keep the face they were named by. A merge can be undone from its toast, and "Fix faces" takes single faces out of a person.

**Faces are shown from the thumbnail.** The face picture is not drawn on a canvas, because that came out black on iPhones. It is the photo's thumbnail, zoomed in on the face with CSS.

**Stored apart.** Dexie version 3 adds `faces`, `people` and `faceScans`. These tables are not part of the index backup and are never sent anywhere. Each device builds its own people; names are not shared between devices. `FACE_MODEL_VERSION` makes photos be looked at again when the models change. Settings → People turns it off or forgets every face.

## Consequences

- No cost, no server, no face data leaves the phone. The price is about 10 MB of models downloaded once per device, and battery while it runs.
- Small thumbnails limit accuracy: small or side-on faces are missed, and look-alikes may be merged or split until the person fixes them.
- Names and fixes stay on one device. Syncing them would need encrypting them into the index backup: a later decision.
- Headless test browsers have no GPU, so the models run on the CPU there. E2E tests that time other heavy work switch People off.
