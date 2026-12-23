/**
 * The reason an `adb install` failed, short enough to travel as a WebSocket
 * close reason: Android's own code when adb printed one, else adb's last line.
 */
export function extractInstallFailure(output: string): string {
    const code = output.match(/\bINSTALL_(?:PARSE_)?FAILED_[A-Z0-9_]+/)?.[0];
    if (code) return code;
    const lines = output
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
    return lines[lines.length - 1] ?? 'INSTALL_UNKNOWN';
}
