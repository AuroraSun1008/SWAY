"""Original SWAY demo loops. Run with Python 3 + NumPy + macOS afconvert.
Everything (including the room response) is synthesized from scratch.
"""
import math, sys, subprocess, tempfile, wave
from pathlib import Path
import numpy as np

SR = 44100
TAU = 2 * np.pi
S, E = np.sin, np.exp
rng = np.random.default_rng(7)
def time(s): return np.arange(round(s * SR)) / SR
def hz(n): return 440 * 2 ** ((n - 69) / 12)
def env(t, attack=.002, release=.012):
    return np.minimum(1,t/attack)*np.minimum(1,(t[-1]-t)/release)
def noise(t, lo, hi):
    n = 1 << (len(t)-1).bit_length()
    f = np.fft.rfftfreq(n,1/SR)
    p = np.fft.rfft(rng.normal(size=n))
    filt = (f/(lo+1))**4 / (1+(f/(lo+1))**4) / (1+(f/hi)**6)
    y = np.fft.irfft(p*filt)[:len(t)]
    return y / (y.std()+1e-8)
def kick(root, hard=False):
    t = time(.45 if hard else .38)
    ph = TAU * (root*t + 2.7*(1-E(-t/.022)) + .63*(1-E(-t/.0013)))
    drum = S(ph) + .16*S(ph*2-.2)*E(-t/.16)
    top = (.24*noise(t,1100,9700)+.35*S(2.8*ph))*E(-t/.004)
    body = drum * E(-t/(.168 if hard else .138))
    return env(t,.00024,.045) * np.tanh((body + top) * (2.45 if hard else 1.75))
def clap(pitch, edge):
    t = time(.33)
    tick = noise(t,1200,8800)
    crack = noise(t,600,2700)
    ph = TAU * (pitch*t+1.5*(1-E(-t/.011)))
    y = S(ph)*E(-t/.045) + .18*S(ph*1.49)*E(-t/.09)
    y += (.35*crack+.17*tick) * E(-t/.082)
    for d in (0,.011,.022,.035):
        u = np.maximum(0,t-d)
        y += edge*(1-E(-u/.0004))*E(-u/.007)*(.53*crack+.36*tick)
    return env(t,.0005)*np.tanh(y*1.2)
def hat(opened, shift=1):
    d = (.080 if opened else .021)*shift
    t = time(d*4.2)
    x = noise(t,6900,13500)
    air = noise(t,3700,10000)
    metal = sum(S(TAU*t*f*shift+2*S(TAU*2317*t)) for f in (4860,7030,8550,10294))
    return (.47*x+.13*metal+.22*air)*env(t,.00035,.012)*E(-t/d)
def rim(midi=84):
    t = time(.16)
    ph = TAU * (hz(midi)*t+.38*(1-E(-t/.002)))
    return (S(ph+1.5*S(2.7*ph))+.36*noise(t,1900,4600))*E(-t/.022)*env(t,.00025)
def bass(midi,d,dirty=.3,glide=0):
    t = time(d)
    bend = hz(midi+glide)-hz(midi)
    ph = TAU*(hz(midi)*t + bend*.06*(1-E(-t/.06)) + .16*(1-E(-t/.009)))
    low = S(ph) + .24*S(ph*2) + dirty*.25*S(ph*3)
    layer = sum(S(ph*k)*E(-t*k*2)/k for k in range(4,17))
    return np.tanh((1+dirty)*(low + dirty*layer)) * env(t,.003,.021)*(.72+.28*E(-t/.1))
def pad(midi,d,shimmer,attack):
    # Pair of stereo wavetable banks with phase drift.
    t = time(d)
    z = []
    for side in (-1,1):
        x = np.zeros(len(t))
        for detune in (-.008,.003,.012):
            ph = TAU*hz(midi)*(1+detune*side)*t + rng.uniform(-3.,3.)
            ph += .33*S(TAU*t*.52 + rng.uniform(0,6))
            x += sum(S(i*ph)/i**(1.75-.63*shimmer) for i in range(1,4+int(shimmer*7)))
        z.append(x * env(t,attack,min(.31,d*.28)) / 2.5)
    return np.stack(z,axis=1)
def key(midi,d,bright=1):
    t = time(d)
    ph = TAU*hz(midi)*t
    shell = S(ph+bright*S(ph*2.001)*E(-t/.14))
    tonal = .27*S(2.003*ph)*E(-t/.37)+.17*S(ph*3.007)*E(-t/.23)
    bell = .14*bright*S(ph*5.02)*E(-t/.078)
    return (shell + tonal + bell)*E(-t/(.28*d+.14))*env(t,.0025,min(.19,d*.38))
