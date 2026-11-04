import {readFile} from "node:fs/promises";

const required = [
    "CWS_CLIENT_ID",
    "CWS_CLIENT_SECRET",
    "CWS_REFRESH_TOKEN",
    "CWS_PUBLISHER_ID",
    "CWS_EXTENSION_ID",
];

for (const name of required) {
    if (!process.env[name]) {
        throw new Error(`${name} must be configured.`);
    }
}

const packagePath = process.argv[2];
if (!packagePath) {
    throw new Error("Pass the built extension ZIP path.");
}

const item = `publishers/${encodeURIComponent(process.env.CWS_PUBLISHER_ID)}/items/${encodeURIComponent(process.env.CWS_EXTENSION_ID)}`;
const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
        client_id: process.env.CWS_CLIENT_ID,
        client_secret: process.env.CWS_CLIENT_SECRET,
        refresh_token: process.env.CWS_REFRESH_TOKEN,
        grant_type: "refresh_token",
    }),
});

if (!tokenResponse.ok) {
    throw new Error(`Chrome Web Store authentication failed: HTTP ${tokenResponse.status}`);
}

const {access_token: accessToken} = await tokenResponse.json();
if (!accessToken) {
    throw new Error("Chrome Web Store authentication returned no access token.");
}

const request = async (url, options = {}) => {
    const response = await fetch(url, {
        ...options,
        headers: {Authorization: `Bearer ${accessToken}`, ...options.headers},
    });
    const body = await response.text();

    if (!response.ok) {
        throw new Error(`Chrome Web Store request failed: HTTP ${response.status}: ${body}`);
    }

    return body ? JSON.parse(body) : {};
};

const upload = await request(`https://chromewebstore.googleapis.com/upload/v2/${item}:upload`, {
    method: "POST",
    headers: {"Content-Type": "application/zip"},
    body: await readFile(packagePath),
});

let uploadState = upload.uploadState;
for (let attempt = 0; uploadState === "IN_PROGRESS" && attempt < 30; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 10000));
    const status = await request(`https://chromewebstore.googleapis.com/v2/${item}:fetchStatus`);
    uploadState = status.lastAsyncUploadState;
}

if (uploadState !== "SUCCEEDED") {
    throw new Error(`Chrome Web Store upload did not succeed: ${uploadState ?? "unknown state"}`);
}

const published = await request(`https://chromewebstore.googleapis.com/v2/${item}:publish`, {
    method: "POST",
});
console.log(`Chrome Web Store submission state: ${published.state ?? "submitted"}`);
