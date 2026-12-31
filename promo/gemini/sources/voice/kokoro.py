import numpy as np,soundfile as sf
from kokoro_onnx import Kokoro
k=Kokoro('kokoro.onnx','voices.bin'); T=[s for s in open('v2/script.txt').read().split('\n') if s.strip()]
def ph(s): return k.tokenizer.phonemize(s.replace('Yoomeh','XX'),'en-us') if 'Yoomeh' not in s else None
v={n:k.get_voice_style(n) for n in ('am_onyx','am_michael','bm_george','am_fenrir')}
for name,style,sp in (('onyx',v['am_onyx'],.9),('mix',v['am_onyx']*.6+v['am_michael']*.4,.92)):
    out=[]
    for i,s in enumerate(T):
        p=k.tokenizer.phonemize(s,'en-us') if 'Yoomeh' not in s else None
        if p is None:
            a,b=s.split('Yoomeh'); p=(k.tokenizer.phonemize(a.strip(),'en-us')+' ' if a.strip() else '')+'jˈuːmɛ'+b[0]+(' '+k.tokenizer.phonemize(b[1:].strip(),'en-us') if b[1:].strip() else '')
        print(p); x,sr=k.create(p,voice=style,speed=sp*(1+.05*(-1)**i),is_phonemes=True); out+=[x,np.zeros(int(.55*sr))]
    sf.write(f'v2/k_{name}.wav',np.concatenate(out),sr)
