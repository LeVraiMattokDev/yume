# Whole cumulus clouds cut from the app's painted day sky, edges as painted: no feathering.
import os,cv2,numpy as np
im=cv2.imread(os.environ['WORK']+'/assets/promo-assets/painted/skies/day.jpg').astype(np.float32); H,W=im.shape[:2]; k=3
up=cv2.resize(im,None,fx=k,fy=k,interpolation=cv2.INTER_LANCZOS4); up=np.clip(up+0.7*(up-cv2.GaussianBlur(up,(0,0),2.2)),0,255)
# sky colour per row, from the pixels that are plainly blue
r=im[...,2]; blue=(im[...,0]-r)>75; sky=np.zeros_like(im)
rows=np.array([[np.median(im[max(0,y-4):y+5][blue[max(0,y-4):y+5]][:,c]) if blue[max(0,y-4):y+5].sum()>40 else np.nan for c in range(3)] for y in range(H)])
for c in range(3): v=rows[:,c]; g=~np.isnan(v); rows[:,c]=np.interp(np.arange(H),np.arange(H)[g],v[g])
rows=cv2.GaussianBlur(rows.astype(np.float32),(1,41),0); sky=cv2.resize(np.repeat(rows[:,None],W,1),(W*k,H*k))
a=np.clip(((up[...,2]-sky[...,2])/np.maximum(238-sky[...,2],1)-.30)/.30,0,1); a=cv2.GaussianBlur(a,(0,0),.8)
def cut(name,x0,y0,x1,y1,poly=None):
    m=np.zeros((H*k,W*k),np.uint8); p=np.array(poly or [[x0,y0],[x1,y0],[x1,y1],[x0,y1]])*k; cv2.fillPoly(m,[p],1)
    al=a*m; n,l,st,_=cv2.connectedComponentsWithStats((al>.35).astype(np.uint8)); big=1+np.argmax(st[1:,4]); keep=np.isin(l,[i for i in range(1,n) if i==big or st[i,4]>2500]); keep=cv2.dilate(keep.astype(np.uint8),np.ones((5,5))); al=al*keep
    s=np.s_[y0*k:y1*k,x0*k:x1*k]; col=np.where(al[...,None]>.05,(up-sky*(1-al[...,None]))/np.maximum(al[...,None],.05),up); cv2.imwrite(f'out/{name}.png',np.dstack([np.clip(col,0,255),al*255]).astype(np.uint8)[s]); print(name,(x1-x0)*k,(y1-y0)*k)
cut('cloud-left',0,425,640,705,[[0,425],[640,425],[640,705],[250,705],[110,668],[0,662]])
cut('cloud-right',690,440,1280,705,[[690,440],[1280,440],[1280,668],[1100,672],[960,705],[690,705]])

# The two banks meet at the edge of the painting: joined there, they make one whole cloud without a cut side.
L=cv2.imread('out/cloud-left.png',-1).astype(np.float32); R=cv2.imread('out/cloud-right.png',-1).astype(np.float32); top=max(425,440)
hh=max(L.shape[0],R.shape[0]+45); pl=np.zeros((hh,L.shape[1],4),np.float32); pl[:L.shape[0]]=L; pr=np.zeros((hh,R.shape[1],4),np.float32); pr[45:45+R.shape[0]]=R
best=min(range(-90,91,3),key=lambda d:np.abs(np.roll(pl[:,8:20],d,0)-pr[:,-20:-8]).mean()); M=cv2.warpAffine(pl,np.float32([[1,0,0],[0,1,best]]),(L.shape[1],hh)); n=70
seam=np.linspace(0,1,n)[None,:,None]; mir=M[:,:n][:,::-1]; pr[:,-n:]=pr[:,-n:]*(1-seam*.5)+mir*seam*.5; mr=pr[:,-n:][:,::-1]; M[:,:n]=M[:,:n]*(.5+.5*seam)+mr*(.5-.5*seam)
bank=np.concatenate([pr,M],1); cv2.imwrite('out/bank.png',np.clip(bank,0,255).astype(np.uint8)); print('bank',bank.shape,'shift',best)
