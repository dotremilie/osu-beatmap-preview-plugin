import React from "react";
import {formatTime} from "../utils/TimeUtils";
import {useTime} from "../contexts/TimeContext";
import {getTrackBackground, Range} from "react-range";
import VolumeButton from "./VolumeButton";
import {IconEye, IconEyeOff, IconPause, IconPlay, IconStop} from "./Icons";
import Tooltip from "./Tooltip";

interface PlayerControlsProps {
    startTime: number;
    audioStartTime: number;
    audioDuration: number;
    audioPlaybackRate: number;
    audioDisabled: boolean;
    onPlay: (timestamp: number) => void;
    onPause: () => void;
    onReset: () => void;
}

const PlayerControls = ({
    startTime,
    audioStartTime,
    audioDuration,
    audioPlaybackRate,
    audioDisabled,
    onPlay,
    onPause,
    onReset,
}: PlayerControlsProps) => {
    const [hidden, setHidden] = React.useState(false);

    const {timestamp, setTimestamp, totalLength, isRunning} = useTime();

    const values = [isNaN(timestamp / totalLength) ? 0 : timestamp / totalLength];
    const audioStartRatio = totalLength > 0
        ? Math.min(1, Math.max(0, audioStartTime / totalLength))
        : 0;
    const audioEndRatio = totalLength > 0
        ? Math.min(1, Math.max(
            audioStartRatio,
            (audioStartTime + audioDuration / audioPlaybackRate) / totalLength,
        ))
        : 0;

    const togglePlayback = () => {
        if (isRunning) {
            onPause();
            return;
        }

        let playbackTimestamp = timestamp;

        if (totalLength > 0 && timestamp >= totalLength - 1) {
            playbackTimestamp = startTime;
            setTimestamp(startTime);
        }

        onPlay(playbackTimestamp);
    };

    return (
        <div
            className={`w-full p-2 absolute bottom-0 opacity-80 hover:opacity-100 flex flex-col gap-2 ${hidden ? "translate-y-18" : ""} transition-[transform,translate,opacity] duration-200 ease-in-out motion-reduce:transition-none`}>
            <div className="flex items-center gap-2 self-end">
                <button
                    onClick={() => setHidden(!hidden)}
                    className="flex h-9 w-24 items-center justify-center gap-2 rounded-lg bg-primary-b4 px-4 py-1.5 font-bold text-shadow-xs hover:bg-primary-h2 cursor-pointer active:scale-95 transition-[background-color,color,transform,scale] duration-200 motion-reduce:transition-none">
                    {
                        hidden ? (
                            <>
                                <IconEye className="size-4"/>
                                Show
                            </>
                        ) : (
                            <>
                                <IconEyeOff className="size-4"/>
                                Hide
                            </>
                        )
                    }
                </button>
                <VolumeButton disabled={audioDisabled}/>
            </div>
            <div className="flex grow overflow-hidden rounded-lg">
                <div className="flex gap-2 bg-primary-b4 p-4">
                    <div className="flex items-center gap-1">
                        {
                            isRunning ? (
                                <Tooltip content="Pause" className="shrink-0">
                                    <button
                                        type="button"
                                        onClick={togglePlayback}
                                        aria-label="Pause preview"
                                        className="flex size-8 items-center justify-center rounded-md hover:bg-white/10 active:scale-95 transition-[background-color,transform,scale] duration-200 cursor-pointer">
                                        <IconPause className="size-6"/>
                                    </button>
                                </Tooltip>
                            ) : (
                                <Tooltip content="Play" className="shrink-0">
                                    <button
                                        type="button"
                                        onClick={togglePlayback}
                                        aria-label="Play preview"
                                        className="flex size-8 items-center justify-center rounded-md hover:bg-white/10 active:scale-95 transition-[background-color,transform,scale] duration-200 cursor-pointer">
                                        <IconPlay className="size-6"/>
                                    </button>
                                </Tooltip>
                            )
                        }

                        <Tooltip content="Restart" className="shrink-0">
                            <button
                                type="button"
                                onClick={onReset}
                                aria-label="Restart preview"
                                className="flex size-8 items-center justify-center rounded-md hover:bg-white/10 active:scale-95 transition-[background-color,transform,scale] duration-200 cursor-pointer">
                                <IconStop className="size-6"/>
                            </button>
                        </Tooltip>
                    </div>

                    <div className="flex w-24 items-center justify-center gap-2 tabular-nums">
                        <div className="font-bold">
                            {formatTime(Number((timestamp / 1000).toFixed()))}
                        </div>
                        <div className="text-primary-l2">
                            {isNaN(totalLength) ? "00:00" : formatTime(Number((totalLength / 1000).toFixed()))}
                        </div>
                    </div>
                </div>

                <Range
                    min={0}
                    max={1}
                    step={0.01}
                    values={values}
                    onChange={nextValues => {
                        setTimestamp(nextValues[0] * totalLength);
                    }}
                    renderTrack={({props, children}) => (
                        <div
                            onMouseDown={props.onMouseDown}
                            onTouchStart={props.onTouchStart}
                            style={{...props.style}}
                            className="group flex w-full items-center justify-center bg-primary-b5 p-4 px-8">
                            <div
                                ref={props.ref}
                                style={{
                                    background: getTrackBackground({
                                        values,
                                        colors: ["#66ccff", "#444f53"],
                                        min: 0,
                                        max: 1,
                                    }),
                                }}
                                className="relative h-[3px] w-full self-center rounded-full">
                                {audioEndRatio > audioStartRatio && (
                                    <span
                                        aria-hidden="true"
                                        className="pointer-events-none absolute -top-1 h-3 rounded-sm bg-primary-p/30"
                                        style={{
                                            left: `${audioStartRatio * 100}%`,
                                            width: `${(audioEndRatio - audioStartRatio) * 100}%`,
                                        }}/>
                                )}
                                {children}
                            </div>
                        </div>
                    )}
                    renderThumb={({props, isDragged}) => (
                        <div
                            {...props}
                            key={props.key}
                            style={{...props.style}}
                            className="flex items-center justify-center rounded-full">
                            <div
                                className={`flex h-3 w-9 items-center justify-center rounded-full bg-primary-b5 ring-2 ring-primary-h1 hover:bg-primary-h1 ${isDragged ? "scale-95 bg-primary-h1" : ""} transition-[background-color,transform,scale] duration-200`}>
                                <div className="size-[4px] rounded-full bg-primary-h1"/>
                            </div>
                        </div>
                    )}/>
            </div>
        </div>
    );
};

export default PlayerControls;
