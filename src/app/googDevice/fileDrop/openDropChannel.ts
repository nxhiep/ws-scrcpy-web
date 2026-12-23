import Protocol from '../../../common/AdbProtocol';
import type { SavedFile } from '../../../common/SavedFile';
import { Multiplexer } from '../../../packages/multiplexer/Multiplexer';
import { ManagerClient } from '../../client/ManagerClient';
import { attachFsChannelKeepAlive } from '../client/fsChannelKeepAlive';
import { buildFslsInitData, buildMultiplexUrl, type MultiplexUrlParams } from '../client/multiplexConnection';
import { AdbkitFilePushStream } from '../filePush/AdbkitFilePushStream';
import FilePushHandler, { type PushUpdateParams } from '../filePush/FilePushHandler';
import { type FilePusher, isApk } from './DropQueue';
import {
    CONNECTION_LOST,
    CONNECTION_LOST_INSTALLING,
    CONNECTION_LOST_SAVING,
    describeInstallError,
    describeSaveError,
} from './dropMessages';

/**
 * An install can wait minutes for a tap on the phone with nothing to send, a
 * large file takes a while to reach the phone, and
 * a proxy in between (Cloudflare: 100 s) drops a WebSocket that stays silent.
 */
const KEEP_BUSY_MS = 30_000;

/** The page's shared multiplex socket, opened the way ManagerClient opens it. */
function rootSocket(url: string): Multiplexer {
    const existing = ManagerClient.sockets.get(url);
    // One that is on its way out stays listed until the other side has answered.
    if (existing && existing.ws.readyState <= existing.OPEN) return existing;
    const ws = new WebSocket(url);
    ws.addEventListener('close', () => {
        if (ManagerClient.sockets.get(url) === root) ManagerClient.sockets.delete(url);
    });
    const root = Multiplexer.wrap(ws);
    root.on('empty', () => {
        root.close();
    });
    ManagerClient.sockets.set(url, root);
    return root;
}

/** Right away, not once the socket opens: a root with no channel closes itself. */
function openFileChannel(root: Multiplexer, udid: string): Multiplexer {
    try {
        return root.createChannel(buildFslsInitData(udid));
    } catch {
        throw new Error(CONNECTION_LOST);
    }
}

/** Connect to the device's file channel, ready to upload files: APKs to install, others to save. */
export async function openDropChannel(udid: string, params: MultiplexUrlParams): Promise<FilePusher> {
    const fsChannel = openFileChannel(rootSocket(buildMultiplexUrl(params)), udid);
    const detachKeepAlive = attachFsChannelKeepAlive(fsChannel);

    let lost = false;
    let fail: (() => void) | undefined;
    // Registered before any upload channel exists, so a lost connection is
    // reported as that and not as whatever each upload makes of it.
    fsChannel.addEventListener('close', () => {
        lost = true;
        fail?.();
    });
    await new Promise<void>((resolve, reject) => {
        fsChannel.addEventListener('open', () => resolve());
        fsChannel.addEventListener('close', () => reject(new Error(CONNECTION_LOST)));
    });

    let saved: SavedFile | undefined;
    const uploader = (command: string): FilePushHandler =>
        new FilePushHandler(
            // The handler listens for drops on the element it is given. This one is
            // never in the page: only its chunked upload is wanted here.
            document.createElement('div'),
            // The server names the file itself; the path only has to be a valid one.
            new AdbkitFilePushStream(fsChannel, { getPath: () => '/' }, command, (detail) => {
                saved = JSON.parse(detail) as SavedFile;
            }),
        );
    const installer = uploader(Protocol.INST);
    const saver = uploader(Protocol.SAVE);

    const push = (file: File, onProgress: (percent: number) => void): Promise<SavedFile | undefined> =>
        new Promise((resolve, reject) => {
            const apk = isApk(file);
            const handler = apk ? installer : saver;
            saved = undefined;
            if (lost) {
                reject(new Error(CONNECTION_LOST));
                return;
            }
            let sent = false;
            const keepBusy = setInterval(() => fsChannel.send('busy'), KEEP_BUSY_MS);
            const settle = (error?: Error): void => {
                clearInterval(keepBusy);
                handler.removeEventListener(listener);
                fail = undefined;
                if (error) reject(error);
                else resolve(saved);
            };
            fail = () => {
                const delivering = apk ? CONNECTION_LOST_INSTALLING : CONNECTION_LOST_SAVING;
                settle(new Error(sent ? delivering : CONNECTION_LOST));
            };
            const listener = {
                onDragEnter: () => false,
                onDragLeave: () => false,
                onDrop: () => false,
                onError: () => fail?.(),
                onFilePushUpdate: ({ progress, error, finished, message }: PushUpdateParams) => {
                    if (error) {
                        settle(new Error(apk ? describeInstallError(message) : describeSaveError(message)));
                    } else if (finished) {
                        settle();
                    } else {
                        sent = progress >= 100;
                        onProgress(progress);
                    }
                },
            };
            handler.addEventListener(listener);
            handler.onFilesDrop([file]);
        });

    return {
        push,
        dispose: () => {
            installer.release();
            saver.release();
            detachKeepAlive();
            fsChannel.close();
        },
    };
}
