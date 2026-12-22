import React, { useEffect, useState } from 'react';
import { Image } from 'react-native';
import {
  getCachedAvatarUriSync,
  normalizePhotoUri,
  resolveAndCacheAvatarUri
} from '../../utils/avatarCache';

const DEFAULT_SENTINEL_LOGO = require('../../../assets/LOGO_SENTINEL.png');

export const CachedAvatarImage = React.memo(function CachedAvatarImage({
  uri,
  fallbackUri = '',
  style,
  resizeMode = 'cover',
  fallbackResizeMode = 'contain'
}) {
  const targetPrimary = normalizePhotoUri(uri);
  const targetFallback = normalizePhotoUri(fallbackUri);
  const effectiveTarget = targetPrimary || targetFallback;

  const [resolvedSrc, setResolvedSrc] = useState(() =>
    effectiveTarget ? getCachedAvatarUriSync(effectiveTarget) || effectiveTarget : ''
  );
  const [failedPrimary, setFailedPrimary] = useState(false);
  const [failedFallback, setFailedFallback] = useState(false);

  useEffect(() => {
    setFailedPrimary(false);
    setFailedFallback(false);

    if (!effectiveTarget) {
      setResolvedSrc('');
      return undefined;
    }

    const syncHit = getCachedAvatarUriSync(effectiveTarget);
    if (syncHit) {
      setResolvedSrc(syncHit);
      return undefined;
    }

    setResolvedSrc(effectiveTarget);
    let cancelled = false;
    resolveAndCacheAvatarUri(effectiveTarget).then((cachedUri) => {
      if (!cancelled && cachedUri) {
        setResolvedSrc(cachedUri);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [effectiveTarget]);

  useEffect(() => {
    if (!failedPrimary || !targetFallback || targetFallback === targetPrimary) return undefined;
    const syncFallback = getCachedAvatarUriSync(targetFallback);
    if (syncFallback) {
      setResolvedSrc(syncFallback);
      return undefined;
    }
    setResolvedSrc(targetFallback);
    let cancelled = false;
    resolveAndCacheAvatarUri(targetFallback).then((cachedUri) => {
      if (!cancelled && cachedUri) {
        setResolvedSrc(cachedUri);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [failedPrimary, targetFallback, targetPrimary]);

  const showSentinelLogo =
    !effectiveTarget ||
    (failedPrimary && (!targetFallback || targetFallback === targetPrimary || failedFallback));

  if (showSentinelLogo || !resolvedSrc) {
    return (
      <Image
        source={DEFAULT_SENTINEL_LOGO}
        style={style}
        resizeMode={fallbackResizeMode}
      />
    );
  }

  return (
    <Image
      source={{ uri: resolvedSrc }}
      style={style}
      resizeMode={resizeMode}
      onError={() => {
        if (!failedPrimary) {
          setFailedPrimary(true);
        } else {
          setFailedFallback(true);
        }
      }}
    />
  );
});

export default CachedAvatarImage;
