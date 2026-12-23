import { describe, expect, it, vi } from 'vitest';
import type { SavedFile } from '../../../../common/SavedFile';
import { DropQueue, type DropState, type FilePusher } from '../DropQueue';

const apk = (name: string, body = 'PK') => new File([body], name);
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A pusher whose pushes settle when the test says so. */
function setup() {
    const states: DropState[] = [];
    const pushes: {
        name: string;
        progress: (n: number) => void;
        ok: (saved?: SavedFile) => void;
        fail: (m: string) => void;
    }[] = [];
    const dispose = vi.fn();
    const open = vi.fn(
        async (): Promise<FilePusher> => ({
            push: (file, progress) =>
                new Promise<SavedFile | undefined>((ok, reject) =>
                    pushes.push({ name: file.name, progress, ok, fail: (m) => reject(new Error(m)) }),
                ),
            dispose,
        }),
    );
    const queue = new DropQueue(open, (state) => states.push(state));
    return { queue, states, pushes, open, dispose, last: () => states[states.length - 1] };
}

describe('DropQueue', () => {
    it('installs files one at a time in order, over one pusher it disposes at the end', async () => {
        const t = setup();
        t.queue.add([apk('a.apk'), apk('b.apk')]);
        await flush();
        expect(t.pushes.map((p) => p.name)).toEqual(['a.apk']);
        t.pushes[0]!.ok();
        await flush();
        expect(t.states).toContainEqual({ id: 1, kind: 'done', fileName: 'a.apk' });
        expect(t.pushes.map((p) => p.name)).toEqual(['a.apk', 'b.apk']);
        expect(t.dispose).not.toHaveBeenCalled();
        t.pushes[1]!.ok();
        await flush();
        expect(t.last()).toEqual({ id: 2, kind: 'done', fileName: 'b.apk' });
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
        expect(t.states).toContainEqual({ id: 1, kind: 'error', fileName: 'a.apk', message: 'Mất kết nối' });
        expect(t.pushes[1]!.name).toBe('b.apk');
        expect(t.open).toHaveBeenCalledTimes(2);
        expect(t.dispose).toHaveBeenCalledTimes(1);
    });

    it('reports a connection that cannot be opened', async () => {
        const t = setup();
        t.open.mockRejectedValueOnce(new Error('Mất kết nối'));
        t.queue.add([apk('a.apk')]);
        await flush();
        expect(t.last()).toEqual({ id: 1, kind: 'error', fileName: 'a.apk', message: 'Mất kết nối' });
    });

    it('refuses an empty file without connecting', async () => {
        const t = setup();
        t.queue.add([apk('empty.png', '')]);
        await flush();
        expect(t.states).toEqual([{ id: 1, kind: 'error', fileName: 'empty.png', message: 'File rỗng' }]);
        expect(t.open).not.toHaveBeenCalled();
    });

    it('refuses a file the upload cannot carry (4 GB and up)', async () => {
        const t = setup();
        const huge = apk('phim.mkv');
        Object.defineProperty(huge, 'size', { value: 2 ** 32 });
        t.queue.add([huge]);
        expect(t.last()).toMatchObject({ kind: 'error', message: 'File quá lớn (tối đa 4 GB)' });
        expect(t.open).not.toHaveBeenCalled();
    });

    it('shows what waits, and tells two files of one name apart', async () => {
        const t = setup();
        t.queue.add([apk('a.apk'), apk('a.apk')]);
        await flush();
        expect(t.last()).toEqual({ id: 1, kind: 'uploading', fileName: 'a.apk', percent: 0 });
        expect(t.states).toContainEqual({ id: 2, kind: 'queued', fileName: 'a.apk' });
        t.queue.add([apk('a.apk', '')]);
        expect(t.last()).toMatchObject({ id: 3, kind: 'error' });
    });

    it('saves what is not an APK and reports where', async () => {
        const t = setup();
        t.queue.add([apk('ảnh.png'), apk('bundle.xapk')]);
        await flush();
        t.pushes[0]!.progress(100);
        expect(t.last()).toEqual({ id: 1, kind: 'saving', fileName: 'ảnh.png' });
        t.pushes[0]!.ok({ dir: 'Pictures', name: 'ảnh (1).png' });
        await flush();
        expect(t.states).toContainEqual({
            id: 1,
            kind: 'done',
            fileName: 'ảnh.png',
            saved: { dir: 'Pictures', name: 'ảnh (1).png' },
        });
        t.pushes[1]!.progress(100);
        expect(t.last()).toMatchObject({ id: 2, kind: 'saving' });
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
        expect(t.last()).toEqual({ id: 1, kind: 'uploading', fileName: 'a.apk', percent: 45 });
        t.pushes[0]!.progress(100);
        expect(t.last()).toEqual({ id: 1, kind: 'installing', fileName: 'a.apk' });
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
