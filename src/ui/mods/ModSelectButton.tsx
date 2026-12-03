import React from "react";
import {useBeatmapPreview} from "../../contexts/BeatmapPreviewContext";
import ModButton from "./ModButton";
import {ModBitwise} from "osu-classes";
import ModBadgeIcon from "./ModBadgeIcon";

const ModSelectButton = () => {
    const {modCombination} = useBeatmapPreview();

    const [open, setOpen] = React.useState(false);
    const containerRef = React.useRef<HTMLDivElement | null>(null);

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

    return (
        <div ref={containerRef} className="relative">
            <button
                type="button"
                aria-expanded={open}
                onClick={() => setOpen(!open)}
                className="flex h-9 items-center justify-center gap-2 bg-primary-h2 font-bold text-shadow-xs min-w-24 px-4 rounded-lg hover:bg-primary-h1 cursor-pointer active:scale-95 transition-[background-color,color,transform,scale,width] duration-200 motion-reduce:transition-none">
                Mods
                {modCombination && modCombination?.bitwise > 0 && (
                    <div className="flex -space-x-3">
                        {
                            modCombination?.has(ModBitwise.Easy) &&
                            <ModBadgeIcon acronym="EZ" className="h-5" modBitwise={ModBitwise.Easy}/>
                        }
                        {
                            modCombination?.has(ModBitwise.HalfTime) &&
                            <ModBadgeIcon acronym="HT" className="h-5" modBitwise={ModBitwise.HalfTime}/>
                        }
                        {
                            modCombination?.has(ModBitwise.HardRock) &&
                            <ModBadgeIcon acronym="HR" className="h-5" modBitwise={ModBitwise.HardRock}/>
                        }
                        {
                            modCombination?.has(ModBitwise.DoubleTime) &&
                            <ModBadgeIcon acronym="DT" className="h-5" modBitwise={ModBitwise.DoubleTime}/>
                        }
                        {
                            modCombination?.has(ModBitwise.Hidden) &&
                            <ModBadgeIcon acronym="HD" className="h-5" modBitwise={ModBitwise.Hidden}/>
                        }
                    </div>
                )}
            </button>
            {open && (
                <div
                    className="popover-enter absolute top-11 right-0 z-20 flex w-64 flex-col items-center gap-2 rounded-lg bg-primary-b3 p-2 shadow-xl">
                    <ModButton modBitwise={ModBitwise.Easy}/>
                    <ModButton modBitwise={ModBitwise.HalfTime}/>
                    <ModButton modBitwise={ModBitwise.HardRock}/>
                    <ModButton modBitwise={ModBitwise.DoubleTime}/>
                    <ModButton modBitwise={ModBitwise.Hidden}/>
                </div>
            )}
        </div>
    );
};

export default ModSelectButton;
