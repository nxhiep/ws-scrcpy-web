import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { CommandControlMessage, FilePushState } from '../../../app/controlMessage/CommandControlMessage';
import { FilePushResponseStatus } from '../../../app/googDevice/filePush/FilePushResponseStatus';
import { AdbClient } from '../../AdbClient';
import { Config } from '../../Config';
import { Logger } from '../../Logger';
import { assertSafeRemotePath } from '../../security/deviceInput';
import { closeReason } from '../../util/closeReason';
import { saveToPhone } from '../savedFiles';

enum State {
    INITIAL = 0,
    NEW = 1,
    START = 2,
    APPEND = 3,
    FINISH = 4,
    CANCEL = 5,
}

/** Store the upload at the path the client names, install it as an APK, or save it under a free name. */
export type FilePushMode = 'push' | 'install' | 'save';

export class FilePushReader {
    private static fileId = 1;
    private static maxId = 4294967295; // 2^32 - 1

    public static handle(serial: string, channel: WebSocket, mode: FilePushMode = 'push'): FilePushReader {
        return new FilePushReader(serial, channel, mode);
    }

    public static getNextId(): number {
        this.fileId++;
        if (this.fileId > this.maxId) {
            this.fileId = 1;
        }
        return this.fileId;
    }

    private static createResponse(id: number, code: number): Buffer {
        const buffer = Buffer.alloc(3);
        let offset = 0;
        offset = buffer.writeInt16BE(id, offset);
        buffer.writeInt8(code, offset);
        return buffer;
    }

    private adbClient = new AdbClient(Config.getInstance().adbPath);
    private fileName = '';
    private pushId = -1;
    private state: State = State.INITIAL;
    private tempFilePath = '';
    private writeStream?: fs.WriteStream | undefined;
    private disposed = false;
    /** adb is reading the temp file: whoever started it deletes the file, not release(). */
    private delivering = false;

    constructor(
        private readonly serial: string,
        private readonly channel: WebSocket,
        private readonly mode: FilePushMode = 'push',
    ) {
        channel.addEventListener('message', this.onMessage);
        channel.addEventListener('close', this.onClose);
    }

    private verifyId(id: number): boolean {
        if (id !== this.pushId) {
            this.closeWithError(FilePushResponseStatus.ERROR_UNKNOWN_ID);
            return false;
        }
        return true;
    }

    /** `detail` follows the status as JSON; clients that expect none ignore it. */
    private sendResponse(status: FilePushResponseStatus, detail?: object): void {
        if (this.channel.readyState === this.channel.CLOSING || this.channel.readyState === this.channel.CLOSED) {
            return;
        }
        const response = FilePushReader.createResponse(this.pushId, status);
        this.channel.send(
            (detail
                ? Buffer.concat([response, Buffer.from(JSON.stringify(detail))])
                : response) as unknown as BufferSource,
        );
    }

    private closeWithError(code: number, message?: string): void {
        if (this.disposed) return;
        this.channel.removeEventListener('message', this.onMessage);
        this.channel.removeEventListener('close', this.onClose);
        this.channel.close(4000 - code, message === undefined ? undefined : closeReason(message));
        this.release();
    }

