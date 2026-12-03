import type {ReactNode} from "react";

function MetricValue({change, original, children, className = ""}: {
    change: number;
    original: string;
    children: ReactNode;
    className?: string;
}) {
    return (
        <span className={`flex min-w-0 items-center gap-0.5 font-bold tabular-nums transition-colors duration-200 motion-reduce:transition-none ${change > 0 ? "text-[#b3d944]" : change < 0 ? "text-[#ed7887]" : ""} ${className}`}>
            {change !== 0 && (
                <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="h-2.5 w-2.5 shrink-0">
                    <path d={change > 0 ? "m6 15 6-6 6 6" : "m6 9 6 6 6-6"}/>
                </svg>
            )}
            {children}
            {change !== 0 && (
                <span className="sr-only">
                    {change > 0 ? "increased" : "decreased"} from {original}
                </span>
            )}
        </span>
    );
}

export default MetricValue;
