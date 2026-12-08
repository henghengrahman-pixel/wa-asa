import { Client, LocalAuth, type Message } from "whatsapp-web.js";
import { resolve } from "node:path";
import { rm } from "node:fs/promises";
import { normalizePhone } from "../lib/domain";

export type AdapterEvents = {
  pairing: (kind: "qr" | "code", value: string) => void;
  ready: () => void;
  disconnected: (relink: boolean, reason: string) => void;
  incoming: (message: {id:string;phone:string;body:string;date:Date}) => void;
  receipt: (id:string, ack:number) => void;
};
export interface Adapter {
  start(): Promise<void>;
  close(unlink?: boolean): Promise<void>;
  findRecipient(phone:string): Promise<string | null>;
  send(recipient:string, text:string): Promise<string>;
}

export const sessionPath = resolve(process.env.WA_SESSION_PATH || ".wa-session");

export function whatsappAdapter(events: AdapterEvents, phone?: string): Adapter {
  const client = new Client({
    deviceName: "Panel WhatsApp",
    authStrategy: new LocalAuth({dataPath:sessionPath}),
    puppeteer: { executablePath:process.env.CHROMIUM_PATH, headless:true, handleSIGINT:false, handleSIGTERM:false, handleSIGHUP:false, args:["--no-sandbox","--disable-dev-shm-usage"] },
    pairWithPhoneNumber: {phoneNumber:phone?.slice(1) ?? "",showNotification:true,intervalMs:180000},
    webVersionCache:{type:"none"}
  });
  let ready = false;
  let initialization: Promise<void> | undefined;
  async function receive(message: Message) {
    const from = message.from;
    let number = from.endsWith("@c.us") ? from.split("@")[0] : null;
    if (from.endsWith("@lid")) {
      const ids = await client.getContactLidAndPhone([from]);
      number = ids[0]?.pn?.split("@")[0] ?? null;
    }
    const normalized = number && normalizePhone("+" + number);
    if (!normalized || message.fromMe) return;
    events.incoming({id:message.id._serialized,phone:normalized,body:message.body || "[Pesan nonteks]",date:new Date(message.timestamp*1000)});
  }
  client.on("qr", value => { if (!phone) events.pairing("qr",value); });
  client.on("code", value => events.pairing("code",value));
  let closing = false;
  let disconnected = false;
  let terminalDisconnect = false;
  function notifyDisconnected(relink: boolean, reason: string) {
    ready = false;
    if (closing || terminalDisconnect || (disconnected && !relink)) return;
    terminalDisconnect = relink;
    disconnected = true;
    events.disconnected(relink,reason);
  }
  let observedBrowser: unknown;
  function watchBrowser() {
    const browser = client.pupBrowser;
    if (!browser?.connected || browser === observedBrowser) return;
    observedBrowser = browser;
    browser.once("disconnected",() => notifyDisconnected(false,"CHROMIUM_DISCONNECTED"));
  }
  client.on("ready", () => {
    if (closing || terminalDisconnect) return;
    watchBrowser();
    if (ready) return;
    ready = true;
    disconnected = false;
    events.ready();
  });
  client.on("auth_failure", () => notifyDisconnected(true,"AUTH_FAILURE"));
  client.on("disconnected", reason => {
    const state = String(reason).toUpperCase();
    const safeReason = /^[A-Z_]{1,48}$/.test(state) ? state : "UNKNOWN_WHATSAPP_STATE";
    notifyDisconnected(state.includes("LOGOUT") || state === "UNPAIRED" || state === "UNPAIRED_IDLE",safeReason);
  });
  client.on("message", message => { void receive(message).catch(() => console.warn("Pesan masuk gagal dipetakan")); });
  client.on("message_ack", (message, ack) => { if (message.fromMe) events.receipt(message.id._serialized,ack); });
  return {
    start() {
      initialization = client.initialize().then(() => {
        if (closing) return;
        const browser = client.pupBrowser;
        if (!browser?.connected) {
          notifyDisconnected(false,"CHROMIUM_DISCONNECTED");
          return;
        }
        watchBrowser();
      });
      return initialization;
    },
    async close(unlink) {
      closing = true;
      if (!client.pupBrowser && initialization) await initialization.catch(() => undefined);
      const browser = client.pupBrowser;
      if (unlink && ready) {
        try { await client.logout(); }
        finally { if (browser?.connected) await browser.close(); }
      } else if (browser?.connected) await client.destroy();
      if (unlink) await rm(resolve(sessionPath,"session"),{recursive:true,force:true});
    },
    async findRecipient(number) {
      const result = await client.getNumberId(number.slice(1));
      if (result === null) return null;
      if (!result?._serialized) throw new Error("ID nomor belum tersedia");
      return result._serialized;
    },
    async send(recipient,text) {
      const message = await client.sendMessage(recipient,text,{waitUntilMsgSent:true});
      if (!message?.id?._serialized) throw new Error("ID pesan belum tersedia");
      return message.id._serialized;
    }
  };
}

export async function clearLocalSession() {
  await rm(resolve(sessionPath,"session"),{recursive:true,force:true});
}
