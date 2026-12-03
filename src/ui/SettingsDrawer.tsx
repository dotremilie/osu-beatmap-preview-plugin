import React, {useRef, useState} from "react";
import {getTrackBackground, Range} from "react-range";
import {type BeatmapSource, useBeatmapPreview} from "../contexts/BeatmapPreviewContext";
import BeatconnectSettings from "./BeatconnectSettings";
import BeatmapInputPanel from "./BeatmapInputPanel";
import {IconCheck, IconClose, IconSettings, IconTrash, IconUpload} from "./Icons";
import Tooltip from "./Tooltip";

interface SettingsDrawerProps {
    open: boolean;
    onClose: () => void;
    tabBeatmapId: string | null;
    tabBeatmapSetId?: string | null;
    onLoadSource: (source: BeatmapSource) => void;
}

const formatCacheBytes = (bytes: number): string => {
    if (bytes < 1024 * 1024) {
        return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const SettingsDrawer = ({open, onClose, tabBeatmapId, tabBeatmapSetId, onLoadSource}: SettingsDrawerProps) => {
    const {
        settings,
        updateSettings,
        skins,
        activeSkinId,
        setActiveSkinId,
        importSkinFile,
        deleteSkin,
        skinLoading,
        skinIssue,
        beatmapCacheStats,
        clearBeatmapCache,
        beatconnectAccess,
        enableFullBeatmaps,
    } = useBeatmapPreview();

    const [importingSkin, setImportingSkin] = useState(false);
    const [clearingCache, setClearingCache] = useState(false);
    const [skinError, setSkinError] = useState<string | null>(null);
    const skinFileInputRef = useRef<HTMLInputElement | null>(null);

    const handleImportSkin = async (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        event.target.value = "";

        if (!file) {
            return;
        }

        setImportingSkin(true);
        setSkinError(null);

        try {
            await importSkinFile(file);
        } catch (error) {
            setSkinError(error instanceof Error ? error.message : "Could not import .osk skin.");
        } finally {
            setImportingSkin(false);
        }
    };

    const handleDeleteSkin = async (id: string) => {
        setSkinError(null);

        try {
            await deleteSkin(id);
        } catch (error) {
            setSkinError(error instanceof Error ? error.message : "Could not delete skin.");
        }
    };

    const handleClearBeatmapCache = async () => {
        setClearingCache(true);
        try {
            await clearBeatmapCache();
        } finally {
            setClearingCache(false);
        }
    };

    return (
        <aside
            aria-label="Preview settings"
            aria-hidden={!open}
            inert={!open}
            className={`absolute inset-y-0 left-0 z-20 flex h-full w-[264px] flex-col overflow-hidden rounded-lg bg-primary-b5 transition-transform duration-250 ease-out motion-reduce:transition-none ${open
                ? "translate-x-0"
                : "translate-x-[-272px]"}`}>
            <div className="flex shrink-0 items-center justify-between bg-primary-b4 px-3 py-2.5">
                <div className="flex items-center gap-2 font-bold text-white">
                    <IconSettings className="size-4 text-primary-l2"/>
                    <span>Settings</span>
                </div>
                <Tooltip content="Close settings" className="shrink-0">
                    <button
                        type="button"
                        aria-label="Close settings"
                        onClick={onClose}
                        className="flex size-7 items-center justify-center rounded-md text-primary-l2 transition-[background-color,color,transform,scale] duration-200 hover:bg-primary-b3 hover:text-white active:scale-95 cursor-pointer">
                        <IconClose className="size-4"/>
                    </button>
                </Tooltip>
            </div>

            <div className="thin-scrollbar flex flex-1 flex-col gap-3 overflow-y-auto p-2.5">
                <SettingsSection title="Beatmap">
                    <BeatmapInputPanel
                        tabBeatmapId={tabBeatmapId}
                        tabBeatmapSetId={tabBeatmapSetId}
                        onLoadSource={source => {
                            onLoadSource(source);
                            onClose();
                        }}
                        compact/>
                </SettingsSection>

                <SettingsSection title={skinLoading || importingSkin ? "Skins · Loading..." : "Skins"}>
                    <div className="flex flex-col gap-1">
                        <button
                            type="button"
                            onClick={() => setActiveSkinId(null)}
                            className={`flex h-9 w-full items-center justify-between gap-2 rounded-md px-3 text-left transition-colors cursor-pointer ${activeSkinId === null
                                ? "bg-primary-h2 text-white"
                                : "bg-primary-b5 text-white hover:bg-primary-b3"}`}>
                            <span className="min-w-0 flex-1 truncate font-bold">Argon</span>
                            {activeSkinId === null && <IconCheck className="size-4 shrink-0"/>}
                        </button>

                        {skins.map(skin => {
                            const isActive = skin.id === activeSkinId;

                            return (
                                <div key={skin.id} className="flex items-center gap-1">
                                    <button
                                        type="button"
                                        onClick={() => setActiveSkinId(skin.id)}
                                        className={`flex h-9 min-w-0 flex-1 items-center justify-between gap-2 rounded-md px-3 text-left transition-colors cursor-pointer ${isActive
                                            ? "bg-primary-h2 text-white hover:bg-primary-h1"
                                            : "bg-primary-b5 text-white hover:bg-primary-b3"}`}>
                                        <span className="min-w-0 flex-1 truncate font-bold">{skin.name}</span>
                                        {isActive && <IconCheck className="size-4 shrink-0"/>}
                                    </button>

                                    <Tooltip content={`Delete ${skin.name}`} className="shrink-0">
                                        <button
                                            type="button"
                                            aria-label={`Delete ${skin.name}`}
                                            onClick={() => void handleDeleteSkin(skin.id)}
                                            className="flex size-9 shrink-0 items-center justify-center rounded-md bg-[#ed1221]/25 text-[#ed7887] transition-[background-color,color,transform,scale] duration-200 hover:bg-[#ed1221]/45 hover:text-white active:scale-95 cursor-pointer">
                                            <IconTrash className="size-4"/>
                                        </button>
                                    </Tooltip>
                                </div>
                            );
                        })}
                    </div>

                    {(skinError ?? skinIssue) && (
                        <div role="alert" className="rounded-md border border-[#ed7887]/30 bg-[#ed1221]/15 px-2.5 py-1.5 text-xs text-[#ffd2d8]">
                            {skinError ?? skinIssue}
                        </div>
                    )}

                    <input
                        ref={skinFileInputRef}
                        type="file"
                        accept=".osk,.zip"
                        onChange={event => void handleImportSkin(event)}
                        className="hidden"/>
                    <button
                        type="button"
                        disabled={importingSkin}
                        onClick={() => skinFileInputRef.current?.click()}
                        className="flex w-full items-center justify-center gap-1.5 rounded-md bg-primary-b3 px-3 py-1.5 text-sm font-bold text-white transition-[background-color,color,transform,scale] duration-200 hover:bg-primary-b2 active:scale-95 disabled:opacity-50 cursor-pointer">
                        <IconUpload className="size-4"/>
                        <span>{importingSkin ? "Importing..." : "Import .osk"}</span>
                    </button>
                </SettingsSection>

                <SettingsSection title="Background">
                    <SettingSlider
                        label="Dim"
                        value={settings.backgroundDim}
                        min={0}
                        max={100}
                        step={5}
                        displayValue={`${settings.backgroundDim}%`}
                        onChange={backgroundDim => updateSettings({backgroundDim})}/>
                    <SettingSlider
                        label="Blur"
                        value={settings.backgroundBlur}
                        min={0}
                        max={16}
                        step={1}
                        displayValue={`${settings.backgroundBlur}px`}
                        onChange={backgroundBlur => updateSettings({backgroundBlur})}/>
                </SettingsSection>

                <SettingsSection title="Playfield">
                    <SettingSwitch
                        label="Autoplay cursor"
                        checked={settings.cursorEnabled}
                        onChange={cursorEnabled => updateSettings({cursorEnabled})}/>
                    <SettingSwitch
                        label="Cursor trail"
                        checked={settings.cursorTrailEnabled}
                        disabled={!settings.cursorEnabled}
                        onChange={cursorTrailEnabled => updateSettings({cursorTrailEnabled})}/>
                    <SettingSwitch
                        label="Slider tails"
                        checked={settings.showSliderTails}
                        onChange={showSliderTails => updateSettings({showSliderTails})}/>
                    <SettingSwitch
                        label="Follow points"
                        checked={settings.showFollowPoints}
                        onChange={showFollowPoints => updateSettings({showFollowPoints})}/>
                </SettingsSection>

                <SettingsSection title="Playback">
                    <SettingSwitch
                        label="Auto-play on open"
                        checked={settings.autoPlayOnOpen}
                        onChange={autoPlayOnOpen => updateSettings({autoPlayOnOpen})}/>
                    <SettingSwitch
                        label="Start at preview point"
                        checked={settings.startAtPreviewPoint}
                        onChange={startAtPreviewPoint => updateSettings({startAtPreviewPoint})}/>
                </SettingsSection>

                <SettingsSection title="Full audio">
                    <SettingSwitch
                        label="Load full audio (.osz)"
                        checked={settings.loadFullBeatmap && beatconnectAccess !== false}
                        onChange={enabled => enabled
                            ? enableFullBeatmaps()
                            : updateSettings({loadFullBeatmap: false})}/>
                    <BeatconnectSettings/>
                    {beatmapCacheStats.count > 0 && (
                        <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-2 text-xs text-primary-l2">
                            <span className="truncate tabular-nums">
                                {beatmapCacheStats.count} cached · {formatCacheBytes(beatmapCacheStats.totalBytes)}
                            </span>
                            <button
                                type="button"
                                disabled={clearingCache}
                                onClick={() => void handleClearBeatmapCache()}
                                className="shrink-0 rounded-md bg-primary-b3 px-2 py-1 font-bold text-white transition-[background-color,transform,scale] duration-200 hover:bg-primary-b2 active:scale-95 disabled:opacity-50 cursor-pointer">
                                {clearingCache ? "Clearing..." : "Clear"}
                            </button>
                        </div>
                    )}
                </SettingsSection>
            </div>
        </aside>
    );
};

const SettingsSection = ({title, children}: { title: string; children: React.ReactNode }) => (
    <section className="flex flex-col gap-2 rounded-lg bg-primary-b4 p-2.5">
        <h2 className="text-xs font-bold uppercase tracking-wide text-primary-l2">{title}</h2>
        {children}
    </section>
);

const SettingSwitch = ({label, checked, disabled = false, onChange}: {
    label: string;
    checked: boolean;
    disabled?: boolean;
    onChange: (checked: boolean) => void;
}) => (
    <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className="flex w-full items-center justify-between gap-2 rounded-md py-0.5 text-left text-sm transition-opacity disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer">
        <span className="font-medium text-white">{label}</span>
        <span
            aria-hidden="true"
            className={`relative flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 motion-reduce:transition-none ${checked
                ? "bg-primary-h2"
                : "bg-primary-b5"}`}>
            <span
                className={`size-4 rounded-full bg-white shadow transition-transform duration-200 motion-reduce:transition-none ${checked
                    ? "translate-x-4"
                    : "translate-x-0"}`}/>
        </span>
    </button>
);

const SettingSlider = ({label, value, min, max, step, displayValue, onChange}: {
    label: string;
    value: number;
    min: number;
    max: number;
    step: number;
    displayValue: string;
    onChange: (value: number) => void;
}) => (
    <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between text-xs">
            <span className="text-white">{label}</span>
            <span className="font-bold tabular-nums text-primary-l2">{displayValue}</span>
        </div>
        <Range
            min={min}
            max={max}
            step={step}
            values={[value]}
            onChange={values => onChange(values[0])}
            renderTrack={({props, children}) => (
                <div
                    onMouseDown={props.onMouseDown}
                    onTouchStart={props.onTouchStart}
                    style={{...props.style}}
                    className="flex h-5 w-full items-center px-1.5">
                    <div
                        ref={props.ref}
                        style={{
                            background: getTrackBackground({
                                values: [value],
                                colors: ["#66ccff", "#444f53"],
                                min,
                                max,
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
                    className="flex items-center justify-center rounded-full focus:outline-none">
                    <div
                        className={`size-3.5 rounded-full bg-primary-b5 ring-2 ring-primary-h1 transition-transform duration-150 hover:bg-primary-h1 ${isDragged ? "scale-110 bg-primary-h1" : ""}`}/>
                </div>
            )}/>
    </div>
);

export default SettingsDrawer;
