# formants of the last vowel of the name: args file:start:end (end = end of the word)
import sys,numpy as np,parselmouth as pm
from parselmouth.praat import call
for a in sys.argv[1:]:
    f,s,e=a.rsplit(':',2); s,e=float(s),float(e)
    snd=pm.Sound(f); snd=snd.convert_to_mono() if snd.n_channels>1 else snd
    it=snd.to_intensity(80,.01); fm=snd.to_formant_burg(.01,5,5200,.025,50); pt=snd.to_pitch(.01,75,350)
    T=np.arange(s,e+.001,.02); I=[it.get_value(t) or -200 for t in T]; mx=max(I)
    print(f.split('/')[-1],s,e)
    for lab,v in (('dB',[round(i-mx) for i in I]),('F1',[round(fm.get_value_at_time(1,t)) if I[k]>mx-28 else 0 for k,t in enumerate(T)]),('F2',[round(fm.get_value_at_time(2,t)) if I[k]>mx-28 else 0 for k,t in enumerate(T)]),('F0',[round(np.nan_to_num(pt.get_value_at_time(t))) for t in T])): print('  ',lab,' '.join(f'{q:4d}' for q in v))
