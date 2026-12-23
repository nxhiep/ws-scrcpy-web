// @vitest-environment jsdom
import { Blob as NodeBlob, File as NodeFile } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../server/Config', () => ({ Config: { getInstance: () => ({ adbPath: '/opt/adb/adb' }) } }));

import { Multiplexer } from '../../../../packages/multiplexer/Multiplexer';
import { AdbClient } from '../../../../server/AdbClient';
import { FileListing } from '../../../../server/goog-device/mw/FileListing';
import * as savedFiles from '../../../../server/goog-device/savedFiles';
import { waitFor } from '../../../../testSupport/waitFor';
import { ManagerClient } from '../../../client/ManagerClient';
import { openDropChannel } from '../openDropChannel';

/** Two ends of an in-memory WebSocket, so the real client talks to the real server code. */
class LoopSocket extends EventTarget {
    static last: LoopSocket;
    readonly CONNECTING = 0;
    readonly OPEN = 1;
    readyState = 0;
    binaryType = 'arraybuffer';
    peer!: LoopSocket;
    constructor(readonly url = '') {
        super();
        if (url) LoopSocket.last = this;
    }
    send(data: Uint8Array | ArrayBuffer): void {
        const copy = Uint8Array.from(data instanceof Uint8Array ? data : new Uint8Array(data)).buffer;
        queueMicrotask(() => this.peer.dispatchEvent(new MessageEvent('message', { data: copy })));
    }
    close(): void {
        this.fail(1000);
    }
    fail(code = 1006): void {
        for (const end of [this, this.peer]) {
            if (!end || end.readyState === 3) continue;
            end.readyState = 3;
            end.dispatchEvent(new CloseEvent('close', { code, wasClean: code === 1000 }));
        }
    }
    connect(): Multiplexer {
        this.peer = new LoopSocket();
        this.peer.peer = this;
        this.peer.readyState = 1;
        const server = Multiplexer.wrap(this.peer as unknown as WebSocket);
        server.on('channel', ({ channel, data }) => {
            fsChannel = channel;
            const code = new TextDecoder().decode(data.slice(0, 4));
            FileListing.processChannel(channel, code, data.slice(4));
        });
        this.readyState = 1;
        this.dispatchEvent(new Event('open'));
        return server;
    }
}
let fsChannel: Multiplexer;

