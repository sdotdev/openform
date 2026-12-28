export interface Wheel {
  name: string;
  version: string;
  url: string;
  bytes: number;
  sha256: string;
}
export const wheels: Wheel[];
export function ensurePack(): Promise<void>;
