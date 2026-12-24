// The mark of the program.
export const Logo = ({ size }: { size?: number }) => (
  <svg width={size ?? 22} height={size ?? 22} viewBox="0 0 32 32" aria-hidden="true">
    <rect width="32" height="32" rx="7" fill="#07111F" />
    <path d="M3 20 L9 20 L12 7 L16 25 L19 13 L22 20 L29 20" fill="none" stroke="#FF7A1A" strokeWidth="2.6" strokeLinejoin="round" strokeLinecap="round" />
  </svg>
);
