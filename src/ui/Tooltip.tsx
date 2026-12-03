import {useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode} from "react";
import {createPortal} from "react-dom";
import {getTooltipPosition} from "../utils/TooltipPosition";

interface TooltipProps {
    children: ReactNode;
    content: ReactNode;
    className?: string;
    disabled?: boolean;
}

function Tooltip({children, content, className = "", disabled: disabledProp = false}: TooltipProps) {
    const tooltipId = useId();
    const hasContent = content !== null && content !== undefined && content !== false && content !== "";
    const disabled = disabledProp || !hasContent;
    const anchorRef = useRef<HTMLSpanElement>(null);
    const bubbleRef = useRef<HTMLSpanElement>(null);
    const hoverTimer = useRef<number | null>(null);
    const suppressFocus = useRef(false);
    const [open, setOpen] = useState(false);
    const [position, setPosition] = useState<ReturnType<typeof getTooltipPosition> | null>(null);

    const clearHoverTimer = () => {
        if (hoverTimer.current !== null) {
            window.clearTimeout(hoverTimer.current);
        }
        hoverTimer.current = null;
    };

    useEffect(() => clearHoverTimer, []);

    useEffect(() => {
        if (disabled) {
            clearHoverTimer();
            setOpen(false);
            setPosition(null);
        }
    }, [disabled]);

    useLayoutEffect(() => {
        if (!open || disabled) {
            return;
        }

        const place = () => {
            const anchorElement = anchorRef.current;
            const anchor = anchorElement?.getBoundingClientRect();
            const bubble = bubbleRef.current?.getBoundingClientRect();
            if (!anchor || !bubble) {
                return;
            }

            const plugin = anchorElement?.closest("main")?.getBoundingClientRect();
            const area = {
                left: Math.max(0, plugin?.left ?? 0),
                top: Math.max(0, plugin?.top ?? 0),
                right: Math.min(window.innerWidth, plugin?.right ?? window.innerWidth),
                bottom: Math.min(window.innerHeight, plugin?.bottom ?? window.innerHeight),
            };
            setPosition(getTooltipPosition(anchor, bubble, area));
        };

        place();
        const observer = new ResizeObserver(place);
        if (bubbleRef.current) {
            observer.observe(bubbleRef.current);
        }
        window.addEventListener("resize", place);
        window.addEventListener("scroll", place, true);

        return () => {
            observer.disconnect();
            window.removeEventListener("resize", place);
            window.removeEventListener("scroll", place, true);
        };
    }, [open, disabled]);

    return (
        <span
            ref={anchorRef}
            aria-describedby={open && !disabled ? tooltipId : undefined}
            className={`inline-flex min-w-0 ${className}`}
            onPointerEnter={event => {
                if (disabled || event.pointerType === "touch") {
                    return;
                }
                clearHoverTimer();
                hoverTimer.current = window.setTimeout(() => setOpen(true), 250);
            }}
            onPointerLeave={() => {
                clearHoverTimer();
                suppressFocus.current = false;
                setOpen(false);
                setPosition(null);
            }}
            onPointerDownCapture={() => {
                clearHoverTimer();
                suppressFocus.current = true;
                setOpen(false);
                setPosition(null);
            }}
            onFocusCapture={() => {
                if (!disabled && !suppressFocus.current) {
                    setOpen(true);
                }
            }}
            onBlurCapture={event => {
                if (!event.currentTarget.contains(event.relatedTarget)) {
                    setOpen(false);
                    setPosition(null);
                    suppressFocus.current = false;
                }
            }}
            onKeyDownCapture={event => {
                if (event.key === "Escape") {
                    setOpen(false);
                    setPosition(null);
                }
            }}>
            {children}
            {open && !disabled && createPortal(
                <span
                    ref={bubbleRef}
                    id={tooltipId}
                    role="tooltip"
                    className={`tooltip pointer-events-none fixed z-[100] block max-w-[min(280px,calc(100vw-24px))] overflow-x-hidden overflow-y-auto break-words rounded-md border border-white/15 bg-primary-b3 px-2.5 py-2 text-left text-xs leading-snug text-white shadow-xl ${position ? "" : "invisible"}`}
                    style={position ?? {left: 0, top: 0}}>
                    {content}
                </span>,
                document.body,
            )}
        </span>
    );
}

export default Tooltip;
