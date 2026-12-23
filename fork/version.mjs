#!/usr/bin/env node
// Which upstream release this fork builds next, and under what version.
// Upstream X.Y.Z becomes X.Y.(Z*100+n), so every fork build outranks the
// upstream release it contains and the next upstream release outranks them all.
//
// CLI (fork-release.yml): node fork/version.mjs <event> <upstream.jsonl> <fork-tags.txt>
// prints the job outputs.

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

function parse(tag) {
    const match = /^v(\d+)\.(\d+)\.(\d+)$/.exec(tag);
    return match ? match.slice(1).map(Number) : null;
}

function compare(a, b) {
    return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

/** The build numbers (n) already released for this upstream version. */
function builds([major, minor, patch], forkTags) {
    return forkTags
        .map(parse)
        .filter((v) => v && v[0] === major && v[1] === minor && Math.floor(v[2] / 100) === patch)
        .map((v) => v[2] % 100);
}

export function pickUpstream(releases) {
    const versions = releases
        .filter((release) => !release.draft && !release.prerelease)
        .map((release) => parse(release.tag_name))
        .filter(Boolean)
        .sort(compare);
    if (!versions.length) throw new Error('no stable upstream release found');
    return `v${versions[versions.length - 1].join('.')}`;
}

export function nextVersion(upstreamTag, forkTags) {
    const upstream = parse(upstreamTag);
    if (!upstream) throw new Error(`not a stable version tag: ${upstreamTag}`);
    const n = Math.max(0, ...builds(upstream, forkTags)) + 1;
    if (n > 99) throw new Error(`${upstreamTag} already has 99 fork builds`);
    return `${upstream[0]}.${upstream[1]}.${upstream[2] * 100 + n}`;
}

/** The daily run only acts on a new upstream release; a push or a manual run always builds. */
export function shouldRelease(event, upstreamTag, forkTags) {
    return event !== 'schedule' || builds(parse(upstreamTag), forkTags).length === 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const [event, upstreamFile, forkFile] = process.argv.slice(2);
    const lines = (file) => readFileSync(file, 'utf8').split('\n').filter(Boolean);
    const upstream = pickUpstream(lines(upstreamFile).map((line) => JSON.parse(line)));
    const forkTags = lines(forkFile);
    console.log(`upstream=${upstream}`);
    console.log(`version=${nextVersion(upstream, forkTags)}`);
    console.log(`release=${shouldRelease(event, upstream, forkTags)}`);
}
