import fs from "fs";
// Phonemes in the notation Kokoro's American voices were trained on (misaki): I = "eye", A = "ay", O = "oh", T = flapped t.
const N=["twelve","one","two","three","four","five","six","seven","eight","nine","ten","eleven"];
const NP=["twˈɛlv","wˈʌn","tˈu","θɹˈi","fˈɔɹ","fˈIv","sˈɪks","sˈɛvən","ˈAt","nˈIn","tˈɛn","əlˈɛvən"];
const TW=["","","twenty","thirty","forty","fifty"],TP=["","","twˈɛnti","θˈɜɹTi","fˈɔɹTi","fˈɪfti"];
export const text=(h,m)=>`${N[h%12]}${m?" "+TW[Math.floor(m/10)]+(m%10?" "+N[m%10]:""):""} ${h<12?"A M":"P M"}`;
const ph=(h,m)=>`${NP[h%12]}${m?" "+TP[Math.floor(m/10)]+(m%10?(m%10===6||m%10===7?"":" ")+NP[m%10]:""):""} ${h<12?"ˌAˈɛm":"pˌiˈɛm"}`;
export const phon={b:(h,m)=>`kˈʌmɪŋ tə ju lˈIv fɹʌm bɹəzˈɪl, ɪt ɪz ${ph(h,m)} bɹəzˈɪliə tˈIm,`,e:(h,m)=>`ɔɹ ${ph(h,m)} ˈistəɹn, fɔɹ ˌWəɹ lˈɪsᵊnəɹz ɪn ðə stˈAts.`};
export const voiceFor=m=>m<30?"af_heart":"am_michael";
// Every clip the station can need: the top of the hour, and any minute from :30 to :59. Usual times first.
export function jobs(){const o=[];const add=(k,h,m)=>{const name=`${k}-${String(h).padStart(2,"0")}${String(m).padStart(2,"0")}`;if(!o.some(x=>x.name===name))o.push({k,h,m,name})};for(const [k,h,m] of JSON.parse(fs.readFileSync("priority.json","utf8")))add(k,h,m);for(const m of [0,30,45,38,44,37,39,46,43,40,47,41,42,36,35,48,49,50,34,33,32,31,51,52,53,54,55,56,57,58,59])for(let h=0;h<24;h++)for(const k of ["b","e"])add(k,h,m);return o}
