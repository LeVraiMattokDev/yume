# Real-ESRGAN (BSD-3-Clause) on the CPU, in tiles. usage: sr.py model in.png out.png [x0 y0 x1 y1]
import sys,torch,cv2,numpy as np,torch.nn as nn,torch.nn.functional as F
torch.set_num_threads(6); torch.set_grad_enabled(False)
class RDB(nn.Module):
    def __init__(s):
        super().__init__(); [setattr(s,f'conv{i+1}',nn.Conv2d(64+32*i,32 if i<4 else 64,3,1,1)) for i in range(5)]
    def forward(s,x):
        f=[x]
        for i in range(4): f.append(F.leaky_relu(getattr(s,f'conv{i+1}')(torch.cat(f,1)),.2))
        return s.conv5(torch.cat(f,1))*.2+x
class RRDB(nn.Module):
    def __init__(s): super().__init__(); s.rdb1,s.rdb2,s.rdb3=RDB(),RDB(),RDB()
    def forward(s,x): return s.rdb3(s.rdb2(s.rdb1(x)))*.2+x
class Net(nn.Module):
    def __init__(s,n):
        super().__init__(); s.conv_first=nn.Conv2d(3,64,3,1,1); s.body=nn.Sequential(*[RRDB() for _ in range(n)])
        for k in ('conv_body','conv_up1','conv_up2','conv_hr'): setattr(s,k,nn.Conv2d(64,64,3,1,1))
        s.conv_last=nn.Conv2d(64,3,3,1,1)
    def forward(s,x):
        a=lambda v:F.leaky_relu(v,.2); f=s.conv_first(x); f=f+s.conv_body(s.body(f)); up=lambda v:F.interpolate(v,scale_factor=2,mode='nearest')
        return s.conv_last(a(s.conv_hr(a(s.conv_up2(up(a(s.conv_up1(up(f)))))))))
sd=torch.load(sys.argv[1],map_location='cpu',weights_only=True)['params_ema']; m=Net(1+max(int(k.split('.')[1]) for k in sd if k.startswith('body.'))); m.load_state_dict(sd); m.eval()
im=cv2.imread(sys.argv[2])[...,::-1].astype(np.float32)/255
if len(sys.argv)>4: a,b,c,d=map(int,sys.argv[4:]); im=im[b:d,a:c]
import os; D=int(os.environ.get('DOWN',1)); G=4//D; H,W=im.shape[:2]; T,P=256,12; out=np.zeros((H*G,W*G,3),np.uint8)
for y in range(0,H,T):
    for x in range(0,W,T):
        y0,x0,y1,x1=max(0,y-P),max(0,x-P),min(H,y+T+P),min(W,x+T+P); r=m(torch.from_numpy(im[y0:y1,x0:x1].copy()).permute(2,0,1)[None])[0].permute(1,2,0).numpy()
        h,w=min(T,H-y),min(T,W-x); r=r[(y-y0)*4:(y-y0+h)*4,(x-x0)*4:(x-x0+w)*4]; r=cv2.resize(r,(w*G,h*G),interpolation=cv2.INTER_AREA) if D>1 else r; out[y*G:(y+h)*G,x*G:(x+w)*G]=(r.clip(0,1)*255+.5).astype(np.uint8)
cv2.imwrite(sys.argv[3],out[...,::-1])
