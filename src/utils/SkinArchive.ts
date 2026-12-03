import type {SkinColour, SpriteAsset, SpriteSequence} from "osu-beatmap-preview";
import {openZipArchive, type ZipArchive, type ZipEntryRecord} from "./ZipArchive.ts";

export type SkinArchiveSpriteSlot =
    | "hitCircle"
    | "hitCircleOverlay"
    | "approachCircle"
    | "sliderHead"
    | "sliderHeadOverlay"
    | "sliderTail"
    | "sliderTailOverlay"
    | "sliderBall"
    | "sliderBallSpec"
    | "sliderFollowCircle"
    | "sliderTick"
    | "reverseArrow"
    | "followPoint"
    | "cursor"
    | "cursorMiddle"
    | "cursorTrail"
    | "spinnerTop"
    | "spinnerBottom"
    | "spinnerMiddle"
    | "spinnerMiddle2"
    | "spinnerGlow"
    | "spinnerBackground"
    | "spinnerCircle"
    | "spinnerMetre"
    | "spinnerApproachCircle";

export interface ParsedSkinIni {
    readonly name?: string;
    readonly author?: string;
    readonly hitCircleOverlayAboveNumber: boolean;
    readonly cursorCentre: boolean;
    readonly cursorExpand: boolean;
    readonly cursorRotate: boolean;
    readonly allowSliderBallTint: boolean;
    readonly sliderBallFlip: boolean;
    readonly animationFramerate?: number;
    readonly hitCirclePrefix: string;
    readonly hitCircleOverlap: number;
    readonly comboColours: readonly SkinColour[];
    readonly sliderBorder?: SkinColour;
    readonly sliderTrackOverride?: SkinColour;
}

export interface StoredSkinSprite {
    readonly blob: Blob;
    readonly density: 1 | 2;
}

export interface StoredSkinAssets {
    readonly id: string;
    readonly skinIniText?: string;
    readonly slots: Partial<Record<SkinArchiveSpriteSlot, readonly StoredSkinSprite[]>>;
    readonly digits: Partial<Record<string, StoredSkinSprite>>;
}

export interface ExtractedSkinPackage {
    readonly name: string;
    readonly author?: string;
    readonly fileName: string;
    readonly hasSkinIni: boolean;
    readonly skinIniText?: string;
    readonly ini: ParsedSkinIni;
    readonly spriteCount: number;
    readonly slots: Partial<Record<SkinArchiveSpriteSlot, readonly StoredSkinSprite[]>>;
    readonly digits: Partial<Record<string, StoredSkinSprite>>;
}

export interface DecodedSkinArchive {
    readonly ini: ParsedSkinIni;
    readonly sprites: Readonly<Partial<Record<SkinArchiveSpriteSlot, SpriteAsset>>>;
    readonly sequences: Readonly<Partial<Record<SkinArchiveSpriteSlot, SpriteSequence>>>;
    readonly hitCircleDigits: Readonly<Partial<Record<string, SpriteAsset>>>;
    readonly cursorTrailVisibleDiameter?: number;
    /** Number of sprites that could not be decoded and were skipped. */
    readonly failedSprites: number;
    dispose(): void;
}

interface SlotSpec {
    readonly slot: SkinArchiveSpriteSlot;
    readonly baseName: string;
    readonly sequenceSeparator?: "-" | "";
    readonly defaultFps?: number;
}

