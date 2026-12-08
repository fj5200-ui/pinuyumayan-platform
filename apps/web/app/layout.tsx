import type {Metadata} from "next";
import type {ReactNode} from "react";
import {cookies} from "next/headers";
import {isToken} from "../../../packages/platform-contract/identity.ts";
import {parsePreferenceCookie} from "../../../packages/platform-contract/config.ts";
import {readPublicConfig} from "../lib/config-upstream";
import {SiteShell} from "../components/site-shell";
import "./globals.css";
import "./media-shared.css";
import "../../../packages/pds-foundation/tokens.css";
import "./shell.css";
import "./resilience.css";
import "./identity.css";
import "./workflow.css";
import "./search.css";
import "./member.css";
import "./notifications.css";
import "./communication.css";
import "./social.css";
import "./support.css";
export const metadata:Metadata={title:"卑南族文化綜合平台",robots:{index:false,follow:false}};
export default async function RootLayout({children}:{children:ReactNode}){
 const [snapshot,jar]=await Promise.all([readPublicConfig(),cookies()]);
 const raw=jar.get("pinu_preferences")?.value;
 let decoded=raw;try{if(raw)decoded=decodeURIComponent(raw);}catch{decoded=undefined;}
 const initial=parsePreferenceCookie(decoded,snapshot.config.defaults);
 return <html lang="zh-Hant-TW" data-theme={initial.theme} data-motion={initial.motion} data-density={initial.density} data-enhanced-links={String(initial.enhancedLinks)} style={{"--pds-text-scale":initial.textScale/100,"--pds-line-height":initial.lineHeight} as React.CSSProperties}><body><a className="skip" href="#main">跳至主要內容</a><SiteShell {...snapshot} initial={initial} hadCookie={!!raw} hasSession={isToken(jar.get("__Host-pinu_session")?.value)}>{children}</SiteShell></body></html>;
}
