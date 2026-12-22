import React, { useEffect, useRef, useState } from 'react';

const FRAME_MS = 1000 / 30; // about 30 frames a second is plenty for a slow background

/**
 * The 3D background behind the page: slowly turning documents, folders and photos.
 * It never takes clicks, pauses while the window is hidden, draws one still frame for reduced motion,
 * and leaves the plain grey backdrop if WebGL can't start. `sparse` keeps the objects to the corners.
 */
export const SceneBackground: React.FC<{ sparse?: boolean; animate?: boolean }> = ({ sparse = false, animate = true }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    let raf = 0;
    let cleanup = () => {};

    // three is loaded after the page is up, so it never delays the first paint.
    Promise.all([import('three'), import('../../lib/file-scene')])
      .then(([THREE, { createFileScene }]) => {
        if (cancelled) return;
        const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
        // The layer sits beside the menu, so it is drawn at its own size, not the window's.
        const box = () => canvas.parentElement!.getBoundingClientRect();
        const scene = createFileScene(renderer, box().width, box().height, { sparse });
        const still = window.matchMedia('(prefers-reduced-motion: reduce)');

        let last = 0;
        const tick = (now: number) => {
          raf = requestAnimationFrame(tick);
          if (now - last < FRAME_MS) return;
          last = now;
          scene.frame(now / 1000);
        };
        const start = () => {
          cancelAnimationFrame(raf);
          if (document.hidden || still.matches || !animate) scene.frame(performance.now() / 1000);
          else raf = requestAnimationFrame(tick);
        };
        const onResize = () => {
          scene.resize(box().width, box().height);
          scene.frame(performance.now() / 1000);
        };

        document.addEventListener('visibilitychange', start);
        still.addEventListener('change', start);
        window.addEventListener('resize', onResize);
        start();
        setShown(true);
        cleanup = () => {
          cancelAnimationFrame(raf);
          document.removeEventListener('visibilitychange', start);
          still.removeEventListener('change', start);
          window.removeEventListener('resize', onResize);
          scene.dispose();
        };
      })
      .catch(() => undefined); // no WebGL: the grey backdrop stays

    return () => {
      cancelled = true;
      cleanup();
    };
  }, [sparse, animate]);

  return (
    <div aria-hidden className="scene-layer pointer-events-none fixed inset-y-0 right-0 -z-10 bg-linear-to-b from-gray-50 via-gray-100 to-gray-50">
      <canvas
        ref={canvasRef}
        className={'h-full w-full transition-opacity duration-1000 ease-out ' + (shown ? 'opacity-70' : 'opacity-0')}
      />
    </div>
  );
};
