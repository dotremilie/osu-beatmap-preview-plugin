import React, {useCallback, useEffect, useRef, useState} from "react";
import type {BeatmapDifficultySection} from "osu-classes";
import {useTime} from "./contexts/TimeContext";
import PlayerControls from "./ui/PlayerControls";
import ModSelectButton from "./ui/mods/ModSelectButton";
import BeatmapInputPanel, {toBeatmapSource} from "./ui/BeatmapInputPanel";
import SettingsDrawer from "./ui/SettingsDrawer";
import DifficultySelect from "./ui/DifficultySelect";
import MetricValue from "./ui/MetricValue";
import AnimatedNumber from "./ui/AnimatedNumber";
import Tooltip from "./ui/Tooltip";
import LoadingPanel from "./ui/LoadingPanel";
import ErrorNotice from "./ui/ErrorNotice";
import {IconDownload, IconSettings, IconUpload} from "./ui/Icons";
import {type BeatmapSource, useBeatmapPreview} from "./contexts/BeatmapPreviewContext";
import {
    getBeatmapLocationFromUrl,
    getBeatmapModeName,
    getBeatmapSetIdFromUrl,
    parseBeatmapInput,
} from "./utils/Beatmap";
import {
    type DragHint,
    getDragHintFromDataTransfer,
    resolveDroppedFile,
} from "./utils/FileDrop";
import {AUDIO_SYNC_TOLERANCE_MS, getPreviewAudioOffset, getTimelineTotalLength} from "./utils/Audio";
import {
    getActiveTabUrl,
    getLocalStorageValue,
    reloadExtension,
    subscribeUpdateAvailable,
} from "./utils/ExtensionRuntime";

const AVAILABLE_UPDATE_STORAGE_KEY = "availableUpdateVersion";
const formatDifficultyValue = (value: number | null): string => value === null ? "" : String(Number(value.toFixed(1)));
const difficultyFormatter = {format: formatDifficultyValue};

type EffectiveDifficulty = Pick<BeatmapDifficultySection, "approachRate" | "overallDifficulty">;
type ActivePageStatus = "checking" | "beatmap" | "empty";

function BeatmapStatValue({label, original, modded}: {
    label: string;
    original: number | null;
    modded?: number;
}) {
    const value = modded ?? original;
    const change = original === null || value === null
        ? 0
        : Math.sign(Number(value.toFixed(1)) - Number(original.toFixed(1)));

    return (
        <>
            <span>{label}</span>
            <MetricValue change={change} original={formatDifficultyValue(original)} className="justify-end">
                {value === null ? "" : <AnimatedNumber value={value} formatter={difficultyFormatter}/>}
            </MetricValue>
        </>
    );
}

