import { ApiError, apiFetch, isProfile, request } from './auth';
import {
  exceedsUploadImageDimensions,
  imageTypes,
  maxImageBytes,
  resizeUploadImage,
} from './imageFiles';

const avatarPath = '/users/me/avatar';
const normalizedAvatarEdge = 1024;
const managedReference =
  /^[a-z\d_-]{1,100}\/avatars\/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\/[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}\.(?:jpg|png)$/i;

export function isManagedAvatar(value?: string | null) {
  return !!value && managedReference.test(value);
}

export async function loadAvatar(
  accessToken: string,
  signal: AbortSignal,
  memberId?: string,
) {
  const response = await apiFetch(
    memberId ? `/users/${encodeURIComponent(memberId)}/avatar` : avatarPath,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: [...imageTypes, 'application/json'].join(', '),
      },
    },
    signal,
  );
  if (!response.ok)
    throw new ApiError(
      response.status,
      response.status === 401 ? 'UNAUTHORIZED' : 'AVATAR_UNAVAILABLE',
    );

  const image = await response.blob();
  if (
    !imageTypes.includes(image.type) ||
    !image.size ||
    image.size > maxImageBytes
  )
    throw new ApiError(response.status, 'INVALID_RESPONSE');
  return image;
}

function sendAvatar(
  file: File | null,
  accessToken: string,
  signal: AbortSignal,
) {
  const body = file ? new FormData() : undefined;
  if (file && body) body.append('image', file);
  return request(
    avatarPath,
    {
      method: file ? 'PUT' : 'DELETE',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
      body,
    },
    isProfile,
    signal,
  );
}

export async function updateAvatar(
  photo: { file: File; image: HTMLImageElement } | null,
  accessToken: string,
  signal: AbortSignal,
) {
  if (!photo) return sendAvatar(null, accessToken, signal);
  const { file, image } = photo;
  if (!exceedsUploadImageDimensions(image)) {
    try {
      return await sendAvatar(file, accessToken, signal);
    } catch (error) {
      // Only retry a definite rejection. A timeout may already have saved the photo.
      if (!(
        error instanceof ApiError &&
        error.status === 415 &&
        error.code === 'INVALID_IMAGE'
      ))
        throw error;
    }
  }

  signal.throwIfAborted();
  const normalized = await resizeUploadImage(image, file, normalizedAvatarEdge);
  if (!normalized) throw new ApiError(415, 'AVATAR_PREPARATION_FAILED');
  signal.throwIfAborted();
  return sendAvatar(normalized, accessToken, signal);
}
