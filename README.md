# Shared Pomodoro for Free4Talk

## Deployment

The public GitHub Pages entry point is `index.html` in the repository root. It contains the actual Pomodoro interface and uses the Free4Talk parent frame for communication. No separate server or build step is needed.

Enable Developer Mode in a Free4Talk room by adding `app-store-dev=true` to the URL, then open App Store → Add New App and provide the published app directory. Keep `index.html` and the 48 × 48 PNG icon at that path.

## Local preview

Serve the repository over HTTP (for example, `python3 -m http.server 8000`) and open `http://localhost:8000/preview.html`. The preview uses a same-origin iframe and an isolated mock transport. Preview storage is separate from production storage. Do not register `preview.html` with Free4Talk.

## Integration changes

- The actual UI is now the default entry point. No nested preview iframe blocks the host handshake.
- The mock transport is only loaded when the preview page embeds the app explicitly. The real browser parent is never overwritten.
- The application sends READY once, listens for ME, PARTICIPANT_LIST, DISPLAY_MODE and READY, and ignores duplicate READY messages.
- Minimized mode stops in-progress sound, mutes the audio element and prevents new playback.
- Shared state is accepted only from the known owner after initialization and validated before loading. Invalid messages are ignored.
- A failed handshake displays a connection error after 10 seconds rather than retrying READY in a loop.

## Tests

Run `node --test tests/protocol.test.cjs` for dependency-free tests of the entry point, protocol, owner/guest controls, invalid state, minimize behavior and handshake timeout. These use a simulated DOM and parent transport; final acceptance requires testing in an actual Free4Talk room.

Reference: https://github.com/daoquangphuong/app-store/blob/main/Integration-Protocol.md
