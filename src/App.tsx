import React, {useEffect, useRef} from "react";
import browser from "webextension-polyfill";
import type {BeatmapDifficultySection} from "osu-classes";
import {StandardModCombination} from "osu-standard-stable";
import {useTime} from "./contexts/TimeContext";
import PlayerControls from "./ui/PlayerControls";
import ModSelectButton from "./ui/mods/ModSelectButton";
import {useBeatmapPreview} from "./contexts/BeatmapPreviewContext";

const HASH_BEATMAP_ID_REGEX = /#(?:osu|taiko|fruits|mania)\/(\d+)/i;
const DIRECT_BEATMAP_ID_REGEX = /^\/(?:b|beatmaps)\/(\d+)/i;
const OSU_HOSTS = new Set(["osu.ppy.sh", "new.ppy.sh"]);

type EffectiveDifficulty = Pick<BeatmapDifficultySection, "approachRate" | "overallDifficulty">;

function App() {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);

    const {timestamp, isRunning, start} = useTime();
    const {
        setBeatmapId,
        setModCombination,
        previewerRef,
        initializePreviewer,
        isLoaded,
        metadata,
        difficulty,
    } = useBeatmapPreview();
    const effectiveDifficulty = getEffectiveDifficulty(difficulty);

    useEffect(() => {
        if (!canvasRef.current) {
            return;
        }

        initializePreviewer(canvasRef.current);
    }, [initializePreviewer]);

    useEffect(() => {
        const onStartup = async () => {
            const [tab] = await browser.tabs.query({active: true, currentWindow: true});
            setBeatmapId(getBeatmapIdFromUrl(tab?.url));
            setModCombination(new StandardModCombination());
        };

        void onStartup().catch(console.error);
    }, [setBeatmapId, setModCombination]);

    useEffect(() => {
        if (isLoaded && !isRunning) {
            start();
        }
    }, [isLoaded, isRunning, start]);

    useEffect(() => {
        if (isRunning && isLoaded) {
            previewerRef.current?.render(timestamp);
        }
    }, [timestamp, isRunning, isLoaded, previewerRef]);

    return (
        <>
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
            <div className="relative">
                <div className="absolute flex z-10 p-2 w-full items-end justify-end">
                    <ModSelectButton/>
                </div>

                <div
                    style={{backgroundImage: `url('https://assets.ppy.sh/beatmaps/${metadata?.beatmapSetId}/covers/cover@2x.jpg')`}}
                    className="bg-cover bg-center w-[640px] h-[480px] bg-primary-b6">
                    <canvas ref={canvasRef} className="w-full h-full bg-black/25 backdrop-blur-sm"/>
                </div>

                <PlayerControls/>
            </div>
        </>
    );
}

const getBeatmapIdFromUrl = (value?: string): string | null => {
    if (!value) {
        return null;
    }

    try {
        const url = new URL(value);

        if (!OSU_HOSTS.has(url.hostname)) {
            return null;
        }

        return url.hash.match(HASH_BEATMAP_ID_REGEX)?.[1]
            ?? url.pathname.match(DIRECT_BEATMAP_ID_REGEX)?.[1]
            ?? null;
    } catch {
        return null;
    }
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
