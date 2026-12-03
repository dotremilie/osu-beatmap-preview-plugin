import assert from "node:assert/strict";
import test from "node:test";
import {deflateRawSync} from "node:zlib";
import {getBeatmapSetIdFromUrl} from "../src/utils/Beatmap.ts";
import {findArchiveDifficultyIndex, isArchiveOutdated, loadBeatmapArchive} from "../src/utils/BeatmapArchive.ts";
import {createKeepAlive, serveBeatmapSetPort} from "../src/utils/BeatmapSetBackground.ts";
import {createBackgroundDelegate} from "../src/utils/BeatmapSetDelegate.ts";
import {createBeatconnectStorage} from "../src/utils/BeatmapSetProtocol.ts";
import {selectBeatmapSetIdsToEvict} from "../src/utils/BeatmapCache.ts";
import {
    BeatconnectLimitError,
    createBeatmapSetLoader,
    OUTDATED_RECHECK_AFTER_MS,
    REVALIDATE_AFTER_MS,
    getBeatconnectDownloadUrl,
    hasZipSignature,
    parseFilenameFromContentDisposition,
    parseRetryAfterMs,
    readBoundedResponseBuffer,
} from "../src/utils/Beatconnect.ts";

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

        const local = new Uint8Array(30 + nameBytes.length);
        const localView = new DataView(local.buffer);
        localView.setUint32(0, 0x04034b50, true);
        localView.setUint16(8, method, true);
        localView.setUint32(18, payload.length, true);
        localView.setUint32(22, rawBytes.length, true);
        localView.setUint16(26, nameBytes.length, true);
        local.set(nameBytes, 30);

        const central = new Uint8Array(46 + nameBytes.length);
        const centralView = new DataView(central.buffer);
        centralView.setUint32(0, 0x02014b50, true);
        centralView.setUint16(10, method, true);
        centralView.setUint32(20, payload.length, true);
        centralView.setUint32(24, rawBytes.length, true);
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
    eocdView.setUint16(8, entries.length, true);
    eocdView.setUint16(10, entries.length, true);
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

function createSampleOszBuffer() {
    return createTestZip([
        {
            name: "Easy.osu",
            data: "osu file format v14\n[General]\nAudioFilename: audio.mp3\nMode: 0\n[Metadata]\nTitle: Renatus\nArtist: Soleily\nCreator: Deif\nVersion: Easy\nBeatmapID: 557820\nBeatmapSetID: 241526\n",
            deflate: true,
        },
        {
            name: "Insane.osu",
            data: "osu file format v14\n[General]\nAudioFilename: audio.mp3\nMode: 0\n[Metadata]\nTitle: Renatus\nArtist: Soleily\nCreator: Deif\nVersion: Insane\nBeatmapID: 557821\nBeatmapSetID: 241526\n",
        },
        {name: "audio.mp3", data: new Uint8Array([1, 2, 3, 4])},
        {name: "bg.jpg", data: new Uint8Array([5, 6, 7, 8])},
    ]);
}

function createMockPersistentCache(now = Date.now) {
    const store = new Map();
    return {
        store,
        async get(beatmapSetId) {
            return store.get(beatmapSetId) ?? null;
        },
        async save(beatmapSetId, archiveName, data, validators) {
            store.set(beatmapSetId, {archiveName, data, ...validators, validatedAt: now()});
            return true;
        },
        async markValidated(beatmapSetId) {
            store.get(beatmapSetId).validatedAt = now();
        },
        async clear() {
            store.clear();
        },
    };
}

test("extracts beatmapset IDs from osu! beatmapset and discussion URLs", () => {
    assert.equal(getBeatmapSetIdFromUrl("https://osu.ppy.sh/beatmapsets/241526#osu/557821"), "241526");
    assert.equal(getBeatmapSetIdFromUrl("osu.ppy.sh/beatmapsets/999/discussion/43210/timeline"), "999");
    assert.equal(getBeatmapSetIdFromUrl("https://new.ppy.sh/beatmapsets/42"), "42");
    assert.equal(getBeatmapSetIdFromUrl("https://osu.ppy.sh/b/557821"), null);
    assert.equal(getBeatmapSetIdFromUrl("https://example.com/beatmapsets/241526"), null);
    assert.equal(getBeatmapSetIdFromUrl("557821"), null);
});

