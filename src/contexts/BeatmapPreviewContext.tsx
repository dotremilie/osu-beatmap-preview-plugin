import React, {createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState} from "react";
import {BeatmapDifficultySection, BeatmapMetadataSection} from "osu-classes";
import {StandardModCombination} from "osu-standard-stable";
import {StandardBeatmapPreviewer} from "osu-beatmap-preview";
import {useTime} from "./TimeContext";
import {getBeatmapModeFromText, getBeatmapPreviewStartTime} from "../utils/Beatmap";
import {getStoredModBitwise, SELECTED_MODS_STORAGE_KEY} from "../utils/Mods";

export type BeatmapLoadStatus = "idle" | "loading" | "loaded" | "unsupported-mode" | "error";

const CURSOR_ENABLED_STORAGE_KEY = "previewCursorEnabled";

interface BeatmapPreviewContextProps {
    beatmapId: string | null;
    setBeatmapId: (id: string | null) => void;
    modCombination: StandardModCombination | null;
    setModCombination: (combination: StandardModCombination | null) => void;
    cursorEnabled: boolean;
    toggleCursor: () => void;
    previewerRef: React.RefObject<StandardBeatmapPreviewer | null>;
    initializePreviewer: (canvas: HTMLCanvasElement) => void;
    loadBeatmap: () => Promise<boolean>;
    isLoaded: boolean;
    loadStatus: BeatmapLoadStatus;
    unsupportedMode: number | null;
    previewTime: number;
    volume: number;
    setVolume: (volume: number) => void;
    metadata: BeatmapMetadataSection | null;
    difficulty: BeatmapDifficultySection | null;
}

const BeatmapPreviewContext = createContext<BeatmapPreviewContextProps | undefined>(undefined);

let cachedBeatmapText: { beatmapId: string; text: string } | null = null;

