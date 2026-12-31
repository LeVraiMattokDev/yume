# The silence between the two syllables of the name. args: file:start:end, the span holding the name alone (or its end).
# Silence = 5 ms steps whose level (12 ms window) is over 30 dB under the peak of the word, after the word starts and before it ends.
import sys,numpy as np,soundfile as sf
for a in sys.argv[1:]:
    f,s,e=a.rsplit(':',2); x,sr=sf.read(f); x=x.mean(1) if x.ndim>1 else x; x=x[int(float(s)*sr):int(float(e)*sr)]; h=int(.005*sr); w=int(.006*sr)
    v=np.array([20*np.log10(np.sqrt((x[max(0,i-w):i+w+1]**2).mean())+1e-7) for i in range(0,len(x),h)]); th=v.max()-30; on=np.where(v>th)[0]; u=v[on[0]:on[-1]+1]; run=best=0
    for q in u: run=run+1 if q<=th else 0; best=max(best,run)
    k=u[int(len(u)*.2):int(len(u)*.75)]; print(f"{f.split('/')[-1]:22} name {len(u)*5:4d} ms  silence inside {best*5:3d} ms  lowest level between the syllables {k.min()-v.max():6.1f} dB under the peak")
