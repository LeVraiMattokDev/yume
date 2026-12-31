# Finds the pointer in every frame of the finished film, on its own, by its shape. Then, for every move: how far the path
# bows from the straight line, and the speed over time. usage: FFMPEG=.. cursor.py film.mp4 takes.json out.json [sheet.png]
import sys,os,json,subprocess,cv2,numpy as np
film,takes,out=sys.argv[1:4]; T=json.load(open(takes)); F=os.environ.get('FFMPEG','ffmpeg'); SS=4
def glyph(scale):   # the same outline as in stage.tsx, drawn big and reduced
    n=int(46*scale*SS); p=np.array([[5,4],[5,29.2],[11.3,23.3],[15.6,33.3],[20.6,31.2],[16.3,21.3],[25,21.3]],np.float32)*(36/34)*scale*SS+3*SS; g=np.zeros((n,int(38*scale*SS)),np.float32); m=g.copy()
    pts=[np.int32(p.round())]; cv2.polylines(g,pts,True,255,int(2.2*36/34*scale*SS)); cv2.polylines(m,pts,True,1,int(2.2*36/34*scale*SS)); inner=np.zeros_like(g); cv2.fillPoly(inner,pts,1); g[(inner>0)&(m==0)]=30; m=np.maximum(m,inner)
    size=(g.shape[1]//SS,g.shape[0]//SS); return cv2.resize(g,size,interpolation=cv2.INTER_AREA),(cv2.resize(m,size,interpolation=cv2.INTER_AREA)>.6).astype(np.float32),p[0]/SS
# apparent size of the pointer: the camera pushes in a little during a shot
G=[(s,)+glyph(s) for s in (.96,.99,1.02,1.05)]
moves=[(n,e) for n,k in T.items() for e in k['events'] if e['type']=='move']; res=[]; pics=[]
for n,e in moves:
    a,b=e['t']-.05,e['t']+e['dur']+.05; f0=int(np.ceil(a*60)); c=int((b-a)*60)
    raw=subprocess.run([F,'-v','error','-ss',f'{(f0-.5)/60:.5f}','-i',film,'-frames:v',str(c),'-f','rawvideo','-pix_fmt','gray','-'],capture_output=True).stdout; fr=np.frombuffer(raw,np.uint8).reshape(-1,1080,1920); P=[]; prev=None
    for i,g in enumerate(fr):
        best=None; x0=y0=0; r=g
        if prev is not None: x0,y0=max(0,int(prev[0])-110),max(0,int(prev[1])-110); r=g[y0:y0+240,x0:x0+230]
        for s,t,m,tip in G:
            q=cv2.matchTemplate(r.astype(np.float32),t,cv2.TM_CCOEFF_NORMED,mask=m); q[~np.isfinite(q)]=-1; _,v,_,l=cv2.minMaxLoc(q)
            if best is None or v>best[0]:
                sub=[0,0]
                for ax in (0,1):
                    j=l[ax]; L=q.shape[1-ax]
                    if 0<j<L-1: u=[q[l[1],j+d] if ax==0 else q[j+d,l[0]] for d in(-1,0,1)]; dd=u[0]-2*u[1]+u[2]; sub[ax]=.5*(u[0]-u[2])/dd if dd else 0
                best=(v,x0+l[0]+tip[0]+sub[0],y0+l[1]+tip[1]+sub[1],s)
        if best[0]>.62: prev=best[1:3]
        P.append([(f0+i)/60,*map(float,best[1:3]),float(best[0])])
    P=np.array(P); ok=P[:,3]>.62; Q=P[ok]; A,B=Q[0,1:3],Q[-1,1:3]; d=B-A; L=np.hypot(*d); off=((Q[:,1]-A[0])*d[1]-(Q[:,2]-A[1])*d[0])/L; v=np.hypot(np.diff(Q[:,1]),np.diff(Q[:,2]))/np.diff(Q[:,0]); v3=np.convolve(v,[1/3]*3,'same'); k=int(np.argmax(v3)); n3=max(2,len(v)//6)
    r=dict(shot=n,t=round(e['t'],2),dur=e['dur'],frames=int(len(P)),found=int(ok.sum()),length=round(float(L)),bow=round(float(np.abs(off).max())),bow_share=round(float(np.abs(off).max()/L),3),v_start=round(float(v[1:1+n3].mean())),v_peak=round(float(v3.max())),v_end=round(float(v[-n3-1:-1].mean())),peak_at=round(float((Q[k,0]-e['t'])/e['dur']),2)); res.append(r); print(json.dumps(r))
    im=cv2.cvtColor(fr[len(fr)//2],cv2.COLOR_GRAY2BGR); im=(im*.55).astype(np.uint8); cv2.line(im,tuple(int(z) for z in A),tuple(int(z) for z in B),(90,90,255),2,cv2.LINE_AA)
    for z in Q: cv2.circle(im,(int(z[1]),int(z[2])),4,(80,230,255),-1,cv2.LINE_AA)
    cv2.putText(im,f"{n} {e['t']:.2f}s bow {r['bow']}px",(40,70),0,1.6,(255,255,255),3,cv2.LINE_AA); pics.append(cv2.resize(im,(640,360),interpolation=cv2.INTER_AREA)); r['path']=[[round(float(z),3) for z in q] for q in Q]
json.dump(res,open(out,'w'))
if len(sys.argv)>4:
    while len(pics)%3: pics.append(np.zeros_like(pics[0]))
    cv2.imwrite(sys.argv[4],np.vstack([np.hstack(pics[i:i+3]) for i in range(0,len(pics),3)]))
