"use client";

import { marketingHomeUrl } from "@/lib/landing";
import styles from "./EditorialLogin.module.css";

/** Split ink + paper shell shared by the editorial login screen. */
export function EditorialLoginLayout({ children }: { children: React.ReactNode }) {
  const homeHref = marketingHomeUrl();

  return (
    <div className={styles.page}>
      <aside className={styles.brand} aria-label="Vocari">
        <div className={styles.brandTop}>
          <a href={homeHref} className={styles.wordmark}>
            <span className={styles.wordmarkSerif}>Vocari</span>
            <span className={styles.wordmarkMono}>Journal</span>
          </a>
          <span className={styles.issueLabel}>Issue 01</span>
        </div>

        <div className={styles.brandMid}>
          <div className={styles.rings} aria-hidden="true">
            <svg viewBox="0 0 160 160" fill="none" className={styles.rings} width="160" height="160">
              <circle cx="80" cy="80" r="76" stroke="#A85A2A" strokeOpacity="0.24" strokeWidth="1" />
              <circle cx="80" cy="80" r="62" stroke="#A85A2A" strokeOpacity="0.36" strokeWidth="1" />
              <circle cx="80" cy="80" r="48" stroke="#A85A2A" strokeOpacity="0.52" strokeWidth="1.25" />
              <circle cx="80" cy="80" r="34" stroke="#D48455" strokeOpacity="0.72" strokeWidth="1.25" />
              <circle cx="80" cy="80" r="20" stroke="#D48455" strokeOpacity="0.9" strokeWidth="1.5" />
              <circle cx="80" cy="80" r="5" fill="#D48455" />
            </svg>
          </div>
          <h1 className={styles.brandHeadline}>Type it. Say it. Keep the thread.</h1>
        </div>

        <div className={styles.brandFoot}>
          <span>Text and voice journal</span>
          <span>Private by default</span>
        </div>
      </aside>

      <main className={styles.formPanel}>{children}</main>
    </div>
  );
}