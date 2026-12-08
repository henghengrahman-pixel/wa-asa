"use client";

import Link from "next/link";
import Image from "next/image";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { ArrowLeft, BarChart3, Calendar, Check, CheckCheck, CircleAlert, Download, Eye, EyeOff, FileText, Home, Lock, LogOut, Megaphone, Menu, MessageCircle, Moon, Phone, Plus, Send, Settings, Upload, User, Users, X } from "lucide-react";
import { api, timestamp, useAction, useData } from "./client";
import { labels } from "../lib/labels";

const menu = [
  ["dashboard","Dashboard",Home],["kampanye","Kampanye",Megaphone],["inbox","Inbox",MessageCircle],
  ["laporan","Laporan",BarChart3],["kontak","Kontak",Users],["template","Template Pesan",FileText],["pengaturan","Pengaturan",Settings]
] as const;
type Status=keyof typeof labels;
type Contact={phone:string;name:string;consent_at:string|null;opted_out_at:string|null;consent_note:string};
type Template={id:string;name:string;body:string};
type Connection={state:string;image:string|null;code:string|null;detail:string|null;enabled:boolean};
type Summary={id:string;name:string;scheduled_at:string;total:number;sent:number;invalid:number;failed:number;pending:number;review:number;cancelled:number;cancelled_at:string|null};
type ReportRow={phone:string;recipient_name:string;template_name:string;body:string;status:Status;error:string|null;wa_id:string|null;sent_at:string|null};
const initialConnection:Connection={state:"offline",image:null,code:null,detail:null,enabled:true};

function Brand() { return <div className="brand"><span className="brand-icon"><Phone size={21}/></span><span>Panel <em>WhatsApp</em></span></div>; }
function Feedback({error,notice}:{error?:string;notice?:string}) {
  return <>{error&&<p role="alert" className="feedback error">{error}</p>}{notice&&<p role="status" className="feedback success">{notice}</p>}</>;
}
function Card({children,className=""}:{children:ReactNode;className?:string}) {return <section className={"card "+className}>{children}</section>;}
function State({state}:{state:string}) {
  const names:Record<string,string>={online:"Terhubung",waiting:"Menunggu Pairing",relink:"Perlu Sambung Ulang",offline:"Terputus"};
  return <span className={"badge "+state}><i/>{names[state]??names.offline}</span>;
}
function Empty({children}:{children:ReactNode}) {return <div className="empty">{children}</div>;}
function StatusBadge({status}:{status:Status}) {return <span className={"badge "+status}>{labels[status]}</span>;}
function Title({children,icon}:{children:ReactNode;icon?:ReactNode}) {return <h1 className="title">{icon&&<span className="tile">{icon}</span>}{children}</h1>;}
function Dialog({title,close,children}:{title:string;close:()=>void;children:ReactNode}) {
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{ref.current?.showModal();},[]);
  return <dialog ref={ref} onCancel={event=>{event.preventDefault();close();}}><div className="card dialog"><div className="spread"><h2>{title}</h2><button className="icon ghost" onClick={close} aria-label="Tutup"><X size={20}/></button></div>{children}</div></dialog>;
}

const subscribeHydration = () => () => {};

export function Login() {
  const hydrated=useSyncExternalStore(subscribeHydration,()=>true,()=>false);
  const [show,setShow]=useState(false);
  const action=useAction();
  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    void action.run(async()=>{await api("login",Object.fromEntries(form));window.location.assign(new URL("/dashboard",location.origin));});
  }
  return <main className="login"><section className="login-card"><Brand/><h1>Masuk ke Dashboard</h1>
    <form method="post" onSubmit={submit} className="form"><label>ID Admin<span className="input-icon"><User size={19}/><input name="id" autoComplete="username" required placeholder="admin" maxLength={64}/></span></label>
    <label>Password<span className="input-icon"><Lock size={19}/><input name="password" type={show?"text":"password"} autoComplete="current-password" required maxLength={128}/><button type="button" className="ghost icon" aria-label={show?"Sembunyikan password":"Tampilkan password"} onClick={()=>setShow(!show)}>{show?<EyeOff size={20}/>:<Eye size={20}/>}</button></span></label>
    <Feedback error={action.error}/><button className="primary login-submit" disabled={!hydrated||action.busy}>{action.busy?"Memeriksa…":"Masuk"}</button></form>
  </section></main>;
}

