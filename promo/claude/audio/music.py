# The cut of "Home": its opening pads up to the window, then the last nine bars, on their own downbeats, with the real ending.
import os,subprocess,numpy as np,soundfile as sf
F=os.environ.get('FFMPEG','ffmpeg'); sr=48000
x=np.frombuffer(subprocess.run([F,'-v','error','-i','../music/551.mp3','-ac','2','-ar',str(sr),'-f','f32le','-'],capture_output=True).stdout,np.float32).reshape(-1,2).copy()
T0=4.6; END=40.5; bar=3.4216; down=52.0856+13*bar   # downbeat that lands on T0; the last one lands on the moon
def rms(a,b): y=x[int(a*sr):int(b*sr)]; return 20*np.log10(np.sqrt((y**2).mean()))
print('down',down,'intro',rms(11,15.6),'body',rms(down,down+20),'end',down+9*bar)
n=int(END*sr); out=np.zeros((n,2)); t=np.arange(n)/sr
def put(src,at,gain):  # gain: function of film time
    i0=int((src-at)*sr); seg=x[max(0,i0):i0+n]; o=np.zeros((n,2)); o[max(0,-i0):max(0,-i0)+len(seg)]=seg[:n-max(0,-i0)]; return o*gain(t)[:,None]
# opening: film 0 = track 11.0 s; lifted, since these pads are very quiet
a=put(11.0,0,lambda t: 10**(11/20)*np.clip(t/.5,0,1)**.7*np.clip((T0+.15-t)/.55,0,1)**.5)
b=put(down,T0,lambda t: np.clip((t-(T0-.42))/.40,0,1)**.8)
out=a+b
# the tail is let ring, then closed
out*=np.clip((END-.05-t)/1.3,0,1)[:,None]**.8
sf.write('music.wav',out,sr); 
for k in range(0,40,2): print(k,round(20*np.log10(np.sqrt((out[k*sr:(k+2)*sr]**2).mean())+1e-9),1),end=' | ')
