import subprocess,os
from PIL import Image,ImageDraw,ImageFont
F='/tmp/jpx/japanize-matplotlib-1.1.3/japanize_matplotlib/fonts/ipaexg.ttf'
ids=['boy']+[f'p{i}' for i in range(6)];names=['元の男の子','ミオ','ソウ','ヒナ','ユキ','コタ','アン']
def shoot(z):
    subprocess.run(['python3','lineup.py'],check=True,env={**os.environ,'SIZE':str(z)})
    return {(i,t):Image.open(f'/tmp/soft/{i}_{t}.png').convert('RGBA').copy() for i in ids for t in(0,-40,180)}
f=lambda s:ImageFont.truetype(F,s);O='/mnt/project-files/human-v1/'
I=shoot(420);Z=420
P=Image.new('RGB',(7*Z+40,3*Z-120+130),'#f6f3ef');d=ImageDraw.Draw(P)
d.rounded_rectangle((26,20,20+Z-6,P.height-20),24,fill='#ffffff')
for x,(i,n) in enumerate(zip(ids,names)):
    d.text((20+x*Z+Z/2,60),n,'#4b4340',f(34),anchor='mm')
    for y,t in enumerate((0,-40,180)):
        q=I[i,t].crop((0,30,Z,Z-20));P.paste(q,(20+x*Z,90+y*380),q)
P.save(O+'soft-lineup.png')
I=shoot(160);P=Image.new('RGB',(7*160+20,2*(2*160+20)),'#ffffff');d=ImageDraw.Draw(P);d.rectangle((0,340,2000,2000),fill='#808080')
for x,i in enumerate(ids):
    for b in(0,1):
        for y,t in enumerate((0,-40)):
            q=I[i,t];P.paste(q,(10+x*160,10+b*340+y*160),q)
P.save(O+'soft-160px.png')
