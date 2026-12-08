import {loadBeatmapArchive, loadBeatmapArchiveFromZip, zipHasBeatmaps, type BeatmapArchive} from "./BeatmapArchive.ts";
import {
    extractSkinPackage,
    extractSkinPackageFromZip,
    NoSkinAssetsError,
    type ExtractedSkinPackage,
} from "./SkinArchive.ts";
import {assertInputFileSize, openZipArchive} from "./ZipArchive.ts";

export type DragHint = {
    readonly title: string;
    readonly subtitle: string;
};

export type ResolvedDroppedFile =
    | { readonly kind: "local-osu"; readonly fileName: string; readonly text: string }
    | { readonly kind: "local-osz"; readonly archive: BeatmapArchive }
    | { readonly kind: "skin"; readonly skinPackage: ExtractedSkinPackage };

const DEFAULT_DRAG_HINT: DragHint = {
    title: "Drop .osu, .osz, .osk, or .zip",
    subtitle: "Beatmaps preview immediately · Skins are imported & applied",
};

export function getDragHintFromFileName(fileName?: string | null, mimeType?: string): DragHint {
    const lower = (fileName ?? "").trim().toLowerCase();

    if (lower.endsWith(".osu")) {
        return {
            title: "Drop to preview beatmap",
            subtitle: fileName ? `${fileName} (.osu)` : "Loads beatmap directly into the preview",
        };
    }

    if (lower.endsWith(".osz")) {
        return {
            title: "Drop to preview beatmapset",
            subtitle: fileName ? `${fileName} (.osz)` : "Extracts difficulties, audio, and background",
        };
    }

    if (lower.endsWith(".osk")) {
        return {
            title: "Drop to import & apply skin",
            subtitle: fileName ? `${fileName} (.osk)` : "Saves skin locally and applies it immediately",
        };
    }

    if (lower.endsWith(".zip") || mimeType?.toLowerCase().includes("zip")) {
        return {
            title: "Drop archive (.zip)",
            subtitle: "Auto-detects beatmapset (.osu files) or skin (skin.ini / sprites)",
        };
    }

    return DEFAULT_DRAG_HINT;
}

export function getDragHintFromDataTransfer(dataTransfer: DataTransfer | null): DragHint {
    if (!dataTransfer) {
        return DEFAULT_DRAG_HINT;
    }

    const file = dataTransfer.files?.[0];
    if (file?.name) {
        return getDragHintFromFileName(file.name, file.type);
    }

    const firstItem = dataTransfer.items?.[0];
    if (firstItem && firstItem.kind === "file") {
        const itemFile = firstItem.getAsFile?.();
        return getDragHintFromFileName(itemFile?.name, firstItem.type || itemFile?.type);
    }

    return DEFAULT_DRAG_HINT;
}

export async function resolveDroppedBuffer(
    buffer: ArrayBuffer,
    fileName: string,
): Promise<ResolvedDroppedFile> {
    const lower = fileName.trim().toLowerCase();

    if (lower.endsWith(".osu")) {
        const text = new TextDecoder("utf-8").decode(buffer);
        if (!text.trim()) {
            throw new Error(`The file "${fileName}" is empty.`);
        }
        return {kind: "local-osu", fileName, text};
    }

    if (lower.endsWith(".osz")) {
        const archive = await loadBeatmapArchive(buffer, fileName);
        return {kind: "local-osz", archive};
    }

    if (lower.endsWith(".osk")) {
        const skinPackage = await extractSkinPackage(buffer, fileName);
        return {kind: "skin", skinPackage};
    }

    if (lower.endsWith(".zip")) {
        const zip = openZipArchive(buffer, fileName);

        if (zipHasBeatmaps(zip)) {
            const archive = await loadBeatmapArchiveFromZip(zip);
            return {kind: "local-osz", archive};
        }

        try {
            const skinPackage = await extractSkinPackageFromZip(zip);
            return {kind: "skin", skinPackage};
        } catch (error) {
            if (error instanceof NoSkinAssetsError) {
                throw new Error(`No .osu beatmaps or skin assets found inside ${fileName}.`);
            }
            throw error;
        }
    }

    throw new Error("Unsupported file type. Drop an .osu, .osz, .osk, or .zip file.");
}

export async function resolveDroppedFile(file: File): Promise<ResolvedDroppedFile> {
    assertInputFileSize(file);
    const buffer = await file.arrayBuffer();
    return resolveDroppedBuffer(buffer, file.name);
}
