import assert from "node:assert/strict";
import test from "node:test";
import {getDragHintFromFileName, resolveDroppedBuffer} from "../src/utils/FileDrop.ts";

function createStoredZip(entries) {
    const encoder = new TextEncoder();
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const entry of entries) {
        const nameBytes = encoder.encode(entry.name);
        const rawBytes = typeof entry.data === "string"
            ? encoder.encode(entry.data)
            : new Uint8Array(entry.data);

        const localHeader = new Uint8Array(30 + nameBytes.length);
        const localView = new DataView(localHeader.buffer);
        localView.setUint32(0, 0x04034b50, true);
        localView.setUint16(4, 20, true);
        localView.setUint32(18, rawBytes.length, true);
        localView.setUint32(22, rawBytes.length, true);
        localView.setUint16(26, nameBytes.length, true);
        localHeader.set(nameBytes, 30);

        const centralHeader = new Uint8Array(46 + nameBytes.length);
        const centralView = new DataView(centralHeader.buffer);
        centralView.setUint32(0, 0x02014b50, true);
        centralView.setUint16(4, 20, true);
        centralView.setUint16(6, 20, true);
        centralView.setUint32(20, rawBytes.length, true);
        centralView.setUint32(24, rawBytes.length, true);
        centralView.setUint16(28, nameBytes.length, true);
        centralView.setUint32(42, offset, true);
        centralHeader.set(nameBytes, 46);

        localParts.push(localHeader, rawBytes);
        centralParts.push(centralHeader);
        offset += localHeader.length + rawBytes.length;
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

test("produces context-dependent drag hints by file extension", () => {
    assert.match(getDragHintFromFileName("map.osu").title, /beatmap/i);
    assert.match(getDragHintFromFileName("set.osz").title, /beatmapset/i);
    assert.match(getDragHintFromFileName("my.osk").title, /skin/i);
    assert.match(getDragHintFromFileName("archive.zip").title, /zip/i);
    assert.match(getDragHintFromFileName(undefined, "application/zip").title, /zip/i);
    assert.match(getDragHintFromFileName(undefined).title, /\.osu, \.osz, \.osk, or \.zip/);
});

test("auto-detects beatmapset .zip vs skin .zip on drop", async () => {
    const beatmapZip = createStoredZip([
        {
            name: "Diff.osu",
            data: "osu file format v14\n[General]\nMode: 0\n[Metadata]\nTitle: Zip Map\nVersion: Normal\n",
        },
        {name: "skin.ini", data: "[General]\nName: Embedded\n"},
    ]);
    const beatmapResult = await resolveDroppedBuffer(beatmapZip, "mapset.zip");
    assert.equal(beatmapResult.kind, "local-osz");
    assert.equal(beatmapResult.archive.difficulties[0].version, "Normal");

    const skinZip = createStoredZip([
        {name: "skin.ini", data: "[General]\nName: Zip Skin\n"},
        {name: "hitcircle@2x.png", data: new Uint8Array([1, 2, 3])},
    ]);
    const skinResult = await resolveDroppedBuffer(skinZip, "custom.zip");
    assert.equal(skinResult.kind, "skin");
    assert.equal(skinResult.skinPackage.name, "Zip Skin");

    const unknownZip = createStoredZip([{name: "notes.txt", data: "hello"}]);
    await assert.rejects(() => resolveDroppedBuffer(unknownZip, "other.zip"), /No \.osu beatmaps or skin assets/);
});

test("resolves .osu and rejects unsupported file extensions", async () => {
    const osuBuffer = new TextEncoder().encode("osu file format v14\n[General]\nMode: 0\n").buffer;
    const result = await resolveDroppedBuffer(osuBuffer, "test.osu");
    assert.equal(result.kind, "local-osu");
    assert.equal(result.fileName, "test.osu");

    await assert.rejects(() => resolveDroppedBuffer(osuBuffer, "photo.png"), /Unsupported file type/);
});
