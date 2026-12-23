import type { SavedFile } from '../../../common/SavedFile';

/** What happened to one dropped file. `id` tells files of the same name apart. */
export type DropState = { id: number; fileName: string } & (
    | { kind: 'queued' }
    | { kind: 'uploading'; percent: number }
    | { kind: 'installing' }
    | { kind: 'saving' }
    | { kind: 'done'; saved?: SavedFile }
    | { kind: 'error'; message: string }
);

export interface FilePusher {
    /**
     * Upload one file: an APK is installed, anything else is saved on the phone
     * and resolves with its place there. Rejects with an Error whose message is
     * for the user.
     */
    push(file: File, onProgress: (percent: number) => void): Promise<SavedFile | undefined>;
    dispose(): void;
}

/** The upload protocol carries the size in 32 bits. */
const TOO_LARGE = 2 ** 32;

export function isApk(file: File): boolean {
    return /\.apk$/i.test(file.name);
}

function refusal(file: File): string | undefined {
    if (file.size === 0) return 'File rỗng';
    if (file.size >= TOO_LARGE) return 'File quá lớn (tối đa 4 GB)';
    return undefined;
}

/** Handles dropped files one after another, connecting only while there is work. */
export class DropQueue {
    private readonly pending: { id: number; file: File }[] = [];
    private pusher: FilePusher | undefined;
    private lastId = 0;
    private running = false;
    private disposed = false;

    constructor(
        private readonly openPusher: () => Promise<FilePusher>,
        private readonly onState: (state: DropState) => void,
    ) {}

    public add(files: File[]): void {
        for (const file of files) {
            const id = ++this.lastId;
            const message = refusal(file);
            if (message) {
                this.report({ id, kind: 'error', fileName: file.name, message });
            } else {
                this.pending.push({ id, file });
                this.report({ id, kind: 'queued', fileName: file.name });
            }
        }
        if (!this.running) void this.run();
    }

    public dispose(): void {
        this.disposed = true;
        this.pending.length = 0;
        this.closePusher();
    }

    private async run(): Promise<void> {
        this.running = true;
        for (let next = this.pending.shift(); next; next = this.pending.shift()) {
            await this.deliver(next.id, next.file);
        }
        this.closePusher();
        this.running = false;
    }

    private async deliver(id: number, file: File): Promise<void> {
        const fileName = file.name;
        this.report({ id, kind: 'uploading', fileName, percent: 0 });
        try {
            if (!this.pusher) {
                const pusher = await this.openPusher();
                if (this.disposed) {
                    pusher.dispose();
                    return;
                }
                this.pusher = pusher;
            }
            const saved = await this.pusher.push(file, (percent) =>
                this.report(
                    percent >= 100
                        ? { id, kind: isApk(file) ? 'installing' : 'saving', fileName }
                        : { id, kind: 'uploading', fileName, percent: Math.floor(percent) },
                ),
            );
            this.report({ id, kind: 'done', fileName, ...(saved && { saved }) });
        } catch (error) {
            // The connection may be what broke: the next file gets a new one.
            this.closePusher();
            const message = error instanceof Error ? error.message : String(error);
            this.report({ id, kind: 'error', fileName, message });
        }
    }

    private closePusher(): void {
        this.pusher?.dispose();
        this.pusher = undefined;
    }

    private report(state: DropState): void {
        if (!this.disposed) this.onState(state);
    }
}
