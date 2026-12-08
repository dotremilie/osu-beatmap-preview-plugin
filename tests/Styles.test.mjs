import assert from "node:assert/strict";
import {readdirSync, readFileSync} from "node:fs";
import test from "node:test";

// Tailwind 4.1.3 minifies utilities such as `-translate-x-4` into a declaration that Firefox-based
// browsers drop, leaving the element where it was. Write `translate-x-[-1rem]` instead.
test("sources avoid negative translate utilities", () => {
    const root = new URL("../src/", import.meta.url);
    const offenders = readdirSync(root, {recursive: true})
        .map(file => file.replaceAll("\\", "/"))
        .filter(file => /\.tsx?$/.test(file))
        .flatMap(file => (readFileSync(new URL(file, root), "utf8")
            .match(/(?<=[\s"'`:])-translate-[xy]-[^\s"'`]+/g) ?? [])
            .map(utility => `${file}: ${utility}`));

    assert.deepEqual(offenders, []);
});
