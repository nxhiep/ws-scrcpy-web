import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandControlMessage, FilePushState } from '../../app/controlMessage/CommandControlMessage';
import { FilePushResponseStatus } from '../../app/googDevice/filePush/FilePushResponseStatus';
import Protocol from '../../common/AdbProtocol';
import type { Multiplexer } from '../../packages/multiplexer/Multiplexer';
import { waitFor } from '../../testSupport/waitFor';
import { AdbClient } from '../AdbClient';
import { FilePushReader } from '../goog-device/filePush/FilePushReader';
import { FileListing } from '../goog-device/mw/FileListing';
import * as savedFiles from '../goog-device/savedFiles';

// AdbUtils reads the adb path from Config while it is being imported.
vi.mock('../Config', () => ({ Config: { getInstance: () => ({ adbPath: '/opt/adb/adb' }) } }));

/** The channel surface FilePushReader uses, recording what the browser would receive. */
class FakeChannel extends EventTarget {
    readonly OPEN = 1;
    readonly CLOSING = 2;
    readonly CLOSED = 3;
    readyState = 1;
    readonly codes: number[] = [];
    pushId = -1;
    /** What followed the status in the last answer. */
    detail = '';
    closed?: { code?: number | undefined; reason?: string | undefined };

    send(data: Buffer): void {
        const code = data.readInt8(2);
        if (code === FilePushResponseStatus.NEW_PUSH_ID) this.pushId = data.readInt16BE(0);
        this.codes.push(code);
        this.detail = data.subarray(3).toString('utf8');
    }
    close(code?: number, reason?: string): void {
        if (this.readyState === this.CLOSED) return;
        this.readyState = this.CLOSED;
        this.closed = { code, reason };
    }
    /** The browser went away. */
    drop(): void {
        this.readyState = this.CLOSED;
        this.dispatchEvent(new Event('close'));
    }
    message(params: Parameters<typeof CommandControlMessage.createPushFileCommand>[0]): void {
        const bytes = CommandControlMessage.createPushFileCommand(params).toUint8Array();
        this.dispatchEvent(new MessageEvent('message', { data: Uint8Array.from(bytes).buffer }));
    }
    upload(fileName: string, chunks: string[]): void {
        this.message({ id: 0, state: FilePushState.NEW });
        const id = this.pushId;
        this.message({ id, state: FilePushState.START, fileName, fileSize: chunks.join('').length });
        for (const chunk of chunks) {
            this.message({ id, state: FilePushState.APPEND, chunk: new TextEncoder().encode(chunk) });
        }
    }
    finish(): void {
        this.message({ id: this.pushId, state: FilePushState.FINISH });
    }
}

// A folder of its own: other test files upload at the same time.
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'file-push-'));
for (const name of ['TMPDIR', 'TEMP', 'TMP']) vi.stubEnv(name, temp);
afterAll(() => {
    vi.unstubAllEnvs();
    fs.rmSync(temp, { recursive: true, force: true });
});
const leftovers = () => fs.readdirSync(os.tmpdir()).filter((name) => /^(apk_install|adb_push)_/.test(name));

