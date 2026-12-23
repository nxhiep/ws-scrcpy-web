import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { stampAssetUrls } from './assetUrls.mjs';

describe('stampAssetUrls', () => {
    const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
    const dist = (js) => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wsstamp-'));
        fs.writeFileSync(path.join(dir, 'bundle.js'), js);
        fs.writeFileSync(path.join(dir, 'bundle.css'), 'body{}');
        return dir;
    };

    it('gives the script and the stylesheet of the real page a version', () => {
        const out = stampAssetUrls(html, dist('a'));
        expect(out).toMatch(/<script src="bundle\.js\?v=[0-9a-f]{12}">/);
        expect(out).toMatch(/<link rel="stylesheet" href="bundle\.css\?v=[0-9a-f]{12}">/);
    });

    it('changes the address only when the content changes', () => {
        expect(stampAssetUrls(html, dist('a'))).toBe(stampAssetUrls(html, dist('a')));
        expect(stampAssetUrls(html, dist('a'))).not.toBe(stampAssetUrls(html, dist('b')));
    });

    it('fails the build when the page no longer names an asset', () => {
        expect(() => stampAssetUrls('<html></html>', dist('a'))).toThrow('bundle.js');
    });
});
