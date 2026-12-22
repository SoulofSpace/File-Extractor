import React from 'react';

/** The 3D icons in public/icons (the same set as the Sarah Organics dashboard). */
export type Icon3DName =
  | 'back-black' | 'bag-white' | 'cart-white' | 'bell-white' | 'boy-white' | 'calendar-white' | 'call-only-black' | 'call-only-white'
  | 'chat-text-white' | 'clock-white' | 'file-text-black' | 'file-text-white' | 'flag-white' | 'gift-box-white'
  | 'lab-white' | 'location-black' | 'location-white' | 'map-pin-black' | 'map-pin-white' | 'moon-black'
  | 'notebook-white' | 'play-black' | 'play-white' | 'setting-white' | 'sun-black' | 'sunrise-black' | 'sunset-black'
  | 'target-black' | 'tea-cup-black' | 'tick-black' | 'tick-white' | 'tools-white' | 'travel-white';

/** A 3D icon. With `float` it gently bobs. Decorative: the text beside it says what it is. */
export const Icon3D: React.FC<{ name: Icon3DName; size?: number; float?: boolean; className?: string }> = ({
  name,
  size = 40,
  float,
  className,
}) => (
  <img
    src={`/icons/${name}.png`}
    alt=""
    aria-hidden
    width={size}
    height={size}
    draggable={false}
    className={['shrink-0 select-none', float ? 'icon-float' : '', className || ''].filter(Boolean).join(' ')}
    style={{ width: size, height: size }}
  />
);

/** A dark rounded square holding a white 3D icon (black icons are turned white), used by page and section titles. */
export const IconSquare: React.FC<{ name: Icon3DName; small?: boolean }> = ({ name, small }) => (
  <span className={`icon-square${small ? ' sm' : ''}`}>
    <Icon3D name={name} size={small ? 30 : 32} className={name.endsWith('-black') ? 'invert' : ''} />
  </span>
);

/** Good morning / afternoon / evening by the local hour, with its icon. */
export function greetingNow(): { hello: string; icon: Icon3DName } {
  const h = new Date().getHours();
  if (h < 12) return { hello: 'Good morning', icon: 'sunrise-black' };
  if (h < 17) return { hello: 'Good afternoon', icon: 'sun-black' };
  return { hello: 'Good evening', icon: 'sunset-black' };
}
