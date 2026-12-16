"""SWAY day sessions. Fifteen instrumental arrangements from synthesized sources.
Run with Python 3, NumPy and macOS afconvert. Example: python3 render.py blue-hour
With no arguments, render the entire set. No network or sample libraries needed.
"""

import json
import math
import subprocess
import sys
import tempfile
import wave
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
SR, PI = 44100, np.pi
TAU = PI * 2
sin, exp = np.sin, np.exp
MANIFEST = json.loads((HERE / "tracks.js").read_text().split("=", 1)[1].strip().rstrip(";"))


# Scale degree -> bass note, upper voices (relative to the tonic).
# Keep ninths high and let the left hand drop the fifth when the line needs space.
HARMONY = {
    "I": (0, [4, 7, 11, 14]),
    "I6": (0, [4, 7, 9, 14]),
    "ii": (2, [5, 9, 12, 16]),
    "iii": (4, [7, 11, 14, 19]),
    "IV": (5, [4, 9, 12, 19]),
    "IV6": (5, [2, 9, 12, 19]),
    "V": (7, [5, 9, 11, 16]),
    "Vs": (7, [5, 9, 12, 16]),
    "vi": (9, [4, 7, 12, 11]),
    "vii": (11, [5, 9, 14, 17]),
    "II": (2, [6, 9, 12, 16]),
    "III": (4, [8, 11, 14, 17]),
    "VI": (9, [4, 7, 13, 16]),
    "iv": (5, [2, 8, 12, 19]),
    "bVII": (10, [5, 8, 12, 14]),
    "I3": (4, [7, 11, 12, 14]),
    "v": (7, [5, 10, 14, 17]),
    "I7": (0, [4, 7, 10, 14]),
    "I5": (7, [4, 7, 12, 14]),
}
# Eighth-note chart. 1 is the high tonic; a,b,0 are 5,6,7 below it.
# Dot = silence, dash = tie. Each head has a separate middle eight.
DEG = dict(zip("ab0123456789", [-5, -3, -1, 0, 2, 4, 5, 7, 9, 11, 12, 14]))
# key offset from C, swing delay (beats), comp, melody, counterline,
# harmony & top line for section A and B.
SCORES = {
    "porch-light": (
        -3,
        0.093,
        "rhodes",
        "felt",
        "flute",
        "IV iii ii V iii vi ii V",
        "..3-2-1- 0--.a.02 3-2--1.. b---..a. 0-2-3-5- 3----.21 2-.1-b.1 0---....",
        "vi I3 IV I vii III vi Vs",
        "5---..3- 2--0..1. b--1--2- 3---.... 4--3.4-2 0--.a-0- 1----..b a---....",
    ),
    "soft-focus": (
        2,
        0.057,
        "nylon",
        "vibes",
        "wurly",
        "I VI ii V I IV6 iii vi",
        "3-5-3..2 1--.a-b- 2---1-2. 3-2--0.. .35-6-53 2--.1-b- a----0-2 1---....",
        "IV V vi vi ii II Vs V",
        "1--.b-.1 2--.3-.5 6--5--3- ....2-3- 4-6--5.3 2---..b- 1--3-2.. 0---....",
    ),
    "rain-check": (
        -5,
        0.12,
        "felt",
        "rhodes",
        "vibes",
        "vi IV I V vi ii iii III",
        "5----.32 .1--b--- a---..02 3-2--... .5--3-.5 6-4--3.. 2---.30- ....a.0.",
        "IV iii ii Vs IV iii ii III",
        ".b-12--- 3---50-- 1--.b--- a-----.. b.1-2--. 3.5-3--. 4--32-1- 0---....",
    ),
    "late-checkout": (
        1,
        0.083,
        "wurly",
        "mute",
        "nylon",
        "ii V I6 vi ii V iii VI",
        "..4-32.1 .02--3-. 5----.32 1--b--.. .1-24-32 .0-.2-.3 .5---.3- 2--1....",
        "IV iv I iii IV bVII I VI",
        "3-5-6-5- 4--1..a- b-1--.2- 3--..... 6--53.21 2-4--.2- 3--.2-1- ..a--...",
    ),
    "graph-paper": (
        -1,
        0.047,
        "pluck",
        "marimba",
        "rhodes",
        "vi iii IV Vs vi ii IV V",
        "1-3.5..3 .20--.a. b-1.3.21 2---..0. 1-3.5..6 .43--.2. 1-b.1-.2 0---....",
        "ii iii IV vi ii iii IV Vs",
        "2-.4.6-4 5-.3.2-0 1-3-5--. 3----... b-.1.2-4 3-.2.0-a 1-b-1--. 2----...",
    ),
    "blue-hour": (
        -2,
        0.154,
        "felt",
        "mute",
        "vibes",
        "ii V I vi ii V I VI",
        ".2-34-65 3--2.0-2 3----.5- 6-53.2.1 b.1-2-4- .32-0--2 1-3---.. ..a--.b.",
        "iii VI ii V iii VI ii V",
        "5-3--.20 .b-a.-b. 1-23-4-6 5----..6 7-5--.32 .1-b--.1 2-4-.321 0---....",
    ),
    "lemon-twist": (
        3,
        0,
        "nylon",
        "flute",
        "felt",
        "I6 I6 ii V I6 VI ii V",
        "3-.5--35 .6-53-2. 4-.6--46 .5-32--. 3-.5-.68 .6--3-1. 2-.4-321 .0--..2.",
        "v I7 IV IV6 iv bVII I6 V",
        "2-.4--24 .5--3-2. 1-.3--15 .6--5-3. 4--1-.4- 2-4-2--. 3--.1-3- 2----...",
    ),
    "table-for-two": (
        -4,
        0.102,
        "rhodes",
        "vibes",
        "mute",
        "IV V iii VI ii V I I7",
        "3----.51 2-3--.5- 7--5-3.. 6----... .4-32.b1 0-2--.b- a------- ....a.0.",
        "IV IV6 iv bVII iii VI ii V",
        "1--.3-5- 6---5-3- 4--1..4- 2----..3 5---..7- 6-.3-2.3 4--6-4.3 2----...",
    ),
    "half-step": (
        -5,
        0.165,
        "felt",
        "nylon",
        "vibes",
        "I6 vi ii V iii VI ii V",
        "3-567-8. 6-53-1.3 4-6-4532 0--..a02 3-5-7-52 6-31-b.1 2-432-1b a----...",
        "iii VI ii V v I7 IV V",
        "7-5.32-0 6-3.21-b 4-23-4-6 5---..53 2-4.52-4 3-21-2.3 5-6-8132 0---....",
    ),
    "silk-route": (
        0,
        0.036,
        "wurly",
        "marimba",
        "flute",
        "vi vi ii V iii III vi III",
        "...3-15- .3-12-b- ...4-26- .5-32-0- ...5-37- .5-32-0- 1-.b-1.. ....a0b0",
        "IV iii ii vi IV iii vii III",
        "6--.5-3. 5--.3-2. 4--.2-1. b---..13 6--.5-3. 7--.5-3. 4-2-0-a- 0----...",
    ),
    "first-snow": (
        2,
        0,
        "mist",
        "felt",
        "bells",
        "I IV vi Vs I3 IV ii Vs",
        "5------- ..3--.2- 1------- ........ 0---2--- 3-----5- 4----3-- 2-------",
        "vi IV I V vi IV I5 V",
        "8-----5- 6------- 5---3--- ........ 3---5--- 1------- 2----1-- 0-------",
    ),
    "tidal-glass": (
        -4,
        0,
        "organ",
        "bells",
        "vibes",
        "ii ii I5 I5 IV IV Vs Vs",
        "2---4-6- 3------- .2-----0 ..a----- 1---3-5- 6------- .5-----3 ..2-----",
        "vi vi iii iii IV IV ii Vs",
        "1--3--5- 6------- 7--5--2- 3------- 6---5-3- 1------- 4---2-1- 2-------",
    ),
    "daybreak": (
        0,
        0.024,
        "string",
        "pluck",
        "felt",
        "I3 IV vi V I3 IV ii V",
        ".3-5--3- .1-2--3- 5--6-8-- ........ .3-5--7- .6-5--3- 2--1-b-- 0-------",
        "I I3 IV IV vi I5 ii Vs",
        "1-2-3--- 5------- 6-5-3--- 1------- 8-6-5--- 3------- 4-3-2--- 1-------",
    ),
    "low-orbit": (
        -1,
        0,
        "mist",
        "organ",
        "nylon",
        "vi vi IV IV iii III vi vi",
        "a------- ........ b---1--- 3------- 2------- ..0----- 1------- ........",
        "IV IV I3 I3 ii ii vi vi",
        "6------- ..5-3--- 5------- ..3-2--- 1---b--- ....2--- 1------- ........",
    ),
    "paper-moon": (
        4,
        0.046,
        "string",
        "nylon",
        "bells",
        "I6 iii IV I6 vi iii IV Vs",
        "3--.5--- .2--0--- b--.1--- a------- 1--.3--- .5--2--- 3--.1--- 2-------",
        "ii vi iii IV ii vi I5 V",
        "4---..6- 5------- 3---..5- 6------- 4---..3- 1------- 2---..1- 0-------",
    ),
}


