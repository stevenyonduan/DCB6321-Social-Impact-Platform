import { useEffect, useState } from 'react';
import { loadOpportunityImage, opportunityWebUrl } from '../api/opportunities';

export type OpportunityImageProps = {
  eventId: string;
  imageUrl: string | null | undefined;
  accessToken: string;
  className?: string;
};

export function OpportunityImage({
  eventId,
  imageUrl,
  accessToken,
  className,
}: OpportunityImageProps) {
  const externalUrl = opportunityWebUrl(imageUrl ?? null)?.href;
  const [loaded, setLoaded] = useState<{
    eventId: string;
    reference: string;
    token: string;
    src: string;
  }>();
  const managed = Boolean(
    imageUrl && /^[\w-]+\/events\/[a-f0-9-]+\.(jpg|png)$/.test(imageUrl),
  );

  useEffect(() => {
    if (!managed || !imageUrl) return;
    const controller = new AbortController();
    let src: string | undefined;

    void loadOpportunityImage(eventId, accessToken, controller.signal)
      .then((image) => {
        if (!image || controller.signal.aborted) return;
        src = URL.createObjectURL(image);
        setLoaded({ eventId, reference: imageUrl, token: accessToken, src });
      })
      .catch(() => {
        // A photo failure leaves the opportunity details available.
      });

    return () => {
      controller.abort();
      if (src) URL.revokeObjectURL(src);
    };
  }, [eventId, imageUrl, accessToken, managed]);

  const src =
    externalUrl ??
    (loaded?.eventId === eventId &&
    loaded.reference === imageUrl &&
    loaded.token === accessToken
      ? loaded.src
      : undefined);
  if (!src) return null;

  return (
    <img
      key={src}
      src={src}
      className={className}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={(event) => {
        event.currentTarget.hidden = true;
      }}
    />
  );
}
