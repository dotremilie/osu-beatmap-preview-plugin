export const AUDIO_SYNC_TOLERANCE_MS = 120;
export const END_PADDING_MS = 1000;

export const getBeatmapPreviewAudioUrl = (beatmapSetId: number): string => (
    `https://b.ppy.sh/preview/${beatmapSetId}.mp3`
);

export const getTimelineTotalLength = (
    beatmapTotalLength: number,
    hasFullAudio: boolean,
    audioDuration: number,
    clockRate = 1,
): number => {
    const normalizedBeatmapLength = Number.isFinite(beatmapTotalLength) && beatmapTotalLength > 0
        ? beatmapTotalLength
        : 0;
    const paddedBeatmapLength = normalizedBeatmapLength + END_PADDING_MS;

    if (hasFullAudio && Number.isFinite(audioDuration) && audioDuration > 0) {
        const normalizedClockRate = Number.isFinite(clockRate) && clockRate > 0 ? clockRate : 1;
        return Math.max(paddedBeatmapLength, audioDuration / normalizedClockRate);
    }

    return paddedBeatmapLength;
};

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
