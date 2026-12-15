"use client";

import { useEffect, useRef, type CSSProperties } from "react";
import { createCoreMaterial } from "./coreMaterial";
import "./nexus-core.css";

// Two tilted orbital planes. Each near half passes in front of the glass.
function Orbits({ front }: { front: boolean }) {
  const sweep = front ? 0 : 1;
  return (
    <svg className={front ? "orbit near" : "orbit far"} viewBox="-500 -270 1000 540" fill="none">
      <g transform="rotate(-14)">
        <path d={`M-424 0 A424 132 0 0 ${sweep} 424 0`} />
        <path d={`M-443 0 A443 144 0 0 ${sweep} 443 0`} strokeDasharray="1 9" strokeLinecap="round" />
        <circle cx="-424" r="4" />
        <circle cx="424" r="3" />
      </g>
      <g transform="rotate(23)">
        <path d={`M-355 0 A355 150 0 0 ${sweep} 355 0`} />
        <circle cx="355" r="5" />
      </g>
    </svg>
  );
}

const beads = [
  // x/y offsets from the center, diameter, depth
  [-356, 142, 94, 1],
  [330, -166, 71, .8],
  [276, 193, 50, .75],
  [-242, -190, 33, .6],
  [441, 35, 17, .45],
  [-437, -51, 12, .3],
  [200, -223, 10, .25],
  [-192, 213, 13, .5],
];

export default function NexusCore({
  animated = false,
  paused = false,
  tone = 0,
}: {
  animated?: boolean;
  paused?: boolean;
  tone?: number;
}) {
  const root = useRef<HTMLDivElement>(null);
  const lens = useRef<HTMLCanvasElement>(null);
  const isPaused = useRef(paused);
  const invalidate = useRef<(() => void) | null>(null);

  useEffect(() => {
    isPaused.current = paused;
    invalidate.current?.();
  }, [paused]);

  useEffect(() => {
    const node = root.current;
    const canvas = lens.current;
    if (!node || !canvas) return;

    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    let material: ReturnType<typeof createCoreMaterial> = null;
    let frame = 0, last = 0, elapsed = 0;
    let x = 0, y = 0, targetX = 0, targetY = 0;
    let drag: { id: number; x: number; y: number } | undefined;
    let visible = false;
    function request() {
      if (visible && !frame && !document.hidden) frame = requestAnimationFrame(paint);
    }
    function paint(now: number) {
      frame = 0;
      if (!visible || document.hidden) return;
      const moving = !motion.matches && !isPaused.current;
      if (moving && now - last < 1000 / 40) {
        request();
        return;
      }
      const dt = Math.min((now - last) / 1000, .06);
      last = now;
      if (moving) elapsed += dt;
      const easing = moving ? 1 - Math.exp(-8 * dt) : 1;
      x += (targetX - x) * easing;
      y += (targetY - y) * easing;
      node!.style.setProperty("--yaw", String(x));
      node!.style.setProperty("--pitch", String(y));
      material?.draw(elapsed, x, y);
      if (moving) request();
    }
    function onPointerDown(event: PointerEvent) {
      if (motion.matches || event.button !== 0 || !event.isPrimary) return;
      node!.setPointerCapture(event.pointerId);
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    }
    function onPointerMove(event: PointerEvent) {
      if (motion.matches) return;
      if (drag?.id === event.pointerId) {
        targetX += (event.clientX - drag.x) * .009;
        targetY += (event.clientY - drag.y) * .009;
        drag.x = event.clientX;
        drag.y = event.clientY;
      } else if (!drag && event.pointerType === "mouse" && !isPaused.current) {
        const rect = node!.getBoundingClientRect();
        targetX = (event.clientX - rect.left - rect.width / 2) / rect.width * .7;
        targetY = (event.clientY - rect.top - rect.height / 2) / rect.height * .6;
      }
      request();
    }
    function release() {
      drag = undefined;
      if (!isPaused.current) targetX = targetY = 0;
    }
    function prepare() {
      material = createCoreMaterial(canvas!);
      request();
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      request();
    });
    observer.observe(node);
    canvas.width = canvas.height = Math.min(900, Math.ceil(Math.min(innerWidth, innerHeight) * .44 * devicePixelRatio));
    prepare();
    invalidate.current = request;
    node.addEventListener("pointerdown", onPointerDown);
    node.addEventListener("pointermove", onPointerMove);
    node.addEventListener("lostpointercapture", release);
    node.addEventListener("pointerleave", release);
    motion.addEventListener("change", request);
    document.addEventListener("visibilitychange", request);
    canvas.addEventListener("webglcontextrestored", prepare);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      material?.dispose();
      invalidate.current = null;
      node.removeEventListener("pointerdown", onPointerDown);
      node.removeEventListener("pointermove", onPointerMove);
      node.removeEventListener("lostpointercapture", release);
      node.removeEventListener("pointerleave", release);
      motion.removeEventListener("change", request);
      document.removeEventListener("visibilitychange", request);
      canvas.removeEventListener("webglcontextrestored", prepare);
    };
  }, [animated]);

  return (
    <div
      ref={root}
      className="core-art"
      data-live={animated}
      data-paused={paused}
      data-tone={tone}
      aria-hidden="true"
    >
      <Orbits front={false} />
      <div className="core-body pearl">
        {animated && <canvas ref={lens} />}
      </div>
      <Orbits front />
      {beads.map(([dx, dy, size, depth], index) => (
        <div
          key={index}
          className="core-satellite"
          style={{
            "--dx": `${dx / 10}%`,
            "--dy": `${dy / 5.4}%`,
            "--size": `${size / 10}%`,
            "--depth": depth,
            "--delay": `${-index * 1.7}s`,
          } as CSSProperties}
        >
          <div className="pearl" />
        </div>
      ))}
    </div>
  );
}
