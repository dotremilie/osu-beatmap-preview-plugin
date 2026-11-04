export const SELECTED_MODS_STORAGE_KEY = "previewMods";

export const getStoredModBitwise = (storedValue: string | null): number => {
    if (storedValue === null) {
        return 0;
    }

    const bitwise = Number(storedValue);
    return Number.isSafeInteger(bitwise) && bitwise >= 0 ? bitwise : 0;
};
