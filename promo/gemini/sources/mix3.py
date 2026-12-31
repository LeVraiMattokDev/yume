# "Serene View" cut on its own beats, the voice, a build-up, the last hit, and quiet sounds for the real clicks.
import os,sys,json,subprocess,numpy as np,soundfile as sf
from scipy.signal import butter,sosfilt,sosfiltfilt,resample_poly,fftconvolve
V=os.environ.get('OUT','v3'); F=os.environ.get('FFMPEG','ffmpeg'); W=os.environ['WORK']; HERE=os.environ['PROMO']; sr=48000
B=60/118; DROP=5.0; beat=lambda n:DROP+n*B; HIT=beat(56); END=39.6; N=int(END*sr); t=np.arange(N)/sr; db=lambda g:10**(g/20); rng=np.random.default_rng(5)
bp=lambda lo,hi,x,o=2:sosfilt(butter(o,[lo,hi],'band',fs=sr,output='sos'),x,axis=0)
lp=lambda f,x,o=2:sosfilt(butter(o,f,'low',fs=sr,output='sos'),x,axis=0)
x=np.frombuffer(subprocess.run([F,'-v','error','-i',W+'/v2/mus/443.mp3','-ac','2','-ar',str(sr),'-f','f32le','-'],capture_output=True).stdout,np.float32).reshape(-1,2)
track=lambda n:.4934+n*B
def take(src,at): o=np.zeros((N,2)); i=int(round((src-at)*sr)); s=x[max(0,i):i+N]; k=max(0,-i); o[k:k+len(s)]=s[:N-k]; return o
# drums enter on beat 31 of the track; from film beat 24 its last 32 beats lead into the real final chord
join=beat(24)-.03; k=np.clip((t-join)/.03,0,1)[:,None]
m=take(track(31),DROP)*np.sqrt(1-k)+take(track(143),beat(24))*np.sqrt(k)
m*=np.clip(t/.35,0,1)[:,None]
def env(points): return np.interp(t,*zip(*points))
def add(buf,y,at,g,pan=0):
    i=int(at*sr); y=y[:max(0,N-i)]
    if y.ndim==1: y=np.stack([y*np.sqrt((1-pan)/2),y*np.sqrt((1+pan)/2)],1)*1.0
    buf[i:i+len(y)]+=y*db(g)
def reverb(y,length,tail,wet,lo=180,hi=7000):
    n=int(length*sr); ir=rng.normal(size=(n,2))*np.exp(-np.arange(n)/sr/tail)[:,None]; ir[:int(.012*sr)]=0; ir=bp(lo,hi,ir); ir/=np.sqrt((ir**2).sum(0)); y2=y if y.ndim==2 else np.stack([y,y],1); y2=np.pad(y2,((0,n),(0,0))); return y2+np.stack([fftconvolve(y2[:,c],ir[:,c])[:len(y2)] for c in (0,1)],1)*db(wet)
# ---- build-up: beats 44 to 56, then half a beat of air
up=np.zeros((N,2)); a,b=beat(44),HIT-.10; n=int((b-a)*sr); u=np.arange(n)/n
noise=rng.normal(size=(n,2)); r=np.zeros((n,2)); steps=48
for i in range(steps):   # a band of air that climbs
    f=400*(9000/400)**((i+.5)/steps); w=np.clip(1-np.abs(u*steps-(i+.5)),0,1)[:,None]; s=np.where(w[:,0]>0)[0]; q=slice(max(0,s[0]-2000),s[-1]+1); r[q]+=bp(f*.6,min(f*1.7,20000),noise[q],1)*w[q]
add(up,r/np.abs(r).max()*(u**2.6)[:,None],a,-15.5)
notes=[56,61,63,68]; ph=np.zeros((n,2)); uu=np.arange(n)/sr   # G#3 C#4 D#4 G#4, the chord that asks for C#
for j,mi in enumerate(notes):
    for d,c in ((-.06,0),(.06,1)): f=440*2**((mi-69+d)/12); ph[:,c]+=sum(np.sin(2*np.pi*f*h*uu+j)/h**1.35*np.clip(u*7-h*.55,0,1) for h in range(1,9))
