# Project constraints

- Firmware, EEPROM and persistent camera settings must not be written.
- Ask before administrator operations, driver changes, Android operations and physical reconnection.
- Preserve usbccgp on the composite parent and the existing Interface 1 WinUSB binding.
- Do not assume protocol identity from VID/PID. Validate descriptors before sending known commands.
- Never upload camera images, payloads, captures or diagnostic logs to external services.
- Preserve bounded buffers and in-order USB delivery. Do not resend start/pull commands during normal streaming.
- Keep measured facts separate from reference claims and hypotheses in docs.
- After protocol changes, run `node --test tests/*.test.mjs`, replay captured payload where available, and `node web/build.mjs`.
- Actual browser testing requires the real camera; offline replay is not an end-to-end acceptance test.
