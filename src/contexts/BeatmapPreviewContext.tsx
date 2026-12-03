import React, {createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState} from "react";
import {BeatmapDifficultySection, BeatmapMetadataSection} from "osu-classes";
import {StandardModCombination} from "osu-standard-stable";
import {
    BeatmapLoader,
    type PreparedBeatmap,
    StandardBeatmapPreviewer,
} from "osu-beatmap-preview";
import {useTime} from "./TimeContext";
import {getBeatmapPreviewAudioUrl, getTimelineTotalLength} from "../utils/Audio";
import {
    type BeatmapDetails,
    getBeatmapDetailsFromText,
    getBeatmapModeFromText,
    getBeatmapPreviewStartTime,
} from "../utils/Beatmap";
import {
    type BeatmapArchive,
    type BeatmapArchiveDifficulty,
    findArchiveDifficultyIndex,
    isArchiveOutdated,
} from "../utils/BeatmapArchive";
import {type BeatmapCacheStats, getBeatmapCacheStats} from "../utils/BeatmapCache";
import {hasBeatconnectAccess, requestBeatconnectAccess} from "../utils/BeatconnectAccess";
import {BeatconnectLimitError, isAbortError} from "../utils/Beatconnect";
import {
    beatmapSetLoader,
    clearBeatmapSets,
    getBeatconnectApiKey,
    saveBeatconnectApiKey,
} from "../utils/BeatmapSetClient";
import {isExtensionRuntime} from "../utils/ExtensionRuntime";
import {assertInputFileSize} from "../utils/ZipArchive";
import {getStoredModBitwise, SELECTED_MODS_STORAGE_KEY} from "../utils/Mods";
import {
    loadPreviewSettings,
    type PreviewSettings,
    savePreviewSettings,
} from "../utils/Settings";
import {
    decodeStoredSkin,
    type DecodedSkinArchive,
    type ExtractedSkinPackage,
    extractSkinPackage,
} from "../utils/SkinArchive";
import {buildPreviewSkin} from "../utils/SkinBuilder";
import {
    deleteStoredSkin,
    getActiveSkinId,
    getStoredSkinAssets,
    listStoredSkins,
    saveExtractedSkin,
    setActiveSkinId as persistActiveSkinId,
    type StoredSkinMeta,
    subscribeSkinChanges,
} from "../utils/SkinStorage";

export type BeatmapLoadStatus = "idle" | "loading" | "loaded" | "unsupported-mode" | "error";
export type RemoteArchiveStatus = "idle" | "needs-permission" | "loading" | "ready" | "rate-limited" | "error";

export type BeatmapSource =
    | { kind: "remote"; beatmapId: string; beatmapSetId?: string | null }
    | { kind: "local-osu"; id: string; fileName: string; text: string }
    | { kind: "local-osz"; id: string; archive: BeatmapArchive; difficultyIndex: number };

interface RemoteUpgradeTarget {
    readonly sourceKey: string;
    readonly beatmapId: string;
    readonly beatmapSetId: string;
    readonly audioPath: string;
    readonly bgPath: string;
}

const EMPTY_DIFFICULTIES: readonly BeatmapArchiveDifficulty[] = [];
const EMPTY_CACHE_STATS: BeatmapCacheStats = {count: 0, totalBytes: 0};

const getBeatmapSourceKey = (source: BeatmapSource | null): string | null => {
    if (!source) {
        return null;
    }

    switch (source.kind) {
        case "remote":
            return `remote:${source.beatmapId}`;
        case "local-osu":
            return `local-osu:${source.id}`;
        case "local-osz":
            return `local-osz:${source.id}:${source.difficultyIndex}`;
    }
};

const getRemoteCoverUrl = (beatmapSetId?: number): string | null => (
    beatmapSetId && beatmapSetId > 0
        ? `https://assets.ppy.sh/beatmaps/${beatmapSetId}/covers/cover@2x.jpg`
        : null
);

interface BeatmapPreviewContextProps {
    beatmapSource: BeatmapSource | null;
    setBeatmapSource: (source: BeatmapSource | null) => void;
    selectArchiveDifficulty: (index: number) => void;
    availableDifficulties: readonly BeatmapArchiveDifficulty[];
    selectedDifficultyIndex: number;
    beatmapKey: string | null;
    modCombination: StandardModCombination | null;
    setModCombination: (combination: StandardModCombination | null) => void;
    settings: PreviewSettings;
    updateSettings: (patch: Partial<PreviewSettings>) => void;
    skins: readonly StoredSkinMeta[];
    activeSkinId: string | null;
    setActiveSkinId: (id: string | null) => void;
    importSkinFile: (file: File) => Promise<StoredSkinMeta>;
    importSkinPackage: (pkg: ExtractedSkinPackage) => Promise<StoredSkinMeta>;
    deleteSkin: (id: string) => Promise<void>;
    skinLoading: boolean;
    skinIssue: string | null;
    beatmapCacheStats: BeatmapCacheStats;
    clearBeatmapCache: () => Promise<void>;
    /** `null` while the permission is still being looked up. */
    beatconnectAccess: boolean | null;
    enableFullBeatmaps: () => void;
    beatconnectApiKey: string;
    saveApiKey: (apiKey: string) => Promise<void>;
    rateLimitRetryAt: number | null;
    previewerRef: React.RefObject<StandardBeatmapPreviewer | null>;
    initializePreviewer: (canvas: HTMLCanvasElement) => void;
    loadBeatmap: () => Promise<boolean>;
    isLoaded: boolean;
    loadStatus: BeatmapLoadStatus;
    remoteArchiveStatus: RemoteArchiveStatus;
    unsupportedMode: number | null;
    previewTime: number;
    beatmapTotalLength: number;
    audioUrl: string | null;
    audioStartTime: number;
    hasFullAudio: boolean;
    backgroundUrl: string | null;
    volume: number;
    setVolume: (volume: number) => void;
    metadata: BeatmapMetadataSection | null;
    difficulty: BeatmapDifficultySection | null;
    beatmapDetails: BeatmapDetails | null;
}

