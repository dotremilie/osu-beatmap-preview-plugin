import type Browser from "webextension-polyfill";

export type ExtensionBrowser = typeof Browser;

export interface StorageChangeValue {
    oldValue?: unknown;
    newValue?: unknown;
}

const SAME_TAB_STORAGE_EVENT = "osu-beatmap-preview:storage-change";

interface SameTabStorageDetail {
    key: string;
    oldValue: unknown;
    newValue: unknown;
}

export function isExtensionRuntime(): boolean {
    const globalObj = globalThis as {
        chrome?: { runtime?: { id?: string } };
        browser?: { runtime?: { id?: string } };
    };

    return Boolean(globalObj.chrome?.runtime?.id || globalObj.browser?.runtime?.id);
}

let browserPromise: Promise<ExtensionBrowser | null> | null = null;

export async function getExtensionBrowser(): Promise<ExtensionBrowser | null> {
    if (!isExtensionRuntime()) {
        return null;
    }

    if (!browserPromise) {
        browserPromise = import("webextension-polyfill")
            .then(module => module.default)
            .catch(() => {
                browserPromise = null;
                return null;
            });
    }

    return browserPromise;
}

export async function getActiveTabUrl(): Promise<string | null> {
    const browser = await getExtensionBrowser();
    if (!browser?.tabs) {
        return null;
    }

    try {
        const [tab] = await browser.tabs.query({active: true, currentWindow: true});
        return tab?.url ?? null;
    } catch {
        return null;
    }
}

export async function reloadExtension(): Promise<void> {
    const browser = await getExtensionBrowser();
    browser?.runtime?.reload();
}

export async function getLocalStorageValue<T = unknown>(key: string): Promise<T | undefined> {
    const browser = await getExtensionBrowser();
    if (browser?.storage?.local) {
        const result = await browser.storage.local.get(key);
        return result[key] as T | undefined;
    }

    if (typeof localStorage === "undefined") {
        return undefined;
    }

    const raw = localStorage.getItem(key);
    if (raw === null) {
        return undefined;
    }

    try {
        return JSON.parse(raw) as T;
    } catch {
        return raw as unknown as T;
    }
}

function dispatchSameTabChange(key: string, oldValue: unknown, newValue: unknown): void {
    if (typeof window === "undefined") {
        return;
    }

    window.dispatchEvent(new CustomEvent<SameTabStorageDetail>(SAME_TAB_STORAGE_EVENT, {
        detail: {key, oldValue, newValue},
    }));
}

export async function setLocalStorageValue(key: string, value: unknown): Promise<void> {
    const browser = await getExtensionBrowser();
    if (browser?.storage?.local) {
        await browser.storage.local.set({[key]: value});
        return;
    }

    if (typeof localStorage === "undefined") {
        return;
    }

    const oldValue = await getLocalStorageValue(key);
    localStorage.setItem(key, JSON.stringify(value));
    dispatchSameTabChange(key, oldValue, value);
}

export async function removeLocalStorageValue(key: string): Promise<void> {
    const browser = await getExtensionBrowser();
    if (browser?.storage?.local) {
        await browser.storage.local.remove(key);
        return;
    }

    if (typeof localStorage === "undefined") {
        return;
    }

    const oldValue = await getLocalStorageValue(key);
    localStorage.removeItem(key);
    dispatchSameTabChange(key, oldValue, undefined);
}

export function subscribeLocalStorageChanges(
    listener: (changes: Record<string, StorageChangeValue>) => void,
): () => void {
    let active = true;
    let cleanupExtension: (() => void) | null = null;

    if (isExtensionRuntime()) {
        void getExtensionBrowser().then(browser => {
            if (!active || !browser?.storage?.onChanged) {
                return;
            }

            const handler = (
                changes: Record<string, Browser.Storage.StorageChange>,
                areaName: string,
            ) => {
                if (areaName !== "local") {
                    return;
                }

                listener(changes);
            };

            browser.storage.onChanged.addListener(handler);
            cleanupExtension = () => browser.storage.onChanged.removeListener(handler);
        });

        return () => {
            active = false;
            cleanupExtension?.();
        };
    }

    if (typeof window === "undefined") {
        return () => {};
    }

    const parseRaw = (raw: string | null): unknown => {
        if (raw === null) {
            return undefined;
        }
        try {
            return JSON.parse(raw);
        } catch {
            return raw;
        }
    };

    const handleCrossTabStorage = (event: StorageEvent) => {
        if (!event.key) {
            return;
        }

        listener({
            [event.key]: {
                oldValue: parseRaw(event.oldValue),
                newValue: parseRaw(event.newValue),
            },
        });
    };

    const handleSameTabStorage = (event: Event) => {
        const detail = (event as CustomEvent<SameTabStorageDetail>).detail;
        if (!detail?.key) {
            return;
        }

        listener({
            [detail.key]: {
                oldValue: detail.oldValue,
                newValue: detail.newValue,
            },
        });
    };

    window.addEventListener("storage", handleCrossTabStorage);
    window.addEventListener(SAME_TAB_STORAGE_EVENT, handleSameTabStorage);

    return () => {
        window.removeEventListener("storage", handleCrossTabStorage);
        window.removeEventListener(SAME_TAB_STORAGE_EVENT, handleSameTabStorage);
    };
}

export function subscribeUpdateAvailable(listener: (version: string) => void): () => void {
    if (!isExtensionRuntime()) {
        return () => {};
    }

    let active = true;
    let cleanup: (() => void) | null = null;

    void getExtensionBrowser().then(browser => {
        if (!active || !browser?.runtime?.onUpdateAvailable) {
            return;
        }

        const handler = ({version}: { version: string }) => listener(version);
        browser.runtime.onUpdateAvailable.addListener(handler);
        cleanup = () => browser.runtime.onUpdateAvailable.removeListener(handler);
    });

    return () => {
        active = false;
        cleanup?.();
    };
}
