import type { AdbClient } from '../AdbClient';
import { Logger } from '../Logger';
import { shArg } from '../security/deviceInput';

/** Where a dropped file ended up: a folder under /sdcard, and the name it got there. */
export interface SavedFile {
    dir: string;
    name: string;
}

const FOLDERS: [dir: string, extensions: RegExp][] = [
    ['Pictures', /^\.(jpe?g|png|gif|webp|heic|heif|bmp|avif)$/i],
    ['Movies', /^\.(mp4|m4v|mov|3gp|mkv|webm|avi)$/i],
];

/** Android allows 255 bytes; this leaves room for " (999)". */
const MAX_NAME_BYTES = 240;

function splitName(name: string): [base: string, extension: string] {
    const dot = name.lastIndexOf('.');
    return dot > 0 && name.length - dot <= 16 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
}

/** The folder and file name for a dropped file. Only the last part of the browser's name counts. */
export function phoneTarget(clientName: string): SavedFile {
    const clean = clientName
        .slice(clientName.lastIndexOf('/') + 1)
        .normalize('NFC')
        // What shared storage refuses, and control characters.
        // biome-ignore lint/suspicious/noControlCharactersInRegex: they are what must go
        .replace(/[\\:*?"<>|\u0000-\u001f\u007f]/g, '_')
        // Hidden files are not for a drop: a .nomedia empties the gallery.
        .replace(/^\./, '_')
        .replace(/[. ]+$/, '');
    const [base, extension] = splitName(clean || 'file');
    let short = [...base];
    while (Buffer.byteLength(short.join('') + extension) > MAX_NAME_BYTES) short = short.slice(0, -1);
    const dir = FOLDERS.find(([, extensions]) => extensions.test(extension))?.[0] ?? 'Download';
    return { dir, name: short.join('') + extension };
}

/**
 * Create an empty file under the first free name, so that nothing already on
 * the phone, nor another drop happening now, can be overwritten by the push.
 */
async function reserve(adb: AdbClient, serial: string, { dir, name }: SavedFile): Promise<string> {
    const [base, extension] = splitName(name);
    const folder = shArg(`/sdcard/${dir}/`);
    const taken = await adb.shell(
        serial,
        `mkdir -p ${folder} || exit 1; set -C; n=0; while [ $n -lt 1000 ]; do ` +
            `if [ $n = 0 ]; then s=; else s=" ($n)"; fi; ` +
            `f=${folder}${shArg(base)}"$s"${shArg(extension)}; ` +
            `if [ ! -e "$f" ]; then if ( : > "$f" ); then echo $n; exit 0; elif [ ! -e "$f" ]; then exit 1; fi; fi; ` +
            'n=$((n+1)); done; exit 1',
    );
    const n = Number(taken);
    if (!taken || !Number.isInteger(n)) throw new Error(`unexpected answer: ${taken}`);
    return n ? `${base} (${n})${extension}` : name;
}

/** Without this a new picture is missing from the gallery until the phone next looks. */
async function index(adb: AdbClient, serial: string, devicePath: string): Promise<void> {
    try {
        await adb.shell(
            serial,
            // The provider call is Android 11+; the broadcast is what older versions listen to.
            `content call --uri content://media/ --method scan_file --arg ${shArg(devicePath)} || ` +
                `am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d ${shArg(`file://${encodeURI(devicePath)}`)}`,
        );
    } catch (error) {
        Logger.for('SavedFiles').warn(`media scan failed (${serial}):`, (error as Error).message);
    }
}

function failureCode(error: unknown): string {
    const { message, cause } = error as { message?: string; cause?: { stdout?: unknown; stderr?: unknown } };
    const text = [message, cause?.stdout, cause?.stderr].join('\n');
    return /no space left/i.test(text) ? 'PHONE_NO_SPACE' : 'SAVE_FAILED';
}

/**
 * Put a file in the phone's shared storage, where its apps look for files.
 * Rejects with an Error whose message is PHONE_NO_SPACE or SAVE_FAILED.
 */
export async function saveToPhone(
    adb: AdbClient,
    serial: string,
    localPath: string,
    clientName: string,
): Promise<SavedFile> {
    const { dir, name: wanted } = phoneTarget(clientName);
    let devicePath = '';
    try {
        const name = await reserve(adb, serial, { dir, name: wanted });
        devicePath = `/sdcard/${dir}/${name}`;
        await adb.push(serial, localPath, devicePath);
        await index(adb, serial, devicePath);
        return { dir, name };
    } catch (error) {
        Logger.for('SavedFiles').error(`save failed (${serial}):`, (error as Error).message);
        if (devicePath) await adb.shell(serial, `rm -f ${shArg(devicePath)}`).catch(() => {});
        throw new Error(failureCode(error));
    }
}
