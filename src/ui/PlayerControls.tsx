import React from 'react';
import {
    MdPause,
    MdPlayArrow,
    MdStop,
    MdVisibility,
    MdVisibilityOff,
} from "react-icons/md";
import {formatTime} from "../utils/TimeUtils";
import {useTime} from "../contexts/TimeContext";
import {getTrackBackground, Range} from "react-range";
import VolumeButton from "./VolumeButton";

interface PlayerControlsProps {
    startTime: number;
    audioDuration: number;
    audioPlaybackRate: number;
    audioDisabled: boolean;
    onPlay: (timestamp: number) => void;
    onPause: () => void;
    onReset: () => void;
}

const PlayerControls = ({
    startTime,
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
        ? Math.min(1, Math.max(0, startTime / totalLength))
        : 0;
    const audioEndRatio = totalLength > 0
        ? Math.min(1, Math.max(
            audioStartRatio,
            (startTime + audioDuration / audioPlaybackRate) / totalLength,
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
            className={`w-full p-2 absolute bottom-0 opacity-75 hover:opacity-100 flex flex-col gap-2 ${hidden && "translate-y-18"} transition-transform-opacity duration-200 ease-in-out`}>
            <div className="flex items-center gap-2 self-end">
                <button
                    onClick={() => setHidden(!hidden)}
                    className="flex h-9 w-24 items-center justify-center gap-2 rounded-lg bg-primary-b4 px-4 py-1.5 font-bold text-shadow-xs hover:bg-primary-h2 cursor-pointer active:scale-95 transition-colors-transform duration-200">
                    {
                        hidden ? (
                            <>
                                <MdVisibility/>
                                Show
                            </>
                        ) : (
                            <><MdVisibilityOff/>
                                Hide
                            </>
                        )
                    }
                </button>
                <VolumeButton disabled={audioDisabled}/>
            </div>
            <div className="rounded-lg overflow-hidden flex grow">
                <div className="flex gap-2 bg-primary-b4 p-4">
                    <div className="flex items-center">
                        {
                            isRunning ? (
                                <button onClick={togglePlayback}
                                        aria-label="Pause preview"
                                        className="hover:opacity-85 active:scale-95 transition-opacity-scale duration-200 cursor-pointer">
                                    <MdPause className="size-8"/></button>
                            ) : (
                                <button onClick={togglePlayback}
                                        aria-label="Play preview"
                                        className="hover:opacity-85 active:scale-95 transition-opacity-scale duration-200 cursor-pointer">
                                    <MdPlayArrow className="size-8"/></button>
                            )
                        }

                        <button onClick={onReset}
                                aria-label="Restart preview"
                                className="hover:opacity-85 active:scale-95 transition-opacity-scale duration-200 cursor-pointer">
                            <MdStop className="size-8"/></button>
                    </div>

                    <div className="flex items-center w-24 gap-2 justify-center">
                        <div className="font-bold">
                            {formatTime(Number((timestamp / 1000).toFixed()))}
                        </div>
                        <div className="text-primary-foreground">
                            {isNaN(totalLength) ? "00:00" : formatTime(Number((totalLength / 1000).toFixed()))}
                        </div>
                    </div>

                </div>


                <Range
                    min={0}
                    max={1}
                    step={0.01}
                    values={values}
                    onChange={(values) => {
                        setTimestamp(values[0] * totalLength);
                    }}
                    renderTrack={({props, children}) => (
                        <div
                            onMouseDown={props.onMouseDown}
                            onTouchStart={props.onTouchStart}
                            style={{...props.style}}
                            className="group flex items-center justify-center w-full bg-primary-b5 p-4 px-8"
                        >
                            <div
                                ref={props.ref}
                                style={{
                                    background: getTrackBackground({
                                        values,
                                        colors: ["#66ccff", "#444f53"],
                                        min: 0,
                                        max: 1,
                                    })
                                }}
                                className="relative self-center w-full h-[3px] rounded-full"
                            >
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
                            className="flex items-center justify-center rounded-full"
                        >
                            <div
                                className={`h-3 w-9 rounded-full ring-2 ring-primary-h1 bg-primary-b5 hover:bg-primary-h1 ${isDragged && "bg-primary-h1 scale-95"} transition-colors-transform duration-200 flex items-center justify-center`}>
                                <div className="size-[4px] rounded-full bg-primary-h1"/>
                            </div>
                        </div>
                    )}/>
            </div>
        </div>

    );
};

export default PlayerControls;