add(up,ph/np.abs(ph).max()*((u**1.8)*(.72+.28*np.cos(2*np.pi*uu/(B/2))))[:,None],a,-18)
def hat(g,at,pan): q=np.arange(int(.05*sr))/sr; add(up,bp(5000,14000,rng.normal(size=len(q)))*np.exp(-q/.012),at,g,pan)
def tom(g,at): q=np.arange(int(.22*sr))/sr; add(up,np.sin(2*np.pi*(92*q+3.2*(1-np.exp(-q/.018))))*np.exp(-q/.07),at,g)
for i in range(8): tom(-21+i*.9,beat(48+i*.5))
for i in range(14): tom(-15.5+i*.35,beat(52+i*.25))
for i in range(24): hat(-37+i*.5,beat(50+i*.25),(-1)**i*.35)
# ---- the hit: C#, on the last chord of the track
hit=np.zeros((N,2)); q=np.arange(int(5.6*sr))/sr
sub=np.sin(2*np.pi*(34.65*q+2.6*(1-np.exp(-q/.03))))*np.exp(-q/1.25)*np.minimum(1,q/.002)+.55*np.sin(2*np.pi*69.3*q)*np.exp(-q/.9)
add(hit,sub,HIT,-9.5)
thud=lp(240,rng.normal(size=len(q)))*np.exp(-q/.09); add(hit,reverb(thud/np.abs(thud).max(),2.6,.7,-1,60,2500),HIT,-10)
ch=np.zeros((len(q),2))
for j,mi in enumerate([49,56,61,65,68,72,75]):
    for d,c in ((-.05,0),(.05,1)): f=440*2**((mi-69+d)/12); ch[:,c]+=sum(np.sin(2*np.pi*f*h*q+j*1.7+c)/h**1.5*np.exp(-q*h/3.2) for h in range(1,10))/(1+j*.12)
