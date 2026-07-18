const HASH_BEATMAP_REGEX = /#(osu|taiko|fruits|catch|mania)\/(\d+)/i;
const DIRECT_BEATMAP_REGEX = /^\/(?:b|beatmaps)\/(\d+)/i;
const OSU_HOSTS = new Set(["osu.ppy.sh", "new.ppy.sh"]);

export interface BeatmapLocation {
    beatmapId: string;
    mode: number | null;
}

const HASH_MODE_NUMBERS: Record<string, number> = {
    osu: 0,
    taiko: 1,
    fruits: 2,
    catch: 2,
    mania: 3,
};

const MODE_NAMES: Record<number, string> = {
    0: "osu!standard",
    1: "osu!taiko",
    2: "osu!catch",
    3: "osu!mania",
};

export const getBeatmapLocationFromUrl = (value?: string): BeatmapLocation | null => {
    if (!value) {
        return null;
    }

    try {
        const url = new URL(value);

        if (!OSU_HOSTS.has(url.hostname)) {
            return null;
        }

        const hashMatch = url.hash.match(HASH_BEATMAP_REGEX);

        if (hashMatch) {
            return {
                beatmapId: hashMatch[2],
                mode: HASH_MODE_NUMBERS[hashMatch[1].toLowerCase()] ?? null,
            };
        }

        const directMatch = url.pathname.match(DIRECT_BEATMAP_REGEX);

        return directMatch
            ? {beatmapId: directMatch[1], mode: null}
            : null;
    } catch {
        return null;
    }
};

export const isBeatmapPageUrl = (value?: string): boolean => getBeatmapLocationFromUrl(value) !== null;

export const getBeatmapModeFromText = (osuText: string): number => {
    const mode = osuText.match(/^Mode\s*:\s*(\d+)\s*$/im)?.[1];

    return mode === undefined ? 0 : Number(mode);
};

export const getBeatmapModeName = (mode: number): string => MODE_NAMES[mode] ?? `mode ${mode}`;

export const getBeatmapPreviewStartTime = (
    previewTime: number,
    totalLength: number,
    clockRate = 1,
): number => {
    if (!Number.isFinite(previewTime) || previewTime <= 0) {
        return 0;
    }

    const normalizedClockRate = Number.isFinite(clockRate) && clockRate > 0 ? clockRate : 1;

    return Math.min(previewTime / normalizedClockRate, totalLength);
};
