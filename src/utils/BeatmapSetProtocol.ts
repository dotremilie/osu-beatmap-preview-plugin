/** What the popup and the background script share: message shapes and stored settings. */
import type {CooldownStore} from "./Beatconnect.ts";

export const BEATMAP_SET_PORT = "beatmapset-download";
export const CLEAR_BEATMAP_SETS_MESSAGE = "beatmapset-clear";
export const API_KEY_STORAGE_KEY = "beatconnectApiKey";
export const COOLDOWN_STORAGE_KEY = "beatconnectCooldownUntil";

export type DownloadRequest =
    | { type: "ensure"; beatmapSetId: string; outdated: boolean }
    | { type: "cancel" };

export type DownloadReply =
    | { type: "done"; persisted: boolean }
    | { type: "failed"; message: string; aborted: boolean; retryAt?: number };

/** The part of an extension port that both ends rely on. */
export interface MessagePortLike {
    postMessage(message: unknown): void;
    disconnect(): void;
    onMessage: { addListener(listener: (message: unknown) => void): void };
    onDisconnect: { addListener(listener: () => void): void };
}

export function createBeatconnectStorage(
    read: (key: string) => Promise<unknown>,
    write: (key: string, value: unknown) => Promise<void>,
): { getApiKey: () => Promise<string>; cooldown: CooldownStore } {
    return {
        async getApiKey() {
            const value = await read(API_KEY_STORAGE_KEY);
            return typeof value === "string" ? value : "";
        },
        cooldown: {
            async read() {
                const value = await read(COOLDOWN_STORAGE_KEY);
                return typeof value === "number" && Number.isFinite(value) ? value : 0;
            },
            write: until => write(COOLDOWN_STORAGE_KEY, until),
        },
    };
}
