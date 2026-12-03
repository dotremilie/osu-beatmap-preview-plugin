import assert from "node:assert/strict";
import test from "node:test";
import {deflateRawSync} from "node:zlib";
import {assertInputFileSize, openZipArchive} from "../src/utils/ZipArchive.ts";
import {loadBeatmapArchive} from "../src/utils/BeatmapArchive.ts";
import {extractSkinPackage} from "../src/utils/SkinArchive.ts";
import {resolveDroppedBuffer} from "../src/utils/FileDrop.ts";

function createZip(entries, {entryCountOverride} = {}) {
    const encoder = new TextEncoder();
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const entry of entries) {
        const nameBytes = encoder.encode(entry.name);
        const rawBytes = typeof entry.data === "string" ? encoder.encode(entry.data) : new Uint8Array(entry.data);
        const method = entry.deflate ? 8 : 0;
        const payload = entry.deflate ? new Uint8Array(deflateRawSync(rawBytes)) : rawBytes;
        const declaredSize = entry.declaredSize ?? rawBytes.length;

        const local = new Uint8Array(30 + nameBytes.length);
        const localView = new DataView(local.buffer);
        localView.setUint32(0, 0x04034b50, true);
        localView.setUint16(8, method, true);
        localView.setUint32(18, payload.length, true);
        localView.setUint32(22, declaredSize, true);
        localView.setUint16(26, nameBytes.length, true);
        local.set(nameBytes, 30);

        const central = new Uint8Array(46 + nameBytes.length);
        const centralView = new DataView(central.buffer);
        centralView.setUint32(0, 0x02014b50, true);
        centralView.setUint16(8, entry.flags ?? 0, true);
        centralView.setUint16(10, method, true);
        centralView.setUint32(20, payload.length, true);
        centralView.setUint32(24, declaredSize, true);
        centralView.setUint16(28, nameBytes.length, true);
        centralView.setUint32(42, offset, true);
        central.set(nameBytes, 46);

        localParts.push(local, payload);
        centralParts.push(central);
        offset += local.length + payload.length;
    }

    const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
    const eocd = new Uint8Array(22);
    const eocdView = new DataView(eocd.buffer);
    eocdView.setUint32(0, 0x06054b50, true);
    eocdView.setUint16(8, entryCountOverride ?? entries.length, true);
    eocdView.setUint16(10, entryCountOverride ?? entries.length, true);
    eocdView.setUint32(12, centralSize, true);
    eocdView.setUint32(16, offset, true);

    const result = new Uint8Array(offset + centralSize + eocd.length);
    let cursor = 0;
    for (const part of [...localParts, ...centralParts, eocd]) {
        result.set(part, cursor);
        cursor += part.length;
    }
    return result.buffer;
}

test("empty .osu header fields do not capture the following line", async () => {
    const osu = "osu file format v14\r\n[General]\r\nMode: 0\r\n[Metadata]\r\nTitle:Song\r\nArtist:\r\nArtistUnicode:Foo\r\nCreator:me\r\nVersion:\r\nTags:x\r\n";
    const archive = await loadBeatmapArchive(createZip([{name: "Song.osu", data: osu}]), "set.osz");
    const [difficulty] = archive.difficulties;

    assert.equal(difficulty.artist, "");
    assert.equal(difficulty.version, "Song");
    assert.equal(difficulty.title, "Song");
});

test("rejects archives claiming more entries than the limit", () => {
    const buffer = createZip([{name: "a.txt", data: "a"}], {entryCountOverride: 20_001});
    assert.throws(() => openZipArchive(buffer, "many.zip"), /too many entries/);
});

test("refuses to inflate an entry past its declared size", async () => {
    const payload = "x".repeat(10_000);
    const zip = openZipArchive(createZip([{name: "bomb.bin", data: payload, deflate: true, declaredSize: 16}]), "bomb.zip");
    await assert.rejects(() => zip.readEntryBytes(zip.entries.get("bomb.bin")), /declared size/);
});

test("enforces a total extraction budget across entries", async () => {
    const entries = Array.from({length: 9}, (_, index) => ({
        name: `big-${index}.bin`,
        data: new Uint8Array(30 * 1024 * 1024),
        deflate: true,
    }));
    const zip = openZipArchive(createZip(entries), "big.zip");
    let failure = null;

    for (const entry of zip.entries.values()) {
        try {
            await zip.readEntryBytes(entry);
        } catch (error) {
            failure = error;
            break;
        }
    }

    assert.match(String(failure?.message), /too large to extract/);
});

