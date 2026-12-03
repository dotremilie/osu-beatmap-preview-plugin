import {type BeatmapArchive, loadBeatmapArchive} from "./BeatmapArchive.ts";
import {
    type ArchiveValidators,
    type CachedBeatmapSet,
    clearBeatmapCache,
    getCachedBeatmapSet,
    markCachedBeatmapSetValidated,
    MAX_SINGLE_CACHED_OSZ_BYTES,
    saveCachedBeatmapSet,
} from "./BeatmapCache.ts";
import {isExtensionRuntime} from "./ExtensionRuntime.ts";

// Anything we are willing to download must also fit in the cache, or it would be fetched again.
export const MAX_REMOTE_OSZ_BYTES = MAX_SINGLE_CACHED_OSZ_BYTES;
/** Longest silence tolerated from the server. Slow but steady downloads are allowed to finish. */
export const REMOTE_OSZ_STALL_TIMEOUT_MS = 30_000;
export const RATE_LIMIT_DEFAULT_COOLDOWN_MS = 60_000;
export const CAPTCHA_COOLDOWN_MS = 15 * 60_000;
/** Age after which a cached set is confirmed with the server. Kept long: requests are rationed. */
export const REVALIDATE_AFTER_MS = 7 * 24 * 60 * 60_000;
/** Minimum spacing between checks of a set that looks behind its current .osu. */
export const OUTDATED_RECHECK_AFTER_MS = 60 * 60_000;
export const MAX_MEMORY_ARCHIVES = 5;

const MIN_RETRY_AFTER_MS = 5_000;
const MAX_RETRY_AFTER_MS = 6 * 60 * 60_000;
const UNAVAILABLE_STATUS_CODES = new Set([404, 410, 503]);
const REJECTED_KEY_STATUS_CODES = new Set([401, 403]);

export interface BeatmapSetPersistentCache {
    get(beatmapSetId: string): Promise<
        (Pick<CachedBeatmapSet, "archiveName" | "data"> & Partial<CachedBeatmapSet>) | null
    >;
    save(beatmapSetId: string, archiveName: string, data: ArrayBuffer, validators?: ArchiveValidators): Promise<boolean>;
    markValidated(beatmapSetId: string): Promise<void>;
    clear(): Promise<void>;
}

/** Remembers a server-imposed pause across popup sessions and background restarts. */
export interface CooldownStore {
    read(): Promise<number>;
    write(until: number): Promise<void>;
}

/**
 * Hands the download to someone who outlives the caller. Resolves `true` once the set is in the
 * persistent cache, or `false` if the caller has to download it itself.
 */
export type DownloadDelegate = (
    beatmapSetId: string,
    options: { signal: AbortSignal; outdated: boolean },
) => Promise<boolean>;

export interface LoadBeatmapSetOptions {
    signal?: AbortSignal;
    /** The caller has seen a newer .osu than the cached archive contains. */
    outdated?: boolean;
}

export interface BeatmapSetLoaderDependencies {
    fetchImpl?: typeof fetch;
    cache?: BeatmapSetPersistentCache;
    buildUrl?: (beatmapSetId: string) => string;
    now?: () => number;
    maxBytes?: number;
    timeoutMs?: number;
    maxMemoryEntries?: number;
    delegate?: DownloadDelegate;
    getApiKey?: () => Promise<string | null | undefined>;
    cooldown?: CooldownStore;
}

export interface BeatmapSetLoader {
    getMemoryCached(beatmapSetId: string): BeatmapArchive | null;
    load(beatmapSetId: string, options?: LoadBeatmapSetOptions): Promise<BeatmapArchive>;
    clearCache(): Promise<void>;
    isRateLimited(): boolean;
    isUnavailable(beatmapSetId: string): boolean;
}

export class BeatconnectLimitError extends Error {
    readonly retryAt: number;

    constructor(message: string, retryAt: number) {
        super(message);
        this.name = "BeatconnectLimitError";
        this.retryAt = retryAt;
    }
}

export function isValidBeatmapSetId(value: string): boolean {
    return /^[1-9]\d*$/.test(value);
}

