import torch,soundfile as sf,sys,glob
torch.set_num_threads(6)
m=torch.hub.load("tarepan/SpeechMOS:v1.2.0","utmos22_strong",trust_repo=True)
for f in sorted(sys.argv[1:]):
    x,sr=sf.read(f,dtype='float32'); print(f,round(float(m(torch.from_numpy(x)[None],sr)),2),flush=True)