def time(duration):
    return np.arange(round(SR * duration), dtype=np.float32) / SR


def gate(t, rise, release):
    return np.minimum(1, t / rise) * np.minimum(1, (t[-1] - t) / release)


def noise(rng, t, lo, hi):
    size = 1 << (len(t) - 1).bit_length()
    src = rng.standard_normal(size, dtype=np.float32)
    bins = np.fft.rfftfreq(size, 1 / SR)
    filt = 1 / (1 + (bins / hi) ** 5)
    filt *= 1 - 1 / (1 + (bins / lo) ** 4)
    y = np.fft.irfft(np.fft.rfft(src) * filt.astype("f"))[: len(t)]
    return y / max(0.00001, y.std())


def tone(inst, pitch, dur, rng):
    t = time(dur)
    f = 440 * 2 ** ((pitch - 69) / 12)
    p = TAU * f * t
    # A gentle per-note intonation drift, and an independent pick trajectory.
    p += 0.065 * sin(TAU * t * rng.uniform(0.35, 1.2) + rng.uniform(0, TAU))
    attack, release = 0.004, 0.09
    if inst in ("mist", "string", "organ"):
        attack = {"mist": 0.7, "string": 0.39, "organ": 0.18}[inst]
        release = min(1.72, dur * 0.47)
        x = np.zeros_like(t)
        rates = {"mist": (0.9968, 1.003), "string": (0.993, 1, 1.005), "organ": (1, 1.002)}[inst]
        for ratio in rates:
            ph = p * ratio + 0.3 * sin(4 * t) + rng.uniform(0, TAU)
            voice = sin(ph) + (0.12 if inst == "mist" else 0.29) * sin(ph * 2)
            if inst == "string":
                voice += (
                    0.24 * sin(ph * 3)
                    + 0.13 * sin(ph * 4)
                    + 0.090 * sin(ph * 5)
                    + 0.05 * sin(ph * 7)
                )
            elif inst == "organ":
                voice += 0.25 * sin(ph * 3) + 0.08 * sin(ph * 6)
            x += voice
        x *= (0.88 + 0.12 * sin(2 * t + rng.uniform(0, TAU))) / np.sqrt(len(rates))
    elif inst in ("rhodes", "wurly"):
        brightness = 0.34 if inst == "rhodes" else 0.83
        x = sin(p + brightness * exp(-t / 0.28) * sin(2.002 * p))
        x += 0.15 * sin(4.991 * p) * exp(-t / 0.10) + 0.32 * sin(2 * p) * exp(-t / 0.48)
        x *= (0.88 + 0.12 * sin(30 * t)) * exp(-t / 1.17)
        if inst == "wurly":
            x = np.tanh(1.4 * x)
    elif inst == "felt":
        attack, release = 0.009, 0.23
        x = np.zeros_like(t)
        for k, a in enumerate([0.76, 0.43, 0.26, 0.11, 0.062, 0.04, 0.018], 1):
            ph = p * k * math.sqrt(1 + 0.00016 * k * k)
            x += a * (sin(ph) + 0.49 * sin(1.0016 * ph)) * exp(-t * (0.54 + 0.14 * k**1.5))
        x += 0.042 * noise(rng, t, 205, 2670) * exp(-t / 0.031)
    elif inst in ("pluck", "nylon", "upright"):
        # Stiff-string harmonics. Pick position determines the spectral notches.
        release = 0.06
        pick = rng.uniform(0.25, 0.33) if inst == "upright" else rng.uniform(0.16, 0.31)
        d = {"nylon": 0.74, "upright": 0.59, "pluck": 0.31}[inst]
        x = np.zeros_like(t)
        for k in range(1, min(14, int(17000 / f))):
            stretch = 1 + 0.000047 * k * k
            strength = sin(PI * pick * k) / k ** (1.51 if inst == "upright" else 1.25)
            x += (
                strength
                * sin(p * k * stretch + 0.26 * (1 - exp(-40 * t)) * k)
                * exp(-t * (0.58 + 0.31 * k) / d)
            )
        x *= 1.18 / sin(PI * pick)
        x += (0.14 if inst == "upright" else 0.054) * noise(rng, t, 220, 2800) * exp(-t / 0.014)
        if inst == "upright":
            x = 0.82 * np.tanh(0.91 * x) + 0.32 * sin(p + 0.11) * exp(-t / 0.25)
            attack = 0.008
    elif inst == "sub":
        p += 0.38 * (1 - exp(-42 * t))
        x = np.tanh(1.16 * (sin(p) + 0.23 * sin(2 * p) + 0.12 * sin(3 * p) * exp(-t / 0.23))) * exp(
            -t / 1.94
        )
    elif inst in ("vibes", "bells", "marimba"):
        attack, release = 0.002, min(dur * 0.39, 0.32)
        sustain = {"vibes": 1.29, "bells": 1.88, "marimba": 0.35}[inst]
        x = sin(p) * exp(-t / sustain)
        x += 0.19 * sin(3.996 * p) * exp(-t / (0.03 + sustain * 0.24))
        if f * 9.14 < 16000:
            x += 0.082 * sin(9.14 * p) * exp(-t / 0.052)
        if inst == "bells":
            x += 0.36 * sin(1.004 * p) * exp(-t / 1.64) + 0.21 * sin(2.004 * p) * exp(-t / 0.87)
            attack = 0.009
        elif inst == "vibes":
            x *= 0.85 + 0.15 * sin(34 * t)
        else:
            x += 0.18 * sin(p * 1.999) * exp(-t / 0.11) + 0.08 * noise(rng, t, 550, 3500) * exp(
                -t / 0.014
            )
    elif inst in ("mute", "flute"):
        attack, release = 0.045, 0.075
        vib = 0.52 * sin(TAU * rng.uniform(4.5, 5.36) * t) * (1 - exp(-4 * t))
        p += vib + 1.5 * (exp(-t / 0.046) - exp(-t / 0.018))
        x = sin(p) + 0.18 * sin(2 * p) + 0.08 * sin(3 * p)
        if inst == "mute":
            bite = 0.42 + 0.22 * exp(-t / 0.21) + 0.08 * sin(TAU * 5.1 * t)
            x += bite * (
                0.76 * sin(2 * p)
                + 0.46 * sin(3 * p)
                + 0.58 * sin(4 * p)
                + 0.27 * sin(5 * p)
                + 0.19 * sin(6 * p)
            )
            x *= 0.86 * exp(-t / 2)
        else:
            x += 0.029 * noise(rng, t, 2050, 6500)
            x *= 0.95 + 0.05 * sin(29 * t)
    else:
        raise ValueError(inst)
    return x * gate(t, min(dur * 0.24, attack), min(dur * 0.42, release))


