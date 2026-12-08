import {useEffect, useRef, useState} from "react";

function LoadingPanel({label, visible, className = ""}: {
    label: string;
    visible: boolean;
    className?: string;
}) {
    const [rendered, setRendered] = useState(visible);
    const lastLabel = useRef(label);

    useEffect(() => {
        if (visible) {
            lastLabel.current = label;
            setRendered(true);
        } else if (rendered && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
            setRendered(false);
        }
    }, [label, visible, rendered]);

    if (!visible && !rendered) {
        return null;
    }

    return (
        <section
            role="status"
            aria-label={visible ? label : lastLabel.current}
            aria-hidden={!visible}
            className={`flex w-full flex-col items-center justify-center gap-3 rounded-lg bg-primary-b5 text-sm text-primary-l2 ${visible ? "" : "loading-panel-exit"} ${className}`}
            onAnimationEnd={event => {
                if (!visible && event.target === event.currentTarget && event.animationName === "loading-panel-exit") {
                    setRendered(false);
                }
            }}>
            <span aria-hidden="true" className="loading-ring loading-panel-ring"/>
            <span>{visible ? label : lastLabel.current}</span>
        </section>
    );
}

export default LoadingPanel;
