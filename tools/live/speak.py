"""Speaks for tools/live/speaker.mjs with NeuTTS Mini 1, on this computer: python speak.py <voices.json>

One JSON message a line comes in on standard input:
    {"id": 1, "voice": "scarlet", "speed": 1, "language": "en", "sentences": ["..."]}
    {"stop": 1}
and goes out on standard output. A message with "bytes" is followed by that many bytes of sound, 16 bits,
24,000 times a second, one channel:
    {"state": "preparing" | "ready" | "failed", "text": "...", "kind": "access"}
    {"id": 1, "bytes": 4800}
    {"id": 1, "done": true, "error": "..."}

It ends when standard input does, so it can't outlive the server that started it.
"""

import json
import os
import sys
import threading
from collections import deque

# Before the libraries read them. The first is NeuTTS's usage report, the second Hugging Face's.
os.environ["NEUTTS_TELEMETRY"] = "0"
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
os.environ["HF_HUB_DISABLE_PROGRESS_BARS"] = "1"

import numpy as np

REPO = "neuphonic/neutts-mini-1"
REVISION = "0d00c58515ae2063ef41a9781a64005a0bab6ed0"
RATE = 24_000
PAUSE = 0.16  # seconds between sentences


# ── Sound, a piece at a time ──
#
# Each stage takes samples as they come and gives back what it has finished. `end` gives the rest.


class Stretch:
    """Changes how long speech takes and not its pitch, by overlapping pieces where they fit best (WSOLA)."""

    SIZE, HOP, SEARCH = 720, 360, 200

    def __init__(self, tempo):
        self.tempo = tempo
        self.held = np.zeros(0, np.float32)
        self.window = (0.5 - 0.5 * np.cos(2 * np.pi * np.arange(self.SIZE) / self.SIZE)).astype(np.float32)
        self.tail = None
        self.at = 0.0  # where the next piece should come from, and where the last one would have gone on
        self.on = 0
        self.taken = self.given = 0

    def push(self, x):
        self.taken += len(x)
        return self._work(x)

    def end(self):
        want = round(self.taken / self.tempo) - self.given
        rest = self._work(np.zeros(self.SIZE * 2 + int(self.SIZE * self.tempo * 2), np.float32))
        return rest[: max(want, 0)]

    def _work(self, x):
        size, hop, search = self.SIZE, self.HOP, self.SEARCH
        self.held = held = np.concatenate((self.held, x))
        out = []
        while True:
            ideal = round(self.at)
            if max(ideal + search + size, self.on + hop) > len(held):
                break
            if self.tail is None:
                start = 0
                self.tail = held[:hop] * (1 - self.window[:hop])
            else:
                low = max(ideal - search, 0)
                near, wanted = held[low : ideal + search + hop], held[self.on : self.on + hop]
                power = np.cumsum(np.concatenate(([0.0], near.astype(np.float64) ** 2)))
                fit = np.correlate(near, wanted, "valid") / np.sqrt(power[hop:] - power[:-hop] + 1e-3)
                start = low + int(np.argmax(fit))
            piece = held[start : start + size] * self.window
            out.append(self.tail + piece[:hop])
            self.tail = piece[hop:]
            self.on = start + hop
            self.at += hop * self.tempo
        old = max(min(self.on, round(self.at) - search), 0)
        self.held = held[old:]
        self.on -= old
        self.at -= old
        done = np.concatenate(out) if out else np.zeros(0, np.float32)
        self.given += len(done)
        return done


class Resample:
    """Plays samples `ratio` times as fast, which raises pitch and formants together."""

    REACH = 16

    def __init__(self, ratio):
        self.ratio = ratio
        self.cut = min(1.0, 1 / ratio) * 0.97
        self.held = np.zeros(self.REACH, np.float32)
        self.at = float(self.REACH)

    def push(self, x):
        reach = self.REACH
        self.held = held = np.concatenate((self.held, x))
        count = int(np.ceil((len(held) - reach - self.at) / self.ratio))
        if count <= 0:
            return np.zeros(0, np.float32)
        places = self.at + np.arange(count) * self.ratio
        whole = places.astype(int)
        steps = np.arange(1 - reach, reach + 1)
        far = steps[None, :] - (places - whole)[:, None]
        weight = self.cut * np.sinc(self.cut * far) * np.cos(np.pi * far / (2 * reach + 1)) ** 2
        done = np.einsum("ij,ij->i", held[whole[:, None] + steps], weight).astype(np.float32)
        self.at += count * self.ratio
        old = int(self.at) - reach
        self.held = held[old:]
        self.at -= old
        return done

    def end(self):
        return self.push(np.zeros(self.REACH, np.float32))