export const BeatmapPreviewProvider: React.FC<{ children: ReactNode }> = ({children}) => {
    const [beatmapId, setBeatmapId] = useState<string | null>(null);
    const [metadata, setMetadata] = useState<BeatmapMetadataSection | null>(null);
    const [difficulty, setDifficulty] = useState<BeatmapDifficultySection | null>(null);
    const [modCombination, setModCombinationState] = useState<StandardModCombination | null>(() => (
        new StandardModCombination(
            getStoredModBitwise(localStorage.getItem(SELECTED_MODS_STORAGE_KEY)),
        )
    ));
    const [cursorEnabled, setCursorEnabled] = useState(() => localStorage.getItem(CURSOR_ENABLED_STORAGE_KEY) === "true");
    const [previewerReady, setPreviewerReady] = useState(false);
    const [loadStatus, setLoadStatus] = useState<BeatmapLoadStatus>("idle");
    const [unsupportedMode, setUnsupportedMode] = useState<number | null>(null);
    const [previewTime, setPreviewTime] = useState(0);
    const [volume, setVolumeState] = useState(0.5);

    const {timestamp, setTimestamp, setTotalLength} = useTime();
    const previewerRef = useRef<StandardBeatmapPreviewer | null>(null);
    const cursorEnabledRef = useRef(cursorEnabled);
    const currentTimestampRef = useRef(timestamp);
    const initializedBeatmapIdRef = useRef<string | null>(null);
    const clockRateRef = useRef(1);
    currentTimestampRef.current = timestamp;

    useEffect(() => {
        const storedVolume = Number.parseFloat(localStorage.getItem("previewVolume") ?? "0.5");
        setVolumeState(Number.isFinite(storedVolume) ? Math.min(1, Math.max(0, storedVolume)) : 0.5);
    }, []);

    const setVolume = useCallback((nextVolume: number) => {
        const normalizedVolume = Math.min(1, Math.max(0, nextVolume));
        setVolumeState(normalizedVolume);
        localStorage.setItem("previewVolume", normalizedVolume.toString());
    }, []);

    const setModCombination = useCallback((combination: StandardModCombination | null) => {
        setModCombinationState(combination);
        localStorage.setItem(SELECTED_MODS_STORAGE_KEY, (combination?.bitwise ?? 0).toString());
    }, []);

    const toggleCursor = useCallback(() => {
        const enabled = !cursorEnabledRef.current;
        cursorEnabledRef.current = enabled;
        setCursorEnabled(enabled);
        localStorage.setItem(CURSOR_ENABLED_STORAGE_KEY, enabled.toString());

        if (previewerRef.current) {
            previewerRef.current.autoplay = enabled;
            previewerRef.current.render(currentTimestampRef.current);
        }
    }, []);

    const initializePreviewer = useCallback((canvas: HTMLCanvasElement) => {
        previewerRef.current?.dispose();
        previewerRef.current = new StandardBeatmapPreviewer(canvas, {
            width: 640,
            height: 480,
            autoplay: cursorEnabledRef.current,
        });
        setPreviewerReady(true);
    }, []);

    const loadBeatmap = useCallback(async (): Promise<boolean> => {
        if (!previewerRef.current || !beatmapId) {
            setLoadStatus("idle");
            return false;
        }

        setLoadStatus("loading");
        setUnsupportedMode(null);

        try {
            const text = await getBeatmapText(beatmapId);
            const mode = getBeatmapModeFromText(text);

            if (mode !== 0) {
                previewerRef.current.clear();
                setTotalLength(0);
                setMetadata(null);
                setDifficulty(null);
                setPreviewTime(0);
                setUnsupportedMode(mode);
                setLoadStatus("unsupported-mode");
                return false;
            }

            const prepared = previewerRef.current.loadBeatmapText(text, {
                mods: modCombination?.bitwise ?? 0,
            });
            const beatmap = prepared.beatmap;

            setTotalLength(beatmap.totalLength || 1000);
            setMetadata(beatmap.metadata || null);
            setDifficulty(beatmap.difficulty || null);

            let renderTimestamp = currentTimestampRef.current;
            const clockRate = prepared.clockRate || 1;
            const normalizedPreviewTime = getBeatmapPreviewStartTime(
                beatmap.general.previewTime,
                beatmap.totalLength,
                clockRate,
            );
            setPreviewTime(normalizedPreviewTime);

            if (initializedBeatmapIdRef.current !== beatmapId) {
                renderTimestamp = normalizedPreviewTime;
                initializedBeatmapIdRef.current = beatmapId;
                setTimestamp(renderTimestamp);
            } else if (clockRateRef.current !== clockRate) {
                renderTimestamp = Math.min(
                    currentTimestampRef.current * clockRateRef.current / clockRate,
                    beatmap.totalLength,
                );
                setTimestamp(renderTimestamp);
            }

            clockRateRef.current = clockRate;
            previewerRef.current.render(renderTimestamp);
            setLoadStatus("loaded");
            return true;
        } catch (error) {
            console.error("Failed to load beatmap", error);
            previewerRef.current.clear();
            setTotalLength(0);
            setMetadata(null);
            setDifficulty(null);
            setPreviewTime(0);
            setLoadStatus("error");
            return false;
        }
    }, [beatmapId, modCombination, setTimestamp, setTotalLength]);

    useEffect(() => {
        if (!previewerReady) {
            return;
        }

        void loadBeatmap();
    }, [loadBeatmap, previewerReady]);

    return (
        <BeatmapPreviewContext.Provider
            value={{
                beatmapId,
                setBeatmapId,
                modCombination,
                setModCombination,
                cursorEnabled,
                toggleCursor,
                previewerRef,
                initializePreviewer,
                loadBeatmap,
                isLoaded: loadStatus === "loaded",
                loadStatus,
                unsupportedMode,
                previewTime,
                volume,
                setVolume,
                metadata,
                difficulty,
            }}>
            {children}
        </BeatmapPreviewContext.Provider>
    );
};

export const useBeatmapPreview = (): BeatmapPreviewContextProps => {
    const context = useContext(BeatmapPreviewContext);

    if (!context) {
        throw new Error("useBeatmapPreview must be used within a BeatmapPreviewProvider");
    }

    return context;
};

const getBeatmapText = async (beatmapId: string): Promise<string> => {
    if (cachedBeatmapText?.beatmapId === beatmapId) {
        return cachedBeatmapText.text;
    }

    const response = await fetch(`https://osu.ppy.sh/osu/${beatmapId}`);

    if (!response.ok) {
        throw new Error(`Beatmap request failed with ${response.status}`);
    }

    const text = await response.text();
    cachedBeatmapText = {beatmapId, text};
    return text;
};
