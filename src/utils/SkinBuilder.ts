import {
    ArgonHitCircle,
    ArgonSkin,
    ClassicSliderBody,
    SpriteApproachCircle,
    SpriteCursor,
    SpriteCursorTrail,
    SpriteFollowPoint,
    SpriteHitCircle,
    SpriteReverseArrow,
    SpriteSliderBall,
    SpriteSliderFollowCircle,
    SpriteSliderTick,
    SpriteSpinner,
    type SkinComponents,
    type SpriteFont,
} from "osu-beatmap-preview";
import type {DecodedSkinArchive} from "./SkinArchive.ts";

export interface SkinRenderOptions {
    readonly showSliderTails: boolean;
    readonly showFollowPoints: boolean;
}

const DEFAULT_SKIN_RENDER_OPTIONS: SkinRenderOptions = {
    showSliderTails: true,
    showFollowPoints: true,
};

export function buildOskSkin(
    decoded: DecodedSkinArchive,
    options: SkinRenderOptions = DEFAULT_SKIN_RENDER_OPTIONS,
): ArgonSkin {
    const {ini, sprites, sequences, hitCircleDigits, cursorTrailVisibleDiameter} = decoded;
    const overlayAboveNumber = ini.hitCircleOverlayAboveNumber;
    const digitFont: SpriteFont | undefined = Object.keys(hitCircleDigits).length > 0
        ? {glyphs: hitCircleDigits, overlap: ini.hitCircleOverlap}
        : undefined;

    const components: { -readonly [K in keyof SkinComponents]?: SkinComponents[K] } = {};

    if (sequences.hitCircle) {
        components.hitCircle = new SpriteHitCircle({
            base: sequences.hitCircle,
            overlay: sequences.hitCircleOverlay,
            overlayAboveNumber,
            tint: true,
            font: digitFont,
        });
    }

    const headBase = sequences.sliderHead ?? sequences.hitCircle;
    const headOverlay = sequences.sliderHead ? sequences.sliderHeadOverlay : sequences.hitCircleOverlay;

    if (headBase) {
        components.sliderHead = new SpriteHitCircle({
            base: headBase,
            overlay: headOverlay,
            overlayAboveNumber,
            tint: true,
            font: digitFont,
        });
    }

    if (options.showSliderTails) {
        const tailBase = sequences.sliderTail ?? sequences.hitCircle;
        const tailOverlay = sequences.sliderTail ? sequences.sliderTailOverlay : sequences.hitCircleOverlay;

        if (tailBase) {
            components.sliderTail = new SpriteHitCircle({
                base: tailBase,
                overlay: tailOverlay,
                overlayAboveNumber,
                tint: true,
            });
        } else {
            components.sliderTail = new ArgonHitCircle();
        }
    } else {
        components.sliderTail = null;
    }

    if (sequences.approachCircle) {
        components.approachCircle = new SpriteApproachCircle(sequences.approachCircle, {tint: true});
    }

    components.sliderBody = new ClassicSliderBody({
        borderColour: ini.sliderBorder,
        trackColour: ini.sliderTrackOverride,
    });

    if (!options.showFollowPoints) {
        components.followPoint = null;
    } else if (sequences.followPoint) {
        components.followPoint = new SpriteFollowPoint(sequences.followPoint);
    }

    if (sequences.sliderTick) {
        components.sliderTick = new SpriteSliderTick(sequences.sliderTick, {tint: true});
    }

    if (sequences.reverseArrow) {
        components.reverseArrow = new SpriteReverseArrow(sequences.reverseArrow);
    }

    if (sequences.sliderBall) {
        components.sliderBall = new SpriteSliderBall(sequences.sliderBall, {
            tint: ini.allowSliderBallTint,
            flip: ini.sliderBallFlip,
            specular: sprites.sliderBallSpec,
        });
    }

    if (sequences.sliderFollowCircle) {
        components.sliderFollowCircle = new SpriteSliderFollowCircle(sequences.sliderFollowCircle);
    }

    if (
        sprites.spinnerTop
        || sprites.spinnerBottom
        || sprites.spinnerMiddle
        || sprites.spinnerMiddle2
        || sprites.spinnerBackground
        || sprites.spinnerCircle
        || sprites.spinnerMetre
        || sprites.spinnerGlow
        || sprites.spinnerApproachCircle
    ) {
        components.spinner = new SpriteSpinner({
            top: sprites.spinnerTop,
            bottom: sprites.spinnerBottom,
            middle: sprites.spinnerMiddle,
            middle2: sprites.spinnerMiddle2,
            glow: sprites.spinnerGlow,
            background: sprites.spinnerBackground,
            circle: sprites.spinnerCircle,
            metre: sprites.spinnerMetre,
            approachCircle: sprites.spinnerApproachCircle,
        });
    }

    if (sequences.cursor) {
        components.cursor = new SpriteCursor(sequences.cursor, {
            middle: sprites.cursorMiddle,
            centre: ini.cursorCentre,
            expand: ini.cursorExpand,
            rotate: ini.cursorRotate,
        });
    }

    if (sequences.cursorTrail) {
        components.cursorTrail = new SpriteCursorTrail(sequences.cursorTrail, {
            disjoint: !sprites.cursorMiddle,
            expand: ini.cursorExpand,
            visibleDiameter: cursorTrailVisibleDiameter,
        });
    }

    return new ArgonSkin({
        components,
        comboColours: ini.comboColours,
    });
}

export function buildPreviewSkin(
    decoded: DecodedSkinArchive | null,
    options: SkinRenderOptions,
): ArgonSkin | undefined {
    if (decoded) {
        return buildOskSkin(decoded, options);
    }

    const components: { -readonly [K in keyof SkinComponents]?: SkinComponents[K] } = {};
    let hasOverride = false;

    if (options.showSliderTails) {
        components.sliderTail = new ArgonHitCircle();
        hasOverride = true;
    }

    if (!options.showFollowPoints) {
        components.followPoint = null;
        hasOverride = true;
    }

    return hasOverride ? new ArgonSkin({components}) : undefined;
}
