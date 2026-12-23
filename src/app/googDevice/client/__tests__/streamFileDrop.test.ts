// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/**
 * Dropping files on the live screen, through the real StreamClientScrcpy: only
 * the socket, the player, the toolbox and the upload channel are faked.
 */

const h = vi.hoisted(() => ({
    deviceMessage: undefined as ((data: Uint8Array) => void) | undefined,
}));

vi.mock('../../../ScrcpyDemuxer', () => {
    class ScrcpyDemuxer {
        onVideoFrame(): void {}
        onAudioFrame(): void {}
        onDeviceMessage(cb: (data: Uint8Array) => void): void {
            h.deviceMessage = cb;
        }
        onMetadata(): void {}
        onSessionChange(): void {}
        onDisconnect(): void {}
        sendControl(): void {}
        close(): void {}
    }
    return { ScrcpyDemuxer };
});

vi.mock('../../toolbox/GoogToolBox', () => ({
    GoogToolBox: {
        createToolBox: () => {
            const holder = document.createElement('div');
            return { getHolderElement: () => holder };
        },
    },
}));

vi.mock('../../../interactionHandler/FeaturedInteractionHandler', () => ({
    FeaturedInteractionHandler: class {
        release(): void {}
        setDpadMode(): void {}
    },
}));

vi.mock('../../../player/webCodecsConfig', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../player/webCodecsConfig')>()),
    probeDecodeSupport: async () => true,
}));

const { openDropChannel } = vi.hoisted(() => ({ openDropChannel: vi.fn() }));
vi.mock('../../fileDrop/openDropChannel', () => ({ openDropChannel }));

import { waitFor } from '../../../../testSupport/waitFor';
import type { ParamsStreamScrcpy } from '../../../../types/ParamsStreamScrcpy';
import { settingsService } from '../../../client/SettingsService';
import type { PlayerClass } from '../../../player/BasePlayer';
import VideoSettings from '../../../VideoSettings';
import { StreamClientScrcpy } from '../StreamClientScrcpy';

class FakePlayer {
    public static playerFullName = 'webcodecs';
    public static playerCodeName = 'webcodecs';
    public static storageKeyPrefix = 'fake';
    public static isSupported(): boolean {
        return true;
    }
    public static getFitToScreenStatus(): boolean {
        return true;
    }
    on(): void {}
    getVideoSettings(): VideoSettings {
        return videoSettings();
    }
    setParent(): void {}
    pause(): void {}
    stop(): void {}
    setVideoSettings(): void {}
    getName(): string {
        return 'fake';
    }
}

function videoSettings(): VideoSettings {
    return new VideoSettings({
        bitrate: 8000000,
        maxFps: 30,
        iFrameInterval: 2,
        bounds: null,
        sendFrameMeta: false,
        lockedVideoOrientation: -1,
    });
}

const params: ParamsStreamScrcpy = {
    action: 'stream',
    udid: 'device-1',
    player: 'webcodecs',
    hostname: 'localhost',
    port: 8000,
    secure: false,
    pathname: '',
    videoCodec: 'h264',
} as ParamsStreamScrcpy;

beforeEach(() => {
    h.deviceMessage = undefined;
    vi.spyOn(settingsService, 'hydrateDevice').mockResolvedValue(undefined as never);
    StreamClientScrcpy.registerPlayer(FakePlayer as unknown as PlayerClass);
});
afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
});

it('installs an APK dropped on the live screen on that device, until the stream stops', async () => {
    const push = vi.fn().mockResolvedValue(undefined);
    openDropChannel.mockResolvedValue({ push, dispose: vi.fn() });
    const container = document.createElement('div');
    document.body.appendChild(container);
    const { stop } = StreamClientScrcpy.start(params, undefined, true, videoSettings(), container);
    await waitFor(() => expect(h.deviceMessage).toBeDefined());
    const video = container.querySelector<HTMLElement>('.video')!;
    const drop = () => {
        const file = new File(['PK'], 'app.apk');
        const event = new Event('drop', { bubbles: true, cancelable: true });
        Object.assign(event, { dataTransfer: { items: [{ kind: 'file', getAsFile: () => file }] } });
        video.dispatchEvent(event);
    };

    drop();
    await waitFor(() => expect(video.textContent).toContain('✓ Đã cài app.apk'));
    expect(openDropChannel).toHaveBeenCalledWith(
        'device-1',
        expect.objectContaining({ hostname: 'localhost', port: 8000, secure: false, pathname: '' }),
    );

    stop();
    drop();
    expect(push).toHaveBeenCalledTimes(1);
});