test("matches archive difficulties by BeatmapID first and falls back to version", async () => {
    const archive = await loadBeatmapArchive(createSampleOszBuffer(), "241526.osz");
    assert.deepEqual(archive.difficulties.map(d => d.beatmapId), ["557820", "557821"]);
    assert.equal(findArchiveDifficultyIndex(archive, "557821", "WrongVersion"), 1);
    assert.equal(findArchiveDifficultyIndex(archive, null, "easy"), 0);
    assert.equal(findArchiveDifficultyIndex(archive, "999999", "Missing"), -1);
});

test("evicts least-recently-used cached beatmapsets while respecting protected entries", () => {
    const entries = [
        {beatmapSetId: "1", sizeBytes: 40, lastAccessedAt: 100},
        {beatmapSetId: "2", sizeBytes: 40, lastAccessedAt: 200},
        {beatmapSetId: "3", sizeBytes: 40, lastAccessedAt: 300},
        {beatmapSetId: "4", sizeBytes: 40, lastAccessedAt: 400},
    ];

    assert.deepEqual(selectBeatmapSetIdsToEvict(entries, "4", 3, 1000), ["1"]);
    assert.deepEqual(selectBeatmapSetIdsToEvict(entries, "4", 10, 90), ["1", "2"]);
    assert.deepEqual(selectBeatmapSetIdsToEvict(entries, "1", 3, 1000), ["2"]);
    assert.deepEqual(selectBeatmapSetIdsToEvict(entries, "4", 10, 1000), []);
});

test("parses Beatconnect download URLs, filenames, Retry-After headers, and ZIP signatures", () => {
    assert.equal(getBeatconnectDownloadUrl("241526", false), "https://beatconnect.io/b/241526/");
    assert.equal(getBeatconnectDownloadUrl("241526", true), "/beatconnect-proxy/b/241526/");

    assert.equal(
        parseFilenameFromContentDisposition('attachment; filename="241526 Soleily - Renatus.osz"', "241526.osz"),
        "241526 Soleily - Renatus.osz",
    );
    assert.equal(
        parseFilenameFromContentDisposition("attachment; filename*=UTF-8''241526%20Song.osz", "241526.osz"),
        "241526 Song.osz",
    );
    assert.equal(parseFilenameFromContentDisposition(null, "241526.osz"), "241526.osz");

    assert.equal(parseRetryAfterMs("30", 0), 30_000);
    assert.equal(parseRetryAfterMs("1", 0), 5_000);
    assert.equal(parseRetryAfterMs("3600", 0), 3_600_000);
    assert.equal(parseRetryAfterMs("999999", 0), 21_600_000);
    assert.equal(parseRetryAfterMs(null, 0, 45_000), 45_000);

    assert.equal(hasZipSignature(new Uint8Array([0x50, 0x4b, 0x03, 0x04])), true);
    assert.equal(hasZipSignature(new Uint8Array([0x3c, 0x21, 0x44, 0x4f])), false);
});

test("rejects responses exceeding the byte limit from Content-Length or streamed chunks", async () => {
    const oversizedHeaderResponse = new Response(new Uint8Array([1, 2, 3]), {
        headers: {"content-length": "9999"},
    });
    await assert.rejects(() => readBoundedResponseBuffer(oversizedHeaderResponse, 100), /exceeds size limit/);

    const stream = new ReadableStream({
        start(controller) {
            controller.enqueue(new Uint8Array(60));
            controller.enqueue(new Uint8Array(60));
            controller.close();
        },
    });
    const oversizedStreamResponse = new Response(stream);
    await assert.rejects(() => readBoundedResponseBuffer(oversizedStreamResponse, 100), /exceeds size limit/);
});

