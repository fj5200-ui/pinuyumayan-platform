import type {VisitorProfile} from "../../../packages/platform-contract/member.ts";
export function ProfileHeader({profile,preview=false}:{profile:VisitorProfile;preview?:boolean}){
 const Heading=preview?"h2":"h1";
 return <section className="member-public"><div className="profile-cover" aria-hidden="true"/><div className="profile-content"><div className="profile-avatar" aria-hidden="true">{Array.from(profile.displayName)[0]}</div><div><Heading>{profile.displayName}</Heading><p className="member-help">@{profile.handle}</p>{profile.indigenousName&&<p lang="pyu">{profile.indigenousName}</p>}{profile.village&&<p>{profile.village}</p>}</div></div>{profile.bio&&<section className="profile-bio"><h3>個人介紹</h3><p>{profile.bio}</p></section>}</section>;
}