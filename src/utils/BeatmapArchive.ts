import {openZipArchive, type ZipArchive} from "./ZipArchive.ts";

export interface BeatmapArchiveDifficulty {
    readonly path: string;
    readonly beatmapId: string | null;
    readonly title: string;
    readonly artist: string;
    readonly creator: string;
    readonly version: string;
    readonly mode: number;
    readonly text: string;
}

export interface BeatmapArchive {
    readonly archiveName: string;
    readonly difficulties: readonly BeatmapArchiveDifficulty[];
    getFileBlob(relativePath: string, mimeType?: string): Promise<Blob | null>;
}

const utf8 = new TextDecoder("utf-8");

function parseOsuHeaderMetadata(
    text: string,
    fallbackName: string,
): Omit<BeatmapArchiveDifficulty, "path" | "text"> {
    const read = (key: string): string => {
        const match = text.match(new RegExp(`^${key}:[ \\t]*(.+)$`, "m"));
        return match?.[1]?.trim() ?? "";
    };

    const rawMode = read("Mode");
    const parsedMode = rawMode ? Number(rawMode) : 0;
    const mode = Number.isInteger(parsedMode) ? parsedMode : 0;
    const rawVersion = read("Version") || fallbackName.replace(/\.osu$/i, "");
    const rawBeatmapId = read("BeatmapID");
    const beatmapId = /^[1-9]\d*$/.test(rawBeatmapId) ? rawBeatmapId : null;

    return {
        beatmapId,
        title: read("Title") || fallbackName.replace(/\.osu$/i, ""),
        artist: read("Artist"),
        creator: read("Creator"),
        version: rawVersion,
        mode,
    };
}

/**
 * Star ratings are not stored in .osu files, so approximate "harder" with the sum of the
 * difficulty settings. Good enough to list Easy → Normal → Hard → Insane in a sensible order.
 */
export function estimateDifficultyScore(text: string): number {
    const read = (key: string): number | null => {
        const raw = text.match(new RegExp(`^${key}:[ \\t]*(-?[\\d.]+)`, "m"))?.[1];
        const value = raw === undefined ? NaN : Number(raw);
        return Number.isFinite(value) ? value : null;
    };

    const overall = read("OverallDifficulty");
    const approach = read("ApproachRate") ?? overall;

    return (read("CircleSize") ?? 0) + (read("HPDrainRate") ?? 0) + (overall ?? 0) + (approach ?? 0);
}

export async function loadBeatmapArchive(
    buffer: ArrayBuffer,
    archiveName: string,
): Promise<BeatmapArchive> {
    return loadBeatmapArchiveFromZip(openZipArchive(buffer, archiveName));
}

export function zipHasBeatmaps(zip: ZipArchive): boolean {
    return [...zip.entries.values()].some(entry => entry.normalizedName.endsWith(".osu"));
}

export async function loadBeatmapArchiveFromZip(zip: ZipArchive): Promise<BeatmapArchive> {
    const archiveName = zip.archiveName;
    const osuEntries = [...zip.entries.values()].filter(entry => entry.normalizedName.endsWith(".osu"));

    if (osuEntries.length === 0) {
        throw new Error(`No .osu beatmaps found inside ${archiveName}`);
    }

    const decoded: BeatmapArchiveDifficulty[] = [];

    for (const record of osuEntries) {
        const raw = await zip.readEntryBytes(record);
        const text = utf8.decode(raw);
        const meta = parseOsuHeaderMetadata(text, record.name);
        decoded.push({
            path: record.name,
            text,
            ...meta,
        });
    }

    const standardOnly = decoded.filter(item => item.mode === 0);
    const selected = (standardOnly.length > 0 ? standardOnly : decoded)
        .map(item => ({item, score: estimateDifficultyScore(item.text)}))
        .sort((a, b) => a.score - b.score
            || a.item.version.localeCompare(b.item.version, undefined, {numeric: true}))
        .map(({item}) => item);

    const blobCache = new Map<string, Blob>();

    return {
        archiveName,
        difficulties: selected,
        async getFileBlob(relativePath: string, mimeType?: string): Promise<Blob | null> {
            const trimmed = relativePath.trim();
            if (!trimmed) {
                return null;
            }

            const cacheKey = `${trimmed.toLowerCase()}::${mimeType ?? ""}`;
            const cached = blobCache.get(cacheKey);
            if (cached) {
                return cached;
            }

            const entry = zip.findEntry(trimmed);
            if (!entry) {
                return null;
            }

            const blob = await zip.getEntryBlob(entry, mimeType);
            blobCache.set(cacheKey, blob);
            return blob;
        },
    };
}