def kit(rng, jazz, variant):
    t = time(0.47)
    ph = TAU * (
        (56 + variant * 1.75) * t + 2.0 * (1 - exp(-t / 0.017)) + 0.07 * (1 - exp(-t / 0.002))
    )
    y = sin(ph) * exp(-t / (0.088 if jazz else 0.14))
    y += 0.18 * noise(rng, t, 800, 4800) * exp(-t / 0.007)
    kick = np.tanh(1.6 * y) * gate(t, 0.0015, 0.065)
    t = time(0.32)
    # Each groove gets a different wire tension, damping, and resonant shell.
    top = (4410, 5300, 3600, 4650, 5650)[variant]
    decay = (0.072, 0.052, 0.096, 0.062, 0.041)[variant]
    x = noise(rng, t, 810, top) + 0.32 * noise(rng, t, 290, 1190)
    y = (
        0.74
        * sin(TAU * ((173 + variant * 11) * t + 0.31 * (1 - exp(-t / 0.008))))
        * exp(-t / 0.056)
    )
    y += (0.43, 0.41, 0.29, 0.49, 0.37)[variant] * x * exp(-t / decay)
    if variant == 3:
        y += 0.27 * noise(rng, t, 734, 4120) * exp(-np.abs(t - 0.021) / 0.013)
    if variant == 2:
        y = 0.73 * y + 0.23 * noise(rng, t, 410, 2400) * exp(-t / 0.11)
    snare = np.tanh(y * 1.36) * gate(t, 0.00075, 0.05)
    y = 0.7 * sin(TAU * 436 * t) + 0.61 * sin(TAU * 1282 * t) + 0.28 * sin(TAU * 1644 * t)
    rim = (y + 0.54 * x) * exp(-t / 0.024) * gate(t, 0.00045, 0.025)
    t = time(0.51)
    brush = noise(rng, t, 1600, 5500) * gate(t, 0.085, 0.17) * exp(-t / 0.18)
    hats = []
    for length in [0.042, 0.067, 0.132, 0.31]:
        t = time(length * 5)
        metal = sum(
            sin(TAU * i * t + 0.87 * sin(TAU * (1840 + variant * 154) * t))
            for i in (2311, 3376, 4194, 6621)
        )
        hat = 0.47 * noise(rng, t, 4100, 10300) + 0.12 * metal
        hats.append(hat * exp(-t / length) * gate(t, 0.001, 0.03))
    return kick, snare, rim, brush, hats


