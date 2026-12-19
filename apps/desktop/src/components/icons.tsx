import type { SVGProps } from "react";

/** Rounded stroke icons, 1.75 weight, drawn for 20px. */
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

export const IconBranch = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <circle cx="6" cy="5" r="1.8" />
    <circle cx="6" cy="15" r="1.8" />
    <circle cx="14" cy="7" r="1.8" />
    <path d="M6 6.8v6.4M14 8.8c0 3-3.2 3.2-6.6 4.6" />
  </Icon>
);

export const IconTerminal = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <rect x="2.75" y="4" width="14.5" height="12" rx="2.4" />
    <path d="m6 8.2 2.2 1.9L6 12M10.5 12.2h3.3" />
  </Icon>
);

export const IconDiff = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <path d="M5.5 3.5v6M2.5 6.5h6M11.5 6.5h6M3 14.5h6M11.2 11.5l4.8 4.8M16 11.5l-4.8 4.8" />
  </Icon>
);

export const IconPaperclip = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <path d="m15.6 9.6-5.4 5.5a3.4 3.4 0 0 1-4.8-4.8l5.9-6a2.3 2.3 0 0 1 3.2 3.3l-5.8 5.9a1.1 1.1 0 0 1-1.6-1.6l5.1-5.2" />
  </Icon>
);

export const IconPlug = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <path d="M7.5 3v3.5M12.5 3v3.5M5 6.5h10v2.3a5 5 0 0 1-10 0V6.5ZM10 13.8V17" />
  </Icon>
);

export const IconSearch = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <circle cx="9" cy="9" r="5" />
    <path d="m12.8 12.8 3.7 3.7" />
  </Icon>
);

export const IconArchive = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <rect x="3" y="4" width="14" height="3.6" rx="1.2" />
    <path d="M4.3 7.6v6.6c0 1 .8 1.8 1.8 1.8h7.8c1 0 1.8-.8 1.8-1.8V7.6M8.2 10.8h3.6" />
  </Icon>
);

export const IconMore = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <circle cx="5" cy="10" r=".9" fill="currentColor" />
    <circle cx="10" cy="10" r=".9" fill="currentColor" />
    <circle cx="15" cy="10" r=".9" fill="currentColor" />
  </Icon>
);

export const IconSun = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <circle cx="10" cy="10" r="3.4" />
    <path d="M10 2.8v1.6M10 15.6v1.6M2.8 10h1.6M15.6 10h1.6M4.9 4.9 6 6M14 14l1.1 1.1M4.9 15.1 6 14M14 6l1.1-1.1" />
  </Icon>
);

export const IconCrescent = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <path d="M15.8 12.4A6.6 6.6 0 0 1 7.6 4.2a6.6 6.6 0 1 0 8.2 8.2Z" />
  </Icon>
);

export const IconClose = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <path d="m5.5 5.5 9 9M14.5 5.5l-9 9" />
  </Icon>
);

export const IconShield = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <path d="M10 2.8 4.2 5v4.4c0 3.6 2.4 6.5 5.8 7.8 3.4-1.3 5.8-4.2 5.8-7.8V5L10 2.8Z" />
  </Icon>
);

export const IconFile = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <path d="M5.5 2.8h5.8l3.7 3.7v9.2c0 .8-.7 1.5-1.5 1.5h-8c-.8 0-1.5-.7-1.5-1.5V4.3c0-.8.7-1.5 1.5-1.5Z" />
    <path d="M11 2.8v4h4" />
  </Icon>
);

export const IconPencil = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <path d="M12.8 4.2a1.9 1.9 0 0 1 2.7 2.7l-8.3 8.3-3.4.7.7-3.4 8.3-8.3Z" />
  </Icon>
);

export const IconTrash = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <path d="M4 5.8h12M8 5.8V4.3c0-.5.4-.8.8-.8h2.4c.4 0 .8.3.8.8v1.5M5.5 5.8l.7 9.8c0 .8.7 1.4 1.5 1.4h4.6c.8 0 1.5-.6 1.5-1.4l.7-9.8" />
  </Icon>
);

export const IconRefresh = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <path d="M15.6 8.2A5.8 5.8 0 0 0 5 6.3M4.4 11.8A5.8 5.8 0 0 0 15 13.7" />
    <path d="M4.6 3.6v3h3M15.4 16.4v-3h-3" />
  </Icon>
);

export const IconCopy = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <rect x="7" y="7" width="9.5" height="9.5" rx="2" />
    <path d="M13 7V5c0-1.1-.9-2-2-2H5c-1.1 0-2 .9-2 2v6c0 1.1.9 2 2 2h2" />
  </Icon>
);

export const IconGlobe = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <circle cx="10" cy="10" r="7" />
    <path d="M3 10h14M10 3c2 2 2.8 4.4 2.8 7S12 15 10 17c-2-2-2.8-4.4-2.8-7S8 5 10 3Z" />
  </Icon>
);

export const IconEye = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <path d="M2.5 10s2.7-5 7.5-5 7.5 5 7.5 5-2.7 5-7.5 5-7.5-5-7.5-5Z" />
    <circle cx="10" cy="10" r="2.2" />
  </Icon>
);

export const IconSparkle = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <path d="M10 3.2c.5 3.3 1.8 4.7 5 5.2-3.2.6-4.5 1.9-5 5.2-.5-3.3-1.8-4.6-5-5.2 3.2-.5 4.5-1.9 5-5.2Z" />
  </Icon>
);

export const IconDownload = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <path d="M10 3.5v9M6 8.8l4 3.7 4-3.7M4.5 16h11" />
  </Icon>
);

export const IconSettings = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <circle cx="10" cy="10" r="2.4" />
    <path d="M10 2.8v1.9M10 15.3v1.9M17.2 10h-1.9M4.7 10H2.8M15.1 4.9l-1.35 1.35M6.25 13.75 4.9 15.1M15.1 15.1l-1.35-1.35M6.25 6.25 4.9 4.9" />
    <circle cx="10" cy="10" r="5.3" />
  </Icon>
);

export const IconGauge = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <path d="M3.6 14.2a7 7 0 1 1 12.8 0" />
    <path d="m10 11.2 3-3.6" />
    <circle cx="10" cy="11.6" r="1.1" fill="currentColor" stroke="none" />
  </Icon>
);

export const IconHome = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <path d="M3.8 9.2 10 4l6.2 5.2M5.6 8v7.6h8.8V8" />
  </Icon>
);
