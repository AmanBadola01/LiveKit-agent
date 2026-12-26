"use client";
// AuthScreen: live video backdrop shared by every auth page (login, signup,
// forgot-password). Renders the artwork fixed behind a content layer.
import { useEffect, useRef } from "react";
import styles from "./AuthScreen.module.css";

// Live background: same artwork as the new frontend hero (remote URLs, never localised).
const BG_VIDEO_URL =
  "https://d8j0ntlcm91z4.cloudfront.net/user_38xzZboKViGWJOttwIXH07lWA1P/hf_20260912_104303_0c6d60b2-9353-408e-9449-585108a22fb5.mp4";
const BG_POSTER_URL =
  "https://d2ol7oe51mr4n9.cloudfront.net/user_38xzZboKViGWJOttwIXH07lWA1P/130837c4-0244-4f37-9c61-8d801d93fd29.jpg";

// AuthScreen plays the backdrop and pauses it for reduced-motion users.
export function AuthScreen({ children }: { children: React.ReactNode }) {
  const videoRef = useRef<HTMLVideoElement>(null);

  // Pause the artwork when the OS asks for reduced motion (CSS can't reach video).
  useEffect(() => {
    const video = videoRef.current;
    const query = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!video || !query) return;
    const sync = () => {
      if (query.matches) video.pause();
      else void video.play().catch(() => {});
    };
    sync();
    if (query.addEventListener) query.addEventListener("change", sync);
    else query.addListener(sync);
    return () => {
      if (query.removeEventListener) query.removeEventListener("change", sync);
      else query.removeListener(sync);
    };
  }, []);

  return (
    <>
      <video
        ref={videoRef}
        className={styles.video}
        autoPlay
        muted
        loop
        playsInline
        preload="auto"
        aria-hidden="true"
        poster={BG_POSTER_URL}
        src={BG_VIDEO_URL}
      />
      <div className={styles.veil} aria-hidden="true" />
      <div className={styles.above}>{children}</div>
    </>
  );
}