export function Panel({section,admin,initialTheme,initialPhone,initialReport,contactMode}:{section:string;admin:string;initialTheme:string;initialPhone?:string;initialReport?:string;contactMode?:string}) {
  const [theme,setTheme]=useState(initialTheme);
  const [drawer,setDrawer]=useState(false);
  const action=useAction();
  const connection=useData("connection",initialConnection,false,3000);
  function toggleTheme() {
    const next=theme==="dark"?"light":"dark";
    void action.run(async()=>{await api("theme",{theme:next});setTheme(next);});
  }
  function signOut() {void action.run(async()=>{await api("logout",{});window.location.assign(new URL("/login",location.origin));});}
  return <div className="shell" data-theme={theme}>
    <header className="mobile-head"><button className="icon ghost" onClick={()=>setDrawer(!drawer)} aria-label="Menu" aria-expanded={drawer}><Menu/></button><Brand/><State state={connection.data.state}/></header>
    {drawer&&<button className="backdrop" aria-label="Tutup menu" onClick={()=>setDrawer(false)}/>}
    <aside className={"sidebar "+(drawer?"open":"")}><Link href="/dashboard" className="brand-link"><Brand/></Link>
      <nav aria-label="Menu utama">{menu.map(([slug,name,Icon])=><Link key={slug} href={"/"+slug} aria-current={section===slug?"page":undefined} className={section===slug?"active":""}><Icon size={21}/>{name}</Link>)}</nav>
      <div className="side-footer"><button role="switch" aria-checked={theme==="dark"} className="ghost theme" onClick={toggleTheme} disabled={action.busy}><Moon size={20}/>Mode Gelap<span className={"switch "+(theme==="dark"?"on":"")}/></button>
      <button className="ghost theme" onClick={signOut} disabled={action.busy}><LogOut size={19}/>Keluar</button><Feedback error={action.error}/></div>
    </aside>
    <main className={section==="inbox"?"main inbox-main":"main content"}>
      {section==="dashboard"&&<Dashboard connection={connection}/>}
      {section==="kampanye"&&<Campaign connection={connection}/>}
      {section==="inbox"&&<Inbox initialPhone={initialPhone} state={connection.data.state}/>}
      {section==="laporan"&&<Reports connection={connection} initialId={initialReport}/>}
      {section==="kontak"&&<Contacts mode={contactMode}/>}
      {section==="template"&&<Templates/>}
      {section==="pengaturan"&&<div className="stack"><Title>Pengaturan</Title><div className="split"><ConnectionCard connection={connection}/><Password admin={admin}/></div><ClearData connection={connection}/></div>}
    </main>
  </div>;
}

type ConnectionData=ReturnType<typeof useData<Connection>>;
function ConnectionCard({connection}:{connection:ConnectionData}) {
  const [mode,setMode]=useState<"qr"|"number">("qr");
  const action=useAction();
  const data=connection.data;
  function request(command:string,phone?:string) {
    void action.run(async()=>{await api("connection",{mode:command,phone});connection.refresh();},"Permintaan diterima worker.");
  }
  return <Card className="connection"><div className="spread"><h2><MessageCircle className="green"/> Sambungkan WhatsApp</h2><State state={data.state}/></div>
    <div className="tabs"><button className={mode==="qr"?"active":""} onClick={()=>setMode("qr")}>Scan QR</button><button className={mode==="number"?"active":""} onClick={()=>setMode("number")}>Pakai Nomor</button></div>
    {data.state==="online"?<div className="pair-area"><CheckCheck className="green"/> Perangkat tertaut dan siap digunakan.</div>:mode==="qr"?
      <div className="pair-area">{data.image?<Image unoptimized width={144} height={144} alt="Kode QR perangkat tertaut WhatsApp" src={data.image}/>:<MessageCircle size={46} className="green"/>}
        <div><p>Buka WhatsApp di HP → Perangkat tertaut → Tautkan perangkat.</p><button disabled={action.busy} onClick={()=>request("qr")}>{data.image?"Perbarui QR":"Minta QR"}</button></div></div>:
      <form className="form pair-form" onSubmit={event=>{event.preventDefault();request("number",String(new FormData(event.currentTarget).get("phone")));}}>
        <label>Nomor WhatsApp<input name="phone" type="tel" required placeholder="0812…" maxLength={40}/></label><button disabled={action.busy}>Minta Kode Pairing</button>
        {data.code&&<><output className="pair-code">{data.code}</output><small>Di HP utama, pilih Tautkan dengan nomor telepon lalu masukkan kode ini.</small></>}
      </form>}
    <div className="actions"><button disabled={action.busy} onClick={()=>request("reconnect")}>Sambungkan Ulang</button><button className="danger" disabled={action.busy||!data.enabled} onClick={()=>{if(confirm("Putuskan perangkat WhatsApp ini?"))request("disconnect");}}>Putuskan Perangkat</button></div>
    <Feedback error={action.error||connection.error} notice={action.notice||data.detail||undefined}/>
  </Card>;
}

const clearOptions = {
  session:{title:"Hapus sesi WhatsApp",detail:"Worker akan melepas perangkat dan menghapus profil lokal. Untuk memakai WhatsApp lagi, sambungkan lewat QR atau kode pairing."},
  inbox:{title:"Bersihkan Inbox",detail:"Riwayat chat yang sudah diproses akan disembunyikan dari panel. Pesan aktif dan pesan di HP tetap tersedia."},
  reports:{title:"Reset Laporan",detail:"Laporan kampanye yang sudah selesai akan disembunyikan dari daftar, Dashboard, dan ekspor. Kampanye aktif dan status Perlu Dicek tetap tersedia."}
};

