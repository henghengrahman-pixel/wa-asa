import assert from "node:assert/strict";
import { after, test } from "node:test";
import { spawnSync } from "node:child_process";
import { db } from "../lib/db";
import { recordReceipt, recoverInterrupted, sendNext, storeIncoming } from "../worker/queue";
import type { Adapter } from "../worker/adapter";

const base=process.env.TEST_BASE_URL;
const id=process.env.ADMIN_ID;
const password=process.env.ADMIN_PASSWORD;
if(!base||!id||!password||process.env.PANEL_TEST_DATABASE!=="1") throw new Error("Gunakan database lokal uji dan set PANEL_TEST_DATABASE=1, TEST_BASE_URL, ADMIN_ID, ADMIN_PASSWORD.");
after(()=>db.end());
const origin=base;
let cookie="";
function call(path:string,body?:unknown,options?:{anonymous?:boolean;origin?:string;signal?:AbortSignal}) {
  return fetch(origin+"/api/"+path,{method:body===undefined?"GET":"POST",
    headers:{Cookie:options?.anonymous?"":cookie,Origin:options?.origin??origin,"Content-Type":"application/json"},
    body:body===undefined?undefined:JSON.stringify(body),signal:options?.signal});
}
async function request(path:string,body?:unknown) {
  const response=await call(path,body);
  const json=await response.json();
  assert.ok(response.ok, JSON.stringify(json));
  return json;
}
const phone="+6281234567890";
const second="+6281312345678";
const third="+6282112345678";

