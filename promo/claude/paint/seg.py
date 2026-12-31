import os,cv2,numpy as np
A=os.environ['WORK']+'/assets/promo-assets/painted/'
im=cv2.imread(A+'hero-character-cobalt-sky.png'); print(im.shape)
hsv=cv2.cvtColor(im,cv2.COLOR_BGR2HSV)
# how far from the smooth sky colour of each row
b,g,r=[im[...,i].astype(int) for i in range(3)]
sat=hsv[...,1]; print('sky sat', np.percentile(sat[300:500,1400:1900],[1,50,99]), 'r', np.percentile(r[300:500,1400:1900],[1,50,99]), 'b',np.percentile(b[300:500,1400:1900],[1,50,99]))
m=((sat<205)&(r>45)).astype(np.uint8)*255
cv2.imwrite('m.png',cv2.resize(m,None,fx=.5,fy=.5))
for f in ['day','dusk','sunset','sunrise','mist']:
    print(f, cv2.imread(A+f'skies/{f}.jpg').shape)
s=np.vstack([np.hstack([cv2.resize(cv2.imread(A+f'skies/{f}.jpg'),(640,360)) for f in p]) for p in (['day','dusk'],['sunset','sunrise'])]); cv2.imwrite('skies.jpg',np.vstack([s,cv2.cvtColor(cv2.resize(m,(1280,720)),cv2.COLOR_GRAY2BGR)]))
