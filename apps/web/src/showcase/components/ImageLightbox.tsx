import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

/**
 * One image's placement in the viewer: `scale` about its centre, offset by `x`/`y` from there.
 * The offsets and the focus points below are measured from the container's centre, which keeps
 * the zoom maths free of the image's own rendered size.
 */
export interface ImageTransform {
  scale: number;
  x: number;
  y: number;
}

export const MIN_SCALE = 1;
export const MAX_SCALE = 4;
const DOUBLE_CLICK_SCALE = 2.5;

export function clampScale(scale: number): number {
  return Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale));
}

/** Scales to `nextScale` keeping the image point under `focus` (centre-relative) fixed. */
export function zoomAroundPoint(
  transform: ImageTransform,
  focus: { x: number; y: number },
  nextScale: number,
): ImageTransform {
  const scale = clampScale(nextScale);
  if (scale === transform.scale) {
    return transform;
  }
  const ratio = scale / transform.scale;
  return {
    scale,
    x: focus.x - (focus.x - transform.x) * ratio,
    y: focus.y - (focus.y - transform.y) * ratio,
  };
}

/** At fit size the image re-centres; zoomed in, its centre cannot be dragged off the screen. */
function clampToViewport(
  transform: ImageTransform,
  viewport: { width: number; height: number },
): ImageTransform {
  if (transform.scale <= MIN_SCALE) {
    return { scale: MIN_SCALE, x: 0, y: 0 };
  }
  const maxX = viewport.width / 2;
  const maxY = viewport.height / 2;
  return {
    ...transform,
    x: Math.max(-maxX, Math.min(maxX, transform.x)),
    y: Math.max(-maxY, Math.min(maxY, transform.y)),
  };
}

/**
 * A full-screen image viewer: wheel and pinch zoom, drag pan while zoomed, double-click toggles
 * the zoom, Escape, a click on the backdrop or the close control closes. The same gestures as
 * the app client's gallery viewer, for a pointer and a touch screen alike.
 */
export function ImageLightbox({
  src,
  alt,
  onClose,
}: {
  src: string;
  alt: string;
  onClose: () => void;
}) {
  const { t } = useTranslation('showcase');
  const [transform, setTransform] = useState<ImageTransform>({ scale: 1, x: 0, y: 0 });
  const transformRef = useRef(transform);
  const backdropRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<{ distance: number; scale: number } | null>(null);
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);
  const movedRef = useRef(false);

  const applyTransform = useCallback((next: ImageTransform) => {
    transformRef.current = next;
    setTransform(next);
  }, []);

  /** A client point as an offset from the backdrop's centre, with the viewport it was measured in. */
  const centreOffset = useCallback((clientX: number, clientY: number) => {
    const rect = backdropRef.current?.getBoundingClientRect();
    if (!rect) {
      return { x: 0, y: 0, viewport: { width: 0, height: 0 } };
    }
    return {
      x: clientX - (rect.left + rect.width / 2),
      y: clientY - (rect.top + rect.height / 2),
      viewport: { width: rect.width, height: rect.height },
    };
  }, []);

  const zoomAt = useCallback(
    (clientX: number, clientY: number, nextScale: number) => {
      const focus = centreOffset(clientX, clientY);
      applyTransform(
        clampToViewport(zoomAroundPoint(transformRef.current, focus, nextScale), focus.viewport),
      );
    },
    [applyTransform, centreOffset],
  );

  // Escape closes, and the page behind does not scroll while the viewer is up.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose]);

  // Wheel zoom needs a native, non-passive listener: React's root wheel listener is passive
  // and could not keep the page from scrolling under the zoom.
  useEffect(() => {
    const element = backdropRef.current;
    if (!element) {
      return undefined;
    }
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      zoomAt(
        event.clientX,
        event.clientY,
        transformRef.current.scale * Math.exp(-event.deltaY * 0.0015),
      );
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    lastPointerRef.current = { x: event.clientX, y: event.clientY };
    movedRef.current = false;
    if (pointersRef.current.size === 1) {
      pinchRef.current = null;
    } else if (pointersRef.current.size === 2) {
      pinchRef.current = { distance: 0, scale: transformRef.current.scale };
    }
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Capture unsupported here: gestures still track while the pointer stays over the viewer.
    }
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(event.pointerId)) {
      return;
    }
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    movedRef.current = true;
    const points = [...pointersRef.current.values()];
    if (points.length === 2) {
      const [first, second] = points;
      const distance = Math.hypot(first.x - second.x, first.y - second.y);
      if (pinchRef.current && distance > 0) {
        if (pinchRef.current.distance === 0) {
          pinchRef.current = { distance, scale: transformRef.current.scale };
        } else {
          zoomAt(
            (first.x + second.x) / 2,
            (first.y + second.y) / 2,
            (pinchRef.current.scale * distance) / pinchRef.current.distance,
          );
        }
      }
      lastPointerRef.current = second;
      return;
    }
    const last = lastPointerRef.current;
    lastPointerRef.current = { x: event.clientX, y: event.clientY };
    // Dragging only makes sense zoomed in; at fit size the image already shows everything.
    if (last && transformRef.current.scale > MIN_SCALE) {
      const focus = centreOffset(event.clientX, event.clientY);
      applyTransform(
        clampToViewport(
          {
            ...transformRef.current,
            x: transformRef.current.x + event.clientX - last.x,
            y: transformRef.current.y + event.clientY - last.y,
          },
          focus.viewport,
        ),
      );
    }
  };

  const endPointer = (event: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(event.pointerId);
    if (pointersRef.current.size < 2) {
      pinchRef.current = null;
    }
  };

  const onDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (transformRef.current.scale > MIN_SCALE) {
      applyTransform({ scale: MIN_SCALE, x: 0, y: 0 });
    } else {
      zoomAt(event.clientX, event.clientY, DOUBLE_CLICK_SCALE);
    }
  };

  const onBackdropClick = (event: React.MouseEvent<HTMLDivElement>) => {
    // A click that was really a drag or a pinch must not also close the viewer. The pointer
    // capture set on pointerdown retargets the click to the backdrop itself, so the target
    // cannot tell an image click from a backdrop one: the image's own rect can.
    if (movedRef.current) return;
    const rect = imgRef.current?.getBoundingClientRect();
    const onImage =
      !!rect &&
      event.clientX >= rect.left &&
      event.clientX <= rect.right &&
      event.clientY >= rect.top &&
      event.clientY <= rect.bottom;
    if (!onImage) {
      onClose();
    }
  };

  // Through a portal: the trigger usually sits inside a card whose image rules (a cropped
  // banner cover) would otherwise cascade into this viewer and crop the full image again.
  return createPortal(
    <div
      ref={backdropRef}
      className="image-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label={t('post.view_image')}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endPointer}
      onPointerCancel={endPointer}
      onDoubleClick={onDoubleClick}
      onClick={onBackdropClick}
    >
      <button
        type="button"
        className="image-lightbox-close"
        onClick={onClose}
        aria-label={t('post.close_image')}
      >
        ×
      </button>
      <img
        ref={imgRef}
        className="image-lightbox-image"
        src={src}
        alt={alt}
        draggable={false}
        style={{
          transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`,
        }}
      />
    </div>,
    document.body,
  );
}
