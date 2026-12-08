export interface PreviewSettings {
    readonly backgroundDim: number;
    readonly backgroundBlur: number;
    readonly cursorEnabled: boolean;
    readonly cursorTrailEnabled: boolean;
    readonly showSliderTails: boolean;
    readonly showFollowPoints: boolean;
    readonly autoPlayOnOpen: boolean;
    readonly startAtPreviewPoint: boolean;
    readonly loadFullBeatmap: boolean;
}

export const DEFAULT_PREVIEW_SETTINGS: PreviewSettings = {
    backgroundDim: 25,
    backgroundBlur: 4,
    cursorEnabled: false,
    cursorTrailEnabled: true,
    showSliderTails: false,
    showFollowPoints: true,
    autoPlayOnOpen: true,
    startAtPreviewPoint: true,
    loadFullBeatmap: true,
};

const SETTINGS_STORAGE_KEY = "previewSettings";
const LEGACY_CURSOR_STORAGE_KEY = "previewCursorEnabled";

export function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
    if (typeof value !== "number" || !Number.isFinite(value)) {
        return fallback;
    }

    return Math.min(max, Math.max(min, value));
}

export function normalizePreviewSettings(raw: unknown, legacyCursorEnabled?: boolean): PreviewSettings {
    const record = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};

    return {
        backgroundDim: Math.round(clampNumber(record.backgroundDim, 0, 100, DEFAULT_PREVIEW_SETTINGS.backgroundDim)),
        backgroundBlur: Math.round(clampNumber(record.backgroundBlur, 0, 16, DEFAULT_PREVIEW_SETTINGS.backgroundBlur)),
        cursorEnabled: typeof record.cursorEnabled === "boolean"
            ? record.cursorEnabled
            : legacyCursorEnabled ?? DEFAULT_PREVIEW_SETTINGS.cursorEnabled,
        cursorTrailEnabled: typeof record.cursorTrailEnabled === "boolean"
            ? record.cursorTrailEnabled
            : DEFAULT_PREVIEW_SETTINGS.cursorTrailEnabled,
        showSliderTails: typeof record.showSliderTails === "boolean"
            ? record.showSliderTails
            : DEFAULT_PREVIEW_SETTINGS.showSliderTails,
        showFollowPoints: typeof record.showFollowPoints === "boolean"
            ? record.showFollowPoints
            : DEFAULT_PREVIEW_SETTINGS.showFollowPoints,
        autoPlayOnOpen: typeof record.autoPlayOnOpen === "boolean"
            ? record.autoPlayOnOpen
            : DEFAULT_PREVIEW_SETTINGS.autoPlayOnOpen,
        startAtPreviewPoint: typeof record.startAtPreviewPoint === "boolean"
            ? record.startAtPreviewPoint
            : DEFAULT_PREVIEW_SETTINGS.startAtPreviewPoint,
        loadFullBeatmap: typeof record.loadFullBeatmap === "boolean"
            ? record.loadFullBeatmap
            : DEFAULT_PREVIEW_SETTINGS.loadFullBeatmap,
    };
}

export function loadPreviewSettings(): PreviewSettings {
    if (typeof localStorage === "undefined") {
        return DEFAULT_PREVIEW_SETTINGS;
    }

    try {
        const legacyCursorRaw = localStorage.getItem(LEGACY_CURSOR_STORAGE_KEY);
        const legacyCursorEnabled = legacyCursorRaw === null ? undefined : legacyCursorRaw === "true";
        const stored = localStorage.getItem(SETTINGS_STORAGE_KEY);

        return normalizePreviewSettings(stored ? JSON.parse(stored) : null, legacyCursorEnabled);
    } catch {
        return DEFAULT_PREVIEW_SETTINGS;
    }
}

export function savePreviewSettings(settings: PreviewSettings): void {
    if (typeof localStorage === "undefined") {
        return;
    }

    try {
        localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch (error) {
        console.error("Failed to save preview settings", error);
    }
}
