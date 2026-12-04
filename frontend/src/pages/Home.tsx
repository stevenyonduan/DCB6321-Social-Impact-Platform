import { MapPin } from 'lucide-react';
import type { CommunityAccount } from '../components/CommunityPost';
import { CommunityPosts } from '../components/CommunityPosts';
import { HomeOpportunities } from '../components/HomeOpportunities';
import { useDiscoveryInterests } from '../components/useDiscoveryInterests';

export function Home({ account }: { account: CommunityAccount }) {
  const interests = useDiscoveryInterests(
    account.accessToken,
    account.onUnauthorized,
  );
  return (
    <>
      <section className="home-welcome">
        <div className="content-width welcome-inner">
          <div>
            <span className="eyebrow">YOUR COMMUNITY STARTS HERE</span>
            <h1>Hi, {account.profile.firstName}. Let’s do some good.</h1>
            <p>Connect with your community and find ways to serve together.</p>
          </div>
          <span className="location">
            <MapPin aria-hidden="true" />
            Atlanta, GA
          </span>
        </div>
      </section>
      <div className="content-width home-body">
        <div className="feed-layout">
          <section className="feed-column" aria-labelledby="feed-title">
            <CommunityPosts account={account} interests={interests} />
          </section>
          <HomeOpportunities account={account} interests={interests} />
        </div>
      </div>
    </>
  );
}
