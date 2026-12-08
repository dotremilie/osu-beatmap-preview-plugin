import browser from "webextension-polyfill";
import {isBeatmapPageUrl} from "./utils/Beatmap";
import {createBeatmapSetLoader} from "./utils/Beatconnect";
import {hasCachedBeatmapSet} from "./utils/BeatmapCache";
import {createKeepAlive, serveBeatmapSetPort} from "./utils/BeatmapSetBackground";
import {BEATMAP_SET_PORT, CLEAR_BEATMAP_SETS_MESSAGE, createBeatconnectStorage} from "./utils/BeatmapSetProtocol";

const AVAILABLE_UPDATE_STORAGE_KEY = "availableUpdateVersion";

const run = (promise: Promise<unknown>): void => {
    void promise.catch(console.error);
};

// Full beatmapsets are downloaded here so that closing the popup does not cancel them.
const beatmapSets = createBeatmapSetLoader({
    ...createBeatconnectStorage(
        async key => (await browser.storage.local.get(key))[key],
        (key, value) => browser.storage.local.set({[key]: value}),
    ),
    // The popup reads from the persistent cache, so parsed archives need not be kept here.
    maxMemoryEntries: 0,
});
const keepAlive = createKeepAlive(() => run(browser.runtime.getPlatformInfo()));

browser.runtime.onConnect.addListener(port => {
    if (port.name === BEATMAP_SET_PORT) {
        serveBeatmapSetPort(port, {loader: beatmapSets, isPersisted: hasCachedBeatmapSet, keepAlive});
    }
});

browser.runtime.onMessage.addListener((message: unknown) => (
    (message as { type?: string } | null)?.type === CLEAR_BEATMAP_SETS_MESSAGE
        ? beatmapSets.clearCache().then(() => true)
        : undefined
));

const updateActionForTab = async (tabId: number, url?: string): Promise<void> => {
    const isBeatmapPage = isBeatmapPageUrl(url);

    await browser.action.setTitle({
        tabId,
        title: isBeatmapPage
            ? "Preview this osu! beatmap"
            : "Open osu! Beatmap Preview",
    });
};

const syncAllTabs = async (): Promise<void> => {
    await browser.action.enable();
    const tabs = await browser.tabs.query({});

    await Promise.all(tabs.map(tab => tab.id === undefined
        ? Promise.resolve()
        : updateActionForTab(tab.id, tab.url)));
};

browser.tabs.onCreated.addListener(tab => {
    if (tab.id !== undefined) {
        run(updateActionForTab(tab.id, tab.url));
    }
});

browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.url !== undefined || changeInfo.status === "loading") {
        run(updateActionForTab(tabId, changeInfo.url ?? tab.url));
    }
});

browser.tabs.onActivated.addListener(({tabId}) => {
    run(browser.tabs.get(tabId).then(tab => updateActionForTab(tabId, tab.url)));
});

browser.runtime.onInstalled.addListener(() => {
    run(browser.storage.local.remove(AVAILABLE_UPDATE_STORAGE_KEY));
    run(syncAllTabs());
});

browser.runtime.onStartup.addListener(() => {
    run(syncAllTabs());
});

browser.runtime.onUpdateAvailable.addListener(({version}) => {
    run(browser.storage.local.set({[AVAILABLE_UPDATE_STORAGE_KEY]: version}));
});

run(syncAllTabs());
