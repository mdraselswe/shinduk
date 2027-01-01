# 0015. Selfie search on public links

**Status:** accepted · **Date:** 2027-01-02

## Context

At a wedding or an event, guests want their own photos out of hundreds. Public view links (ADR 0014) show everything. Shinduk already reads faces on the device (ADR 0009), and has no server that may see a photo.

## Decision

- The folder's owner ticks **selfie search** when making a public link. The owner's device reads the faces of that link's photos, and of no other photo, with the same models as People, in a worker.
- Full-size photos are read, not thumbnails: whole and then in four overlapping quarters, so faces at the back are found (`src/lib/faces/regions.ts`).
- The descriptors and file ids are packed (a byte a number), **encrypted with the link's key** and kept by the folder's Durable Object, in parts of 100 KB. The relay cannot read them.
- Whoever opens the link takes a selfie. It is read on their device and compared there. **The selfie is never sent.**
- Stopping the link, or its end, deletes the descriptors.
- `features.faceSearch` switches it off.

## Consequences

- It is a filter, not a lock: whoever has the link can see all its photos, and could read the descriptors of the faces in them.
- This changes ADR 0009's "descriptors are never sent anywhere": for a link with selfie search, and only then, they leave the device encrypted.
- The owner's device must stay on the folder's page while faces are read; it carries on where it stopped. New photos are read when the owner next opens the folder. Photos not sent from this device are downloaded once for this.
- At most 12 MB of descriptors, about 11 000 faces.
- The model (FaceRes) is not one made only for recognition. How often it finds a person in real event photos has not been measured; matches below the usual likeness are offered as "may be you".
