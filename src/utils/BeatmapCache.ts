const DB_NAME = "osu-beatmap-preview-osz-cache";
const DB_VERSION = 2;
const ARCHIVES_STORE = "archives";
// Sizes and access times live apart from the archive bytes, so listing or touching
// the cache never has to read (or rewrite) hundreds of megabytes.
const META_STORE = "meta";

export const MAX_SINGLE_CACHED_OSZ_BYTES = 128 * 1024 * 1024;
export const MAX_TOTAL_CACHED_OSZ_BYTES = 384 * 1024 * 1024;
export const MAX_CACHED_OSZ_COUNT = 20;

/** HTTP validators used to ask the server whether a cached archive is still current. */
export interface ArchiveValidators {
    readonly etag?: string;
    readonly lastModified?: string;
}

interface StoredArchive {
    readonly beatmapSetId: string;
    readonly archiveName: string;
    readonly data: ArrayBuffer;
}

export interface CachedBeatmapSet extends ArchiveValidators {
    readonly archiveName: string;
    readonly data: ArrayBuffer;
    /** When the server last confirmed this copy, in epoch milliseconds. */
    readonly validatedAt: number;
}

export interface BeatmapCacheEntryMeta {
    readonly beatmapSetId: string;
    readonly sizeBytes: number;
    readonly lastAccessedAt: number;
}

interface StoredMeta extends BeatmapCacheEntryMeta, ArchiveValidators {
    readonly validatedAt: number;
}

export interface BeatmapCacheStats {
    readonly count: number;
    readonly totalBytes: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openBeatmapCacheDb(): Promise<IDBDatabase> {
    if (dbPromise) {
        return dbPromise;
    }

    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
        if (typeof indexedDB === "undefined") {
            reject(new Error("IndexedDB is not available in this browser context."));
            return;
        }

        const request = indexedDB.open(DB_NAME, DB_VERSION);

        request.onupgradeneeded = () => {
            const db = request.result;
            // It is only a cache, so an older layout is dropped instead of migrated.
            for (const name of Array.from(db.objectStoreNames)) {
                db.deleteObjectStore(name);
            }
            db.createObjectStore(ARCHIVES_STORE, {keyPath: "beatmapSetId"});
            db.createObjectStore(META_STORE, {keyPath: "beatmapSetId"});
        };

        request.onsuccess = () => {
            const db = request.result;
            db.onversionchange = () => {
                db.close();
                dbPromise = null;
            };
            resolve(db);
        };

        request.onerror = () => {
            dbPromise = null;
            reject(request.error ?? new Error("Failed to open beatmap cache database."));
        };
    });

    return dbPromise;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed."));
    });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
    return new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed."));
        tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted."));
    });
}

/**
 * Selects the least-recently-used beatmapsets to evict so the cache stays within both
 * entry count and byte size budgets. `protectedId` (e.g. a newly inserted record) is never evicted.
 */
export function selectBeatmapSetIdsToEvict(
    entries: readonly BeatmapCacheEntryMeta[],
    protectedId?: string,
    maxCount = MAX_CACHED_OSZ_COUNT,
    maxTotalBytes = MAX_TOTAL_CACHED_OSZ_BYTES,
): string[] {
    let totalBytes = entries.reduce((sum, entry) => sum + Math.max(0, entry.sizeBytes), 0);
    let remainingCount = entries.length;

    if (remainingCount <= maxCount && totalBytes <= maxTotalBytes) {
        return [];
    }

    const candidates = entries
        .filter(entry => entry.beatmapSetId !== protectedId)
        .sort((a, b) => a.lastAccessedAt - b.lastAccessedAt || a.beatmapSetId.localeCompare(b.beatmapSetId));

    const toEvict: string[] = [];

    for (const candidate of candidates) {
        if (remainingCount <= maxCount && totalBytes <= maxTotalBytes) {
            break;
        }

        toEvict.push(candidate.beatmapSetId);
        remainingCount -= 1;
        totalBytes -= Math.max(0, candidate.sizeBytes);
    }

    return toEvict;
}

function readAllEntryMeta(tx: IDBTransaction): Promise<StoredMeta[]> {
    return requestToPromise(tx.objectStore(META_STORE).getAll() as IDBRequest<StoredMeta[]>);
}

function readEntryMeta(tx: IDBTransaction, beatmapSetId: string): Promise<StoredMeta | undefined> {
    return requestToPromise(tx.objectStore(META_STORE).get(beatmapSetId) as IDBRequest<StoredMeta | undefined>);
}

