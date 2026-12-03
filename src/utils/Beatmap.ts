const HASH_BEATMAP_REGEX = /#(osu|taiko|fruits|catch|mania)\/(\d+)/i;
const DIRECT_BEATMAP_REGEX = /^\/(?:b|beatmaps)\/(\d+)/i;
const BEATMAPSET_PATH_REGEX = /^\/beatmapsets\/(\d+)(?:\/|$)/i;
const DISCUSSION_BEATMAP_REGEX = /^\/beatmapsets\/\d+\/discussion\/(\d+)(?:\/|$)/i;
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

        if (directMatch) {
            return {beatmapId: directMatch[1], mode: null};
        }

        const discussionMatch = url.pathname.match(DISCUSSION_BEATMAP_REGEX);

        return discussionMatch
            ? {beatmapId: discussionMatch[1], mode: null}
            : null;
    } catch {
        return null;
    }
};

export const isBeatmapPageUrl = (value?: string): boolean => getBeatmapLocationFromUrl(value) !== null;

export const getBeatmapSetIdFromUrl = (value?: string): string | null => {
    if (!value) {
        return null;
    }

    try {
        const trimmed = value.trim();
        if (!trimmed) {
            return null;
        }

        const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
        const url = new URL(withProtocol);

        if (!OSU_HOSTS.has(url.hostname)) {
            return null;
        }

        const match = url.pathname.match(BEATMAPSET_PATH_REGEX);
        return match && /^[1-9]\d*$/.test(match[1]) ? match[1] : null;
    } catch {
        return null;
    }
};

export const parseBeatmapInput = (value: string): BeatmapLocation | null => {
    const trimmed = value.trim();
    if (!trimmed) {
        return null;
    }

    if (/^\d+$/.test(trimmed)) {
        return {beatmapId: trimmed, mode: null};
    }

    const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    return getBeatmapLocationFromUrl(withProtocol);
};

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

export interface BeatmapDetails {
    readonly beatmapSetId: string | null;
    readonly title: string;
    readonly artist: string;
    readonly version: string;
    readonly creator: string;
    readonly circleSize: number | null;
    readonly approachRate: number | null;
    readonly overallDifficulty: number | null;
    readonly drainRate: number | null;
}

export const getBeatmapDetailsFromText = (text: string): BeatmapDetails => {
    const metadata = new Map<string, string>();
    const difficulty = new Map<string, string>();
    let section = "";

    for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim();

        if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
            section = trimmed.slice(1, -1);
            continue;
        }

        const fields = section === "Metadata" ? metadata : section === "Difficulty" ? difficulty : null;
        const separator = line.indexOf(":");

        if (fields && separator !== -1) {
            fields.set(line.slice(0, separator).trim(), line.slice(separator + 1).trim());
        }
    }

    const readNumber = (key: string): number | null => {
        const value = difficulty.get(key);
        if (!value) {
            return null;
        }
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : null;
    };

    const beatmapSetId = metadata.get("BeatmapSetID");
    const overallDifficulty = readNumber("OverallDifficulty");

    return {
        beatmapSetId: beatmapSetId && /^[1-9]\d*$/.test(beatmapSetId) ? beatmapSetId : null,
        title: metadata.get("Title") ?? "",
        artist: metadata.get("Artist") ?? "",
        version: metadata.get("Version") ?? "",
        creator: metadata.get("Creator") ?? "",
        circleSize: readNumber("CircleSize"),
        approachRate: readNumber("ApproachRate") ?? overallDifficulty,
        overallDifficulty,
        drainRate: readNumber("HPDrainRate"),
    };
};