function App() {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const audioRef = useRef<HTMLAudioElement | null>(null);
    const audioPlayPendingRef = useRef(false);
    const autoStartedSourceKeyRef = useRef<string | null>(null);
    const dragDepthRef = useRef(0);
    const [activePageStatus, setActivePageStatus] = useState<ActivePageStatus>("checking");
    const [tabBeatmapId, setTabBeatmapId] = useState<string | null>(null);
    const [tabBeatmapSetId, setTabBeatmapSetId] = useState<string | null>(null);
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [isDraggingFile, setIsDraggingFile] = useState(false);
    const [dragHint, setDragHint] = useState<DragHint>(() => getDragHintFromDataTransfer(null));
    const [dropError, setDropError] = useState<string | null>(null);
    const [dropNotice, setDropNotice] = useState<string | null>(null);
    const [audioReady, setAudioReady] = useState(false);
    const [audioDuration, setAudioDuration] = useState(0);
    const [audioError, setAudioError] = useState<string | null>(null);
    const availableUpdate = useAvailableUpdate();

    const {timestamp, setTimestamp, setTotalLength, isRunning, start, stop} = useTime();
    const {
        beatmapSource,
        setBeatmapSource,
        beatmapKey,
        settings,
        importSkinPackage,
        previewerRef,
        initializePreviewer,
        loadBeatmap,
        isLoaded,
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
        metadata,
        difficulty,
        beatmapDetails,
    } = useBeatmapPreview();
    const effectiveDifficulty = getEffectiveDifficulty(difficulty);
    const audioPlaybackRate = difficulty?.clockRate || 1;
    const playbackStartTime = settings.startAtPreviewPoint ? previewTime : 0;

    const headerTitle = beatmapDetails?.title || metadata?.title || "";
    const headerArtist = beatmapDetails?.artist || metadata?.artist || "";
    const headerVersion = beatmapDetails?.version || metadata?.version || "";
    const headerCreator = beatmapDetails?.creator || metadata?.creator || "";
    const titleIsShorter = headerTitle.length <= headerArtist.length;
    const compactAttribution = headerVersion.length > 24 && headerCreator.length > 10;

    const loadSource = useCallback((source: BeatmapSource) => {
        stop();
        audioRef.current?.pause();
        audioPlayPendingRef.current = false;
        setDropError(null);
        setBeatmapSource(source);
        setActivePageStatus("beatmap");
    }, [setBeatmapSource, stop]);

    useEffect(() => {
        if (!settingsOpen) {
            return;
        }

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                setSettingsOpen(false);
            }
        };

        window.addEventListener("keydown", handleKeyDown);
        return () => window.removeEventListener("keydown", handleKeyDown);
    }, [settingsOpen]);

    useEffect(() => {
        if (activePageStatus !== "beatmap" || !canvasRef.current) {
            return;
        }

        initializePreviewer(canvasRef.current);
    }, [activePageStatus, initializePreviewer]);

    useEffect(() => {
        const onStartup = async () => {
            const queryBeatmap = typeof window !== "undefined"
                ? new URLSearchParams(window.location.search).get("beatmap")
                : null;
            const queryLocation = queryBeatmap ? parseBeatmapInput(queryBeatmap) : null;
            const queryBeatmapSetId = queryBeatmap ? getBeatmapSetIdFromUrl(queryBeatmap) : null;

            const tabUrl = await getActiveTabUrl();
            const tabLocation = getBeatmapLocationFromUrl(tabUrl ?? undefined);
            const resolvedTabSetId = getBeatmapSetIdFromUrl(tabUrl ?? undefined);
            setTabBeatmapId(tabLocation?.beatmapId ?? null);
            setTabBeatmapSetId(resolvedTabSetId);

            const initialLocation = queryLocation ?? tabLocation;
            const initialBeatmapSetId = queryLocation ? queryBeatmapSetId : resolvedTabSetId;

            if (initialLocation) {
                setBeatmapSource({
                    kind: "remote",
                    beatmapId: initialLocation.beatmapId,
                    beatmapSetId: initialBeatmapSetId,
                });
                setActivePageStatus("beatmap");
            } else {
                setBeatmapSource(null);
                setActivePageStatus("empty");
            }
        };

        void onStartup().catch(error => {
            console.error(error);
            setActivePageStatus("empty");
        });
    }, [setBeatmapSource]);

    useEffect(() => {
        if (isLoaded && beatmapKey && autoStartedSourceKeyRef.current !== beatmapKey) {
            autoStartedSourceKeyRef.current = beatmapKey;
            if (settings.autoPlayOnOpen) {
                start();
            }
        }
    }, [beatmapKey, isLoaded, settings.autoPlayOnOpen, start]);

    useEffect(() => {
        if (isLoaded) {
            previewerRef.current?.render(timestamp);
        }
    }, [timestamp, isLoaded, previewerRef]);

    useEffect(() => {
        if (!isLoaded) {
            return;
        }

        setTotalLength(getTimelineTotalLength(
            beatmapTotalLength,
            hasFullAudio,
            audioDuration,
            audioPlaybackRate,
        ));
    }, [audioDuration, audioPlaybackRate, beatmapTotalLength, hasFullAudio, isLoaded, setTotalLength]);

    useEffect(() => {
        const audio = audioRef.current;

        if (audio) {
            audio.volume = volume;
            audio.defaultPlaybackRate = audioPlaybackRate;
            audio.playbackRate = audioPlaybackRate;
        }
    }, [audioPlaybackRate, audioUrl, volume]);

    useEffect(() => {
        setAudioReady(false);
        setAudioDuration(0);
        setAudioError(null);
        audioPlayPendingRef.current = false;
        audioRef.current?.load();
    }, [audioUrl]);

    useEffect(() => {
        const audio = audioRef.current;

        if (!audio) {
            audioPlayPendingRef.current = false;
            return;
        }

        const mediaIsReady = audioReady
            && audio.readyState > HTMLMediaElement.HAVE_NOTHING
            && Number.isFinite(audio.duration)
            && audio.duration > 0;

        if (!mediaIsReady || audioDuration <= 0 || audioError) {
            audio.pause();
            audioPlayPendingRef.current = false;
            return;
        }

        const audioOffset = getPreviewAudioOffset(
            timestamp,
            audioStartTime,
            audioDuration,
            audioPlaybackRate,
        );

        if (audioOffset !== null) {
            const expectedAudioTime = audioOffset / 1000;

            if (Math.abs(audio.currentTime - expectedAudioTime) * 1000 > AUDIO_SYNC_TOLERANCE_MS) {
                audio.currentTime = Math.min(expectedAudioTime, audio.duration);
            }
        }

        const isAtAudioEnd = audio.ended
            && audio.duration - audio.currentTime <= AUDIO_SYNC_TOLERANCE_MS / 1000;

        if (isRunning && audioOffset !== null && !isAtAudioEnd) {
            if (audio.paused && !audioPlayPendingRef.current) {
                audioPlayPendingRef.current = true;
                void audio.play()
                    .then(() => {
                        if (audioRef.current === audio) {
                            audioPlayPendingRef.current = false;
                        }
                    })
                    .catch((error: DOMException) => {
                        if (audioRef.current !== audio) {
                            return;
                        }

                        audioPlayPendingRef.current = false;
                        if (error.name !== "AbortError") {
                            stop();
                        }
                    });
            }
        } else {
            audio.pause();
            audioPlayPendingRef.current = false;
        }
    }, [
        audioDuration,
        audioError,
        audioPlaybackRate,
        audioReady,
        audioStartTime,
        isRunning,
        stop,
        timestamp,
    ]);

    const playTimeline = (playbackTimestamp: number) => {
        const audio = audioRef.current;
        const audioOffset = getPreviewAudioOffset(
            playbackTimestamp,
            audioStartTime,
            audioDuration,
            audioPlaybackRate,
        );
        const canPlayAudio = audio
            && audioReady
            && !audioError
            && audioOffset !== null
            && audio.readyState > HTMLMediaElement.HAVE_NOTHING
            && Number.isFinite(audio.duration)
            && audio.duration > 0;

        if (canPlayAudio) {
            audio.currentTime = Math.min(audioOffset / 1000, audio.duration);
            audioPlayPendingRef.current = true;
            void audio.play()
                .then(() => {
                    if (audioRef.current === audio) {
                        audioPlayPendingRef.current = false;
                    }
                })
                .catch((error: DOMException) => {
                    if (audioRef.current !== audio) {
                        return;
                    }

                    audioPlayPendingRef.current = false;
                    if (error.name !== "AbortError") {
                        stop();
                    }
                });
        } else {
            audio?.pause();
            audioPlayPendingRef.current = false;
        }

        start();
    };

    const pauseTimeline = () => {
        stop();
        audioRef.current?.pause();
        audioPlayPendingRef.current = false;
    };

    const resetTimeline = () => {
        pauseTimeline();
        setTimestamp(playbackStartTime);
        previewerRef.current?.render(playbackStartTime);

        if (audioRef.current) {
            const offset = getPreviewAudioOffset(
                playbackStartTime,
                audioStartTime,
                audioDuration,
                audioPlaybackRate,
            );
            audioRef.current.currentTime = offset !== null && Number.isFinite(audioRef.current.duration)
                ? Math.min(offset / 1000, audioRef.current.duration)
                : 0;
        }
    };

    const retryAudio = () => {
        setAudioError(null);
        setAudioReady(false);
        setAudioDuration(0);
        audioPlayPendingRef.current = false;
        audioRef.current?.load();
    };

    useEffect(() => {
        if (!dropNotice) {
            return;
        }

        const timer = window.setTimeout(() => setDropNotice(null), 2600);
        return () => window.clearTimeout(timer);
    }, [dropNotice]);

    useEffect(() => {
        if (!dropError) {
            return;
        }

        const timer = window.setTimeout(() => setDropError(null), 8000);
        return () => window.clearTimeout(timer);
    }, [dropError]);

    const handleDragEnter = (event: React.DragEvent<HTMLElement>) => {
        if (!event.dataTransfer.types.includes("Files")) {
            return;
        }
        event.preventDefault();
        dragDepthRef.current += 1;
        setDragHint(getDragHintFromDataTransfer(event.dataTransfer));
        setIsDraggingFile(true);
    };

    const handleDragOver = (event: React.DragEvent<HTMLElement>) => {
        if (!event.dataTransfer.types.includes("Files")) {
            return;
        }
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
    };

    const handleDragLeave = (event: React.DragEvent<HTMLElement>) => {
        if (!event.dataTransfer.types.includes("Files")) {
            return;
        }
        event.preventDefault();
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) {
            setIsDraggingFile(false);
        }
    };

    const handleDrop = async (event: React.DragEvent<HTMLElement>) => {
        event.preventDefault();
        dragDepthRef.current = 0;
        setIsDraggingFile(false);

        const file = event.dataTransfer.files?.[0];
        if (!file) {
            return;
        }

        try {
            setDropError(null);
            const resolved = await resolveDroppedFile(file);

            if (resolved.kind === "skin") {
                const saved = await importSkinPackage(resolved.skinPackage);
                setDropNotice(`Applied skin "${saved.name}"`);
                return;
            }

            loadSource(toBeatmapSource(resolved));
        } catch (error) {
            setDropError(error instanceof Error ? error.message : "Could not load dropped file.");
        }
    };

    const dragHandlers = {
        onDragEnter: handleDragEnter,
        onDragOver: handleDragOver,
        onDragLeave: handleDragLeave,
        onDrop: (event: React.DragEvent<HTMLElement>) => {
            void handleDrop(event);
        },
    };

    const showLoadingPanel = activePageStatus === "checking"
        || (activePageStatus === "beatmap"
            && !isLoaded
            && loadStatus !== "error"
            && loadStatus !== "unsupported-mode");
    const showStatusNotice = activePageStatus === "empty"
        || (activePageStatus === "beatmap"
            && (loadStatus === "error" || (loadStatus === "unsupported-mode" && unsupportedMode !== null)));
    const hasBeatmapHeader = activePageStatus === "beatmap" && Boolean(headerTitle || metadata);

    const loadingLabel = activePageStatus === "checking" ? "Finding beatmap…" : "Loading beatmap…";
    const statusTitle = activePageStatus === "empty"
        ? "Preview an osu! beatmap"
        : loadStatus === "unsupported-mode"
            ? "Game mode not supported"
            : "Couldn't load this beatmap";
    const statusDescription = activePageStatus === "empty"
        ? "Open an osu! beatmap page, or load a URL, ID, .osu, or .osz below."
        : loadStatus === "unsupported-mode" && unsupportedMode !== null
            ? `This beatmap uses ${getBeatmapModeName(unsupportedMode)}. Preview currently supports osu!standard only.`
            : beatmapSource?.kind === "remote"
                ? "Check the beatmap ID or URL and try again or pick another map below."
                : "The selected file couldn't be parsed. Try another beatmap below.";
    const statusNeutral = activePageStatus === "empty" || loadStatus === "unsupported-mode";

    return (
        <main
            {...dragHandlers}
            className="relative flex h-[568px] w-[656px] flex-col gap-[8px] overflow-hidden bg-[#171a1c] p-[8px]">
            {availableUpdate && <UpdateNotice version={availableUpdate}/>}
            {audioUrl && (
                <audio
                    ref={audioRef}
                    key={audioUrl}
                    src={audioUrl}
                    preload="auto"
                    onLoadedMetadata={() => {
                        const audio = audioRef.current;

                        if (audio) {
                            const durationMs = Number.isFinite(audio.duration) ? audio.duration * 1000 : 0;
                            audio.volume = volume;
                            audio.defaultPlaybackRate = audioPlaybackRate;
                            audio.playbackRate = audioPlaybackRate;
                            setAudioDuration(durationMs);
                            reportAudioDuration(audioUrl, durationMs);
                        }
                    }}
                    onCanPlay={() => {
                        setAudioReady(true);
                        setAudioError(null);
                    }}
                    onError={() => {
                        setAudioReady(false);
                        setAudioDuration(0);
                        reportAudioDuration(audioUrl, 0);
                        setAudioError("Audio preview unavailable");
                    }}
                    onEnded={() => {
                        audioPlayPendingRef.current = false;
                    }}/>
            )}

            {hasBeatmapHeader && (
                <header className="flex h-[64px] w-[640px] shrink-0 items-center justify-between gap-4 overflow-hidden rounded-lg bg-primary-b5 pl-4 pr-2 text-left">
                    <div className="flex min-w-0 flex-1 flex-col">
                        <div className="flex min-w-0 items-baseline gap-1.5 overflow-hidden">
                            <Tooltip content={headerTitle} className={titleIsShorter ? "max-w-1/2 shrink-0" : ""}>
                                <h1 className="min-w-0 truncate text-xl font-bold leading-6">{headerTitle}</h1>
                            </Tooltip>
                            <Tooltip content={headerArtist} className={titleIsShorter ? "" : "max-w-1/2 shrink-0"}>
                                <span className="min-w-0 truncate text-base leading-6">{headerArtist}</span>
                            </Tooltip>
                        </div>
                        <div className="flex min-w-0 items-baseline gap-1.5 overflow-hidden text-sm leading-5">
                            <Tooltip content={headerVersion}>
                                <DifficultySelect label={headerVersion}/>
                            </Tooltip>
                            <span className="shrink-0 text-primary-l2">{compactAttribution ? "by" : "mapped by"}</span>
                            <span className="shrink-0 whitespace-nowrap">{headerCreator}</span>
                        </div>
                    </div>

                    <div className="flex h-[48px] w-[160px] shrink-0 items-center rounded-md bg-primary-b3/50 px-3 text-sm leading-5">
                        <div className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-x-2 gap-y-0.5">
                            <BeatmapStatValue
                                label="CS"
                                original={beatmapDetails?.circleSize ?? null}
                                modded={difficulty?.circleSize}/>
                            <BeatmapStatValue
                                label="AR"
                                original={beatmapDetails?.approachRate ?? null}
                                modded={effectiveDifficulty?.approachRate}/>
                            <BeatmapStatValue
                                label="OD"
                                original={beatmapDetails?.overallDifficulty ?? null}
                                modded={effectiveDifficulty?.overallDifficulty}/>
                            <BeatmapStatValue
                                label="HP"
                                original={beatmapDetails?.drainRate ?? null}
                                modded={difficulty?.drainRate}/>
                        </div>
                    </div>
                </header>
            )}

            <div className="relative min-h-0 w-[640px] flex-1 overflow-hidden rounded-lg">
                <SettingsDrawer
                    open={settingsOpen}
                    onClose={() => setSettingsOpen(false)}
                    tabBeatmapId={tabBeatmapId}
                    tabBeatmapSetId={tabBeatmapSetId}
                    onLoadSource={loadSource}/>

                <div
                    className={`relative h-full w-[640px] overflow-hidden rounded-lg bg-primary-b5 transition-transform duration-250 ease-out motion-reduce:transition-none ${settingsOpen
                        ? "translate-x-[272px]"
                        : "translate-x-0"}`}>
                    {activePageStatus === "beatmap" && (
                        <div
                            style={backgroundUrl ? {backgroundImage: `url('${backgroundUrl}')`} : undefined}
                            className="h-[480px] w-[640px] bg-primary-b5 bg-cover bg-center">
                            <canvas
                                ref={canvasRef}
                                style={{
                                    backgroundColor: `rgba(0, 0, 0, ${settings.backgroundDim / 100})`,
                                    backdropFilter: settings.backgroundBlur > 0 ? `blur(${settings.backgroundBlur}px)` : "none",
                                }}
                                className="h-full w-full"/>
                        </div>
                    )}

                    {(isLoaded || showStatusNotice) && (
                        <div className="pointer-events-none absolute inset-x-0 top-0 z-25 flex w-full items-start justify-between gap-2 p-2">
                            <div className="pointer-events-auto flex items-center gap-2">
                                <SettingsToggleButton
                                    open={settingsOpen}
                                    onClick={() => setSettingsOpen(prev => !prev)}/>
                                {isLoaded && audioError && (
                                    <button
                                        type="button"
                                        onClick={retryAudio}
                                        className="rounded-lg border border-[#ed7887]/40 bg-[#ed1221]/20 px-3 py-1.5 text-sm font-bold text-[#ffe4e8] backdrop-blur-xs hover:bg-[#ed1221]/35 cursor-pointer transition-colors">
                                        {audioError} · Retry
                                    </button>
                                )}
                            </div>

                            {isLoaded && (
                                <div className="pointer-events-auto flex items-end gap-2">
                                    <ModSelectButton/>
                                </div>
                            )}
                        </div>
                    )}

                    {(dropNotice || dropError) && (
                        <div className="pointer-events-none absolute inset-x-0 top-14 z-30 flex justify-center px-2">
                            {dropError ? (
                                <button
                                    type="button"
                                    role="alert"
                                    onClick={() => setDropError(null)}
                                    className="pointer-events-auto max-w-full rounded-lg border border-[#ed7887]/40 bg-primary-b5 px-3 py-1.5 text-left text-xs text-[#ffe4e8] shadow-xl hover:bg-primary-b4 cursor-pointer transition-colors">
                                    {dropError}
                                </button>
                            ) : (
                                <button
                                    type="button"
                                    role="status"
                                    onClick={() => setDropNotice(null)}
                                    className="pointer-events-auto max-w-full rounded-lg bg-primary-h2 px-3 py-1.5 text-xs font-bold text-white shadow-xl cursor-pointer">
                                    {dropNotice}
                                </button>
                            )}
                        </div>
                    )}

                    {isDraggingFile && <DropOverlay hint={dragHint} insetClassName="inset-x-3 top-14 bottom-20"/>}

                    {isLoaded && (
                        <PlayerControls
                            startTime={playbackStartTime}
                            audioStartTime={audioStartTime}
                            audioDuration={audioDuration}
                            audioPlaybackRate={audioPlaybackRate}
                            audioDisabled={Boolean(audioError) || !audioUrl}
                            onPlay={playTimeline}
                            onPause={pauseTimeline}
                            onReset={resetTimeline}/>
                    )}

                    <div className="pointer-events-none absolute inset-0 z-20">
                        <LoadingPanel
                            label={loadingLabel}
                            visible={showLoadingPanel}
                            className="h-full"/>
                    </div>

                    <div className={`absolute inset-0 z-20 ${showStatusNotice ? "" : "pointer-events-none"}`}>
                        <ErrorNotice
                            visible={showStatusNotice}
                            panel
                            neutral={statusNeutral}
                            title={statusTitle}
                            description={statusDescription}
                            action={activePageStatus === "beatmap" && loadStatus === "error" && beatmapSource?.kind === "remote"
                                ? {kind: "retry", onClick: () => void loadBeatmap()}
                                : undefined}>
                            <div className="w-full rounded-lg bg-primary-b4 p-3">
                                <BeatmapInputPanel
                                    tabBeatmapId={tabBeatmapId}
                                    tabBeatmapSetId={tabBeatmapSetId}
                                    onLoadSource={loadSource}/>
                            </div>
                        </ErrorNotice>
                    </div>

                    {settingsOpen && (
                        <button
                            type="button"
                            aria-label="Close settings"
                            onClick={() => setSettingsOpen(false)}
                            className="absolute inset-0 z-30 bg-black/20 cursor-pointer"/>
                    )}
                </div>
            </div>
        </main>
    );
}

