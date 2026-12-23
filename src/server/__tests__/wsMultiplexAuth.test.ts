import * as fs from 'node:fs';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import WS from 'ws';
import { setAuthEnabled } from '../auth/authState';
import { Config } from '../Config';
import { EnvName } from '../EnvName';
import { buildTokenCookie } from '../security/instanceToken';
import { WebSocketServer } from '../services/WebSocketServer';

// Installing an APK travels over the multiplexed socket and has no route of its
// own, so this handshake is the only thing between a stranger and the phone.
describe('the multiplex socket with login on', () => {
    const saved = { CONFIG: process.env[EnvName.CONFIG_PATH], DEPS: process.env['DEPS_PATH'] };
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wsmux-'));
    const server = http.createServer();

    afterEach(() => {
        for (const wss of WebSocketServer.getInstance().getServers()) wss.close();
        WebSocketServer.getInstance().getServers().length = 0;
        server.close();
        Config._resetForTest();
        if (saved.CONFIG === undefined) delete process.env[EnvName.CONFIG_PATH];
        else process.env[EnvName.CONFIG_PATH] = saved.CONFIG;
        if (saved.DEPS === undefined) delete process.env['DEPS_PATH'];
        else process.env['DEPS_PATH'] = saved.DEPS;
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it('refuses a caller without a session', async () => {
        fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ webPort: 8000 }));
        process.env[EnvName.CONFIG_PATH] = path.join(dir, 'config.json');
        process.env['DEPS_PATH'] = path.join(dir, 'deps');
        Config._resetForTest();
        setAuthEnabled(Config.getInstance().db, true);
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
        const { port } = server.address() as AddressInfo;
        WebSocketServer.getInstance().attachToServer({ server, port });

        const ws = new WS(`ws://127.0.0.1:${port}/?action=multiplex`, {
            origin: `http://127.0.0.1:${port}`,
            headers: { cookie: buildTokenCookie(false).split(';')[0]! },
        });
        const code = await new Promise<number>((resolve, reject) => {
            ws.on('close', resolve);
            ws.on('error', reject);
        });
        expect(code).toBe(4401);
    });
});
