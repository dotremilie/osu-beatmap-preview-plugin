import React, { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';

interface TimeContextProps {
    timestamp: number;
    setTimestamp: (timestamp: number) => void;
    totalLength: number;
    setTotalLength: (length: number) => void;
    isRunning: boolean;
    start: () => void;
    stop: () => void;
    reset: () => void;
}

const TimeContext = createContext<TimeContextProps | undefined>(undefined);

export const TimeProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
    const [timestamp, _setTimestamp] = useState<number>(0);
    const [totalLength, setTotalLength] = useState<number>(0);
    const [isRunning, setIsRunning] = useState<boolean>(false);
    const animationFrameRef = useRef<number | null>(null);
    const startTimeRef = useRef<number>(0);
    const elapsedTimeRef = useRef<number>(0);
    const timestampRef = useRef<number>(0);
    const isRunningRef = useRef<boolean>(false);

    const setTimestamp = useCallback((newTimestamp: number) => {
        timestampRef.current = newTimestamp;
        _setTimestamp(newTimestamp);
        elapsedTimeRef.current = newTimestamp;

        if (isRunningRef.current) {
            startTimeRef.current = performance.now();
        }
    }, []);

    useEffect(() => {
        const updateTime = (currentTime: number) => {
            if (!isRunningRef.current) {
                return;
            }

            const newTimestamp = elapsedTimeRef.current + (currentTime - startTimeRef.current);
            const boundedTimestamp = totalLength > 0
                ? Math.min(newTimestamp, totalLength)
                : newTimestamp;
            timestampRef.current = boundedTimestamp;
            _setTimestamp(boundedTimestamp);

            if (totalLength > 0 && boundedTimestamp >= totalLength) {
                isRunningRef.current = false;
                setIsRunning(false);
                return;
            }

            animationFrameRef.current = requestAnimationFrame(updateTime);
        };

        if (isRunning) {
            // This also runs when the length changes mid-playback, so resume from the current position.
            elapsedTimeRef.current = timestampRef.current;
            startTimeRef.current = performance.now();
            animationFrameRef.current = requestAnimationFrame(updateTime);
        }

        return () => {
            if (animationFrameRef.current !== null) {
                cancelAnimationFrame(animationFrameRef.current);
                animationFrameRef.current = null;
            }
        };
    }, [isRunning, totalLength]);

    const start = useCallback(() => {
        if (isRunningRef.current) {
            return;
        }

        isRunningRef.current = true;
        setIsRunning(true);
        startTimeRef.current = performance.now();

        if (timestampRef.current === 0) {
            elapsedTimeRef.current = 0;
        }
    }, []);

    const stop = useCallback(() => {
        if (!isRunningRef.current) {
            return;
        }

        isRunningRef.current = false;
        setIsRunning(false);
        elapsedTimeRef.current = timestampRef.current;
    }, []);

    const reset = useCallback(() => {
        isRunningRef.current = false;
        setIsRunning(false);
        setTimestamp(0);
    }, [setTimestamp]);

    return (
        <TimeContext.Provider value={{
            timestamp,
            setTimestamp,
            totalLength,
            setTotalLength,
            isRunning,
            start,
            stop,
            reset
        }}>
            {children}
        </TimeContext.Provider>
    );
};

export const useTime = (): TimeContextProps => {
    const context = useContext(TimeContext);
    if (!context) {
        throw new Error('useTime must be used within a TimeProvider');
    }
    return context;
};
