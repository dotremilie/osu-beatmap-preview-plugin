import type {CSSProperties, FC} from "react";
import {ModBitwise} from "osu-classes";

type ModBadgeIconProps = {
    acronym: string;
    className?: string;
    modBitwise: ModBitwise;
    muted?: boolean;
};

type ModType = "DifficultyIncrease" | "DifficultyReduction";
type ModBadgeDefinition = {
    filename: string;
    type: ModType;
};

const MOD_BADGE_MASK = "/icons/mods/mod-icon.svg";

const MOD_TYPE_COLORS: Record<ModType, {background: string; foreground: string}> = {
    DifficultyIncrease: {
        background: "#ff5c7a",
        foreground: "#3a1320",
    },
    DifficultyReduction: {
        background: "#8adc20",
        foreground: "#20330a",
    },
};

const MOD_BADGES: Partial<Record<ModBitwise, ModBadgeDefinition>> = {
    [ModBitwise.Easy]: {
        filename: "mod-easy.svg",
        type: "DifficultyReduction",
    },
    [ModBitwise.HalfTime]: {
        filename: "mod-half-time.svg",
        type: "DifficultyReduction",
    },
    [ModBitwise.HardRock]: {
        filename: "mod-hard-rock.svg",
        type: "DifficultyIncrease",
    },
    [ModBitwise.DoubleTime]: {
        filename: "mod-double-time.svg",
        type: "DifficultyIncrease",
    },
    [ModBitwise.Hidden]: {
        filename: "mod-hidden.svg",
        type: "DifficultyIncrease",
    },
};

const maskStyle = (url: string, backgroundColor: string): CSSProperties => ({
    backgroundColor,
    maskImage: `url("${url}")`,
    maskPosition: "center",
    maskRepeat: "no-repeat",
    maskSize: "contain",
    WebkitMaskImage: `url("${url}")`,
    WebkitMaskPosition: "center",
    WebkitMaskRepeat: "no-repeat",
    WebkitMaskSize: "contain",
});

const ModBadgeIcon: FC<ModBadgeIconProps> = ({acronym, className = "h-8", modBitwise, muted = false}) => {
    const badge = MOD_BADGES[modBitwise];

    if (!badge) {
        return null;
    }

    const colors = MOD_TYPE_COLORS[badge.type];

    return (
        <span
            aria-label={acronym}
            className={`relative inline-block aspect-[10/7] shrink-0 ${className} ${muted ? "opacity-50" : "opacity-100"}`}
            role="img">
            <span className="absolute inset-0" style={maskStyle(MOD_BADGE_MASK, colors.background)}/>
            <span className="absolute inset-px" style={maskStyle(`/icons/mods/${badge.filename}`, colors.foreground)}/>
        </span>
    );
};

export default ModBadgeIcon;
