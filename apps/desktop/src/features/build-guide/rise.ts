// What a step shows comes in one after another, not all at once.
export const RISE = "animate-in fade-in slide-in-from-bottom-3 fill-mode-both duration-500 motion-reduce:animate-none";

export const after = (place: number) => ({ animationDelay: `${Math.min(place, 8) * 110}ms` });
