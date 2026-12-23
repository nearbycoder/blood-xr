"""Checks the sound stages of tools/live/speak.py: python live-model.py <folder of speak.py>. No model needed."""

import sys

sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[1])
import numpy as np
import speak

rng = np.random.default_rng(1)
t = np.arange(48_000) / speak.RATE
hum = (sum(np.sin(2 * np.pi * 140 * k * t) / k for k in range(1, 12)) * 0.15).astype(np.float32)


def through(voice, low, high, speed=1.0):
    chain, out, at = speak.Chain(voice, speed), [], 0
    while at < len(hum):
        n = int(rng.integers(low, high))
        out.append(chain.push(hum[at : at + n].copy()))
        at += n
    return np.concatenate((*out, chain.push(np.zeros(0, np.float32), end=True)))


def pitch(y):
    y = y[12_000:20_192] * np.hanning(8192)
    a = np.fft.irfft(np.abs(np.fft.rfft(y, 16_384)) ** 2)
    return speak.RATE / (60 + np.argmax(a[60:600]))


for voice, speed, length, tone in (
    ({}, 1, 1, 140),
    ({"tempo": 0.8}, 1, 1.25, 140),
    ({"pitch": -4}, 1.25, 0.8, 111),
    ({"pitch": 5, "tempo": 1.1}, 1, 0.909, 187),
    ({"below": 1}, 1, 1.005, 70),
    ({"pitch": -3, "below": 0.3, "room": 0.3, "size": 0.4}, 1, 1.2, None),
):
    small, large = through(voice, 100, 900, speed), through(voice, 5000, 16_000, speed)
    # However the model cuts its speech up, the same comes out, so no cut can be heard.
    assert len(small) == len(large) and np.abs(small - large).max() < 1e-5, voice
    assert abs(len(small) / len(hum) - length) < 0.01, (voice, len(small) / len(hum))
    assert tone is None or abs(pitch(small) - tone) < 2, (voice, pitch(small))
    assert np.abs(small).max() < 1

edges = speak.Edges()
soft = np.concatenate([edges.push(np.ones(n, np.float32)) for n in (50, 100, 700, 3)] + [edges.end()])
assert len(soft) == 853 and soft[0] == 0 and soft[-1] == 0 and np.abs(np.diff(soft)).max() < 0.01
loud = speak.Chain({"gain": 20}).push(np.linspace(-1, 1, 999, dtype=np.float32))
assert np.abs(loud).max() <= 1 and (np.diff(loud) >= 0).all()
print("sound")
