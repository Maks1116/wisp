---
anchors: [src/core/device-admin.ts#unpair, src/protocol.ts#Request]
date: 2026-12-13
---
# A device may remove its own pairing, and only its own

`unpair` takes no argument: it always means the asking device. The core forgets it as
`revoke_device` would, cuts its other connections, notes it and sends the new list to the local
clients and approvers. The asking connection gets its reply and then closes. A local client has
no device and is refused. The web and terminal clients call it when the person says the codes did
not match, and when the person forgets a computer (`f` on /devices, `forget` on the page).
**Why:** a device that declines the code must not leave an approval behind on the core, and it
should not need the approver right to undo its own pairing.
**Rules out:** a device naming another device, and forgetting a core on the device side only.
