import os,cv2,numpy as np
A=os.environ['WORK']+'/assets/promo-assets/painted/'
im=cv2.imread(A+'hero-character-cobalt-sky.png').astype(np.float32); H,Wd=im.shape[:2]
hsv=cv2.cvtColor(im.astype(np.uint8),cv2.COLOR_BGR2HSV)
r=im[...,2]; thing=((hsv[...,1]<212)&(r>38))
# foreground: character and rock, by GrabCut from a rough outline
poly=np.array([[0,1075],[120,1095],[300,1125],[285,1040],[345,900],[440,830],[400,760],[385,690],[430,610],[540,585],[640,630],[650,720],[645,810],[620,840],[690,890],[735,1030],[700,1060],[745,1160],[860,1165],[900,1230],[895,1290],[960,1290],[1060,1360],[1150,1440],[0,1440]])
g=np.full((H,Wd),cv2.GC_BGD,np.uint8); a=np.zeros((H,Wd),np.uint8); cv2.fillPoly(a,[poly],255)
g[cv2.dilate(a,np.ones((25,25)))>0]=cv2.GC_PR_BGD; g[a>0]=cv2.GC_PR_FGD; g[cv2.erode(a,np.ones((61,61)))>0]=cv2.GC_FGD
s=.5; small=cv2.resize(im.astype(np.uint8),None,fx=s,fy=s,interpolation=cv2.INTER_AREA); gs=cv2.resize(g,None,fx=s,fy=s,interpolation=cv2.INTER_NEAREST)
cv2.grabCut(small,gs,None,np.zeros((1,65)),np.zeros((1,65)),6,cv2.GC_INIT_WITH_MASK)
fg=((gs==1)|(gs==3)).astype(np.uint8); n,l,st,_=cv2.connectedComponentsWithStats(fg); fg=(l==1+np.argmax(st[1:,4])).astype(np.uint8)
inv=1-fg; n,l,st,_=cv2.connectedComponentsWithStats(inv); 
for i in range(1,n):
    if st[i,4]<1500: fg[l==i]=1
fg=cv2.resize(fg.astype(np.float32),(Wd,H),interpolation=cv2.INTER_CUBIC); fg=np.clip(cv2.GaussianBlur(fg,(0,0),1.6),0,1); fga=np.clip((fg-.45)/.4,0,1)
# clean sky: smooth colour from the untouched sky, brush texture borrowed from it
bad=cv2.dilate(thing.astype(np.uint8),np.ones((13,13)))|(cv2.dilate((fg>.05).astype(np.uint8),np.ones((15,15))))
ok=(1-bad).astype(np.float32)
def blur(sig): 
    f=.125; o=cv2.resize(ok,None,fx=f,fy=f,interpolation=cv2.INTER_AREA); c=cv2.resize(im*ok[...,None],None,fx=f,fy=f,interpolation=cv2.INTER_AREA)
    return cv2.resize(cv2.GaussianBlur(c,(0,0),sig*f),(Wd,H)),cv2.resize(cv2.GaussianBlur(o,(0,0),sig*f),(Wd,H))
low=None
for sig in (40,90,200,500):
    c,o=blur(sig); v=c/np.maximum(o,1e-4)[...,None]
    if low is None: low=v; conf=o
    else:
        k=np.clip(conf/.25,0,1)[...,None]; low=low*k+v*(1-k); conf=np.maximum(conf,o*.999)
low=cv2.GaussianBlur(low,(0,0),12)
tex=im-low; texf=np.zeros_like(tex); have=np.zeros((H,Wd),np.float32)
for dx,dy in [(0,0),(420,0),(-420,0),(640,-40),(-640,40),(900,-300),(-900,-300),(300,-600),(-300,-600),(0,-700),(700,-700),(-700,-800),(1200,-500)]:
    M=np.float32([[1,0,dx],[0,1,dy*-1 if dy<0 else dy]]); t=cv2.warpAffine(tex,M,(Wd,H)); o=cv2.warpAffine(ok,M,(Wd,H)); o=cv2.GaussianBlur(cv2.erode(o,np.ones((21,21))),(0,0),5)
    w=o*(1-have); texf+=np.clip(t,-22,22)*w[...,None]; have+=w
k=cv2.GaussianBlur(cv2.dilate(bad,np.ones((9,9))).astype(np.float32),(0,0),4)[...,None]
sky=im*(1-k)+(low+texf)*k; cv2.imwrite('sky.png',np.clip(sky,0,255).astype(np.uint8))
def cut(name,mask,box=None,pad=14,src=None):
    x0,y0,x1,y1=box; d=np.abs((src if src is not None else im)-sky).sum(2)
    al=np.clip((d-46)/110,0,1)*mask; al=al[y0:y1,x0:x1]; S=sky[y0:y1,x0:x1]; I=im[y0:y1,x0:x1]
    col=np.where(al[...,None]>.02,(I-S*(1-al[...,None]))/np.maximum(al[...,None],.02),I); cv2.imwrite(name,np.dstack([np.clip(col,0,255),al*255]).astype(np.uint8)); print(name,box)
one=np.ones((H,Wd),np.float32)
for n,b in dict(moon=(2050,40,2480,510),bird1=(320,355,395,455),bird2=(610,395,745,500),bird3=(755,395,895,490),bird4=(1855,805,1990,895),page1=(1100,500,1275,645),page2=(925,670,1085,790),page3=(785,665,870,750),page4=(1325,1055,1505,1190)).items(): cut(n+'.png',one,b)
# clouds: everything pale under the birds, minus the character, minus the painted signature
boxes=np.zeros((H,Wd),np.float32); boxes[380:,:330]=1; boxes[560:,:]=1
for b in [(610,395,745,500),(320,355,395,455),(755,395,895,490),(1855,805,1990,895),(1100,500,1275,645),(925,670,1085,790),(785,665,870,750),(1325,1055,1505,1190)]: boxes[b[1]:b[3],b[0]:b[2]]=0
sig=np.zeros((H,Wd),np.uint8); sig[1325:1400,2305:2505]=255
d=np.abs(im-sky).sum(2); al=np.clip((d-40)/110,0,1)*boxes; 
hard=(cv2.dilate((fg>.03).astype(np.uint8),np.ones((9,9)))|(sig>0)).astype(np.uint8)
C=cv2.inpaint(np.clip(im,0,255).astype(np.uint8),hard,5,cv2.INPAINT_TELEA).astype(np.float32); near=cv2.dilate((al>.5).astype(np.uint8),np.ones((3,3)))
d2=np.abs(C-sky).sum(2); al2=np.where(hard>0,np.clip((d2-40)/110,0,1),al)*np.maximum(boxes,0)
al2[1300:1420,2285:2525]=0
col=np.where(al2[...,None]>.02,(C-sky*(1-al2[...,None]))/np.maximum(al2[...,None],.02),C); cv2.imwrite('clouds.png',np.dstack([np.clip(col,0,255),al2*255]).astype(np.uint8))
cv2.imwrite('figure.png',np.dstack([im,fga*255]).astype(np.uint8))
def over(b,f,a): return b*(1-a[...,None])+f*a[...,None]
comp=over(sky,np.clip(col,0,255),al2); comp2=over(comp,im,fga); green=np.full_like(im,0); green[...,1]=170
cv2.imwrite('chk.jpg',cv2.resize(np.vstack([np.hstack([sky,comp]),np.hstack([comp2,over(green,im,fga)])]),None,fx=.4,fy=.4,interpolation=cv2.INTER_AREA))
