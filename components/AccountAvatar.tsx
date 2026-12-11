import { identityPalette, seedFromString } from "@/lib/cover-art";

/** The name shown for an account: its name, else the start of its address. */
export const accountName = (email: string, name: string) => name || email.split("@")[0] || "you";

/**
 * The account's square: the same colour and initial as the avatar on
 * /account, so it reads as "you" wherever it appears.
 */
export function AccountAvatar({ email, name, className }: { email: string; name: string; className?: string }) {
  const [a, b] = identityPalette(seedFromString(email));
  return (
    <span
      aria-hidden
      className={`grid shrink-0 place-items-center rounded-md font-display font-bold text-white uppercase ${className ?? "size-6 text-[11px]"}`}
      style={{ background: `linear-gradient(135deg, ${a}, ${b})` }}
    >
      {/* Array.from splits by code point, so an emoji initial stays whole. */}
      {Array.from(accountName(email, name))[0] ?? "?"}
    </span>
  );
}