test("integrasi HTTP, PostgreSQL, SSE, dan antrean",async t=>{
  let templateId="", otherId="", campaignId="";
  await t.test("login, CSRF, cookie, sesi admin saat WA offline dan batas percobaan",async()=>{
    assert.equal((await call("contacts",undefined,{anonymous:true})).status,401);
    assert.equal((await call("login",{id,password},{origin:"https://invalid.example"})).status,403);
    for(let i=0;i<9;i++){
      const r=await call("login",{id:"wrong-user",password:"salah"});
      assert.equal(r.status,i===8?429:401);
    }
    const response=await call("login",{id,password});
    assert.equal(response.status,200,await response.text());
    const value=response.headers.get("set-cookie")??"";
    assert.match(value,/HttpOnly/i);
    assert.match(value,/SameSite=lax/i);
    cookie=value.split(";")[0];
    assert.equal((await request("connection")).state,"offline");
    assert.equal((await fetch(origin+"/dashboard",{headers:{Cookie:cookie}})).status,200);
  });
  await t.test("CSV impor, duplikat, persetujuan, tema per admin dan CRUD template",async()=>{
    const data=await request("import",{csv:"nama,nomor\nRina,081234567890\nRina lagi,6281234567890\nSalah,ABC\nAndi,081312345678\nDewi,082112345678"});
    assert.deepEqual(data,{added:3,duplicates:[3],invalid:[4]});
    for(const [number,name] of [[phone,"Rina"],[second,"Andi"],[third,"Dewi"]]){
      await request("contact",{phone:number,name,edit:true,consent:true,optedOut:false,note:"form uji"});
    }
    await request("theme",{theme:"light"});
    assert.equal((await db.query("SELECT theme FROM admins WHERE id=$1",[id])).rows[0].theme,"light");
    await request("template",{name:"Awal",body:"Halo {{nama}}"});
    await request("template",{name:"Kedua",body:"Hai {{nama}}"});
    const templates=await request("templates");
    templateId=templates[0].id;otherId=templates[1].id;
  });
  await t.test("klik Kirim dua kali bersamaan, snapshot template, kampanye terjadwal",async()=>{
    const data={name:"Kampanye uji",phones:[phone,second,third],templateIds:[templateId,otherId],random:true,requestId:crypto.randomUUID()};
    const preview=await request("preview",data);
    assert.equal(preview.count,3);
    const [first,duplicate]=await Promise.all([request("campaign",data),request("campaign",data)]);
    assert.equal(first.id,duplicate.id);campaignId=first.id;
    const scheduled=await request("campaign",{...data,name:"Jadwal uji",phones:[phone],requestId:crypto.randomUUID(),schedule:"2099-12-08T12:00"});
    assert.equal((await db.query("SELECT scheduled_at FROM campaigns WHERE id=$1",[scheduled.id])).rows[0].scheduled_at.toISOString(),"2099-12-08T05:00:00.000Z");
    await request("template",{id:templateId,name:"Diubah",body:"Isi baru"});
    await request("template-delete",{id:otherId});
    const rows=await request("report?id="+campaignId);
    assert.equal(rows.length,3);
    assert.ok(rows.every((r:{body:string;template_name:string})=>/^(Halo|Hai) (Rina|Andi|Dewi)$/.test(r.body)&&["Awal","Kedua"].includes(r.template_name)));
  });
  await t.test("sesi putus, worker restart setelah percobaan kirim, dan consent dicabut",async()=>{
    const deliveries:string[]=[];
    const fake:Adapter={async start(){},async close(){},async findRecipient(number){return number===third?null:number;},
      async send(recipient){deliveries.push(recipient);await recordReceipt("wa-"+recipient,2);return "wa-"+recipient;}};
    assert.equal(await sendNext(fake,"0",()=>false),false);
    await db.query("UPDATE connection SET state='online',heartbeat=now()");
    await db.query("UPDATE messages SET created_at=created_at-interval '1 second' WHERE campaign_id=$1 AND phone=$2",[campaignId,second]);
    const crashed=spawnSync(process.execPath,["--import","tsx","tests/worker-crash.ts"],{encoding:"utf8",timeout:10000});
    assert.equal(crashed.status,17,crashed.stderr);
    const interrupted=(await db.query("SELECT phone FROM messages WHERE status='sending'")).rows[0].phone;
    await recoverInterrupted();
    assert.equal(interrupted,second);
    const revoked=phone;
    await request("contact",{phone:revoked,name:"Cabut persetujuan",edit:true,consent:false,optedOut:true,note:""});
    while(await sendNext(fake,"0",()=>true)) { /* Drain eligible jobs with the fake adapter. */ }
    const rows=await request("report?id="+campaignId);
    assert.equal(rows.find((r:{phone:string})=>r.phone===interrupted).status,"review");
    assert.equal(rows.find((r:{phone:string})=>r.phone===revoked).status,"failed");
    assert.equal(rows.find((r:{phone:string})=>r.phone===third).status,"invalid");
    assert.deepEqual(deliveries,[]);
    assert.equal((await request("report?id="+campaignId+"&status=review")).length,1);
    const csv=await call("report?id="+campaignId+"&csv=1");
    assert.match(await csv.text(),/Perlu Dicek/);
    assert.equal((await db.query("SELECT count(*)::int AS total FROM messages WHERE status='queued'")).rows[0].total,1);
    await db.query("UPDATE campaigns SET scheduled_at=now()-interval '1 second' WHERE name='Jadwal uji'");
    await sendNext(fake,"0",()=>true);
    assert.equal((await db.query("SELECT m.status FROM messages m JOIN campaigns c ON c.id=m.campaign_id WHERE c.name='Jadwal uji'")).rows[0].status,"failed");
    assert.deepEqual(deliveries,[]);
  });
  await t.test("SSE berubah, pesan masuk dideduplikasi, reconnect, balas dan receipt UI",async()=>{
    const controller=new AbortController();
    async function readSync(reader:ReadableStreamDefaultReader<Uint8Array>) {
      const result=await reader.read();
      return new TextDecoder().decode(result.value);
    }
    try {
      const stream=await call("events",undefined,{signal:controller.signal});
      assert.equal(stream.status,200);
      const reader=stream.body!.getReader();
      assert.match(await readSync(reader),/event: sync/);
      const incoming={id:"inbound-1",phone,body:"Ada stok?",date:new Date()};
      await storeIncoming(incoming);await storeIncoming(incoming);
      assert.match(await readSync(reader),/event: sync/);
      await reader.cancel();
      await storeIncoming({id:"inbound-2",phone,body:"Terima kasih",date:new Date()});
      const resumed=await call("events",undefined,{signal:controller.signal});
      const resumeReader=resumed.body!.getReader();
      assert.match(await readSync(resumeReader),/event: sync/);
      await resumeReader.cancel();
      const list=await request("inbox");
      assert.equal(list.find((r:{phone:string})=>r.phone===phone).unread,2);
      const chat=await request("chat?phone="+encodeURIComponent(phone));
      assert.equal(chat.filter((r:{direction:string})=>r.direction==="in").length,2);
      await request("seen",{phone,ids:chat.filter((r:{direction:string})=>r.direction==="in").map((r:{id:string})=>r.id)});
      assert.equal((await request("inbox")).find((r:{phone:string})=>r.phone===phone).unread,0);
      const reply={phone,body:"Masih tersedia.",requestId:crypto.randomUUID()};
      await Promise.all([request("reply",reply),request("reply",reply)]);
      const fake:Adapter={async start(){},async close(){},async findRecipient(number){return number;},
        async send(){await recordReceipt("reply-wa",2);return "reply-wa";}};
      await sendNext(fake,"0",()=>true);
      await recordReceipt("reply-wa",3);await recordReceipt("reply-wa",2);
      const updated=await request("chat?phone="+encodeURIComponent(phone));
      const replies=updated.filter((m:{body:string})=>m.body===reply.body);
      assert.equal(replies.length,1);assert.equal(replies[0].status,"read");
      assert.equal((await request("inbox")).find((r:{phone:string})=>r.phone===phone).unanswered,false);
      await storeIncoming({id:"optout",phone,body:"STOP",date:new Date()});
      assert.ok((await request("contacts")).find((r:{phone:string})=>r.phone===phone).opted_out_at);
    } finally {controller.abort();}
  });
  await t.test("kontrol perangkat, kredensial pairing terlindungi, dan masa berlaku",async()=>{
    assert.equal((await call("connection",undefined,{anonymous:true})).status,401);
    await request("connection",{mode:"qr"});
    assert.equal((await db.query("SELECT command FROM connection")).rows[0].command,"qr");
    await db.query("UPDATE connection SET heartbeat=now(),qr='fixture-qr',expires_at=now()+interval '1 minute'");
    assert.match((await request("connection")).image,/^data:image\/png;base64,/);
    await db.query("UPDATE connection SET expires_at=now()-interval '1 second'");
    assert.equal((await request("connection")).image,null);
    await request("connection",{mode:"number",phone:"081234567890"});
    const row=(await db.query("SELECT command,command_phone FROM connection")).rows[0];
    assert.deepEqual(row,{command:"number",command_phone:phone});
    await db.query("UPDATE connection SET pair_code='TESTCODE',expires_at=now()+interval '1 minute'");
    assert.equal((await request("connection")).code,"TESTCODE");
    await request("connection",{mode:"disconnect"});
    assert.equal((await request("connection")).code,null);
    assert.equal((await request("connection")).enabled,false);
    await request("connection",{mode:"reconnect"});
    assert.equal((await request("connection")).enabled,true);
  });
  await t.test("persetujuan massal, hapus massal, dan impor ulang kontak yang dihapus",async()=>{
    const a="+6285712345601";
    const b="+6285712345602";
    await request("contact",{phone:a,name:"Uji massal A",edit:false,consent:false,optedOut:false,note:""});
    await request("contact",{phone:b,name:"Uji massal B",edit:false,consent:false,optedOut:true,note:""});
    assert.equal((await call("contact-bulk",{action:"consent",phones:[a],confirmed:false,note:"Form uji"})).status,400);
    assert.equal((await request("contact-bulk",{action:"consent",phones:[a,b],confirmed:true,note:"Form uji"})).updated,1);
    const before=await request("contacts");
    assert.ok(before.find((row:{phone:string})=>row.phone===a).consent_at);
    assert.equal(before.find((row:{phone:string})=>row.phone===b).consent_at,null);
    const draft={name:"Uji hapus",phones:[a],templateIds:[templateId],random:false,requestId:crypto.randomUUID()};
    const created=await request("campaign",draft);
    assert.equal((await request("contact-bulk",{action:"delete",phones:[a,b]})).updated,2);
    assert.equal((await request("report?id="+created.id))[0].status,"failed");
    assert.equal((await request("contacts")).some((row:{phone:string})=>[a,b].includes(row.phone)),false);
    assert.equal((await request("import",{csv:"nama,nomor\nNama baru A,"+a+"\nNama baru B,"+b})).added,2);
    const restored=await request("contacts");
    assert.equal(restored.find((row:{phone:string})=>row.phone===a).name,"Nama baru A");
    assert.equal(restored.find((row:{phone:string})=>row.phone===a).consent_at,null);
    assert.ok(restored.find((row:{phone:string})=>row.phone===b).opted_out_at);
  });
  await t.test("mode paralel mengirim sekali per nomor dan arsip panel terpisah",async()=>{
    const recipients=["+6285712345701","+6285712345702"];
    for(const number of recipients) await request("contact",{
      phone:number,name:"Uji paralel",edit:false,consent:true,optedOut:false,note:"form uji"
    });
    const campaign=await request("campaign",{name:"Uji paralel",phones:[...recipients,recipients[0]],
      templateIds:[templateId],random:false,deliveryMode:"parallel",requestId:crypto.randomUUID()});
    const {rows:[state]}=await db.query("UPDATE connection SET command=NULL,enabled=true,state='online' RETURNING revision");
    let active=0,max=0;
    const sent:string[]=[];
    const fake:Adapter={async start(){},async close(){},async findRecipient(phone){return phone;},
      async send(phone){active++;max=Math.max(max,active);await new Promise(resolve=>setTimeout(resolve,75));active--;sent.push(phone);return "parallel-"+phone;}};
    assert.equal(await sendNext(fake,state.revision,()=>true),true);
    assert.equal(max,2);
    assert.deepEqual(sent.sort(),recipients);
    assert.equal((await request("report?id="+campaign.id)).length,2);
    assert.equal((await call("clear-data",{target:"inbox",confirmed:false})).status,400);
    assert.ok((await request("clear-data",{target:"inbox",confirmed:true})).updated>0);
    assert.equal((await request("chat?phone="+encodeURIComponent(recipients[0]))).length,0);
    assert.equal((await request("report?id="+campaign.id)).length,2);
    assert.ok((await request("clear-data",{target:"reports",confirmed:true})).updated>0);
    assert.equal((await request("report?id="+campaign.id)).length,0);
    assert.equal((await request("report?id="+campaignId+"&status=review")).length,1);
    assert.equal((await request("clear-data",{target:"session",confirmed:true})).queued,true);
    assert.equal((await db.query("SELECT command FROM connection")).rows[0].command,"disconnect");
  });
  await t.test("pembatalan kampanye menjaga pesan terkirim dan menghentikan antrean",async()=>{
    const recipients=["+6285712345701","+6285712345702"];
    const created=await request("campaign",{name:"Uji batal",phones:recipients,
      templateIds:[templateId],random:false,requestId:crypto.randomUUID()});
    const {rows:[state]}=await db.query("UPDATE connection SET command=NULL,enabled=true,state='online' RETURNING revision");
    let sends=0;
    const fake:Adapter={async start(){},async close(){},async findRecipient(phone){return phone;},
      async send(){sends++;return "cancel-test-"+sends;}};
    await sendNext(fake,state.revision,()=>true);
    fake.findRecipient=async phone=>{
      const result=await request("campaign-cancel",{id:created.id});
      assert.equal(result.cancelled,1);
      return phone;
    };
    await sendNext(fake,state.revision,()=>true);
    assert.equal(sends,1);
    const rows=await request("report?id="+created.id);
    assert.deepEqual(rows.map((row:{status:string})=>row.status).sort(),["cancelled","sent"]);
    assert.equal((await request("campaign-cancel",{id:created.id})).cancelled,0);
    assert.equal(await sendNext(fake,state.revision,()=>true),false);
  });
  await t.test("ganti password membatalkan sesi, login ulang, logout",async()=>{
    const next=password+"-baru";
    await request("password",{current:password,next});
    assert.equal((await call("contacts")).status,401);
    const response=await call("login",{id,password:next});
    assert.equal(response.status,200);
    cookie=response.headers.get("set-cookie")!.split(";")[0];
    await request("logout",{});
    assert.equal((await call("contacts")).status,401);
  });
});