const SLOT_SPECS: readonly SlotSpec[] = [
    {slot: "hitCircle", baseName: "hitcircle", sequenceSeparator: "-"},
    {slot: "hitCircleOverlay", baseName: "hitcircleoverlay", sequenceSeparator: "-"},
    {slot: "approachCircle", baseName: "approachcircle", sequenceSeparator: "-"},
    {slot: "sliderHead", baseName: "sliderstartcircle", sequenceSeparator: "-"},
    {slot: "sliderHeadOverlay", baseName: "sliderstartcircleoverlay", sequenceSeparator: "-"},
    {slot: "sliderTail", baseName: "sliderendcircle", sequenceSeparator: "-"},
    {slot: "sliderTailOverlay", baseName: "sliderendcircleoverlay", sequenceSeparator: "-"},
    {slot: "sliderBall", baseName: "sliderb", sequenceSeparator: "", defaultFps: 60},
    {slot: "sliderBallSpec", baseName: "sliderb-spec"},
    {slot: "sliderFollowCircle", baseName: "sliderfollowcircle", sequenceSeparator: "-"},
    {slot: "sliderTick", baseName: "sliderscorepoint", sequenceSeparator: "-"},
    {slot: "reverseArrow", baseName: "reversearrow", sequenceSeparator: "-"},
    {slot: "followPoint", baseName: "followpoint", sequenceSeparator: "-"},
    {slot: "cursor", baseName: "cursor", sequenceSeparator: "-"},
    {slot: "cursorMiddle", baseName: "cursormiddle"},
    {slot: "cursorTrail", baseName: "cursortrail", sequenceSeparator: "-"},
    {slot: "spinnerTop", baseName: "spinner-top"},
    {slot: "spinnerBottom", baseName: "spinner-bottom"},
    {slot: "spinnerMiddle", baseName: "spinner-middle"},
    {slot: "spinnerMiddle2", baseName: "spinner-middle2"},
    {slot: "spinnerGlow", baseName: "spinner-glow"},
    {slot: "spinnerBackground", baseName: "spinner-background"},
    {slot: "spinnerCircle", baseName: "spinner-circle"},
    {slot: "spinnerMetre", baseName: "spinner-metre"},
    {slot: "spinnerApproachCircle", baseName: "spinner-approachcircle"},
];

const SLOT_SPEC_BY_SLOT = new Map<SkinArchiveSpriteSlot, SlotSpec>(
    SLOT_SPECS.map(spec => [spec.slot, spec]),
);

const MAX_SEQUENCE_FRAMES = 64;
const MAX_SPRITE_DIMENSION = 4096;
const IMAGE_EXTENSIONS = ["png", "webp", "jpg", "jpeg"] as const;
const utf8 = new TextDecoder("utf-8");

export function osuFrameDurationMs(
    frameCount: number,
    animationFramerate?: number,
    defaultFps?: number,
): number {
    if (animationFramerate !== undefined && Number.isFinite(animationFramerate) && animationFramerate > 0) {
        return 1000 / animationFramerate;
    }

    if (defaultFps !== undefined && defaultFps > 0) {
        return 1000 / defaultFps;
    }

    return 1000 / Math.max(1, frameCount);
}

function createSpriteSequence(
    frames: readonly SpriteAsset[],
    frameDurationMs: number,
    loop = true,
): SpriteSequence {
    return {
        frames,
        frameDurationMs: Math.max(1, frameDurationMs),
        loop,
    };
}

function parseRgbColour(raw: string): SkinColour | undefined {
    const parts = raw.split(",").map(part => Number(part.trim()));

    if (parts.length < 3 || parts.slice(0, 3).some(value => !Number.isFinite(value))) {
        return undefined;
    }

    const clamp = (value: number) => Math.max(0, Math.min(255, Math.round(value)));

    return {
        red: clamp(parts[0]),
        green: clamp(parts[1]),
        blue: clamp(parts[2]),
        alpha: 1,
    };
}

export function defaultSkinIni(): ParsedSkinIni {
    return {
        hitCircleOverlayAboveNumber: true,
        cursorCentre: true,
        cursorExpand: true,
        cursorRotate: true,
        allowSliderBallTint: false,
        sliderBallFlip: true,
        hitCirclePrefix: "default",
        hitCircleOverlap: -2,
        comboColours: [],
    };
}

