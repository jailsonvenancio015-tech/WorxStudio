import React from 'react';
import { isSafeGradientCss, normalizeAvatarShape } from '../lib/domain';
import type { AvatarShape, ImageAdjust } from '../lib/domain';

interface UserAvatarProps {
  name: string;
  avatar?: string;
  shape?: AvatarShape;
  adjust?: ImageAdjust;
  color?: string;
  size?: number;
  className?: string;
}

export function getAvatarShapeStyle(shape?: AvatarShape): {
  radiusClass: string;
  clipPath?: string;
} {
  const normalized = normalizeAvatarShape(shape);
  switch (normalized) {
    case 'squircle':
      return { radiusClass: 'rounded-[28%]' };
    case 'rounded':
      return { radiusClass: 'rounded-xl' };
    case 'hex':
      return {
        radiusClass: '',
        clipPath: 'polygon(50% 0%, 95% 25%, 95% 75%, 50% 100%, 5% 75%, 5% 25%)',
      };
    case 'circle':
    default:
      return { radiusClass: 'rounded-full' };
  }
}

export const UserAvatar: React.FC<UserAvatarProps> = ({
  name,
  avatar,
  shape = 'circle',
  adjust,
  color = '#60A5FA',
  size = 32,
  className = '',
}) => {
  const initial = (name || '?').trim().charAt(0).toUpperCase() || '?';
  const zoom = adjust?.zoom ?? 1;
  const x = adjust?.x ?? 50;
  const y = adjust?.y ?? 50;
  const shapeInfo = getAvatarShapeStyle(shape);
  const isGradient = Boolean(avatar && isSafeGradientCss(avatar));

  return (
    <div
      style={{
        width: size,
        height: size,
        backgroundColor: avatar ? 'transparent' : `${color}26`,
        borderColor: shapeInfo.clipPath ? 'transparent' : `${color}66`,
        color,
        clipPath: shapeInfo.clipPath,
      }}
      className={`${shapeInfo.radiusClass} overflow-hidden border flex items-center justify-center shrink-0 font-semibold select-none relative ${className}`}
    >
      {avatar ? (
        isGradient ? (
          <div
            aria-label={name}
            className="w-full h-full"
            style={{
              backgroundImage: avatar,
              backgroundSize: `${Math.round(zoom * 100)}% ${Math.round(zoom * 100)}%`,
              backgroundPosition: `${x}% ${y}%`,
              backgroundRepeat: 'no-repeat',
            }}
          />
        ) : (
          <img
            src={avatar}
            alt={name}
            className="w-full h-full object-cover"
            style={{
              objectPosition: `${x}% ${y}%`,
              transform: `scale(${zoom})`,
              transformOrigin: `${x}% ${y}%`,
            }}
          />
        )
      ) : (
        <span style={{ fontSize: Math.max(10, Math.round(size * 0.42)) }}>{initial}</span>
      )}
    </div>
  );
};
