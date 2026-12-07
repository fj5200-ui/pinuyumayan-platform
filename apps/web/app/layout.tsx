import type {Metadata} from "next";
import type {ReactNode} from "react";
import "./globals.css";
import "../../../packages/pds-foundation/tokens.css";
export const metadata:Metadata={title:"卑南族文化綜合平台｜服務狀態",robots:{index:false,follow:false}};
export default function RootLayout({children}:{children:ReactNode}){
 return <html lang="zh-Hant-TW"><body><a className="skip" href="#main">跳至主要內容</a>{children}</body></html>;
}
