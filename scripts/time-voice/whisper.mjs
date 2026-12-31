import {pipeline} from "@huggingface/transformers";import fs from "fs";
const [,,dir,sh=0,of=1]=process.argv;
const asr=await pipeline("automatic-speech-recognition","onnx-community/whisper-base.en",{dtype:"fp32",device:"cpu",session_options:{intraOpNumThreads:of>1?2:8}});
const NUM={twelve:12,one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,thirty:30,forty:40,fifty:50};
const read=f=>{const b=fs.readFileSync(f);const fl=b.readUInt16LE(20)===3;const i=b.indexOf("data")+8;const d=b.subarray(i);const n=Math.floor(d.length/(fl?4:2));const x=new Float32Array(n);for(let q=0;q<n;q++)x[q]=fl?d.readFloatLE(q*4):d.readInt16LE(q*2)/32768;
 const o=new Float32Array(Math.floor(n*2/3)+16000);for(let q=0;q<o.length-16000;q++){const p=q*1.5,j=Math.floor(p),r=p-j;o[8000+q]=(x[j]||0)*(1-r)+(x[j+1]||0)*r}return o};
let ok=0,bad=0;const fsn=fs.readdirSync(dir).filter(f=>/^[be]-\d{4}\.wav$/.test(f)).sort();
for(let i=0;i<fsn.length;i++){if(i%of!=sh)continue;const f=fsn[i];const {text}=await asr(read(`${dir}/${f}`));
 const t=text.toLowerCase().replace(/([ap])\.?\s?m\b\.?/g,"$1m");let h,m;const c=t.match(/(\d{1,2})[:. ]?(\d\d)?\s*,?\s*(am|pm)/);
 if(c){h=+c[1];m=+(c[2]||0)}else{const w=t.replace(/-/g," ").match(/((?:\w+ ){1,3})(am|pm)/);if(w){const p=w[1].trim().split(" ").filter(z=>NUM[z]);h=NUM[p[0]];m=p.slice(1).reduce((a,z)=>a+NUM[z],0)}}
 const ap=(t.match(/\b(am|pm)\b/)||[])[1];const H=+f.slice(2,4),M=+f.slice(4,6);const good=h===(H%12||12)&&m===M&&ap===(H<12?"am":"pm");
 fs.appendFileSync(`${dir}/heard.txt`,`${good?"OK":"BAD"}|${f}|${text.trim()}\n`);if(good)ok++;else{bad++;console.log("BAD",f,text)}}
console.log(dir,"right",ok,"wrong",bad);