const SettingsToggleButton = ({open, onClick}: { open: boolean; onClick: () => void }) => (
    <button
        type="button"
        aria-label={open ? "Close settings" : "Open settings"}
        aria-expanded={open}
        onClick={onClick}
        className={`flex h-9 min-w-24 shrink-0 items-center justify-center gap-2 rounded-lg px-3.5 font-bold text-shadow-xs cursor-pointer active:scale-95 transition-[background-color,color,transform,scale] duration-200 motion-reduce:transition-none ${open
            ? "bg-primary-h2 hover:bg-primary-h1"
            : "bg-primary-b4 hover:bg-primary-b3"}`}>
        <IconSettings className="size-4 shrink-0"/>
        <span>Settings</span>
    </button>
);

const DropOverlay = ({hint, insetClassName}: { hint: DragHint; insetClassName: string }) => (
    <div
        className={`pointer-events-none absolute ${insetClassName} z-40 flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-primary-h2 bg-primary-b5/80 px-6 text-center backdrop-blur-[2px] shadow-xl`}>
        <IconUpload className="size-10 text-primary-l2 drop-shadow"/>
        <div className="text-2xl font-bold text-white drop-shadow">{hint.title}</div>
        <div className="max-w-md text-sm text-primary-l2 drop-shadow">{hint.subtitle}</div>
    </div>
);

