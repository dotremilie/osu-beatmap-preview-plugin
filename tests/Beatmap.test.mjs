import assert from "node:assert/strict";
import test from "node:test";
import {deflateRawSync} from "node:zlib";
import {
    getBeatmapDetailsFromText,
    getBeatmapLocationFromUrl,
    getBeatmapModeFromText,
    getBeatmapModeName,
    getBeatmapPreviewStartTime,
    isBeatmapPageUrl,
    parseBeatmapInput,
} from "../src/utils/Beatmap.ts";
import {getTooltipPosition} from "../src/utils/TooltipPosition.ts";
import {loadBeatmapArchive} from "../src/utils/BeatmapArchive.ts";
import {
    getBeatmapPreviewAudioUrl,
    getPreviewAudioOffset,
    getTimelineTotalLength,
} from "../src/utils/Audio.ts";
import {getStoredModBitwise} from "../src/utils/Mods.ts";

function createTestZip(entries) {
    const encoder = new TextEncoder();
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const entry of entries) {
        const nameBytes = encoder.encode(entry.name);
        const rawBytes = typeof entry.data === "string"
            ? encoder.encode(entry.data)
            : new Uint8Array(entry.data);
        const method = entry.deflate ? 8 : 0;
        const payload = entry.deflate ? new Uint8Array(deflateRawSync(rawBytes)) : rawBytes;

        const localHeader = new Uint8Array(30 + nameBytes.length);
        const localView = new DataView(localHeader.buffer);
        localView.setUint32(0, 0x04034b50, true);
        localView.setUint16(4, 20, true);
        localView.setUint16(8, method, true);
        localView.setUint32(18, payload.length, true);
        localView.setUint32(22, rawBytes.length, true);
        localView.setUint16(26, nameBytes.length, true);
        localHeader.set(nameBytes, 30);

        const centralHeader = new Uint8Array(46 + nameBytes.length);
        const centralView = new DataView(centralHeader.buffer);
        centralView.setUint32(0, 0x02014b50, true);
        centralView.setUint16(4, 20, true);
        centralView.setUint16(6, 20, true);
        centralView.setUint16(10, method, true);
        centralView.setUint32(20, payload.length, true);
        centralView.setUint32(24, rawBytes.length, true);
        centralView.setUint16(28, nameBytes.length, true);
        centralView.setUint32(42, offset, true);
        centralHeader.set(nameBytes, 46);

        localParts.push(localHeader, payload);
        centralParts.push(centralHeader);
        offset += localHeader.length + payload.length;
    }

    const centralOffset = offset;
    const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);

    const eocd = new Uint8Array(22);
    const eocdView = new DataView(eocd.buffer);
    eocdView.setUint32(0, 0x06054b50, true);
    eocdView.setUint16(8, entries.length, true);
    eocdView.setUint16(10, entries.length, true);
    eocdView.setUint32(12, centralSize, true);
    eocdView.setUint32(16, centralOffset, true);

    const totalSize = centralOffset + centralSize + eocd.length;
    const result = new Uint8Array(totalSize);
    let cursor = 0;

    for (const part of [...localParts, ...centralParts, eocd]) {
        result.set(part, cursor);
        cursor += part.length;
    }

    return result.buffer;
}

test("recognizes supported and unsupported osu! beatmap URLs including discussions", () => {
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
    assert.deepEqual(
        getBeatmapLocationFromUrl("https://osu.ppy.sh/beatmapsets/999/discussion/43210/timeline#987654"),
        {beatmapId: "43210", mode: null},
    );
    assert.deepEqual(
        getBeatmapLocationFromUrl("https://osu.ppy.sh/beatmapsets/999/discussion/43210/general"),
        {beatmapId: "43210", mode: null},
    );
    assert.deepEqual(
        getBeatmapLocationFromUrl("https://osu.ppy.sh/beatmapsets/999/discussion/43210"),
        {beatmapId: "43210", mode: null},
    );
    assert.equal(
        getBeatmapLocationFromUrl("https://osu.ppy.sh/beatmapsets/999/discussion/-/generalAll"),
        null,
    );
});

