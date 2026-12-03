import assert from "node:assert/strict";
import test from "node:test";
import {deflateRawSync} from "node:zlib";
import {openZipArchive} from "../src/utils/ZipArchive.ts";
import {
    decodeStoredSkin,
    extractSkinPackage,
    osuFrameDurationMs,
    parseSkinIni,
} from "../src/utils/SkinArchive.ts";
import {buildOskSkin, buildPreviewSkin} from "../src/utils/SkinBuilder.ts";
import {DEFAULT_PREVIEW_SETTINGS, normalizePreviewSettings} from "../src/utils/Settings.ts";
import {
    ArgonHitCircle,
    ArgonSkin,
    ClassicSliderBody,
    SpriteApproachCircle,
    SpriteCursor,
    SpriteCursorTrail,
    SpriteHitCircle,
} from "osu-beatmap-preview";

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

test("reads stored and deflated entries from a ZIP archive and ignores macOS metadata", async () => {
    const buffer = createTestZip([
        {name: "__MACOSX/._skin.ini", data: "ignored"},
        {name: "MySkin\\skin.ini", data: "[General]\nName: Test Skin\n", deflate: true},
        {name: "MySkin/hitcircle@2x.png", data: new Uint8Array([1, 2, 3, 4])},
    ]);

    const zip = openZipArchive(buffer, "test.osk");
    assert.equal(zip.entries.size, 2);

    const ini = zip.findEntry("skin.ini");
    assert.ok(ini);
    assert.equal(new TextDecoder().decode(await zip.readEntryBytes(ini)), "[General]\nName: Test Skin\n");

    const circle = zip.findEntry("hitcircle@2x.png");
    assert.ok(circle);
    assert.deepEqual(Array.from(await zip.readEntryBytes(circle)), [1, 2, 3, 4]);
});

test("rejects invalid non-ZIP buffers", () => {
    const invalid = new TextEncoder().encode("not a zip archive").buffer;
    assert.throws(() => openZipArchive(invalid, "broken.osk"), /Not a valid/);
});

test("parses skin.ini general, colours, and fonts sections", () => {
    const ini = parseSkinIni(`
        [General]
        Name: Neon Clean // comment
        Author: Mapper
        HitCircleOverlayAboveNumber: 0
        CursorCentre: 0
        CursorExpand: 0
        CursorRotate: 0
        AllowSliderBallTint: 1
        SliderBallFlip: 0
        AnimationFramerate: 30

        [Colours]
        Combo3: 10, 20, 30
        Combo1: 255, 100, 50
        SliderBorder: 240, 245, 255
        SliderTrackOverride: 40, 50, 60

        [Fonts]
        HitCirclePrefix: digits\\custom
        HitCircleOverlap: 4
    `);

    assert.equal(ini.name, "Neon Clean");
    assert.equal(ini.author, "Mapper");
    assert.equal(ini.hitCircleOverlayAboveNumber, false);
    assert.equal(ini.cursorCentre, false);
    assert.equal(ini.cursorExpand, false);
    assert.equal(ini.cursorRotate, false);
    assert.equal(ini.allowSliderBallTint, true);
    assert.equal(ini.sliderBallFlip, false);
    assert.equal(ini.animationFramerate, 30);
    assert.equal(ini.hitCirclePrefix, "digits/custom");
    assert.equal(ini.hitCircleOverlap, 4);
    assert.deepEqual(ini.comboColours, [
        {red: 255, green: 100, blue: 50, alpha: 1},
        {red: 10, green: 20, blue: 30, alpha: 1},
    ]);
    assert.deepEqual(ini.sliderBorder, {red: 240, green: 245, blue: 255, alpha: 1});
    assert.deepEqual(ini.sliderTrackOverride, {red: 40, green: 50, blue: 60, alpha: 1});
});

test("extracts playfield sprites with @2x preference, sequences, and custom digit prefixes", async () => {
    const buffer = createTestZip([
        {
            name: "Pack/skin.ini",
            data: "[General]\nName: Minimal\nAuthor: Alice\n[Fonts]\nHitCirclePrefix: score/num\n",
            deflate: true,
        },
        {name: "Pack/hitcircle.png", data: new Uint8Array([1])},
        {name: "Pack/hitcircle@2x.png", data: new Uint8Array([2, 2])},
        {name: "Pack/sliderb0.png", data: new Uint8Array([3])},
        {name: "Pack/sliderb1.png", data: new Uint8Array([4])},
        {name: "Pack/score/num-0@2x.png", data: new Uint8Array([5])},
        {name: "Pack/score/num-1.png", data: new Uint8Array([6])},
        {name: "Pack/menu-background.jpg", data: new Uint8Array([9, 9, 9, 9])},
    ]);

    const pkg = await extractSkinPackage(buffer, "minimal.osk");
    assert.equal(pkg.name, "Minimal");
    assert.equal(pkg.author, "Alice");
    assert.equal(pkg.hasSkinIni, true);
    assert.equal(pkg.slots.hitCircle?.length, 1);
    assert.equal(pkg.slots.hitCircle?.[0].density, 2);
    assert.equal(pkg.slots.sliderBall?.length, 2);
    assert.equal(pkg.digits["0"]?.density, 2);
    assert.equal(pkg.digits["1"]?.density, 1);
    assert.equal(pkg.spriteCount, 5);
});

