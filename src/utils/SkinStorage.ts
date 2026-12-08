import type {SkinColour} from "osu-beatmap-preview";
import type {ExtractedSkinPackage, StoredSkinAssets} from "./SkinArchive.ts";
import {
    getLocalStorageValue,
    removeLocalStorageValue,
    setLocalStorageValue,
    subscribeLocalStorageChanges,
} from "./ExtensionRuntime.ts";

export const ACTIVE_SKIN_STORAGE_KEY = "activeSkinId";
export const SKINS_UPDATED_AT_STORAGE_KEY = "skinsUpdatedAt";

const DB_NAME = "osu-beatmap-preview-skins";
const DB_VERSION = 1;
const META_STORE = "skins";
const ASSETS_STORE = "skinAssets";

export interface StoredSkinMeta {
    readonly id: string;
    readonly name: string;
    readonly author?: string;
    readonly fileName: string;
    readonly importedAt: number;
    readonly hasSkinIni: boolean;
    readonly spriteCount: number;
    readonly comboColours: readonly SkinColour[];
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openSkinsDb(): Promise<IDBDatabase> {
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

            if (!db.objectStoreNames.contains(META_STORE)) {
                db.createObjectStore(META_STORE, {keyPath: "id"});
            }

            if (!db.objectStoreNames.contains(ASSETS_STORE)) {
                db.createObjectStore(ASSETS_STORE, {keyPath: "id"});
            }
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
            reject(request.error ?? new Error("Failed to open skin database."));
        };
    });

    return dbPromise;
}

function runRequest<T>(request: IDBRequest<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed."));
    });
}

function waitForTransaction(transaction: IDBTransaction): Promise<void> {
    return new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB transaction failed."));
        transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB transaction aborted."));
    });
}

async function notifySkinsUpdated(): Promise<void> {
    await setLocalStorageValue(SKINS_UPDATED_AT_STORAGE_KEY, Date.now());
}

export async function listStoredSkins(): Promise<StoredSkinMeta[]> {
    const db = await openSkinsDb();
    const tx = db.transaction(META_STORE, "readonly");
    const records = await runRequest<StoredSkinMeta[]>(tx.objectStore(META_STORE).getAll());

    return [...records].sort((a, b) => b.importedAt - a.importedAt);
}

export async function getStoredSkinAssets(id: string): Promise<StoredSkinAssets | null> {
    const db = await openSkinsDb();
    const tx = db.transaction(ASSETS_STORE, "readonly");
    const record = await runRequest<StoredSkinAssets | undefined>(tx.objectStore(ASSETS_STORE).get(id));

    return record ?? null;
}

export interface SavedSkinResult {
    readonly meta: StoredSkinMeta;
    /** Ids of previously imported copies of the same skin that this import replaced. */
    readonly replacedIds: readonly string[];
}

const skinIdentityKey = (name: string, author?: string): string => (
    JSON.stringify([name.trim().toLowerCase(), (author ?? "").trim().toLowerCase()])
);

/** A skin counts as a duplicate when it has the same name and author as the incoming one. */
export function findDuplicateSkinIds(
    existing: readonly Pick<StoredSkinMeta, "id" | "name" | "author">[],
    name: string,
    author?: string,
): string[] {
    const key = skinIdentityKey(name, author);

    return existing
        .filter(skin => skinIdentityKey(skin.name, skin.author) === key)
        .map(skin => skin.id);
}

export async function saveExtractedSkin(pkg: ExtractedSkinPackage): Promise<SavedSkinResult> {
    const db = await openSkinsDb();
    const id = crypto.randomUUID();
    const meta: StoredSkinMeta = {
        id,
        name: pkg.name,
        author: pkg.author,
        fileName: pkg.fileName,
        importedAt: Date.now(),
        hasSkinIni: pkg.hasSkinIni,
        spriteCount: pkg.spriteCount,
        comboColours: pkg.ini.comboColours,
    };
    const assets: StoredSkinAssets = {
        id,
        skinIniText: pkg.skinIniText,
        slots: pkg.slots,
        digits: pkg.digits,
    };

    const tx = db.transaction([META_STORE, ASSETS_STORE], "readwrite");
    const metaStore = tx.objectStore(META_STORE);
    const assetsStore = tx.objectStore(ASSETS_STORE);
    const replacedIds: string[] = [];

    // Replace earlier imports of the same skin in the same transaction so a failure keeps the old copy.
    const existingRequest = metaStore.getAll() as IDBRequest<StoredSkinMeta[]>;
    existingRequest.onsuccess = () => {
        for (const duplicateId of findDuplicateSkinIds(existingRequest.result, meta.name, meta.author)) {
            metaStore.delete(duplicateId);
            assetsStore.delete(duplicateId);
            replacedIds.push(duplicateId);
        }

        metaStore.put(meta);
        assetsStore.put(assets);
    };

    await waitForTransaction(tx);
    // The skin is stored at this point; a failed cross-window notification must not report an import failure.
    await notifySkinsUpdated().catch(console.error);

    return {meta, replacedIds};
}

export async function deleteStoredSkin(id: string): Promise<void> {
    const db = await openSkinsDb();
    const tx = db.transaction([META_STORE, ASSETS_STORE], "readwrite");
    tx.objectStore(META_STORE).delete(id);
    tx.objectStore(ASSETS_STORE).delete(id);
    await waitForTransaction(tx);

    const activeSkinId = await getActiveSkinId();
    if (activeSkinId === id) {
        await setActiveSkinId(null);
    }

    await notifySkinsUpdated().catch(console.error);
}

export async function getActiveSkinId(): Promise<string | null> {
    const value = await getLocalStorageValue<string>(ACTIVE_SKIN_STORAGE_KEY);
    return typeof value === "string" && value.length > 0 ? value : null;
}

export async function setActiveSkinId(id: string | null): Promise<void> {
    if (id) {
        await setLocalStorageValue(ACTIVE_SKIN_STORAGE_KEY, id);
    } else {
        await removeLocalStorageValue(ACTIVE_SKIN_STORAGE_KEY);
    }
}

export interface SkinChangeCallbacks {
    onActiveSkinChange?: (id: string | null) => void;
    onSkinsChanged?: () => void;
}

export function subscribeSkinChanges(callbacks: SkinChangeCallbacks): () => void {
    return subscribeLocalStorageChanges(changes => {
        if (ACTIVE_SKIN_STORAGE_KEY in changes && callbacks.onActiveSkinChange) {
            const next = changes[ACTIVE_SKIN_STORAGE_KEY].newValue;
            callbacks.onActiveSkinChange(typeof next === "string" && next.length > 0 ? next : null);
        }

        if (SKINS_UPDATED_AT_STORAGE_KEY in changes && callbacks.onSkinsChanged) {
            callbacks.onSkinsChanged();
        }
    });
}
