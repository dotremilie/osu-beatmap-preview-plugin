import {useEffect, useState} from "react";
import {useBeatmapPreview} from "../contexts/BeatmapPreviewContext";
import {formatRetryTime} from "./BeatconnectSettings";
import {IconClose} from "./Icons";

const LOADING_DELAY_MS = 250;
const LIMIT_NOTICE_MS = 8000;

const BADGE_CLASS = "flex h-9 items-center gap-2 rounded-lg bg-primary-b4/90 px-3 text-xs font-medium text-primary-l2 backdrop-blur-xs";

/** Says what is happening with the full beatmapset download, over the playfield. */
export default function FullAudioBadge() {
    const {remoteArchiveStatus, rateLimitRetryAt, enableFullBeatmaps, updateSettings} = useBeatmapPreview();
    const [showLoading, setShowLoading] = useState(false);
    const [showLimit, setShowLimit] = useState(false);

    useEffect(() => {
        setShowLoading(false);
        setShowLimit(remoteArchiveStatus === "rate-limited");

        if (remoteArchiveStatus === "loading") {
            // Delayed so that cache hits never flicker.
            const timer = window.setTimeout(() => setShowLoading(true), LOADING_DELAY_MS);
            return () => window.clearTimeout(timer);
        }

        if (remoteArchiveStatus === "rate-limited") {
            const timer = window.setTimeout(() => setShowLimit(false), LIMIT_NOTICE_MS);
            return () => window.clearTimeout(timer);
        }
    }, [remoteArchiveStatus]);

    if (remoteArchiveStatus === "needs-permission") {
        return (
            <div className="flex h-9 items-center overflow-hidden rounded-lg bg-primary-b4/90 text-xs font-bold text-white backdrop-blur-xs">
                <button
                    type="button"
                    title="Downloads the beatmapset from beatconnect.io"
                    onClick={enableFullBeatmaps}
                    className="h-full px-3 transition-colors hover:bg-primary-b3 cursor-pointer">
                    Enable full audio
                </button>
                <button
                    type="button"
                    aria-label="Don't load full audio"
                    title="Don't load full audio"
                    onClick={() => updateSettings({loadFullBeatmap: false})}
                    className="flex h-full w-8 items-center justify-center text-primary-l2 transition-colors hover:bg-primary-b3 hover:text-white cursor-pointer">
                    <IconClose className="size-3.5"/>
                </button>
            </div>
        );
    }

    if (showLoading) {
        return (
            <div role="status" aria-live="polite" className={BADGE_CLASS}>
                <span className="size-2 animate-pulse rounded-full bg-primary-h2"/>
                <span>Loading full audio…</span>
            </div>
        );
    }

    if (showLimit && rateLimitRetryAt !== null) {
        return (
            <div role="status" aria-live="polite" className={BADGE_CLASS}>
                <span>Beatconnect limit reached · retry after {formatRetryTime(rateLimitRetryAt)}</span>
            </div>
        );
    }

    return null;
}
