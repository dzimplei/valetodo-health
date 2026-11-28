import { spawn } from "node:child_process";
import type { ReceiptFile } from "./claim-agent";

export const maximumBytes=10*1024*1024;
export function mimeOf(buffer:ArrayBuffer) {
  const bytes=new Uint8Array(buffer);
  const tag=(start:number,end:number)=>String.fromCharCode(...bytes.slice(start,end));
  if (tag(0,5)==="%PDF-") return "application/pdf";
  if ([137,80,78,71,13,10,26,10].every((part,i)=>bytes[i]===part)) return "image/png";
  if (bytes[0]===255 && bytes[1]===216 && bytes[2]===255) return "image/jpeg";
  if (tag(0,4)==="RIFF" && tag(8,12)==="WEBP") return "image/webp";
  if (tag(4,8)==="ftyp" && ["heic","heix","hevc","hevx","mif1","msf1"].includes(tag(8,12))) return "image/heic";
  return null;
}

export async function uploadedScreenshot(input:FormDataEntryValue|null):Promise<ReceiptFile|null> {
  if (!(input instanceof File) || input.size===0) return null;
  if (input.size>maximumBytes) throw new Error("Choose a screenshot under 10 MB.");
  const bytes=await input.arrayBuffer();
  const mime=mimeOf(bytes);
  const extension=mime==="image/png"?"png":mime==="image/jpeg"?"jpg":mime==="image/webp"?"webp":null;
  if (!mime || !extension) throw new Error("Choose a PNG, JPEG or WebP screenshot.");
  return {name:`receipt.${extension}`,mime,data:Buffer.from(bytes).toString("base64")};
}

export async function receiptForRevenue(file:ReceiptFile):Promise<ReceiptFile> {
  const limit=2_000_000;
  const input=Buffer.from(file.data,"base64");
  if (input.length<=limit && ["application/pdf","image/png","image/jpeg"].includes(file.mime)) return file;
  const format:Record<string,string>={"image/png":"png","image/jpeg":"jpeg","image/webp":"webp"};
  if (!format[file.mime]) throw new Error("Revenue accepts a PNG, JPEG or PDF under 2 MB.");
  const bytes=await new Promise<Buffer>((resolve,reject)=>{
    const child=spawn("/usr/bin/convert",["-limit","memory","96MiB","-limit","map","96MiB","-limit","disk","0","-limit","area","24MP",
      format[file.mime]+":-[0]","-auto-orient","-resize","2300x2300>","-background","white","-alpha","remove","-strip","-quality","82","jpeg:-"],
      {stdio:["pipe","pipe","ignore"],signal:AbortSignal.timeout(7000)});
    const chunks:Buffer[]=[];
    let size=0;
    child.stdin.on("error",reject);
    child.on("error",reject);
    child.stdout.on("data",(chunk:Buffer)=>{
      size+=chunk.length;
      if (size>limit) { child.kill(); reject(new Error("The receipt is too large for Revenue.")); }
      else chunks.push(chunk);
    });
    child.on("close",code=>code===0 && size>0 ? resolve(Buffer.concat(chunks)) : reject(new Error("The receipt could not be resized for Revenue.")));
    child.stdin.end(input);
  });
  return {name:"receipt.jpg",mime:"image/jpeg",data:bytes.toString("base64")};
}
