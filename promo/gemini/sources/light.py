# mean light, share of nearly white pixels and spread of the light, frame by frame. args: film from to [from to...]
import sys,os,subprocess,numpy as np
f=sys.argv[1]; F=os.environ.get('FFMPEG','ffmpeg')
for a,b in zip(sys.argv[2::2],sys.argv[3::2]):
    a,b=float(a),float(b); n=round((b-a)*60)+1
    r=subprocess.run([F,'-v','error','-ss',f'{a-.004:.4f}','-i',f,'-frames:v',str(n),'-vf','scale=480:270:flags=area','-f','rawvideo','-pix_fmt','rgb24','-'],capture_output=True).stdout
    x=np.frombuffer(r,np.uint8).reshape(-1,270,480,3).astype(float); y=(x@[.2126,.7152,.0722])/255*100; w=(x.min(3)>=235).mean((1,2))*100; m=y.mean((1,2)); s=y.std((1,2))
    print(f'{a} to {b}: light max {m.max():.1f}%, largest step between frames {abs(np.diff(m)).max():.1f}, nearly white pixels max {w.max():.1f}%, least spread {s.min():.1f}')
    for i in range(len(m)): print(f'  {a+i/60:6.3f}  light {m[i]:5.1f}  step {m[i]-m[i-1] if i else 0:+5.1f}  white {w[i]:5.1f}%  spread {s[i]:4.1f}  '+'#'*int(m[i]/2))