export function parseSkinIni(text: string): ParsedSkinIni {
    let section = "";
    let name: string | undefined;
    let author: string | undefined;
    let hitCircleOverlayAboveNumber = true;
    let cursorCentre = true;
    let cursorExpand = true;
    let cursorRotate = true;
    let allowSliderBallTint = false;
    let sliderBallFlip = true;
    let animationFramerate: number | undefined;
    let hitCirclePrefix = "default";
    let hitCircleOverlap = -2;
    let sliderBorder: SkinColour | undefined;
    let sliderTrackOverride: SkinColour | undefined;
    const combos = new Map<number, SkinColour>();

    const parseBool = (value: string) => value !== "0" && value.toLowerCase() !== "false";

    for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.replace(/(^|\s)\/\/.*$/, "").trim();
        if (!line) {
            continue;
        }

        if (line.startsWith("[") && line.endsWith("]")) {
            section = line.slice(1, -1).trim().toLowerCase();
            continue;
        }

        const colon = line.indexOf(":");
        if (colon < 0) {
            continue;
        }

        const key = line.slice(0, colon).trim().toLowerCase();
        const value = line.slice(colon + 1).trim();

        if (section === "general") {
            if (key === "name" && value) {
                name = value;
            } else if (key === "author" && value) {
                author = value;
            } else if (key === "hitcircleoverlayabovenumber" || key === "hitcircleoverlayabovenumer") {
                hitCircleOverlayAboveNumber = parseBool(value);
            } else if (key === "cursorcentre" || key === "cursorcenter") {
                cursorCentre = parseBool(value);
            } else if (key === "cursorexpand") {
                cursorExpand = parseBool(value);
            } else if (key === "cursorrotate") {
                cursorRotate = parseBool(value);
            } else if (key === "allowsliderballtint") {
                allowSliderBallTint = parseBool(value);
            } else if (key === "sliderballflip") {
                sliderBallFlip = parseBool(value);
            } else if (key === "animationframerate") {
                const fps = Number(value);
                if (Number.isFinite(fps) && fps > 0) {
                    animationFramerate = fps;
                }
            }
        } else if (section === "colours") {
            const comboMatch = key.match(/^combo(\d+)$/);

            if (comboMatch) {
                const colour = parseRgbColour(value);
                if (colour) {
                    combos.set(Number(comboMatch[1]), colour);
                }
            } else if (key === "sliderborder") {
                sliderBorder = parseRgbColour(value);
            } else if (key === "slidertrackoverride") {
                sliderTrackOverride = parseRgbColour(value);
            }
        } else if (section === "fonts") {
            if (key === "hitcircleprefix" && value) {
                hitCirclePrefix = value.replace(/\\/g, "/");
            } else if (key === "hitcircleoverlap") {
                const overlap = Number(value);
                if (Number.isFinite(overlap)) {
                    hitCircleOverlap = overlap;
                }
            }
        }
    }

    const comboColours = [...combos.entries()]
        .sort(([a], [b]) => a - b)
        .map(([, colour]) => colour);

    return {
        name,
        author,
        hitCircleOverlayAboveNumber,
        cursorCentre,
        cursorExpand,
        cursorRotate,
        allowSliderBallTint,
        sliderBallFlip,
        animationFramerate,
        hitCirclePrefix,
        hitCircleOverlap,
        comboColours,
        sliderBorder,
        sliderTrackOverride,
    };
}

function getRootPrefix(entry: ZipEntryRecord | null): string | undefined {
    if (!entry) {
        return undefined;
    }

    const slashIndex = entry.normalizedName.lastIndexOf("/");
    return slashIndex >= 0 ? entry.normalizedName.slice(0, slashIndex + 1) : "";
}

type SpriteMatch = { entry: ZipEntryRecord; density: 1 | 2 };

function findSpriteEntry(
    zip: ZipArchive,
    baseName: string,
    rootPrefix?: string,
    onlyDensity?: 1 | 2,
): SpriteMatch | null {
    for (const density of [2, 1] as const) {
        if (onlyDensity !== undefined && density !== onlyDensity) {
            continue;
        }

        const suffix = density === 2 ? "@2x" : "";

        for (const ext of IMAGE_EXTENSIONS) {
            const entry = zip.findEntry(`${baseName}${suffix}.${ext}`, rootPrefix);
            if (entry) {
                return {entry, density};
            }
        }
    }

    return null;
}

export class NoSkinAssetsError extends Error {
    constructor(fileName: string) {
        super(`No skin.ini or osu!standard sprites found inside ${fileName}`);
        this.name = "NoSkinAssetsError";
    }
}

function findSpriteSequence(
    zip: ZipArchive,
    baseName: string,
    separator: string,
    rootPrefix?: string,
): SpriteMatch[] {
    const matches: SpriteMatch[] = [];

    for (let frame = 0; frame < MAX_SEQUENCE_FRAMES; frame++) {
        // Every frame of an animation must share the first frame's pixel density.
        const match = findSpriteEntry(zip, `${baseName}${separator}${frame}`, rootPrefix, matches[0]?.density);
        if (!match) {
            break;
        }
        matches.push(match);
    }

    return matches;
}

export async function extractSkinPackage(
    buffer: ArrayBuffer,
    fileName: string,
): Promise<ExtractedSkinPackage> {
    return extractSkinPackageFromZip(openZipArchive(buffer, fileName));
}