function ClearData({connection}:{connection:ConnectionData}) {
  const [target,setTarget]=useState<keyof typeof clearOptions|null>(null);
  const [notice,setNotice]=useState("");
  const action=useAction();
  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(!target)return;
    const confirmed=new FormData(event.currentTarget).has("confirmed");
    void action.run(async()=>{
      const result=await api<{updated?:number}>("clear-data",{target,confirmed});
      setNotice(target==="session"?"Perintah hapus sesi masuk antrean worker.":(result.updated??0)+" "+(target==="inbox"?"pesan disembunyikan.":"laporan direset."));
      setTarget(null);
      connection.refresh();
    });
  }
  return <Card><h2>Bersihkan Data</h2>
    <div className="actions">{Object.entries(clearOptions).map(([key,option])=><button key={key} className="danger" disabled={action.busy}
      onClick={()=>{setNotice("");setTarget(key as keyof typeof clearOptions);}}>{option.title}</button>)}</div>
    <Feedback error={!target?action.error:""} notice={notice}/>
    {target&&<Dialog title={clearOptions[target].title} close={()=>{if(!action.busy)setTarget(null);}}>
      <form className="form" onSubmit={submit}>
        <p>{clearOptions[target].detail}</p>
        <label className="check-row"><input name="confirmed" type="checkbox" required/> Saya konfirmasi tindakan ini.</label>
        <Feedback error={action.error}/>
        <button className="danger" disabled={action.busy}>Konfirmasi</button>
      </form>
    </Dialog>}
  </Card>;
}

function Password({admin}:{admin:string}) {
  const action=useAction();
  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data=Object.fromEntries(new FormData(event.currentTarget));
    void action.run(async()=>{
      if(data.next!==data.repeat)throw Error("Konfirmasi password belum sama.");
      await api("password",data);window.location.assign(new URL("/login",location.origin));
    });
  }
  return <Card><h2>Ganti Password</h2><p className="muted">ID admin {admin}</p><form method="post" className="form" onSubmit={submit}>
    <label>Password sekarang<input type="password" autoComplete="current-password" name="current" required maxLength={128}/></label>
    <label>Password baru<input type="password" autoComplete="new-password" name="next" required minLength={12} maxLength={128}/></label>
    <label>Ulangi password baru<input type="password" autoComplete="new-password" name="repeat" required minLength={12} maxLength={128}/></label>
    <Feedback error={action.error}/><button className="primary" disabled={action.busy}>Simpan Password</button>
  </form></Card>;
}

function Metrics({rows}:{rows:Summary[]}) {
  const totals=rows.reduce((a,r)=>({sent:a.sent+r.sent,invalid:a.invalid+r.invalid,failed:a.failed+r.failed}),{sent:0,invalid:0,failed:0});
  return <div className="metrics"><Card className="metric positive"><span className="tile"><Send/></span><div>Terkirim<strong>{totals.sent}</strong></div></Card>
    <Card className="metric"><span className="tile warning"><CircleAlert/></span><div>Nomor Tidak Valid<strong>{totals.invalid}</strong></div></Card>
    <Card className="metric"><span className="tile negative"><X/></span><div>Gagal Lainnya<strong>{totals.failed}</strong></div></Card></div>;
}
function Dashboard({connection}:{connection:ConnectionData}) {
  const summaries=useData<Summary[]>("campaigns",[],true);
  const contacts=useData<Contact[]>("contacts",[]);
  const templates=useData<Template[]>("templates",[]);
  return <div className="stack"><div className="top-grid"><div><Title>Dashboard</Title><Metrics rows={summaries.data}/></div><ConnectionCard connection={connection}/></div>
    <Card><div className="spread"><h2>Kampanye Terbaru</h2><Link className="button primary" href="/kampanye"><Plus size={17}/> Buat Kampanye</Link></div>
      <Feedback error={summaries.error}/>
      {summaries.data.length?<div className="rows">{summaries.data.slice(0,8).map(row=><Link className="list-row" href={"/laporan?id="+row.id} key={row.id}><strong>{row.name}</strong><span>{row.sent}/{row.total} terkirim</span><span>{timestamp(row.scheduled_at)} WIB</span></Link>)}</div>:<Empty>{summaries.loaded?"Belum ada kampanye.":"Memuat kampanye…"}</Empty>}
    </Card><div className="split"><Card><div className="spread"><h2><Users/> Kontak</h2><Link className="button primary" href="/kontak">Kelola Kontak</Link></div><Feedback error={contacts.error}/><p className="muted">{contacts.data.length} kontak</p></Card>
    <Card><div className="spread"><h2><FileText/> Template Pesan</h2><Link className="button primary" href="/template">Kelola Template</Link></div><Feedback error={templates.error}/><p className="muted">{templates.data.length} template</p></Card></div></div>;
}

