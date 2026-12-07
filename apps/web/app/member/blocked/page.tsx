import {redirect} from "next/navigation";import {sessionToken} from "../../../lib/identity-upstream";import {MemberWorkspace} from "../../../components/member-workspace";import {RelationshipWorkspace} from "../../../components/communication-people";
export const dynamic="force-dynamic";export const metadata={title:"封鎖名單",robots:{index:false,follow:false}};
export default async function Page(){if(!await sessionToken())redirect("/login?next=/member/blocked");return <MemberWorkspace title="封鎖名單" active="/member/blocked"><RelationshipWorkspace onlyBlocked/></MemberWorkspace>;}
