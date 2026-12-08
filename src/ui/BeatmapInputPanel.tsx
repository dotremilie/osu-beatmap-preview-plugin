import React, {useRef, useState} from "react";
import {type BeatmapSource, useBeatmapPreview} from "../contexts/BeatmapPreviewContext";
import {getBeatmapSetIdFromUrl, parseBeatmapInput} from "../utils/Beatmap";
import {type ResolvedDroppedFile, resolveDroppedFile} from "../utils/FileDrop";
import {IconCheck, IconLink, IconTab, IconUpload} from "./Icons";
import Tooltip from "./Tooltip";

export function toBeatmapSource(resolved: Exclude<ResolvedDroppedFile, { kind: "skin" }>): BeatmapSource {
    if (resolved.kind === "local-osz") {
        return {
            kind: "local-osz",
            id: crypto.randomUUID(),
            archive: resolved.archive,
            difficultyIndex: 0,
        };
    }

    return {
        kind: "local-osu",
        id: crypto.randomUUID(),
        fileName: resolved.fileName,
        text: resolved.text,
    };
}

export async function readBeatmapFileSource(file: File): Promise<BeatmapSource> {
    const resolved = await resolveDroppedFile(file);

    if (resolved.kind === "skin") {
        throw new Error("That file is a skin. Import it from the Skins section in Settings.");
    }

    return toBeatmapSource(resolved);
}

interface BeatmapInputPanelProps {
    tabBeatmapId: string | null;
    tabBeatmapSetId?: string | null;
    onLoadSource: (source: BeatmapSource) => void;
    compact?: boolean;
}

const BeatmapInputPanel = ({tabBeatmapId, tabBeatmapSetId, onLoadSource, compact = false}: BeatmapInputPanelProps) => {
    const {
        beatmapSource,
        availableDifficulties,
        selectedDifficultyIndex,
        selectArchiveDifficulty,
    } = useBeatmapPreview();
    const [inputValue, setInputValue] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const fileInputRef = useRef<HTMLInputElement | null>(null);

    const isViewingTabBeatmap = tabBeatmapId !== null
        && beatmapSource?.kind === "remote"
        && beatmapSource.beatmapId === tabBeatmapId;

    const handleSubmit = (event: React.FormEvent) => {
        event.preventDefault();
        const parsed = parseBeatmapInput(inputValue);

        if (!parsed) {
            setError("Enter a valid osu! beatmap URL (including discussion links) or beatmap ID.");
            return;
        }

        setError(null);
        setInputValue("");
        onLoadSource({
            kind: "remote",
            beatmapId: parsed.beatmapId,
            beatmapSetId: getBeatmapSetIdFromUrl(inputValue),
        });
    };

    const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        event.target.value = "";

        if (!file) {
            return;
        }

        setBusy(true);
        setError(null);

        try {
            const source = await readBeatmapFileSource(file);
            onLoadSource(source);
        } catch (fileError) {
            setError(fileError instanceof Error ? fileError.message : "Could not read beatmap file.");
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="flex w-full flex-col gap-2.5 text-left">
            <form onSubmit={handleSubmit} className="flex gap-1.5">
                <div className="relative min-w-0 flex-1">
                    <IconLink className="pointer-events-none absolute left-2.5 top-1/2 size-4 translate-y-[-50%] text-primary-l2"/>
                    <input
                        type="text"
                        value={inputValue}
                        onChange={event => {
                            setInputValue(event.target.value);
                            if (error) {
                                setError(null);
                            }
                        }}
                        placeholder="osu! URL or beatmap ID"
                        aria-label="osu! beatmap URL or ID"
                        className="w-full rounded-md bg-primary-b5 py-1.5 pl-8 pr-2.5 text-sm text-white placeholder:text-primary-l2/70"/>
                </div>
                <button
                    type="submit"
                    className="shrink-0 rounded-md bg-primary-h2 px-3 py-1.5 text-sm font-bold text-white transition-[background-color,color,transform,scale] duration-200 hover:bg-primary-h1 active:scale-95 cursor-pointer">
                    Load
                </button>
            </form>

            <div className="flex items-center gap-1.5">
                <input
                    ref={fileInputRef}
                    type="file"
                    accept=".osu,.osz,.zip"
                    onChange={event => void handleFileChange(event)}
                    className="hidden"/>
                <button
                    type="button"
                    disabled={busy}
                    onClick={() => fileInputRef.current?.click()}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-md bg-primary-b3 px-3 py-1.5 text-sm font-bold text-white transition-[background-color,color,transform,scale] duration-200 hover:bg-primary-b2 active:scale-95 disabled:opacity-50 cursor-pointer">
                    <IconUpload className="size-4"/>
                    <span>{busy ? "Loading..." : "Open .osu / .osz"}</span>
                </button>

                {tabBeatmapId && !isViewingTabBeatmap && (
                    <Tooltip content="Switch back to the active browser tab's beatmap" className="shrink-0">
                        <button
                            type="button"
                            onClick={() => onLoadSource({
                                kind: "remote",
                                beatmapId: tabBeatmapId,
                                beatmapSetId: tabBeatmapSetId ?? null,
                            })}
                            className="flex items-center justify-center gap-1 rounded-md bg-primary-b3 px-2.5 py-1.5 text-sm font-bold text-white transition-[background-color,color,transform,scale] duration-200 hover:bg-primary-h2 active:scale-95 cursor-pointer">
                            <IconTab className="size-4"/>
                            <span>Tab</span>
                        </button>
                    </Tooltip>
                )}
            </div>

            {!compact && (
                <div className="text-center text-xs text-primary-l2">
                    Or drag &amp; drop an <code>.osu</code> or <code>.osz</code> file anywhere here.
                </div>
            )}

            {error && (
                <div role="alert" className="rounded-md border border-[#ed7887]/30 bg-[#ed1221]/15 px-2.5 py-1.5 text-xs text-[#ffd2d8]">
                    {error}
                </div>
            )}

            {availableDifficulties.length > 1 && (
                <div className="flex flex-col gap-1 pt-1">
                    <div className="text-xs font-bold uppercase tracking-wide text-primary-l2">
                        Difficulties ({availableDifficulties.length})
                    </div>
                    <div className="thin-scrollbar flex max-h-40 flex-col gap-1 overflow-y-auto">
                        {availableDifficulties.map((diff, index) => {
                            const selected = index === selectedDifficultyIndex;

                            return (
                                <button
                                    key={diff.path}
                                    type="button"
                                    onClick={() => selectArchiveDifficulty(index)}
                                    className={`flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-sm transition-colors cursor-pointer ${selected
                                        ? "bg-primary-h2 font-bold text-white"
                                        : "bg-primary-b5 text-white hover:bg-primary-b3"}`}>
                                    <span className="truncate">{diff.version}</span>
                                    {selected && <IconCheck className="size-4 shrink-0"/>}
                                </button>
                            );
                        })}
                    </div>
                </div>
            )}
        </div>
    );
};

export default BeatmapInputPanel;
