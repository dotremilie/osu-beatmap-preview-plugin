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
import {type BeatmapArchive, type BeatmapArchiveDifficulty} from "../utils/BeatmapArchive";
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

export type BeatmapSource =
    | { kind: "remote"; beatmapId: string; beatmapSetId?: string | null }
    | { kind: "local-osu"; id: string; fileName: string; text: string }
    | { kind: "local-osz"; id: string; archive: BeatmapArchive; difficultyIndex: number };

const EMPTY_DIFFICULTIES: readonly BeatmapArchiveDifficulty[] = [];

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
    previewerRef: React.RefObject<StandardBeatmapPreviewer | null>;
    initializePreviewer: (canvas: HTMLCanvasElement) => void;
    loadBeatmap: () => Promise<boolean>;
    isLoaded: boolean;
    loadStatus: BeatmapLoadStatus;
    unsupportedMode: number | null;
    previewTime: number;
    beatmapTotalLength: number;
    audioUrl: string | null;
    audioStartTime: number;
    hasFullAudio: boolean;
    reportAudioDuration: (url: string, durationMs: number) => void;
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
    const [loadedSourceKey, setLoadedSourceKey] = useState<string | null>(null);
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
    const loadedAudioDurationRef = useRef<{ url: string; durationMs: number } | null>(null);
    const settingsRef = useRef(settings);
    const currentTimestampRef = useRef(timestamp);
    const initializedSourceKeyRef = useRef<string | null>(null);
    const clockRateRef = useRef(1);
    const beatmapLoadSeqRef = useRef(0);
    settingsRef.current = settings;
    currentTimestampRef.current = timestamp;

    const beatmapKey = getBeatmapSourceKey(beatmapSource);

    if (!beatmapLoaderRef.current) {
        beatmapLoaderRef.current = new BeatmapLoader();
    }

    const revokeArchiveAudio = useCallback(() => {
        if (archiveAudioRef.current) {
            if (loadedAudioDurationRef.current?.url === archiveAudioRef.current.url) {
                loadedAudioDurationRef.current = null;
            }
            URL.revokeObjectURL(archiveAudioRef.current.url);
            archiveAudioRef.current = null;
        }
    }, []);

    const reportAudioDuration = useCallback((url: string, durationMs: number) => {
        if (Number.isFinite(durationMs) && durationMs > 0) {
            loadedAudioDurationRef.current = {url, durationMs};
        } else if (loadedAudioDurationRef.current?.url === url) {
            loadedAudioDurationRef.current = null;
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
            previewerRef.current?.clear();
            revokeArchiveAudio();
            revokeArchiveBackground();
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
            setLoadedSourceKey(null);
            setLoadStatus("idle");
            return false;
        }

        const sourceKey = getBeatmapSourceKey(beatmapSource);
        const requestSeq = ++beatmapLoadSeqRef.current;

        // Reloading the same source (e.g. after a mod change) keeps the UI mounted instead of flashing a loader.
        if (initializedSourceKeyRef.current !== sourceKey) {
            setLoadedSourceKey(null);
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
                previewerRef.current?.clear();
                revokeArchiveAudio();
                revokeArchiveBackground();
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
                setLoadedSourceKey(null);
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

            const activeArchive = beatmapSource.kind === "local-osz"
                ? {keyPrefix: beatmapSource.id, archive: beatmapSource.archive}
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

            const knownAudioDuration = nextAudioUrl && loadedAudioDurationRef.current?.url === nextAudioUrl
                ? loadedAudioDurationRef.current.durationMs
                : 0;
            if (!knownAudioDuration) {
                loadedAudioDurationRef.current = null;
            }

            const initialTimelineLength = getTimelineTotalLength(
                beatmap.totalLength || 0,
                nextHasFullAudio,
                knownAudioDuration,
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

            setLoadedSourceKey(sourceKey);
            setLoadStatus("loaded");
            return true;
        } catch (error) {
            if (requestSeq !== beatmapLoadSeqRef.current) {
                return false;
            }

            console.error("Failed to load beatmap", error);
            initializedSourceKeyRef.current = null;
            preparedBeatmapRef.current = null;
            previewerRef.current?.clear();
            revokeArchiveAudio();
            revokeArchiveBackground();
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
            setLoadedSourceKey(null);
            setLoadStatus("error");
            return false;
        }
    }, [beatmapSource, modCombination, revokeArchiveAudio, revokeArchiveBackground, setTimestamp, setTotalLength]);

    useEffect(() => {
        void loadBeatmap();
    }, [loadBeatmap]);

    const availableDifficulties = beatmapSource?.kind === "local-osz"
        ? beatmapSource.archive.difficulties
        : EMPTY_DIFFICULTIES;

    const selectedDifficultyIndex = beatmapSource?.kind === "local-osz"
        ? beatmapSource.difficultyIndex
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
                previewerRef,
                initializePreviewer,
                loadBeatmap,
                isLoaded: loadStatus === "loaded" && previewerReady && loadedSourceKey === beatmapKey,
                loadStatus,
                unsupportedMode,
                previewTime,
                beatmapTotalLength,
                audioUrl,
                audioStartTime,
                hasFullAudio,
                reportAudioDuration,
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
