import assert from "node:assert/strict";
import {test} from "node:test";
import { finalMessage, jakartaSchedule, normalizePhone, parseContacts } from "../lib/domain";
import { hashPassword, verifyPassword } from "../lib/security";

test("format 08, 62, +62 normal ke satu nomor internasional",()=>{
  for(const value of ["081234567890","62 812 3456 7890","+62-812-3456-7890"]) assert.equal(normalizePhone(value),"+6281234567890");
  for(const value of ["0812","abc +6281234567890","123abc","++6281234567890"]) assert.equal(normalizePhone(value),null);
});
test("CSV dengan BOM, kutipan, baris salah dan kolom kurang",()=>{
  const rows=parseContacts('\uFEFFnama,nomor\r\n"Nama, A",081234567890\r\nB,abc\r\nC');
  assert.deepEqual(rows.map(r=>[r.name,r.phone,r.line,r.correctColumns]),[["Nama, A","+6281234567890",2,true],["B",null,3,true],["C",null,4,false]]);
});
test("pilihan template menyimpan nama dan substitusi literal",()=>{
  const contact={name:"A $&",phone:"+6281234567890"};
  const templates=[{name:"A",body:"Hai {{nama}} {{nomor}}"},{name:"B",body:"Salam {{nama}}"}];
  assert.deepEqual(finalMessage(templates,contact,false),{name:"A",body:"Hai A $& +6281234567890"});
  for(let i=0;i<30;i++)assert.ok(["A","B"].includes(finalMessage(templates,contact,true).name));
});
test("jadwal WIB menolak tanggal yang bergeser",()=>{
  assert.equal(jakartaSchedule("2026-12-08T12:30")?.toISOString(),"2026-12-08T05:30:00.000Z");
  assert.equal(jakartaSchedule("2026-02-30T12:30"),null);
  assert.equal(jakartaSchedule("2026-12-08T24:00"),null);
});
test("scrypt dengan salt unik dan verifikasi password",async()=>{
  const password="uji-password-contoh";
  const hash=await hashPassword(password);
  assert.notEqual(await hashPassword(password),hash);
  assert.equal(await verifyPassword(password,hash),true);
  assert.equal(await verifyPassword("salah",hash),false);
  assert.equal(await verifyPassword(password),false);
});
