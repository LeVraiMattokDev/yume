# Puts the upscaled colours of the hero layers back behind their own edges. usage: layers.py <folder with *2.png> <v2 paint> <v3 paint>
import sys,cv2,numpy as np
S,A,O=sys.argv[1:]
for n,crop in (('figure',np.s_[440:1440,0:1160]),('clouds',np.s_[:,:])):
    c=cv2.imread(f'{S}/{n}2.png')
    if c is None: print('later:',n); continue
    a=cv2.imread(f'{A}/{n}.png',-1)[...,3][crop]; a=cv2.resize(a,(c.shape[1],c.shape[0]),interpolation=cv2.INTER_CUBIC); a=np.clip((a.astype(np.float32)-127.5)*1.35+127.5,0,255) if n=='figure' else a
    y=np.where(a.max(1)>0)[0][0]; print(n,c.shape,'first row',y); c[a<1]=0; cv2.imwrite(f'{O}/{n}.webp',np.dstack([c,a.astype(np.uint8)]),[cv2.IMWRITE_WEBP_QUALITY,93])
c=cv2.imread(f'{S}/sky2.png')
if c is not None: cv2.imwrite(f'{O}/sky.webp',c,[cv2.IMWRITE_WEBP_QUALITY,93])