ch*=(np.minimum(1,q/.012)*np.exp(-q/2.1))[:,None]; add(hit,reverb(ch/np.abs(ch).max(),3.2,1.0,0),HIT,-13.5)
cr=bp(3000,16000,rng.normal(size=(len(q),2)))*np.exp(-q/.85)[:,None]; add(hit,cr/np.abs(cr).max(),HIT,-21)
bell=sum(np.sin(2*np.pi*440*2**((mi-69)/12)*q)*np.exp(-q/dd)*g for mi,dd,g in ((85,1.6,1),(92,1.1,.6),(97,.8,.35))); add(hit,reverb(bell,2.8,.9,2)*.5,HIT+.012,-19)
# ---- voice: one continuous reading (the last line has its own take), cut in its own pauses, each phrase with the breath before it
CUTS=json.load(open(os.environ['CUTS'])); takes={n:sf.read(os.path.join(os.path.dirname(os.environ['CUTS']),f)) for n,f in CUTS['files'].items()}; voice=np.zeros(N); spans=[]
for n,a0,b0,at in CUTS['cuts']:
    v,vsr=takes[n]
    pre=.22 if a0>.3 else a0; i0,i1=int((a0-pre)*vsr),int((b0+.16)*vsr); y=resample_poly(v[i0:i1],sr//1000,vsr//1000); f=int(.05*sr); y[:f]*=np.linspace(0,1,f); g=int(.09*sr); y[-g:]*=np.linspace(1,0,g)
    k=int((at-pre)*sr); y=y[:N-k]; voice[k:k+len(y)]+=y; spans.append((at,at+b0-a0))
def lvl(y): h=960; e=np.array([(y[i:i+h]**2).mean() for i in range(0,len(y)-h,h)]); return 10*np.log10(e[e>e.max()*10**-2.5].mean())
voice*=db(-20-lvl(voice)); sf.write(W+'/'+V+'/v0.wav',voice,sr)
subprocess.run([F,'-v','error','-y','-i',W+'/'+V+'/v0.wav','-af','highpass=f=58,equalizer=f=130:t=q:w=1:g=1.5,equalizer=f=300:t=q:w=1.1:g=-1.8,equalizer=f=3300:t=q:w=.9:g=2,highshelf=f=9000:g=1.5,acompressor=threshold=-23dB:ratio=2.3:attack=14:release=180:makeup=1',W+'/'+V+'/v1.wav'],check=True)
voice=sf.read(W+'/'+V+'/v1.wav')[0][:N]; voice=np.pad(voice,(0,N-len(voice))); vox=reverb(voice,.4,.075,-19,250,5500)[:N]*db(-16.5-lvl(voice))
# ---- balance: the music only gives a little room, mostly in the band of the voice
act=np.zeros(N)
for a,b in spans: act[int(max(0,a-.18)*sr):int((b+.1)*sr)]=1
w=np.hanning(int(.42*sr)); act=fftconvolve(act,w/w.sum(),'same').clip(0,1)
bed=env([(0,-3.5),(4.4,-3.5),(5,-4.4),(beat(44),-4.4),(beat(54),-3.2),(beat(55),-3.4),(HIT-.12,-9),(HIT-.02,-9),(HIT,0),(HIT+1.2,-1.5),(END,-1)])
duck=float(CUTS.get('duck',4.2)); music=(m*db(bed-duck*act)[:,None]); pres=sosfiltfilt(butter(1,[800,4200],'band',fs=sr,output='sos'),music,axis=0); music=music-pres*(.36*act)[:,None]
# the low end thins out through the build-up, so the hit feels wider
lowband=sosfiltfilt(butter(2,170,'low',fs=sr,output='sos'),music,axis=0); music-=lowband*env([(0,0),(beat(48),0),(beat(55),.8),(HIT-.02,.8),(HIT,0),(END,0)])[:,None]
fx=np.zeros((N,2)); T=json.load(open(HERE+'/src/v3/takes.json')); T.update(json.load(open(os.environ['TAKES'])) if 'TAKES' in os.environ else {})
def tick(f,d,q0): uu=np.arange(int(.09*sr))/sr; y=np.sin(2*np.pi*f*uu*(1-uu*1.5))*np.exp(-uu/d); z=bp(1800,6500,rng.normal(size=len(uu)))*np.exp(-uu/.0035); return (y*.6+z*q0)*np.minimum(1,uu/.0006)
for name,tk in T.items():
    end=next((e['t'] for e in tk['events'] if e.get('name')=='typed'),0)
    for e in tk['events']:
        if e['type']=='click': add(fx,tick(310,.011,.8),e['t'],-21,.05)
        if e['type']=='tap': add(fx,tick(205,.017,.35),e['t'],-19,.25)
        if e['type']=='type':
            for i in range(e['n']): add(fx,tick(520+rng.uniform(-60,60),.006,.6),e['t']+i*(end-e['t'])/e['n'],-32+rng.uniform(-2,1.5),rng.uniform(-.2,.2))
def air(at,up_,down,g,p0,p1,lo=180,hi=3600):
    n=int((up_+down)*sr); uu=np.arange(n)/sr; e=np.where(uu<up_,(uu/up_)**2.3,np.exp(-(uu-up_)/(down/4))); y=rng.normal(size=n); y=(bp(lo,900,y)+bp(700,hi,y)*.5*e)*e; p=np.linspace(p0,p1,n); y/=np.abs(y).max(); add(fx,np.stack([y*np.sqrt((1-p)/2),y*np.sqrt((1+p)/2)],1),at-up_,g)
air(DROP-.14,1.5,1.1,-15,.3,-.3)
for i,nb in enumerate((16,24,29,37,41.5,46)): air(beat(nb),.22,.42,-24,(-1)**i*-.5,(-1)**i*.5)
hit*=db(-3.5*act)[:,None]
mix=vox+music+up*db(1)+hit+fx; mix*=np.clip((END-.03-t)/1.1,0,1)[:,None]**.8; raw=W+'/'+V+'/raw.wav'; sf.write(raw,mix,sr,subtype='FLOAT')
meas=lambda f:subprocess.run([F,'-hide_banner','-i',f,'-af','ebur128=peak=true','-f','null','-'],capture_output=True,text=True).stderr.split('Summary:')[1]
I=float(meas(raw).split('I:')[1].split('LUFS')[0]); g=-14.5-I
subprocess.run([F,'-v','error','-y','-i',raw,'-af',f'volume={g}dB,aresample=192000,alimiter=limit=0.82:attack=5:release=90:level=0,aresample=48000','-c:a','pcm_s16le',HERE+'/public/'+V+'/audio/mix.wav'],check=True)
print('gain %.1f'%g,' '.join(meas(HERE+'/public/'+V+'/audio/mix.wav').split()))
R=lambda y,a,b:10*np.log10((y[int(a*sr):int(b*sr)]**2).mean()+1e-12); rest=music+up*db(1)+hit+fx
print('voice over the rest, dB',[round(R(vox,a,b)-R(rest,a,b),1) for a,b in spans]); print('music alone per 2 s',[round(R(rest,s,s+2)+g,1) for s in range(0,38,2)]); print('hit second vs the one before', round(R(rest,HIT,HIT+.8)-R(rest,HIT-.9,HIT-.1),1))
