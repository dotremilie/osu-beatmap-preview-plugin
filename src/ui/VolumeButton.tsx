import React from "react";
import {getTrackBackground, Range} from "react-range";
import {useBeatmapPreview} from "../contexts/BeatmapPreviewContext";
import {IconVolume2, IconVolumeX} from "./Icons";
import Tooltip from "./Tooltip";

interface VolumeButtonProps {
    disabled: boolean;
}

const VolumeButton = ({disabled}: VolumeButtonProps) => {
    const {volume, setVolume} = useBeatmapPreview();
    const [open, setOpen] = React.useState(false);
    const previousVolumeRef = React.useRef(0.5);
    const containerRef = React.useRef<HTMLDivElement | null>(null);

    React.useEffect(() => {
        if (volume > 0) {
            previousVolumeRef.current = volume;
        }
    }, [volume]);

    React.useEffect(() => {
        if (!open) {
            return;
        }

        const handlePointerDown = (event: PointerEvent) => {
            if (!(event.target instanceof Node) || containerRef.current?.contains(event.target)) {
                return;
            }

            setOpen(false);
        };

        document.addEventListener("pointerdown", handlePointerDown);

        return () => document.removeEventListener("pointerdown", handlePointerDown);
    }, [open]);

    const toggleMuted = () => {
        setVolume(volume === 0 ? previousVolumeRef.current : 0);
    };

    return (
        <div ref={containerRef} className="relative">
            <Tooltip content={disabled ? "Audio unavailable" : `Volume: ${Math.round(volume * 100)}%`} disabled={open}>
                <button
                    type="button"
                    aria-label="Volume controls"
                    aria-expanded={open}
                    onClick={() => setOpen(!open)}
                    disabled={disabled}
                    className="flex h-9 items-center justify-center rounded-lg bg-primary-b4 px-3 py-1.5 hover:bg-primary-h2 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer transition-[background-color,color,transform,scale] duration-200">
                    {volume === 0
                        ? <IconVolumeX className="size-4"/>
                        : <IconVolume2 className="size-4"/>}
                </button>
            </Tooltip>

            {open && (
                <div className="popover-enter absolute bottom-11 right-0 z-10 flex w-72 overflow-hidden rounded-lg bg-primary-b3 shadow-xl">
                    <div className="flex items-center justify-center bg-primary-b3 p-4">
                        <Tooltip content={volume === 0 ? "Unmute" : "Mute"}>
                            <button
                                type="button"
                                aria-label={volume === 0 ? "Unmute preview" : "Mute preview"}
                                onClick={toggleMuted}
                                className="flex size-7 items-center justify-center rounded-md cursor-pointer hover:bg-white/10 active:scale-95 transition-[background-color,transform,scale] duration-200">
                                {volume === 0
                                    ? <IconVolumeX className="size-5"/>
                                    : <IconVolume2 className="size-5"/>}
                            </button>
                        </Tooltip>
                    </div>

                    <div className="flex min-w-0 flex-1 items-center bg-primary-b5 p-4 px-8">
                        <Range
                            min={0}
                            max={1}
                            step={0.01}
                            values={[volume]}
                            onChange={values => setVolume(values[0])}
                            renderTrack={({props, children}) => (
                                <div
                                    onMouseDown={props.onMouseDown}
                                    onTouchStart={props.onTouchStart}
                                    style={{...props.style}}
                                    className="flex min-w-0 flex-1 items-center justify-center">
                                    <div
                                        ref={props.ref}
                                        style={{
                                            background: getTrackBackground({
                                                values: [volume],
                                                colors: ["#66ccff", "#444f53"],
                                                min: 0,
                                                max: 1,
                                            }),
                                        }}
                                        className="h-[3px] w-full rounded-full">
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
            )}
        </div>
    );
};

export default VolumeButton;