const UpdateNotice = ({version}: {version: string}) => (
    <div className="absolute left-1/2 top-3 z-30 flex translate-x-[-50%] items-center gap-3 rounded-lg bg-primary-h2 px-4 py-2 text-sm shadow-xl">
        <IconDownload className="size-4 shrink-0"/>
        <span><strong>Version {version}</strong> is ready.</span>
        <button
            type="button"
            onClick={() => void reloadExtension().catch(console.error)}
            className="rounded-md bg-primary-b5 px-3 py-1 font-bold hover:bg-primary-b3 active:scale-95 transition-[background-color,color,transform,scale] duration-200 cursor-pointer">
            Update now
        </button>
    </div>
);

const useAvailableUpdate = (): string | null => {
    const [version, setVersion] = useState<string | null>(null);

    useEffect(() => {
        void getLocalStorageValue<string>(AVAILABLE_UPDATE_STORAGE_KEY)
            .then(storedVersion => {
                if (typeof storedVersion === "string") {
                    setVersion(storedVersion);
                }
            });

        return subscribeUpdateAvailable(nextVersion => {
            setVersion(nextVersion);
        });
    }, []);

    return version;
};

const getEffectiveDifficulty = (difficulty: BeatmapDifficultySection | null): EffectiveDifficulty | null => {
    if (!difficulty) {
        return null;
    }

    const clockRate = difficulty.clockRate || 1;

    return {
        approachRate: calculateRateAdjustedApproachRate(difficulty.approachRate, clockRate),
        overallDifficulty: calculateRateAdjustedOverallDifficulty(difficulty.overallDifficulty, clockRate),
    };
};

const calculateRateAdjustedApproachRate = (approachRate: number, clockRate: number): number => {
    const preempt = difficultyRange(approachRate, 1800, 1200, 450) / clockRate;

    return preempt > 1200
        ? (1800 - preempt) / 120
        : (1200 - preempt) / 150 + 5;
};

const calculateRateAdjustedOverallDifficulty = (overallDifficulty: number, clockRate: number): number => {
    const hitWindowGreat = difficultyRange(overallDifficulty, 80, 50, 20) / clockRate;

    return (80 - hitWindowGreat) / 6;
};

const difficultyRange = (difficulty: number, min: number, mid: number, max: number): number => {
    if (difficulty > 5) {
        return mid + (max - mid) * (difficulty - 5) / 5;
    }

    if (difficulty < 5) {
        return mid - (mid - min) * (5 - difficulty) / 5;
    }

    return mid;
};

export default App;
