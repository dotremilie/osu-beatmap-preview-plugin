/**
 * Access to beatconnect.io is an optional permission, so that updating the extension does not
 * disable it for existing users and nothing is sent there before they agree.
 */
import {isExtensionRuntime} from "./ExtensionRuntime.ts";

const BEATCONNECT_ACCESS = {origins: ["https://beatconnect.io/*"]};

interface PermissionsApi {
    contains(permissions: typeof BEATCONNECT_ACCESS): Promise<boolean>;
    request(permissions: typeof BEATCONNECT_ACCESS): Promise<boolean>;
}

// Read straight from the global: `request` only works while the click is still being handled,
// which rules out waiting for the polyfill to load first.
function getPermissionsApi(): PermissionsApi | undefined {
    const globalObj = globalThis as {
        browser?: { permissions?: PermissionsApi };
        chrome?: { permissions?: PermissionsApi };
    };

    return globalObj.browser?.permissions ?? globalObj.chrome?.permissions;
}

export async function hasBeatconnectAccess(): Promise<boolean> {
    if (!isExtensionRuntime()) {
        return true;
    }

    return await getPermissionsApi()?.contains(BEATCONNECT_ACCESS).catch(() => false) ?? false;
}

/** Must be called directly from a click handler. */
export function requestBeatconnectAccess(): Promise<boolean> {
    if (!isExtensionRuntime()) {
        return Promise.resolve(true);
    }

    const permissions = getPermissionsApi();
    return permissions
        ? permissions.request(BEATCONNECT_ACCESS).catch(error => {
            console.warn("Could not request access to beatconnect.io", error);
            return false;
        })
        : Promise.resolve(false);
}
