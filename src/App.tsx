import React, {useEffect, useRef, useState} from "react";
import browser from "webextension-polyfill";
import type {BeatmapDifficultySection} from "osu-classes";
import {StandardModCombination} from "osu-standard-stable";
import {MdErrorOutline, MdSystemUpdateAlt} from "react-icons/md";
import {useTime} from "./contexts/TimeContext";
import PlayerControls from "./ui/PlayerControls";
import ModSelectButton from "./ui/mods/ModSelectButton";
import {useBeatmapPreview} from "./contexts/BeatmapPreviewContext";
import {getBeatmapLocationFromUrl, getBeatmapModeName} from "./utils/Beatmap";
import {
    AUDIO_SYNC_TOLERANCE_MS,
    getBeatmapPreviewAudioUrl,
    getPreviewAudioOffset,
} from "./utils/Audio";

const AVAILABLE_UPDATE_STORAGE_KEY = "availableUpdateVersion";

type EffectiveDifficulty = Pick<BeatmapDifficultySection, "approachRate" | "overallDifficulty">;
type ActivePageStatus = "checking" | "beatmap" | "unavailable";

function App() {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const audioRef = useRef<HTMLAudioElement | null>(null);
    const audioPlayPendingRef = useRef(false);
    const autoStartedBeatmapIdRef = useRef<string | null>(null);
    const [activePageStatus, setActivePageStatus] = useState<ActivePageStatus>("checking");
    const [audioReady, setAudioReady] = useState(false);
    const [audioDuration, setAudioDuration] = useState(0);
    const [audioError, setAudioError] = useState<string | null>(null);
    const availableUpdate = useAvailableUpdate();

    const {timestamp, setTimestamp, isRunning, start, stop} = useTime();
    const {
        beatmapId,
        setBeatmapId,
        setModCombination,
        previewerRef,
        initializePreviewer,
        isLoaded,
        loadStatus,
        unsupportedMode,
        previewTime,
        volume,
        setVolume,
        metadata,
        difficulty,
    } = useBeatmapPreview();
    const effectiveDifficulty = getEffectiveDifficulty(difficulty);
    const audioPlaybackRate = difficulty?.clockRate || 1;
    const audioUrl = metadata?.beatmapSetId
        ? getBeatmapPreviewAudioUrl(metadata.beatmapSetId)
        : null;

    useEffect(() => {
        if (activePageStatus !== "beatmap" || !canvasRef.current) {
            return;
        }

        initializePreviewer(canvasRef.current);
    }, [activePageStatus, initializePreviewer]);

    useEffect(() => {
        const onStartup = async () => {
            const [tab] = await browser.tabs.query({active: true, currentWindow: true});
            const location = getBeatmapLocationFromUrl(tab?.url);

            setBeatmapId(location?.beatmapId ?? null);
            setModCombination(new StandardModCombination());
            setActivePageStatus(location ? "beatmap" : "unavailable");
        };

        void onStartup().catch(console.error);
    }, [setBeatmapId, setModCombination]);

    useEffect(() => {
        if (isLoaded && beatmapId && autoStartedBeatmapIdRef.current !== beatmapId) {
            autoStartedBeatmapIdRef.current = beatmapId;
            start();
        }
    }, [beatmapId, isLoaded, start]);

    useEffect(() => {
        if (isRunning && isLoaded) {
            previewerRef.current?.render(timestamp);
        }
    }, [timestamp, isRunning, isLoaded, previewerRef]);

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
            previewTime,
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
        isRunning,
        previewTime,
        stop,
        timestamp,
    ]);

    const playTimeline = (playbackTimestamp: number) => {
        const audio = audioRef.current;
        const audioOffset = getPreviewAudioOffset(
            playbackTimestamp,
            previewTime,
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
        setTimestamp(previewTime);
        previewerRef.current?.render(previewTime);

        if (audioRef.current) {
            audioRef.current.currentTime = 0;
        }
    };

    const retryAudio = () => {
        setAudioError(null);
        setAudioReady(false);
        setAudioDuration(0);
        audioPlayPendingRef.current = false;
        audioRef.current?.load();
    };

    if (activePageStatus !== "beatmap") {
        return (
            <main className="relative flex h-64 w-[640px] items-center justify-center overflow-hidden bg-primary-b6 p-8">
                {availableUpdate && <UpdateNotice version={availableUpdate}/>}
                <StatusMessage
                    title={activePageStatus === "checking" ? "Checking this page..." : "Open an osu! beatmap"}
                    description={activePageStatus === "checking"
                        ? "The preview will be ready in a moment."
                        : "This extension is only active on osu! beatmap pages."}/>
            </main>
        );
    }

    return (
        <main className="relative w-[640px] overflow-hidden bg-black">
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
                            audio.volume = volume;
                            audio.defaultPlaybackRate = audioPlaybackRate;
                            audio.playbackRate = audioPlaybackRate;
                            setAudioDuration(Number.isFinite(audio.duration) ? audio.duration * 1000 : 0);
                        }
                    }}
                    onCanPlay={() => {
                        setAudioReady(true);
                        setAudioError(null);
                    }}
                    onError={() => {
                        setAudioReady(false);
                        setAudioDuration(0);
                        setAudioError("Audio preview unavailable");
                    }}
                    onEnded={() => {
                        audioPlayPendingRef.current = false;
                    }}/>
            )}
            {isLoaded && (
                <div className="flex items-center justify-between gap-4 bg-primary-b4 p-4">
                <div className="flex min-w-0 flex-1 flex-col">
                    <div className="flex min-w-0 max-w-full items-baseline gap-1.5 overflow-hidden">
                        <span className="min-w-0 truncate text-2xl font-bold">
                            {metadata?.title}
                        </span>
                        <span className="min-w-0 truncate text-xl">
                            {metadata?.artist}
                        </span>
                    </div>
                    <div className="flex min-w-0 items-center gap-2">
                        <div className="shrink-0 text-xl">&#10687;</div>
                        <div className="flex min-w-0 items-baseline gap-1.5 overflow-hidden">
                            <span className="min-w-0 truncate font-bold">
                                {metadata?.version}
                            </span>
                            <span className="shrink-0 font-light text-primary-l1">
                                mapped by
                            </span>
                            <span className="min-w-0 truncate">
                                {metadata?.creator}
                            </span>
                        </div>
                    </div>
                </div>
                <div className="flex w-40 shrink-0 items-center rounded-lg bg-primary-b5 px-3 py-2">
                    <div className="grid w-full grid-cols-[auto_minmax(2.25rem,1fr)_auto_minmax(2.25rem,1fr)] gap-x-2 text-sm">
                        <div>CS</div>
                        <div className="text-right font-bold">
                            {formatDifficultyValue(difficulty?.circleSize)}
                        </div>
                        <div>AR</div>
                        <div className="text-right font-bold">
                            {formatDifficultyValue(effectiveDifficulty?.approachRate)}
                        </div>
                        <div>OD</div>
                        <div className="text-right font-bold">
                            {formatDifficultyValue(effectiveDifficulty?.overallDifficulty)}
                        </div>
                        <div>HP</div>
                        <div className="text-right font-bold">
                            {formatDifficultyValue(difficulty?.drainRate)}
                        </div>
                    </div>
                </div>
                </div>
            )}
            <div className="relative h-[480px] w-[640px]">
                {isLoaded && (
                    <div className="absolute z-10 flex w-full items-end justify-end p-2">
                        <ModSelectButton/>
                    </div>
                )}

                {isLoaded && audioError && (
                    <button
                        type="button"
                        onClick={retryAudio}
                        className="absolute left-2 top-2 z-20 rounded-lg bg-red-950/85 px-3 py-1.5 text-sm text-red-100 hover:bg-red-900">
                        {audioError} · Retry
                    </button>
                )}

                <div
                    style={{backgroundImage: `url('https://assets.ppy.sh/beatmaps/${metadata?.beatmapSetId}/covers/cover@2x.jpg')`}}
                    className="h-[480px] w-[640px] bg-primary-b6 bg-cover bg-center">
                    <canvas ref={canvasRef} className="w-full h-full bg-black/25 backdrop-blur-sm"/>
                </div>

                {isLoaded ? (
                    <PlayerControls
                        startTime={previewTime}
                        audioDuration={audioDuration}
                        audioPlaybackRate={audioPlaybackRate}
                        audioDisabled={Boolean(audioError) || !audioUrl}
                        onPlay={playTimeline}
                        onPause={pauseTimeline}
                        onReset={resetTimeline}/>
                ) : (
                    <div className="absolute inset-0 flex items-center justify-center bg-primary-b6/95 p-8 backdrop-blur-sm">
                        {loadStatus === "unsupported-mode" && unsupportedMode !== null ? (
                            <StatusMessage
                                title="Game mode not supported"
                                description={`This beatmap uses ${getBeatmapModeName(unsupportedMode)}. Preview currently supports osu!standard only.`}/>
                        ) : loadStatus === "error" ? (
                            <StatusMessage
                                title="Couldn't load this beatmap"
                                description="Check the beatmap page and try opening the extension again."
                                isError/>
                        ) : (
                            <StatusMessage
                                title="Loading beatmap..."
                                description="Preparing the renderer and beatmap data."/>
                        )}
                    </div>
                )}
            </div>
        </main>
    );
}

