import { redirect } from "next/navigation";
import { adminSession } from "../../lib/auth";
import { Login } from "../ui";
export default async function Page() {
  if (await adminSession()) redirect("/dashboard");
  return <Login/>;
}