export async function extractSkinPackageFromZip(zip: ZipArchive): Promise<ExtractedSkinPackage> {
    const fileName = zip.archiveName;
    const iniEntry = zip.findEntry("skin.ini");
    const rootPrefix = getRootPrefix(iniEntry);
    const hasSkinIni = iniEntry !== null;
    const skinIniText = iniEntry
        ? utf8.decode(await zip.readEntryBytes(iniEntry))
        : undefined;
    const ini = skinIniText ? parseSkinIni(skinIniText) : defaultSkinIni();

    const slots: Partial<Record<SkinArchiveSpriteSlot, StoredSkinSprite[]>> = {};
    const digits: Partial<Record<string, StoredSkinSprite>> = {};
    let spriteCount = 0;

    for (const spec of SLOT_SPECS) {
        let matches: SpriteMatch[] = [];

        if (spec.sequenceSeparator !== undefined) {
            matches = findSpriteSequence(zip, spec.baseName, spec.sequenceSeparator, rootPrefix);

            if (matches.length === 0 && spec.sequenceSeparator === "") {
                matches = findSpriteSequence(zip, spec.baseName, "-", rootPrefix);
            }
        }

        if (matches.length === 0) {
            const single = findSpriteEntry(zip, spec.baseName, rootPrefix);
            if (single) {
                matches.push(single);
            }
        }

        if (matches.length > 0) {
            const frames = await Promise.all(
                matches.map(async match => ({
                    blob: await zip.getEntryBlob(match.entry),
                    density: match.density,
                })),
            );
            slots[spec.slot] = frames;
            spriteCount += frames.length;
        }
    }

    const prefixes = ini.hitCirclePrefix.toLowerCase() === "default"
        ? ["default"]
        : [ini.hitCirclePrefix, "default"];

    for (const prefix of prefixes) {
        const digitMatches: { digit: string; match: { entry: ZipEntryRecord; density: 1 | 2 } }[] = [];

        for (let digit = 0; digit <= 9; digit++) {
            const match = findSpriteEntry(zip, `${prefix}-${digit}`, rootPrefix);
            if (match) {
                digitMatches.push({digit: String(digit), match});
            }
        }

        if (digitMatches.length > 0) {
            const decodedDigits = await Promise.all(
                digitMatches.map(async ({digit, match}) => ({
                    digit,
                    sprite: {
                        blob: await zip.getEntryBlob(match.entry),
                        density: match.density,
                    },
                })),
            );

            for (const {digit, sprite} of decodedDigits) {
                digits[digit] = sprite;
                spriteCount++;
            }

            break;
        }
    }

    if (!hasSkinIni && spriteCount === 0) {
        throw new NoSkinAssetsError(fileName);
    }

    const fallbackName = fileName.replace(/\.(osk|zip)$/i, "") || "Custom skin";

    return {
        name: ini.name || fallbackName,
        author: ini.author,
        fileName,
        hasSkinIni,
        skinIniText,
        ini,
        spriteCount,
        slots,
        digits,
    };
}

function measureVisibleLogicalDiameter(image: HTMLImageElement, density: 1 | 2): number | undefined {
    if (typeof document === "undefined") {
        return undefined;
    }

    const width = image.naturalWidth;
    const height = image.naturalHeight;

    if (width <= 0 || height <= 0 || width > 1024 || height > 1024) {
        return undefined;
    }

    try {
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");

        if (!ctx) {
            return undefined;
        }

        ctx.drawImage(image, 0, 0);
        const data = ctx.getImageData(0, 0, width, height).data;
        let minX = width;
        let minY = height;
        let maxX = -1;
        let maxY = -1;

        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                if (data[(y * width + x) * 4 + 3] > 8) {
                    if (x < minX) minX = x;
                    if (x > maxX) maxX = x;
                    if (y < minY) minY = y;
                    if (y > maxY) maxY = y;
                }
            }
        }

        if (maxX < minX || maxY < minY) {
            return 0;
        }

        return Math.max(maxX - minX + 1, maxY - minY + 1) / density;
    } catch {
        return undefined;
    }
}

