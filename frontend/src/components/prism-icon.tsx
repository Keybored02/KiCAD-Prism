import icon from "@/assets/branding/kicad-prism/kicad-prism-icon.svg";

/** Prism's own icon, at the size and place of any other. */
export function PrismIcon({ className }: { className?: string }) {
    return <img src={icon} alt="" className={className} />;
}