function Campaign({connection}:{connection:ConnectionData}) {
  const contacts=useData<Contact[]>("contacts",[]);
  const templates=useData<Template[]>("templates",[]);
  const [title,setTitle]=useState("");
  const [phones,setPhones]=useState<string[]>([]);
  const [ids,setIds]=useState<string[]>([]);
  const [random,setRandom]=useState(false);
  const [deliveryMode,setDeliveryMode]=useState("sequential");
  const [scheduled,setScheduled]=useState(false);
  const [date,setDate]=useState("");
  const [review,setReview]=useState<{count:number;examples:{name:string;body:string}[]}|null>(null);
  const request=useRef<string|null>(null);
  const action=useAction();
  const eligible=contacts.data.filter(row=>row.consent_at&&!row.opted_out_at);
  const count=eligible.filter(row=>phones.includes(row.phone)).length;
  const valid=Boolean(title.trim()&&count&&ids.length&&!action.busy&&(!scheduled||date));
  function edit() {request.current=null;setReview(null);}
  function payload() {
    request.current??=crypto.randomUUID();
    return {name:title,phones,templateIds:ids,random,deliveryMode,requestId:request.current,schedule:scheduled?date:undefined};
  }
  function toggle<T,>(list:T[],key:T) {return list.includes(key)?list.filter(value=>value!==key):[...list,key];}
  function showPreview() {void action.run(async()=>setReview(await api("preview",payload())));}
  function submit() {void action.run(async()=>{const result=await api<{id:string}>("campaign",payload());window.location.assign(new URL("/laporan?id="+result.id,location.origin));});}
  return <div className="stack"><div className="top-grid"><div className="campaign-heading"><Title icon={<Megaphone/>}>Buat Kampanye</Title><p className="muted">Siapkan pesan dan nomor tujuan</p><label>Nama kampanye<input value={title} maxLength={100} onChange={e=>{edit();setTitle(e.target.value);}} placeholder="Nama kampanye"/></label></div><ConnectionCard connection={connection}/></div>
    <div className="campaign-grid"><Card><h2><Users className="green"/> Nomor Tujuan</h2><div className="actions"><Link className="button" href="/kontak?mode=import"><Upload size={16}/> Impor CSV</Link><Link className="button" href="/kontak?mode=add"><Plus size={16}/> Tambah Nomor</Link></div>
      <p className="muted">{count} penerima memenuhi syarat</p><Feedback error={contacts.error}/>
      {!!eligible.length&&<label className="check-row"><input type="checkbox" checked={count===eligible.length} onChange={e=>{edit();setPhones(e.target.checked?eligible.map(row=>row.phone):[]);}}/> Pilih semua yang setuju</label>}
      <div className="selection">{contacts.data.map(row=><label key={row.phone} className="list-row"><input type="checkbox" disabled={!row.consent_at||!!row.opted_out_at} checked={phones.includes(row.phone)} onChange={()=>{edit();setPhones(toggle(phones,row.phone));}}/><Phone size={16}/><span><strong>{row.name}</strong><small>{row.phone}{row.opted_out_at?" · Berhenti":!row.consent_at?" · Belum setuju":""}</small></span></label>)}
      {!contacts.data.length&&<Empty>Belum ada kontak.</Empty>}</div>
    </Card><Card><div className="spread"><h2><MessageCircle className="green"/> Template Pesan</h2><label className="check-row"><input type="checkbox" checked={random} onChange={e=>{edit();setRandom(e.target.checked);if(!e.target.checked)setIds(ids.slice(0,1));}}/> Bagi template secara acak</label></div>
      <Feedback error={templates.error}/><div className="selection">{templates.data.map(row=><label className="template-row" key={row.id}>
        <span className="check-row"><input type={random?"checkbox":"radio"} name="templates" checked={ids.includes(row.id)} onChange={()=>{edit();setIds(random?toggle(ids,row.id):[row.id]);}}/>{row.name}</span><span className="preview">{row.body}</span></label>)}
      {!templates.data.length&&<Empty><Link href="/template">Tambah template pesan</Link></Empty>}</div></Card></div>
    <Card className="campaign-footer"><strong><Send size={20}/> {count} penerima · {ids.length} template</strong><div className="actions">
      <label>Mode pengiriman<select value={deliveryMode} onChange={e=>{edit();setDeliveryMode(e.target.value);}}>
        <option value="sequential">Kirim Berurutan</option><option value="parallel">Kirim Bersamaan</option>
      </select></label>
      <label className="check-row"><input type="checkbox" checked={scheduled} onChange={e=>{edit();setScheduled(e.target.checked);}}/> Jadwalkan</label>
      {scheduled&&<label>Jadwal (WIB)<input type="datetime-local" value={date} onChange={e=>{edit();setDate(e.target.value);}}/></label>}
      <button disabled={!valid} onClick={showPreview}><Eye size={17}/> Lihat Preview</button>
      <button className="primary" disabled={!valid} onClick={showPreview}>{scheduled?<Calendar size={17}/>:<Send size={17}/>} {scheduled?"Jadwalkan":"Kirim Sekarang"}</button></div></Card>
    <Feedback error={!review?action.error:""}/>
    {review&&<Dialog title="Konfirmasi Kampanye" close={()=>setReview(null)}><p>{review.count} penerima memenuhi syarat berdasarkan data terbaru.</p>
      {random&&<p className="muted">Contoh di bawah memakai satu kontak. Sistem menyimpan satu template acak per penerima saat antrean dibuat.</p>}
      <div className="selection">{review.examples.map((item,i)=><div className="preview" key={i}><strong>{item.name}</strong><div>{item.body}</div></div>)}</div>
      <Feedback error={action.error}/><div className="actions"><button onClick={()=>setReview(null)}>Kembali</button><button className="primary" disabled={!review.count||action.busy} onClick={submit}>{scheduled?"Konfirmasi Jadwal":"Konfirmasi Kirim"}</button></div>
    </Dialog>}
  </div>;
}

