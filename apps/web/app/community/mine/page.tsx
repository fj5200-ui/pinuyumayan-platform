import {redirect} from "next/navigation";import {sessionToken} from "../../../lib/identity-upstream";import {MemberWorkspace} from "../../../components/member-workspace";import {RelationshipWorkspace} from "../../../components/communication-people";
export const dynamic="force-dynamic";export const metadata={title:"我的社群",robots:{index:false,follow:false}};
export default async function Page(){if(!await sessionToken())redirect("/login?next=/community/mine");return <MemberWorkspace title="我的社群" active="/community/mine"><RelationshipWorkspace/></MemberWorkspace>;}