describe('FilePushReader in install mode', () => {
    let channel: FakeChannel;
    const install = vi.spyOn(AdbClient.prototype, 'install');
    const push = vi.spyOn(AdbClient.prototype, 'push');
    let before: string[];

    beforeEach(() => {
        before = leftovers();
        channel = new FakeChannel();
        install.mockReset().mockResolvedValue(undefined);
        push.mockReset().mockResolvedValue(undefined);
    });
    afterEach(() => {
        for (const name of leftovers()) {
            if (!before.includes(name)) fs.rmSync(path.join(os.tmpdir(), name), { force: true });
        }
    });
    const open = (mode?: 'push' | 'install') => FilePushReader.handle('SER', channel as unknown as WebSocket, mode);
    const newFiles = () => leftovers().filter((name) => !before.includes(name));

    it('installs the received bytes and answers NO_ERROR', async () => {
        let bytes = '';
        install.mockImplementation(async (_serial, file) => {
            bytes = fs.readFileSync(file, 'utf8');
        });
        open('install');
        channel.upload('app.apk', ['PK-one', '-two']);
        const answered = channel.codes.length;
        channel.finish();
        await waitFor(() => expect(channel.codes.length > answered).toBe(true));
        expect(channel.codes[channel.codes.length - 1]).toBe(FilePushResponseStatus.NO_ERROR);
        expect(install).toHaveBeenCalledWith('SER', expect.stringMatching(/\.apk$/));
        expect(bytes).toBe('PK-one-two');
        expect(push).not.toHaveBeenCalled();
    });

    it('ignores the client file name when naming the temp file', async () => {
        open('install');
        channel.upload('../../x y;.apk', ['PK']);
        channel.finish();
        await waitFor(() => expect(install.mock.calls.length > 0).toBe(true));
        const file = install.mock.calls[0]![1];
        expect(path.dirname(file)).toBe(path.resolve(os.tmpdir()));
        expect(path.basename(file)).toMatch(/^apk_install_\d+_\d+\.apk$/);
    });

    it('closes with 4012 and the install code on failure', async () => {
        install.mockRejectedValue(new Error('INSTALL_FAILED_UPDATE_INCOMPATIBLE'));
        open('install');
        channel.upload('app.apk', ['PK']);
        channel.finish();
        await waitFor(() => expect(channel.closed !== undefined).toBe(true));
        expect(channel.closed).toEqual({ code: 4012, reason: 'INSTALL_FAILED_UPDATE_INCOMPATIBLE' });
    });

    it.each([
        ['success', () => install.mockResolvedValue(undefined)],
        ['failure', () => install.mockRejectedValue(new Error('INSTALL_FAILED_INVALID_APK'))],
    ])('deletes the temp file after %s', async (_name, arrange) => {
        arrange();
        open('install');
        channel.upload('app.apk', ['PK']);
        await waitFor(() => expect(newFiles().length === 1).toBe(true));
        channel.finish();
        await waitFor(() => expect(channel.closed !== undefined).toBe(true));
        expect(newFiles()).toEqual([]);
    });

    it('deletes the temp file when the channel closes mid-upload', async () => {
        open('install');
        channel.upload('app.apk', ['PK']);
        await waitFor(() => expect(newFiles().length === 1).toBe(true));
        channel.drop();
        expect(newFiles()).toEqual([]);
        expect(install).not.toHaveBeenCalled();
    });

    it('does not install when the channel closes before the file is fully written', async () => {
        open('install');
        channel.upload('app.apk', ['PK']);
        channel.finish();
        channel.drop();
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(install).not.toHaveBeenCalled();
        expect(newFiles()).toEqual([]);
    });

    it('keeps the temp file until install settles when the channel closes during install', async () => {
        let settle = () => {};
        install.mockImplementation(() => new Promise<void>((resolve) => (settle = resolve)));
        open('install');
        channel.upload('app.apk', ['PK']);
        channel.finish();
        await waitFor(() => expect(install.mock.calls.length > 0).toBe(true));
        channel.drop();
        expect(newFiles()).toHaveLength(1);
        settle();
        await waitFor(() => expect(newFiles().length === 0).toBe(true));
    });

    it.each([
        ['ENOSPC', 4000 - FilePushResponseStatus.ERROR_NO_SPACE],
        ['EIO', 4000 - FilePushResponseStatus.ERROR_FAILED_TO_WRITE],
    ])('reports a temp write error (%s) instead of crashing', async (code, closeCode) => {
        const reader = open('install');
        channel.upload('app.apk', ['PK']);
        const stream = (reader as unknown as { writeStream: fs.WriteStream }).writeStream;
        stream.destroy(Object.assign(new Error(code), { code }));
        await waitFor(() => expect(channel.closed !== undefined).toBe(true));
        expect(channel.closed?.code).toBe(closeCode);
        expect(install).not.toHaveBeenCalled();
        expect(newFiles()).toEqual([]);
    });

    it.each(['install', 'push'] as const)('delivers nothing when the last write fails (%s)', async (mode) => {
        const reader = open(mode);
        channel.upload('app.apk', ['PK-one', '-two']);
        const stream = (reader as unknown as { writeStream: fs.WriteStream }).writeStream;
        const fail = (done: (error: Error) => void) => done(Object.assign(new Error('full'), { code: 'ENOSPC' }));
        stream._write = (_chunk, _encoding, done) => fail(done);
        stream._writev = (_chunks, done) => fail(done);
        channel.finish();
        await waitFor(() => expect(channel.closed !== undefined).toBe(true));
        expect(channel.closed?.code).toBe(4000 - FilePushResponseStatus.ERROR_NO_SPACE);
        expect(install).not.toHaveBeenCalled();
        expect(push).not.toHaveBeenCalled();
        expect(newFiles()).toEqual([]);
    });

    it('still pushes in the default mode', async () => {
        open();
        channel.upload('/sdcard/app.apk', ['PK']);
        channel.finish();
        await waitFor(() => expect(push.mock.calls.length > 0).toBe(true));
        expect(push).toHaveBeenCalledWith('SER', expect.any(String), '/sdcard/app.apk');
        expect(install).not.toHaveBeenCalled();
    });

    describe('in save mode', () => {
        const save = vi.spyOn(savedFiles, 'saveToPhone');
        const saveChannel = () => {
            const handle = FileListing as unknown as {
                handleNewChannel(serial: string, channel: Multiplexer, data: ArrayBuffer): void;
            };
            const command = new TextEncoder().encode(Protocol.SAVE);
            handle.handleNewChannel('SER', channel as unknown as Multiplexer, Uint8Array.from(command).buffer);
        };

        it('saves the upload and answers with the place it chose', async () => {
            save.mockResolvedValue({ dir: 'Pictures', name: 'ảnh (1).png' });
            saveChannel();
            channel.upload('/ảnh.png', ['PNG']);
            channel.finish();
            await waitFor(() => expect(channel.closed !== undefined).toBe(true));
            expect(save).toHaveBeenCalledWith(expect.any(AdbClient), 'SER', expect.any(String), '/ảnh.png');
            expect(channel.codes[channel.codes.length - 1]).toBe(FilePushResponseStatus.NO_ERROR);
            expect(JSON.parse(channel.detail)).toEqual({ dir: 'Pictures', name: 'ảnh (1).png' });
            expect(install).not.toHaveBeenCalled();
            expect(push).not.toHaveBeenCalled();
            expect(newFiles()).toEqual([]);
        });

        it('closes with the reason when saving fails', async () => {
            save.mockRejectedValue(new Error('PHONE_NO_SPACE'));
            saveChannel();
            channel.upload('/a.png', ['PNG']);
            channel.finish();
            await waitFor(() => expect(channel.closed !== undefined).toBe(true));
            expect(channel.closed).toEqual({ code: 4012, reason: 'PHONE_NO_SPACE' });
            expect(newFiles()).toEqual([]);
        });
    });

    it('is what the INST command on the file channel opens', async () => {
        const handle = FileListing as unknown as {
            handleNewChannel(serial: string, channel: Multiplexer, data: ArrayBuffer): void;
        };
        const command = new TextEncoder().encode(Protocol.INST);
        handle.handleNewChannel('SER', channel as unknown as Multiplexer, Uint8Array.from(command).buffer);
        channel.upload('app.apk', ['PK']);
        channel.finish();
        await waitFor(() => expect(install.mock.calls.length > 0).toBe(true));
        expect(push).not.toHaveBeenCalled();
    });
});