test("rejects archives without skin.ini or recognized sprites", async () => {
    const buffer = createTestZip([
        {name: "readme.txt", data: "hello"},
    ]);

    await assert.rejects(() => extractSkinPackage(buffer, "empty.osk"), /No skin\.ini/);
});

test("decodes stored skin assets and builds an ArgonSkin with Sprite components and ClassicSliderBody", async () => {
    const fakeImage = /** @type {HTMLImageElement} */ ({});
    const fakeBlob = new Blob([new Uint8Array([1, 2, 3])], {type: "image/png"});
    const decoded = await decodeStoredSkin(
        {
            id: "test-skin",
            skinIniText: "[General]\nName: Test\n[Colours]\nCombo1: 200, 100, 50\nSliderBorder: 255, 255, 255\n",
            slots: {
                hitCircle: [{blob: fakeBlob, density: 2}],
                approachCircle: [{blob: fakeBlob, density: 2}],
                cursor: [{blob: fakeBlob, density: 1}],
                cursorTrail: [{blob: fakeBlob, density: 1}],
            },
            digits: {
                "1": {blob: fakeBlob, density: 2},
            },
        },
        {
            decodeSprite: async (_blob, density) => ({
                asset: {image: fakeImage, width: 128 / density, height: 128 / density},
                visibleDiameter: 32,
            }),
        },
    );

    const skin = buildOskSkin(decoded);
    assert.ok(skin instanceof ArgonSkin);
    assert.ok(skin.components.hitCircle instanceof SpriteHitCircle);
    assert.ok(skin.components.sliderHead instanceof SpriteHitCircle);
    assert.ok(skin.components.sliderTail instanceof SpriteHitCircle);
    assert.ok(skin.components.approachCircle instanceof SpriteApproachCircle);
    assert.ok(skin.components.sliderBody instanceof ClassicSliderBody);
    assert.ok(skin.components.cursor instanceof SpriteCursor);
    assert.ok(skin.components.cursorTrail instanceof SpriteCursorTrail);
    assert.deepEqual(skin.comboColours, [{red: 200, green: 100, blue: 50, alpha: 1}]);
    assert.equal(osuFrameDurationMs(4, undefined, undefined), 250);
    assert.equal(osuFrameDurationMs(4, 60, undefined), 1000 / 60);

    decoded.dispose();
});

for (const {setting, frameDurationMs} of [
    {setting: undefined, frameDurationMs: 50},
    {setting: "AnimationFramerate: 0", frameDurationMs: 50},
    {setting: "AnimationFramerate: -1", frameDurationMs: 50},
    {setting: "AnimationFramerate: 25", frameDurationMs: 40},
]) {
    test(`times 20 follow-point frames at ${frameDurationMs} ms with ${setting ?? "no AnimationFramerate"}`, async () => {
        const entries = Array.from({length: 20}, (_, frame) => ({name: `followpoint-${frame}.png`, data: [frame]}));
        entries.push({name: "skin.ini", data: `[General]\nName: Follow\n${setting ?? ""}\n`});
        const pkg = await extractSkinPackage(createTestZip(entries), "follow.osk");
        const decoded = await decodeStoredSkin(
            {id: "follow", skinIniText: pkg.skinIniText, slots: pkg.slots, digits: pkg.digits},
            {decodeSprite: async () => ({asset: {image: {}, width: 16, height: 16}})},
        );

        assert.equal(decoded.sequences.followPoint?.frames.length, 20);
        assert.equal(decoded.sequences.followPoint?.frameDurationMs, frameDurationMs);
        decoded.dispose();
    });
}

test("buildPreviewSkin applies Argon slider tails and follow-point overrides", () => {
    assert.equal(
        buildPreviewSkin(null, {showSliderTails: false, showFollowPoints: true}),
        undefined,
    );

    const customized = buildPreviewSkin(null, {showSliderTails: true, showFollowPoints: false});
    assert.ok(customized instanceof ArgonSkin);
    assert.ok(customized.components.sliderTail instanceof ArgonHitCircle);
    assert.equal(customized.components.followPoint, null);

    const oskOverride = buildOskSkin(
        {
            ini: parseSkinIni(""),
            sprites: {},
            sequences: {},
            hitCircleDigits: {},
            dispose() {},
        },
        {showSliderTails: false, showFollowPoints: false},
    );
    assert.ok(oskOverride.components.sliderBody instanceof ClassicSliderBody);
    assert.equal(oskOverride.components.sliderTail, null);
    assert.equal(oskOverride.components.followPoint, null);
});

test("normalizes preview settings, clamps ranges, and migrates legacy cursor preference", () => {
    assert.deepEqual(normalizePreviewSettings(null, true), {
        ...DEFAULT_PREVIEW_SETTINGS,
        cursorEnabled: true,
    });

    assert.deepEqual(
        normalizePreviewSettings({
            backgroundDim: 150,
            backgroundBlur: -5,
            cursorEnabled: false,
            cursorTrailEnabled: false,
            showSliderTails: true,
            showFollowPoints: false,
            autoPlayOnOpen: false,
            startAtPreviewPoint: false,
            loadFullBeatmap: false,
        }, true),
        {
            backgroundDim: 100,
            backgroundBlur: 0,
            cursorEnabled: false,
            cursorTrailEnabled: false,
            showSliderTails: true,
            showFollowPoints: false,
            autoPlayOnOpen: false,
            startAtPreviewPoint: false,
            loadFullBeatmap: false,
        },
    );
});
