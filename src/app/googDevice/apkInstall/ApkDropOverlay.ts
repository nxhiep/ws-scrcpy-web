import { DragAndDropHandler, type DragEventListener } from '../DragAndDropHandler';
import type { ApkInstallQueue, ApkInstallState } from './ApkInstallQueue';

const DONE_VISIBLE_MS = 4_000;

function stateText(state: ApkInstallState): string {
    switch (state.kind) {
        case 'uploading':
            return `${state.fileName}: Đang tải ${state.percent}%`;
        case 'installing':
            return `${state.fileName}: Đang cài…`;
        case 'done':
            return `✓ Đã cài ${state.fileName}`;
        case 'error':
            return `${state.fileName}: ${state.message}`;
    }
}

/** Drop an APK on the live picture to install it; progress and results show over the picture. */
export class ApkDropOverlay implements DragEventListener {
    private readonly element = document.createElement('div');
    private readonly hint = document.createElement('div');
    /** The row of each file still in progress; finished rows are on their own. */
    private readonly active = new Map<string, HTMLElement>();
    private readonly queue: Pick<ApkInstallQueue, 'add' | 'dispose'>;
    /** Entering a child fires before leaving its parent, so count instead of toggling. */
    private entered = 0;

    constructor(
        private readonly video: HTMLElement,
        createQueue: (onState: (state: ApkInstallState) => void) => Pick<ApkInstallQueue, 'add' | 'dispose'>,
    ) {
        this.element.className = 'stream-apk-overlay';
        this.hint.className = 'stream-apk-hint';
        this.hint.textContent = 'Thả APK để cài';
        this.hint.hidden = true;
        this.element.appendChild(this.hint);
        video.appendChild(this.element);
        this.queue = createQueue((state) => this.show(state));
        DragAndDropHandler.addEventListener(this);
    }

    public getElement(): HTMLElement {
        return this.video;
    }

    public onDragEnter(): boolean {
        this.setEntered(this.entered + 1);
        return true;
    }

    public onDragLeave(): boolean {
        this.setEntered(Math.max(0, this.entered - 1));
        return true;
    }

    public onFilesDrop(files: File[]): boolean {
        this.setEntered(0);
        if (files.length) this.queue.add(files);
        return true;
    }

    public dispose(): void {
        DragAndDropHandler.removeEventListener(this);
        this.queue.dispose();
        this.element.remove();
    }

    private setEntered(count: number): void {
        this.entered = count;
        this.hint.hidden = count === 0;
    }

    private show(state: ApkInstallState): void {
        const row = this.active.get(state.fileName) ?? this.addRow();
        row.className = `stream-apk-row ${state.kind}`;
        // A file name is somebody else's text: never markup.
        row.querySelector('span')!.textContent = stateText(state);
        if (state.kind === 'done' || state.kind === 'error') {
            this.active.delete(state.fileName);
            if (state.kind === 'done') setTimeout(() => row.remove(), DONE_VISIBLE_MS);
            else row.appendChild(this.closeButton(row));
        } else {
            this.active.set(state.fileName, row);
        }
    }

    private addRow(): HTMLElement {
        const row = document.createElement('div');
        row.appendChild(document.createElement('span'));
        this.element.appendChild(row);
        return row;
    }

    private closeButton(row: HTMLElement): HTMLButtonElement {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = '✕';
        button.setAttribute('aria-label', 'Đóng');
        button.addEventListener('click', () => row.remove());
        return button;
    }
}