test("downloads once, deduplicates concurrent requests, and serves subsequent sessions from persistent cache", async () => {
    const persistentCache = createMockPersistentCache();
    const oszBuffer = createSampleOszBuffer();
    let fetchCount = 0;
    let lastRequestHeaders = null;

    const mockFetch = async (_url, init) => {
        fetchCount += 1;
        lastRequestHeaders = init?.headers;
        await new Promise(resolve => setTimeout(resolve, 15));
        return new Response(oszBuffer.slice(0), {
            status: 200,
            headers: {
                "content-type": "application/octet-stream",
                "content-disposition": 'attachment; filename="241526 Soleily - Renatus.osz"',
            },
        });
    };

    const loader = createBeatmapSetLoader({
        fetchImpl: mockFetch,
        cache: persistentCache,
        buildUrl: id => `https://beatconnect.io/b/${id}/`,
    });

    // Two concurrent loads for the same beatmapset share a single network fetch.
    const [first, second] = await Promise.all([loader.load("241526"), loader.load("241526")]);
    assert.equal(fetchCount, 1);
    assert.equal(first, second);
    assert.equal(first.archiveName, "241526 Soleily - Renatus.osz");
    assert.equal(lastRequestHeaders?.get("Token"), null);
    assert.equal(loader.getMemoryCached("241526"), first);

    // Subsequent call in same session hits memory cache without refetching.
    const third = await loader.load("241526");
    assert.equal(fetchCount, 1);
    assert.equal(third, first);

    // A fresh loader (simulating popup close & reopen) loads from persistent cache with 0 network requests.
    const secondSessionLoader = createBeatmapSetLoader({
        fetchImpl: mockFetch,
        cache: persistentCache,
        buildUrl: id => `https://beatconnect.io/b/${id}/`,
    });
    const fromPersistent = await secondSessionLoader.load("241526");
    assert.equal(fetchCount, 1);
    assert.equal(fromPersistent.difficulties.length, 2);
});

test("only aborts the shared download when all subscribers abort", async () => {
    const persistentCache = createMockPersistentCache();
    const oszBuffer = createSampleOszBuffer();
    let aborted = false;

    const mockFetch = (_url, init) => new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            resolve(new Response(oszBuffer.slice(0), {
                status: 200,
                headers: {"content-type": "application/octet-stream"},
            }));
        }, 30);

        init?.signal?.addEventListener("abort", () => {
            clearTimeout(timer);
            aborted = true;
            const err = new Error("Aborted");
            err.name = "AbortError";
            reject(err);
        });
    });

    const loader = createBeatmapSetLoader({fetchImpl: mockFetch, cache: persistentCache});
    const c1 = new AbortController();
    const c2 = new AbortController();

    const p1 = loader.load("241526", {signal: c1.signal});
    const p2 = loader.load("241526", {signal: c2.signal});

    c1.abort();
    await assert.rejects(() => p1, {name: "AbortError"});
    const archive = await p2;
    assert.equal(aborted, false);
    assert.equal(archive.difficulties.length, 2);
});

test("keeps the running download when a caller aborts and immediately asks again", async () => {
    let fetchCount = 0;
    const loader = createBeatmapSetLoader({
        fetchImpl: async () => {
            fetchCount += 1;
            await new Promise(resolve => setTimeout(resolve, 15));
            return new Response(createSampleOszBuffer());
        },
        cache: createMockPersistentCache(),
    });
    const first = new AbortController();

    const abandoned = loader.load("241526", {signal: first.signal});
    first.abort();
    const retried = loader.load("241526");

    await assert.rejects(() => abandoned, {name: "AbortError"});
    assert.equal((await retried).difficulties.length, 2);
    assert.equal(fetchCount, 1);
});

test("reports a stalled download as a failure but lets a slow steady one finish", async () => {
    const bytes = new Uint8Array(createSampleOszBuffer());
    const stalled = createBeatmapSetLoader({
        fetchImpl: (_url, init) => new Promise((_resolve, reject) => {
            init.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
        }),
        cache: createMockPersistentCache(),
        timeoutMs: 10,
    });

    await assert.rejects(() => stalled.load("1"), {name: "Error", message: /timed out/});

    const chunkSize = Math.ceil(bytes.length / 8);
    let offset = 0;
    const slow = createBeatmapSetLoader({
        fetchImpl: async () => new Response(new ReadableStream({
            async pull(controller) {
                await new Promise(resolve => setTimeout(resolve, 40));
                controller.enqueue(bytes.slice(offset, offset + chunkSize));
                offset += chunkSize;
                if (offset >= bytes.length) {
                    controller.close();
                }
            },
        })),
        cache: createMockPersistentCache(),
        // Shorter than the whole transfer (8 x 40 ms) but much longer than any single gap.
        timeoutMs: 200,
    });

    assert.equal((await slow.load("2")).difficulties.length, 2);
});

