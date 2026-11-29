import { useEffect, useState } from 'react';
import { UserRound } from 'lucide-react';
import { isManagedAvatar, loadAvatar } from '../api/avatar';
import { memberInitials, type AuthorSummary } from '../api/members';
import { ProfileAvatar } from './ProfileAvatar';

export function MemberAvatar({
  member,
  accessToken,
  className,
  as,
  fallback,
}: {
  member: AuthorSummary;
  accessToken: string;
  className: string;
  as?: 'div' | 'span';
  fallback?: React.ReactNode;
}) {
  const { id, avatarUrl: reference } = member;
  const [photo, setPhoto] = useState<{
    id: string;
    reference: string;
    accessToken: string;
    src: string;
  }>();

  useEffect(() => {
    if (!reference || !isManagedAvatar(reference)) return;
    const controller = new AbortController();
    let src: string | undefined;
    void loadAvatar(accessToken, controller.signal, id)
      .then((blob) => {
        if (controller.signal.aborted) return;
        src = URL.createObjectURL(blob);
        setPhoto({ id, reference, accessToken, src });
      })
      .catch(() => {
        // The member's identity remains visible through their initials.
      });
    return () => {
      controller.abort();
      if (src) URL.revokeObjectURL(src);
    };
  }, [accessToken, id, reference]);

  return (
    <ProfileAvatar
      as={as}
      className={className}
      avatarUrl={
        reference && /^https?:\/\//i.test(reference) ? reference : undefined
      }
      imageSrc={
        photo?.id === id &&
        photo.reference === reference &&
        photo.accessToken === accessToken
          ? photo.src
          : undefined
      }
      fallback={fallback ?? (memberInitials(member) || <UserRound />)}
    />
  );
}
