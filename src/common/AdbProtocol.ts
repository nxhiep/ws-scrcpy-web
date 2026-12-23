/**
 * ADB sync protocol constants.
 * Replaces `@dead50f7/adbkit/lib/adb/protocol`.
 */
const AdbProtocol = {
    STAT: 'STAT',
    LIST: 'LIST',
    RECV: 'RECV',
    SEND: 'SEND',
    // Ours, not adb's: an upload that is installed instead of stored.
    INST: 'INST',
    // Ours: an upload stored where the server decides, under a free name.
    SAVE: 'SAVE',
    DATA: 'DATA',
    DONE: 'DONE',
    DENT: 'DENT',
    FAIL: 'FAIL',
    OKAY: 'OKAY',
} as const;

export default AdbProtocol;
