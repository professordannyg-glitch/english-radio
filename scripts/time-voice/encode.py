# raw/*.wav -> <repo>/data/time-voice/*.mp3 : trimmed, one loudness, 24 kHz mono CBR 48 kbps, independent frames (144 bytes = 24 ms).
import array,glob,math,os,struct,subprocess,sys,wave
LAME=r'C:\Users\profe\AppData\Local\Programs\Anki\app_packages\anki_audio\lame.exe'; OUT=sys.argv[1]; SR=24000
def rd(f):
    b=open(f,'rb').read(); i=b.find(b'data')+8; a=array.array('f'); a.frombytes(b[i:i+(len(b)-i)//4*4]); return a
def enc(x,out):
    t=out+'.wav'; w=wave.open(t,'wb'); w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes(array.array('h',[round(max(-1,min(1,v))*32767) for v in x]).tobytes()); w.close()
    subprocess.run([LAME,'--quiet','-t','--nores','--cbr','-b','48','--resample','24','-m','m','-q','0',t,out],check=True); os.remove(t)
    d=open(out,'rb').read(); assert len(d)%144==0 and all(d[k:k+3]==d[0:3] and d[k]==0xff for k in range(0,len(d),144)),out
if not os.path.exists(OUT+'/chime.mp3'):
    N=[(783.99,.1),(659.25,.6),(523.25,1.1)]; c=[]
    for i in range(int(2.55*SR)):
        t=i/SR; v=0
        for hz,at in N:
            x=t-at
            if 0<=x<=1.3: v+=min(1,x/.012)*math.exp(-3.6*x)*min(1,(1.3-x)/.2)*(math.sin(2*math.pi*hz*x)+.25*math.sin(4*math.pi*hz*x))
        c.append(v*.16)
    enc(c,OUT+'/chime.mp3'); enc([0]*SR,OUT+'/silence.mp3'); d=open(OUT+'/silence.mp3','rb').read(); open(OUT+'/silence.mp3','wb').write(d[144*10:144*11])
n=0;mx={}
for f in sorted(glob.glob('raw/[be]-????.wav')):
    out=f'{OUT}/{os.path.basename(f)[:-4]}.mp3'
    if os.path.exists(out): continue
    a=rd(f); w=240; env=[max(abs(v) for v in a[i:i+w]) for i in range(0,len(a)-w,w)]
    on=[i for i,v in enumerate(env) if v>.012]; a=a[max(0,on[0]*w-1200):min(len(a),(on[-1]+1)*w+2400)]
    k=1200; r=[math.sqrt(sum(v*v for v in a[i:i+k])/k) for i in range(0,len(a)-k,k)]; s=[v for v in r if v>.01]; rms=math.sqrt(sum(v*v for v in s)/len(s))
    g=min(10**(-20.3/20)/rms,.95/max(abs(v) for v in a)); L=len(a)
    enc([v*g*min(1,i/240,(L-i)/480) for i,v in enumerate(a)],out); n+=1
for f in glob.glob(OUT+'/[be]-*.mp3'):
    k=os.path.basename(f)[0]; mx[k]=max(mx.get(k,0),os.path.getsize(f)/6000)
print('new',n,'longest',mx)
