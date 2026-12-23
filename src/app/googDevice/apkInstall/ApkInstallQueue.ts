export type ApkInstallState =
    | { kind: 'uploading'; fileName: string; percent: number }
    | { kind: 'installing'; fileName: string }
    | { kind: 'done'; fileName: string }
    | { kind: 'error'; fileName: string; message: string };

export interface ApkPusher {
    /** Upload and install one APK. Rejects with an Error whose message is for the user. */
    push(file: File, onProgress: (percent: number) => void): Promise<void>;
    dispose(): void;
}

function refusal(file: File): string | undefined {
    if (!/\.apk$/i.test(file.name)) return 'Chỉ nhận file .apk';
    if (file.size === 0) return 'File rỗng';
    return undefined;
}

/** Installs dropped APKs one after another, connecting only while there is work. */
export class ApkInstallQueue {
    private readonly pending: File[] = [];
    private pusher: ApkPusher | undefined;
    private running = false;
    private disposed = false;

    constructor(
        private readonly openPusher: () => Promise<ApkPusher>,
        private readonly onState: (state: ApkInstallState) => void,
    ) {}

    public add(files: File[]): void {
        for (const file of files) {
            const message = refusal(file);
            if (message) {
                this.report({ kind: 'error', fileName: file.name, message });
            } else {
                this.pending.push(file);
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
        for (let file = this.pending.shift(); file; file = this.pending.shift()) {
            await this.install(file);
        }
        this.closePusher();
        this.running = false;
    }

    private async install(file: File): Promise<void> {
        const fileName = file.name;
        this.report({ kind: 'uploading', fileName, percent: 0 });
        try {
            if (!this.pusher) {
                const pusher = await this.openPusher();
                if (this.disposed) {
                    pusher.dispose();
                    return;
                }
                this.pusher = pusher;
            }
            await this.pusher.push(file, (percent) =>
                this.report(
                    percent >= 100
                        ? { kind: 'installing', fileName }
                        : { kind: 'uploading', fileName, percent: Math.floor(percent) },
                ),
            );
            this.report({ kind: 'done', fileName });
        } catch (error) {
            // The connection may be what broke: the next file gets a new one.
            this.closePusher();
            this.report({ kind: 'error', fileName, message: error instanceof Error ? error.message : String(error) });
        }
    }

    private closePusher(): void {
        this.pusher?.dispose();
        this.pusher = undefined;
    }

    private report(state: ApkInstallState): void {
        if (!this.disposed) this.onState(state);
    }
}