export function getBeatconnectDownloadUrl(beatmapSetId: string, isDevBrowser = false): string {
    return isDevBrowser
        ? `/beatconnect-proxy/b/${beatmapSetId}/`
        : `https://beatconnect.io/b/${beatmapSetId}/`;
}

function getDefaultDownloadUrl(beatmapSetId: string): string {
    const isDev = Boolean((import.meta as { env?: { DEV?: boolean } }).env?.DEV);
    return getBeatconnectDownloadUrl(beatmapSetId, isDev && !isExtensionRuntime());
}

export function hasZipSignature(bytes: Uint8Array): boolean {
    if (bytes.byteLength < 4) {
        return false;
    }

    return bytes[0] === 0x50
        && bytes[1] === 0x4b
        && ((bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06));
}

export function parseFilenameFromContentDisposition(header: string | null, fallbackName: string): string {
    if (!header) {
        return fallbackName;
    }

    const utf8Match = header.match(/filename\*\s*=\s*(?:UTF-8''|utf-8'')([^;\r\n]+)/);
    if (utf8Match?.[1]) {
        try {
            const decoded = decodeURIComponent(utf8Match[1].trim().replace(/^["']|["']$/g, ""));
            if (decoded) {
                return decoded;
            }
        } catch {
            // Fall through to standard filename parsing.
        }
    }

    const quotedMatch = header.match(/filename\s*=\s*"([^"\r\n]+)"/i);
    if (quotedMatch?.[1]?.trim()) {
        return quotedMatch[1].trim();
    }

    const bareMatch = header.match(/filename\s*=\s*([^;\r\n]+)/i);
    if (bareMatch?.[1]?.trim()) {
        return bareMatch[1].trim();
    }

    return fallbackName;
}

export function parseRetryAfterMs(
    header: string | null,
    nowMs = Date.now(),
    fallbackMs = RATE_LIMIT_DEFAULT_COOLDOWN_MS,
): number {
    if (!header) {
        return fallbackMs;
    }

    const trimmed = header.trim();
    if (!trimmed) {
        return fallbackMs;
    }

    if (/^\d+$/.test(trimmed)) {
        const seconds = Number(trimmed);
        if (Number.isFinite(seconds)) {
            return Math.min(MAX_RETRY_AFTER_MS, Math.max(MIN_RETRY_AFTER_MS, seconds * 1000));
        }
    }

    const timestamp = Date.parse(trimmed);
    if (Number.isFinite(timestamp)) {
        return Math.min(MAX_RETRY_AFTER_MS, Math.max(MIN_RETRY_AFTER_MS, timestamp - nowMs));
    }

    return fallbackMs;
}

export function createAbortError(): Error {
    const error = new Error("The operation was aborted.");
    error.name = "AbortError";
    return error;
}

export function isAbortError(error: unknown): boolean {
    return error instanceof Error && error.name === "AbortError";
}

export async function readBoundedResponseBuffer(
    response: Response,
    maxBytes = MAX_REMOTE_OSZ_BYTES,
    signal?: AbortSignal,
    onProgress?: () => void,
): Promise<ArrayBuffer> {
    if (signal?.aborted) {
        throw createAbortError();
    }

    const contentLengthHeader = response.headers.get("content-length");
    if (contentLengthHeader) {
        const declaredLength = Number(contentLengthHeader);
        if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
            throw new Error(
                `Remote beatmap archive exceeds size limit (${Math.round(maxBytes / 1024 / 1024)} MiB).`,
            );
        }
    }

    if (!response.body) {
        const buffer = await response.arrayBuffer();
        if (buffer.byteLength > maxBytes) {
            throw new Error(
                `Remote beatmap archive exceeds size limit (${Math.round(maxBytes / 1024 / 1024)} MiB).`,
            );
        }
        return buffer;
    }

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    const onAbort = () => {
        void reader.cancel().catch(() => undefined);
    };
    signal?.addEventListener("abort", onAbort, {once: true});

    try {
        while (true) {
            if (signal?.aborted) {
                await reader.cancel().catch(() => undefined);
                throw createAbortError();
            }

            const {done, value} = await reader.read();
            if (done) {
                break;
            }

            if (!value || value.byteLength === 0) {
                continue;
            }

            onProgress?.();
            totalBytes += value.byteLength;
            if (totalBytes > maxBytes) {
                await reader.cancel().catch(() => undefined);
                throw new Error(
                    `Remote beatmap archive exceeds size limit (${Math.round(maxBytes / 1024 / 1024)} MiB).`,
                );
            }

            chunks.push(value);
        }
    } finally {
        signal?.removeEventListener("abort", onAbort);
        reader.releaseLock();
    }

    if (signal?.aborted) {
        throw createAbortError();
    }

    const merged = new Uint8Array(totalBytes);
    let offset = 0;

    for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
    }

    return merged.buffer;
}

