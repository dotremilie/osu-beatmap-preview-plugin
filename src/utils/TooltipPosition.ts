interface RectEdges {
    left: number;
    top: number;
    right: number;
    bottom: number;
}

interface Size {
    width: number;
    height: number;
}

const MARGIN = 12;

const clamp = (value: number, minimum: number, maximum: number) =>
    Math.max(minimum, Math.min(maximum, value));

export function getTooltipPosition(anchor: RectEdges, bubble: Size, area: RectEdges) {
    const maxWidth = Math.max(0, area.right - area.left - MARGIN * 2);
    const maxHeight = Math.max(0, area.bottom - area.top - MARGIN * 2);
    const width = Math.min(bubble.width, maxWidth);
    const height = Math.min(bubble.height, maxHeight);
    const left = clamp(
        anchor.left + (anchor.right - anchor.left - width) / 2,
        area.left + MARGIN,
        Math.max(area.left + MARGIN, area.right - width - MARGIN),
    );
    const spaceAbove = anchor.top - area.top - MARGIN * 2;
    const spaceBelow = area.bottom - anchor.bottom - MARGIN * 2;
    const showAbove = height <= spaceAbove || (height > spaceBelow && spaceAbove >= spaceBelow);
    const preferredTop = showAbove ? anchor.top - height - MARGIN : anchor.bottom + MARGIN;
    const top = clamp(
        preferredTop,
        area.top + MARGIN,
        Math.max(area.top + MARGIN, area.bottom - height - MARGIN),
    );

    return {left, top, maxWidth, maxHeight};
}
