import useAnimatedValue from "../hooks/useAnimatedValue";

interface AnimatedNumberProps {
    value: number;
    formatter: { format(value: number): string };
    prefix?: string;
    suffix?: string;
}

function AnimatedNumber({value, formatter, prefix = "", suffix = ""}: AnimatedNumberProps) {
    const displayed = useAnimatedValue(value, formatter);

    return (
        <span className="tabular-nums">
            {prefix}{formatter.format(displayed)}{suffix}
        </span>
    );
}

export default AnimatedNumber;
