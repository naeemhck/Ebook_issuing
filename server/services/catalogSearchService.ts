import type { KohaClient } from "../koha/KohaClient.js";
import { KohaError } from "../koha/kohaErrors.js";
import type { KohaFileService } from "../koha/KohaFileService.js";

export type CatalogSearchResult={
  kohaBiblioId:number;
  title:string;
  author:string|null;
  isbn:string|null;
  publicationYear:string|null;
  publisher:string|null;
  available:true;
  activeIssue:null;
};

export async function searchKohaEbooks(input:{query:string;page:number;limit:number;koha:KohaClient;kohaFiles:KohaFileService;concurrency?:number}){
  const candidatePage=await input.koha.searchBiblios(input.query,input.page,input.limit);
  const results:CatalogSearchResult[]=[];const systemic:KohaError[]=[];let next=0;
  const worker=async()=>{for(;;){const index=next++;if(index>=candidatePage.records.length)return;const record=candidatePage.records[index];try{const metadata=await input.kohaFiles.getMetadata(record.biblio_id);results.push({kohaBiblioId:metadata.biblioId,title:metadata.title,author:record.author,isbn:record.isbn,publicationYear:record.publication_year==null?null:String(record.publication_year),publisher:record.publisher,available:true,activeIssue:null});}catch(error){if(error instanceof KohaError&&!['KOHA_ENDPOINT_NOT_FOUND','KOHA_MAPPING_UNAVAILABLE','KOHA_METADATA_INVALID','KOHA_CONTENT_INVALID'].includes(error.code))systemic.push(error);}}};
  await Promise.all(Array.from({length:Math.min(input.concurrency??4,candidatePage.records.length)},()=>worker()));
  results.sort((a,b)=>candidatePage.records.findIndex(record=>record.biblio_id===a.kohaBiblioId)-candidatePage.records.findIndex(record=>record.biblio_id===b.kohaBiblioId));
  if(!results.length&&systemic.length)throw systemic[0];
  return {query:input.query,page:input.page,limit:input.limit,total:results.length,results};
}
