import browser from "webextension-polyfill";
import {isBeatmapPageUrl} from "./utils/Beatmap";

const AVAILABLE_UPDATE_STORAGE_KEY = "availableUpdateVersion";

const run = (promise: Promise<unknown>): void => {
    void promise.catch(console.error);
};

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
