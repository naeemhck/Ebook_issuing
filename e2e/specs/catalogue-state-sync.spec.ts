import {expect,test} from "@playwright/test";
import {disconnectDatabase} from "../../server/db/prisma.js";
import {resetE2eData} from "../seed-data.js";

test.beforeEach(async()=>{await resetE2eData();});
test.afterAll(async()=>{await disconnectDatabase();});

test("revalidates pending, approved, active, and terminal catalogue states",async({page})=>{
  let state:any={state:"AVAILABLE_TO_REQUEST",label:"Request eBook",canRequest:true,canViewMyEbooks:false,dueAt:null,renewalCount:null};
  await page.route("**/api/catalog/search?**",route=>route.fulfill({json:{query:"sync",page:1,limit:12,total:1,results:[{kohaBiblioId:106,title:"Synchronization Book",author:"Test Author",isbn:null,publicationYear:"2026",publisher:null,available:true,activeIssue:null}]}}));
  await page.route("**/api/ebooks/access?**",route=>route.fulfill({json:{ebook:{ebook_id:"10000000-0000-4000-8000-000000000006",koha_biblio_id:"106",title:"Synchronization Book",author:"Test Author",year:2026,isbn:"N/A",pages:1,file_ref:"protected",file_type:"PDF",fileAvailable:true,download_allowed:false,access_policy:{issue_duration_days:7,allowed_departments:["All"]}}}}));
  await page.route("**/api/issues/check-active?**",route=>route.fulfill({json:{hasActive:state.state==="LOAN_ACTIVE",ebookRegistered:true,catalogueState:state,...(state.state==="LOAN_ACTIVE"?{issue:{issue_id:"20000000-0000-4000-8000-000000000006",koha_patron_id:"1",patron_name:"Patron",ebook_id:"10000000-0000-4000-8000-000000000006",ebook_title:"Synchronization Book",ebook_author:"Test Author",issued_at:"2026-07-01T00:00:00.000Z",expires_at:"2026-08-01T00:00:00.000Z",status:"ACTIVE"}}:{})}}));
  await page.route("**/api/ebook-requests",route=>{
    if(route.request().method()!=="POST")return route.continue();
    state={...state,state:"REQUEST_PENDING",label:"Waiting for librarian approval",canRequest:false};
    return route.fulfill({status:201,json:{success:true,state:"pending",message:"Request submitted.",request:null}});
  });
  await page.goto("/catalogue");await page.getByLabel("Username or card number").fill("student123");await page.getByLabel("Password").fill("password");await page.getByRole("button",{name:"Sign in",exact:true}).click();
  await expect(page.getByText("Welcome, Farhan Naeem",{exact:true})).toBeVisible();
  await page.getByRole("button",{name:"eBook Catalogue",exact:true}).click();
  await page.getByPlaceholder("Search title, author or ISBN...").fill("sync");await page.getByText("Synchronization Book",{exact:true}).first().click();
  await expect(page.getByRole("button",{name:"Request eBook"})).toBeEnabled();
  await page.getByRole("button",{name:"Request eBook"}).click();await expect(page.getByRole("heading",{name:"Pending Librarian Approval"})).toBeVisible();await expect(page.getByRole("button",{name:"Check Status"})).toBeVisible();await expect(page.getByRole("button",{name:"Pending Librarian Approval"})).toHaveCount(0);
  state={...state,state:"REQUEST_APPROVED_AWAITING_ISSUE",label:"Approved — awaiting issuance",canRequest:false};await page.getByRole("button",{name:"Check Status"}).click();await expect(page.getByRole("heading",{name:"Approved — awaiting issuance"})).toBeVisible();await expect(page.getByRole("button",{name:"Check Status"})).toHaveCount(0);
  state={...state,state:"LOAN_ACTIVE",label:"View in My eBooks",canViewMyEbooks:true,dueAt:"2026-08-01T00:00:00.000Z"};await page.evaluate(()=>window.dispatchEvent(new Event("focus")));await expect(page.getByText("Active eBook loan")).toBeVisible();await expect(page.getByRole("button",{name:"View in My eBooks"})).toBeVisible();
  for(const terminal of ["RETURNED","REVOKED","EXPIRED"]){state={state:"AVAILABLE_TO_REQUEST",label:"Request eBook",canRequest:true,canViewMyEbooks:false,dueAt:null,renewalCount:null};await page.evaluate(()=>window.dispatchEvent(new Event("focus")));await expect(page.getByRole("button",{name:"Request eBook"}),terminal).toBeEnabled();await expect(page.getByText("Pending Librarian Approval")).toHaveCount(0);await expect(page.getByText("Your request is awaiting a librarian decision.")).toHaveCount(0);await expect(page.getByRole("button",{name:"Check Status"})).toHaveCount(0);}
});
