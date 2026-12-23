import { describe, expect, it } from 'vitest';
import { describeInstallError, describeSaveError } from '../dropMessages';

describe('describeInstallError', () => {
    it.each([
        [
            'INSTALL_FAILED_UPDATE_INCOMPATIBLE',
            'App đang cài có chữ ký khác. Gỡ app cũ rồi thử lại (sẽ mất dữ liệu app).',
        ],
        ['INSTALL_FAILED_VERSION_DOWNGRADE', 'Điện thoại đang có bản mới hơn.'],
        ['INSTALL_FAILED_INSUFFICIENT_STORAGE', 'Điện thoại hết bộ nhớ.'],
        ['No space', 'Server hết chỗ chứa file tạm.'],
        ['INSTALL_FAILED_NO_MATCHING_ABIS', 'APK không hợp với điện thoại này.'],
        ['INSTALL_FAILED_OLDER_SDK', 'APK không hợp với điện thoại này.'],
        ['INSTALL_FAILED_MISSING_SPLIT', 'APK thiếu phần đi kèm (split APK), chưa hỗ trợ.'],
        ['INSTALL_PARSE_FAILED_NO_CERTIFICATES', 'File APK hỏng hoặc chưa ký.'],
        ['INSTALL_FAILED_INVALID_APK', 'File APK hỏng hoặc chưa ký.'],
        [
            'INSTALL_FAILED_USER_RESTRICTED',
            'Điện thoại chặn cài đặt. Bật "Cài qua USB" hoặc bấm đồng ý trên màn hình điện thoại.',
        ],
        ['INSTALL_TIMEOUT', 'Quá 5 phút chưa xong. Kiểm tra màn hình điện thoại.'],
        ['INSTALL_FAILED_SOMETHING_NEW', 'Không cài được.'],
        ['adb: device offline', 'Không cài được.'],
    ])('explains %s and keeps the code', (reason, sentence) => {
        expect(describeInstallError(reason)).toBe(`${sentence} [${reason}]`);
    });
});

describe('describeSaveError', () => {
    it.each([
        ['PHONE_NO_SPACE', 'Điện thoại hết bộ nhớ. [PHONE_NO_SPACE]'],
        ['No space', 'Server hết chỗ chứa file tạm. [No space]'],
        ['SAVE_FAILED', 'Không lưu được. [SAVE_FAILED]'],
        ['Cannot read file: gone', 'Không đọc được file. Nếu là thư mục, hãy nén lại trước. [gone]'],
    ])('explains %s', (reason, sentence) => {
        expect(describeSaveError(reason)).toBe(sentence);
    });
});