export async function getCachedBeatmapSet(beatmapSetId: string): Promise<CachedBeatmapSet | null> {
    try {
        const db = await openBeatmapCacheDb();
        const tx = db.transaction([ARCHIVES_STORE, META_STORE], "readwrite");
        const done = transactionDone(tx).catch(() => undefined);
        const [record, meta] = await Promise.all([
            requestToPromise(tx.objectStore(ARCHIVES_STORE).get(beatmapSetId) as IDBRequest<StoredArchive | undefined>),
            readEntryMeta(tx, beatmapSetId),
        ]);

        if (!record || !(record.data instanceof ArrayBuffer) || record.data.byteLength === 0) {
            return null;
        }

        const touched: StoredMeta = {
            ...meta,
            beatmapSetId,
            sizeBytes: record.data.byteLength,
            lastAccessedAt: Date.now(),
            validatedAt: meta?.validatedAt ?? 0,
        };
        tx.objectStore(META_STORE).put(touched);
        await done;

        return {
            archiveName: record.archiveName,
            data: record.data,
            validatedAt: touched.validatedAt,
            etag: touched.etag,
            lastModified: touched.lastModified,
        };
    } catch {
        return null;
    }
}

export async function saveCachedBeatmapSet(
    beatmapSetId: string,
    archiveName: string,
    data: ArrayBuffer,
    validators: ArchiveValidators = {},
): Promise<boolean> {
    if (data.byteLength === 0 || data.byteLength > MAX_SINGLE_CACHED_OSZ_BYTES) {
        return false;
    }

    const now = Date.now();
    const record: StoredArchive = {beatmapSetId, archiveName, data};
    const meta: StoredMeta = {
        ...validators,
        beatmapSetId,
        sizeBytes: data.byteLength,
        lastAccessedAt: now,
        validatedAt: now,
    };

    try {
        const db = await openBeatmapCacheDb();
        const tx = db.transaction([ARCHIVES_STORE, META_STORE], "readwrite");
        const done = transactionDone(tx);
        const existing = await readAllEntryMeta(tx);
        const projected = [...existing.filter(entry => entry.beatmapSetId !== beatmapSetId), meta];

        for (const id of selectBeatmapSetIdsToEvict(projected, beatmapSetId)) {
            tx.objectStore(ARCHIVES_STORE).delete(id);
            tx.objectStore(META_STORE).delete(id);
        }

        tx.objectStore(ARCHIVES_STORE).put(record);
        tx.objectStore(META_STORE).put(meta);
        await done;
        return true;
    } catch (error) {
        console.warn("Could not persist downloaded beatmapset to IndexedDB cache", error);
        return false;
    }
}

export async function markCachedBeatmapSetValidated(beatmapSetId: string): Promise<void> {
    try {
        const db = await openBeatmapCacheDb();
        const tx = db.transaction(META_STORE, "readwrite");
        const done = transactionDone(tx);
        const meta = await readEntryMeta(tx, beatmapSetId);

        if (meta) {
            tx.objectStore(META_STORE).put({...meta, validatedAt: Date.now()});
        }

        await done;
    } catch (error) {
        console.warn("Could not update the beatmapset cache", error);
    }
}

export async function hasCachedBeatmapSet(beatmapSetId: string): Promise<boolean> {
    try {
        const db = await openBeatmapCacheDb();
        return await readEntryMeta(db.transaction(META_STORE, "readonly"), beatmapSetId) !== undefined;
    } catch {
        return false;
    }
}

export async function getBeatmapCacheStats(): Promise<BeatmapCacheStats> {
    try {
        const db = await openBeatmapCacheDb();
        const metas = await readAllEntryMeta(db.transaction(META_STORE, "readonly"));

        return {
            count: metas.length,
            totalBytes: metas.reduce((sum, item) => sum + Math.max(0, item.sizeBytes), 0),
        };
    } catch {
        return {count: 0, totalBytes: 0};
    }
}

export async function clearBeatmapCache(): Promise<void> {
    try {
        const db = await openBeatmapCacheDb();
        const tx = db.transaction([ARCHIVES_STORE, META_STORE], "readwrite");
        tx.objectStore(ARCHIVES_STORE).clear();
        tx.objectStore(META_STORE).clear();
        await transactionDone(tx);
    } catch (error) {
        console.warn("Could not clear beatmapset cache", error);
    }
}
