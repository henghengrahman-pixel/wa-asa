"use client";
import { useCallback, useEffect, useState } from "react";

export async function api<T>(endpoint:string, body?:unknown):Promise<T> {
  const response = await fetch("/api/"+endpoint, body === undefined ? {cache:"no-store"} : {
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)
  });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401 && endpoint !== "login") window.location.assign(new URL("/login",location.origin));
  if (!response.ok) throw new Error(data.error || "Permintaan gagal diproses.");
  return data;
}

export function useData<T>(endpoint:string, initial:T, live=false, poll=0) {
  const [data,setData] = useState<T>(initial);
  const [error,setError] = useState("");
  const [loaded,setLoaded] = useState(false);
  const [version,setVersion] = useState(0);
  const refresh = useCallback(() => setVersion(value=>value+1),[]);
  useEffect(() => {
    if (!endpoint) return;
    let active = true;
    let request = 0;
    function load() {
      const current = ++request;
      void api<T>(endpoint).then(value=>{
        if (active && current === request) {setData(value);setError("");setLoaded(true);}
      }).catch(err=>{if (active && current === request) {setError(err.message);setLoaded(true);}});
    }
    load();
    const events = live ? new EventSource("/api/events") : null;
    events?.addEventListener("sync",load);
    const timer = poll ? setInterval(load,poll) : undefined;
    return () => {active=false;events?.close();clearInterval(timer);};
  },[endpoint,live,poll,version]);
  return {data,error,loaded,refresh};
}

export function useAction() {
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [notice,setNotice] = useState("");
  async function run(work:()=>Promise<void>,success="") {
    if (busy) return;
    setBusy(true);setError("");setNotice("");
    try {await work();setNotice(success);}
    catch (error) {setError(error instanceof Error ? error.message : "Ada kendala. Coba lagi.");}
    finally {setBusy(false);}
  }
  return {busy,error,notice,run};
}
export function timestamp(date?:string|null, timeOnly=false) {
  if (!date) return "—";
  return new Intl.DateTimeFormat("id-ID",{timeZone:"Asia/Jakarta",...(timeOnly ? {} : {dateStyle:"medium"}),timeStyle:"short"}).format(new Date(date));
}