function Contacts({mode}:{mode?:string}) {
  const contacts=useData<Contact[]>("contacts",[]);
  const fresh={phone:"",name:"",consent_at:null,opted_out_at:null,consent_note:""};
  const [editor,setEditor]=useState<Contact|null>(mode==="add"?fresh:null);
  const [editing,setEditing]=useState(false);
  const [importing,setImporting]=useState(mode==="import");
  const [search,setSearch]=useState("");
  const [selected,setSelected]=useState<Set<string>>(()=>new Set());
  const [bulk,setBulk]=useState<"delete"|"consent"|null>(null);
  const [result,setResult]=useState<{added:number;duplicates:number[];invalid:number[]}|null>(null);
  const action=useAction();
  function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    void action.run(async()=>{await api("contact",{phone:form.get("phone"),originalPhone:editing?editor?.phone:undefined,name:form.get("name"),edit:editing,
      consent:form.has("consent"),optedOut:form.has("optedOut"),note:form.get("note")});setEditor(null);contacts.refresh();},"Kontak disimpan.");
  }
  function upload(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const file=new FormData(event.currentTarget).get("file") as File;
    void action.run(async()=>{
      if(!file.size||file.size>500000) throw Error("Pilih CSV dengan ukuran maksimal 500 KB.");
      setResult(await api("import",{csv:await file.text()}));contacts.refresh();
    });
  }
  function remove(row:Contact) {
    if(confirm("Hapus kontak "+row.name+"?"))void action.run(async()=>{await api("contact-delete",{phone:row.phone});contacts.refresh();},"Kontak dihapus.");
  }
  const filtered=contacts.data.filter(row=>(row.name+" "+row.phone).toLowerCase().includes(search.toLowerCase()));
  const picked=contacts.data.filter(row=>selected.has(row.phone));
  const eligible=picked.filter(row=>!row.consent_at&&!row.opted_out_at);
  const allVisible=filtered.length>0&&filtered.every(row=>selected.has(row.phone));
  function toggle(numbers:string[],checked:boolean) {
    setSelected(previous=>{
      const next=new Set(previous);
      for(const number of numbers) {
        if(checked) next.add(number);
        else next.delete(number);
      }
      return next;
    });
  }
  function applyBulk(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(!bulk)return;
    const form=new FormData(event.currentTarget);
    const rows=bulk==="consent"?eligible:picked;
    void action.run(async()=>{
      const response=await api<{updated:number}>("contact-bulk",{
        action:bulk,phones:rows.map(row=>row.phone),
        ...(bulk==="consent"?{note:form.get("note"),confirmed:form.has("confirmed")}:{})
      });
      setBulk(null);setSelected(new Set());contacts.refresh();
      if(!response.updated) throw Error("Tidak ada kontak yang diperbarui. Daftar sudah dimuat ulang.");
    },bulk==="consent"?"Persetujuan kontak terpilih dicatat.":"Kontak terpilih dihapus.");
  }
  return <div className="stack"><div className="spread"><Title>Kontak</Title><div className="actions"><button onClick={()=>{setResult(null);setImporting(true);}}><Upload size={17}/> Impor CSV</button><button className="primary" onClick={()=>{setEditing(false);setEditor(fresh);}}><Plus size={17}/> Tambah Kontak</button></div></div>
    <Card><input className="filter" aria-label="Cari kontak" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Cari nama atau nomor"/>
      <div className="actions" style={{marginTop:12}}>
        <button onClick={()=>toggle(contacts.data.map(row=>row.phone),true)} disabled={!contacts.data.length||action.busy}>Pilih Semua Kontak</button>
        <button onClick={()=>setSelected(new Set())} disabled={!picked.length||action.busy}>Batal Pilih</button>
        <span className="muted">{picked.length} dipilih</span>
        <button className="primary" disabled={!eligible.length||action.busy} onClick={()=>setBulk("consent")}>Catat Persetujuan</button>
        <button className="danger" disabled={!picked.length||action.busy} onClick={()=>setBulk("delete")}>Hapus Terpilih</button>
      </div>
      <Feedback error={contacts.error||(!editor&&!importing&&!bulk?action.error:"")} notice={action.notice}/>
      <div className="table-wrap"><table><thead><tr><th><input type="checkbox" aria-label="Pilih kontak yang ditampilkan" checked={allVisible} disabled={!filtered.length||action.busy} onChange={e=>toggle(filtered.map(row=>row.phone),e.target.checked)}/></th><th>Nama</th><th>Nomor</th><th>Persetujuan</th><th>Tindakan</th></tr></thead><tbody>
        {filtered.map(row=><tr key={row.phone}><td><input type="checkbox" aria-label={"Pilih "+row.name+" "+row.phone} checked={selected.has(row.phone)} disabled={action.busy} onChange={e=>toggle([row.phone],e.target.checked)}/></td><td>{row.name}</td><td>{row.phone}</td><td><span className={"badge "+(row.opted_out_at?"failed":row.consent_at?"sent":"queued")}>{row.opted_out_at?"Berhenti":row.consent_at?"Setuju":"Belum setuju"}</span>{row.consent_at&&<small>{timestamp(row.consent_at)} WIB</small>}</td>
        <td><div className="actions"><button onClick={()=>{setEditing(true);setEditor(row);}}>Edit</button><button className="danger" disabled={action.busy} onClick={()=>remove(row)}>Hapus</button></div></td></tr>)}
      </tbody></table></div>{!filtered.length&&<Empty>{contacts.loaded?"Tidak ada kontak yang ditampilkan.":"Memuat kontak…"}</Empty>}</Card>
    {bulk&&<Dialog title={bulk==="delete"?"Hapus Kontak Terpilih":"Catat Persetujuan Kontak"} close={()=>{if(!action.busy)setBulk(null);}}>
      <form className="form" onSubmit={applyBulk}>
        {bulk==="delete"?<p>Hapus {picked.length} kontak terpilih? Riwayat pesan tetap tersedia dan pesan kampanye mereka yang masih mengantre akan dibatalkan.</p>:<>
          <p>Catat satu sumber persetujuan untuk {eligible.length} kontak terpilih yang belum tercatat. Kontak yang berhenti berlangganan dilewati.</p>
          <label>Sumber persetujuan<input name="note" required maxLength={300} placeholder="Contoh: formulir pendaftaran 8 Desember"/></label>
          <label className="check-row"><input type="checkbox" name="confirmed" required/> Saya sudah mendapat persetujuan dari semua kontak ini.</label>
        </>}
        <Feedback error={action.error}/><button className={bulk==="delete"?"danger":"primary"} disabled={action.busy}>{bulk==="delete"?"Hapus "+picked.length+" Kontak":"Simpan Persetujuan"}</button>
      </form>
    </Dialog>}
    {editor&&<Dialog title={editing?"Edit Kontak":"Tambah Kontak"} close={()=>setEditor(null)}><form className="form" onSubmit={save}>
      <label>Nama<input name="name" defaultValue={editor.name} required maxLength={120}/></label>
      <label>Nomor WhatsApp<input name="phone" type="tel" defaultValue={editor.phone} required maxLength={40}/></label>{editing&&<small>Nomor yang diubah perlu persetujuan baru setelah disimpan.</small>}
      <label className="check-row"><input name="consent" type="checkbox" defaultChecked={!!editor.consent_at}/> Sudah setuju menerima kampanye</label>
      <label className="check-row"><input name="optedOut" type="checkbox" defaultChecked={!!editor.opted_out_at}/> Berhenti berlangganan</label>
      <label>Sumber persetujuan<input name="note" maxLength={300} defaultValue={editor.consent_note} placeholder="Contoh: formulir pendaftaran pelanggan"/></label>
      <Feedback error={action.error}/><button className="primary" disabled={action.busy}>Simpan Kontak</button>
    </form></Dialog>}
    {importing&&<Dialog title="Impor Kontak CSV" close={()=>setImporting(false)}><form className="form" onSubmit={upload}>
      <p className="muted">Gunakan kolom <code>nama,nomor</code>. Kontak baru perlu dicatat persetujuannya sebelum bisa menerima kampanye.</p>
      <input type="file" name="file" accept=".csv,text/csv" required aria-label="Pilih file CSV"/><button className="primary" disabled={action.busy}>Impor</button>
      <Feedback error={action.error}/>
      {result&&<div className="preview" role="status"><div>{result.added} kontak ditambahkan.</div><div>{result.duplicates.length} duplikat {result.duplicates.length>0&&"· Baris "+result.duplicates.join(", ")}</div><div>{result.invalid.length} baris salah {result.invalid.length>0&&"· Baris "+result.invalid.join(", ")}</div></div>}
    </form></Dialog>}
  </div>;
}