test("backs off on 429, negative-caches 404/503, and rejects HTML captcha pages without caching", async () => {
    const persistentCache = createMockPersistentCache();
    let currentTime = 1_000_000;
    let fetchCount = 0;
    let nextResponse = () => new Response("<html>captcha</html>", {
        status: 200,
        headers: {"content-type": "text/html; charset=utf-8"},
    });

    const loader = createBeatmapSetLoader({
        fetchImpl: async () => {
            fetchCount += 1;
            return nextResponse();
        },
        cache: persistentCache,
        now: () => currentTime,
    });

    // A captcha page is rejected, not cached, and treated as a limit.
    await assert.rejects(() => loader.load("100"), /HTML page/);
    assert.equal(persistentCache.store.size, 0);
    assert.equal(loader.isRateLimited(), true);
    currentTime += 16 * 60_000;

    // 404 negative-caches the set ID so subsequent calls skip network.
    nextResponse = () => new Response("Not Found", {status: 404});
    await assert.rejects(() => loader.load("4040"), /unavailable/);
    assert.equal(loader.isUnavailable("4040"), true);
    const countAfter404 = fetchCount;
    await assert.rejects(() => loader.load("4040"), /not available/);
    assert.equal(fetchCount, countAfter404);

    // 429 activates rate-limit cooldown, skipping network until cooldown expires.
    nextResponse = () => new Response("Too Many Requests", {status: 429, headers: {"retry-after": "30"}});
    await assert.rejects(() => loader.load("200"), /429/);
    assert.equal(loader.isRateLimited(), true);
    const countAfter429 = fetchCount;
    await assert.rejects(() => loader.load("201"), /rate limit active/);
    assert.equal(fetchCount, countAfter429);

    // Persistent cache hits still work during rate-limit cooldown.
    await persistentCache.save("241526", "241526.osz", createSampleOszBuffer());
    const cachedDuringCooldown = await loader.load("241526");
    assert.equal(cachedDuringCooldown.difficulties.length, 2);
    assert.equal(fetchCount, countAfter429);

    // After cooldown expires, network requests resume.
    currentTime += 31_000;
    assert.equal(loader.isRateLimited(), false);

    // Clearing cache resets memory, persistent store, unavailable set, and cooldown.
    await loader.clearCache();
    assert.equal(persistentCache.store.size, 0);
    assert.equal(loader.isUnavailable("4040"), false);
});

const ok = (headers = {}) => new Response(createSampleOszBuffer(), {headers});

test("confirms an old cached set with its validators and keeps it when unchanged or unreachable", async () => {
    let currentTime = 1_000_000;
    const cache = createMockPersistentCache(() => currentTime);
    const requests = [];
    let respond = () => ok({etag: '"v1"', "last-modified": "Sat, 10 Aug 2019 05:30:34 GMT"});
    const createLoader = () => createBeatmapSetLoader({
        fetchImpl: async (_url, init) => {
            requests.push(init.headers);
            return respond();
        },
        cache,
        now: () => currentTime,
    });

    await createLoader().load("241526");
    currentTime += REVALIDATE_AFTER_MS - 1;
    await createLoader().load("241526");
    assert.equal(requests.length, 1);

    currentTime += 1;
    respond = () => new Response(null, {status: 304});
    assert.equal((await createLoader().load("241526")).difficulties.length, 2);
    assert.equal(requests[1].get("If-None-Match"), '"v1"');
    assert.equal(requests[1].get("If-Modified-Since"), "Sat, 10 Aug 2019 05:30:34 GMT");
    assert.equal(cache.store.get("241526").validatedAt, currentTime);

    currentTime += REVALIDATE_AFTER_MS;
    respond = () => {
        throw new TypeError("offline");
    };
    assert.equal((await createLoader().load("241526")).difficulties.length, 2);

    respond = () => ok({etag: '"v2"'});
    await createLoader().load("241526");
    assert.equal(cache.store.get("241526").etag, '"v2"');
});

test("rechecks a set that looks outdated, but not more than once per interval", async () => {
    let currentTime = 1_000_000;
    let fetchCount = 0;
    const loader = createBeatmapSetLoader({
        fetchImpl: async () => {
            fetchCount += 1;
            return ok({etag: `"v${fetchCount}"`});
        },
        cache: createMockPersistentCache(() => currentTime),
        now: () => currentTime,
    });

    const first = await loader.load("241526");
    await loader.load("241526", {outdated: true});
    assert.equal(fetchCount, 1);

    currentTime += OUTDATED_RECHECK_AFTER_MS;
    assert.equal(await loader.load("241526"), loader.getMemoryCached("241526"));
    assert.equal(fetchCount, 1);
    assert.notEqual(await loader.load("241526", {outdated: true}), first);
    assert.equal(fetchCount, 2);
});

