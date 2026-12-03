import {useEffect, useRef, useState} from "react";

interface ValueFormatter {
    format(value: number): string;
}

const ANIMATION_DURATION = 550;

function useAnimatedValue(value: number, formatter: ValueFormatter) {
    const [displayed, setDisplayed] = useState(value);
    const displayedRef = useRef(value);

    useEffect(() => {
        const start = displayedRef.current;
        if (start === value) {
            return;
        }

        if (
            formatter.format(start) === formatter.format(value)
            || window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ) {
            displayedRef.current = value;
            setDisplayed(value);
            return;
        }

        const startedAt = performance.now();
        let frame: number;

        const update = (now: number) => {
            const progress = Math.min((now - startedAt) / ANIMATION_DURATION, 1);
            const eased = 1 - (1 - progress) ** 3;
            const next = progress === 1 ? value : start + (value - start) * eased;

            displayedRef.current = next;
            setDisplayed(next);

            if (progress < 1) {
                frame = window.requestAnimationFrame(update);
            }
        };

        frame = window.requestAnimationFrame(update);
        return () => window.cancelAnimationFrame(frame);
    }, [value, formatter]);

    return displayed;
}

export default useAnimatedValue;
