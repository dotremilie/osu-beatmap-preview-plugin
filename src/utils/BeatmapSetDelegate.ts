import {BeatconnectLimitError, createAbortError, type DownloadDelegate} from "./Beatconnect.ts";
import type {DownloadReply, DownloadRequest, MessagePortLike} from "./BeatmapSetProtocol.ts";

/** The popup's side of a background download. */
export function createBackgroundDelegate(connect: () => Promise<MessagePortLike>): DownloadDelegate {
    return async (beatmapSetId, {signal, outdated}) => {
        let port: MessagePortLike;

        try {
            port = await connect();
        } catch (error) {
            console.warn("Background downloads are unavailable", error);
            return false;
        }

        if (signal.aborted) {
            port.disconnect();
            throw createAbortError();
        }

        return new Promise<boolean>((resolve, reject) => {
            const send = (message: DownloadRequest) => port.postMessage(message);
            const close = () => {
                signal.removeEventListener("abort", cancel);
                port.disconnect();
            };
            const cancel = () => {
                send({type: "cancel"});
                close();
                reject(createAbortError());
            };

            signal.addEventListener("abort", cancel);

            port.onMessage.addListener(raw => {
                const reply = raw as DownloadReply;
                close();

                if (reply.type === "done") {
                    resolve(reply.persisted);
                } else if (reply.aborted) {
                    reject(createAbortError());
                } else if (reply.retryAt !== undefined) {
                    reject(new BeatconnectLimitError(reply.message, reply.retryAt));
                } else {
                    reject(new Error(reply.message));
                }
            });

            // The background script went away without answering.
            port.onDisconnect.addListener(() => {
                signal.removeEventListener("abort", cancel);
                resolve(false);
            });

            send({type: "ensure", beatmapSetId, outdated});
        });
    };
}
