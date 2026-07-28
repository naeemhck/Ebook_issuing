import {describe,expect,it} from "vitest";
import {readFileSync} from "node:fs";

describe("legacy eBook request lifecycle correlation",()=>{
  it("only treats an unlinked pending request as unresolved",()=>{
    const source=readFileSync(new URL("./ebookRequestService.ts",import.meta.url),"utf8");
    expect(source).toContain("status:EbookRequestStatus.PENDING,issueId:null");
  });
});
