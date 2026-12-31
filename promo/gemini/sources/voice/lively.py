# How lively and how human a reading measures: pitch spread, pause spread, breath noise inside the pauses.
import sys,numpy as np,soundfile as sf
from scipy.signal import resample_poly,butter,sosfilt
for f in sys.argv[1:]:
    x,sr=sf.read(f); y=resample_poly(x,8000,sr); n=800; P=[]
    for i in range(0,len(y)-n,80):
        w=y[i:i+n]; e=np.sqrt((w**2).mean()); 
        if e<.02: P.append(0); continue
        w=w-w.mean(); a=np.correlate(w,w,'full')[n-1:]; a/=a[0]+1e-9; k=33+np.argmax(a[33:145]); P.append(8000/k if a[k]>.55 else 0)
    p=np.array([v for v in P if v]); st=12*np.log2(p/np.median(p)); h=int(.01*sr); e=20*np.log10(np.sqrt([(x[i:i+h]**2).mean() for i in range(0,len(x)-h,h)])+1e-6); top=np.percentile(e,95)
    on=e>top-30; g=[];s=None
    for i,v in enumerate(on):
        if not v and s is None: s=i
        if v and s is not None:
            if i-s>=25: g.append((s,i))
            s=None
    d=np.array([(b-a)/100 for a,b in g]); br=[e[a+4:b-4] for a,b in g if b-a>25]; hi=[int(((q>top-52)&(q<top-30)).sum()>=8) for q in br]
    print(f,'median %.0f Hz  spread %.1f st  pauses %d  mean %.2f sd %.2f  with breath %d/%d'%(np.median(p),st.std(),len(d),d.mean(),d.std(),sum(hi),len(hi)))
