// @vitest-environment jsdom
import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DropOverlay } from '../DropOverlay';
import type { DropState } from '../DropQueue';

function drag(target: HTMLElement, type: string, files: File[] = []): Event {
    const event = new Event(type, { bubbles: true, cancelable: true });
    const items = files.map((file) => ({ kind: 'file', getAsFile: () => file }));
    Object.assign(event, { dataTransfer: { items, files } });
    target.dispatchEvent(event);
    return event;
}

describe('DropOverlay', () => {
    let video: HTMLElement;
    let canvas: HTMLElement;
    let report: (state: DropState) => void;
    let overlay: DropOverlay;
    const add = vi.fn();
    const disposeQueue = vi.fn();

    beforeEach(() => {
        vi.useFakeTimers();
        add.mockReset();
        disposeQueue.mockReset();
        video = document.createElement('div');
        canvas = document.createElement('canvas');
        video.appendChild(canvas);
        document.body.appendChild(video);
        overlay = new DropOverlay(video, (onState) => {
            report = onState;
            return { add, dispose: disposeQueue };
        });
    });
    afterEach(() => {
        overlay.dispose();
        video.remove();
        vi.useRealTimers();
    });

    const hint = () => video.querySelector<HTMLElement>('.stream-drop-hint')!;
    const rows = () => [...video.querySelectorAll('.stream-drop-row > span')].map((row) => row.textContent);

    it('shows the hint while something is dragged over the picture, children included', () => {
        expect(hint().hidden).toBe(true);
        drag(video, 'dragenter');
        expect(hint().hidden).toBe(false);
        expect(hint().textContent).toBe('Thả để cài APK hoặc lưu file');
        drag(canvas, 'dragenter');
        drag(video, 'dragleave');
        expect(hint().hidden).toBe(false);
        drag(canvas, 'dragleave');
        expect(hint().hidden).toBe(true);
    });

    it('passes dropped files on and stops the browser from opening them', () => {
        const file = new File(['PK'], 'app.apk');
        drag(video, 'dragenter');
        const event = drag(canvas, 'drop', [file]);
        expect(add).toHaveBeenCalledWith([file]);
        expect(event.defaultPrevented).toBe(true);
        expect(hint().hidden).toBe(true);
        drag(video, 'dragenter');
        drag(video, 'dragleave');
        expect(hint().hidden).toBe(true);
    });

    it('hides without an error when the drop has no files', () => {
        drag(video, 'dragenter');
        drag(video, 'drop');
        expect(hint().hidden).toBe(true);
        expect(rows()).toEqual([]);
    });

    it('follows one file through its states on one row', () => {
        report({ id: 1, kind: 'uploading', fileName: 'app.apk', percent: 45 });
        expect(rows()).toEqual(['app.apk: Đang tải 45%']);
        report({ id: 1, kind: 'installing', fileName: 'app.apk' });
        expect(rows()).toEqual(['app.apk: Đang cài…']);
        report({ id: 1, kind: 'done', fileName: 'app.apk' });
        expect(rows()).toEqual(['✓ Đã cài app.apk']);
    });

    it('hides the done message after 4 s but keeps an error until it is closed', () => {
        report({ id: 1, kind: 'uploading', fileName: 'a.apk', percent: 0 });
        report({ id: 1, kind: 'done', fileName: 'a.apk' });
        report({ id: 2, kind: 'error', fileName: 'b.apk', message: 'File rỗng' });
        vi.advanceTimersByTime(3_999);
        expect(rows()).toEqual(['✓ Đã cài a.apk', 'b.apk: File rỗng']);
        vi.advanceTimersByTime(60_000);
        expect(rows()).toEqual(['b.apk: File rỗng']);
        video.querySelector<HTMLButtonElement>('button[aria-label="Đóng"]')!.click();
        expect(rows()).toEqual([]);
    });

    it('keeps an earlier error while the same file is tried again', () => {
        report({ id: 1, kind: 'error', fileName: 'a.apk', message: 'Mất kết nối' });
        report({ id: 2, kind: 'uploading', fileName: 'a.apk', percent: 0 });
        expect(rows()).toEqual(['a.apk: Mất kết nối', 'a.apk: Đang tải 0%']);
    });

    it('says where a file was saved, under the name it got', () => {
        report({ id: 1, kind: 'queued', fileName: 'ảnh.png' });
        expect(rows()).toEqual(['ảnh.png: Đang chờ…']);
        report({ id: 1, kind: 'saving', fileName: 'ảnh.png' });
        expect(rows()).toEqual(['ảnh.png: Đang lưu…']);
        report({ id: 1, kind: 'done', fileName: 'ảnh.png', saved: { dir: 'Pictures', name: 'ảnh (1).png' } });
        expect(rows()).toEqual(['✓ Đã lưu ảnh (1).png vào Pictures']);
    });

    it('shows a file name as text, never as markup', () => {
        report({ id: 1, kind: 'error', fileName: '<img src=x>.apk', message: 'File rỗng' });
        expect(video.querySelector('img')).toBeNull();
    });

    it('goes away completely on dispose', () => {
        overlay.dispose();
        expect(disposeQueue).toHaveBeenCalled();
        expect(video.querySelector('.stream-drop-overlay')).toBeNull();
        drag(video, 'drop', [new File(['PK'], 'app.apk')]);
        expect(add).not.toHaveBeenCalled();
    });

    it('takes no room in the layout and lets taps through except on the close button', () => {
        const css = fs.readFileSync(path.resolve('src/style/ws-scrcpy.css'), 'utf8');
        const rule = (selector: string) => css.split(`\n${selector} {`)[1]?.split('}')[0];
        expect(rule('.stream-drop-overlay')).toContain('pointer-events: none');
        // A long message must not widen the picture's grid cell, and the window with it.
        expect(rule('.stream-drop-overlay')).toContain('contain: size');
        expect(rule('.stream-drop-row > button')).toContain('pointer-events: auto');
    });
});
