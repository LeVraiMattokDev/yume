import sys,os,json; sys.path.insert(0,os.environ['OCR'])
import cv2,numpy as np
from rapidocr_onnxruntime import RapidOCR
o=RapidOCR(intra_op_num_threads=2)
def read(im):
    r,_=o(im); return [(t,float(s),[int(b[0][0]),int(b[0][1])]) for b,t,s in (r or [])]
if sys.argv[1]=='control':
    from PIL import Image,ImageDraw,ImageFont
    im=Image.new('RGB',(900,320),'white'); d=ImageDraw.Draw(im); f=ImageFont.truetype(sys.argv[2],22)
    for i,t in enumerate(['Try the page \u2014 then ship it','Pages 10\u201320 were read','A well-known short hyphen','Dream (demo)']): d.text((20,20+i*70),t,fill='black',font=f)
    print(read(np.array(im)))
else:
    out={}
    for p in sys.argv[2:]: out[os.path.basename(p)]=read(cv2.resize(cv2.imread(p),None,fx=1.4,fy=1.4,interpolation=cv2.INTER_CUBIC))
    json.dump(out,open(sys.argv[1],'w'),ensure_ascii=False)
