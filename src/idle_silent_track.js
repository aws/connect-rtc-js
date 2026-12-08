/**
 * Copyright 2017 Amazon.com, Inc. or its affiliates. All Rights Reserved.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

// Tracks from a muted Web Audio graph. They keep an audio m-line alive
// without opening the microphone, so the OS mic indicator stays off while a
// persistent connection is idle.
const idleSilentTracks = new WeakSet();

export function isIdleSilentTrack(track) {
    return !!(track && idleSilentTracks.has(track));
}

export function sessionHoldsIdleSilentTrack(session) {
    const stream = session && session._localStream;
    const track = stream && stream.getAudioTracks && stream.getAudioTracks()[0];
    return isIdleSilentTrack(track);
}

export function isStandardBrowserStrategy(strategy) {
    return !!(strategy
        && typeof strategy.getStrategyName === 'function'
        && strategy.getStrategyName() === 'StandardStrategy');
}

/**
 * Oscillator -> gain 0 -> MediaStreamDestination.
 * The audio track is marked idle-silent. The AudioContext is stored on the
 * stream as _idleAudioContext so the caller can keep it alive and close it
 * when the track is replaced.
 */
export function createSilentMediaStream() {
    const AudioCtx = (typeof globalThis !== 'undefined'
        && (globalThis.AudioContext || globalThis.webkitAudioContext)) || null;
    if (!AudioCtx) {
        throw new Error('AudioContext unavailable');
    }
    const ctx = new AudioCtx();
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const destination = ctx.createMediaStreamDestination();
    oscillator.connect(gain);
    gain.connect(destination);
    oscillator.start();
    const track = destination.stream.getAudioTracks()[0];
    if (!track) {
        throw new Error('Silent audio track was not created');
    }
    idleSilentTracks.add(track);
    destination.stream._idleAudioContext = ctx;
    return destination.stream;
}

export function stopIdleSilentTrack(track, session) {
    if (!isIdleSilentTrack(track)) {
        return;
    }
    try {
        track.stop();
    } catch (e) {
        // Already ended.
    }
    const ctx = session && session._idleAudioContext;
    if (ctx && typeof ctx.close === 'function') {
        Promise.resolve(ctx.close()).catch(function () {});
        session._idleAudioContext = null;
    }
}

/**
 * Swap the live microphone sender for a silent track and stop the microphone.
 * StandardStrategy only. VDI redirection shares a device, and stopping a
 * redirected track has stopped the replacement track on Citrix.
 * Returns true when the microphone track was stopped.
 */
export async function replaceSenderWithSilentTrack(session) {
    if (!isStandardBrowserStrategy(session._strategy)) {
        return false;
    }
    if (session._isUserProvidedStream) {
        return false;
    }
    if (!session._pc || typeof session._pc.getSenders !== 'function' || !session._localStream) {
        return false;
    }
    const oldTrack = session._localStream.getAudioTracks && session._localStream.getAudioTracks()[0];
    if (!oldTrack || isIdleSilentTrack(oldTrack)) {
        return false;
    }
    const silentStream = createSilentMediaStream();
    const silentTrack = silentStream.getAudioTracks()[0];
    const sender = session._pc.getSenders().find(function (item) {
        return item.track && item.track.kind === 'audio';
    });
    if (!sender || typeof sender.replaceTrack !== 'function') {
        stopIdleSilentTrack(silentTrack, { _idleAudioContext: silentStream._idleAudioContext });
        return false;
    }
    await sender.replaceTrack(silentTrack);
    try {
        oldTrack.enabled = false;
    } catch (e) {
        // Mute is best-effort once the sender no longer uses this track.
    }
    if (typeof session._localStream.removeTrack === 'function') {
        session._localStream.removeTrack(oldTrack);
    }
    try {
        oldTrack.stop();
    } catch (e) {
        // The device may already be released.
    }
    if (typeof session._localStream.addTrack === 'function') {
        session._localStream.addTrack(silentTrack);
    }
    if (session._idleAudioContext && session._idleAudioContext !== silentStream._idleAudioContext
        && typeof session._idleAudioContext.close === 'function') {
        Promise.resolve(session._idleAudioContext.close()).catch(function () {});
    }
    session._idleAudioContext = silentStream._idleAudioContext;
    return true;
}
