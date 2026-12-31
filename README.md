# Riff Catcher

A two-layer phone recorder for song ideas: chords, key, rough tab, tuner and metronome. Android 10 or later.

- `web/` is the whole interface and the listening code. It has no dependencies and makes no network requests.
- `android/` is a small wrapper: microphone, share sheet, and updates from this repo's releases.
- `build.sh` builds the app. Every push to `main` builds and releases a new version.

The signing key is the `SIGNING_KEY` Actions secret (a base64 PKCS12 file). Phones only accept updates signed with the same key.

The Figtree font is under the SIL Open Font License (`web/fonts/OFL.txt`).