function Templates() {
  const templates=useData<Template[]>("templates",[]);
  const [editor,setEditor]=useState<{id?:string;name:string;body:string}|null>(null);
  const [sample,setSample]=useState("");
  const action=useAction();
  function open(row?:Template) {setEditor(row??{name:"",body:""});setSample(row?.body??"");}
  function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data=Object.fromEntries(new FormData(event.currentTarget));
    void action.run(async()=>{await api("template",{...data,id:editor?.id});setEditor(null);templates.refresh();},"Template disimpan.");
  }
  function remove(row:Template) {
    if(confirm("Hapus template "+row.name+"?"))void action.run(async()=>{await api("template-delete",{id:row.id});templates.refresh();},"Template dihapus.");
  }
  return <div className="stack"><div className="spread"><Title>Template Pesan</Title><button className="primary" onClick={()=>open()}><Plus size={17}/> Tambah Template</button></div>
    <Feedback error={templates.error||(!editor?action.error:"")} notice={action.notice}/>
    <Card>{templates.data.length?<div className="rows">{templates.data.map(row=><div className="template-row manage" key={row.id}><div><strong>{row.name}</strong><div className="preview">{row.body}</div></div><div className="actions"><button onClick={()=>open(row)}>Edit</button><button className="danger" disabled={action.busy} onClick={()=>remove(row)}>Hapus</button></div></div>)}</div>:<Empty>{templates.loaded?"Belum ada template pesan.":"Memuat template…"}</Empty>}</Card>
    {editor&&<Dialog title={editor.id?"Edit Template":"Tambah Template"} close={()=>setEditor(null)}><form className="form" onSubmit={save}>
      <label>Nama template<input name="name" defaultValue={editor.name} maxLength={100} required/></label>
      <label>Isi pesan<textarea name="body" rows={6} value={sample} onChange={e=>setSample(e.target.value)} maxLength={4000} required/></label>
      <small>Gunakan {"{{nama}}"} dan {"{{nomor}}"} untuk personalisasi.</small>
      <strong>Pratinjau</strong><div className="preview">{sample||"Isi pesan akan tampil di sini."}</div>
      <Feedback error={action.error}/><button className="primary" disabled={action.busy}>Simpan Template</button>
    </form></Dialog>}
  </div>;
}

