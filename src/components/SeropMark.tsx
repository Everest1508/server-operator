/** The Serop logo as SVG. Its three rack lights show sign-in progress: running while waiting, red on failure. */
export function SeropMark({ state = 'idle', className }: { state?: 'idle' | 'waiting' | 'error'; className?: string }) {
  return (
    <svg viewBox="-24 40 798 630" className={className} data-state={state} aria-hidden="true">
      <g fill="#e8edf3">
        <path d="M28 150 318 109q12-1 12 10v130q0 11-11 11H28C-30 250-30 160 28 150Z" />
        <path d="M28 289h290q12 0 12 11v96q0 11-12 11H28c-58-8-58-110 0-118Z" />
        <path d="M28 436h290q12 0 12 11v130q0 12-12 11L28 543c-58-10-58-97 0-107Z" />
        <path d="M356 118c0-50 45-82 95-66l260 98c25 9 39 26 39 50v308c0 24-14 38-39 47l-260 98c-50 18-95-16-95-66Z" />
      </g>
      {[203, 349, 492].map((y, i) => (
        <g key={y}>
          <circle className="serop-led" style={{ animationDelay: `${i * 0.25}s` }} cx="57" cy={y} r="22" />
          <circle fill="#0c2033" cx="122" cy={y} r="18" />
        </g>
      ))}
      <path fill="none" stroke="#0c2033" strokeWidth="32" strokeLinecap="round" strokeLinejoin="round" d="M452 251 542 335 452 418M572 427h82" />
    </svg>
  );
}