describe('openDropChannel', () => {
    const install = vi.spyOn(AdbClient.prototype, 'install');
    const push = vi.spyOn(AdbClient.prototype, 'push');
    beforeEach(() => {
        ManagerClient.sockets.clear();
        install.mockReset().mockResolvedValue(undefined);
        push.mockReset().mockResolvedValue(undefined);
        vi.stubGlobal('WebSocket', LoopSocket);
        // jsdom's Blob cannot be streamed, a browser's can.
        vi.stubGlobal('Blob', NodeBlob);
        vi.stubGlobal('File', NodeFile);
    });
    /** An install that waits for a tap on the phone, until the test is over. */
    let tap = () => {};
    const waitForPhone = () => new Promise<void>((resolve) => (tap = resolve));
    afterEach(async () => {
        vi.useRealTimers();
        // The server deletes its temp file once the install settles.
        tap();
        await new Promise((resolve) => setTimeout(resolve, 0));
        vi.unstubAllGlobals();
    });
    async function connected() {
        const opening = openDropChannel('SER', {});
        LoopSocket.last.connect();
        return opening;
    }
    const apk = () => new File(['PK-data'], '-app.apk');

    it('sends the file to be installed on the device, not stored', async () => {
        const pusher = await connected();
        const progress: number[] = [];
        await pusher.push(apk(), (percent) => progress.push(percent));
        expect(install).toHaveBeenCalledWith('SER', expect.stringMatching(/\.apk$/));
        expect(push).not.toHaveBeenCalled();
        expect(progress[progress.length - 1]).toBe(100);
        pusher.dispose();
    });

    it('has any other file saved, and learns where', async () => {
        const save = vi.spyOn(savedFiles, 'saveToPhone').mockResolvedValue({ dir: 'Pictures', name: 'ảnh (1).png' });
        const pusher = await connected();
        await expect(pusher.push(new File(['PNG'], 'ảnh.png'), () => {})).resolves.toEqual({
            dir: 'Pictures',
            name: 'ảnh (1).png',
        });
        expect(save).toHaveBeenCalledWith(expect.any(AdbClient), 'SER', expect.any(String), '/ảnh.png');
        await expect(pusher.push(apk(), () => {})).resolves.toBeUndefined();
        expect(install).toHaveBeenCalledTimes(1);

        save.mockRejectedValueOnce(new Error('PHONE_NO_SPACE'));
        await expect(pusher.push(new File(['PNG'], 'b.png'), () => {})).rejects.toThrow('Điện thoại hết bộ nhớ.');
        pusher.dispose();
    });

    it('says the phone may have the file when the socket ends while it is saved', async () => {
        let saved = () => {};
        const save = vi
            .spyOn(savedFiles, 'saveToPhone')
            .mockImplementation(
                () => new Promise((resolve) => (saved = () => resolve({ dir: 'Download', name: 'a' }))),
            );
        const pusher = await connected();
        const outcome = expect(pusher.push(new File(['x'], 'a.pdf'), () => {})).rejects.toThrow(
            /^Mất kết nối khi đang lưu\. Kiểm tra trên điện thoại\.$/,
        );
        await waitFor(() => expect(save).toHaveBeenCalled());
        LoopSocket.last.fail();
        await outcome;
        saved();
    });

    it('explains an install failure and can push again', async () => {
        const pusher = await connected();
        install.mockRejectedValueOnce(new Error('INSTALL_FAILED_VERSION_DOWNGRADE'));
        await expect(pusher.push(apk(), () => {})).rejects.toThrow(
            'Điện thoại đang có bản mới hơn. [INSTALL_FAILED_VERSION_DOWNGRADE]',
        );
        await expect(pusher.push(apk(), () => {})).resolves.toBeUndefined();
        pusher.dispose();
    });

    it.each([1006, 1000])(
        'says the phone may still be installing when the socket ends (%i) mid-install',
        async (code) => {
            install.mockImplementation(waitForPhone);
            const pusher = await connected();
            const pushing = pusher.push(apk(), () => {});
            const outcome = expect(pushing).rejects.toThrow(/^Mất kết nối khi đang cài\. Kiểm tra trên điện thoại\.$/);
            await waitFor(() => expect(install).toHaveBeenCalled());
            LoopSocket.last.fail(code);
            await outcome;
        },
    );

    it('reports a socket lost during the upload', async () => {
        const pusher = await connected();
        const outcome = expect(pusher.push(apk(), () => {})).rejects.toThrow(/^Mất kết nối$/);
        LoopSocket.last.fail();
        await outcome;
        await expect(pusher.push(apk(), () => {})).rejects.toThrow(/^Mất kết nối$/);
    });

    it('fails a file the browser cannot read instead of waiting forever', async () => {
        const pusher = await connected();
        vi.spyOn(Response.prototype, 'blob').mockRejectedValueOnce(new Error('gone'));
        await expect(pusher.push(apk(), () => {})).rejects.toThrow(
            'Không đọc được file. Nếu là thư mục, hãy nén lại trước. [gone]',
        );
        expect(install).not.toHaveBeenCalled();
        pusher.dispose();
    });

    it('rejects when the socket never opens', async () => {
        const opening = openDropChannel('SER', {});
        LoopSocket.last.fail();
        await expect(opening).rejects.toThrow(/^Mất kết nối$/);
    });

    it('connects anew while the socket it closed is still closing', async () => {
        const first = await connected();
        const closing = LoopSocket.last;
        // A real socket reports its end only after the other side has answered.
        closing.close = () => {
            closing.readyState = 2;
        };
        first.dispose();
        await waitFor(() => expect(closing.readyState).toBe(2));
        const second = await connected();
        expect(LoopSocket.last).not.toBe(closing);
        closing.fail(1000);
        await expect(second.push(apk(), () => {})).resolves.toBeUndefined();
        expect([...ManagerClient.sockets.values()]).toHaveLength(1);
        second.dispose();
    });

    it('reuses the page socket and leaves it open for its other users', async () => {
        const first = await connected();
        const root = [...ManagerClient.sockets.values()][0]!;
        root.createChannel(new TextEncoder().encode('OTHR'));
        const socket = LoopSocket.last;
        first.dispose();
        const second = await openDropChannel('SER', {});
        expect(LoopSocket.last).toBe(socket);
        second.dispose();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(socket.readyState).toBe(1);
    });

    // Cloudflare drops a WebSocket that is silent for 100 s, and an install can
    // sit that long waiting for a tap on the phone.
    it('keeps the socket busy while an install is pending', async () => {
        install.mockImplementation(waitForPhone);
        const pusher = await connected();
        const seen = vi.fn();
        fsChannel.addEventListener('message', seen);
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
        const outcome = pusher.push(apk(), () => {}).catch(() => {});
        await waitFor(() => expect(install).toHaveBeenCalled());
        const before = seen.mock.calls.length;
        vi.advanceTimersByTime(90_000);
        await Promise.resolve();
        expect(seen.mock.calls.length - before).toBe(3);
        pusher.dispose();
        await outcome;
        expect(vi.getTimerCount()).toBe(0);
    });
});
