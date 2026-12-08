import type { Metadata } from "next";
import "./style.css";
export const metadata: Metadata = {title:"Panel WhatsApp",description:"Panel kampanye dan percakapan WhatsApp"};
export default function Layout({children}:{children:React.ReactNode}) {
  return <html lang="id"><body>{children}</body></html>;
}
