# 0016. Scanning papers, taking in shared files, and reading text

**Status:** accepted · **Date:** 2027-01-02

## Context

People want their papers in Shinduk: deeds, certificates, receipts, cards. A whole scanner (edges, straightening, filters, signing, editing) is a product of its own. Shinduk is the place where papers are kept, so it needs a short way in and a way to find them again.

## Decision

**Any scanner app can hand its work over.** The Android app is in the share sheet for every kind of file. `Inbox.kt` copies what is shared into the app's own space at once, because the right to read it ends with the window; the page then asks: with the files, or in the vault. A file stays there until it is sent, so no internet, a closed app or a restart loses nothing. Shared addresses must be `content:` and belong to another app: otherwise one could name Shinduk's own files and have them sent along.

**Scanning is Google's ML Kit document scanner.** It finds edges, straightens, cleans and makes the PDF, in Google's own window, without Shinduk asking for the camera. It adds little to the app because Play services bring it. Its price: pages stay on the phone, but Google receives figures about the device, the app, its performance and its errors, and there is no switch for that. So it is said before the first scan and on the privacy page, and nothing is sent by people who don't scan. Phones without it (no Play services, too little memory) are told to use any scanner app and share. We didn't write a scanner of our own, and took no code from GPL projects.

**No scanner on the web.** An iPhone has a good one in its Files app; the Backup screen says how. A camera page of our own would be worse than both.

**Both sides of a card on one page** is the one piece of editing: A4, real size, ready to print. `jpeg-pdf.ts` puts the JPEGs in unchanged.

**Text is read on the device with Tesseract** (Apache-2.0), Bangla and English. ML Kit's reader doesn't know Bangla. Measured on 24 drawn pages: 98 to 99% of the Bangla words and all English ones were found, in one to three seconds a page on a PC. These were printed letters, not handwriting and not photos from a real camera. The worker, engine and languages (about 8 MB for one phone) are served from this site under `/models/ocr/`, outside the offline copy, and load only when somebody asks. It is off until chosen.

**The words are part of a file's entry** (`text`, `textAt`): search in Files and everywhere looks through them, and the index backup takes them to the person's other devices, where the later reading wins. At most 20 000 characters for a file.

**Never for vault files.** The index backup isn't encrypted, so nothing of a vault file is read or kept. A file that moves into the vault gets a new entry without text.

## Consequences

- Android app version 6 or later; the page asks the app's version first.
- "Rebuild from Telegram" (from captions alone) knows no text.
- PDFs scanned elsewhere aren't read; only pictures and our own scans are.
- Left out: signing, drawing, watermarks, Word, editing PDF text, collages.
