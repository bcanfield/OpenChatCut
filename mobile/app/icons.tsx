// Stroke icons drawn like the design page's (24 px box, 1.8 stroke).
import type { ReactNode } from 'react';

function Icon({ size = 22, children }: { size?: number; children: ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

export const SearchIcon = () => <Icon size={20}><circle cx="11" cy="11" r="6" /><path d="M20 20l-4.5-4.5" /></Icon>;
export const CloseIcon = () => <Icon size={20}><path d="M6 6l12 12M18 6L6 18" /></Icon>;
export const BackIcon = () => <Icon><path d="M15 5l-7 7 7 7" /></Icon>;
export const PlayIcon = () => <Icon size={26}><path d="M8 5.5v13l10.5-6.5z" fill="currentColor" /></Icon>;
export const PauseIcon = () => <Icon size={26}><path d="M8 5.5v13M16 5.5v13" strokeWidth="3" /></Icon>;
export const StepBackIcon = () => <Icon><path d="M6 6v12M18 6l-8 6 8 6z" /></Icon>;
export const StepForwardIcon = () => <Icon><path d="M18 6v12M6 6l8 6-8 6z" /></Icon>;
export const SplitIcon = () => <Icon><path d="M12 2v20" /><path d="M9 7H4v10h5M15 7h5v10h-5" /></Icon>;
export const DeleteIcon = () => <Icon><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></Icon>;
export const ToPlayheadIcon = () => <Icon><path d="M14 3v18" /><path d="M4 8h6v8H4" /></Icon>;
export const CheckIcon = () => <Icon><path d="M5 12.5l4.5 4.5L19 7" strokeWidth="2.4" /></Icon>;
export const VolumeIcon = () => <Icon><path d="M4 9v6h4l5 4V5L8 9z" /><path d="M16.5 8.5a5 5 0 010 7M19 6a8.5 8.5 0 010 12" /></Icon>;
/** Captions: a line of text in a frame. */
export const CaptionsIcon = () => <Icon><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="M7 15h6M15 15h2M7 11h2M11 11h6" /></Icon>;
/** Text: a T. */
export const TextIcon = () => <Icon><path d="M5 6V4h14v2M12 4v16M9 20h6" /></Icon>;
/** Send: an arrow up, on the composer's round button. */
export const SendIcon = () => <Icon size={20}><path d="M12 19V5M6 11l6-6 6 6" strokeWidth="2.2" /></Icon>;
/** The agent: a sparkle. */
export const AgentIcon = () => <Icon><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" /><path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z" /></Icon>;
