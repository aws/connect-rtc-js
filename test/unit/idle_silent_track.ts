import * as sinon from 'sinon';
import * as chai from 'chai';
import sinonChai from 'sinon-chai';
chai.use(sinonChai);
import {
    createSilentMediaStream,
    isIdleSilentTrack,
    isStandardBrowserStrategy,
    replaceSenderWithSilentTrack,
    sessionHoldsIdleSilentTrack,
    stopIdleSilentTrack
} from '../../src/idle_silent_track';

const expect = chai.expect;

function installFakeAudioContext() {
    const fakeTrack = { kind: 'audio', stop: sinon.spy(), enabled: true };
    (globalThis as any).AudioContext = function () {
        this.close = sinon.stub().resolves();
        this.createOscillator = () => ({ connect: sinon.stub(), start: sinon.stub() });
        this.createGain = () => ({ gain: { value: 0 }, connect: sinon.stub() });
        this.createMediaStreamDestination = () => ({
            stream: {
                getAudioTracks: () => [fakeTrack]
            }
        });
    };
    return fakeTrack;
}

describe('idle_silent_track', () => {
    afterEach(() => {
        delete (globalThis as any).AudioContext;
        sinon.restore();
    });

    it('marks a silent track so it can be identified later', () => {
        const fakeTrack = installFakeAudioContext();
        const stream = createSilentMediaStream();
        expect(stream.getAudioTracks()[0]).to.equal(fakeTrack);
        expect(isIdleSilentTrack(fakeTrack)).to.be.true;
        expect(isIdleSilentTrack({ kind: 'audio' } as any)).to.be.false;
    });

    it('identifies StandardStrategy only', () => {
        expect(isStandardBrowserStrategy({ getStrategyName: () => 'StandardStrategy' })).to.be.true;
        expect(isStandardBrowserStrategy({ getStrategyName: () => 'CitrixVDIStrategy' })).to.be.false;
        expect(isStandardBrowserStrategy(null)).to.be.false;
    });

    it('stops a silent track and closes the idle AudioContext', () => {
        const fakeTrack = installFakeAudioContext();
        const stream = createSilentMediaStream();
        const session = { _idleAudioContext: stream._idleAudioContext };
        stopIdleSilentTrack(fakeTrack, session);
        expect(fakeTrack.stop).to.have.been.calledOnce;
        expect(session._idleAudioContext).to.be.null;
    });

    it('replaces a microphone sender with a silent track and stops the microphone', async () => {
        installFakeAudioContext();
        const oldStop = sinon.spy();
        const oldTrack = { kind: 'audio', enabled: true, stop: oldStop };
        const replaceTrack = sinon.stub().resolves();
        const session: any = {
            _strategy: { getStrategyName: () => 'StandardStrategy' },
            _pc: {
                getSenders: () => [{ track: { kind: 'audio' }, replaceTrack }]
            },
            _localStream: {
                getAudioTracks: () => [oldTrack],
                removeTrack: sinon.spy(),
                addTrack: sinon.spy()
            }
        };

        const replaced = await replaceSenderWithSilentTrack(session);
        expect(replaced).to.be.true;
        expect(replaceTrack).to.have.been.calledOnce;
        expect(oldStop).to.have.been.calledOnce;
        expect(session._localStream.removeTrack).to.have.been.calledWith(oldTrack);
    });

    it('does not stop a user-provided microphone', async () => {
        installFakeAudioContext();
        const oldStop = sinon.spy();
        const replaceTrack = sinon.stub().resolves();
        const session: any = {
            _isUserProvidedStream: true,
            _strategy: { getStrategyName: () => 'StandardStrategy' },
            _pc: {
                getSenders: () => [{ track: { kind: 'audio' }, replaceTrack }]
            },
            _localStream: {
                getAudioTracks: () => [{ kind: 'audio', stop: oldStop }]
            }
        };
        const replaced = await replaceSenderWithSilentTrack(session);
        expect(replaced).to.be.false;
        expect(oldStop).to.not.have.been.called;
        expect(replaceTrack).to.not.have.been.called;
    });

    it('sessionHoldsIdleSilentTrack is true only for silent tracks', () => {
        const fakeTrack = installFakeAudioContext();
        const stream = createSilentMediaStream();
        expect(sessionHoldsIdleSilentTrack({ _localStream: stream })).to.be.true;
        expect(sessionHoldsIdleSilentTrack({
            _localStream: { getAudioTracks: () => [fakeTrack] }
        })).to.be.true;
        expect(sessionHoldsIdleSilentTrack({
            _localStream: { getAudioTracks: () => [{ kind: 'audio' }] }
        })).to.be.false;
        expect(sessionHoldsIdleSilentTrack(null)).to.be.false;
    });

    it('does not stop a redirected VDI microphone', async () => {
        installFakeAudioContext();
        const oldStop = sinon.spy();
        const session: any = {
            _strategy: { getStrategyName: () => 'CitrixVDIStrategy' },
            _pc: {
                getSenders: () => [{ track: { kind: 'audio' }, replaceTrack: sinon.stub().resolves() }]
            },
            _localStream: {
                getAudioTracks: () => [{ kind: 'audio', stop: oldStop }]
            }
        };
        const replaced = await replaceSenderWithSilentTrack(session);
        expect(replaced).to.be.false;
        expect(oldStop).to.not.have.been.called;
    });
});
