import {useEffect, useLayoutEffect, useRef, useState} from "react";
import {createPortal} from "react-dom";
import {useBeatmapPreview} from "../contexts/BeatmapPreviewContext";
import {IconCheck, IconChevronDown} from "./Icons";

const MENU_WIDTH = 240;
const MENU_MARGIN = 8;

/** Header difficulty picker for beatmapsets loaded from a local or cached remote .osz. */
function DifficultySelect({label}: { label: string }) {
    const {availableDifficulties, selectedDifficultyIndex, selectArchiveDifficulty} = useBeatmapPreview();
    const buttonRef = useRef<HTMLButtonElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const [open, setOpen] = useState(false);
    const [position, setPosition] = useState<{ left: number; top: number } | null>(null);

    useLayoutEffect(() => {
        if (!open) {
            setPosition(null);
            return;
        }

        const rect = buttonRef.current?.getBoundingClientRect();
        if (rect) {
            const left = Math.min(Math.max(MENU_MARGIN, rect.left), window.innerWidth - MENU_WIDTH - MENU_MARGIN);
            setPosition({left, top: rect.bottom + 4});
        }
    }, [open]);

    useEffect(() => {
        if (!open) {
            return;
        }

        const handlePointerDown = (event: PointerEvent) => {
            const target = event.target as Node;
            if (!menuRef.current?.contains(target) && !buttonRef.current?.contains(target)) {
                setOpen(false);
            }
        };
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                setOpen(false);
                buttonRef.current?.focus();
            }
        };

        document.addEventListener("pointerdown", handlePointerDown);
        window.addEventListener("keydown", handleKeyDown);
        return () => {
            document.removeEventListener("pointerdown", handlePointerDown);
            window.removeEventListener("keydown", handleKeyDown);
        };
    }, [open]);

    if (availableDifficulties.length < 2) {
        return <span className="min-w-0 truncate font-bold">{label}</span>;
    }

    const difficulties = availableDifficulties;

    return (
        <>
            <button
                ref={buttonRef}
                type="button"
                aria-haspopup="listbox"
                aria-expanded={open}
                aria-label={`Difficulty: ${label}. Change difficulty`}
                onClick={() => setOpen(prev => !prev)}
                className={`flex h-5 min-w-0 max-w-full cursor-pointer items-center gap-1 self-center rounded-md py-0 pl-2 pr-1.5 text-sm font-bold leading-none text-white transition-[background-color,scale] duration-200 active:scale-95 motion-reduce:transition-none ${open
                    ? "bg-primary-h2"
                    : "bg-primary-b3 hover:bg-primary-b2"}`}>
                <span className="min-w-0 truncate">{label}</span>
                <IconChevronDown className={`size-3.5 shrink-0 text-primary-l2 transition-transform duration-200 motion-reduce:transition-none ${open ? "rotate-180 text-white" : ""}`}/>
            </button>

            {open && createPortal(
                <div
                    ref={menuRef}
                    role="listbox"
                    aria-label="Difficulties"
                    style={{left: position?.left ?? 0, top: position?.top ?? 0, width: MENU_WIDTH}}
                    className={`popover-enter thin-scrollbar fixed z-[90] flex max-h-56 flex-col gap-1 overflow-y-auto rounded-lg bg-primary-b3 p-1.5 shadow-xl ${position ? "" : "invisible"}`}>
                    {difficulties.map((difficulty, index) => {
                        const selected = index === selectedDifficultyIndex;

                        return (
                            <button
                                key={difficulty.path}
                                type="button"
                                role="option"
                                aria-selected={selected}
                                onClick={() => {
                                    selectArchiveDifficulty(index);
                                    setOpen(false);
                                }}
                                className={`flex cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-sm transition-colors ${selected
                                    ? "bg-primary-h2 font-bold text-white"
                                    : "bg-primary-b5 text-white hover:bg-primary-b2"}`}>
                                <span className="truncate">{difficulty.version}</span>
                                {selected && <IconCheck className="size-4 shrink-0"/>}
                            </button>
                        );
                    })}
                </div>,
                document.body,
            )}
        </>
    );
}

export default DifficultySelect;
