import { notFound, redirect } from "next/navigation";
import { adminSession } from "../../../lib/auth";
import { Panel } from "../../ui";
export default async function Page({params,searchParams}:{params:Promise<{section:string}>;searchParams:Promise<{phone?:string;id?:string;mode?:string}>}) {
  const admin = await adminSession();
  if (!admin) redirect("/login");
  const {section} = await params;
  if (!["dashboard","kampanye","inbox","laporan","kontak","template","pengaturan"].includes(section)) notFound();
  const search = await searchParams;
  return <Panel key={section+"-"+(search.phone??"")+"-"+(search.id??"")+"-"+(search.mode??"")} section={section} admin={admin.id} initialTheme={admin.theme} initialPhone={search.phone} initialReport={search.id} contactMode={search.mode}/>;
}
