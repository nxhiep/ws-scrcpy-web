import { describe, expect, it } from 'vitest';
import { nextVersion, pickUpstream, shouldRelease } from './version.mjs';

describe('pickUpstream', () => {
    it('takes the highest stable version, compared as numbers', () => {
        expect(pickUpstream([{ tag_name: 'v0.5.9' }, { tag_name: 'v0.5.13' }, { tag_name: 'v0.6.0-beta.1' }])).toBe(
            'v0.5.13',
        );
    });
    // Upstream pulls a bad release by flagging it as a prerelease (docs/RELEASING.md).
    it('skips releases upstream has pulled, and drafts', () => {
        expect(
            pickUpstream([
                { tag_name: 'v0.5.14', prerelease: true },
                { tag_name: 'v0.5.15', draft: true },
                { tag_name: 'v0.5.13' },
            ]),
        ).toBe('v0.5.13');
    });
    it('refuses to guess when there is none', () => {
        expect(() => pickUpstream([])).toThrow();
    });
});

describe('nextVersion', () => {
    it.each([
        ['v0.5.13', [], '0.5.1301'],
        ['v0.5.13', ['v0.5.1301', 'v0.5.1309', 'v0.5.1401'], '0.5.1310'],
        ['v0.6.0', ['v0.5.1301'], '0.6.1'],
        ['v0.6.1', ['v0.6.1'], '0.6.101'],
    ])('%s after %j is %s', (upstream, released, expected) => {
        expect(nextVersion(upstream, released)).toBe(expected);
    });
    it('stops at 99 rather than running into the next upstream version', () => {
        expect(() => nextVersion('v0.5.13', ['v0.5.1399'])).toThrow();
    });
});

describe('shouldRelease', () => {
    it.each([
        ['schedule', 'v0.5.13', ['v0.5.1301'], false],
        ['schedule', 'v0.5.14', ['v0.5.1301'], true],
        ['push', 'v0.5.13', ['v0.5.1301'], true],
        ['workflow_dispatch', 'v0.5.13', ['v0.5.1301'], true],
    ])('%s with %s after %j: %s', (event, upstream, released, expected) => {
        expect(shouldRelease(event, upstream, released)).toBe(expected);
    });
});
