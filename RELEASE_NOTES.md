# Unreleased

- Added optional full beatmap audio and backgrounds, downloaded from BeatConnect after you choose **Enable full audio**. The extension sends the beatmapset ID to `beatconnect.io`.
- Downloads continue when the popup closes, and downloaded sets are cached and refreshed when a map changes.
- Added an optional field for your own BeatConnect API key, and a notice when the hourly download limit is reached.
- Fixed playback jumping back to its starting point when the timeline length changed.
- Fixed animated follow points from imported skins playing too fast. Without an `AnimationFramerate` in `skin.ini`, the animation now loops once per second, as in osu!lazer.
- Fixed the trailing follow point looking almost black on the default skin. Needs a new `osu-beatmap-preview` release (not in 0.5.0).
- Fixed follow points from imported skins being drawn too small and without osu!lazer's cropping. Needs a new `osu-beatmap-preview` release (not in 0.5.0).

# 0.2.0

- Updated `osu-beatmap-preview` from 0.2.0 to 0.4.0 for rendering fixes, follow points, and the autoplay cursor API.
- Saved selected mods across popup sessions.
- Added a cursor toggle next to Mods, with the choice saved across popup sessions.

# 0.1.0

- Updated `osu-beatmap-preview` to 0.2.0 for improved slider coverage.
- Fixed previews without a `[Colours]` section by using default combo colors.
- Added a clear message for beatmaps using unsupported game modes.
- Added an update-ready notice so users can apply a newer extension version.
- Disabled the extension action outside supported osu! beatmap pages.
- Started playback from each beatmap's preview point and fixed pause controls.
- Added synchronized beatmap preview audio with persistent volume controls and DT/HT rate support.