const BeatmapPreviewContext = createContext<BeatmapPreviewContextProps | undefined>(undefined);

const BEATMAP_FETCH_TIMEOUT_MS = 15_000;
const MAX_CACHED_BEATMAP_TEXTS = 20;

const cachedBeatmapTexts = new Map<string, string>();

const rememberBeatmapText = (beatmapId: string, text: string): void => {
    cachedBeatmapTexts.delete(beatmapId);
    cachedBeatmapTexts.set(beatmapId, text);

    while (cachedBeatmapTexts.size > MAX_CACHED_BEATMAP_TEXTS) {
        const oldestKey = cachedBeatmapTexts.keys().next().value;
        if (oldestKey === undefined) {
            break;
        }
        cachedBeatmapTexts.delete(oldestKey);
    }
};

export const BeatmapPreviewProvider: React.FC<{ children: ReactNode }> = ({children}) => {
    const [beatmapSource, setBeatmapSource] = useState<BeatmapSource | null>(null);
    const [metadata, setMetadata] = useState<BeatmapMetadataSection | null>(null);
    const [difficulty, setDifficulty] = useState<BeatmapDifficultySection | null>(null);
    const [beatmapDetails, setBeatmapDetails] = useState<BeatmapDetails | null>(null);
    const [modCombination, setModCombinationState] = useState<StandardModCombination | null>(() => (
        new StandardModCombination(
            getStoredModBitwise(localStorage.getItem(SELECTED_MODS_STORAGE_KEY)),
        )
    ));
    const [settings, setSettings] = useState<PreviewSettings>(() => loadPreviewSettings());
    const [skins, setSkins] = useState<StoredSkinMeta[]>([]);
    const [activeSkinId, setActiveSkinIdState] = useState<string | null>(null);
    const [skinSelectionReady, setSkinSelectionReady] = useState(false);
    const [skinLoading, setSkinLoading] = useState(false);
    const [skinIssue, setSkinIssue] = useState<string | null>(null);
    const [canvasElement, setCanvasElement] = useState<HTMLCanvasElement | null>(null);
    const [previewerReady, setPreviewerReady] = useState(false);
    const [loadStatus, setLoadStatus] = useState<BeatmapLoadStatus>("idle");
    const [remoteArchiveStatus, setRemoteArchiveStatus] = useState<RemoteArchiveStatus>("idle");
    const [remoteArchive, setRemoteArchive] = useState<{ beatmapSetId: string; archive: BeatmapArchive } | null>(null);
    const [remoteTarget, setRemoteTarget] = useState<RemoteUpgradeTarget | null>(null);
    const [beatmapCacheStats, setBeatmapCacheStats] = useState<BeatmapCacheStats>(EMPTY_CACHE_STATS);
    const [beatconnectAccess, setBeatconnectAccess] = useState<boolean | null>(null);
    const [beatconnectApiKey, setBeatconnectApiKey] = useState("");
    const [rateLimitRetryAt, setRateLimitRetryAt] = useState<number | null>(null);
    const [remoteRetryToken, setRemoteRetryToken] = useState(0);
    const [unsupportedMode, setUnsupportedMode] = useState<number | null>(null);
    const [previewTime, setPreviewTime] = useState(0);
    const [beatmapTotalLength, setBeatmapTotalLength] = useState(0);
    const [audioUrl, setAudioUrl] = useState<string | null>(null);
    const [audioStartTime, setAudioStartTime] = useState(0);
    const [hasFullAudio, setHasFullAudio] = useState(false);
    const [backgroundUrl, setBackgroundUrl] = useState<string | null>(null);
    const [volume, setVolumeState] = useState(0.5);

    const {timestamp, setTimestamp, setTotalLength} = useTime();
    const previewerRef = useRef<StandardBeatmapPreviewer | null>(null);
    const beatmapLoaderRef = useRef<BeatmapLoader | null>(null);
    const preparedBeatmapRef = useRef<PreparedBeatmap | null>(null);
    const loadedSkinArchiveRef = useRef<{ id: string; archive: DecodedSkinArchive } | null>(null);
    const archiveAudioRef = useRef<{ key: string; url: string } | null>(null);
    const archiveBackgroundRef = useRef<{ key: string; url: string } | null>(null);
    const remoteArchiveRef = useRef<{ beatmapSetId: string; archive: BeatmapArchive } | null>(null);
    const activeRemoteTargetRef = useRef<RemoteUpgradeTarget | null>(null);
    const settingsRef = useRef(settings);
    const currentTimestampRef = useRef(timestamp);
    const initializedSourceKeyRef = useRef<string | null>(null);
    const clockRateRef = useRef(1);
    const beatmapLoadSeqRef = useRef(0);
    settingsRef.current = settings;
    currentTimestampRef.current = timestamp;
    remoteArchiveRef.current = remoteArchive;
    activeRemoteTargetRef.current = remoteTarget;

    const beatmapKey = getBeatmapSourceKey(beatmapSource);

    if (!beatmapLoaderRef.current) {
        beatmapLoaderRef.current = new BeatmapLoader();
    }

    const revokeArchiveAudio = useCallback(() => {
        if (archiveAudioRef.current) {
            URL.revokeObjectURL(archiveAudioRef.current.url);
            archiveAudioRef.current = null;
        }
    }, []);

    const revokeArchiveBackground = useCallback(() => {
        if (archiveBackgroundRef.current) {
            URL.revokeObjectURL(archiveBackgroundRef.current.url);
            archiveBackgroundRef.current = null;
        }
    }, []);

    useEffect(() => {
        const storedVolume = Number.parseFloat(localStorage.getItem("previewVolume") ?? "0.5");
        setVolumeState(Number.isFinite(storedVolume) ? Math.min(1, Math.max(0, storedVolume)) : 0.5);
    }, []);

    const refreshSkins = useCallback(async () => {
        try {
            const storedSkins = await listStoredSkins();
            setSkins(storedSkins);
        } catch (error) {
            console.error("Failed to list stored skins", error);
        }
    }, []);

    useEffect(() => {
        let active = true;

        const initSkins = async () => {
            try {
                const [storedSkins, storedActiveId] = await Promise.all([
                    listStoredSkins().catch(() => [] as StoredSkinMeta[]),
                    getActiveSkinId().catch(() => null),
                ]);

                if (!active) {
                    return;
                }

                setSkins(storedSkins);

                const validActiveId = storedActiveId && storedSkins.some(skin => skin.id === storedActiveId)
                    ? storedActiveId
                    : null;

                if (storedActiveId && !validActiveId) {
                    void persistActiveSkinId(null).catch(console.error);
                }

                setActiveSkinIdState(validActiveId);
            } finally {
                if (active) {
                    setSkinSelectionReady(true);
                }
            }
        };

        void initSkins();

        const unsubscribe = subscribeSkinChanges({
            onActiveSkinChange: nextId => {
                setActiveSkinIdState(nextId);
            },
            onSkinsChanged: () => {
                void refreshSkins();
            },
        });

        return () => {
            active = false;
            unsubscribe();
        };
    }, [refreshSkins]);

    const refreshBeatmapCacheStats = useCallback(async () => {
        const stats = await getBeatmapCacheStats();
        setBeatmapCacheStats(stats);
    }, []);

    const clearBeatmapCache = useCallback(async () => {
        await clearBeatmapSets();
        setBeatmapCacheStats(EMPTY_CACHE_STATS);
    }, []);

    useEffect(() => {
        void hasBeatconnectAccess().then(setBeatconnectAccess);
        void getBeatconnectApiKey().then(setBeatconnectApiKey).catch(console.error);
    }, []);

    useEffect(() => {
        void refreshBeatmapCacheStats();
    }, [refreshBeatmapCacheStats]);

    const selectArchiveDifficulty = useCallback((index: number) => {
        setBeatmapSource(prev => {
            if (!prev) {
                return prev;
            }

            if (prev.kind === "local-osz") {
                const clamped = Math.max(0, Math.min(index, prev.archive.difficulties.length - 1));
                if (clamped === prev.difficultyIndex) {
                    return prev;
                }

                return {...prev, difficultyIndex: clamped};
            }

            if (prev.kind === "remote") {
                const activeRemoteArchive = remoteArchiveRef.current;
                if (!activeRemoteArchive || activeRemoteArchive.archive.difficulties.length === 0) {
                    return prev;
                }

                const clamped = Math.max(0, Math.min(index, activeRemoteArchive.archive.difficulties.length - 1));
                const chosen = activeRemoteArchive.archive.difficulties[clamped];
                if (!chosen) {
                    return prev;
                }

                if (chosen.beatmapId) {
                    if (chosen.beatmapId === prev.beatmapId) {
                        return prev;
                    }

                    // A copy fetched from osu! is newer than the packed one, so keep it.
                    if (!cachedBeatmapTexts.has(chosen.beatmapId)) {
                        rememberBeatmapText(chosen.beatmapId, chosen.text);
                    }
                    return {
                        kind: "remote",
                        beatmapId: chosen.beatmapId,
                        beatmapSetId: activeRemoteArchive.beatmapSetId,
                    };
                }

                return {
                    kind: "local-osz",
                    id: `remote-osz:${activeRemoteArchive.beatmapSetId}`,
                    archive: activeRemoteArchive.archive,
                    difficultyIndex: clamped,
                };
            }

            return prev;
        });
    }, []);

    const setActiveSkinId = useCallback((nextId: string | null) => {
        setActiveSkinIdState(nextId);
        setSkinIssue(null);
        void persistActiveSkinId(nextId).catch(console.error);
    }, []);

    const importSkinPackage = useCallback(async (pkg: ExtractedSkinPackage): Promise<StoredSkinMeta> => {
        const {meta: saved, replacedIds} = await saveExtractedSkin(pkg);

        setSkins(prev => [saved, ...prev.filter(skin => skin.id !== saved.id && !replacedIds.includes(skin.id))]);
        setActiveSkinIdState(saved.id);
        setSkinIssue(null);
        // The skin is already saved and applied; failing to remember the choice is not fatal.
        await persistActiveSkinId(saved.id).catch(console.error);

        return saved;
    }, []);

    const importSkinFile = useCallback(async (file: File): Promise<StoredSkinMeta> => {
        assertInputFileSize(file);
        const buffer = await file.arrayBuffer();
        const pkg = await extractSkinPackage(buffer, file.name);
        return importSkinPackage(pkg);
    }, [importSkinPackage]);

    const deleteSkin = useCallback(async (id: string): Promise<void> => {
        await deleteStoredSkin(id);
        setSkins(prev => prev.filter(skin => skin.id !== id));
        setActiveSkinIdState(prev => (prev === id ? null : prev));
    }, []);

    const updateSettings = useCallback((patch: Partial<PreviewSettings>) => {
        const next: PreviewSettings = {...settingsRef.current, ...patch};
        settingsRef.current = next;
        setSettings(next);
        savePreviewSettings(next);

        const previewer = previewerRef.current;
        if (previewer && (patch.cursorEnabled !== undefined || patch.cursorTrailEnabled !== undefined)) {
            if (patch.cursorEnabled !== undefined) {
                previewer.autoplay = next.cursorEnabled;
            }
            if (patch.cursorTrailEnabled !== undefined) {
                previewer.cursorTrail = next.cursorTrailEnabled;
            }
            previewer.render(currentTimestampRef.current);
        }
    }, []);

    const enableFullBeatmaps = useCallback(() => {
        // The request has to start before anything else, while the click still counts.
        const request = requestBeatconnectAccess();
        updateSettings({loadFullBeatmap: true});
        void request.then(setBeatconnectAccess);
    }, [updateSettings]);

    const saveApiKey = useCallback(async (apiKey: string) => {
        await saveBeatconnectApiKey(apiKey);
        setBeatconnectApiKey(apiKey.trim());
        setRemoteRetryToken(token => token + 1);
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

    const initializePreviewer = useCallback((canvas: HTMLCanvasElement) => {
        setCanvasElement(prev => (prev === canvas ? prev : canvas));
    }, []);

    useEffect(() => {
        return () => {
            previewerRef.current?.dispose();
            previewerRef.current = null;
            loadedSkinArchiveRef.current?.archive.dispose();
            loadedSkinArchiveRef.current = null;
            revokeArchiveAudio();
            revokeArchiveBackground();
        };
    }, [revokeArchiveAudio, revokeArchiveBackground]);

    const {showSliderTails, showFollowPoints} = settings;

    useEffect(() => {
        if (!canvasElement || !skinSelectionReady) {
            return;
        }

        let cancelled = false;

        const applySkin = async () => {
            const cachedArchive = loadedSkinArchiveRef.current;
            let failedSkinId: string | null = null;
            let issue: string | null = null;
            const needsArchiveLoad = activeSkinId !== null && cachedArchive?.id !== activeSkinId;
            setSkinLoading(needsArchiveLoad);

            let nextArchiveEntry: { id: string; archive: DecodedSkinArchive } | null = null;
            let newlyDecoded: DecodedSkinArchive | null = null;

            try {
                if (activeSkinId !== null) {
                    if (cachedArchive && cachedArchive.id === activeSkinId) {
                        nextArchiveEntry = cachedArchive;
                    } else {
                        const assets = await getStoredSkinAssets(activeSkinId);

                        if (cancelled) {
                            return;
                        }

                        if (assets) {
                            newlyDecoded = await decodeStoredSkin(assets);

                            if (cancelled) {
                                newlyDecoded.dispose();
                                return;
                            }

                            nextArchiveEntry = {id: activeSkinId, archive: newlyDecoded};

                            if (newlyDecoded.failedSprites > 0) {
                                const count = newlyDecoded.failedSprites;
                                issue = `${count} skin sprite${count === 1 ? "" : "s"} couldn't be decoded and ${count === 1 ? "was" : "were"} skipped.`;
                            }
                        } else {
                            setActiveSkinIdState(null);
                            void persistActiveSkinId(null).catch(console.error);
                        }
                    }
                }
            } catch (error) {
                console.error("Failed to load custom skin, falling back to Argon", error);
                newlyDecoded?.dispose();
                newlyDecoded = null;
                nextArchiveEntry = null;
                failedSkinId = activeSkinId;
                issue = "This skin couldn't be loaded, so Argon is being used instead.";
            }

            if (cancelled) {
                newlyDecoded?.dispose();
                return;
            }

            const nextSkin = buildPreviewSkin(nextArchiveEntry?.archive ?? null, {
                showSliderTails,
                showFollowPoints,
            });

            const previousArchive = loadedSkinArchiveRef.current;
            previewerRef.current?.dispose();
            previewerRef.current = null;

            if (previousArchive && previousArchive !== nextArchiveEntry) {
                previousArchive.archive.dispose();
            }

            const nextPreviewer = new StandardBeatmapPreviewer(canvasElement, {
                width: 640,
                height: 480,
                autoplay: settingsRef.current.cursorEnabled,
                cursorTrail: settingsRef.current.cursorTrailEnabled,
                skin: nextSkin,
            });

            loadedSkinArchiveRef.current = nextArchiveEntry;
            previewerRef.current = nextPreviewer;

            if (nextArchiveEntry !== cachedArchive || failedSkinId !== null) {
                setSkinIssue(issue);
            }

            if (failedSkinId !== null) {
                // Reflect the real state in the UI instead of showing a skin that isn't applied.
                setActiveSkinIdState(prev => (prev === failedSkinId ? null : prev));
                void persistActiveSkinId(null).catch(console.error);
            }

            if (preparedBeatmapRef.current) {
                nextPreviewer.loadPreparedBeatmap(preparedBeatmapRef.current);
                nextPreviewer.render(currentTimestampRef.current);
            }

            setPreviewerReady(true);
            setSkinLoading(false);
        };

        void applySkin();

        return () => {
            cancelled = true;
        };
    }, [activeSkinId, canvasElement, showFollowPoints, showSliderTails, skinSelectionReady]);

    const loadBeatmap = useCallback(async (): Promise<boolean> => {
        if (!beatmapSource) {
            preparedBeatmapRef.current = null;
            initializedSourceKeyRef.current = null;
            remoteArchiveRef.current = null;
            activeRemoteTargetRef.current = null;
            previewerRef.current?.clear();
            revokeArchiveAudio();
            revokeArchiveBackground();
            setRemoteArchive(null);
            setRemoteTarget(null);
            setRemoteArchiveStatus("idle");
            setTotalLength(0);
            setBeatmapTotalLength(0);
            setMetadata(null);
            setDifficulty(null);
            setBeatmapDetails(null);
            setPreviewTime(0);
            setAudioUrl(null);
            setAudioStartTime(0);
            setHasFullAudio(false);
            setBackgroundUrl(null);
            setUnsupportedMode(null);
            setLoadStatus("idle");
            return false;
        }

        const sourceKey = getBeatmapSourceKey(beatmapSource);
        const requestSeq = ++beatmapLoadSeqRef.current;

        // Reloading the same source (e.g. after a mod change) keeps the UI mounted instead of flashing a loader.
        if (initializedSourceKeyRef.current !== sourceKey) {
            setLoadStatus("loading");
        }

        setUnsupportedMode(null);

        try {
            let text: string;

            if (beatmapSource.kind === "local-osu") {
                text = beatmapSource.text;
            } else if (beatmapSource.kind === "local-osz") {
                const entry = beatmapSource.archive.difficulties[beatmapSource.difficultyIndex];
                if (!entry) {
                    throw new Error("Selected difficulty was not found in the archive.");
                }
                text = entry.text;
            } else {
                text = await getBeatmapText(beatmapSource.beatmapId);
            }

            if (requestSeq !== beatmapLoadSeqRef.current) {
                return false;
            }

            const mode = getBeatmapModeFromText(text);

            if (mode !== 0) {
                initializedSourceKeyRef.current = null;
                preparedBeatmapRef.current = null;
                remoteArchiveRef.current = null;
                activeRemoteTargetRef.current = null;
                previewerRef.current?.clear();
                revokeArchiveAudio();
                revokeArchiveBackground();
                setRemoteArchive(null);
                setRemoteTarget(null);
                setRemoteArchiveStatus("idle");
                setTotalLength(0);
                setBeatmapTotalLength(0);
                setMetadata(null);
                setDifficulty(null);
                setBeatmapDetails(null);
                setPreviewTime(0);
                setAudioUrl(null);
                setAudioStartTime(0);
                setHasFullAudio(false);
                setBackgroundUrl(null);
                setUnsupportedMode(mode);
                setLoadStatus("unsupported-mode");
                return false;
            }

            const loader = beatmapLoaderRef.current!;
            const prepared = loader.loadBeatmapText(text, {
                mods: modCombination?.bitwise ?? 0,
            });
            const beatmap = prepared.beatmap;
            const parsedDetails = getBeatmapDetailsFromText(text);

            let nextAudioUrl: string | null = null;
            let nextAudioStartTime = 0;
            let nextHasFullAudio = false;
            let nextBackgroundUrl: string | null = null;

            const clockRate = prepared.clockRate || 1;
            const normalizedPreviewTime = getBeatmapPreviewStartTime(
                beatmap.general.previewTime,
                beatmap.totalLength,
                clockRate,
            );

            const metadataSetId = beatmap.metadata?.beatmapSetId && beatmap.metadata.beatmapSetId > 0
                ? String(beatmap.metadata.beatmapSetId)
                : null;
            const resolvedSetId = metadataSetId
                ?? parsedDetails.beatmapSetId
                ?? (beatmapSource.kind === "remote" ? beatmapSource.beatmapSetId ?? null : null);
            const numericSetId = resolvedSetId ? Number(resolvedSetId) : undefined;
            const audioPath = beatmap.general.audioFilename?.trim() ?? "";
            const bgPath = beatmap.events.backgroundPath?.trim() ?? "";

            const cachedRemoteArchive = beatmapSource.kind === "remote"
                && resolvedSetId
                && settingsRef.current.loadFullBeatmap
                ? beatmapSetLoader.getMemoryCached(resolvedSetId)
                    ?? (remoteArchiveRef.current?.beatmapSetId === resolvedSetId ? remoteArchiveRef.current.archive : null)
                : null;
            const activeArchive = beatmapSource.kind === "local-osz"
                ? {keyPrefix: beatmapSource.id, archive: beatmapSource.archive}
                : cachedRemoteArchive && resolvedSetId
                    ? {keyPrefix: `remote-osz:${resolvedSetId}`, archive: cachedRemoteArchive}
                    : null;

            if (activeArchive) {
                const audioKey = audioPath ? `${activeArchive.keyPrefix}:${audioPath.toLowerCase()}` : null;
                const bgKey = bgPath ? `${activeArchive.keyPrefix}:${bgPath.toLowerCase()}` : null;

                if (audioKey && archiveAudioRef.current?.key === audioKey) {
                    nextAudioUrl = archiveAudioRef.current.url;
                    nextAudioStartTime = 0;
                    nextHasFullAudio = true;
                } else {
                    const audioBlob = audioPath
                        ? await readArchiveBlob(activeArchive.archive, audioPath)
                        : null;

                    if (requestSeq !== beatmapLoadSeqRef.current) {
                        return false;
                    }

                    revokeArchiveAudio();

                    if (audioBlob && audioBlob.size > 0 && audioKey) {
                        const url = URL.createObjectURL(audioBlob);
                        archiveAudioRef.current = {key: audioKey, url};
                        nextAudioUrl = url;
                        nextAudioStartTime = 0;
                        nextHasFullAudio = true;
                    } else if (numericSetId && numericSetId > 0) {
                        nextAudioUrl = getBeatmapPreviewAudioUrl(numericSetId);
                        nextAudioStartTime = normalizedPreviewTime;
                    }
                }

                if (bgKey && archiveBackgroundRef.current?.key === bgKey) {
                    nextBackgroundUrl = archiveBackgroundRef.current.url;
                } else {
                    const bgBlob = bgPath
                        ? await readArchiveBlob(activeArchive.archive, bgPath)
                        : null;

                    if (requestSeq !== beatmapLoadSeqRef.current) {
                        return false;
                    }

                    revokeArchiveBackground();

                    if (bgBlob && bgBlob.size > 0 && bgKey) {
                        const url = URL.createObjectURL(bgBlob);
                        archiveBackgroundRef.current = {key: bgKey, url};
                        nextBackgroundUrl = url;
                    } else {
                        nextBackgroundUrl = getRemoteCoverUrl(numericSetId);
                    }
                }
            } else {
                revokeArchiveAudio();
                revokeArchiveBackground();

                if (numericSetId && numericSetId > 0) {
                    nextAudioUrl = getBeatmapPreviewAudioUrl(numericSetId);
                    nextAudioStartTime = normalizedPreviewTime;
                    nextBackgroundUrl = getRemoteCoverUrl(numericSetId);
                }
            }

            if (beatmapSource.kind === "remote" && resolvedSetId && sourceKey) {
                const nextTarget: RemoteUpgradeTarget = {
                    sourceKey,
                    beatmapId: beatmapSource.beatmapId,
                    beatmapSetId: resolvedSetId,
                    audioPath,
                    bgPath,
                };
                activeRemoteTargetRef.current = nextTarget;
                setRemoteTarget(prev => (
                    prev
                    && prev.sourceKey === nextTarget.sourceKey
                    && prev.beatmapSetId === nextTarget.beatmapSetId
                    && prev.audioPath === nextTarget.audioPath
                    && prev.bgPath === nextTarget.bgPath
                        ? prev
                        : nextTarget
                ));

                if (cachedRemoteArchive) {
                    const nextRemoteArchive = {beatmapSetId: resolvedSetId, archive: cachedRemoteArchive};
                    remoteArchiveRef.current = nextRemoteArchive;
                    setRemoteArchive(prev => (
                        prev?.beatmapSetId === resolvedSetId && prev.archive === cachedRemoteArchive
                            ? prev
                            : nextRemoteArchive
                    ));
                    setRemoteArchiveStatus("ready");
                } else {
                    if (remoteArchiveRef.current?.beatmapSetId !== resolvedSetId) {
                        remoteArchiveRef.current = null;
                        setRemoteArchive(null);
                    }
                    if (!settingsRef.current.loadFullBeatmap) {
                        setRemoteArchiveStatus("idle");
                    }
                }
            } else {
                activeRemoteTargetRef.current = null;
                remoteArchiveRef.current = null;
                setRemoteTarget(null);
                setRemoteArchive(null);
                setRemoteArchiveStatus("idle");
            }

            const initialTimelineLength = getTimelineTotalLength(
                beatmap.totalLength || 0,
                nextHasFullAudio,
                0,
                clockRate,
            );

            preparedBeatmapRef.current = prepared;
            setBeatmapTotalLength(beatmap.totalLength || 0);
            setTotalLength(initialTimelineLength);
            setMetadata(beatmap.metadata || null);
            setDifficulty(beatmap.difficulty || null);
            setBeatmapDetails(parsedDetails);
            setPreviewTime(normalizedPreviewTime);
            setAudioUrl(nextAudioUrl);
            setAudioStartTime(nextAudioStartTime);
            setHasFullAudio(nextHasFullAudio);
            setBackgroundUrl(nextBackgroundUrl);

            let renderTimestamp = currentTimestampRef.current;

            if (initializedSourceKeyRef.current !== sourceKey) {
                renderTimestamp = settingsRef.current.startAtPreviewPoint ? normalizedPreviewTime : 0;
                initializedSourceKeyRef.current = sourceKey;
                setTimestamp(renderTimestamp);
            } else if (clockRateRef.current !== clockRate) {
                renderTimestamp = Math.min(
                    currentTimestampRef.current * clockRateRef.current / clockRate,
                    initialTimelineLength,
                );
                setTimestamp(renderTimestamp);
            }

            clockRateRef.current = clockRate;

            if (previewerRef.current) {
                previewerRef.current.loadPreparedBeatmap(prepared);
                previewerRef.current.render(renderTimestamp);
            }

            setLoadStatus("loaded");
            return true;
        } catch (error) {
            if (requestSeq !== beatmapLoadSeqRef.current) {
                return false;
            }

            console.error("Failed to load beatmap", error);
            initializedSourceKeyRef.current = null;
            preparedBeatmapRef.current = null;
            remoteArchiveRef.current = null;
            activeRemoteTargetRef.current = null;
            previewerRef.current?.clear();
            revokeArchiveAudio();
            revokeArchiveBackground();
            setRemoteArchive(null);
            setRemoteTarget(null);
            setRemoteArchiveStatus("idle");
            setTotalLength(0);
            setBeatmapTotalLength(0);
            setMetadata(null);
            setDifficulty(null);
            setBeatmapDetails(null);
            setPreviewTime(0);
            setAudioUrl(null);
            setAudioStartTime(0);
            setHasFullAudio(false);
            setBackgroundUrl(null);
            setLoadStatus("error");
            return false;
        }
    }, [beatmapSource, modCombination, revokeArchiveAudio, revokeArchiveBackground, setTimestamp, setTotalLength]);

    useEffect(() => {
        void loadBeatmap();
    }, [loadBeatmap]);

    useEffect(() => {
        if (!remoteTarget) {
            setRemoteArchiveStatus("idle");
            return;
        }

        if (!settings.loadFullBeatmap) {
            setRemoteArchiveStatus(prev => (prev === "ready" ? prev : "idle"));
            return;
        }

        if (remoteArchiveRef.current?.beatmapSetId === remoteTarget.beatmapSetId) {
            setRemoteArchiveStatus("ready");
            return;
        }

        if (!beatconnectAccess) {
            setRemoteArchiveStatus(beatconnectAccess === null ? "idle" : "needs-permission");
            return;
        }

        let cancelled = false;
        const controller = new AbortController();
        setRemoteArchiveStatus("loading");

        const upgradeRemoteBeatmap = async () => {
            try {
                let archive = await beatmapSetLoader.load(remoteTarget.beatmapSetId, {
                    signal: controller.signal,
                });
                const currentText = cachedBeatmapTexts.get(remoteTarget.beatmapId);

                if (currentText && isArchiveOutdated(archive, {
                    beatmapId: remoteTarget.beatmapId,
                    text: currentText,
                    audioPath: remoteTarget.audioPath,
                })) {
                    archive = await beatmapSetLoader.load(remoteTarget.beatmapSetId, {
                        signal: controller.signal,
                        outdated: true,
                    });
                }

                if (cancelled || activeRemoteTargetRef.current?.sourceKey !== remoteTarget.sourceKey) {
                    return;
                }

                const target = activeRemoteTargetRef.current;
                const audioKey = target.audioPath
                    ? `remote-osz:${target.beatmapSetId}:${target.audioPath.toLowerCase()}`
                    : null;
                const bgKey = target.bgPath
                    ? `remote-osz:${target.beatmapSetId}:${target.bgPath.toLowerCase()}`
                    : null;

                const [audioBlob, bgBlob] = await Promise.all([
                    target.audioPath && archiveAudioRef.current?.key !== audioKey
                        ? readArchiveBlob(archive, target.audioPath)
                        : Promise.resolve(null),
                    target.bgPath && archiveBackgroundRef.current?.key !== bgKey
                        ? readArchiveBlob(archive, target.bgPath)
                        : Promise.resolve(null),
                ]);

                if (cancelled || activeRemoteTargetRef.current?.sourceKey !== remoteTarget.sourceKey) {
                    return;
                }

                if (audioKey && archiveAudioRef.current?.key === audioKey) {
                    setAudioUrl(archiveAudioRef.current.url);
                    setAudioStartTime(0);
                    setHasFullAudio(true);
                } else if (audioBlob && audioBlob.size > 0 && audioKey) {
                    revokeArchiveAudio();
                    const url = URL.createObjectURL(audioBlob);
                    archiveAudioRef.current = {key: audioKey, url};
                    setAudioUrl(url);
                    setAudioStartTime(0);
                    setHasFullAudio(true);
                }

                if (bgKey && archiveBackgroundRef.current?.key === bgKey) {
                    setBackgroundUrl(archiveBackgroundRef.current.url);
                } else if (bgBlob && bgBlob.size > 0 && bgKey) {
                    revokeArchiveBackground();
                    const url = URL.createObjectURL(bgBlob);
                    archiveBackgroundRef.current = {key: bgKey, url};
                    setBackgroundUrl(url);
                }

                const nextRemoteArchive = {beatmapSetId: target.beatmapSetId, archive};
                remoteArchiveRef.current = nextRemoteArchive;
                setRemoteArchive(nextRemoteArchive);
                setRemoteArchiveStatus("ready");
                void refreshBeatmapCacheStats();
            } catch (error) {
                if (cancelled) {
                    return;
                }

                // Aborted from elsewhere, e.g. the cache was cleared mid-download.
                if (isAbortError(error)) {
                    setRemoteArchiveStatus("idle");
                    return;
                }

                console.warn(`Could not load full .osz for beatmapset ${remoteTarget.beatmapSetId}`, error);
                if (activeRemoteTargetRef.current?.sourceKey !== remoteTarget.sourceKey) {
                    return;
                }

                if (error instanceof BeatconnectLimitError) {
                    setRateLimitRetryAt(error.retryAt);
                    setRemoteArchiveStatus("rate-limited");
                } else {
                    setRemoteArchiveStatus("error");
                }
            }
        };

        void upgradeRemoteBeatmap();

        return () => {
            cancelled = true;
            controller.abort();
        };
    }, [
        beatconnectAccess,
        refreshBeatmapCacheStats,
        remoteRetryToken,
        remoteTarget,
        revokeArchiveAudio,
        revokeArchiveBackground,
        settings.loadFullBeatmap,
    ]);

    const availableDifficulties = beatmapSource?.kind === "local-osz"
        ? beatmapSource.archive.difficulties
        : beatmapSource?.kind === "remote" && remoteArchive
            ? remoteArchive.archive.difficulties
            : EMPTY_DIFFICULTIES;

    const selectedDifficultyIndex = beatmapSource?.kind === "local-osz"
        ? beatmapSource.difficultyIndex
        : beatmapSource?.kind === "remote" && remoteArchive
            ? findArchiveDifficultyIndex(remoteArchive.archive, beatmapSource.beatmapId, beatmapDetails?.version)
            : -1;

    return (
        <BeatmapPreviewContext.Provider
            value={{
                beatmapSource,
                setBeatmapSource,
                selectArchiveDifficulty,
                availableDifficulties,
                selectedDifficultyIndex,
                beatmapKey,
                modCombination,
                setModCombination,
                settings,
                updateSettings,
                skins,
                activeSkinId,
                setActiveSkinId,
                importSkinFile,
                importSkinPackage,
                deleteSkin,
                skinLoading,
                skinIssue,
                beatmapCacheStats,
                clearBeatmapCache,
                beatconnectAccess,
                enableFullBeatmaps,
                beatconnectApiKey,
                saveApiKey,
                rateLimitRetryAt,
                previewerRef,
                initializePreviewer,
                loadBeatmap,
                isLoaded: loadStatus === "loaded" && previewerReady,
                loadStatus,
                remoteArchiveStatus,
                unsupportedMode,
                previewTime,
                beatmapTotalLength,
                audioUrl,
                audioStartTime,
                hasFullAudio,
                backgroundUrl,
                volume,
                setVolume,
                metadata,
                difficulty,
                beatmapDetails,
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

// A broken audio or background entry must not stop the map itself from loading.
const readArchiveBlob = async (archive: BeatmapArchive, path: string): Promise<Blob | null> => {
    try {
        return await archive.getFileBlob(path);
    } catch (error) {
        console.warn(`Could not read "${path}" from the archive`, error);
        return null;
    }
};

const getBeatmapText = async (beatmapId: string): Promise<string> => {
    const cached = cachedBeatmapTexts.get(beatmapId);
    if (cached !== undefined) {
        rememberBeatmapText(beatmapId, cached);
        return cached;
    }

    const url = import.meta.env.DEV && !isExtensionRuntime()
        ? `/osu-proxy/osu/${beatmapId}`
        : `https://osu.ppy.sh/osu/${beatmapId}`;
    const response = await fetch(url, {signal: AbortSignal.timeout(BEATMAP_FETCH_TIMEOUT_MS)});

    if (!response.ok) {
        throw new Error(`Beatmap request failed with ${response.status}`);
    }

    const text = await response.text();
    rememberBeatmapText(beatmapId, text);
    return text;
};