function Reports({connection,initialId}:{connection:ConnectionData;initialId?:string}) {
  const campaigns=useData<Summary[]>("campaigns",[],true);
  const [id,setId]=useState(initialId??"");
  const [status,setStatus]=useState("");
  const [cancelTarget,setCancelTarget]=useState<Summary|null>(null);
  const action=useAction();
  const [notice,setNotice]=useState("");
  function cancelCampaign() {
    if(!cancelTarget)return;
    void action.run(async()=>{
      const result=await api<{cancelled:number}>("campaign-cancel",{id:cancelTarget.id});
      setNotice(result.cancelled ? result.cancelled+" pesan dalam antrean dibatalkan." : "Tidak ada pesan tersisa yang bisa dibatalkan.");
      setCancelTarget(null);
      campaigns.refresh();
    });
  }
  const selected=campaigns.data.find(row=>row.id===id)??(!id?campaigns.data[0]:undefined);
  const endpoint=selected?"report?id="+encodeURIComponent(selected.id)+"&status="+encodeURIComponent(status):"";
  return <div className="stack"><div className="top-grid"><div><Title>Laporan Pengiriman</Title><Metrics rows={selected?[selected]:campaigns.data}/></div><ConnectionCard connection={connection}/></div>
    <Card><div className="spread"><h2>Detail Pengiriman</h2><div className="actions">
      {selected&&selected.pending>0&&!selected.cancelled_at&&<button className="danger" disabled={action.busy} onClick={()=>{setNotice("");setCancelTarget(selected);}}>Batalkan Sisa Pengiriman</button>}
      {endpoint&&<a className="button" href={"/api/"+endpoint+"&csv=1"}><Download size={17}/> Ekspor CSV</a>}</div></div>
      <div className="filters"><label>Kampanye<select value={selected?.id??""} onChange={e=>setId(e.target.value)}><option value="" disabled>Pilih kampanye</option>{campaigns.data.map(row=><option key={row.id} value={row.id}>{row.name} · {timestamp(row.scheduled_at)}</option>)}</select></label>
      <label>Status<select value={status} onChange={e=>setStatus(e.target.value)}><option value="">Semua status</option>{Object.entries(labels).map(([key,value])=><option key={key} value={key}>{value}</option>)}</select></label></div>
      <Feedback error={campaigns.error} notice={notice}/>
      {cancelTarget&&<Dialog title="Batalkan sisa pengiriman?" close={()=>{if(!action.busy)setCancelTarget(null);}}>
        <p>Pesan yang masih dalam antrean kampanye {cancelTarget.name} akan dibatalkan. Hasil pesan yang sudah dikirim atau masih diproses tetap dicatat.</p>
        <Feedback error={action.error}/>
        <div className="actions"><button onClick={()=>setCancelTarget(null)} disabled={action.busy}>Kembali</button><button className="danger" onClick={cancelCampaign} disabled={action.busy}>Batalkan Sisa Pengiriman</button></div>
      </Dialog>}
      {selected&&<p className="muted">{selected.total} penerima · {selected.pending} dalam antrean/pengiriman · {selected.review} perlu dicek · {selected.cancelled} dibatalkan · Jadwal {timestamp(selected.scheduled_at)} WIB</p>}
      {endpoint?<ReportTable key={endpoint} endpoint={endpoint}/>:<Empty>{campaigns.loaded?"Belum ada kampanye untuk ditampilkan.":"Memuat kampanye…"}</Empty>}
    </Card><div className="split"><Card><div className="spread"><h2><Users/> Kontak</h2><Link className="button primary" href="/kontak?mode=add"><Plus size={17}/> Tambah Kontak</Link></div></Card><Card><div className="spread"><h2><FileText/> Template Pesan</h2><Link className="button primary" href="/template"><Plus size={17}/> Kelola Template</Link></div></Card></div>
  </div>;
}

function ReportTable({endpoint}:{endpoint:string}) {
  const report=useData<ReportRow[]>(endpoint,[],true);
  return <><Feedback error={report.error}/><div className="table-wrap"><table><thead><tr><th>Nomor Tujuan</th><th>Template</th><th>Status</th><th>Keterangan</th><th>Waktu Kirim</th><th>Inbox</th></tr></thead>
    <tbody>{report.data.map(row=><tr key={row.phone}><td>{row.phone}<small>{row.recipient_name}</small></td>
      <td><details><summary>{row.template_name}</summary><p className="message-text">{row.body}</p>{row.wa_id&&<small>ID {row.wa_id}</small>}</details></td><td><StatusBadge status={row.status}/></td><td>{row.error??"—"}</td><td>{timestamp(row.sent_at)}{row.sent_at?" WIB":""}</td><td><Link className="button" href={"/inbox?phone="+encodeURIComponent(row.phone)}>Buka Chat</Link></td></tr>)}</tbody></table></div>
    {!report.data.length&&<Empty>{report.loaded?"Tidak ada pengiriman untuk filter ini.":"Memuat laporan…"}</Empty>}</>;
}

