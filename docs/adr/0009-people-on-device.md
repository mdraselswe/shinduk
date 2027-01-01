# 0009. People: faces found and grouped on the device

**Status:** accepted · **Date:** 2026-12-18

## Context

People want to find photos by who is in them, like Google Photos, but Shinduk has no paid backend, and faces are sensitive data. Telegram can't do face search.

## Decision

**Everything on the device.** The Human library (`@vladmandic/human`, MIT) runs in a web worker (`src/lib/faces/faces.worker.ts`). It uses three models: BlazeFace finds faces, FaceMesh lines each face up, and FaceRes gives a 1024-number descriptor. Without the mesh, odd shapes pass as faces and get look-alike descriptors. The library and its models (about 10 MB) are copied from `node_modules` to `public/models/human/` at build time (`scripts/generate-assets.ts`, git-ignored). They are served from our own site, so the CSP stays `'self'`. They are not precached by the service worker (`service-worker.ts` skips `models/`), so people who never use People never download them. The weights are renamed from `.bin` to `.weights`: download managers such as IDM take over `.bin` files and the page gets an empty one. If a model does not arrive, the worker says so at once and the indexer rests for ten minutes.

**Thumbnails, not originals.** The indexer reads each photo's 320 px thumbnail (the IndexedDB copy, else Telegram's). It works newest first, a few at a time, in the leader tab. It runs only while the app is on screen and no upload is running, and starts 15 s after the app opens. The list of photos to look at is made once and made again only after the library changed. The worker holds about 200 MB of graphics memory, so it is closed when the list is done or after a minute's pause. Vault and trashed photos are never looked at. A photo whose thumbnail can't be had now is tried again in a later session.

**Grouping.** A face joins the person whose mean descriptor is most alike, if that likeness is at least 0.72. Likeness is Human's measure: Euclidean distance, multiplier 25, normalised to 0.2–0.8. Otherwise the face starts a new person. People in fewer than 2 photos stay out of sight unless named. The person can fix mistakes by hand: "Same person?" suggestions for groups whose likeness is at least 0.62, merging, "Not this person" for selected photos, and hiding.

**Group photos.** Faces in one photo are placed biggest first, and one person is in a photo at most once. Faces narrower than 12% of the thumbnail (people far away) need a likeness of at least 0.82, and they don't move a person's average face. When these rules change (`GROUPING_VERSION`), faces already found are grouped again once. Named and hidden people keep the face they were named by. A merge can be undone from its toast, and "Fix faces" takes single faces out of a person.

**Faces are shown from the thumbnail.** The face picture is not drawn on a canvas, because that came out black on iPhones. It is the photo's thumbnail, zoomed in on the face with CSS.

**Stored apart.** Dexie version 3 adds `faces`, `people` and `faceScans`. Faces and descriptors are never sent anywhere (selfie search on a public link is the one exception, and only when its owner turns it on: ADR 0015). Each device builds its own people. `FACE_MODEL_VERSION` makes photos be looked at again when the models change. Settings → People turns it off or forgets every face.

**Names are shared between a person's own devices** (changed 2026-12-20; before, they stayed on one device, and naming people again on each device was the first complaint). The index backup has an optional `people` part (`src/features/library/people-marks.ts`): for everyone named or hidden by hand, an id, the name, the hidden switch, when it last changed, and up to 60 places (photo id and box) where their face is. Descriptors stay out of it. Like the rest of the index it is in the person's private Telegram group, not separately encrypted. Nothing about people is written while People is off.

The other device finds faces itself. A face in the same photo at the same place (boxes overlapping by at least 40%) gets the name, and the unnamed group it is in follows. Photos with named faces are looked at first, so names show up soon. The newer change of a person wins. A name given here to someone else is kept, the same name given on two devices becomes one person, and "Same person" merges are passed on. Faces taken out of someone by hand ("Not this person") are kept as places in a list with that person (`not`), so other devices take them out too and none puts them back.

## Consequences

- No cost, no server, no face descriptor leaves the device. The price is about 10 MB of models downloaded once per device, and battery while it runs.
- Small thumbnails limit accuracy: small or side-on faces are missed, and look-alikes may be merged or split until the person fixes them.
- Undoing a merge changes only the device it was done on when the other one has already put the two together.
- Headless test browsers have no GPU, so the models run on the CPU there. E2E tests that time other heavy work switch People off.
