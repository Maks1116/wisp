---
anchors: [src/web/place.ts#dialable, src/web/place.ts#ticketFromHash, src/web/place.ts#codeAddress, src/web/actions.ts#startPairing]
date: 2026-12-12
---
# A page pairs from a ticket in the fragment, the camera, or by code, and dials only its origin

A link `https://<relay>/#wisp1:...` fills the ticket, and the fragment is dropped from history at
once. It never reaches a server. Where `BarcodeDetector` exists, the camera reads the same QR
code. From a relay the page may dial only its own origin's `/c/<key>` (the policy allows nothing
else), so a ticket naming another relay, or none, is refused with the reason. Pairing by code
there takes the core's key. From `wisp web` it takes `host:port`. The page from a relay says
once, at pairing, that whoever runs the relay could change it. A core is called what the person
types at pairing, else a direct address's host, else `core` and its key's start. It can be renamed,
and the cores list shows the short key as a detail.
**Why:** a ticket in the query would be logged by the server. **Rules out:** dialling around the
page's Content-Security-Policy.