class Studio:
    def __init__(self, info, idx):
        self.stem = Path(info["url"]).stem
        self.beat = 60 / info["bpm"]
        self.variant = idx % 5
        self.jazz = info["genre"] == "Jazz"
        self.amb = info["genre"] == "Ambient"
        self.rng = np.random.default_rng(9175 + idx)
        self.bars = round(info["duration"] / (4 * self.beat))
        self.size = round(self.bars * 4 * self.beat * SR)
        self.dry = np.zeros((2, self.size), dtype=np.float32)
        self.wet = np.zeros_like(self.dry)
        self.drums = kit(self.rng, self.jazz, self.variant)
        self.kicks = []
        self.key, self.swing, self.comp, self.lead, self.answer, *self.chart = SCORES[self.stem]

    def add(self, beat, x, gain, pan=0, wet=0.14):
        start = round(beat * self.beat * SR)
        if start < 0:
            x = x[-start:]
            start = 0
        if start >= self.size:
            return
        length = min(self.size - start, len(x))
        for c, amount in enumerate([1 - pan, 1 + pan]):
            y = x[:length] * (gain * math.sqrt(amount))
            self.dry[c, start : start + length] += y
            if wet:
                self.wet[c, start : start + length] += y * wet

    def play(self, at, voice, note, beats, level, pan=0, room=0.2, echo=0):
        x = tone(voice, note, beats * self.beat, self.rng)
        level *= self.rng.uniform(0.925, 1.075)
        self.add(at, x, level, pan, room)
        if echo:
            self.add(at + 0.75, x, echo * level, 0.59, 0.34)
            self.add(at + 1.5, x, echo * 0.43 * level, -0.59, 0.42)

    def beatkit(self, i, energy):
        a, v = i * 4, self.variant
        k, s, r, b, h = self.drums
        chance = self.rng.random
        # Drum kits are deliberately slightly behind the bass.
        if self.jazz:
            # Ballad swing, bossa, half-time brushes, bebop, Latin crossover.
            patterns = [(0, 2), (0, 1.5, 2, 3.5), (0, 2.5), (0, 2), (0, 1.75, 3)]
            for j, at in enumerate(patterns[v]):
                self.add(
                    a + at,
                    k,
                    (0.37 if v != 3 else 0.21) * energy * (1 if j == 0 else 0.79),
                    0,
                    0.06,
                )
            for at in (1, 2.5, 3.5) if v in (1, 4) and i % 2 else (1, 3):
                self.add(a + at + 0.013, r, energy * (0.194 if v in (1, 4) else 0.106), -0.26, 0.21)
            if v in (0, 2, 3):
                for at in (0, 1.08, 2, 3.09):
                    self.add(
                        a + at + self.rng.uniform(-0.027, 0.036),
                        b,
                        (0.061 if v != 3 else 0.041) * energy,
                        -0.35,
                    )
                for at in [0, 1, 1.5 + self.swing, 2, 3, 3.5 + self.swing]:
                    self.add(a + at, h[3], energy * (0.079 if at % 1 == 0 else 0.044), 0.41)
                if i % 4 == 3:
                    self.add(a + 3.5 + self.swing, s, energy * 0.165, -0.15)
            else:
                for j in range(8):
                    self.add(
                        a + j * 0.5 + 0.008 * chance(),
                        h[j % 3 == 0],
                        energy * (0.080 if j % 2 == 1 else 0.045),
                        0.38,
                    )
                if v == 4:
                    for at in (0.75, 1.5, 2, 3.5):
                        self.add(a + at, r[::2], 0.075 * energy, 0.49)
        else:
            patterns = [
                (0, 1.5, 2.25),
                (0, 0.75, 2, 2.5),
                (0, 1.75, 2.5),
                (0, 0.5, 1.75, 2.25),
                (0, 1.5, 2.75),
            ]
            for at in patterns[v]:
                pos = a + at + (self.swing if at % 1 == 0.5 else 0)
                self.add(pos, k, 0.69 * energy * (1 if at % 1 == 0 else 0.77), 0, 0.015)
                self.kicks.append(round(pos * self.beat * SR))
            for at in (1, 3):
                self.add(
                    a + at + 0.03, s, energy * (0.327, 0.299, 0.303, 0.344, 0.293)[v], -0.08, 0.105
                )
                if v in (0, 2, 3):
                    self.add(
                        a + at + 0.052, r, energy * (0.081, 0.084, 0.133, 0.091, 0.084)[v], 0.31
                    )
            for j in range(8):
                at = a + j * 0.5 + (j % 2) * self.swing + self.rng.uniform(0.001, 0.019)
                item = 2 if (i % 4 == 3 and j == 6) else int(j % 2 == 0)
                self.add(at, h[item], energy * (0.100 if j % 2 else 0.066), 0.39 - 0.17 * (j % 2))
            if i % 2:
                self.add(a + 2.5 + self.swing, s, 0.084 * energy, -0.18)
                self.add(a + 3.75, h[0], energy * 0.064, -0.43)
            if i % 4 == 3:
                for j in range(3):
                    self.add(a + 3.25 + j * 0.25, r, (0.13 - 0.018 * j) * energy, 0.28)

    def comping(self, i, voicing, energy, bridge):
        # Similar voicings move together. Reverse the strum on upstrokes.
        v, a = self.variant, i * 4
        keys = sorted(60 + self.key + k - 12 for k in voicing)
        if keys[0] < 49:
            keys = keys[1:] + [keys[0] + 12]
        if self.jazz:
            patterns = [
                [(0, 1.19), (1.5, 0.56), (3, 0.56)],
                [(0, 0.65), (1.5, 0.44), (2.5, 0.64)],
                [(0, 2.11), (2.5, 1.36)],
                [(0.5, 0.69), (2, 0.53), (3.5, 0.36)],
                [(0, 0.39), (0.75, 0.46), (2, 0.53), (3.5, 0.39)],
            ]
            strokes = (
                patterns[v]
                if i % 2 == 0
                else [
                    [(0, 0.59), (2.5, 1.36)],
                    [(0.5, 0.57), (1.5, 0.55), (3, 0.63)],
                    [(0, 1.84), (2, 0.55), (3, 0.57)],
                    [(0, 1.27), (2.5, 0.57)],
                    [(0.5, 0.49), (1.25, 0.42), (2.75, 0.53)],
                ][v]
            )
        else:
            strokes = [
                [(0, 2.19), (2.5, 1.36)],
                [(0, 0.96), (1.5, 0.51), (2.5, 1.32)],
                [(0, 3.24)],
                [(0, 0.91), (1.5, 0.58), (2.25, 1.74)],
                [(0, 0.63), (0.75, 0.57), (1.5, 0.63), (2.75, 0.72)],
            ][v]
        if energy < 0.55 or self.amb:
            strokes = [(0, 5.18 if self.amb else 3.66)]
        for j, (at, d) in enumerate(strokes):
            pos = a + at + (self.swing if at % 1 == 0.5 else 0)
            for n, midi in enumerate(keys if j % 2 == 0 else keys[::-1]):
                if n == 2 and j > 0 and i % 2 == 1:
                    continue
                spread = 0.18 if self.amb else 0.018 if self.comp == "nylon" else 0.010
                if bridge and self.comp in ("felt", "rhodes") and energy < 0.7:
                    spread = 0.126
                vol = (0.129 if not self.amb else 0.142) * (1 if j == 0 else 0.81)
                if self.comp in ("pluck", "nylon"):
                    vol *= 1.29
                self.play(
                    pos + spread * n + self.rng.uniform(0, 0.013),
                    self.comp,
                    midi,
                    d,
                    vol,
                    (-0.59, 0.19, -0.17, 0.51)[n],
                    0.63 if self.amb else 0.18,
                )
        if not self.amb and energy > 0.9 and (i % 4 == 0 or i % 4 == 1):
            for p, midi in enumerate((keys[1], keys[3])):
                self.play(
                    a + 0.087, "organ" if self.jazz else "mist", midi, 4.19, 0.045, -0.54 + p, 0.32
                )
        # In the beatless pieces the backing ostinato provides the pulse.
        if self.amb:
            pattern = [
                [(0, 0), (1.5, 2), (2.5, 1)],
                [(0, 1), (0.75, 3), (1.5, 2), (2.75, 0)],
                [(0, 0), (0.5, 1), (1, 2), (1.5, 3), (2, 1), (2.5, 2), (3, 3), (3.5, 2)],
                [(0, 0), (2, 1)],
                [(0, 0), (0.75, 2), (1.5, 3), (2, 1), (2.75, 3), (3.5, 2)],
            ][v]
            if energy < 0.5:
                pattern = pattern[:1]
            for j, (at, k) in enumerate(pattern):
                midi = keys[k] + (12 if i % 4 == 3 and j > 1 else 0)
                inst = ["nylon", "vibes", "felt", "bells", "pluck"][v]
                self.play(a + at, inst, midi, 1.45, 0.137 * energy, 0.43 * (-1) ** k, 0.64, 0.22)
            if energy > 0.88 and i % 2 == 0:
                self.play(
                    a + 1.0,
                    "string" if self.comp == "mist" else "mist",
                    keys[-1] + 12,
                    6.7,
                    0.066,
                    0.28,
                    0.84,
                )

    def low_line(self, i, chord, nxt, energy):
        a, v = i * 4, self.variant
        diff = self.key + HARMONY[chord][0]
        low = 33 if self.amb else 34 if not self.jazz else 37
        midi = low + (36 + diff - low) % 12
        target = low + (36 + self.key + HARMONY[nxt][0] - low) % 12
        third = next(
            (
                k
                for k in (3, 4, 5)
                if (HARMONY[chord][0] + k) % 12 in [p % 12 for p in HARMONY[chord][1]]
            ),
            4,
        )
        if self.amb:
            self.play(a, "mist", midi, 5.1, 0.21, 0, 0.13)
            self.play(a, "sub", midi, 3.83, 0.19 * energy, 0, 0.02)
            return
        if energy < 0.35:
            return
        fifth = 7 if midi < 43 else -5
        passing = target - midi + (-1 if target >= midi else 1)
        if self.jazz:
            pattern = [
                [(0, 0), (1, third), (2, fifth), (3, passing)],
                [(0, 0), (1.5, 0), (2, fifth), (3.5, fifth)],
                [(0, 0), (2, fifth)],
                [(0, 0), (1, fifth), (2, third), (3, passing)],
                [(0, 0), (0.75, fifth), (1.5, 12), (2.75, fifth), (3.5, passing)],
            ][v]
            if i % 2 and v in (0, 3):
                pattern = [(0, 0), (1, third), (2, 7), (3, passing)]
            if i % 4 == 3 and v in (1, 2):
                pattern = [(0, 0), (1.5, fifth), (2, 12), (3, passing)]
        else:
            pattern = [
                [(0, 0), (1.5, fifth), (2.25, 0), (3.5, passing)],
                [(0, 0), (0.75, 12), (2, fifth), (2.5, 0)],
                [(0, 0), (1.75, 12), (2.5, fifth)],
                [(0, 0), (0.5, fifth), (1.75, 0), (2.25, 12), (3.5, fifth)],
                [(0, 0), (0.75, fifth), (1.5, 0), (2.75, 12), (3.5, passing)],
            ][v]
        if energy < 0.52:
            pattern = [(0, 0)]
        for j, (at, shift) in enumerate(pattern):
            pos = at + (self.swing if at % 1 == 0.5 else 0)
            end = pattern[j + 1][0] if j + 1 < len(pattern) else 4
            dur = min(end - pos, 1.72) * 0.96
            inst = "upright" if self.jazz else "sub"
            gain = 0.339 if self.jazz else 0.343
            self.play(
                a + pos,
                inst,
                midi + shift,
                dur,
                gain * (1 if j == 0 else 0.84),
                0,
                0.062 if self.jazz else 0.012,
            )

    def theme(self, i, mel, voice, level):
        a = i * 4
        for p, c in enumerate(mel):
            if c not in DEG:
                continue
            length = 1
            while p + length < len(mel) and mel[p + length] == "-":
                length += 1
            at = p * 0.5 + self.swing * (p % 2)
            end = (p + length) * 0.5 + self.swing * ((p + length) % 2)
            dur = (end - at) * 0.957
            if voice in ("marimba", "vibes", "felt", "bells", "nylon"):
                dur += 0.61 if not self.amb else 1.72
            offset = self.rng.uniform(0.005, 0.023)
            accent = 1.10 if p in (0, 4) else 0.93
            note = 72 + self.key + DEG[c]
            if voice in ("marimba", "nylon", "pluck"):
                accent *= 0.91 if self.amb else 1.09
            if voice == "bells":
                accent *= 0.72
            if voice == "mute":
                accent *= 0.85
            self.play(
                a + at + offset,
                voice,
                note,
                dur,
                level * accent,
                0.07,
                0.58 if self.amb else 0.23,
                0.32 if self.amb else 0.077 if self.jazz else 0.17,
            )

    def solo(self, i, chord):
        a, v = i * 4, self.variant
        # Alternating short replies, a run up to the tonic or a held breath.
        phrase = [
            [(0, 1), (0.5, 2), (1, 3), (1.5, 2), (2.5, 1), (3.5, 0)],
            [(0, 1), (2.5, 0), (3, 1), (3.5, 2)],
            [(0, 3), (1, 2), (1.5, 1), (2, 0), (3, 1)],
            [(0, 2), (0.5, 1), (1, 0)],
        ][i % 4]
        voices = sorted(HARMONY[chord][1])
        for j, (at, k) in enumerate(phrase):
            start = at + self.swing * (at % 1 == 0.5)
            end = phrase[j + 1][0] if j + 1 < len(phrase) else 3.89
            d = min(1.31, end - start)
            pitch = 60 + self.key + voices[k]
            if i % 8 >= 4 and v != 4:
                pitch += 12
            self.play(a + start, self.answer, pitch, 0.97 * d + 0.09, 0.212, -0.16, 0.27, 0.075)

    def score(self):
        # A, bridge, reprise. Longer cuts get a separate improvised chorus.
        sections = {24: "ABA", 32: "AABA", 40: "ABASA", 48: "AABSBA", 56: "AABSSBA"}[self.bars]
        changes = [c for s in sections for c in self.chart[2 * int(s == "B")].split()]
        for i, chord in enumerate(changes):
            section, bar = divmod(i, 8)
            s = sections[section]
            phrase = self.chart[1 + 2 * int(s == "B")].split()[bar]
            energy = 1.0
            if i < 2:
                energy = 0.28 if not self.jazz else 0.59
            elif s == "B" and bar < 2:
                energy = 0.43
            elif s == "B":
                energy = 0.78
            elif i == self.bars - 1:
                energy = 0.28
            elif bar == 7:
                energy = 0.88
            if not self.amb and energy >= 0.5:
                self.beatkit(i, energy)
            self.comping(i, HARMONY[chord][1], energy, s == "B")
            self.low_line(i, chord, changes[(i + 1) % self.bars], energy)
            if s == "S":
                self.solo(i, chord)
            else:
                omit = (len(sections) >= 4 and section == 0 and bar in (0, 1, 4, 5)) or (
                    i == self.bars - 1 and self.amb
                )
                voice = self.answer if s == "B" else self.lead
                if not omit:
                    self.theme(i, phrase, voice, 0.248 if self.jazz else 0.235)
                elif not self.amb:
                    self.theme(i, phrase[:4], self.answer, 0.157)
                if section == len(sections) - 1 and bar in (0, 2, 4, 6):
                    keys = sorted(HARMONY[chord][1])
                    self.play(
                        i * 4 + 1.5,
                        self.answer,
                        60 + self.key + keys[1],
                        2,
                        0.11,
                        -0.37,
                        0.36,
                        0.13,
                    )
            if (not self.amb and i % 8 == 0 and i > 0) or (self.amb and i % 4 == 0):
                t = time(2.34)
                air = noise(self.rng, t, 750 if self.amb else 2800, 5900)
                swell = air * exp(-t / 0.66) * gate(t, 0.027, 0.15)
                reverse = swell[: round(0.67 * SR)][::-1].copy()
                reverse[: round(0.17 * SR)] *= np.linspace(0, 1, round(0.17 * SR))
                self.add(i * 4 - 0.67 / self.beat, reverse, 0.015, -0.59, 0.61)
                self.add(i * 4, swell, 0.014 if self.amb else 0.037, 0.48, 0.61)

    def room(self):
        tail = 6.2 if self.amb else 1.78 if self.jazz else 2.44
        t = time(tail)
        size = 1 << (len(t) * 2 - 1).bit_length()
        hop = size - len(t)
        for c in range(2):
            # Decorrelated diffuse fields with a shared early reflection profile.
            impulse = noise(self.rng, t, 180 if self.amb else 270, 4500)
            impulse *= exp(-t / (0.18 * tail)) * gate(t, 0.10 if self.amb else 0.046, 0.12)
            impulse[: round(0.017 * SR)] = 0
            impulse /= np.sqrt(np.sum(impulse**2))
            for delay, level in [(0.021, 0.39), (0.033, -0.27), (0.059, 0.19), (0.077, 0.12)]:
                impulse[round(SR * delay * (1 + c * 0.046))] += level
            response = np.fft.rfft(impulse, size)
            for pos in range(0, self.size, hop):
                spectra = np.fft.rfft(self.wet[c, pos : pos + hop], size)
                reverb = np.fft.irfft(spectra * response)
                n = min(self.size - pos, size)
                self.dry[c, pos : pos + n] += reverb[:n]

    def texture(self):
        if self.amb:
            # Slow surf behind the keys. Its crest drifts between the channels.
            stride = round(self.beat * 4.7 * SR)
            t = time(self.beat * 6.7)
            for i, pos in enumerate(range(0, self.size, stride)):
                y = noise(self.rng, t, 170, 1180) * sin(PI * t / t[-1]) ** 2
                self.add(pos / (SR * self.beat), y, 0.017, (-1) ** i * 0.67, 0)
        elif not self.jazz:
            for at in self.kicks:
                t = time(0.31)
                n = min(self.size - at, len(t))
                self.dry[:, at : at + n] *= 1 - 0.22 * sin(PI * (t[:n] / 0.31) ** 0.52) ** 2
            # Thin tape hiss and occasional band-limited vinyl crackle.
            for i in range(0, self.size, SR):
                n = min(SR, self.size - i)
                hiss = self.rng.standard_normal((2, n), dtype=np.float32)
                self.dry[:, i : i + n] += 0.0029 * hiss
            for _ in range(round(self.size / SR * 3)):
                click = time(self.rng.uniform(0.003, 0.025))
                x = (
                    noise(self.rng, click, 520, 6100)
                    * exp(-click / 0.004)
                    * gate(click, 0.00033, 0.003)
                )
                self.add(
                    self.rng.uniform(0, 4 * self.bars),
                    x,
                    self.rng.uniform(0.004, 0.024),
                    self.rng.uniform(-0.75, 0.75),
                    0,
                )
            if self.variant == 2:
                # Sparse droplets, echoing the time of the chord stabs.
                for _ in range(self.bars * 4):
                    t = time(0.114)
                    tone = sin(TAU * (self.rng.uniform(520, 1940) * t + 1240 * t * t))
                    self.add(
                        self.rng.uniform(0, 4 * self.bars),
                        tone * exp(-t / 0.019) * gate(t, 0.002, 0.013),
                        self.rng.uniform(0.007, 0.029),
                        self.rng.uniform(-0.86, 0.86),
                        0.36,
                    )

    def finish(self):
        self.texture()
        self.room()
        # Master EQ via short zero-phase FIR, with different high cuts for tape and room.
        cutoff = (
            11100
            if self.jazz
            else 8350
            if self.amb
            else [7300, 8680, 6230, 7800, 8730][self.variant]
        )
        f = np.fft.rfftfreq(8192, 1 / SR)
        eq = (1 - 1 / (1 + (f / 32) ** 4)) / (1 + (f / cutoff) ** 5)
        eq *= 1 - 0.11 * exp(-(((f - 316) / 151) ** 2)) + 0.16 * exp(-(((f - 2300) / 1600) ** 2))
        kernel = np.roll(np.fft.irfft(eq), 4096) * np.hanning(8192)
        size, overlap = 131072, 4096
        response = np.fft.rfft(kernel.astype("f"), size)
        for c in range(2):
            padded = np.pad(self.dry[c], (overlap, overlap))
            for pos in range(0, self.size, size - 2 * overlap):
                y = np.fft.irfft(np.fft.rfft(padded[pos : pos + size], size) * response)
                n = min(self.size - pos, size - 2 * overlap)
                self.dry[c, pos : pos + n] = y[2 * overlap : 2 * overlap + n]
        # Use program RMS to set the soft saturator operating point.
        rms = np.sqrt(np.mean(self.dry**2))
        mix = 0.88 * np.tanh(self.dry * ((0.25 if self.amb else 0.294) / rms))
        # Brief tails keep the looping transport clean at the seam.
        fadein = round((0.34 if self.amb else 0.008) * SR)
        fadeout = round((2.34 if self.amb else 0.48) * SR)
        mix[:, :fadein] *= np.linspace(0, 1, fadein)
        mix[:, -fadeout:] *= np.linspace(1, 0, fadeout) ** 1.38
        assert np.isfinite(mix).all()
        print(
            self.stem,
            f"sec {self.size / SR:.2f} peak {np.max(np.abs(mix)):.3f}"
            f" rms {10 * math.log10(np.mean(mix**2)):.2f} dB",
            flush=True,
        )
        with tempfile.TemporaryDirectory(dir=HERE) as tmp:
            wav = Path(tmp) / "mix.wav"
            dest = Path(tmp) / (self.stem + ".m4a")
            with wave.open(str(wav), "wb") as src:
                src.setparams((2, 2, SR, 0, "NONE", ""))
                src.writeframes((mix.T * 32767).round().astype("<i2").tobytes())
            subprocess.run(
                [
                    "afconvert",
                    "-f",
                    "m4af",
                    "-d",
                    "aac",
                    "-b",
                    "160000",
                    "-q",
                    "120",
                    str(wav),
                    str(dest),
                ],
                check=True,
            )
            dest.replace(HERE / dest.name)


def render(idx):
    session = Studio(MANIFEST[idx], idx)
    session.score()
    session.finish()


if __name__ == "__main__":
    import concurrent.futures

    selection = sys.argv[1:] or list(SCORES)
    jobs = [
        next(i for i, t in enumerate(MANIFEST) if Path(t["url"]).stem == name) for name in selection
    ]
    with concurrent.futures.ProcessPoolExecutor(max_workers=2) as pool:
        list(pool.map(render, jobs))