async function decodeSpriteBlob(
    blob: Blob,
    density: 1 | 2,
    measureBounds = false,
): Promise<{ asset: SpriteAsset; objectUrl: string; visibleDiameter?: number }> {
    const objectUrl = URL.createObjectURL(blob);

    try {
        const image = new Image();
        image.src = objectUrl;
        await image.decode();

        if (image.naturalWidth <= 0 || image.naturalHeight <= 0) {
            throw new Error("Invalid sprite dimensions");
        }

        if (image.naturalWidth > MAX_SPRITE_DIMENSION || image.naturalHeight > MAX_SPRITE_DIMENSION) {
            throw new Error("Sprite dimensions are too large");
        }

        return {
            objectUrl,
            visibleDiameter: measureBounds ? measureVisibleLogicalDiameter(image, density) : undefined,
            asset: {
                image,
                width: Math.max(1, image.naturalWidth / density),
                height: Math.max(1, image.naturalHeight / density),
            },
        };
    } catch (error) {
        URL.revokeObjectURL(objectUrl);
        throw error;
    }
}

export interface DecodeSkinOptions {
    decodeSprite?: (
        blob: Blob,
        density: 1 | 2,
        measureBounds: boolean,
    ) => Promise<{ asset: SpriteAsset; objectUrl?: string; visibleDiameter?: number }>;
}

export async function decodeStoredSkin(
    assets: StoredSkinAssets,
    options: DecodeSkinOptions = {},
): Promise<DecodedSkinArchive> {
    const ini = assets.skinIniText ? parseSkinIni(assets.skinIniText) : defaultSkinIni();
    const decoder = options.decodeSprite ?? decodeSpriteBlob;
    const objectUrls: string[] = [];
    let failedSprites = 0;

    const sprites: Partial<Record<SkinArchiveSpriteSlot, SpriteAsset>> = {};
    const sequences: Partial<Record<SkinArchiveSpriteSlot, SpriteSequence>> = {};
    const hitCircleDigits: Partial<Record<string, SpriteAsset>> = {};
    let cursorTrailVisibleDiameter: number | undefined;

    const decodeSafe = async (
        sprite: StoredSkinSprite,
        measureBounds = false,
    ): Promise<{ asset: SpriteAsset; visibleDiameter?: number } | null> => {
        try {
            const decoded = await decoder(sprite.blob, sprite.density, measureBounds);
            if (decoded.objectUrl) {
                objectUrls.push(decoded.objectUrl);
            }
            return {asset: decoded.asset, visibleDiameter: decoded.visibleDiameter};
        } catch {
            failedSprites++;
            return null;
        }
    };

    try {
        const slotEntries = Object.entries(assets.slots) as [
            SkinArchiveSpriteSlot,
            readonly StoredSkinSprite[] | undefined,
        ][];

        await Promise.all([
            ...slotEntries.map(async ([slot, storedFrames]) => {
                if (!storedFrames || storedFrames.length === 0) {
                    return;
                }

                const measureBounds = slot === "cursorTrail";
                const decodedFrames = await Promise.all(
                    storedFrames.map((frame, index) => decodeSafe(frame, measureBounds && index === 0)),
                );
                const validFrames: SpriteAsset[] = [];

                for (let index = 0; index < decodedFrames.length; index++) {
                    const frame = decodedFrames[index];
                    if (!frame) {
                        continue;
                    }

                    validFrames.push(frame.asset);
                    if (measureBounds && index === 0 && frame.visibleDiameter !== undefined) {
                        cursorTrailVisibleDiameter = frame.visibleDiameter;
                    }
                }

                if (validFrames.length > 0) {
                    const spec = SLOT_SPEC_BY_SLOT.get(slot);
                    sprites[slot] = validFrames[0];
                    const frameDurationMs = osuFrameDurationMs(
                        validFrames.length,
                        ini.animationFramerate,
                        spec?.defaultFps,
                    );
                    sequences[slot] = createSpriteSequence(validFrames, frameDurationMs);
                }
            }),
            ...Object.entries(assets.digits).map(async ([digit, sprite]) => {
                if (!sprite) {
                    return;
                }

                const decoded = await decodeSafe(sprite);
                if (decoded) {
                    hitCircleDigits[digit] = decoded.asset;
                }
            }),
        ]);
    } catch (error) {
        for (const url of objectUrls) {
            URL.revokeObjectURL(url);
        }
        throw error;
    }

    let disposed = false;

    return {
        ini,
        sprites,
        sequences,
        hitCircleDigits,
        cursorTrailVisibleDiameter,
        failedSprites,
        dispose(): void {
            if (disposed) {
                return;
            }
            disposed = true;
            for (const url of objectUrls) {
                URL.revokeObjectURL(url);
            }
            objectUrls.length = 0;
        },
    };
}