const StatusMessage = ({title, description, isError = false}: {
    title: string;
    description: string;
    isError?: boolean;
}) => (
    <div className="flex max-w-md flex-col items-center gap-3 text-center">
        {isError && <MdErrorOutline className="size-10 text-red-300"/>}
        <h1 className="text-2xl font-bold text-primary-c1">{title}</h1>
        <p className="text-base text-primary-l2">{description}</p>
    </div>
);

const UpdateNotice = ({version}: {version: string}) => (
    <div className="absolute left-1/2 top-3 z-30 flex -translate-x-1/2 items-center gap-3 rounded-lg bg-primary-h2 px-4 py-2 text-sm shadow-xl">
        <MdSystemUpdateAlt className="size-5 shrink-0"/>
        <span><strong>Version {version}</strong> is ready.</span>
        <button
            type="button"
            onClick={() => browser.runtime.reload()}
            className="rounded-md bg-primary-b6 px-3 py-1 font-bold hover:bg-primary-b5 active:scale-95">
            Update now
        </button>
    </div>
);

const useAvailableUpdate = (): string | null => {
    const [version, setVersion] = useState<string | null>(null);

    useEffect(() => {
        void browser.storage.local.get(AVAILABLE_UPDATE_STORAGE_KEY)
            .then(result => {
                const storedVersion = result[AVAILABLE_UPDATE_STORAGE_KEY];

                if (typeof storedVersion === "string") {
                    setVersion(storedVersion);
                }
            });

        const handleUpdateAvailable = ({version: nextVersion}: {version: string}) => {
            setVersion(nextVersion);
        };

        browser.runtime.onUpdateAvailable.addListener(handleUpdateAvailable);

        return () => browser.runtime.onUpdateAvailable.removeListener(handleUpdateAvailable);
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

const formatDifficultyValue = (value?: number): string => {
    if (value === undefined) {
        return "";
    }

    return value % 1 !== 0 ? value.toFixed(1) : value.toFixed(0);
};

export default App;
