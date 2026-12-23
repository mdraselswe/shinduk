# 0015. Light copies: looking at a photo without downloading its original

**Status:** accepted · **Date:** 2026-12-24

## Context

A photo from a phone is 3 to 8 MB. Opening one in the viewer downloaded all of it, though a phone's screen shows about a tenth of its pixels. Leafing through fifty photos cost some 200 MB of mobile data. Telegram makes no smaller version of a photo sent as a file; it only keeps the 320-pixel thumbnail that is sent along.

## Decision

**A copy of 1280 pixels is made at upload** (`features.media.lightCopy`), from the picture already decoded for the thumbnail: a JPEG of about 200 KB. Only for JPEG and HEIC photos above 1 MB that are clearly bigger than the copy. The original is uploaded as before, untouched.

**Some fifty copies travel in one Telegram file.** One message for each would double the number of messages, and Telegram limits those. New copies wait in IndexedDB (`lights`) and are sent when fifty are there or the oldest has waited ten minutes. They are laid out at multiples of 4 KB, so each can be read by itself with `downloadChunk`. The file's entry says where: `light: { chatId, messageId, offset, length }`. The joined files are in the System topic.

**The viewer shows the copy first.** On a phone the original comes only on zooming in, on a computer right after the copy. Downloads, sharing and ZIP files always use the original. A photo without a copy, or whose copy can't be read, opens from its original as before.

**Photos from before get one when a computer opens them**, because the original is on the device then anyway. Nothing goes through the library to make them all.

**Vault files never have one.** They get none at upload, and `sendLights` checks again.

**Deleting for good deletes the copies too.** The joined file of a deleted photo is deleted from Telegram as a whole. The other photos in it lose their copy and open from their originals until a computer makes a new one. Keeping them would have meant leaving a readable copy of a photo the person deleted, or downloading and sending the rest again.

## Consequences

- An upload sends about 5% more.
- A device that has not heard of the deletion yet finds no copy and shows the original.
- "Rebuild from Telegram" (from captions alone) knows no copies; photos open from their originals.
- An older version of the app ignores the field.
