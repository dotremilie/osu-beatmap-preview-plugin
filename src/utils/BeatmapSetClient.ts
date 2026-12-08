/** The popup's beatmapset loader and the Beatconnect settings it exposes. */
import {createBeatmapSetLoader} from "./Beatconnect.ts";
import {createBackgroundDelegate} from "./BeatmapSetDelegate.ts";
import {
    API_KEY_STORAGE_KEY,
    BEATMAP_SET_PORT,
    CLEAR_BEATMAP_SETS_MESSAGE,
    COOLDOWN_STORAGE_KEY,
    createBeatconnectStorage,
} from "./BeatmapSetProtocol.ts";
import {
    getExtensionBrowser,
    getLocalStorageValue,
    isExtensionRuntime,
    removeLocalStorageValue,
    setLocalStorageValue,
} from "./ExtensionRuntime.ts";

const storage = createBeatconnectStorage(getLocalStorageValue, setLocalStorageValue);

export const beatmapSetLoader = createBeatmapSetLoader({
    ...storage,
    delegate: isExtensionRuntime()
        ? createBackgroundDelegate(async () => {
            const browser = await getExtensionBrowser();
            if (!browser) {
                throw new Error("The extension API is unavailable.");
            }
            return browser.runtime.connect({name: BEATMAP_SET_PORT});
        })
        : undefined,
});

export async function clearBeatmapSets(): Promise<void> {
    const browser = await getExtensionBrowser();

    // Downloads running in the background have to stop before the cache is emptied.
    await browser?.runtime.sendMessage({type: CLEAR_BEATMAP_SETS_MESSAGE}).catch(console.warn);
    await beatmapSetLoader.clearCache();
}

export const getBeatconnectApiKey = (): Promise<string> => storage.getApiKey();

export async function saveBeatconnectApiKey(apiKey: string): Promise<void> {
    const trimmed = apiKey.trim();

    if (trimmed) {
        await setLocalStorageValue(API_KEY_STORAGE_KEY, trimmed);
    } else {
        await removeLocalStorageValue(API_KEY_STORAGE_KEY);
    }

    // The pause was imposed on requests made with the previous credentials.
    await removeLocalStorageValue(COOLDOWN_STORAGE_KEY);
}
