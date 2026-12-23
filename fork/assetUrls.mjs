import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Adds a content version to the script and stylesheet addresses in index.html.
 * The file names never change, so a cache holding a wrong or old `bundle.js`
 * would otherwise keep serving it after an update.
 */
export function stampAssetUrls(html, distDir) {
    return ['bundle.js', 'bundle.css'].reduce((page, name) => {
        if (!page.includes(`"${name}"`)) throw new Error(`index.html does not load ${name}`);
        const version = createHash('sha256')
            .update(fs.readFileSync(path.join(distDir, name)))
            .digest('hex')
            .slice(0, 12);
        return page.replace(`"${name}"`, `"${name}?v=${version}"`);
    }, html);
}
