# Privacy

osu! Beatmap Preview has no analytics, accounts, or servers of its own.

## What is sent, and where

| Destination | When | What is sent |
|---|---|---|
| `osu.ppy.sh` | An online beatmap is previewed | The beatmap ID |
| `assets.ppy.sh`, `b.ppy.sh` | An online beatmap is previewed, or a local map has no audio or background of its own | The beatmapset ID, to load the cover and the short audio clip |
| [BeatConnect](https://beatconnect.io/) (`beatconnect.io`) | Only after you enable full audio | The beatmapset ID, to download the `.osz` archive, and your BeatConnect API key if you saved one |

As with any web request, these services also receive your IP address and browser details, along with any cookies your browser already holds for them where the browser includes them.

The extension reads the address of your tabs to recognise osu! beatmap pages. Addresses are not stored or sent anywhere; only the IDs listed above are used.

## BeatConnect access

Access to `beatconnect.io` is an optional permission. Nothing is sent there until you choose **Enable full audio**. You can stop the downloads with **Load full audio (.osz)** in Settings, or withdraw the permission in your browser's extension settings.

## What is stored on your device

- Playback settings, volume, and selected mods
- Imported skins
- Downloaded beatmapsets (at most 20, or 384 MiB), which **Clear** in Settings removes
- Your BeatConnect API key, if you save one. It stays in the extension's local storage on this device without encryption, is not synced, and is sent only to `beatconnect.io` in a request header. **Remove** in Settings deletes it.

Removing the extension deletes all of this.