test("detects archives that lag behind the current .osu", async () => {
    const archive = await loadBeatmapArchive(createSampleOszBuffer(), "241526.osz");
    const easy = archive.difficulties[0];
    const current = {beatmapId: easy.beatmapId, text: `\uFEFF${easy.text.replaceAll("\n", "\r\n")}`, audioPath: "Audio.mp3"};

    assert.equal(isArchiveOutdated(archive, current), false);
    assert.equal(isArchiveOutdated(archive, {...current, audioPath: "new-audio.mp3"}), true);
    assert.equal(isArchiveOutdated(archive, {...current, text: `${easy.text}\nTags: remapped`}), true);
    assert.equal(isArchiveOutdated(archive, {...current, beatmapId: "999"}), true);
});

test("sends a saved API key only as a header and falls back to anonymous downloads", async () => {
    const calls = [];
    let status = 200;
    const loader = createBeatmapSetLoader({
        fetchImpl: async (url, init) => {
            calls.push({url, init});
            return init.headers.has("Token") && status !== 200 ? new Response("no", {status}) : ok();
        },
        cache: createMockPersistentCache(),
        getApiKey: async () => " secret ",
    });

    await loader.load("1");
    assert.equal(calls[0].init.headers.get("Token"), "secret");
    assert.equal(calls[0].init.redirect, "error");
    assert.equal(calls[0].url.includes("secret"), false);

    status = 401;
    await loader.load("2");
    assert.equal(calls.length, 3);
    assert.equal(calls[2].init.headers.has("Token"), false);
});

test("never sends the API key through the development proxy", async () => {
    const calls = [];
    const loader = createBeatmapSetLoader({
        fetchImpl: async (_url, init) => {
            calls.push(init);
            return ok();
        },
        cache: createMockPersistentCache(),
        buildUrl: id => getBeatconnectDownloadUrl(id, true),
        getApiKey: async () => "secret",
    });

    await loader.load("1");
    assert.equal(calls[0].headers.has("Token"), false);
});

test("never logs the API key, even when a malformed one meets a cancelled load", async t => {
    let currentTime = 1_000_000;
    let caller;
    const logged = [];
    t.mock.method(console, "warn", (...args) => logged.push(args.map(String).join(" ")));
    const loader = createBeatmapSetLoader({
        fetchImpl: async () => ok({etag: '"v1"'}),
        cache: createMockPersistentCache(() => currentTime),
        now: () => currentTime,
        maxMemoryEntries: 0,
        getApiKey: async () => {
            if (!caller) {
                return "";
            }
            caller.abort();
            await new Promise(resolve => setTimeout(resolve, 5));
            return "hidden\u0000value";
        },
    });

    await loader.load("241526");
    currentTime += REVALIDATE_AFTER_MS;
    caller = new AbortController();
    await assert.rejects(() => loader.load("241526", {signal: caller.signal}), {name: "AbortError"});
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.deepEqual(logged.filter(line => line.includes("hidden")), []);
});

test("keeps the cached copy when refreshing it stalls", async () => {
    let currentTime = 1_000_000;
    let stall = false;
    const loader = createBeatmapSetLoader({
        fetchImpl: (_url, init) => stall
            ? new Promise((_resolve, reject) => {
                init.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
            })
            : Promise.resolve(ok({etag: '"v1"'})),
        cache: createMockPersistentCache(() => currentTime),
        now: () => currentTime,
        maxMemoryEntries: 0,
        timeoutMs: 10,
    });

    await loader.load("241526");
    currentTime += REVALIDATE_AFTER_MS;
    stall = true;
    assert.equal((await loader.load("241526")).difficulties.length, 2);
});

test("remembers a rate limit across loader instances", async () => {
    const values = new Map();
    const storage = createBeatconnectStorage(
        async key => values.get(key),
        async (key, value) => void values.set(key, value),
    );
    let fetchCount = 0;
    const createLoader = () => createBeatmapSetLoader({
        ...storage,
        fetchImpl: async () => {
            fetchCount += 1;
            return new Response("slow down", {status: 429, headers: {"retry-after": "3600"}});
        },
        cache: createMockPersistentCache(),
        now: () => 1000,
    });

    await assert.rejects(() => createLoader().load("1"), BeatconnectLimitError);
    await assert.rejects(() => createLoader().load("2"), error => error.retryAt === 3_601_000);
    assert.equal(fetchCount, 1);
});