    private onMessage = async (event: MessageEvent): Promise<void> => {
        const command = CommandControlMessage.pushFileCommandFromData(new Uint8Array(event.data as ArrayBuffer));

        const { id, state } = command;
        switch (state) {
            case FilePushState.NEW:
                if (this.state !== State.INITIAL) {
                    this.closeWithError(FilePushResponseStatus.ERROR_INVALID_STATE);
                    return;
                }
                this.state = State.NEW;
                this.pushId = FilePushReader.getNextId();
                this.sendResponse(FilePushResponseStatus.NEW_PUSH_ID);
                break;
            case FilePushState.START: {
                if (!this.verifyId(id)) {
                    return;
                }
                if (this.state !== State.NEW) {
                    this.closeWithError(FilePushResponseStatus.ERROR_INVALID_STATE);
                    return;
                }
                const { fileName, fileSize } = command;
                // The destination is passed to `adb push` as an argv element, so
                // reject an empty/NUL value or a leading "-" (adb option injection)
                // before using it.
                let safeFileName: string;
                try {
                    safeFileName = assertSafeRemotePath(fileName);
                } catch {
                    this.closeWithError(FilePushResponseStatus.ERROR_INVALID_NAME);
                    return;
                }
                if (!fileSize) {
                    this.closeWithError(FilePushResponseStatus.ERROR_INCORRECT_SIZE);
                    return;
                }
                this.fileName = safeFileName;
                this.state = State.START;
                // Create a temp file to accumulate chunks
                // (adb refuses to install a file that is not named *.apk)
                this.tempFilePath = path.join(
                    os.tmpdir(),
                    this.mode === 'install'
                        ? `apk_install_${this.pushId}_${Date.now()}.apk`
                        : `adb_push_${this.pushId}_${Date.now()}`,
                );
                this.writeStream = fs.createWriteStream(this.tempFilePath);
                this.writeStream.on('error', this.onWriteError);
                this.sendResponse(FilePushResponseStatus.NO_ERROR);
                break;
            }
            case FilePushState.APPEND: {
                if (!this.verifyId(id)) {
                    return;
                }
                const { chunk } = command;
                if (!chunk?.length) {
                    this.closeWithError(FilePushResponseStatus.ERROR_INCORRECT_SIZE);
                    return;
                }
                if (this.state === State.START) {
                    this.state = State.APPEND;
                } else if (this.state !== State.APPEND) {
                    this.closeWithError(FilePushResponseStatus.ERROR_INVALID_STATE);
                    return;
                }
                if (this.writeStream) {
                    this.writeStream.write(chunk);
                }
                this.sendResponse(FilePushResponseStatus.NO_ERROR);
                break;
            }
            case FilePushState.FINISH:
                if (!this.verifyId(id)) {
                    return;
                }
                if (this.state !== State.APPEND) {
                    this.closeWithError(FilePushResponseStatus.ERROR_INVALID_STATE);
                    return;
                }
                this.state = State.FINISH;
                if (this.writeStream) {
                    // The callback also runs on failure, ahead of the 'error' event.
                    const error = await new Promise<Error | null | undefined>((resolve) => {
                        this.writeStream!.end(resolve);
                    });
                    if (error) {
                        this.onWriteError(error);
                        return;
                    }
                    this.writeStream = undefined;
                }
                // The write failed or the client left while the last bytes were
                // being flushed; release() has already cleaned up.
                if (this.disposed) return;
                // Push temp file to device. §25 — using-declaration replaces
                // the prior try/finally cleanupTempFile. Inline because
                // cleanupTempFile is an existing instance method we don't
                // want to surface as a public Disposable on the reader; the
                // dispose fires on every exit path including the early
                // `return` inside the catch.
                {
                    using _tempFileCleanup = {
                        [Symbol.dispose]: (): void => {
                            this.cleanupTempFile();
                        },
                    };
                    this.delivering = true;
                    try {
                        let detail: object | undefined;
                        if (this.mode === 'install') {
                            await this.adbClient.install(this.serial, this.tempFilePath);
                        } else if (this.mode === 'save') {
                            detail = await saveToPhone(this.adbClient, this.serial, this.tempFilePath, this.fileName);
                        } else {
                            await this.adbClient.push(this.serial, this.tempFilePath, this.fileName);
                        }
                        this.sendResponse(FilePushResponseStatus.NO_ERROR, detail);
                    } catch (error: any) {
                        Logger.for('FilePushReader').error(
                            `Push error (${this.serial} | ${this.fileName}):`,
                            error.message,
                        );
                        this.closeWithError(FilePushResponseStatus.ERROR_OTHER, error.message);
                        return;
                    }
                }
                this.release();
                break;
            case FilePushState.CANCEL:
                if (!this.verifyId(id)) {
                    return;
                }
                this.state = State.CANCEL;
                this.discardUpload();
                this.sendResponse(FilePushResponseStatus.NO_ERROR);
                this.release();
                break;
            default:
                if (!this.verifyId(id)) {
                    return;
                }
                this.closeWithError(FilePushResponseStatus.ERROR_INVALID_STATE);
        }
    };

    private cleanupTempFile(): void {
        if (this.tempFilePath) {
            try {
                fs.unlinkSync(this.tempFilePath);
            } catch {
                // ignore
            }
            this.tempFilePath = '';
        }
    }

    /**
     * Drop a partial upload. The file is unlinked again once the stream has
     * closed: a client can leave before the file was even opened, and the late
     * open would recreate it.
     */
    private discardUpload(): void {
        const { writeStream, tempFilePath } = this;
        this.writeStream = undefined;
        if (writeStream && !writeStream.closed) {
            writeStream.once('close', () => fs.rm(tempFilePath, { force: true }, () => {}));
            writeStream.destroy();
        }
        this.cleanupTempFile();
    }

    /** An 'error' event nobody listens to takes the whole server down (a full temp disk, say). */
    private onWriteError = (error: NodeJS.ErrnoException): void => {
        Logger.for('FilePushReader').error(`Temp file error (${this.serial}):`, error.message);
        this.closeWithError(
            error.code === 'ENOSPC'
                ? FilePushResponseStatus.ERROR_NO_SPACE
                : FilePushResponseStatus.ERROR_FAILED_TO_WRITE,
        );
    };

    private onClose = (): void => {
        this.release();
    };

    public release(): void {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        if (!this.delivering) {
            this.discardUpload();
        }
        this.channel.removeEventListener('message', this.onMessage);
        this.channel.removeEventListener('close', this.onClose);
        const { readyState, CLOSED, CLOSING } = this.channel;
        if (readyState !== CLOSED && readyState !== CLOSING) {
            this.channel.close();
        }
    }
}
