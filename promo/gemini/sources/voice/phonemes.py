import sys,json,torch,soundfile as sf,numpy as np
from huggingface_hub import hf_hub_download
from transformers import Wav2Vec2ForCTC
from scipy.signal import resample_poly
n='facebook/wav2vec2-lv-60-espeak-cv-ft'; torch.set_num_threads(6)
voc={v:k for k,v in json.load(open(hf_hub_download(n,'vocab.json'))).items()}; m=Wav2Vec2ForCTC.from_pretrained(n).eval()
for a in sys.argv[1:]:
    f,s,e=a.split(':'); x,sr=sf.read(f); x=x[int(float(s)*sr):int(float(e)*sr)]; x=resample_poly(x,2,3) if sr==24000 else x; x=(x-x.mean())/x.std()
    with torch.no_grad(): l=m(torch.tensor(x,dtype=torch.float32)[None]).logits[0].argmax(-1).tolist()
    o=[];p=None
    for i in l:
        if i!=p and voc[i] not in('<pad>','|'): o.append(voc[i])
        p=i
    print(a,' '.join(o),flush=True)
