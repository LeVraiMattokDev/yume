# Voice, music and a few quiet synthesised touches, mixed to one stereo file.
import os,subprocess,numpy as np,soundfile as sf
from scipy.signal import butter,sosfilt,sosfiltfilt,resample_poly,fftconvolve
W=os.environ['WORK']+'/'; F=os.environ.get('FFMPEG','ffmpeg'); sr=48000; N=int(40.5*sr); t=np.arange(N)/sr
rng=np.random.default_rng(7); db=lambda g:10**(g/20)
# take, first second, last second, film time
V=[('l1_2',.40,3.02,.70),('l2b_2',.29,3.99,4.60),
 ('l2b_2',4.43,6.26,8.52),('l3_1',.36,2.13,10.90),('l3_1',2.68,4.58,13.15),('l3_1',5.20,6.10,16.75),
 ('l4b_2',.34,2.43,18.55),('l5_2',.57,1.68,21.90),('l5_2',1.88,3.63,23.35),
 ('l6_1',.25,1.75,26.10),('l6_1',2.16,3.70,28.15),('l7_2',.40,1.48,29.95),('l7_2',1.87,4.75,31.30),
 ('l8_1',.29,.86,35.95),('l8_1',1.20,2.99,36.85)]
voice=np.zeros(N); spans=[]
def lvl(y): h=960; e=np.array([(y[i:i+h]**2).mean() for i in range(0,len(y)-h,h)]); return 10*np.log10(e[e>e.max()*10**-2.5].mean())
for n,a,b,at in V:
    x,r=sf.read(W+f'tts/lines/{n}.wav')
    if a is None:
        h=int(.01*r); e=np.array([(x[i:i+h]**2).mean() for i in range(0,len(x)-h,h)]); on=np.where(e>e.max()*10**-3.8)[0]; a,b=on[0]/100,on[-1]/100+.01
    i0,i1=max(0,int((a-.05)*r)),min(len(x),int((b+.14)*r)); y=resample_poly(x[i0:i1],sr//1000,r//1000)
    f=int(.03*sr); y[:f]*=np.linspace(0,1,f); g=int(.09*sr); y[-g:]*=np.linspace(1,0,g)
    y=y*db(-20-lvl(y)); k=int((at-.05)*sr); voice[k:k+len(y)]+=y; spans.append((at,at+b-a)); print(n,'%.2f to %.2f'%spans[-1])
sf.write('v0.wav',voice,sr)
subprocess.run([F,'-v','error','-y','-i','v0.wav','-af','highpass=f=62,equalizer=f=260:t=q:w=1:g=-1.8,equalizer=f=3400:t=q:w=.9:g=2.2,equalizer=f=6800:t=q:w=2:g=-1.5,highshelf=f=9500:g=1.5,acompressor=threshold=-24dB:ratio=2.6:attack=12:release=160:makeup=1','v1.wav'],check=True)
voice=sf.read('v1.wav')[0][:N]; voice=np.pad(voice,(0,N-len(voice)))
# a very small room, so the voice sits with the music rather than on top of it
n=int(.32*sr); ir=rng.normal(size=(n,2))*np.exp(-np.arange(n)/sr/.065)[:,None]; ir[:int(.011*sr)]=0
ir=sosfilt(butter(2,[250,5200],'band',fs=sr,output='sos'),ir,axis=0); ir/=np.sqrt((ir**2).sum(0)); room=np.stack([fftconvolve(voice,ir[:,c])[:N] for c in (0,1)],1)*db(-19)
vox=(voice[:,None]+room)*db(-16.5-lvl(voice))
# music: steps back under the voice, comes up in the gaps
m=sf.read('music.wav')[0][:N]; act=np.zeros(N)
for a,b in spans: act[int(max(0,a-.22)*sr):int((b+.12)*sr)]=1
w=np.hanning(int(.46*sr)); w/=w.sum(); act=fftconvolve(act,w,'same').clip(0,1)
bed=np.interp(t,[0,4.3,4.6,34.9,35.4,40.5],[3,3,-4.5,-4.5,-2.5,-1]); duck=np.interp(t,[0,4.2,4.8,40.5],[8,8,10.5,10.5])
music=m*db(bed-duck*act)[:,None]
# leave the voice its own band while it speaks
pres=sosfiltfilt(butter(1,[900,4200],'band',fs=sr,output='sos'),music,axis=0); music=music-pres*(.28*act)[:,None]
fx=np.zeros((N,2))
def add(y,at,g,pan=0):
    k=int(at*sr); y=y[:N-k]; fx[k:k+len(y),0]+=y*db(g)*np.sqrt((1-pan)/2); fx[k:k+len(y),1]+=y*db(g)*np.sqrt((1+pan)/2)
def tick(f,d,q):
    u=np.arange(int(.09*sr))/sr; y=np.sin(2*np.pi*f*u*(1-u*1.5))*np.exp(-u/d); z=sosfilt(butter(2,[1800,6500],'band',fs=sr,output='sos'),rng.normal(size=len(u)))*np.exp(-u/.0035); return (y*.6+z*q)*np.minimum(1,u/.0006)
for at,pan in [(6.60,.1),(9.62,.1),(11.06,-.1),(12.05,0),(13.92,.2),(21.85,.2),(23.30,.2),(24.55,.2),(25.96,-.1),(27.23,.1),(28.54,0)]: add(tick(310,.011,.8),at,-23,pan)
for i in range(22): add(tick(520+rng.uniform(-60,60),.006,.6),12.33+i*(1.11/21)+rng.uniform(-.008,.008),-33+rng.uniform(-2,1.5),rng.uniform(-.2,.2))
for at in (30.13,31.87): add(tick(210,.016,.35),at,-21,.1)
def air(at,up,down,g,pan0,pan1):
    n=int((up+down)*sr); u=np.arange(n)/sr; e=np.where(u<up,(u/up)**2.4,np.exp(-(u-up)/(down/4))); k=int((at-up)*sr); y=rng.normal(size=n)
    lo=sosfilt(butter(2,[180,900],'band',fs=sr,output='sos'),y); hi=sosfilt(butter(2,[700,3600],'band',fs=sr,output='sos'),y); y=(lo+hi*.45*e)*e; p=np.linspace(pan0,pan1,n)
    y/=np.abs(y).max(); L=min(n,N-k); fx[k:k+L]+=np.stack([y*np.sqrt((1-p)/2),y*np.sqrt((1+p)/2)],1)[:L]*db(g)
air(4.38,1.0,.9,-19,.3,-.3); air(35.15,.55,.8,-26,-.2,.2)
mix=vox+music+fx; sf.write('mix_raw.wav',mix,sr,subtype='FLOAT')
def meas(f): return subprocess.run([F,'-hide_banner','-i',f,'-af','ebur128=peak=true','-f','null','-'],capture_output=True,text=True).stderr
I=float(meas('mix_raw.wav').split('Integrated loudness:')[1].split('I:')[1].split('LUFS')[0]); g=-15-I
subprocess.run([F,'-v','error','-y','-i','mix_raw.wav','-af',f'volume={g}dB,aresample=192000,alimiter=limit=0.8:attack=4:release=70:level=0,aresample=48000','-c:a','pcm_s16le','mix.wav'],check=True)
print('gain %.1f'%g); print(meas('mix.wav').split('Summary:')[1])
G=db(g); ml=np.array([10*np.log10((music[int(a*sr):int(b*sr)]**2).mean()) for a,b in spans]); vl=np.array([10*np.log10((vox[int(a*sr):int(b*sr)]**2).mean()) for a,b in spans]); print('voice over music, dB:',(vl-ml).round(1))
sf.write('stem_music.wav',(music+fx)*G,sr); sf.write('stem_voice.wav',vox*G,sr)
