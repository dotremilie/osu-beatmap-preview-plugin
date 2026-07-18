export const AUDIO_SYNC_TOLERANCE_MS = 120;

export const getBeatmapPreviewAudioUrl = (beatmapSetId: number): string => (
    `https://b.ppy.sh/preview/${beatmapSetId}.mp3`
);

export const getPreviewAudioOffset = (
    timestamp: number,
    previewTime: number,
    audioDuration: number,
    clockRate = 1,
): number | null => {
    const normalizedClockRate = Number.isFinite(clockRate) && clockRate > 0 ? clockRate : 1;
    const offset = (timestamp - previewTime) * normalizedClockRate;

    return offset >= 0 && offset < audioDuration ? offset : null;
};
