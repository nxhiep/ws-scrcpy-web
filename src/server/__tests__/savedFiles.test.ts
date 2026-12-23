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
    const onPhone = (file: string) => path.join(root, 'sdcard', file);

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'saved-files-'));
        local = path.join(root, 'upload');
        fs.writeFileSync(local, 'new');
        fs.mkdirSync(onPhone(''));
        shell.mockReset().mockImplementation(async (_serial: string, command: string) => {
            if (/^(content|am) /.test(command)) return '';
            return execFileSync('sh', ['-c', command.replaceAll('/sdcard/', onPhone('/'))], {
                encoding: 'utf8',
                stdio: 'pipe',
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
            if (/^(content|am) /.test(command)) throw new Error('no such method');
            return run(serial, command);
        });
        await expect(saveToPhone(adb, 'SER', local, 'x.png')).resolves.toMatchObject({ name: 'x.png' });
        expect(shell.mock.calls.some(([, command]) => command.includes('scan_file'))).toBe(true);
    });
});
