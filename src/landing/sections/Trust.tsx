import type { ReactNode } from "react";
import { Handshake, HardDrive, LockOpen, Timer } from "lucide-react";
import { useI18n } from "../i18n";

export function Trust() {
  const { t } = useI18n();
  const cards: Array<{ icon: ReactNode; title: string; body: string }> = [
    { icon: <Handshake size={22} />, title: t("trust.ai.title"), body: t("trust.ai.body") },
    { icon: <HardDrive size={22} />, title: t("trust.storage.title"), body: t("trust.storage.body") },
    { icon: <LockOpen size={22} />, title: t("trust.open.title"), body: t("trust.open.body") },
    { icon: <Timer size={22} />, title: t("trust.seal.title"), body: t("trust.seal.body") },
  ];

  return (
    <section className="lp-section" id="trust">
      <p className="lp-eyebrow">Trust</p>
      <h2 className="lp-h2" style={{ marginTop: "0.5rem" }}>
        {t("trust.heading")}
      </h2>
      <p className="lp-lead">{t("trust.sub")}</p>

      <div className="lp-grid-4">
        {cards.map((card) => (
          <article key={card.title} className="lp-card">
            <span className="lp-card-icon" aria-hidden="true">
              {card.icon}
            </span>
            <h3>{card.title}</h3>
            <p>{card.body}</p>
          </article>
        ))}
      </div>
    </section>
  );
}