interface InFlightEntry {
    readonly controller: AbortController;
    subscribers: number;
    readonly promise: Promise<BeatmapArchive>;
}

const defaultPersistentCache: BeatmapSetPersistentCache = {
    get: getCachedBeatmapSet,
    save: saveCachedBeatmapSet,
    markValidated: markCachedBeatmapSetValidated,
    clear: clearBeatmapCache,
};

export function createBeatmapSetLoader(deps: BeatmapSetLoaderDependencies = {}): BeatmapSetLoader {
    // Wrapped because browsers reject a `fetch` that is called detached from the global object.
    const fetchImpl: typeof fetch = deps.fetchImpl ?? ((input, init) => fetch(input, init));
    const cache = deps.cache ?? defaultPersistentCache;
    const buildUrl = deps.buildUrl ?? getDefaultDownloadUrl;
    const now = deps.now ?? (() => Date.now());
    const maxBytes = deps.maxBytes ?? MAX_REMOTE_OSZ_BYTES;
    const timeoutMs = deps.timeoutMs ?? REMOTE_OSZ_STALL_TIMEOUT_MS;
    const maxMemoryEntries = deps.maxMemoryEntries ?? MAX_MEMORY_ARCHIVES;

    const memoryArchives = new Map<string, BeatmapArchive>();
    const inFlight = new Map<string, InFlightEntry>();
    const unavailableSetIds = new Set<string>();
    let rateLimitedUntil = 0;

    const rememberInMemory = (beatmapSetId: string, archive: BeatmapArchive): BeatmapArchive => {
        memoryArchives.delete(beatmapSetId);
        memoryArchives.set(beatmapSetId, archive);

        while (memoryArchives.size > maxMemoryEntries) {
            const oldestKey = memoryArchives.keys().next().value;
            if (oldestKey === undefined) {
                break;
            }
            memoryArchives.delete(oldestKey);
        }

        return archive;
    };

    const getMemoryCached = (beatmapSetId: string): BeatmapArchive | null => {
        const archive = memoryArchives.get(beatmapSetId);
        // Re-inserting touches the LRU order.
        return archive ? rememberInMemory(beatmapSetId, archive) : null;
    };

    const startCooldown = async (message: string, durationMs: number): Promise<never> => {
        rateLimitedUntil = now() + durationMs;
        await deps.cooldown?.write(rateLimitedUntil).catch(() => undefined);
        throw new BeatconnectLimitError(message, rateLimitedUntil);
    };

    const assertNotCoolingDown = async (): Promise<void> => {
        if (deps.cooldown) {
            rateLimitedUntil = await deps.cooldown.read().catch(() => rateLimitedUntil);
        }

        if (now() < rateLimitedUntil) {
            throw new BeatconnectLimitError("Beatconnect download rate limit active.", rateLimitedUntil);
        }
    };

    const requestArchive = async (
        beatmapSetId: string,
        headers: Headers,
        signal: AbortSignal,
    ): Promise<Response> => {
        const url = buildUrl(beatmapSetId);
        // The key only ever goes to Beatconnect itself, never through a development proxy.
        const apiKey = url.startsWith("https://beatconnect.io/")
            ? (await deps.getApiKey?.().catch(() => null))?.trim()
            : undefined;

        if (apiKey) {
            try {
                const authorized = new Headers(headers);
                authorized.set("Token", apiKey);

                // Redirects are refused so the key can never be forwarded to another host.
                const response = await fetchImpl(url, {headers: authorized, signal, redirect: "error"});
                if (!REJECTED_KEY_STATUS_CODES.has(response.status)) {
                    return response;
                }
                console.warn(`Beatconnect rejected the API key (${response.status}), downloading without it`);
            } catch (error) {
                // The error is neither logged nor passed on: a browser may quote a rejected header value in it.
                if (signal.aborted) {
                    throw createAbortError();
                }
                console.warn("Authenticated Beatconnect request failed, downloading without the key");
            }
        }

        return fetchImpl(url, {headers, signal});
    };

    /** Downloads a set, or returns `null` when the server confirms that `cached` is still current. */
    const fetchArchive = async (
        beatmapSetId: string,
        controller: AbortController,
        cached: ArchiveValidators | null,
    ): Promise<BeatmapArchive | null> => {
        if (unavailableSetIds.has(beatmapSetId)) {
            throw new Error(`Beatmapset ${beatmapSetId} is not available on Beatconnect.`);
        }

        await assertNotCoolingDown();

        const headers = new Headers();
        if (cached?.etag) {
            headers.set("If-None-Match", cached.etag);
        }
        if (cached?.lastModified) {
            headers.set("If-Modified-Since", cached.lastModified);
        }

        let timedOut = false;
        let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
        const restartStallTimer = () => {
            clearTimeout(timeoutHandle);
            timeoutHandle = setTimeout(() => {
                timedOut = true;
                controller.abort();
            }, timeoutMs);
        };
        restartStallTimer();

        let buffer: ArrayBuffer;
        let archiveName = `${beatmapSetId}.osz`;
        let validators: ArchiveValidators;

        try {
            const response = await requestArchive(beatmapSetId, headers, controller.signal);

            if (response.status === 304 && cached) {
                await cache.markValidated(beatmapSetId).catch(() => undefined);
                return null;
            }

            if (response.status === 429) {
                return await startCooldown(
                    "Beatconnect download rate limit exceeded (429).",
                    parseRetryAfterMs(response.headers.get("retry-after"), now()),
                );
            }

            if (UNAVAILABLE_STATUS_CODES.has(response.status)) {
                unavailableSetIds.add(beatmapSetId);
                throw new Error(`Beatmapset ${beatmapSetId} unavailable on Beatconnect (${response.status}).`);
            }

            if (!response.ok) {
                throw new Error(`Beatconnect download failed with status ${response.status}.`);
            }

            const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
            if (contentType.includes("text/html")) {
                return await startCooldown(
                    "Beatconnect returned an HTML page (captcha) instead of an .osz archive.",
                    CAPTCHA_COOLDOWN_MS,
                );
            }

            archiveName = parseFilenameFromContentDisposition(
                response.headers.get("content-disposition"),
                archiveName,
            );
            validators = {
                etag: response.headers.get("etag") ?? undefined,
                lastModified: response.headers.get("last-modified") ?? undefined,
            };
            buffer = await readBoundedResponseBuffer(response, maxBytes, controller.signal, restartStallTimer);
        } catch (error) {
            // A timeout is a real failure, unlike the AbortError of a caller that lost interest.
            if (timedOut) {
                throw new Error(`Beatconnect download for beatmapset ${beatmapSetId} timed out.`);
            }
            throw error;
        } finally {
            clearTimeout(timeoutHandle);
        }

        if (!hasZipSignature(new Uint8Array(buffer))) {
            throw new Error(`Downloaded payload for beatmapset ${beatmapSetId} is not a valid .osz archive.`);
        }

        const archive = await loadBeatmapArchive(buffer, archiveName);
        if (controller.signal.aborted) {
            throw createAbortError();
        }

        await cache.save(beatmapSetId, archiveName, buffer, validators).catch(() => false);
        return archive;
    };

    const needsRevalidation = (
        record: Partial<CachedBeatmapSet>,
        outdated: boolean,
    ): boolean => {
        const age = now() - (record.validatedAt ?? now());

        return outdated
            ? age >= OUTDATED_RECHECK_AFTER_MS
            : Boolean(record.etag || record.lastModified) && age >= REVALIDATE_AFTER_MS;
    };

    const readPersisted = async (beatmapSetId: string) => {
        const record = await cache.get(beatmapSetId);
        if (!record) {
            return null;
        }

        try {
            return {record, archive: await loadBeatmapArchive(record.data, record.archiveName)};
        } catch (error) {
            console.warn(`Cached .osz for beatmapset ${beatmapSetId} was unreadable, re-downloading`, error);
            return null;
        }
    };

    const runDownload = async (
        beatmapSetId: string,
        controller: AbortController,
        outdated: boolean,
    ): Promise<BeatmapArchive> => {
        const cached = await readPersisted(beatmapSetId);
        if (controller.signal.aborted) {
            throw createAbortError();
        }

        if (cached && !needsRevalidation(cached.record, outdated)) {
            return rememberInMemory(beatmapSetId, cached.archive);
        }

        try {
            if (deps.delegate) {
                if (await deps.delegate(beatmapSetId, {signal: controller.signal, outdated})) {
                    const delivered = await readPersisted(beatmapSetId);
                    if (delivered) {
                        return rememberInMemory(beatmapSetId, delivered.archive);
                    }
                }
                if (controller.signal.aborted) {
                    throw createAbortError();
                }
            }

            const downloaded = await fetchArchive(beatmapSetId, controller, cached?.record ?? null);
            // `null` is only returned when there was a cached copy to confirm.
            return rememberInMemory(beatmapSetId, downloaded ?? cached!.archive);
        } catch (error) {
            // An old copy is still better than none when the server cannot be asked.
            // A stall also aborts the controller, but it fails with an ordinary error.
            if (cached && !(controller.signal.aborted && isAbortError(error))) {
                console.warn(`Could not refresh beatmapset ${beatmapSetId}, using the cached copy`, error);
                return rememberInMemory(beatmapSetId, cached.archive);
            }
            throw error;
        }
    };

    const load = (beatmapSetId: string, options: LoadBeatmapSetOptions = {}): Promise<BeatmapArchive> => {
        if (!isValidBeatmapSetId(beatmapSetId)) {
            return Promise.reject(new Error(`Invalid beatmapset ID: ${beatmapSetId}`));
        }

        const {signal, outdated = false} = options;
        if (signal?.aborted) {
            return Promise.reject(createAbortError());
        }

        const cached = outdated ? null : getMemoryCached(beatmapSetId);
        if (cached) {
            return Promise.resolve(cached);
        }

        let entry = inFlight.get(beatmapSetId);
        if (!entry) {
            const controller = new AbortController();
            const promise = runDownload(beatmapSetId, controller, outdated).finally(() => {
                if (inFlight.get(beatmapSetId)?.controller === controller) {
                    inFlight.delete(beatmapSetId);
                }
            });

            entry = {
                controller,
                subscribers: 0,
                promise,
            };
            inFlight.set(beatmapSetId, entry);
        }

        const activeEntry = entry;
        activeEntry.subscribers += 1;

        return new Promise<BeatmapArchive>((resolve, reject) => {
            let settled = false;

            const onAbort = () => {
                if (settled) {
                    return;
                }
                settled = true;
                activeEntry.subscribers = Math.max(0, activeEntry.subscribers - 1);
                // Deferred so that a caller that aborts and immediately asks for the same set
                // again (e.g. another difficulty) keeps the download that is already running.
                queueMicrotask(() => {
                    if (activeEntry.subscribers > 0) {
                        return;
                    }
                    activeEntry.controller.abort();
                    if (inFlight.get(beatmapSetId) === activeEntry) {
                        inFlight.delete(beatmapSetId);
                    }
                });
                reject(createAbortError());
            };

            signal?.addEventListener("abort", onAbort, {once: true});

            activeEntry.promise.then(
                archive => {
                    if (settled) {
                        return;
                    }
                    settled = true;
                    signal?.removeEventListener("abort", onAbort);
                    resolve(archive);
                },
                error => {
                    if (settled) {
                        return;
                    }
                    settled = true;
                    signal?.removeEventListener("abort", onAbort);
                    reject(error);
                },
            );
        });
    };

    const clearCache = async (): Promise<void> => {
        for (const entry of inFlight.values()) {
            entry.controller.abort();
        }
        inFlight.clear();
        memoryArchives.clear();
        unavailableSetIds.clear();
        rateLimitedUntil = 0;
        await cache.clear();
    };

    return {
        getMemoryCached,
        load,
        clearCache,
        isRateLimited: () => now() < rateLimitedUntil,
        isUnavailable: beatmapSetId => unavailableSetIds.has(beatmapSetId),
    };
}
