import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import crypto from "crypto";
import type { AppConfig } from "../config.js";
import { StorageError } from "./storageErrors.js";
export class PdfStorageService{
 readonly root:string;readonly temp:string;
 constructor(config:AppConfig){this.root=path.resolve(config.pdfStorageRoot??"./storage/ebooks");this.temp=path.resolve(config.pdfTempRoot??"./storage/temp");const cwd=path.resolve(process.cwd());for(const bad of ["src","public","dist"]){const target=path.join(cwd,bad);if(this.root===target||this.root.startsWith(target+path.sep))throw new Error(`Unsafe PDF storage configuration: storage cannot be inside ${bad}.`);}if(this.root===this.temp)throw new Error("PDF storage and temp roots must differ.");}
 async initialize(){await fsp.mkdir(this.root,{recursive:true});await fsp.mkdir(this.temp,{recursive:true});}
 absolute(key:string){if(!key||key.includes("\0")||key.includes("..")||path.isAbsolute(key)||/^[a-z]:/i.test(key)||key.includes("\\"))throw new StorageError("PDF_STORAGE_FAILURE",500,"Invalid protected storage reference.");const full=path.resolve(this.root,key);if(!full.startsWith(this.root+path.sep))throw new StorageError("PDF_STORAGE_FAILURE",500,"Invalid protected storage reference.");return full;}
 async storePdf(tempPath:string){const key=`${crypto.randomUUID()}.pdf`;const destination=this.absolute(key);await fsp.rename(tempPath,destination);return key;}
 async cleanup(file?:string){if(file)await fsp.rm(file,{force:true}).catch(()=>{});}
 async delete(key?:string|null){if(key)await fsp.rm(this.absolute(key),{force:true});}
 async exists(key?:string|null){if(!key)return false;try{await fsp.access(this.absolute(key),fs.constants.R_OK);return true;}catch{return false;}}
 async metadata(key:string){return fsp.stat(this.absolute(key));}
 stream(key:string,options?:{start?:number;end?:number}){return fs.createReadStream(this.absolute(key),options);}
 async health(){await this.initialize();const probe=path.join(this.temp,`.health-${crypto.randomUUID()}`);try{await fsp.writeFile(probe,"ok");await fsp.readFile(probe);return true;}finally{await fsp.rm(probe,{force:true});}}
}
