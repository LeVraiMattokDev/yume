# The painted day sky, upscaled four times by upscale.py, cut into one whole cloud bank and made into three planes.
# usage: WORK=<folder with day4.png> clouds3.py <public/v3/paint>
import os,sys,cv2,numpy as np
Q=[cv2.IMWRITE_WEBP_QUALITY,93]; W_,OUT=os.environ['WORK'],sys.argv[1]; up=cv2.imread(W_+'/day4.png').astype(np.float32); H,W=up.shape[:2]; k=4; cv2.imwrite(OUT+'/day.jpg',np.clip(cv2.resize(up,(2560,1440),interpolation=cv2.INTER_AREA),0,255).astype(np.uint8),[1,93])
sm=cv2.resize(up,(W//k,H//k),interpolation=cv2.INTER_AREA); blue=(sm[...,0]-sm[...,2])>75; h=H//k
rows=np.array([[np.median(sm[max(0,y-4):y+5][blue[max(0,y-4):y+5]][:,c]) if blue[max(0,y-4):y+5].sum()>40 else np.nan for c in range(3)] for y in range(h)])
for c in range(3): v=rows[:,c]; g=~np.isnan(v); rows[:,c]=np.interp(np.arange(h),np.arange(h)[g],v[g])
rows=cv2.GaussianBlur(rows.astype(np.float32),(1,41),0); sky=cv2.resize(np.repeat(rows[:,None],2,1),(W,H))
a=np.clip(((up[...,2]-sky[...,2])/np.maximum(238-sky[...,2],1)-.30)/.30,0,1); a=cv2.GaussianBlur(a,(0,0),1.1)
def cut(x0,y0,x1,y1,poly):
    m=np.zeros((H,W),np.uint8); cv2.fillPoly(m,[np.array(poly)*k],1); al=a*m; n,l,st,_=cv2.connectedComponentsWithStats((al>.35).astype(np.uint8)); big=1+np.argmax(st[1:,4])
    keep=np.isin(l,[i for i in range(1,n) if i==big or st[i,4]>9000]); al=al*cv2.dilate(keep.astype(np.uint8),np.ones((7,7))); s=np.s_[y0*k:y1*k,x0*k:x1*k]; al=al[s]
    col=np.where(al[...,None]>.05,(up[s]-sky[s]*(1-al[...,None]))/np.maximum(al[...,None],.05),up[s]); return np.dstack([np.clip(col,0,255),al*255]).astype(np.float32)
L=cut(0,425,640,705,[[0,425],[640,425],[640,705],[250,705],[110,668],[0,662]]); R=cut(690,440,1280,705,[[690,440],[1280,440],[1280,668],[1100,672],[960,705],[690,705]])
# the two halves meet at the edge of the painting: joined there, they are one cloud without a cut side
o=60; hh=max(L.shape[0],R.shape[0]+o); pl=np.zeros((hh,L.shape[1],4),np.float32); pl[:L.shape[0]]=L; pr=np.zeros((hh,R.shape[1],4),np.float32); pr[o:o+R.shape[0]]=R
best=min(range(-120,121,4),key=lambda d:np.abs(np.roll(pl[:,10:26],d,0)-pr[:,-26:-10]).mean()); M=cv2.warpAffine(pl,np.float32([[1,0,0],[0,1,best]]),(L.shape[1],hh)); n=94; q=np.linspace(0,1,n)[None,:,None]
mir=M[:,:n][:,::-1].copy(); mr=pr[:,-n:][:,::-1].copy(); pr[:,-n:]=pr[:,-n:]*(1-q*.5)+mir*q*.5; M[:,:n]=M[:,:n]*(.5+.5*q)+mr*(.5-.5*q); b=np.concatenate([pr,M],1)
# a loose stroke above the join is only half there: it goes
cv2.fillPoly(z:=np.zeros(b.shape[:2],np.uint8),[np.int32([[2240,0],[2640,0],[2640,190],[2560,190],[2470,128],[2330,118],[2240,140]])],1); b[...,3]*=1-cv2.GaussianBlur(z.astype(np.float32),(0,0),2)
def pre(x): y=x.copy(); y[...,:3]*=y[...,3:]/255; return y
def un(y): x=y.copy(); x[...,:3]=np.where(y[...,3:]>1,y[...,:3]/np.maximum(y[...,3:],1)*255,y[...,:3]); return np.clip(x,0,255).astype(np.uint8)
p=pre(b); w=b.shape[1]; print('bank',b.shape,'ratio',b.shape[0]/w,'shift',best)
cv2.imwrite(OUT+'/mid.webp',np.clip(b,0,255).astype(np.uint8),Q)
f=un(cv2.resize(p,(3000,round(3000*b.shape[0]/w)),interpolation=cv2.INTER_AREA)).astype(np.float32); f[...,:3]=f[...,:3]*.74+np.float32([214,156,88])*.26; f[...,3]*=.94; cv2.imwrite(OUT+'/far.webp',np.clip(f,0,255).astype(np.uint8),Q)
m=round(w*.02); mh=round(m*b.shape[0]/w); g=cv2.copyMakeBorder(p,mh,mh,m,m,cv2.BORDER_CONSTANT)   # room for the blur, same proportions
g=cv2.resize(g,(2460,round(2460*b.shape[0]/w)),interpolation=cv2.INTER_AREA); g=cv2.GaussianBlur(g,(0,0),4.2); cv2.imwrite(OUT+'/near.webp',un(g),Q)
