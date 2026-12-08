export interface ZipEntryRecord {
    readonly name: string;
    readonly normalizedName: string;
    readonly compressionMethod: number;
    readonly compressedSize: number;
    readonly uncompressedSize: number;
    readonly localHeaderOffset: number;
}

export interface ZipArchive {
    readonly archiveName: string;
    readonly entries: ReadonlyMap<string, ZipEntryRecord>;
    readEntryBytes(entry: ZipEntryRecord): Promise<Uint8Array>;
    findEntry(relativePath: string, rootPrefix?: string): ZipEntryRecord | null;
    getEntryBlob(entry: ZipEntryRecord, mimeType?: string): Promise<Blob>;
}

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_DIR_SIGNATURE = 0x02014b50;
const LOCAL_FILE_SIGNATURE = 0x04034b50;
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;
const MAX_DECOMPRESSED_ENTRY_BYTES = 96 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES = 20_000;
const MAX_ARCHIVE_EXTRACTED_BYTES = 256 * 1024 * 1024;
export const MAX_INPUT_FILE_BYTES = 384 * 1024 * 1024;
const ZIP64_SIZE_SENTINEL = 0xffffffff;

const utf8 = new TextDecoder("utf-8");

export function assertInputFileSize(file: { readonly name: string; readonly size: number }): void {
    if (file.size > MAX_INPUT_FILE_BYTES) {
        throw new Error(
            `"${file.name}" is too large (${Math.round(file.size / 1024 / 1024)} MiB). `
            + `Files up to ${Math.round(MAX_INPUT_FILE_BYTES / 1024 / 1024)} MiB are supported.`,
        );
    }
}

export function normalizeZipPath(path: string): string {
    return path.trim().replace(/\\/g, "/").replace(/^(\.\/|\/)+/, "").toLowerCase();
}

function isIgnoredMetadataPath(normalizedPath: string): boolean {
    if (!normalizedPath || normalizedPath.endsWith("/")) {
        return true;
    }

    if (normalizedPath.startsWith("__macosx/") || normalizedPath.includes("/__macosx/")) {
        return true;
    }

    const baseName = normalizedPath.slice(normalizedPath.lastIndexOf("/") + 1);
    return baseName.startsWith("._");
}

export function guessMimeType(path: string): string {
    const ext = path.split(".").pop()?.toLowerCase() ?? "";

    switch (ext) {
        case "mp3":
            return "audio/mpeg";
        case "ogg":
            return "audio/ogg";
        case "wav":
            return "audio/wav";
        case "m4a":
            return "audio/mp4";
        case "png":
            return "image/png";
        case "webp":
            return "image/webp";
        case "jpg":
        case "jpeg":
            return "image/jpeg";
        case "svg":
            return "image/svg+xml";
        default:
            return "application/octet-stream";
    }
}

function findEndOfCentralDirectory(view: DataView): number {
    const minOffset = Math.max(0, view.byteLength - 65557);

    for (let offset = view.byteLength - 22; offset >= minOffset; offset--) {
        if (view.getUint32(offset, true) !== EOCD_SIGNATURE) {
            continue;
        }

        const commentLength = view.getUint16(offset + 20, true);
        if (offset + 22 + commentLength <= view.byteLength) {
            return offset;
        }
    }

    return -1;
}

function parseZipDirectory(bytes: Uint8Array, archiveName: string): Map<string, ZipEntryRecord> {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const eocdOffset = findEndOfCentralDirectory(view);

    if (eocdOffset < 0) {
        throw new Error(`Not a valid ZIP archive: ${archiveName}`);
    }

    const entryCount = view.getUint16(eocdOffset + 10, true);
    const centralDirOffset = view.getUint32(eocdOffset + 16, true);
    const hasZip64Locator = eocdOffset >= 20
        && view.getUint32(eocdOffset - 20, true) === ZIP64_LOCATOR_SIGNATURE;

    if (hasZip64Locator || centralDirOffset === ZIP64_SIZE_SENTINEL) {
        throw new Error(`ZIP64 archives are not supported: ${archiveName}`);
    }

    if (entryCount > MAX_ARCHIVE_ENTRIES) {
        throw new Error(`Archive has too many entries (${entryCount}): ${archiveName}`);
    }

    if (centralDirOffset > view.byteLength) {
        throw new Error(`Corrupted ZIP central directory: ${archiveName}`);
    }

    const entries = new Map<string, ZipEntryRecord>();
    let cursor = centralDirOffset;

    for (let i = 0; i < entryCount; i++) {
        if (cursor + 46 > view.byteLength || view.getUint32(cursor, true) !== CENTRAL_DIR_SIGNATURE) {
            throw new Error(`Corrupted ZIP central directory entry: ${archiveName}`);
        }

        const flags = view.getUint16(cursor + 8, true);
        const compressionMethod = view.getUint16(cursor + 10, true);
        const compressedSize = view.getUint32(cursor + 20, true);
        const uncompressedSize = view.getUint32(cursor + 24, true);
        const fileNameLength = view.getUint16(cursor + 28, true);
        const extraLength = view.getUint16(cursor + 30, true);
        const commentLength = view.getUint16(cursor + 32, true);
        const localHeaderOffset = view.getUint32(cursor + 42, true);

        const nameStart = cursor + 46;
        const nameEnd = nameStart + fileNameLength;
        const nextCursor = nameEnd + extraLength + commentLength;

        if (nextCursor > view.byteLength) {
            throw new Error(`Truncated ZIP central directory entry: ${archiveName}`);
        }

        const name = utf8.decode(bytes.subarray(nameStart, nameEnd));
        const normalizedName = normalizeZipPath(name);

        if (!isIgnoredMetadataPath(normalizedName)) {
            if ((flags & 0x1) !== 0) {
                throw new Error(`Encrypted archive entries are not supported: ${name}`);
            }

            if (
                compressedSize === ZIP64_SIZE_SENTINEL
                || uncompressedSize === ZIP64_SIZE_SENTINEL
                || localHeaderOffset === ZIP64_SIZE_SENTINEL
            ) {
                throw new Error(`ZIP64 entry is not supported: ${name}`);
            }

            if (!entries.has(normalizedName)) {
                entries.set(normalizedName, {
                    name,
                    normalizedName,
                    compressionMethod,
                    compressedSize,
                    uncompressedSize,
                    localHeaderOffset,
                });
            }
        }

        cursor = nextCursor;
    }

    return entries;
}

