import {StyleTextToSpeech2Model,AutoTokenizer} from "@huggingface/transformers";import {KokoroTTS} from "kokoro-js";import fs from "fs";
import {phon,voiceFor,jobs} from "./words.mjs";
const [,,shard,of,limit]=process.argv.map(Number);const id="onnx-community/Kokoro-82M-v1.0-ONNX";
const model=await StyleTextToSpeech2Model.from_pretrained(id,{dtype:"fp32",device:"cpu",session_options:{intraOpNumThreads:2}});
const tok=await AutoTokenizer.from_pretrained(id);const t=new KokoroTTS(model,tok);fs.mkdirSync("raw",{recursive:true});
let i=-1;for(const j of jobs().slice(0,limit||undefined)){i++;if(i%of!==shard)continue;const f=`raw/${j.name}.wav`;if(fs.existsSync(f))continue;
 const p=phon[j.k](j.h,j.m);const {input_ids}=tok(p,{truncation:true});if(input_ids.dims.at(-1)!==[...p].length+2)throw new Error("unknown phoneme in "+p);
 const a=await t.generate_from_ids(input_ids,{voice:voiceFor(j.m),speed:0.95});await a.save(f+".tmp.wav");fs.renameSync(f+".tmp.wav",f);}
console.log("shard",shard,"done");
