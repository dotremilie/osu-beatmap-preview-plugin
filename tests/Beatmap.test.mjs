import assert from "node:assert/strict";
import test from "node:test";
import {
    getBeatmapLocationFromUrl,
    getBeatmapModeFromText,
    getBeatmapModeName,
    getBeatmapPreviewStartTime,
    isBeatmapPageUrl,
} from "../src/utils/Beatmap.ts";
import {
    getBeatmapPreviewAudioUrl,
    getPreviewAudioOffset,
} from "../src/utils/Audio.ts";
import {getStoredModBitwise} from "../src/utils/Mods.ts";

test("recognizes supported and unsupported osu! beatmap URLs", () => {
    assert.deepEqual(
        getBeatmapLocationFromUrl("https://osu.ppy.sh/beatmapsets/1#osu/123"),
        {beatmapId: "123", mode: 0},
    );
    assert.deepEqual(
        getBeatmapLocationFromUrl("https://osu.ppy.sh/beatmapsets/1#mania/456"),
        {beatmapId: "456", mode: 3},
    );
    assert.deepEqual(
        getBeatmapLocationFromUrl("https://new.ppy.sh/beatmaps/789"),
        {beatmapId: "789", mode: null},
    );
});

test("uses a valid beatmap preview point as the initial timeline position", () => {
    assert.equal(getBeatmapPreviewStartTime(158296, 240000), 158296);
    assert.equal(getBeatmapPreviewStartTime(158296, 240000, 1.5), 158296 / 1.5);
    assert.equal(getBeatmapPreviewStartTime(158296, 300000, 0.75), 158296 / 0.75);
    assert.equal(getBeatmapPreviewStartTime(-1, 240000), 0);
    assert.equal(getBeatmapPreviewStartTime(300000, 240000), 240000);
});

test("maps the beatmap preview clip onto its timeline window", () => {
    assert.equal(getBeatmapPreviewAudioUrl(1116379), "https://b.ppy.sh/preview/1116379.mp3");
    assert.equal(getPreviewAudioOffset(158296, 158296, 30000), 0);
    assert.equal(getPreviewAudioOffset(168296, 158296, 30000), 10000);
    assert.equal(getPreviewAudioOffset(164296, 158296, 30000, 1.5), 9000);
    assert.equal(getPreviewAudioOffset(170296, 158296, 30000, 0.75), 9000);
    assert.equal(getPreviewAudioOffset(158295, 158296, 30000), null);
    assert.equal(getPreviewAudioOffset(188296, 158296, 30000), null);
});

test("rejects pages unrelated to beatmap previews", () => {
    assert.equal(isBeatmapPageUrl("https://osu.ppy.sh/home"), false);
    assert.equal(isBeatmapPageUrl("https://example.com/beatmaps/123"), false);
    assert.equal(isBeatmapPageUrl("not a URL"), false);
});

test("reads the game mode from beatmap text and defaults old maps to standard", () => {
    assert.equal(getBeatmapModeFromText("osu file format v14\n\n[General]\nMode: 3\n"), 3);
    assert.equal(getBeatmapModeFromText("osu file format v3\n\n[General]\nAudioFilename: song.mp3\n"), 0);
    assert.equal(getBeatmapModeName(1), "osu!taiko");
    assert.equal(getBeatmapModeName(2), "osu!catch");
    assert.equal(getBeatmapModeName(3), "osu!mania");
});

test("loads a valid stored mod combination and defaults invalid values to no mods", () => {
    assert.equal(getStoredModBitwise("72"), 72);
    assert.equal(getStoredModBitwise("0"), 0);
    assert.equal(getStoredModBitwise(null), 0);
    assert.equal(getStoredModBitwise("not-a-number"), 0);
    assert.equal(getStoredModBitwise("-1"), 0);
    assert.equal(getStoredModBitwise("1.5"), 0);
});
