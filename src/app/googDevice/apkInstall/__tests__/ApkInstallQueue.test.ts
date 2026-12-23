import { describe, expect, it, vi } from 'vitest';
import { ApkInstallQueue, type ApkInstallState, type ApkPusher } from '../ApkInstallQueue';

const apk = (name: string, body = 'PK') => new File([body], name);
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A pusher whose pushes settle when the test says so. */
function setup() {
    const states: ApkInstallState[] = [];
    const pushes: { name: string; progress: (n: number) => void; ok: () => void; fail: (m: string) => void }[] = [];
    const dispose = vi.fn();
    const open = vi.fn(
        async (): Promise<ApkPusher> => ({
            push: (file, progress) =>
                new Promise<void>((ok, reject) =>
                    pushes.push({ name: file.name, progress, ok, fail: (m) => reject(new Error(m)) }),
                ),
            dispose,
        }),
    );
    const queue = new ApkInstallQueue(open, (state) => states.push(state));
    return { queue, states, pushes, open, dispose, last: () => states[states.length - 1] };
}

describe('ApkInstallQueue', () => {
    it('installs files one at a time in order, over one pusher it disposes at the end', async () => {
        const t = setup();
        t.queue.add([apk('a.apk'), apk('b.apk')]);
        await flush();
        expect(t.pushes.map((p) => p.name)).toEqual(['a.apk']);
        t.pushes[0]!.ok();
        await flush();
        expect(t.states).toContainEqual({ kind: 'done', fileName: 'a.apk' });
        expect(t.pushes.map((p) => p.name)).toEqual(['a.apk', 'b.apk']);
        expect(t.dispose).not.toHaveBeenCalled();
        t.pushes[1]!.ok();
        await flush();
        expect(t.last()).toEqual({ kind: 'done', fileName: 'b.apk' });
        expect(t.open).toHaveBeenCalledTimes(1);
        expect(t.dispose).toHaveBeenCalledTimes(1);
    });

    it('queues files dropped while another is installing', async () => {
        const t = setup();
        t.queue.add([apk('a.apk')]);
        await flush();
        t.queue.add([apk('b.apk')]);
        await flush();
        expect(t.pushes).toHaveLength(1);
        t.pushes[0]!.ok();
        await flush();
        expect(t.pushes[1]!.name).toBe('b.apk');
    });

    it('continues with the next file on a fresh pusher after a failure', async () => {
        const t = setup();
        t.queue.add([apk('a.apk'), apk('b.apk')]);
        await flush();
        t.pushes[0]!.fail('Mất kết nối');
        await flush();
        expect(t.states).toContainEqual({ kind: 'error', fileName: 'a.apk', message: 'Mất kết nối' });
        expect(t.pushes[1]!.name).toBe('b.apk');
        expect(t.open).toHaveBeenCalledTimes(2);
        expect(t.dispose).toHaveBeenCalledTimes(1);
    });

    it('reports a connection that cannot be opened', async () => {
        const t = setup();
        t.open.mockRejectedValueOnce(new Error('Mất kết nối'));
        t.queue.add([apk('a.apk')]);
        await flush();
        expect(t.last()).toEqual({ kind: 'error', fileName: 'a.apk', message: 'Mất kết nối' });
    });

    it.each([
        ['notes.txt', 'x', 'Chỉ nhận file .apk'],
        ['bundle.xapk', 'x', 'Chỉ nhận file .apk'],
        ['empty.apk', '', 'File rỗng'],
    ])('rejects %s without connecting', async (name, body, message) => {
        const t = setup();
        t.queue.add([apk(name, body)]);
        await flush();
        expect(t.states).toEqual([{ kind: 'error', fileName: name, message }]);
        expect(t.open).not.toHaveBeenCalled();
    });

    it('accepts .APK', async () => {
        const t = setup();
        t.queue.add([apk('A.APK')]);
        await flush();
        expect(t.pushes).toHaveLength(1);
    });

    it('reports whole percents, then installing once everything is sent', async () => {
        const t = setup();
        t.queue.add([apk('a.apk')]);
        await flush();
        t.pushes[0]!.progress(45.67);
        expect(t.last()).toEqual({ kind: 'uploading', fileName: 'a.apk', percent: 45 });
        t.pushes[0]!.progress(100);
        expect(t.last()).toEqual({ kind: 'installing', fileName: 'a.apk' });
    });

    it('stops everything on dispose', async () => {
        const t = setup();
        t.queue.add([apk('a.apk'), apk('b.apk')]);
        await flush();
        const seen = t.states.length;
        t.queue.dispose();
        expect(t.dispose).toHaveBeenCalledTimes(1);
        t.pushes[0]!.fail('Mất kết nối');
        await flush();
        expect(t.pushes).toHaveLength(1);
        expect(t.states).toHaveLength(seen);
    });

    it('disposes a pusher that finishes opening after dispose', async () => {
        const t = setup();
        t.queue.add([apk('a.apk')]);
        t.queue.dispose();
        await flush();
        expect(t.dispose).toHaveBeenCalledTimes(1);
        expect(t.pushes).toHaveLength(0);
    });
});