class Convolve:
    """Adds what a room, or a filter, makes of the sound."""

    def __init__(self, response):
        self.response = response
        self.tail = np.zeros(len(response) - 1, np.float32)

    def push(self, x):
        if not len(x):
            return x
        size = len(x) + len(self.response) - 1
        n = 1 << (size - 1).bit_length()
        both = np.fft.irfft(np.fft.rfft(x, n) * np.fft.rfft(self.response, n), n)[:size].astype(np.float32)
        both[: len(self.tail)] += self.tail
        self.tail = both[len(x) :]
        return both[: len(x)]

    def end(self):
        return self.tail


def low_pass(cut, size=241):
    t = np.arange(size) - size // 2
    h = np.sinc(2 * cut / RATE * t) * np.hanning(size)
    return (h / h.sum()).astype(np.float32)


def room(wet, seconds):
    """A small dark room: four early echoes, then a tail that loses its high notes first."""
    n = int(RATE * seconds)
    noise = np.random.default_rng(11).standard_normal(n)
    t = np.arange(n) / RATE
    tail = np.zeros(n)
    for cut, life in ((600, 1.0), (1500, 0.6), (3200, 0.35)):
        tail += np.convolve(noise, low_pass(cut), "same") * np.exp(-6.9 * t / (seconds * life))
    tail[: int(0.012 * RATE)] = 0
    tail *= np.hanning(2 * n)[n:]
    for at, how in ((0.011, 0.5), (0.017, 0.38), (0.026, 0.3), (0.037, 0.22)):
        tail[int(at * RATE)] += how * np.abs(tail).max() * 6
    tail *= wet / np.sqrt(np.sum(tail**2))
    tail[0] = 1
    return tail.astype(np.float32)


class Chain:
    """Everything done to one voice between the model and the ear, over all the sentences of one answer."""

    def __init__(self, voice, speed=1.0):
        pitch = 2 ** (voice.get("pitch", 0) / 12)
        tempo = voice.get("tempo", 1) * speed
        self.first = []
        if abs(tempo / pitch - 1) > 0.005:
            self.first.append(Stretch(tempo / pitch))
        if pitch != 1:
            self.first.append(Resample(pitch))
        # An octave lower at the same pace, without what would make the words hard to follow.
        self.below = voice.get("below", 0)
        self.under = [Stretch(2), Resample(0.5), Convolve(low_pass(700))] if self.below else []
        self.wait = [np.zeros(0, np.float32)] * 2
        self.last = [Convolve(room(voice["room"], voice.get("size", 0.4)))] if voice.get("room") else []
        self.gain = 10 ** (voice.get("gain", 0) / 20)

    @staticmethod
    def _through(stages, x, end=False):
        for i, stage in enumerate(stages):
            x = np.concatenate((stage.push(x), stage.end())) if end else stage.push(x)
        return x

    def push(self, x, end=False):
        x = self._through(self.first, x, end)
        if self.under:
            pair = [np.concatenate(p) for p in zip(self.wait, (x, self._through(self.under, x, end)))]
            n = (max if end else min)(len(p) for p in pair)
            self.wait = [p[n:] for p in pair]
            high, low = (np.pad(p[:n], (0, n - len(p[:n]))) for p in pair)
            x = high + self.below * low
        x = self._through(self.last, x, end) * self.gain
        # Loud peaks bend instead of breaking.
        over = np.abs(x) > 0.7
        x[over] = np.sign(x[over]) * (0.7 + 0.3 * np.tanh((np.abs(x[over]) - 0.7) / 0.3))
        return x


class Edges:
    """Takes the click off both ends of a sentence."""

    def __init__(self, size=144):
        self.ramp = np.linspace(0, 1, size, dtype=np.float32)
        self.held = np.zeros(0, np.float32)
        self.begun = False

    def push(self, x):
        x = np.concatenate((self.held, x))
        size = len(self.ramp)
        if not self.begun:
            if len(x) < 2 * size:
                self.held = x
                return x[:0]
            x[:size] *= self.ramp
            self.begun = True
        self.held = x[-size:]
        return x[:-size]

    def end(self):
        n = min(len(self.held), len(self.ramp))
        self.held[len(self.held) - n :] *= self.ramp[::-1][:n]
        return self.held


# ── The model ──


class NoAccess(Exception):
    pass


