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
    hasFile(relativePath: string): boolean;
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

export function findArchiveDifficultyIndex(
    archive: BeatmapArchive,
    beatmapId?: string | null,
    version?: string | null,
): number {
    if (beatmapId) {
        const byId = archive.difficulties.findIndex(item => item.beatmapId === beatmapId);
        if (byId !== -1) {
            return byId;
        }
    }

    const normalizedVersion = version?.trim().toLowerCase();
    if (normalizedVersion) {
        const byVersion = archive.difficulties.findIndex(
            item => item.version.trim().toLowerCase() === normalizedVersion,
        );
        if (byVersion !== -1) {
            return byVersion;
        }
    }

    return -1;
}

const normalizeOsuText = (text: string): string => text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();

/**
 * Whether an archive lags behind the current .osu of one of its difficulties, i.e. the mapper
 * has updated the set since the archive was packed.
 */
export function isArchiveOutdated(
    archive: BeatmapArchive,
    current: { beatmapId: string; text: string; audioPath: string },
): boolean {
    if (current.audioPath && !archive.hasFile(current.audioPath)) {
        return true;
    }

    const packed = archive.difficulties.find(item => item.beatmapId === current.beatmapId);
    if (!packed) {
        // Very old .osu files carry no BeatmapID, so absence proves nothing for them.
        return archive.difficulties.every(item => item.beatmapId !== null);
    }

    return normalizeOsuText(packed.text) !== normalizeOsuText(current.text);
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
        hasFile: relativePath => Boolean(zip.findEntry(relativePath.trim())),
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
