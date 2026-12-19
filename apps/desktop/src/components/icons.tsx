import type { SVGProps } from "react";

/** Icônes au trait arrondi, épaisseur 1.75, dessinées pour 20px. */
function Icon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    />
  );
}

export const IconSend = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <path d="M10 15.5V4.5M5.5 9 10 4.5 14.5 9" />
  </Icon>
);

export const IconStop = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <rect x="6" y="6" width="8" height="8" rx="1.6" fill="currentColor" stroke="none" />
  </Icon>
);

export const IconPlus = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <path d="M10 4.5v11M4.5 10h11" />
  </Icon>
);

export const IconChevron = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <path d="m6.5 8 3.5 3.5L13.5 8" />
  </Icon>
);

export const IconCheck = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <path d="m5 10.5 3.2 3L15 6.5" />
  </Icon>
);

export const IconFolder = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <path d="M3 6.2c0-.9.7-1.7 1.7-1.7h3l1.6 1.8h6c.9 0 1.7.8 1.7 1.7v6.3c0 .9-.8 1.7-1.7 1.7H4.7c-1 0-1.7-.8-1.7-1.7V6.2Z" />
  </Icon>
);

export const IconTool = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <path d="M4.5 6.5 8 10l-3.5 3.5M10 14h5.5" />
  </Icon>
);

export const IconAlert = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <path d="M10 6.5v4.2M10 13.6v.1" />
    <circle cx="10" cy="10" r="7" />
  </Icon>
);
