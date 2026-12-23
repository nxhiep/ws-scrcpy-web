import { expect, it } from 'vitest';
import { APP_CONFIG_DEFAULTS } from '../src/common/ConfigEvents.ts';

// The app drops githubOwner from config.json whenever it saves that file, so
// only the built-in default keeps an install updating from this fork.
it('updates from this fork by default', () => {
    expect(APP_CONFIG_DEFAULTS.githubOwner).toBe('nxhiep');
});
