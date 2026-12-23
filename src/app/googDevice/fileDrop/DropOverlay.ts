import { DragAndDropHandler, type DragEventListener } from '../DragAndDropHandler';
import type { DropQueue, DropState } from './DropQueue';

const INSTALLED_VISIBLE_MS = 4_000;
/** Longer: the row is the only place that says where the file went. */
const SAVED_VISIBLE_MS = 15_000;
const MAX_DONE_ROWS = 5;

function stateText(state: Exclude<DropState, { kind: 'queued' }>): string {
    switch (state.kind) {
        case 'uploading':
            return `${state.fileName}: Đang tải ${state.percent}%`;
        case 'installing':
            return `${state.fileName}: Đang cài…`;
        case 'saving':
            return `${state.fileName}: Đang lưu…`;
        case 'done':
            return state.saved ? `✓ Đã lưu ${state.saved.name} vào ${state.saved.dir}` : `✓ Đã cài ${state.fileName}`;
        case 'error':
            return `${state.fileName}: ${state.message}`;
    }
}

function createRow(): HTMLElement {
    const row = document.createElement('div');
    row.className = 'stream-drop-row';
    row.appendChild(document.createElement('span'));
    return row;
}

/** Drop files on the live picture to install (APK) or save them; progress and results show over the picture. */
export class DropOverlay implements DragEventListener {
    private readonly element = document.createElement('div');
    private readonly hint = document.createElement('div');
    /** The row of each file still in progress; finished rows are on their own. */
    private readonly active = new Map<number, HTMLElement>();
    /** Files not started yet share one row: thirty photos would cover the phone. */
    private readonly waiting = new Set<number>();
    private readonly waitingRow = createRow();
    private readonly queue: Pick<DropQueue, 'add' | 'dispose'>;
    /** Entering a child fires before leaving its parent, so count instead of toggling. */
    private entered = 0;

    constructor(
        private readonly video: HTMLElement,
        createQueue: (onState: (state: DropState) => void) => Pick<DropQueue, 'add' | 'dispose'>,
    ) {
        this.element.className = 'stream-drop-overlay';
        this.hint.className = 'stream-drop-hint';
        this.hint.textContent = 'Thả để cài APK hoặc lưu file';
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

    private show(state: DropState): void {
        if (state.kind === 'queued') this.waiting.add(state.id);
        else this.waiting.delete(state.id);
        this.showWaiting();
        if (state.kind === 'queued') return;
        const row = this.active.get(state.id) ?? this.addRow();
        row.className = `stream-drop-row ${state.kind}`;
        // A file name is somebody else's text: never markup.
        row.querySelector('span')!.textContent = stateText(state);
        if (state.kind === 'done' || state.kind === 'error') {
            this.active.delete(state.id);
            if (state.kind === 'done') {
                setTimeout(() => row.remove(), state.saved ? SAVED_VISIBLE_MS : INSTALLED_VISIBLE_MS);
                const done = this.element.querySelectorAll('.stream-drop-row.done');
                for (const old of [...done].slice(MAX_DONE_ROWS)) old.remove();
            } else row.appendChild(this.closeButton(row));
        } else {
            this.active.set(state.id, row);
        }
    }

    private showWaiting(): void {
        this.waitingRow.querySelector('span')!.textContent = `Còn ${this.waiting.size} file đang chờ…`;
        if (!this.waiting.size) this.waitingRow.remove();
        else if (!this.waitingRow.isConnected) this.hint.after(this.waitingRow);
    }

    /** On top, where it stays in sight however many results are below. */
    private addRow(): HTMLElement {
        const row = createRow();
        this.hint.after(row);
        if (this.waitingRow.isConnected) row.after(this.waitingRow);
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
