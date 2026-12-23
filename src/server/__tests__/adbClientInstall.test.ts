import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdbClient, AdbExecError } from '../AdbClient';

type WithExec = { exec(args: string[], opts?: { timeoutMs?: number }): Promise<string> };

function clientWith(exec: WithExec['exec']) {
    const client = new AdbClient('/opt/adb/adb');
    const spy = vi.spyOn(client as unknown as WithExec, 'exec').mockImplementation(exec);
    return { client, spy };
}

const failure = (kind: 'exit' | 'timeout', cause: object) =>
    new AdbExecError(kind, '/opt/adb/adb', ['install'], Object.assign(new Error('Command failed'), cause));

describe('AdbClient.install', () => {
    afterEach(() => vi.restoreAllMocks());

    it('installs with install -r and a 5 minute timeout', async () => {
        const { client, spy } = clientWith(async () => 'Performing Streamed Install\nSuccess\n');
        await client.install('SER', '/tmp/a.apk');
        expect(spy).toHaveBeenCalledWith(['-s', 'SER', 'install', '-r', '/tmp/a.apk'], { timeoutMs: 300_000 });
    });

    it('rejects with the install code from stderr', async () => {
        const { client } = clientWith(async () => {
            throw failure('exit', {
                stdout: 'Performing Streamed Install\n',
                stderr: 'adb: failed to install /tmp/a.apk: Failure [INSTALL_FAILED_VERSION_DOWNGRADE: Downgrade detected]\n',
            });
        });
        await expect(client.install('SER', '/tmp/a.apk')).rejects.toThrow(/^INSTALL_FAILED_VERSION_DOWNGRADE$/);
    });

    it('rejects when adb exits 0 without "Success"', async () => {
        const { client } = clientWith(async () => 'Failure [INSTALL_FAILED_ABORTED: User rejected permissions]\n');
        await expect(client.install('SER', '/tmp/a.apk')).rejects.toThrow(/^INSTALL_FAILED_ABORTED$/);
    });

    it('rejects with INSTALL_TIMEOUT when adb is killed for taking too long', async () => {
        const { client } = clientWith(async () => {
            throw failure('timeout', {});
        });
        await expect(client.install('SER', '/tmp/a.apk')).rejects.toThrow(/^INSTALL_TIMEOUT$/);
    });

    it('keeps the message within a WebSocket close reason', async () => {
        const { client } = clientWith(async () => {
            throw failure('exit', { stdout: '', stderr: `adb: ${'ế'.repeat(200)}` });
        });
        const error = await client.install('SER', '/tmp/a.apk').catch((e: Error) => e);
        expect(Buffer.byteLength((error as Error).message)).toBeLessThanOrEqual(123);
    });
});
