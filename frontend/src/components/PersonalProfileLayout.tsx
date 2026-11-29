import type { ReactNode } from 'react';

export function PersonalProfileLayout({
  name,
  avatar,
  actions,
  children,
}: {
  name: string;
  avatar: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="profile-page">
      <div className="home-welcome">
        <div className="content-width profile-intro personal-profile-intro">
          <div className="profile-identity">
            {avatar}
            <h1>{name}</h1>
          </div>
          {actions}
        </div>
      </div>
      <div className="content-width profile-details">{children}</div>
    </div>
  );
}

export function ProfileBio({
  bio,
  children,
}: {
  bio: string | null;
  children?: ReactNode;
}) {
  return (
    <section className="profile-card" aria-labelledby="profile-bio">
      <h2 id="profile-bio">Bio</h2>
      {bio?.trim() ? (
        <p className="profile-bio">{bio}</p>
      ) : (
        <p className="profile-empty">No bio yet.</p>
      )}
      {children}
    </section>
  );
}
