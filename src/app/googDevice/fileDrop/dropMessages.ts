import { UNREADABLE_FILE } from '../filePush/FilePushHandler';

export const CONNECTION_LOST = 'Mất kết nối';
export const CONNECTION_LOST_INSTALLING = 'Mất kết nối khi đang cài. Kiểm tra trên điện thoại.';
export const CONNECTION_LOST_SAVING = 'Mất kết nối khi đang lưu. Kiểm tra trên điện thoại.';

const WRONG_DEVICE = 'APK không hợp với điện thoại này.';
const BAD_FILE = 'File APK hỏng hoặc chưa ký.';
const BLOCKED = 'Điện thoại chặn cài đặt. Bật "Cài qua USB" hoặc bấm đồng ý trên màn hình điện thoại.';

const SENTENCES = new Map([
    ['INSTALL_FAILED_UPDATE_INCOMPATIBLE', 'App đang cài có chữ ký khác. Gỡ app cũ rồi thử lại (sẽ mất dữ liệu app).'],
    ['INSTALL_FAILED_VERSION_DOWNGRADE', 'Điện thoại đang có bản mới hơn.'],
    ['INSTALL_FAILED_INSUFFICIENT_STORAGE', 'Điện thoại hết bộ nhớ.'],
    ['PHONE_NO_SPACE', 'Điện thoại hết bộ nhớ.'],
    // FilePushResponseStatus.ERROR_NO_SPACE, as FilePushHandler words it
    ['No space', 'Server hết chỗ chứa file tạm.'],
    ['INSTALL_FAILED_NO_MATCHING_ABIS', WRONG_DEVICE],
    ['INSTALL_FAILED_OLDER_SDK', WRONG_DEVICE],
    ['INSTALL_FAILED_MISSING_SPLIT', 'APK thiếu phần đi kèm (split APK), chưa hỗ trợ.'],
    ['INSTALL_FAILED_INVALID_APK', BAD_FILE],
    ['INSTALL_FAILED_USER_RESTRICTED', BLOCKED],
    ['INSTALL_FAILED_ABORTED', BLOCKED],
    ['INSTALL_FAILED_VERIFICATION_FAILURE', BLOCKED],
    ['INSTALL_TIMEOUT', 'Quá 5 phút chưa xong. Kiểm tra màn hình điện thoại.'],
]);

/** What a failure code from the server means, with the code kept for looking up. */
function explain(reason: string, otherwise: string): string {
    if (reason.startsWith(UNREADABLE_FILE)) {
        // A dropped folder looks like a file until it is read.
        return `Không đọc được file. Nếu là thư mục, hãy nén lại trước. [${reason.slice(UNREADABLE_FILE.length)}]`;
    }
    return `${SENTENCES.get(reason) ?? otherwise} [${reason}]`;
}

export function describeInstallError(reason: string): string {
    return explain(reason, reason.startsWith('INSTALL_PARSE_FAILED_') ? BAD_FILE : 'Không cài được.');
}

export function describeSaveError(reason: string): string {
    return explain(reason, 'Không lưu được.');
}