test("finds the shallowest nested match deterministically", () => {
    const zip = openZipArchive(createZip([
        {name: "deep/er/cursor.png", data: "deep"},
        {name: "top/cursor.png", data: "top"},
    ]), "skin.zip");

    assert.equal(zip.findEntry("cursor.png")?.name, "top/cursor.png");
});

test("picks @2x or 1x separately for each frame of a sprite sequence", async () => {
    const skin = await extractSkinPackage(createZip([
        {name: "skin.ini", data: "[General]\nName: Mixed\n"},
        {name: "followpoint-0.png", data: "blank"},
        {name: "followpoint-1.png", data: "one"},
        {name: "followpoint-1@2x.png", data: "one-2x"},
        {name: "followpoint-2@2x.png", data: "two-2x"},
        {name: "followpoint-3.png", data: "three"},
    ]), "mixed.osk");
    const frames = skin.slots.followPoint ?? [];

    assert.deepEqual(frames.map(frame => frame.density), [1, 2, 2, 1]);
    assert.deepEqual(await Promise.all(frames.map(frame => frame.blob.text())), ["blank", "one-2x", "two-2x", "three"]);
});

test("surfaces real archive errors instead of masking them as 'no assets'", async () => {
    const encrypted = createZip([{name: "skin.ini", data: "[General]\n", flags: 1}]);
    await assert.rejects(() => resolveDroppedBuffer(encrypted, "locked.zip"), /Encrypted/);
});

test("rejects oversized input files before reading them", () => {
    assert.throws(() => assertInputFileSize({name: "huge.osz", size: 400 * 1024 * 1024}), /too large/);
    assert.doesNotThrow(() => assertInputFileSize({name: "ok.osz", size: 10 * 1024 * 1024}));
});

test("re-importing a skin replaces earlier copies with the same name and author", async () => {
    const {findDuplicateSkinIds} = await import("../src/utils/SkinStorage.ts");
    const existing = [
        {id: "a", name: "My Skin", author: "Someone"},
        {id: "b", name: "my skin ", author: "someone"},
        {id: "c", name: "My Skin", author: "Other"},
        {id: "d", name: "Another"},
    ];

    assert.deepEqual(findDuplicateSkinIds(existing, "My Skin", "Someone"), ["a", "b"]);
    assert.deepEqual(findDuplicateSkinIds(existing, "Another"), ["d"]);
    assert.deepEqual(findDuplicateSkinIds(existing, "Missing"), []);
});

test("skin.ini keeps URLs in values but still strips real comments", async () => {
    const {parseSkinIni} = await import("../src/utils/SkinArchive.ts");
    const ini = parseSkinIni("[General]\nName: Cool // old name\nAuthor: me (https://example.com)\n// Version: 2\n");

    assert.equal(ini.name, "Cool");
    assert.equal(ini.author, "me (https://example.com)");
});

test("accepts ZIPs with trailing bytes after the end-of-central-directory record", () => {
    const base = new Uint8Array(createZip([{name: "a.txt", data: "a"}]));
    const padded = new Uint8Array(base.length + 4);
    padded.set(base);

    assert.equal(openZipArchive(padded.buffer, "padded.zip").entries.size, 1);
});

test("orders difficulties by their difficulty settings instead of alphabetically", async () => {
    const osu = (version, cs, hp, od, ar) =>
        `osu file format v14\n[General]\nMode: 0\n[Metadata]\nTitle:T\nVersion:${version}\n[Difficulty]\nHPDrainRate:${hp}\nCircleSize:${cs}\nOverallDifficulty:${od}\nApproachRate:${ar}\n`;
    const archive = await loadBeatmapArchive(createZip([
        {name: "a.osu", data: osu("Normal", 4, 5, 5, 6)},
        {name: "b.osu", data: osu("Hard", 4, 6, 7, 8)},
        {name: "c.osu", data: osu("Easy", 2, 3, 3, 4)},
        {name: "d.osu", data: osu("Insane", 4, 7, 8, 9)},
    ]), "set.osz");

    assert.deepEqual(archive.difficulties.map(difficulty => difficulty.version), ["Easy", "Normal", "Hard", "Insane"]);
});