def fetch(tell):
    """The folder with the model's files, downloaded with this computer's own sign-in if it has to be."""
    from huggingface_hub import snapshot_download
    from huggingface_hub.errors import HfHubHTTPError
    from neutts import NeuTTSMini
    from tqdm import tqdm

    names = [NeuTTSMini.BACKBONE_FILE, NeuTTSMini.DECODER_FILE]
    ask = {"repo_id": REPO, "revision": REVISION, "allow_patterns": ["config.json", *names]}

    def whole(folder):
        return all(os.path.isfile(os.path.join(folder, n)) for n in names)

    try:
        # Without a word to the internet, when it's here.
        folder = snapshot_download(**ask, local_files_only=True)
        if whole(folder):
            return folder
    except Exception:
        pass
    tell("Downloading the voice model from Hugging Face, about 80 MB. This happens once.")

    class Progress(tqdm):
        """Tells of every quarter of the bytes. Hugging Face counts files with another of these."""

        said = 0

        def __init__(self, *args, **kwargs):
            kwargs.pop("name", None)
            super().__init__(*args, **{**kwargs, "disable": False, "file": open(os.devnull, "w")})

        def update(self, n=1):
            super().update(n)
            part = int(4 * self.n / self.total) if self.unit == "B" and self.total and self.total > 5e7 else 0
            if part > Progress.said:
                Progress.said = part
                tell(f"Voice model: {part * 25}%")

    try:
        folder = snapshot_download(**ask, tqdm_class=Progress)
    except HfHubHTTPError as error:
        if getattr(error.response, "status_code", None) in (401, 403):
            raise NoAccess from error
        raise
    if not whole(folder):
        raise FileNotFoundError("the download is not complete")
    return folder


def load(tell):
    from neutts import NeuTTSMini

    folder = fetch(tell)

    # One thread makes speech about twenty times as fast as it is spoken. With more, the threads wait for
    # each other, and on a computer that is busy compiling that is slower than speech.
    return NeuTTSMini(folder, neural_engine="off", n_threads=1, telemetry=False)


def speak(model, voice, sentences, speed=1.0, language="en", on=lambda: True):
    """The sound of some sentences, in pieces, with None after each sentence. Stops when `on()` is false."""
    chain = Chain(voice, speed)
    silence = np.zeros(int(PAUSE * RATE * voice.get("pause", 1)), np.float32)
    said, trouble = 0, None
    for i, sentence in enumerate(sentences):
        edges = Edges()
        pieces = model.infer_stream(sentence, speaker=voice["speaker"], language=language)
        try:
            for piece in pieces:
                if not on():
                    return
                yield chain.push(edges.push(np.array(piece, np.float32)))
            said += 1
        except ValueError as error:  # nothing in it can be said, or it is too long
            trouble = error
        finally:
            pieces.close()
        yield chain.push(edges.end())
        if i < len(sentences) - 1:
            yield chain.push(silence.copy())
        yield None
    if trouble and not said:
        raise trouble
    yield chain.push(np.zeros(0, np.float32), end=True)


# ── The conversation with the server ──


def main():
    with open(sys.argv[1], encoding="utf-8") as file:
        voices = {v["id"]: v for v in json.load(file)}
    # The library prints as it goes, which would land among the messages.
    out = os.fdopen(os.dup(1), "wb", buffering=0)
    os.dup2(2, 1)
    sys.stdout = open(os.devnull, "w")

    def send(message, sound=b""):
        out.write(json.dumps(message).encode() + b"\n" + sound)

    jobs, news, stopped = deque(), threading.Condition(), set()

    def listen():
        for line in sys.stdin.buffer:
            message = json.loads(line)
            with news:
                if "stop" in message:
                    if any(j["id"] == message["stop"] for j in jobs) or message["stop"] == current["id"]:
                        stopped.add(message["stop"])
                else:
                    jobs.append(message)
                news.notify()
        os._exit(0)

    current = {"id": None}
    threading.Thread(target=listen, daemon=True).start()
    try:
        model = load(lambda text: send({"state": "preparing", "text": text}))
        for voice in voices.values():
            for _ in speak(model, voice, ["Ready."]):
                pass
    except NoAccess:
        return send({"state": "failed", "kind": "access", "text": "Hugging Face did not give this computer the voice model."})
    except Exception as error:
        return send({"state": "failed", "kind": "error", "text": f"{type(error).__name__}: {error}"[:500]})
    send({"state": "ready"})

    while True:
        with news:
            while not jobs:
                news.wait()
            job = jobs.popleft()
            name = current["id"] = job["id"]
        error = None
        try:
            if "sound" not in job:
                job["sound"] = speak(model, voices[job["voice"]], job["sentences"], job["speed"], job["language"], lambda name=name: name not in stopped)
            for piece in job["sound"]:
                if name in stopped:
                    break
                if piece is None:
                    # One sentence each, so that a long answer to one person doesn't keep another waiting.
                    with news:
                        jobs.append(job)
                    break
                if len(piece):
                    send({"id": name, "bytes": 2 * len(piece)}, (piece * 32767).astype("<i2").tobytes())
            else:
                stopped.add(name)
        except Exception as problem:
            error = f"{type(problem).__name__}: {problem}"[:500]
            stopped.add(name)
        if name in stopped and "sound" in job:
            job["sound"].close()
        with news:
            current["id"] = None
            if name in stopped:
                stopped.discard(name)
                if job in jobs:
                    jobs.remove(job)
                send({"id": name, "done": True, **({"error": error} if error else {})})


if __name__ == "__main__":
    main()
