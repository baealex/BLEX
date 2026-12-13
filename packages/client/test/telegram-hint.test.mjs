import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
    createTelegramConnectionPoller,
    parseTelegramConnectResponse,
    telegramHintFallbackHref,
    telegramHintHref
} from '../src/features/engagement/ui/telegram-hint-state.ts';
import { shouldInviteTelegram } from '../src/features/settings/notify/telegram-invitation.ts';

const connectLink = 'https://t.me/blex_bot?start=abc123';

function connectResponse(link = connectLink) {
    return {
        status: 'DONE',
        body: { token: 'abc123', link, qrCode: 'data:image/png;base64,AA==' }
    };
}

function createClock() {
    let currentTime = 0;
    let nextTimerId = 0;
    const timers = new Map();
    return {
        now: () => currentTime,
        schedule(callback, delayMs) {
            const id = nextTimerId++;
            timers.set(id, { callback, at: currentTime + delayMs });
            return id;
        },
        cancel(id) {
            timers.delete(id);
        },
        async advance(durationMs) {
            const endTime = currentTime + durationMs;
            while (true) {
                await Promise.resolve();
                const next = [...timers.entries()].sort((left, right) => left[1].at - right[1].at)[0];
                if (!next || next[1].at > endTime) break;
                currentTime = next[1].at;
                timers.delete(next[0]);
                next[1].callback();
            }
            currentTime = endTime;
            await Promise.resolve();
            await Promise.resolve();
        }
    };
}

function pollerOptions(clock, check, onConnected = () => undefined) {
    return {
        check,
        onConnected,
        schedule: clock.schedule,
        cancel: clock.cancel,
        now: clock.now
    };
}

test('uses the settings fallback until a valid Telegram link is ready or when requesting it fails', () => {
    assert.equal(telegramHintHref(null), telegramHintFallbackHref);
    const connect = parseTelegramConnectResponse(connectResponse());
    assert.equal(telegramHintHref(connect?.link), connectLink);
    assert.equal(parseTelegramConnectResponse({ status: 'ERROR' }), null);
    assert.equal(telegramHintHref(null), telegramHintFallbackHref);
});

test('refuses Telegram connection links outside the t.me HTTPS host', () => {
    for (const link of ['http://t.me/blex_bot?start=abc123', 'https://t.me.example/blex_bot?start=abc123']) {
        assert.equal(parseTelegramConnectResponse(connectResponse(link)), null);
        assert.equal(telegramHintHref(link), telegramHintFallbackHref);
    }
});

test('invites only configured Telegram accounts that are not connected', () => {
    assert.equal(shouldInviteTelegram(), false);
    assert.equal(shouldInviteTelegram({ isConfigured: false, isConnected: false }), false);
    assert.equal(shouldInviteTelegram({ isConfigured: true, isConnected: true }), false);
    assert.equal(shouldInviteTelegram({ isConfigured: true, isConnected: false }), true);
});

test('starts visible polling every three seconds and stops when closed', async () => {
    const clock = createClock();
    let checks = 0;
    const poller = createTelegramConnectionPoller(
        pollerOptions(clock, async () => {
            checks += 1;
            return false;
        })
    );

    poller.start(true);
    assert.equal(checks, 1);
    await clock.advance(2_999);
    assert.equal(checks, 1);
    await clock.advance(1);
    assert.equal(checks, 2);
    poller.stop();
    await clock.advance(6_000);
    assert.equal(checks, 2);
});

test('stops polling after a successful connection', async () => {
    const clock = createClock();
    let checks = 0;
    let connected = 0;
    const poller = createTelegramConnectionPoller(
        pollerOptions(
            clock,
            async () => {
                checks += 1;
                return true;
            },
            () => {
                connected += 1;
            }
        )
    );

    poller.start(true);
    await clock.advance(0);
    await clock.advance(6_000);
    assert.equal(checks, 1);
    assert.equal(connected, 1);
});

test('stops polling after an error', async () => {
    const clock = createClock();
    let checks = 0;
    const poller = createTelegramConnectionPoller(
        pollerOptions(clock, async () => {
            checks += 1;
            throw new Error('request failed');
        })
    );

    poller.start(true);
    await clock.advance(0);
    await clock.advance(6_000);
    assert.equal(checks, 1);
});

test('pauses while hidden and stops after two minutes of visible time', async () => {
    const clock = createClock();
    let checks = 0;
    const poller = createTelegramConnectionPoller(
        pollerOptions(clock, async () => {
            checks += 1;
            return false;
        })
    );

    poller.start(true);
    await clock.advance(1_000);
    poller.setVisible(false);
    const beforeHiddenTime = checks;
    await clock.advance(300_000);
    assert.equal(checks, beforeHiddenTime);
    poller.setVisible(true);
    assert.equal(checks, beforeHiddenTime + 1);
    await clock.advance(119_000);
    const afterVisibleBudget = checks;
    await clock.advance(6_000);
    assert.equal(checks, afterVisibleBudget);
});