type Conversation={phone:string;name:string;body:string;created_at:string;unread:number;unanswered:boolean};
type Message={id:string;direction:"in"|"out";body:string;status:Status;error:string|null;campaign_id:string|null;created_at:string;seen:boolean};
function Inbox({initialPhone,state}:{initialPhone?:string;state:string}) {
  const conversations=useData<Conversation[]>("inbox",[],true);
  const [phone,setPhone]=useState(initialPhone??"");
  const [unanswered,setUnanswered]=useState(false);
  const list=conversations.data.filter(row=>!unanswered||row.unanswered);
  return <div className={"inbox "+(phone?"chat-open":"")}><section className="conversation-list"><h1>Inbox</h1>
    <div className="tabs"><button className={!unanswered?"active":""} onClick={()=>setUnanswered(false)}>Semua</button><button className={unanswered?"active":""} onClick={()=>setUnanswered(true)}>Belum Dibalas</button></div>
    <Feedback error={conversations.error}/>
    <div className="conversation-items">{list.map(row=><button className={"conversation "+(row.phone===phone?"selected":"")} key={row.phone} onClick={()=>setPhone(row.phone)}>
      <span className="avatar">{row.name[0]?.toUpperCase()}</span><span className="conversation-text"><strong>{row.name}</strong><small>{row.body}</small></span>
      <span className="conversation-meta"><small>{timestamp(row.created_at,true)}</small>{row.unread>0&&<b>{row.unread}</b>}</span></button>)}
    {!list.length&&<Empty>{conversations.loaded?"Belum ada percakapan untuk filter ini.":"Memuat percakapan…"}</Empty>}</div>
  </section>{phone?<Chat key={phone} phone={phone} contact={conversations.data.find(row=>row.phone===phone)} state={state} back={()=>setPhone("")}/>:<section className="chat-placeholder"><MessageCircle size={42}/><p>Pilih percakapan untuk membuka chat.</p></section>}</div>;
}

function Chat({phone,contact,state,back}:{phone:string;contact?:Conversation;state:string;back:()=>void}) {
  const endpoint="chat?phone="+encodeURIComponent(phone);
  const chat=useData<Message[]>(endpoint,[],true);
  const action=useAction();
  const [text,setText]=useState("");
  const [older,setOlder]=useState<Message[]>([]);
  const [more,setMore]=useState(true);
  const request=useRef<string|null>(null);
  const scroll=useRef<HTMLDivElement>(null);
  const last=chat.data.at(-1)?.id;
  const unseen=chat.data.filter(item=>item.direction==="in"&&!item.seen).map(item=>item.id).join(",");
  useEffect(()=>{if(scroll.current)scroll.current.scrollTop=scroll.current.scrollHeight;},[last]);
  useEffect(()=>{
    if(!unseen)return;
    let active=true;
    let pending=false;
    function seen() {
      if(!active||pending||document.visibilityState!=="visible"||!document.hasFocus())return;
      pending=true;
      void api("seen",{phone,ids:unseen.split(",")}).catch(()=>{pending=false;});
    }
    seen();
    window.addEventListener("focus",seen);
    document.addEventListener("visibilitychange",seen);
    return ()=>{active=false;window.removeEventListener("focus",seen);document.removeEventListener("visibilitychange",seen);};
  },[phone,unseen]);
  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(!text.trim())return;
    request.current??=crypto.randomUUID();
    void action.run(async()=>{await api("reply",{phone,body:text,requestId:request.current});request.current=null;setText("");chat.refresh();});
  }
  function loadOlder() {
    const before=older[0]?.id??chat.data[0]?.id;
    if(!before)return;
    void action.run(async()=>{const data=await api<Message[]>(endpoint+"&before="+before);setOlder(rows=>[...data,...rows]);setMore(data.length===100);});
  }
  const messages=Array.from(new Map([...older,...chat.data].map(item=>[item.id,item])).values());
  return <section className="chat"><header className="chat-head"><button className="ghost icon mobile-back" onClick={back} aria-label="Kembali"><ArrowLeft/></button><span className="avatar">{(contact?.name??phone)[0].toUpperCase()}</span><div><h2>{contact?.name??phone}</h2>{contact&&<small>{phone}</small>}</div><State state={state}/></header>
    <div className="chat-messages" ref={scroll}><Feedback error={chat.error}/>
      {more&&chat.data.length===100&&<button className="older" disabled={action.busy} onClick={loadOlder}>Muat pesan sebelumnya</button>}
      {messages.map(item=><article className={"bubble "+item.direction} key={item.id}>{item.campaign_id&&<span className="campaign-tag"><Megaphone size={15}/> Kampanye</span>}
        <div className="message-text">{item.body}</div><footer>{timestamp(item.created_at,true)} {item.direction==="out"&&<><StatusBadge status={item.status}/>{item.status==="sent"?<Check size={15}/>:["read","delivered"].includes(item.status)?<CheckCheck size={15}/>:null}</>}</footer>
        {item.error&&<small>{item.error}</small>}</article>)}
      {!messages.length&&<Empty>{chat.loaded?"Belum ada pesan di percakapan ini.":"Memuat pesan…"}</Empty>}
    </div><div className="composer"><Feedback error={action.error}/><form onSubmit={submit}><input value={text} onChange={e=>{request.current=null;setText(e.target.value);}} placeholder="Tulis balasan…" aria-label="Tulis balasan" maxLength={4000}/><button className="primary" disabled={action.busy||!text.trim()}><Send size={19}/> Kirim</button></form>{state!=="online"&&<small className="muted">Balasan masuk antrean sampai WhatsApp terhubung.</small>}</div>
  </section>;
}
