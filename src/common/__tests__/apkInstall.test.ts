import { describe, expect, it } from 'vitest';
import { extractInstallFailure } from '../apkInstall';

describe('extractInstallFailure', () => {
    it('takes the INSTALL_FAILED code out of adb output', () => {
        expect(
            extractInstallFailure(
                'adb: failed to install a.apk: Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE: Existing package x signatures do not match]',
            ),
        ).toBe('INSTALL_FAILED_UPDATE_INCOMPATIBLE');
    });

    it('takes the INSTALL_PARSE_FAILED code', () => {
        expect(extractInstallFailure('Failure [INSTALL_PARSE_FAILED_NO_CERTIFICATES: ...]')).toBe(
            'INSTALL_PARSE_FAILED_NO_CERTIFICATES',
        );
    });

    it('falls back to the last non-empty line when there is no code', () => {
        expect(extractInstallFailure('Performing Streamed Install\nadb: device offline\n')).toBe('adb: device offline');
    });

    it('answers INSTALL_UNKNOWN for no output', () => {
        expect(extractInstallFailure('')).toBe('INSTALL_UNKNOWN');
    });
});
