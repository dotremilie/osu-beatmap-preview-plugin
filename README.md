<div align="center">
  <img src="public/icons/logo-128.png" width="128" height="128" alt="osu! Beatmap Preview logo">
  <h1>osu! Beatmap Preview</h1>
  <p>Cross-browser Manifest V3 extension popup for previewing osu! beatmaps.</p>
  <p>
    <a href="https://github.com/dotremilie/osu-beatmap-preview-plugin/actions/workflows/ci.yml"><img src="https://github.com/dotremilie/osu-beatmap-preview-plugin/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
    <a href="https://github.com/dotremilie/osu-beatmap-preview-plugin/actions/workflows/publish-chrome.yml"><img src="https://github.com/dotremilie/osu-beatmap-preview-plugin/actions/workflows/publish-chrome.yml/badge.svg" alt="Chrome Web Store publishing status"></a>
    <a href="https://github.com/dotremilie/osu-beatmap-preview-plugin/actions/workflows/publish-firefox.yml"><img src="https://github.com/dotremilie/osu-beatmap-preview-plugin/actions/workflows/publish-firefox.yml/badge.svg" alt="Firefox Add-ons publishing status"></a>
  </p>
  <p>
    <a href="https://chromewebstore.google.com/detail/osu-beatmap-preview/agcdclhgkmnedlhjdcjpngeghcclagan">Chrome Web Store</a>
    ·
    <a href="https://addons.mozilla.org/en-US/firefox/addon/osu-beatmap-preview/">Firefox Add-ons</a>
  </p>
</div>

The plugin consumes [`osu-beatmap-preview`](https://github.com/dotremilie/osu-beatmap-preview) for canvas rendering and owns browser-extension concerns such as active-tab detection, `.osu` fetching, playback controls, mod selection, and popup UI.

<img width="638" height="558" alt="osu-beatmap-preview-plugin" src="https://github.com/user-attachments/assets/44d974d8-a299-4dfe-a937-5f46b9e54dc0" />

## Development

Install and run the plugin:

```bash
npm install
npm run dev
```

To test an unpublished local version of the library, temporarily change the dependency in `package.json`:

```json
"osu-beatmap-preview": "file:../osu-beatmap-preview"
```

Build the local library before installing plugin dependencies:

```bash
cd ../osu-beatmap-preview
npm install
npm run build

cd ../osu-beatmap-preview-plugin
npm install
```

## Build

```bash
npm run build
```

The built extension is emitted to `dist/`.

## Load The Extension

### Chrome or Edge

1. Open `chrome://extensions` or `edge://extensions`.
2. Enable Developer mode.
3. Choose **Load unpacked**.
4. Select this repo's `dist/` folder.

### Firefox

1. Open `about:debugging#/runtime/this-firefox`.
2. Choose **Load Temporary Add-on**.
3. Select `dist/manifest.json`.

## Usage

Open an osu! beatmap page such as:

```text
https://osu.ppy.sh/beatmapsets/...#osu/...
```

Then open the extension popup. The plugin reads the active tab URL, extracts the beatmap id, fetches `https://osu.ppy.sh/osu/{beatmapId}`, and renders the beatmap through `osu-beatmap-preview`.

You can also open a local `.osu` or `.osz` file with **Open .osu / .osz** in Settings, or drop it on the popup. An `.osz` plays its full audio and background and lists its difficulties.

## Skins

Import an `.osk` skin with **Import .osk** in Settings and switch between your skins there. Skins are stored on your device, and Argon is the default.

## Full audio

The preview starts with the short osu! audio clip. Once you choose **Enable full audio**, which grants access to `beatconnect.io`, the background script downloads the whole beatmapset (`.osz`) from [BeatConnect](https://beatconnect.io/) and the popup switches to the full audio and background when it arrives. Closing the popup does not cancel the download.

- **Cache:** sets are kept in IndexedDB (up to 20 sets or 384 MiB, 128 MiB per set, least recently used removed first). A cached set is checked again after a week if BeatConnect gave it a version header (`ETag` or `Last-Modified`), or sooner (at most hourly) when the current `.osu` from osu! differs from the packed one.
- **Limits:** without an API key, BeatConnect allows only a few downloads per IP each hour. The extension waits as long as the server asks and keeps using the audio clip meanwhile.
- **API key:** BeatConnect supporters can save their own key in Settings to avoid that limit. No key is included in the extension; never commit one.
- **Opting out:** turn off **Load full audio (.osz)** in Settings. **Clear** empties the cache.

See [PRIVACY.md](PRIVACY.md) for what is sent where.
