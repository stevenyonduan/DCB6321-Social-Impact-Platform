import type { ReactNode } from 'react';
import { isMemberPage } from '../navigation';
import { PageLink } from './PageLink';

export function MemberNameLink({
  id,
  own = false,
  children,
}: {
  id: string;
  own?: boolean;
  children: ReactNode;
}) {
  const route = `members/${id}`;
  const page = own ? 'profile' : isMemberPage(route) ? route : undefined;
  return page ? (
    <PageLink className="profile-name-link" page={page}>
      {children}
    </PageLink>
  ) : (
    <>{children}</>
  );
}
