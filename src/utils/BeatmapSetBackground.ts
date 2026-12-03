import {BeatconnectLimitError, type BeatmapSetLoader, isAbortError} from "./Beatconnect.ts";
import type {DownloadReply, DownloadRequest, MessagePortLike} from "./BeatmapSetProtocol.ts";

const KEEP_ALIVE_INTERVAL_MS = 20_000;

/**
 * Browsers suspend an idle background script even while it is downloading. Calling any extension
 * API resets that idle timer, so `ping` runs for as long as at least one job is active.
 */
export function createKeepAlive(ping: () => void, intervalMs = KEEP_ALIVE_INTERVAL_MS): () => () => void {
    let active = 0;
    let timer: ReturnType<typeof setInterval> | undefined;

    return () => {
        active += 1;
        timer ??= setInterval(ping, intervalMs);
        let released = false;

        return () => {
            if (released) {
                return;
            }
            released = true;
            active -= 1;
            if (active === 0) {
                clearInterval(timer);
                timer = undefined;
            }
        };
    };
}

export interface BackgroundDownloadDependencies {
    loader: BeatmapSetLoader;
    isPersisted: (beatmapSetId: string) => Promise<boolean>;
    keepAlive: () => () => void;
}

/**
 * Serves one download request from a popup. A port that merely disconnects (the popup closed)
 * leaves the download running; only an explicit cancel stops it.
 */
export function serveBeatmapSetPort(port: MessagePortLike, deps: BackgroundDownloadDependencies): void {
    const controller = new AbortController();
    let started = false;

    const reply = (message: DownloadReply): void => {
        try {
            port.postMessage(message);
        } catch {
            // The popup is gone. The result is in the cache for next time.
        }
    };

    const ensure = async (beatmapSetId: string, outdated: boolean): Promise<void> => {
        const release = deps.keepAlive();

        try {
            await deps.loader.load(beatmapSetId, {signal: controller.signal, outdated});
            reply({type: "done", persisted: await deps.isPersisted(beatmapSetId)});
        } catch (error) {
            reply({
                type: "failed",
                message: error instanceof Error ? error.message : String(error),
                aborted: isAbortError(error),
                retryAt: error instanceof BeatconnectLimitError ? error.retryAt : undefined,
            });
        } finally {
            release();
        }
    };

    port.onMessage.addListener(raw => {
        const message = raw as DownloadRequest;

        if (message.type === "cancel") {
            controller.abort();
        } else if (message.type === "ensure" && !started) {
            started = true;
            void ensure(message.beatmapSetId, message.outdated);
        }
    });
}