class EntryLimitError extends Error {}

async function inflateRaw(compressed: Uint8Array, entryName: string, maxBytes: number): Promise<Uint8Array> {
    if (typeof DecompressionStream === "undefined") {
        throw new Error("This browser does not support DecompressionStream for compressed archives");
    }

    const stream = new Blob([compressed as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    const reader = stream.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    try {
        while (true) {
            const {done, value} = await reader.read();
            if (done) {
                break;
            }

            totalBytes += value.byteLength;
            if (totalBytes > maxBytes) {
                await reader.cancel();
                throw new EntryLimitError(entryName);
            }

            chunks.push(value);
        }
    } finally {
        reader.releaseLock();
    }

    const result = new Uint8Array(totalBytes);
    let offset = 0;

    for (const chunk of chunks) {
        result.set(chunk, offset);
        offset += chunk.byteLength;
    }

    return result;
}

interface ExtractionBudget {
    remaining: number;
}

async function extractEntryBytes(
    bytes: Uint8Array,
    entry: ZipEntryRecord,
    budget: ExtractionBudget,
): Promise<Uint8Array> {
    if (entry.uncompressedSize > MAX_DECOMPRESSED_ENTRY_BYTES) {
        throw new Error(
            `Archive entry exceeds size limit (${Math.round(MAX_DECOMPRESSED_ENTRY_BYTES / 1024 / 1024)} MiB): ${entry.name}`,
        );
    }

    // Reserve the declared size up front so concurrent extractions can't overshoot the budget,
    // and refuse to inflate past it so a lying header can't smuggle in extra bytes.
    const reserved = entry.uncompressedSize;

    if (reserved > budget.remaining) {
        throw new Error(
            `Archive is too large to extract (limit ${Math.round(MAX_ARCHIVE_EXTRACTED_BYTES / 1024 / 1024)} MiB total): ${entry.name}`,
        );
    }

    budget.remaining -= reserved;

    try {
        const result = await extractRawEntryBytes(bytes, entry, reserved);
        budget.remaining += reserved - result.byteLength;
        return result;
    } catch (error) {
        budget.remaining += reserved;
        throw error;
    }
}

async function extractRawEntryBytes(
    bytes: Uint8Array,
    entry: ZipEntryRecord,
    maxBytes: number,
): Promise<Uint8Array> {
    const limitError = () => new Error(`Archive entry is larger than its declared size (corrupt or malicious): ${entry.name}`);

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const offset = entry.localHeaderOffset;

    if (offset + 30 > view.byteLength || view.getUint32(offset, true) !== LOCAL_FILE_SIGNATURE) {
        throw new Error(`Corrupted archive entry: ${entry.name}`);
    }

    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const dataStart = offset + 30 + nameLen + extraLen;
    const dataEnd = dataStart + entry.compressedSize;

    if (dataEnd > bytes.byteLength) {
        throw new Error(`Truncated archive entry: ${entry.name}`);
    }

    const slice = bytes.subarray(dataStart, dataEnd);

    if (entry.compressionMethod === 0) {
        if (slice.byteLength > maxBytes) {
            throw limitError();
        }
        return slice.slice();
    }

    if (entry.compressionMethod === 8) {
        try {
            return await inflateRaw(slice, entry.name, maxBytes);
        } catch (error) {
            if (error instanceof EntryLimitError) {
                throw limitError();
            }
            throw error;
        }
    }

    throw new Error(`Unsupported compression method (${entry.compressionMethod}) in entry: ${entry.name}`);
}

export function openZipArchive(buffer: ArrayBuffer, archiveName: string): ZipArchive {
    const bytes = new Uint8Array(buffer);
    const entries = parseZipDirectory(bytes, archiveName);
    const budget: ExtractionBudget = {remaining: MAX_ARCHIVE_EXTRACTED_BYTES};

    function findEntry(relativePath: string, rootPrefix?: string): ZipEntryRecord | null {
        const key = normalizeZipPath(relativePath);
        if (!key) {
            return null;
        }

        if (rootPrefix) {
            const scoped = entries.get(`${rootPrefix}${key}`);
            if (scoped) {
                return scoped;
            }
        }

        const direct = entries.get(key);
        if (direct) {
            return direct;
        }

        // Fall back to the shallowest nested match so lookups are deterministic.
        let best: ZipEntryRecord | null = null;
        let bestDepth = Infinity;

        for (const entry of entries.values()) {
            if (!entry.normalizedName.endsWith(`/${key}`)) {
                continue;
            }

            const depth = entry.normalizedName.split("/").length;
            if (depth < bestDepth) {
                best = entry;
                bestDepth = depth;
            }
        }

        return best;
    }

    return {
        archiveName,
        entries,
        readEntryBytes: entry => extractEntryBytes(bytes, entry, budget),
        findEntry,
        async getEntryBlob(entry: ZipEntryRecord, mimeType?: string): Promise<Blob> {
            const data = await extractEntryBytes(bytes, entry, budget);
            return new Blob([data as BlobPart], {type: mimeType ?? guessMimeType(entry.name)});
        },
    };
}
