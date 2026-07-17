import { loadConfig } from "../server/config.js";
import { KohaClient } from "../server/koha/KohaClient.js";
import { KohaFileService } from "../server/koha/KohaFileService.js";
import { searchKohaEbooks } from "../server/services/catalogSearchService.js";

const query=process.argv.slice(2).join(" ").trim();
if(query.length<2||query.length>120)throw new Error("Provide a safe catalogue query between 2 and 120 characters.");
const config={...loadConfig(),pdfStorageMode:"koha" as const};
const koha=new KohaClient(config);
const result=await searchKohaEbooks({query,page:1,limit:12,koha,kohaFiles:new KohaFileService(config,koha)});
console.log(JSON.stringify({query:result.query,total:result.total,results:result.results.map(item=>({biblioId:item.kohaBiblioId,title:item.title,author:item.author,isbn:item.isbn,publicationYear:item.publicationYear,publisher:item.publisher,available:item.available}))},null,2));
