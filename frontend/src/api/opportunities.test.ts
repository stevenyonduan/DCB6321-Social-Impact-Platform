// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import {
  publishOpportunity,
  type PublishOpportunityInput,
} from './opportunities';

const organizationId = 'organization';
const input: PublishOpportunityInput = {
  title: 'Trail cleanup',
  description: 'Pick up litter along the trail.',
  location: 'Atlanta',
  eventStart: '2027-01-10T14:00:00Z',
  eventEnd: '2027-01-10T17:00:00Z',
  imageUrl: null,
  registrationType: 'INTERNAL',
  registrationUrl: null,
};

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each([
  { width: 6000, height: 4000, rejectOriginal: false, resizedHeight: 1365 },
  { width: 9000, height: 900, rejectOriginal: false, resizedHeight: 205 },
  { width: 3000, height: 1500, rejectOriginal: true, resizedHeight: 1024 },
])(
  'prepares a JPEG with dimensions $width × $height for publishing',
  async ({ width, height, rejectOriginal, resizedHeight }) => {
    const file = new File(['original bytes'], 'park.jpg', {
      type: 'image/jpeg',
    });
    const preview = document.createElement('img');
    Object.defineProperties(preview, {
      naturalWidth: { value: width },
      naturalHeight: { value: height },
    });
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage,
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(
      (callback, type) => callback(new Blob(['resized'], { type })),
    );
    const fetch = vi.fn<typeof globalThis.fetch>();
    vi.stubGlobal('fetch', fetch);
    if (rejectOriginal)
      fetch.mockResolvedValueOnce(json({ code: 'INVALID_IMAGE' }, 415));
    fetch.mockResolvedValueOnce(
      json(
        {
          ...input,
          id: 'event',
          organizationId,
          creatorId: 'manager',
          createdAt: '2026-12-01T00:00:00Z',
        },
        201,
      ),
    );

    await publishOpportunity(
      organizationId,
      input,
      'token',
      new AbortController().signal,
      { file, preview },
    );

    const uploads = fetch.mock.calls.map(([, options]) =>
      (options?.body as FormData).get('image'),
    );
    expect(uploads).toHaveLength(rejectOriginal ? 2 : 1);
    if (rejectOriginal) expect(uploads[0]).toBe(file);
    expect(uploads.at(-1)).toMatchObject({
      name: 'park.jpg',
      type: 'image/jpeg',
      size: 'resized'.length,
    });
    expect(drawImage).toHaveBeenCalledExactlyOnceWith(
      preview,
      0,
      0,
      2048,
      resizedHeight,
    );
  },
);
