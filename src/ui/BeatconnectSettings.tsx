import React, {useState} from "react";
import {useBeatmapPreview} from "../contexts/BeatmapPreviewContext";

export const formatRetryTime = (timestamp: number): string => (
    new Date(timestamp).toLocaleTimeString([], {hour: "2-digit", minute: "2-digit"})
);

const BUTTON_CLASS = "shrink-0 rounded-md bg-primary-b3 px-2 py-1 text-xs font-bold text-white transition-[background-color,transform,scale] duration-200 hover:bg-primary-b2 active:scale-95 disabled:opacity-50 cursor-pointer";

/** Credit for the download source, plus the user's own optional API key. */
export default function BeatconnectSettings() {
    const {beatconnectApiKey, saveApiKey, remoteArchiveStatus, rateLimitRetryAt} = useBeatmapPreview();
    const [draft, setDraft] = useState("");
    const [error, setError] = useState<string | null>(null);

    const save = async (apiKey: string) => {
        setError(null);

        try {
            await saveApiKey(apiKey);
            setDraft("");
        } catch (reason) {
            console.error(reason);
            setError("Could not save the API key.");
        }
    };

    const handleSubmit = (event: React.FormEvent) => {
        event.preventDefault();
        if (draft.trim()) {
            void save(draft);
        }
    };

    return (
        <div className="flex flex-col gap-1.5 text-xs text-primary-l2">
            <p>
                Downloads from{" "}
                <a
                    href="https://beatconnect.io/"
                    target="_blank"
                    rel="noreferrer"
                    className="font-bold text-white underline">
                    BeatConnect
                </a>
                . Without an API key only a few new sets can be fetched per hour.
            </p>

            {remoteArchiveStatus === "rate-limited" && rateLimitRetryAt !== null && (
                <p role="status" className="text-[#ffd2d8]">
                    Limit reached. Retry after {formatRetryTime(rateLimitRetryAt)}.
                </p>
            )}

            {beatconnectApiKey ? (
                <div className="flex items-center justify-between gap-2">
                    <span className="truncate">API key saved</span>
                    <button type="button" onClick={() => void save("")} className={BUTTON_CLASS}>
                        Remove
                    </button>
                </div>
            ) : (
                <form onSubmit={handleSubmit} className="flex items-center gap-1">
                    <input
                        type="password"
                        value={draft}
                        onChange={event => setDraft(event.target.value)}
                        aria-label="Beatconnect API key (optional)"
                        placeholder="API key (optional)"
                        autoComplete="off"
                        spellCheck={false}
                        className="min-w-0 flex-1 rounded-md bg-primary-b5 px-2 py-1 text-white placeholder:text-primary-l2/60"/>
                    <button type="submit" disabled={!draft.trim()} className={BUTTON_CLASS}>
                        Save
                    </button>
                </form>
            )}

            {error && <p role="alert" className="text-[#ffd2d8]">{error}</p>}
        </div>
    );
}
