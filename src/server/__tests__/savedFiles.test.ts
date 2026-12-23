import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdbClient } from '../AdbClient';
import { phoneTarget, saveToPhone } from '../goog-device/savedFiles';

describe('phoneTarget', () => {
    it.each([
        ['anh.JPG', 'Pictures', 'anh.JPG'],
        ['clip.mp4', 'Movies', 'clip.mp4'],
        ['báo cáo tháng 3.pdf', 'Download', 'báo cáo tháng 3.pdf'],
        ['khong-duoi', 'Download', 'khong-duoi'],
        ['../../data/x.png', 'Pictures', 'x.png'],
        ['a:b*c?"<>|\\d.txt', 'Download', 'a_b_c______d.txt'],
        ['dòng\nmới.txt', 'Download', 'dòng_mới.txt'],
        // A hidden .nomedia would empty the phone's gallery.
        ['.nomedia', 'Download', '_nomedia'],
        ['..', 'Download', '_'],
        ['', 'Download', 'file'],
        ['x. ', 'Download', 'x'],
    ])('%j goes to %s as %j', (given, dir, name) => {
        expect(phoneTarget(given)).toEqual({ dir, name });
    });

    it('composes the decomposed accents macOS sends', () => {
        expect(phoneTarget('ảnh.png'.normalize('NFD')).name).toBe('ảnh.png'.normalize('NFC'));
    });

    it('keeps the extension of a name too long for the phone', () => {
        const { name } = phoneTarget(`${'ế'.repeat(300)}.pdf`);
        expect(name.endsWith('.pdf')).toBe(true);
        expect(Buffer.byteLength(name)).toBeLessThanOrEqual(240);
        expect(name).not.toContain('\uFFFD');
    });
});