def lead(midi,d,slide=0):
    t = time(d)
    diff = hz(midi+slide)-hz(midi)
    ph = TAU*(hz(midi)*t + diff*.043*(1-E(-t/.043)))+.23*S(TAU*5.25*t)*(1-E(-t/.12))
    z = []
    for side in (1,-1):
        x = 0
        for k in range(1,10):
            unison = S(k*ph)+.38*S(k*ph*(1+.005*side))+.28*S(k*ph*(1-.011*side))
            x += unison * (1 if k%2 else .52)*(.46+.54*E(-t*k/.27))/k
        z.append(np.tanh(1.34*x)*env(t,.008,.042))
    return np.stack(z,axis=1)
def acid(midi,d,cutoff,slide=0):
    t = time(d)
    ph = TAU * (hz(midi)*t + (hz(midi+slide)-hz(midi))*.026*(1-E(-t/.026)))
    x = np.zeros_like(t)
    peak = 2.5 + cutoff*E(-t/.082)
    for k in range(1,32):
        x += S(k*ph)*(.8/k+1.16*E(-.44*(k-peak)**2)/np.sqrt(k))/(1+(k/peak)**5)
    return np.tanh(x*1.5)*env(t,.0017,.018)*E(-t/.32)

class Song:
    def __init__(self, name, tempo, bars, tone):
        global rng
        rng = np.random.default_rng(tempo)
        self.name,self.beat = name,60/tempo
        self.n = round(self.beat*4*bars*SR)
        self.main,self.synth,self.delay,self.verb = [np.zeros((self.n,2)) for _ in range(4)]
        self.pump = np.ones(self.n)
        self.drum = kick(tone, name=='after')
        self.snap = clap(169 if name=='undertow' else 185,.9)
        self.hats = [hat(i%2,rng.uniform(.89,1.13)) for i in range(8)]
    def add(self, pos, src, level, pan=0, dry=False, echo=0, wet=.07):
        at = round(pos*self.beat*SR)%self.n
        if src.ndim==1: src=src[:,None]
        out = src*level*np.sqrt([1-pan,1+pan])
        end = at+len(out)
        for bus,g in ((self.main if dry else self.synth,1),(self.delay,echo),(self.verb,wet)):
            if g:
                bus[at:end]+=out[:self.n-at]*g
                if end>self.n: bus[:end-self.n]+=out[self.n-at:]*g
    def hit(self,pos,gain=.78,depth=.85):
        self.add(pos,self.drum,gain,dry=True,wet=.012)
        at=round(pos*SR*self.beat)
        t=time(self.beat*.85)
        gaincurve=1-depth*E(-(t/(self.beat*.29))**1.9)
        self.pump[at:at+len(t)]*=gaincurve[:self.n-at]
    def hatsnap(self,pos,vol,opened=False,pan=0):
        hit=self.hats[2*rng.integers(0,4)+int(opened)]
        self.add(pos,hit,vol,pan,True,wet=.13)
    def lift(self,drop,length=4,vol=.09):
        t=time(self.beat*length)
        rise = noise(t,850,6600)*(t/t[-1])**3
        tone = S(2*np.pi*(190*t+160*t*t+.3*S(68*t)))*(t/t[-1])**4
        self.add(drop-length,env(t,.12,.065)*(.6*rise+.18*tone),vol,wet=.58)
    def crash(self,pos,vol=.085):
        t=time(2.3)
        for pan in (-.72,.72):
            x = (.32*noise(t,3800,10900)+.23*noise(t,900,7900))*E(-t/.53)
            self.add(pos,x*env(t,.003),vol,pan,True,wet=.65)
    def finish(self,room=1.35):
        for i in range(1,6):
            tail=np.roll(self.delay,round(i*.75*self.beat*SR),axis=0)
            if i%2: tail=tail[:,::-1]
            self.synth += tail*(.48**(i-1))
            self.verb += tail*(.48**(i-1))*.3
        # Circular room convolution keeps reverb and delay tails at loop boundaries.
        for c in (0,1):
            t=time(2.5*room)
            ir=noise(t,340,6200)*E(-t/(room*.35))*env(t,.037,.2)
            ir[:int(.018*SR)]=0
            ir/=np.linalg.norm(ir)
            n=1 << (self.n+len(t)-1).bit_length()
            wet=np.fft.irfft(np.fft.rfft(self.verb[:,c],n)*np.fft.rfft(ir,n))
            self.synth[:,c]+=wet[:self.n]
            self.synth[:len(t),c]+=wet[self.n:self.n+len(t)]
        mix=self.main + self.synth*self.pump[:,None]
        # Shape the low end and leave room for filter sweeps on the deck.
        size=1 << (self.n+8191).bit_length()
        bins=np.fft.rfftfreq(size,1/SR)
        response=bins**4/(bins**4+27**4)
        response*=1-.115/(1+(bins/134)**4)
        if self.name=='after':
            response*=1+.138*np.exp(-((bins-1040)/840)**2)
        mix=np.fft.irfft(np.fft.rfft(np.pad(mix,((4096,4096),(0,0)), mode='wrap'),size,axis=0) * response[:,None],axis=0)[4096:4096+self.n]
        mix=np.tanh(1.04*mix)
        w=220
        padded=np.pad(mix,((0,(-self.n)%w),(0,0)),mode='wrap')
        peaks=np.abs(padded).reshape(-1,w,2).max(axis=(1,2))
        envelope=np.maximum.reduce([np.roll(peaks,j)*(.971**max(0,j-1)) for j in range(-1,22)])
        gain=.88/np.maximum(envelope,.82)
        interp=np.interp(np.arange(self.n)/w,np.arange(len(gain)),gain,period=len(gain))
        mix*=interp[:,None]
        # Level-match the three songs with a simple approximation of K-weighting.
        freq=np.fft.rfftfreq(4096,1/SR)
        shelf=(freq**2/(freq**2+38**2))**2*(1+1.51*freq**4/(freq**4+1620**4))
        spectra=np.fft.rfft(mix[:self.n//4096*4096].reshape(-1,4096,2),axis=1)/4096
        power=(np.abs(spectra)**2*shelf[None,:,None]).sum(axis=(1,2)).mean()*2
        mix*=min(1,10**((-10.7+.691)/20)/math.sqrt(power))
        # A tiny ramp avoids hard clicks if a browser stops on the final sample.
        fade=np.linspace(0,1,96)[:,None]
        mix[:96]*=fade
        mix[-96:]*=fade[::-1]
        print(self.name, 'duration',self.n/SR,'seconds, peak',round(abs(mix).max(),3),
              'RMS',round(20*np.log10(np.std(mix)),1),'dBFS',flush=True)
        with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as folder:
            wav=Path(folder)/'mix.wav'
            with wave.open(str(wav),'wb') as file:
                file.setparams((2,2,SR,0,'NONE',''))
                file.writeframes((mix*32767).round().astype('<i2').tobytes())
            dest=Path(__file__).with_name(self.name+'.m4a')
            tmp=Path(folder)/dest.name
            subprocess.run(['afconvert','-f','m4af','-d','aac','-b','192000','-q','125',str(wav),str(tmp)],check=True)
            tmp.replace(dest)

def prism():
    s=Song('prism',128,20,46.25)
    b=s.beat
    chords=[(26,[54,57,61,64,69]),(35,[54,57,61,62,66]),(30,[52,56,57,61,66]),(28,[52,56,59,64,66])]
    riff=[
        [(0,73,.7),(.75,76,.24),(1,78,1.1),(2.5,76,.43),(3,73,.65)],
        [(.25,71,.4),(.75,73,.45),(1.5,69,.57),(2.5,66,.38),(3.25,69,.6)],
        [(0,73,1.3),(1.5,76,.4),(2,78,.65),(2.75,80,.24),(3,81,.75)],
        [(0,80,1.1),(1.25,76,.4),(2,73,.65),(2.75,71,.3),(3.5,68,.4)]]
    for i in range(20):
        j=i*4
        root,notes=chords[i%4]
        quiet=8<=i<12
        if i in (0,4,12,16): s.crash(j,.12)
        for q,note in enumerate(notes):
            s.add(j,pad(note,4.18*b,.34 if quiet else .96,.09 if quiet else .036),.071 if quiet else .083,pan=(q-2)*.15,wet=.44)
        if not quiet:
            for k in range(4):
                if i in (7,19) and k==3: break
                s.hit(j+k,.705,.88)
                if k%2==1: s.add(j+k+.014,s.snap,.29,dry=True,wet=.32)
                s.hatsnap(j+k+.5,.138,True,.13)
                s.hatsnap(j+k+.26,.066,False,-.28)
                if i>=4:
                    s.hatsnap(j+k+.78,.085,False,-.35)
                    s.hatsnap(j+k,.078,False,.28)
                for p,d,n,g in [(.04,.4,root,.27),(.50,.32,root,.39),(.82,.15,root+12,.24)]:
                    s.add(j+k+p,bass(n,b*d,.75),g,wet=0)
            if i%4==3:
                for k in range(4):
                    s.add(j+3+.25*k,rim(69+2*k),.12+.025*k,pan=.36*k-.6,echo=.15)
        else:
            s.add(j,bass(root,3.75*b,.15),.19,wet=0)
            if i>=10:
                for k in range(8 if i==10 else 14):
                    s.add(j+k*(.5 if i==10 else .25),s.snap,.05+.011*k,wet=.34)
        pattern=[0,2,3,1,4,2,1,2] if i%2==0 else [4,3,2,0,2,1,3,2]
        for k,q in enumerate(pattern):
            s.add(j+k*.5,key(notes[q]+12,.45,1.2),.108 if i<4 or quiet else .06,.46*(-1)**k,echo=.29,wet=.31)
        if i in (2,3,7,11,15,19): s.lift(j+4,5 if i==11 else 2,.2 if i==11 else .107)
        if 4<=i<8 or i>=12:
            prev=0
            for k,(p,n,d) in enumerate(riff[i%4]):
                if i>=16 and i%4==3: n=[80,83,81,80,76][k]
                s.add(j+p,lead(n,b*d,prev-n if k%2 else 0),.156,echo=.32,wet=.32)
                prev=n
                if i>=16:s.add(j+p,key(n-12,b*d,.62),.085,echo=.21,wet=.23)
    s.finish(1.12)

def undertow():
    s=Song('undertow',88,16,47.7)
    b=s.beat
    # A descending counterline in the keys and a glass mallet above.
    chords=[(32,[48,55,58,63,67]),(29,[48,55,56,60,63]),(36,[48,55,58,62,63]),(31,[46,53,57,58,62])]
    mallets=[
        [(.5,79,.63),(1.38,77,.22),(1.75,75,.86),(3.38,70,.47)],
        [(.25,72,.19),(.5,75,.73),(2.25,67,.39),(2.75,68,.7)],
        [(0,70,.36),(.75,75,.61),(1.5,79,.63),(2.5,74,.79),(3.38,75,.35)],
        [(.25,77,.56),(1,74,.72),(2.5,70,.49),(3,69,.47)]]
    for i in range(16):
        j=i*4
        root,notes=chords[i%4]
        bridge=8<=i<11
        if i in (0,4,12):s.crash(j,.065)
        for k,n in enumerate(notes):
            s.add(j+.02*k,key(n,b*3.3,.52),.136,.22*(k-2),wet=.35)
            s.add(j-.21,pad(n,b*4.5,.07,.42),.063,.15*(2-k),wet=.76)
            if i%2==0 and k>1:
                s.add(j+2.79+.012*k,key(n+5,b*1.1,.44),.066,.16*(k-1),wet=.37,echo=.12)
        for idx,(p,n,d) in enumerate(mallets[i%4]):
            if bridge: n+=12
            s.add(j+p,key(n,b*d+.12,.82),.125 if not bridge else .073,.25*(-1)**idx,echo=.36,wet=.6)
            if i>=12 and idx!=1:
                s.add(j+p-.03,key(n-12,b*d+.12,.62),.11,.1,wet=.36)
        if not bridge:
            for pos,vel in ([(0,.75),(1.76,.57),(2.50,.69),(3.83,.43)] if i%2==0 else [(0,.76),(1.52,.6),(2.29,.67),(2.81,.47)]):
                s.hit(j+pos,vel,.66)
            for pos in (1.03,3.03):
                s.add(j+pos,s.snap,.255,.06,True,wet=.37)
                s.add(j+pos+.021,rim(77),.104,-.28,True,echo=.2,wet=.29)
            for k in range(8):
                s.hatsnap(j+k*.5+.025*(k%2),.052+.024*(k%2),k==5,.28*(-1)**k)
                if k in [0,3,6] or i>=12:
                    s.hatsnap(j+k*.5+.293,.041,False,.41)
            if i%2==0:
                for k in range(3):s.hatsnap(j+3.51+k/6,.073-.011*k,False,.45*(k-1))
            for p,d,n,g,sl in [(0,1.52,root,.39,0),(1.75,.51,root+7,.265,0),(2.5,.82,root,.346,7),(3.5,.35,root+12,.249,0)]:
                s.add(j+p,bass(n,b*d,.13,sl),g,wet=.018)
            if i%4==3:s.add(j+3.73,rim(87),.115,-.23,True,echo=.25,wet=.6)
        elif i>8:
            s.add(j,bass(root,3.6*b,.07),.152,wet=.03)
            for k in range(4):
                s.add(j+.53+k,rim(68+3*(k%2)),.061,.47*(-1)**k,echo=.45,wet=.7)
        if i in [3,7,10,15]:s.lift(j+4,3,.063)
        if (4<=i<8 or i>=12) and i%2==1:
            # Filtered brass-like answer to the bell phrase.
            s.add(j+.1,lead(notes[2]+12,b*1.7,-2),.055,.28,wet=.88,echo=.23)
            s.add(j+2,lead(notes[4]+12,b*1.5,2),.044,-.26,wet=.92)
    s.finish(1.72)

def after():
    s=Song('after',140,20,49)
    b=s.beat
    # Syncopated acid sequence with a two-bar moving cutoff.
    low=[31,31,27,29]
    stabnotes=[[50,55,58,65],[50,55,58,65],[51,55,58,62],[53,57,60,67]]
    for i in range(20):
        j=i*4
        root=low[i%4]
        notes=stabnotes[i%4]
        build=8<=i<12
        if i in (0,4,12,16):s.crash(j,.11)
        if i in (3,7,11,15,19):s.lift(j+4,6 if build else 2,.14)
        for q,note in enumerate(notes):
            if build or i>=16:
                s.add(j,pad(note,4.23*b,.55,.23),.073,.19*(2-q),wet=.7)
            for p in ([.75,2.5,3.25] if i%2==0 else [.5,1.25,3.5]):
                s.add(j+p,pad(note,.184,.98,.004),.136 if i>=4 else .083,.39*(q-1.5),wet=.46,echo=.29)
        if not build:
            for k in range(4):
                if i in (7,19) and k==3: break
                s.hit(j+k,.641,.91)
                if k%2==1:s.add(j+k+.008,s.snap,.215,dry=True,wet=.21)
                s.hatsnap(j+k+.5,.167,True,.15)
                s.hatsnap(j+k,.088,False,-.22)
                if i>=2:
                    s.hatsnap(j+k+.278,.081,False,.34)
                    s.hatsnap(j+k+.774,.094,False,-.37)
                for p,v in [(.24,.205),(.5,.346),(.76,.206)]:
                    s.add(j+k+p,bass(root,b*.237,.89),v*.91,wet=.014)
                if k%2==0:
                    s.add(j+k+.76,rim(63),.135,-.25,True,echo=.45,wet=.27)
        else:
            if i in (8,9):
                s.hit(j,.65,.84)
                s.add(j,bass(root,b*3.81,.38),.29,wet=.08)
            if i>8:
                for k in range(4):
                    s.hatsnap(j+k+.5,.078,True,.07)
            if i>=10:
                for k in range(8 if i==10 else 14):
                    s.add(j+k*(.5 if i==10 else .25),s.snap,.081+.009*k,wet=.28)
        shape=[12,24,None,19,12,None,24,12,15,None,19,12,None,24,12,27]
        for k,n in enumerate(shape):
            if n is None or (i in [7,11,19] and k>12):continue
            cutoff=3.5+8.5*(.5+.5*math.sin(.59*(j+.25*k)))+2.5*(i>=12)
            pitch=root+n
            if n==15 and i%4>=2:pitch+=1
            if n==27 and i%4>=2:pitch+=1
            sec=b*(.41 if k in [1,4,8,11] else .22)
            s.add(j+.25*k+(k%2)*.023,acid(pitch,sec,cutoff, -5 if k in (6,10) else 0),(.159 if i>=4 else .126)*(.73 if k%2==0 else 1),.19*S(k),echo=.19,wet=.25)
        if i%4==3:
            for k in range(4):
                s.add(j+3+.25*k,rim(59+3*k),.147+.015*k,.27*k-.47,True,echo=.24)
    s.finish(1.05)

if __name__=='__main__':
    songs={'prism':prism,'undertow':undertow,'after':after}
    for name in sys.argv[1:] or songs:songs[name]()
