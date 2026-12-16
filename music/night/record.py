"""Render SWAY's three electronic sets from the score in this file.

Requirements: Python 3, NumPy, macOS afconvert, ../synth.py
Usage: python3 record.py [--manifest-only | glass-jack night-ferry ...]
"""
import argparse
from functools import lru_cache
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import wave

import numpy as np

DIR = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(DIR.parent))
import synth as kit
from synth import SR, TAU, E, S, acid, bass, env, hz, key, lead, noise, pad, rim, time


# Song, BPM, bars
SETS = {
    'House': [
        ('Glass Jack', 120, 40),
        ('Guava Club', 124, 44),
        ('Zero Proof', 128, 48),
        ('Linen', 116, 40),
        ('Overdrive', 132, 48),
    ],
    'Breaks': [
        ('Night Ferry', 168, 56),
        ('Spare Parts', 135, 48),
        ('Soft Landing', 154, 56),
        ('Chop Shop', 174, 64),
        ('Motor Oil', 146, 48),
    ],
    'Synthwave': [
        ('Persuasion', 109, 40),
        ('Keys to Tokyo', 124, 44),
        ('Redshift', 115, 40),
        ('Borrowed Light', 88, 32),
        ('Outrun Day', 126, 44),
    ],
}


def catalog():
    for style, songs in SETS.items():
        for title, bpm, bars in songs:
            name = title.lower().replace(' ', '-')
            yield dict(title=title, url=f'night/{name}.m4a', bpm=bpm,
                       duration=round(240 * bars / bpm, 3), genre=style, artist='SWAY')


def manifest():
    data = json.dumps(list(catalog()), indent=2)
    (DIR / 'tracks.js').write_text('// Original SWAY instruments and scores in record.py.\n'
                                   f'export const night = {data};\n')


def tom(pitch, decay=.09):
    t = time(.56)
    ph = TAU * (pitch * t + 1.5 * (1 - E(-t/.016)))
    return np.tanh(1.2*S(ph) + .4*S(1.573*ph)*E(-t/.08)
                   + .5*noise(t, 600, 8100)*E(-t/.008))*env(t, .0007)*E(-t/decay)


def stick(index, vintage=False):
    # A two-skin snare, with a gated room behind the wave set.
    t = time(.38)
    phi = TAU * ((172 + 9*index)*t + 1.1*(1 - E(-t/.016)))
    air = noise(t, 770, 8100)
    x = (S(phi) + .6*S(1.49*phi) + .27*S(1.8*phi))*E(-t/.058)
    x += air * (.36 + .4*E(-t/.022))*E(-t/.081)
    if vintage:
        x += .21*air*env(t, .027, .195) + .25*S(.82*phi)*E(-t/.17)
    return np.tanh(x*1.45)*env(t, .0004)


def motion(midi, d, slide, voice):
    t = time(d)
    glide = (hz(midi+slide) - hz(midi))*.055*(1-E(-t/.055))
    phi = TAU*(hz(midi)*t+glide)
    if voice == 'reed':
        # Dark breathy synth with a late swell of vibrato.
        phi += (.04+.43*(1-E(-t/.24)))*S(TAU*t*5.4)
        y = S(phi + .57*S(phi+.32) + .26*S(2*phi))
        y += .22*S(2.007*phi) + .17*S(2.986*phi) + .013*noise(t, 2100, 5600)
        return env(t, .024, .077)*y*(.72+.26*E(-t/.08))
    if voice == 'steel':
        return (S(phi+1.8*S(2.03*phi)*E(-t/.062))+.32*S(2.008*phi)*E(-t/.18)
                +.18*S(3.045*phi)*E(-t/.052))*env(t,.002,.049)*E(-t/.195)
    if voice == 'glass':
        return (S(phi+1.4*S(3.47*phi)*E(-t/.048))+.28*S(2.002*phi))*env(t,.001,.095)*E(-t/.34)
    if voice == 'bite':
        x = S(phi+.88*S(phi*2)*E(-t/.06)) + .47*S(2*phi) + .27*S(3*phi)
        return np.tanh(x*1.4)*env(t,.001,.027)*(.66+.35*E(-t/.1))
    if voice == 'reese':
        # Keep the fundamental mono. Separate midrangy layers drift apart.
        sub = .74*S(phi)+.20*S(2*phi)
        a = .31+.22*S(13*t)
        top = sum((S(k*phi+1.2*S(14*t)) + .8*S(k*phi*.988))/k for k in range(3,25))
        return np.tanh(1.65*sub + a*np.tanh(2.8*top))*env(t,.012,.043)
    if voice == 'pulse':
        x = .65*S(phi)+.48*S(2*phi)
        x += sum(S(k*phi)*E(-t*k*.81)/k for k in range(3,20))
        return np.tanh(1.64*x)*env(t,.002,.023)
    if voice == 'brass':
        phi += .21*S(29*t)
        attack = 1-E(-t/.045)
        x = sum(S(j*phi)*(.4+.6*attack)*E(-t*j*.32)/j for j in range(1,14))
        y = sum(S(j*phi*1.007+.1)*E(-t*j*.27)/j for j in range(1,11))
        return np.tanh(1.32*x+.84*y)*env(t,.024,.072)
    raise ValueError(voice)