test("parses manual beatmap IDs and URLs with or without protocol", () => {
    assert.deepEqual(parseBeatmapInput("123456"), {beatmapId: "123456", mode: null});
    assert.deepEqual(
        parseBeatmapInput("osu.ppy.sh/beatmapsets/12/discussion/34567/generalAll"),
        {beatmapId: "34567", mode: null},
    );
    assert.deepEqual(
        parseBeatmapInput("  https://osu.ppy.sh/beatmapsets/12#osu/34567  "),
        {beatmapId: "34567", mode: 0},
    );
    assert.equal(parseBeatmapInput(""), null);
    assert.equal(parseBeatmapInput("not-a-beatmap"), null);
});

test("loads .osz archives, prioritizes osu!standard difficulties, and extracts audio and background blobs", async () => {
    const buffer = createTestZip([
        {
            name: "Easy.osu",
            data: "osu file format v14\n[General]\nAudioFilename: song.mp3\nMode: 0\n[Metadata]\nTitle: Song\nArtist: Artist\nCreator: Mapper\nVersion: Easy\n",
            deflate: true,
        },
        {
            name: "Insane.osu",
            data: "osu file format v14\n[General]\nAudioFilename: song.mp3\nMode: 0\n[Metadata]\nTitle: Song\nArtist: Artist\nCreator: Mapper\nVersion: Insane\n",
        },
        {
            name: "Mania.osu",
            data: "osu file format v14\n[General]\nAudioFilename: song.mp3\nMode: 3\n[Metadata]\nTitle: Song\nVersion: 4K\n",
        },
        {name: "song.mp3", data: new Uint8Array([10, 20, 30])},
        {name: "bg.jpg", data: new Uint8Array([40, 50, 60])},
    ]);

    const archive = await loadBeatmapArchive(buffer, "sample.osz");
    assert.deepEqual(
        archive.difficulties.map(diff => diff.version),
        ["Easy", "Insane"],
    );

    const audio = await archive.getFileBlob("song.mp3");
    assert.ok(audio);
    assert.equal(audio.type, "audio/mpeg");
    assert.equal(audio.size, 3);

    const bg = await archive.getFileBlob("bg.jpg");
    assert.ok(bg);
    assert.equal(bg.type, "image/jpeg");
});

test("rejects .osz archives without .osu files", async () => {
    const buffer = createTestZip([{name: "readme.txt", data: "hi"}]);
    await assert.rejects(() => loadBeatmapArchive(buffer, "empty.osz"), /No \.osu beatmaps/);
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

test("adds 1 second after the last object and uses full audio duration when available", () => {
    assert.equal(getTimelineTotalLength(120000, false, 30000, 1), 121000);
    assert.equal(getTimelineTotalLength(80000, false, 30000, 1.5), 81000);
    assert.equal(getTimelineTotalLength(120000, true, 135000, 1), 135000);
    assert.equal(getTimelineTotalLength(80000, true, 135000, 1.5), 90000);
    assert.equal(getTimelineTotalLength(120000, true, 100000, 1), 121000);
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

test("extracts beatmap metadata and difficulty values", () => {
    const details = getBeatmapDetailsFromText(`osu file format v14

[Metadata]
Title: Test Song
Artist: Test Artist
Creator: Mapper
Version: Extra
BeatmapSetID: 9988

[Difficulty]
HPDrainRate: 6
CircleSize: 4
OverallDifficulty: 8.5
ApproachRate: 9.2
SliderMultiplier: 1.4
`);

    assert.equal(details.beatmapSetId, "9988");
    assert.equal(details.title, "Test Song");
    assert.equal(details.circleSize, 4);
    assert.equal(details.approachRate, 9.2);
    assert.equal(details.overallDifficulty, 8.5);
    assert.equal(details.drainRate, 6);
});

test("clamps tooltip positions inside the popup viewport", () => {
    const pos = getTooltipPosition(
        {left: 5, top: 10, right: 35, bottom: 30},
        {width: 180, height: 40},
        {left: 0, top: 0, right: 640, bottom: 480},
    );
    assert.equal(pos.left, 12);
    assert.equal(pos.top, 42);
});