describe('saveToPhone', () => {
    let root: string;
    let local: string;
    /** A phone whose /sdcard is a local folder; commands run in a real sh. */
    const shell = vi.fn();
    const push = vi.fn();
    const adb = { shell, push } as unknown as AdbClient;
    const log = () => fs.readFileSync(path.join(root, 'log'), 'utf8');
    const setSdk = (sdk: number) => fs.writeFileSync(path.join(root, 'sdk'), String(sdk));
    const onPhone = (file: string) => path.join(root, 'sdcard', file);

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'saved-files-'));
        local = path.join(root, 'upload');
        fs.writeFileSync(local, 'new');
        fs.mkdirSync(onPhone(''));
        fs.mkdirSync(path.join(root, 'bin'));
        // content exits with 0 even when the provider refuses, as Android's does.
        for (const [name, script] of [
            ['getprop', `cat '${root}/sdk'`],
            ['content', `echo "content $*" >> '${root}/log'`],
            ['am', `echo "am $*" >> '${root}/log'`],
            // Android's find also prints what it deletes.
            ['find', `${execFileSync('which', ['find'], { encoding: 'utf8' }).trim()} "$@" -print`],
        ] as const) {
            fs.writeFileSync(path.join(root, 'bin', name), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
        }
        setSdk(34);
        shell.mockReset().mockImplementation(async (_serial: string, command: string) => {
            return execFileSync('sh', ['-c', command.replaceAll('/sdcard/', onPhone('/'))], {
                encoding: 'utf8',
                stdio: 'pipe',
                env: { ...process.env, PATH: `${root}/bin:${process.env['PATH']}` },
            }).trim();
        });
        push.mockReset().mockImplementation(async (_serial: string, from: string, to: string) => {
            fs.copyFileSync(from, to.replace('/sdcard/', onPhone('/')));
        });
    });
    afterEach(() => {
        fs.rmSync(root, { recursive: true, force: true });
    });

    it('stores the file and says where', async () => {
        await expect(saveToPhone(adb, 'SER', local, "Lan's ảnh $(id).png")).resolves.toEqual({
            dir: 'Pictures',
            name: "Lan's ảnh $(id).png",
        });
        expect(fs.readFileSync(onPhone("Pictures/Lan's ảnh $(id).png"), 'utf8')).toBe('new');
    });

    it('numbers the name instead of overwriting', async () => {
        fs.mkdirSync(onPhone('Download'));
        fs.writeFileSync(onPhone('Download/a.tar.gz'), 'old');
        fs.writeFileSync(onPhone('Download/a.tar (1).gz'), 'old');
        expect((await saveToPhone(adb, 'SER', local, 'a.tar.gz')).name).toBe('a.tar (2).gz');
        expect(fs.readFileSync(onPhone('Download/a.tar.gz'), 'utf8')).toBe('old');
        expect(fs.readFileSync(onPhone('Download/a.tar (1).gz'), 'utf8')).toBe('old');
    });

    it('gives two saves of one name at the same moment different names', async () => {
        const saved = await Promise.all([1, 2, 3].map(() => saveToPhone(adb, 'SER', local, 'x.pdf')));
        expect(new Set(saved.map(({ name }) => name)).size).toBe(3);
    });

    it.each([
        ['write failed: No space left on device', 'PHONE_NO_SPACE'],
        ['device offline', 'SAVE_FAILED'],
    ])('leaves no partial file when the push fails (%s)', async (stderr, code) => {
        push.mockImplementation(async (_serial: string, _from: string, to: string) => {
            fs.writeFileSync(to.replace('/sdcard/', onPhone('/')), 'ne');
            throw Object.assign(new Error('adb failed'), { cause: { stderr } });
        });
        await expect(saveToPhone(adb, 'SER', local, 'x.pdf')).rejects.toThrow(code);
        expect(fs.readdirSync(onPhone('Download'))).toEqual([]);
    });

    it('asks Android to index the file, and is saved even if that fails', async () => {
        const run = shell.getMockImplementation()!;
        shell.mockImplementation(async (serial: string, command: string) => {
            if (command.includes('scan_file')) throw new Error('no such method');
            return run(serial, command);
        });
        await expect(saveToPhone(adb, 'SER', local, 'x.png')).resolves.toMatchObject({ name: 'x.png' });
        expect(shell.mock.calls.some(([, command]) => command.includes('scan_file'))).toBe(true);
    });

    it('asks in the way the Android version understands', async () => {
        await saveToPhone(adb, 'SER', local, 'a#1.png');
        expect(log()).toMatch(/^content call .*--method scan_file .*Pictures\/a#1\.png\n$/);
        fs.rmSync(path.join(root, 'log'));
        setSdk(29);
        await saveToPhone(adb, 'SER', local, 'b#1.png');
        expect(log()).toMatch(/^am broadcast .*MEDIA_SCANNER_SCAN_FILE .*Pictures\/b%231\.png\n$/);
    });

    it('never opens the name on the phone for a file another browser saved meanwhile', async () => {
        // adb deletes its target before writing: the reserved name must not be it.
        push.mockImplementation(async (_serial: string, _from: string, to: string) => {
            expect(to).not.toBe('/sdcard/Download/x.pdf');
            expect(fs.existsSync(onPhone('Download/x.pdf'))).toBe(true);
            fs.writeFileSync(onPhone('Download/x.pdf'), 'theirs');
            throw new Error('adb failed');
        });
        await expect(saveToPhone(adb, 'SER', local, 'x.pdf')).rejects.toThrow('SAVE_FAILED');
        expect(fs.readFileSync(onPhone('Download/x.pdf'), 'utf8')).toBe('theirs');
        expect(fs.readdirSync(onPhone('Download'))).toEqual(['x.pdf']);
    });

    it('clears what an unplugged phone was left with, days later', async () => {
        fs.mkdirSync(onPhone('Download'));
        push.mockImplementationOnce(async (_serial: string, from: string, to: string) => {
            fs.copyFileSync(from, to.replace('/sdcard/', onPhone('/')));
            shell.mockRejectedValueOnce(new Error('device not found'));
            throw new Error('device not found');
        });
        await expect(saveToPhone(adb, 'SER', local, 'x.pdf')).rejects.toThrow('SAVE_FAILED');
        const old = new Date(Date.now() - 3 * 86_400_000);
        for (const name of fs.readdirSync(onPhone('Download'))) fs.utimesSync(onPhone(`Download/${name}`), old, old);
        fs.writeFileSync(onPhone('Download/.mine'), 'old');
        fs.utimesSync(onPhone('Download/.mine'), old, old);
        await saveToPhone(adb, 'SER', local, 'y.pdf');
        expect(fs.readdirSync(onPhone('Download')).filter((name) => name.startsWith('.'))).toEqual(['.mine']);
    });
});
