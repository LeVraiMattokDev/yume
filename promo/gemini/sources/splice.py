# Puts a re-rendered part into a finished film without touching the rest: packets are copied, nothing is encoded again.
# args: film.mp4 part.mp4 sound.aac out.mp4 first_frame end_frame sound_from sound_to
# The part has to start and end on key frames of the film, and the sound is the whole new mix, encoded the same way.
import sys,av,hashlib
film,part,sound,out,f0,f1,s0,s1=sys.argv[1:9]; f0,f1=int(f0),int(f1); s0,s1=float(s0),float(s1); FPS=60
A,B,S=av.open(film),av.open(part),av.open(sound); va,vb=A.streams.video[0],B.streams.video[0]
assert bytes(va.codec_context.extradata)==bytes(vb.codec_context.extradata),'the part was encoded with other settings'
O=av.open(out,'w',options={'movflags':'+faststart'}); vo=O.add_stream_from_template(va); ao=O.add_stream_from_template(A.streams.audio[0]); vo.time_base=va.time_base
n=lambda p,s:round(float(p.pts*s.time_base)*FPS)
V=[p for p in A.demux(va) if p.size]; M=[p for p in B.demux(vb) if p.size]
i0=next(i for i,p in enumerate(V) if p.is_keyframe and n(p,va)==f0); i1=next(i for i,p in enumerate(V) if p.is_keyframe and n(p,va)==f1)
assert all(n(p,va)<f0 for p in V[:i0]) and all(f0<=n(p,va)<f1 for p in V[i0:i1]) and all(n(p,va)>=f1 for p in V[i1:]) and len(M)==f1-f0,'not a clean cut'
shift=V[i0].pts-round(M[0].pts*vb.time_base/va.time_base); K=float(vb.time_base/va.time_base)
C=av.open(film); a=[p for p in C.demux(C.streams.audio[0]) if p.size]; s=[p for p in S.demux(S.streams.audio[0]) if p.size]
raw=lambda p:bytes(p)[7:] if bytes(p)[:1]==b'\xff' and bytes(p)[1]>>4==15 else bytes(p)   # without the header of a bare .aac file
h=lambda p:hashlib.md5(raw(p)).digest(); tb=A.streams.audio[0].time_base; q=[i for i,p in enumerate(a) if s0<=float(p.pts*tb)<s1]
# where both sounds are the same, their packets have to match, otherwise the two are not aligned
assert len(a)==len(s),(len(a),len(s)); far=[i for i in range(len(a)) if i not in range(q[0],q[-1]+1) and h(a[i])!=h(s[i])]; print('sound packets',len(a),'different outside the window',len(far),far[:5]); assert not far
new=[raw(p) for p in s]; pk=[]
for p in V[:i0]+V[i1:]: pk.append((float(p.dts*va.time_base),vo,p,p.pts,p.dts))
for p in M: pk.append((float((round(p.dts*K)+shift)*va.time_base),vo,p,round(p.pts*K)+shift,round(p.dts*K)+shift))
def swap(p,i):
    if i<q[0] or i>q[-1]: return p
    r=av.Packet(new[i]); r.pts,r.dts,r.duration,r.time_base=p.pts,p.dts,p.duration,p.time_base; r.is_keyframe=True; return r
for i,p in enumerate(a): pk.append((float(p.dts*tb),ao,swap(p,i),p.pts,p.dts))
print('changed sound packets',sum(h(x)!=h(y) for x,y in zip(a,s)),'new pictures',len(M),'kept pictures',len(V)-(i1-i0))
for _,st,p,pts,dts in sorted(pk,key=lambda z:z[0]): p.pts,p.dts=pts,dts; p.stream=st; O.mux(p)
O.close()