@lru_cache(maxsize=512)
def note(voice, midi, d, bend=0):
    if voice == 'low':
        return bass(midi, d, .28, bend)
    if voice == 'keys':
        return key(midi, d, .63)
    if voice == 'lead':
        return lead(midi, d, bend)
    if voice == 'string':
        return pad(midi, d, .63, min(.13, .16*d))
    if voice == 'stab':
        return pad(midi, d, 1., .003)
    if voice == 'acid':
        return acid(midi, d, 8+6*S(midi*.74), bend)
    return motion(midi, d, bend, voice)


class Session(kit.Song):
    def __init__(self, song, style, idx, tone):
        title, bpm, self.bars = song
        super().__init__(title.lower().replace(' ', '-'), bpm, self.bars, hz(tone))
        self.beat16 = self.beat / 4
        self.style = style
        self.idx = idx
        self.rng = kit.rng
        self.drum = kit.kick(hz(tone), style == 'House' and idx in (2,4))
        self.snare = stick(idx, style == 'Synthwave')
        self.toms = [tom(hz(tone+24+n), .086 if style == 'House' else .12)
                     for n in (0, 5, 7, 12, 14, 19)]
        self.taps = [rim(m+idx) for m in (64, 72, 79, 84)]

    def play(self, pos, voice, midi, span, amp, pan=0, bend=0, echo=.0, wet=.24):
        src = note(voice, midi, round(span*self.beat16, 5), bend)
        self.add(pos/4, src, amp, pan, echo=echo, wet=wet)

    def drumline(self, pos, src, amp, pan=0, wet=.15, echo=0):
        self.add(pos/4, src, amp, pan, True, wet=wet, echo=echo)

    def chord(self, pos, voice, pitches, span, amp, wet=.35, echo=0, strum=.025):
        for i, m in enumerate(pitches):
            pan = .22*(i-(len(pitches)-1)/2)
            self.play(pos+i*strum, voice, m, span, amp, pan, wet=wet, echo=echo)

    def hook(self, pos, voice, base, line, amp, octave=False, thin=False, wet=.32, echo=.26):
        last = None
        for j, (k, offset, duration) in enumerate(line):
            midi = base + offset
            if thin and j%2:
                continue
            bend = last - midi if last and j%3 == 1 and abs(last-midi)<6 else 0
            gain = amp*(.86 if duration < 2 else 1.)
            self.play(pos+k, voice, midi, duration, gain, .13*S(j), bend, echo, wet)
            if octave and duration>=2.4:
                self.play(pos+k+.035, 'keys', midi-12, duration+.5, .53*gain, -.24, wet=.4)
            last = midi

    def fill(self, at, depth, swing=0):
        for i in range(depth):
            k = at-depth+i+(i%2)*swing
            self.drumline(k, self.toms[(depth-i-1)%5], .13+i*.021, .65-.24*i, .33, .17)

    def build(self, bar):
        start = 16 * (bar - 2)
        self.lift(bar*4, 7, .14)
        for i in range(8):
            self.drumline(start+i*2, self.snare, .059+.01*i, .27*S(i), .51)
        for i in range(13):
            self.drumline(start+16+i, self.snare, .072+.009*i, .34*S(i), .32)

    def master(self):
        delay_beats = {'House':.75, 'Breaks':1.5, 'Synthwave':.75}[self.style]
        for i in range(1,6):
            echo = np.roll(self.delay, round(i*delay_beats*self.beat*SR), axis=0)
            if i%2:
                echo = echo[:,::-1]
            self.synth += echo * .42**(i-1)
            self.verb += echo * .36 * .42**(i-1)
        del self.delay, echo
        # Circular convolution carries the tail through the loop boundary.
        decay = {'House':.27, 'Breaks':.32, 'Synthwave':.41}[self.style]
        room = time(6*decay)
        size = 1 << (self.n + len(room) - 1).bit_length()
        for c in (0,1):
            ir = noise(room, 460, 5350) * E(-room/decay) * env(room,.047,.15)
            ir[:round(.025*SR)] = 0
            ir *= .83 / np.linalg.norm(ir)
            wet = np.fft.irfft(np.fft.rfft(self.verb[:,c],size) * np.fft.rfft(ir,size))
            self.synth[:,c] += wet[:self.n]
            self.synth[:len(ir)-1,c] += wet[self.n:self.n+len(ir)-1]
        del self.verb, wet
        mix = self.main + self.synth*self.pump[:,None]
        del self.main, self.pump, self.synth
        # Trim subsonic motion, soften the low mid-range, add air.
        freq = np.fft.rfftfreq(size,1/SR)
        response = freq**4 / (freq**4 + 26**4)
        response *= 1 - .12*E(-((freq-177)/211)**2) + .155*freq**2/(freq**2+2900**2)
        for c in (0,1):
            padded = np.pad(mix[:,c],8192,mode='wrap')
            out = np.fft.irfft(np.fft.rfft(padded,size)*response)
            mix[:,c] = out[8192:8192+self.n]
        del padded, out, response, freq
        mix = np.tanh(mix*1.27)
        # Match the loudness of the existing SWAY tracks using the same weighting.
        freq = np.fft.rfftfreq(4096,1/SR)
        weight = (freq**2/(freq**2+38**2))**2*(1+1.51*freq**4/(freq**4+1620**4))
        bands = np.fft.rfft(mix[:self.n//4096*4096].reshape(-1,4096,2),axis=1)/4096
        power = 2*(np.abs(bands)**2 * weight[None,:,None]).sum(axis=(1,2)).mean()
        mix *= 10**((-10.7+.691)/20)/np.sqrt(power)
        # Look ahead 5 ms on peaks with a soft recovery.
        block = 220
        peaks = np.abs(np.pad(mix,((0,(-self.n)%block),(0,0)),mode='wrap'))
        peaks = peaks.reshape(-1,block,2).max(axis=(1,2))
        curve = np.maximum.reduce([np.roll(peaks,j)*(.976**max(0,j-1)) for j in range(-1,26)])
        gain = .864 / np.maximum(curve, .864)
        mix *= np.interp(np.arange(self.n)/block, np.arange(len(gain)), gain, period=len(gain))[:,None]
        fade = np.linspace(0,1,95)[:,None]
        mix[:len(fade)] *= fade
        mix[-len(fade):] *= fade[::-1]
        print(self.name, 'duration',round(self.n/SR,2), 'peak',round(abs(mix).max(),3),
              'RMS',round(20*np.log10(np.std(mix)),1),'dBFS', flush=True)
        assert np.isfinite(mix).all() and np.max(np.abs(mix))<1 and np.std(mix)>.07
        with tempfile.TemporaryDirectory(dir=DIR) as tmp:
            wav = Path(tmp)/'bounce.wav'
            with wave.open(str(wav),'wb') as out:
                out.setparams((2,2,SR,0,'NONE',''))
                out.writeframes((mix*32767).round().astype('<i2').tobytes())
            dest = DIR/(self.name+'.m4a')
            encoded = Path(tmp)/dest.name
            subprocess.run(['afconvert','-f','m4af','-d','aac','-b','160000','-q','125',
                            str(wav),str(encoded)], check=True)
            encoded.replace(dest)


# Scores use sixteenth notes in 4/4. Hooks are written relative to the key,
# and low lines relative to the changing root, so their rhythms can interlock.
HOUSE_CHORDS = [
    # Glass Jack. Dm9 / Bbmaj7 / Fmaj9 / C6/9
    [(26,[53,57,60,64]), (34,[53,57,62,65]), (29,[52,55,57,60]), (36,[52,55,57,62])],
    # Guava Club. A Dorian with a ringing sixth
    [(33,[55,59,60,64]), (38,[54,57,60,64]), (28,[55,59,62,66]), (31,[54,59,62,69])],
    # Zero Proof. G Phrygian
    [(31,[50,55,58,65]), (32,[51,55,60,63]), (27,[50,55,58,63]), (29,[51,56,60,65])],
    # Linen. Minor ninths, with a sustained G# across four bars
    [(37,[52,56,59,63]), (30,[52,56,57,61]), (33,[52,56,59,61]), (32,[51,56,59,66])],
    # Overdrive. E pedal then a lift to A
    [(28,[52,55,59,62]), (28,[50,55,59,64]), (33,[52,55,57,61]), (35,[54,57,59,62])],
]

HOUSE_HOOKS = [
    [
        [(2,7,2.3),(5,10,1.6),(8,12,4.3),(14,14,1.5)],
        [(0,12,3),(5,7,2.3),(10,3,4.2)],
        [(2,7,2.3),(5,10,1.6),(8,14,2),(11,15,2.8),(14,14,1.8)],
        [(1,10,5.5),(9,7,1.5),(12,5,3.5)],
    ],
    [
        [(0,3,2),(3,5,2),(6,7,2.7),(10,10,2.7),(14,12,1.4)],
        [(1,9,3.2),(6,5,2),(9,7,2),(12,5,2)],
        [(0,2,2),(3,3,2),(6,7,3.5),(10,9,1.7),(12,7,2),(15,3,1.2)],
        [(1,2,2),(4,5,2.3),(7,2,1.8),(10,0,4.8)],
    ],
    [
        [(0,0,1.1),(3,12,1.8),(6,0,1),(7,7,1.6),(10,10,1.3),(13,12,2)],
        [(2,1,.9),(3,13,1.8),(6,8,1.3),(9,5,2),(12,1,1.8),(14,13,1.3)],
        [(0,0,1.1),(3,12,1.8),(6,0,1),(7,7,1.6),(10,3,1.3),(13,10,2)],
        [(1,10,1.4),(3,5,1.8),(6,1,2),(10,5,1.1),(12,8,1),(14,13,1.4)],
    ],
    [
        [(3,10,2),(6,14,3),(11,15,3)],
        [(0,12,6.5),(9,7,1.8),(12,8,1.4),(14,7,2)],
        [(3,3,2),(6,7,2.4),(9,10,3.4),(13,8,2)],
        [(0,5,4.5),(7,2,4.6),(13,0,2.8)],
    ],
    [
        [(0,7,1.6),(2,7,1.7),(6,12,2.9),(11,10,1.4),(14,7,1.4)],
        [(2,3,1.6),(5,0,3.9),(12,3,1.6),(14,5,1)],
        [(0,7,1.6),(2,7,1.7),(6,12,2.9),(11,14,1.4),(14,7,1.4)],
        [(1,5,1.5),(4,9,1.7),(7,10,3.8),(12,7,1.2),(14,5,1.5)],
    ],
]

HOUSE_LOW = [
    [(0,0,1.65),(2,0,1.75),(6,0,2.6),(9,12,1.3),(11,7,1.4),(14,0,1.7)],
    [(0,0,2.5),(3,7,1.8),(6,0,1.7),(8,12,1.4),(10,7,1.8),(13,0,2.5)],
    [(0,0,1.8),(2,0,1.6),(5,12,.86),(6,0,1.8),(10,0,1.8),(13,7,.85),(14,0,1.6)],
    [(0,0,3.8),(5,0,1.63),(7,7,1.7),(10,0,3.1),(14,12,1.6)],
    [(0,0,3.4),(4,12,1.2),(6,0,2.3),(9,12,1.35),(11,7,1.6),(14,0,1.85)],
]


def house(song, idx):
    base = [62,69,55,61,64][idx]
    instr = ['glass','steel','acid','reed','brass'][idx]
    low = ['low','bite','pulse','low','bite'][idx]
    s = Session(song, 'House', idx, [33,33,31,32,33][idx])
    swing = [.102,.146,.044,.18,.073][idx]
    start, middle, drop = [(4,20,28),(8,24,32),(8,24,32),(4,16,24),(8,24,32)][idx]
    for i in range(s.bars):
        j, h = 16*i, i%4
        root, chord = HOUSE_CHORDS[idx][h]
        quiet = middle <= i < drop
        full = start <= i < middle or drop <= i < s.bars-4
        main = start+4 <= i < middle or drop <= i < s.bars-4
        ending = i >= s.bars-4
        change = i+1 in (start, middle, drop, s.bars)
        if i in (start, drop):
            s.crash(j/4, .123)
        if i+1 in (start,middle,s.bars):
            s.lift(j/4+4, 3, .088)
        if i == drop:
            s.build(i)

        # House hats breathe around the straight quarter-note kick. At the
        # end of each phrase leave a beat empty for the fill.
        for k in range(4):
            q = j+k*4
            if change and k == 3:
                if i+1 != drop:
                    s.fill(q+4, 3 if idx%2 else 4, swing)
                break
            if not quiet and (i >= start-4 or idx in (0,2,4)):
                s.hit(q/4,.716 if full else .64,.86 if idx!=3 else .75)
                if k%2 and not (ending and i>=s.bars-2):
                    s.drumline(q+.06, s.snap, .235 if idx!=3 else .19, .04, .29)
                    if idx in (1,4):
                        s.drumline(q+.12,s.taps[2],.103,-.33,.24)
            if not quiet or i >= drop-4:
                s.hatsnap(q/4+.5,.135 if full else .082,full or i%2==0,.22)
                if full:
                    s.hatsnap((q+1+swing)/4,.047,False,-.39)
                    s.hatsnap((q+3+swing)/4,.061+.017*(k%2),False,-.28)
                    if k%2==0:
                        s.hatsnap(q/4,.046,False,.38)
        if full or (idx==1 and not quiet):
            for k in [[3,9,12],[0,3,6,10,12],[3,7,10,13],[6,9,15],[1,7,10,15]][idx]:
                tone = (k+i//4)%3
                if idx == 1:
                    s.drumline(j+k+.04, s.toms[tone+2],.204,.39*S(k),.32)
                    if i%2:
                        s.drumline(j+k-.11,s.taps[0],.096,-.41,.2,.15)
                else:
                    s.drumline(j+k+swing*(k%2),s.taps[tone],.085,.51*S(k),.31,.22)
        if quiet or (i<start-4):
            if i%4 != 3:
                s.play(j,'low',root,14.8,.206,wet=.01)
        else:
            for k, offset, span in HOUSE_LOW[idx]:
                if (change and k>=12) or (ending and k%2):
                    continue
                m = root+offset
                if i%8==7 and k==14:
                    m = HOUSE_CHORDS[idx][0][0]+7
                amp = [.36,.329,.329,.39,.382][idx]*(.72 if offset else 1)
                s.play(j+k+swing*(k%2),low,m,span,amp,bend=-5 if h==3 and k==6 else 0,wet=0)

        if quiet or i>=drop and not ending or idx==3 and main:
            s.chord(j-.23,'string',chord,17.3,.087 if quiet else .052,.55)
        # Five different patterns of piano, organ and string chord cuts.
        hits = [[2,7,10],[3,6,12],[2,10,13],[1,6,11],[2,5,11,14]][idx]
        if quiet or i<start-4:
            s.chord(j,'keys',chord,12.1,.109,.47,.21,.078)
        else:
            for a,k in enumerate(hits):
                if (h%2 and a==1) or (change and k>=12) or (ending and a==2):
                    continue
                at = j+k+swing*(k%2)
                if idx in (0,1,3):
                    s.chord(at,'keys',chord,3.6 if a==0 else 2,.101,.34,.17,.039)
                else:
                    s.chord(at,'stab',chord,1.6,.096,.33,.24)
        if main or quiet or i<start-4:
            line = HOUSE_HOOKS[idx][h]
            source = 'glass' if quiet and idx in (2,4) else instr
            s.hook(j, source, base, line, [.159,.176,.137,.152,.162][idx],
                   octave=i>=drop+4, thin=i<start or i==middle, wet=.43 if quiet else .27)
        if i%8>=4 and (full or quiet):
            # Answer the hook in its gaps on a contrasting instrument.
            for k, m in zip([1,7,12],[3,1,2]):
                if idx==2 and h%2:
                    continue
                s.play(j+k, 'keys' if idx in (0,1,3) else 'glass', chord[m]+12,
                       2.2,.069,.49*(-1)**m,echo=.31,wet=.52)
    s.master()


BREAK_CHORDS = [
    # Night Ferry. Liquid, F minor
    [(29,[51,55,56,60]), (37,[53,56,60,63]), (27,[51,55,58,60]), (36,[51,55,58,62])],
    # Spare Parts. E blues
    [(28,[52,55,59,62]), (33,[52,57,61,67]), (28,[52,55,59,62]), (35,[54,57,62,66])],
    # Soft Landing. B minor
    [(35,[50,54,57,61]), (38,[50,54,57,61]), (33,[52,57,61,64]), (31,[54,57,59,62])],
    # Chop Shop. Am7, G, F and Em
    [(33,[52,55,60,64]), (31,[50,55,59,62]), (29,[53,57,60,65]), (28,[52,55,59,62])],
    # Motor Oil. C minor, a Gb tritone against the bass
    [(36,[51,55,60]), (36,[51,55,60]), (32,[51,56,60]), (31,[50,55,58])],
]

BREAK_HOOKS = [
    [
        [(0,10,6.2),(8,7,3),(13,12,2.2)],
        [(1,14,2.6),(4,15,6),(12,12,3)],
        [(0,7,4.6),(6,5,1.8),(8,3,4.5),(14,5,1.7)],
        [(1,2,6.3),(9,3,1.8),(12,0,3.2)],
    ],
    [
        [(1,0,1.3),(3,12,2.1),(6,0,1.4),(8,3,1.8),(12,5,2.2),(15,6,1.2)],
        [(1,7,4),(7,5,1.3),(9,7,1.6),(12,10,3.4)],
        [(1,0,1.3),(3,12,2.1),(6,0,1.4),(8,3,1.8),(12,5,2.2),(15,3,1.1)],
        [(2,2,2.3),(6,5,1.7),(9,2,1.8),(13,0,2.3)],
    ],
    [
        [(2,12,2),(5,14,2.2),(10,15,2),(14,10,2)],
        [(1,7,3.8),(7,5,2),(10,3,3.7)],
        [(2,10,2),(5,12,2),(10,14,1.7),(12,12,2),(15,7,1.3)],
        [(2,8,2.3),(6,7,2.1),(10,3,2),(13,0,2)],
    ],
    [
        [(2,0,2.1),(6,3,1.3),(9,7,1.8),(12,12,2.7)],
        [(2,10,3.4),(8,5,2),(10,7,1.2),(14,2,1.4)],
        [(2,0,2.1),(6,3,1.3),(9,7,1.8),(12,8,2.7)],
        [(2,7,3.6),(6,3,2),(10,2,2.3),(14,-2,1.3)],
    ],
    [
        [(0,7,2),(3,12,2),(7,7,2.2),(10,6,1.1),(12,3,3.9)],
        [(3,7,2.3),(9,6,1.5),(11,3,2),(14,0,1.5)],
        [(0,7,2),(3,12,2),(7,7,2.2),(10,8,1.1),(12,3,3.9)],
        [(2,2,2),(5,5,1.6),(8,2,3.5),(14,-2,1.5)],
    ],
]

# A/B kick, accented snare, and ghost patterns.
BREAK_KITS = [
    [([0,10],[4,12],[7,13.5]), ([0,7,10],[4,12],[5.5,9,15])],
    [([0,3,6,10],[4,12],[1.5,7,9,14]), ([0,5,8,11,14],[4,12],[2,7,9,15])],
    [([0,7,10],[4,12],[3,9,15]), ([2,6,9],[4,12],[5,7,11,14])],
    [([0,2,10],[4,12],[7,9,15]), ([0,2,10,11],[4,7,14],[5,9,12])],
    [([0,6,10],[4,12],[3,9,15]), ([0,5.5,8,11],[4,12],[2,7,13.5])],
]
BREAK_LOW = [
    [(0,0,9.4),(10,0,4.5),(15,7,1.3)],
    [(0,0,2),(3,0,1.6),(6,12,2.3),(9,0,2.4),(12,7,1.7),(14,12,1.2)],
    [(0,0,4.2),(6,7,1.7),(9,0,4),(14,12,1.65)],
    [(0,0,5.8),(7,12,2.9),(10,0,4.6)],
    [(0,0,2.8),(3,12,1.8),(6,0,2),(9,0,2.1),(11,7,1.2),(13,0,2.7)],
]


def slices(s, j, i, roll, halftime):
    idx = s.idx
    kicks, accents, ghosts = BREAK_KITS[idx][i%2]
    lag = [.031,.098,.176,.025,.037][idx]
    if halftime:
        kicks, accents, ghosts = [0,6,11],[8],[4,7,10,14]
    elif idx == 3 and i%4 == 3:
        kicks, accents, ghosts = [0,2,8,10],[4,6,11,14],[3,7,12,15]
    elif i%8 == 6:
        kicks, accents, ghosts = [0,6,8,10],[4,12],[2,7,9,13,15]
    cutoff = 11 if roll else 16
    for k in kicks:
        if k < cutoff:
            s.hit((j+k+lag*(k%2))/4, .744 if k==0 or k==10 else .616, .7)
    for k in accents:
        if k < cutoff:
            q = j+k+lag*(k%2)+.025
            s.drumline(q,s.snare,.352 if idx!=2 else .287,-.03,.22)
            if idx in (1,2,4):
                s.drumline(q+.06,s.snap,.126,.1,.18)
    for n,k in enumerate(ghosts):
        if k < cutoff:
            s.drumline(j+k+lag*(k%2),s.snare,.065+.024*(n%2),.2*(-1)**n,.235)
    for k in range(cutoff):
        q = j+k+lag*(k%2)+s.rng.uniform(-.031,.031)
        g = [.101,.045,.073,.044][k%4]*s.rng.uniform(.76,1.15)
        if k%2 and idx != 3 and i%4 in (0,2):
            continue
        s.hatsnap(q/4,g,k in (2,10) and i%2==0,.26*S(2.1*k))
        if idx in (1,3,4) and k%4 == 2:
            s.drumline(q-.045,s.taps[0],.095,-.26,.21)
    if roll:
        # Rolling fills accelerate into the downbeat, leaving space for it.
        slots = [11,12,13,13.5,14,14.5,15] if idx in (3,4) else [11,12,13.5,14,15]
        for n,k in enumerate(slots):
            src = s.snare if n%3 or idx==3 else s.toms[3-n//3]
            s.drumline(j+k,src,.178+.064*(n%2),.45*S(2*n),.27)


def breaks(song, idx):
    base = [65,52,59,69,60][idx]
    instr = ['reed','acid','glass','steel','brass'][idx]
    low = ['reese','bite','low','low','reese'][idx]
    s = Session(song, 'Breaks', idx, [34,33,35,33,36][idx])
    mid, drop = [(24,36),(24,32),(24,36),(32,40),(20,28)][idx]
    for i in range(s.bars):
        j = i*16
        qi = (i//2 if idx==0 else i)%4
        root, notes = BREAK_CHORDS[idx][qi]
        intro, outro = i < 8, i >= s.bars-4
        hush = mid <= i < drop
        before = i == mid-1 or i == drop-1 or i == 7
        if i in (8,drop):
            s.crash(j/4,.12)
            s.lift(j/4,6,.134)
        if i in (mid, s.bars-4):
            s.crash(j/4,.073)
        if i == drop and idx in (0,3,4):
            s.build(i)

        if not hush and (i >= 4 or idx in (1,3,4)):
            slow = (intro and idx in (0,2)) or (drop<=i<drop+4 and idx in (1,3)) or outro
            slices(s,j,i,before or i%8==7,slow)
        elif i>=drop-4 or intro:
            for k in range(8):
                s.hatsnap((j+2*k)/4,.049+.03*(k%2),k==2,.4*(-1)**k)
            if i%4!=3:
                s.drumline(j+8,s.snare,.172,0,.49,.22)
            if i%4==0:
                s.hit(j/4,.682,.65)
        if hush or intro or outro:
            if not before:
                s.play(j,'low',root,14.2,.244,wet=.011)
        else:
            for k,offset,span in BREAK_LOW[idx]:
                if i%8 == 7 and k>=11:
                    continue
                if k>=10 and i%4==3:
                    offset = 7
                bend = 7 if i%2 and k in (9,10) else 0
                pos = j+k+(.14 if idx==2 and k%2 else 0)
                s.play(pos,low,root+offset,span,.385 if not offset else .301,bend=bend,wet=.013)
                if idx==4 and k in (6,13):
                    s.play(pos,'acid',root+12,span,.122,.12,bend=-5,wet=.12)
        if idx==0:
            if i%2 == 0:
                s.chord(j-.18,'string',notes,34,.094,.65)
                s.chord(j,'keys',notes,17,.117,.44,.18,.087)
            elif i%4==3:
                s.chord(j+6,'keys',notes[1:],7.8,.105,.53,.24)
        elif idx==1:
            for k in [2,8,14] if i%2 else [3,6,11]:
                s.chord(j+k,'stab',notes,1.84,.117,.29,.18)
            if hush:
                s.chord(j,'string',notes,17.1,.103,.52)
        elif idx==2:
            for k in [0,5.13,10] if i%2 else [2,7.16,13.16]:
                s.chord(j+k,'keys',notes,4.1,.117,.36,.17)
            if hush or i>=drop:
                s.chord(j,'string',notes,17,.087,.57)
        elif idx==3:
            for k in [2,6,10,14] if i%2 else [2,10]:
                s.chord(j+k,'brass',notes,1.64,.077,.31,.26)
            if hush or intro:
                s.chord(j,'string',notes,17.5,.083,.66)
        else:
            s.chord(j,'string',notes,16.8,.085,.53)
            if not intro:
                for k,m in enumerate([0,1,2,1,0,2,1,2]):
                    s.play(j+2*k,'glass',notes[m]+12,1.94,.079,.49*(-1)**k,echo=.19,wet=.26)
        if intro and i>=4 or 12<=i<mid or i>=drop and not outro or hush and i<drop-4:
            source = 'keys' if hush else instr
            s.hook(j,source,base,BREAK_HOOKS[idx][i%4], [.159,.173,.183,.166,.139][idx],
                   octave=drop+4<=i<s.bars-4, thin=intro, wet=.43, echo=.24)
        if i%8>=4 and not intro and not outro and not hush:
            for k,m in zip([1,6,13],[notes[2],notes[1],notes[0]]):
                source = 'glass' if idx==0 else 'reed'
                s.play(j+k,source,m+12,2.35,.073,.3*S(k),echo=.37,wet=.53)
    s.master()


WAVE_CHORDS = [
    # Persuasion. F# minor, piano and warm brass
    [(30,[52,57,61,68]), (38,[54,57,61,64]), (33,[52,57,59,61]), (28,[52,56,59,66]),
     (30,[52,57,61,68]), (38,[54,57,61,64]), (35,[54,57,62,66]), (37,[53,56,59,61])],
    # Keys to Tokyo. A major, with a C#7 turnaround
    [(38,[54,57,61,64]), (28,[52,56,59,62]), (37,[52,56,59,64]), (30,[52,57,61,64]),
     (38,[54,57,61,64]), (28,[52,56,59,62]), (33,[52,56,59,61]), (37,[53,56,59,61])],
    # Redshift. D minor, clipped octaves and a flattened second
    [(26,[50,53,57]), (26,[50,53,57,62]), (27,[51,55,58]), (27,[51,55,58,62]),
     (26,[50,53,57]), (26,[50,53,57,62]), (34,[53,58,62]), (33,[52,57,61])],
    # Borrowed Light. Suspensions over a falling bass in Eb major
    [(39,[55,58,62,65]), (38,[53,58,62,65]), (36,[51,55,58,62]), (34,[51,55,58,65]),
     (32,[51,55,60,63]), (31,[51,55,58,65]), (29,[51,56,60,63]), (34,[53,56,60,62])],
    # Outrun Day. C major
    [(33,[52,55,60,64]), (29,[53,57,60,64]), (36,[52,55,60,64]), (31,[50,55,59,62]),
     (33,[52,55,60,64]), (29,[53,57,60,64]), (26,[53,57,60,62]), (31,[50,55,59,62])],
]

WAVE_HOOKS = [
    [
        [(0,7,3.2),(4,10,2),(7,12,6.4),(14,10,1.8)],
        [(0,8,6.9),(9,7,2),(12,3,3)],
        [(0,3,3.5),(5,5,2.7),(8,7,3.8),(13,10,2.6)],
        [(0,10,4),(6,5,6.4)],
        [(0,7,3.2),(4,10,2),(7,12,5),(13,14,2.2)],
        [(0,15,4),(6,12,4.2),(11,8,4)],
        [(1,7,5.3),(8,5,4.1),(13,3,2)],
        [(0,2,5.6),(7,-1,4.1),(13,0,2.4)],
    ],
    [
        [(2,9,2.3),(5,7,1.9),(8,5,5),(14,2,1.8)],
        [(0,4,3.2),(4,2,2.3),(7,7,3.6),(12,5,2),(14,4,1.8)],
        [(1,2,1.8),(3,4,2.8),(6,7,4.3),(12,11,2.9)],
        [(0,12,6.7),(9,9,2.6),(12,7,3.7)],
        [(2,9,2.3),(5,7,1.9),(8,5,5),(14,9,1.8)],
        [(0,11,3.2),(4,12,2.3),(7,14,3.6),(12,12,3.7)],
        [(1,11,1.8),(3,7,3.7),(8,4,5.4)],
        [(0,2,2.4),(3,4,2),(6,8,4.6),(13,9,2.3)],
    ],
    [
        [(0,12,6.7),(8,7,3),(12,3,3.8)],
        [(1,0,3.1),(6,12,6.1)],
        [(0,13,4.7),(6,8,5.3),(13,5,2.6)],
        [(0,1,6.5),(8,8,6.1)],
        [(0,12,6.7),(8,7,3),(12,3,3.8)],
        [(1,0,3.1),(6,7,6.1)],
        [(0,8,3),(4,12,6.6),(12,15,3.7)],
        [(0,14,4.7),(6,11,8)],
    ],
    [
        [(1,7,5.3),(7,5,3.4),(12,2,3.4)],
        [(0,2,8.2),(10,5,2.5),(13,7,2.5)],
        [(0,10,6),(7,7,3),(12,5,3.6)],
        [(1,2,5.2),(8,0,6.4)],
        [(0,5,3.1),(4,7,1.8),(6,8,6.5),(13,12,2.3)],
        [(0,10,8.4),(10,7,2.5),(13,5,2.4)],
        [(0,8,4),(5,5,4.3),(11,5,4.3)],
        [(0,2,7),(8,0,6.2)],
    ],
    [
        [(0,0,2.7),(3,4,2.7),(6,7,4.9),(12,12,3.6)],
        [(0,9,3.4),(4,7,2.6),(8,5,5.1),(14,4,1.8)],
        [(0,4,3.1),(4,7,4.6),(10,12,2.6),(13,14,2.4)],
        [(0,11,5.8),(7,7,4.2),(12,2,3.9)],
        [(0,0,2.7),(3,4,2.7),(6,7,4.9),(12,12,3.6)],
        [(0,16,3),(4,12,2.6),(7,9,5.3),(13,7,2.7)],
        [(0,5,3.9),(4,9,3.2),(8,12,6.8)],
        [(0,11,2.8),(3,7,2.4),(6,2,3.6),(10,0,5.7)],
    ],
]

WAVE_LOW = [
    [(0,0,3.4),(4,12,1.6),(6,0,2.8),(9,12,1.8),(12,7,1.7),(14,0,1.6)],
    [(0,0,2.8),(3,12,1.3),(5,0,2.3),(8,7,2),(11,12,1.8),(14,7,1.6)],
    [(0,0,1.7),(2,0,1.7),(4,12,1.7),(6,0,1.7),(8,0,1.7),(10,12,1.7),(12,0,1.7),(14,12,1.7)],
    [(0,0,5.6),(6,7,1.8),(8,0,3.6),(12,12,2.7)],
    [(0,0,1.9),(2,12,1.7),(4,0,1.7),(6,12,1.7),(8,0,1.7),(10,12,1.8),(12,0,1.7),(14,7,1.7)],
]


def sparkle(s, pos, chord, amp, cadence):
    patterns = [[1,2,3,2,1,0,2,3],[2,1,0,3,2,1,0,2],[0,2,1,2,0,1,0,2],
                [3,0,2,1,2,3,1,2],[0,1,2,3,2,1,2,1]]
    for beat, index in enumerate(patterns[s.idx]):
        if cadence and beat>=6:
            continue
        m = chord[index]+12
        gain = amp * (.77+.23*S(beat*TAU/4))
        pan = .56*S(.81*beat)
        if s.idx == 3:
            s.play(pos+beat*2,'glass',m,4.8,gain,pan,wet=.59,echo=.43)
        elif s.idx == 2:
            s.play(pos+beat*2,'pulse',m,1.58,gain,pan,wet=.21,echo=.26)
        else:
            s.play(pos+beat*2,'keys',m,2.6,gain,pan,wet=.36,echo=.33)


def synthwave(song, idx):
    s = Session(song,'Synthwave',idx,[30,33,33,34,33][idx])
    base = [66,69,62,63,60][idx]
    voice = ['brass','lead','brass','reed','lead'][idx]
    low = ['pulse','bite','reese','low','pulse'][idx]
    kicks = [[0,6,8,11],[0,3,8,10],[0,4,8,12],[0,7,10],[0,4,8,12]][idx]
    start, middle, chorus = [(8,24,32),(4,20,28),(8,24,32),(4,12,20),(8,24,28)][idx]
    for i in range(s.bars):
        j = i*16
        q = (i-start)%8
        if i>=middle:
            q = (i-chorus)%8
        root, chord = WAVE_CHORDS[idx][q]
        calm = middle<=i<chorus
        intro = i<start
        final = i >= chorus
        theme = start<=i<start+8 or final
        cutoff = i+1 in (start, middle, chorus, s.bars)
        if i in (start,middle,chorus):
            s.crash(j/4,.114 if idx!=3 else .068)
        if cutoff:
            s.lift(j/4+4, 3 if i+1!=chorus else 5.5,.085 if idx!=3 else .041)
            if idx!=3:
                s.fill(j+16,5)
        if not calm and (not intro or i>=4 or idx in (0,4)):
            for k in kicks:
                if not cutoff or k<11:
                    s.hit((j+k)/4,.69 if idx!=3 else .635,.67)
            for k in (4,12):
                if cutoff and k==12:
                    continue
                s.drumline(j+k+.04,s.snare,.279 if idx!=3 else .209,-.06,.39)
                if idx in (0,1,4):
                    s.drumline(j+k+.11,s.snap,.179,.13,.38)
            for k in range(8):
                if cutoff and k>5:
                    continue
                s.hatsnap((j+2*k)/4,.063+.044*(k%2),k in (3,7) and idx!=3,.21*(-1)**k)
                if idx in (0,1,4) and k%2:
                    s.hatsnap((j+2*k+1.05)/4,.049,False,-.38)
            if q%4==3 and not cutoff:
                for n,m in enumerate((2,4,3)):
                    s.drumline(j+13+n,s.toms[m],.185,-.47+.4*n,.37)
        elif (i%2==0 or i>=chorus-4) and idx!=3:
            s.hit(j/4,.599,.59)
            s.drumline(j+8,s.snare,.192,0,.55)
        if calm or intro and i<4:
            s.play(j,'low',root,14.9,.247,wet=.018)
        else:
            for k,offset,span in WAVE_LOW[idx]:
                if cutoff and k>=12:
                    continue
                level = .338 if offset==0 else .241
                s.play(j+k,low,root+offset,span,level,bend=7 if k==0 and q==7 else 0,wet=.008)
                if idx==2:
                    s.play(j+k,'pulse',root+offset+12,span*.84,.087,.08,wet=.16)
        s.chord(j-.24,'string',chord,17.4,.099 if idx!=2 else .078,.52)
        if calm or idx==3 or intro:
            s.chord(j,'keys',chord,12,.112,.42,.18,.081)
        if idx in (0,1) and not intro and not calm:
            for k in (3,7,12) if i%2 else (2,6,11):
                s.chord(j+k,'stab',chord,1.72,.083,.31,.19)
        if not theme or final or idx in (2,4):
            sparkle(s,j,chord,.1 if not theme else .066,cutoff)
        if theme or calm:
            src = 'glass' if calm else voice
            s.hook(j,src,base,WAVE_HOOKS[idx][q],.138 if idx!=2 else .172,
                   octave=final, thin=calm, wet=.36, echo=.29)
        elif not intro or i%2:
            # Broad counter-melody in the bridge.
            s.play(j+.12,'reed',chord[1]+12,8,.121,-.21,bend=-2,echo=.27,wet=.54)
            s.play(j+9,'reed',chord[0]+12,5.4,.102,.16,echo=.3,wet=.5)
        if final and i%2 and idx!=3:
            s.play(j+6,'glass',chord[-1]+12,4,.085,.33,echo=.28,wet=.47)
    s.master()


def render():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('slugs', nargs='*', help='Optional names, e.g. redshift or guava-club')
    parser.add_argument('--manifest-only',action='store_true')
    args = parser.parse_args()
    known = {Path(track['url']).stem for track in catalog()}
    for slug in args.slugs:
        if slug not in known:
            parser.error(f'Unknown track {slug}')
    manifest()
    if args.manifest_only:
        return
    arrange = {'House':house,'Breaks':breaks,'Synthwave':synthwave}
    for genre, songs in SETS.items():
        for idx,song in enumerate(songs):
            if args.slugs and song[0].lower().replace(' ','-') not in args.slugs:
                continue
            note.cache_clear()
            arrange[genre](song,idx)


if __name__=='__main__':
    render()
