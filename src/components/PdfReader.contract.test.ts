import{describe,expect,it}from"vitest";
import fs from"node:fs";
import{readerDocumentUrl}from"./readerContract";
describe("PDF reader frontend contract",()=>{
  it("constructs only the portal reader URL",()=>expect(readerDocumentUrl("issue/1")).toBe("/api/reader/issue%2F1/document"));
  it("uses PDF.js network loading with credentials and a reader token",()=>{const source=fs.readFileSync(new URL("./PdfReader.tsx",import.meta.url),"utf8");expect(source).toContain("pdfjsLib.getDocument");expect(source).toMatch(/withCredentials:\s*true/);expect(source).toContain("Authorization: `Bearer ${token}`");expect(source).toMatch(/}, \[issueId, token\]\);/);expect(source).not.toContain("192.168.133.129");expect(source).not.toContain("new Blob");expect(source).not.toContain("URL.createObjectURL");});
});