function createPortPair() {
    const createEnd = () => ({message: [], disconnect: [], open: true});
    const popup = createEnd();
    const background = createEnd();
    const wrap = (self, other) => ({
        postMessage(message) {
            if (!self.open || !other.open) {
                throw new Error("Attempting to use a disconnected port object");
            }
            const copy = structuredClone(message);
            queueMicrotask(() => other.message.forEach(listener => listener(copy)));
        },
        disconnect() {
            if (self.open) {
                self.open = false;
                queueMicrotask(() => other.disconnect.forEach(listener => listener()));
            }
        },
        onMessage: {addListener: listener => self.message.push(listener)},
        onDisconnect: {addListener: listener => self.disconnect.push(listener)},
    });

    return {popup: wrap(popup, background), background: wrap(background, popup)};
}

function createBackgroundSetup(respond) {
    const cache = createMockPersistentCache();
    const state = {fetchCount: 0, aborted: false, activeJobs: 0, ports: []};
    const backgroundLoader = createBeatmapSetLoader({
        fetchImpl: (_url, init) => {
            state.fetchCount += 1;
            init.signal.addEventListener("abort", () => state.aborted = true);
            return new Promise((resolve, reject) => {
                const timer = setTimeout(() => resolve(respond()), 20);
                init.signal.addEventListener("abort", () => {
                    clearTimeout(timer);
                    reject(new DOMException("Aborted", "AbortError"));
                });
            });
        },
        cache,
        maxMemoryEntries: 0,
    });
    const delegate = createBackgroundDelegate(async () => {
        const pair = createPortPair();
        state.ports.push(pair);
        serveBeatmapSetPort(pair.background, {
            loader: backgroundLoader,
            isPersisted: async id => cache.store.has(id),
            keepAlive: () => {
                state.activeJobs += 1;
                return () => state.activeJobs -= 1;
            },
        });
        return pair.popup;
    });
    const popupLoader = createBeatmapSetLoader({
        fetchImpl: () => assert.fail("the popup must not download by itself"),
        cache,
        delegate,
    });

    return {cache, state, popupLoader};
}

const settle = () => new Promise(resolve => setTimeout(resolve, 60));

test("downloads in the background and hands the set to the popup through the cache", async () => {
    const {state, popupLoader} = createBackgroundSetup(() => ok());

    assert.equal((await popupLoader.load("241526")).difficulties.length, 2);
    assert.equal(state.fetchCount, 1);
    assert.equal(state.activeJobs, 0);
});

test("keeps downloading after the popup closes, but stops when the popup cancels", async () => {
    const closing = createBackgroundSetup(() => ok());
    void closing.popupLoader.load("241526").catch(() => undefined);
    await new Promise(resolve => setTimeout(resolve, 5));
    closing.state.ports[0].popup.disconnect();
    await settle();
    assert.equal(closing.state.aborted, false);
    assert.equal(closing.cache.store.has("241526"), true);

    const cancelling = createBackgroundSetup(() => ok());
    const controller = new AbortController();
    const pending = cancelling.popupLoader.load("241526", {signal: controller.signal});
    await new Promise(resolve => setTimeout(resolve, 5));
    controller.abort();
    await assert.rejects(() => pending, {name: "AbortError"});
    await settle();
    assert.equal(cancelling.state.aborted, true);
    assert.equal(cancelling.cache.store.size, 0);
    assert.equal(cancelling.state.activeJobs, 0);
});

test("carries a background rate limit back to the popup", async () => {
    const {popupLoader} = createBackgroundSetup(() => new Response("", {status: 429}));

    await assert.rejects(() => popupLoader.load("241526"), BeatconnectLimitError);
});

test("downloads in the popup when the background script goes away", async () => {
    const delegate = createBackgroundDelegate(async () => {
        const pair = createPortPair();
        pair.background.onMessage.addListener(() => pair.background.disconnect());
        return pair.popup;
    });
    const loader = createBeatmapSetLoader({fetchImpl: async () => ok(), cache: createMockPersistentCache(), delegate});

    assert.equal((await loader.load("241526")).difficulties.length, 2);
});

test("pings only while background jobs are running", async () => {
    let pings = 0;
    const keepAlive = createKeepAlive(() => pings += 1, 5);
    const releaseFirst = keepAlive();
    const releaseSecond = keepAlive();
    releaseFirst();
    releaseFirst();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.ok(pings > 0);
    releaseSecond();
    const afterRelease = pings;
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(pings, afterRelease);
});
